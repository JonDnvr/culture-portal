-- R9.28: the rest of R9.5. Replies to a rhythm's emails and to personal
-- reminders, a rhythm's own address for scribe notes, the pre-session brief,
-- the recap summary, and personal reminders.

-- ---------------------------------------------------------------- reply tokens
-- kind: async (an async run), rhythm (one person's email for a rhythm and date),
-- items (a personal reminder), notes (a rhythm's own address; no person).
alter table reply_tokens alter column user_id drop not null;
alter table reply_tokens add column if not exists rhythm_id uuid references rhythms(id) on delete cascade;
alter table reply_tokens add column if not exists on_date date;
alter table reply_tokens add column if not exists about jsonb;   -- rhythm: [{ritual_id, key, part}] that email held
create unique index if not exists reply_tokens_rhythm on reply_tokens (rhythm_id, on_date, user_id) where kind = 'rhythm';
create unique index if not exists reply_tokens_notes on reply_tokens (rhythm_id) where kind = 'notes';
create unique index if not exists reply_tokens_items on reply_tokens (user_id, on_date) where kind = 'items';

alter table inbound_emails alter column user_id drop not null;
alter table email_changes alter column iteration_id drop not null;
alter table email_changes add column if not exists rhythm_id uuid references rhythms(id) on delete cascade;
alter table email_changes add column if not exists on_date date;
alter table email_changes drop constraint if exists email_changes_kind_check;
alter table email_changes add constraint email_changes_kind_check
  check (kind in ('answer', 'done', 'rating', 'item', 'item_new', 'rsvp', 'code', 'measure', 'before'));

-- ---------------------------------------------------------------- answers before a session
-- A Before ritual (a check-in, headlines) answered ahead of a rhythm's session.
create table if not exists rhythm_answers (
  rhythm_id   uuid not null references rhythms(id) on delete cascade,
  on_date     date not null,
  ritual_id   uuid not null references rituals(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  org_id      uuid not null references organizations(id) on delete cascade,
  answer      text not null,
  via         text,
  answered_at timestamptz not null default now(),
  primary key (rhythm_id, on_date, ritual_id, user_id)
);
alter table rhythm_answers enable row level security;
drop policy if exists "members read rhythm answers" on rhythm_answers;
create policy "members read rhythm answers" on rhythm_answers for select using (is_member(org_id));
drop policy if exists "own rhythm answers" on rhythm_answers;
create policy "own rhythm answers" on rhythm_answers for all using (user_id = auth.uid()) with check (user_id = auth.uid() and is_member(org_id));

-- ---------------------------------------------------------------- scribe notes by email
create table if not exists scribe_imports (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  rhythm_id    uuid not null references rhythms(id) on delete cascade,
  iteration_id uuid references iterations(id) on delete set null,
  from_addr    text,
  from_user    uuid references auth.users(id) on delete set null,
  subject      text,
  body         text not null,
  summary      text,
  proposals    jsonb not null default '[]'::jsonb,  -- [{kind, title, owner_id, due_on, priority, details, keep}]
  status       text not null default 'draft' check (status in ('draft', 'applied', 'dismissed')),
  received_at  timestamptz not null default now(),
  done_by      uuid references auth.users(id) on delete set null,
  done_at      timestamptz
);
create index if not exists scribe_imports_rhythm on scribe_imports (rhythm_id, status);
alter table scribe_imports enable row level security;
drop policy if exists "rhythm runners read imports" on scribe_imports;
create policy "rhythm runners read imports" on scribe_imports for select using (can_run_rhythm(rhythm_id));
drop policy if exists "rhythm runners settle imports" on scribe_imports;
create policy "rhythm runners settle imports" on scribe_imports for update using (can_run_rhythm(rhythm_id)) with check (can_run_rhythm(rhythm_id));

-- Who may send notes to a rhythm's address besides its attendees.
alter table rhythms add column if not exists scribe_sender text;
-- The brief the day before, per rhythm.
alter table rhythms add column if not exists brief boolean not null default true;
create table if not exists rhythm_briefs (
  rhythm_id uuid not null references rhythms(id) on delete cascade,
  on_date   date not null,
  sent_at   timestamptz not null default now(),
  recipients int,
  text      text,
  primary key (rhythm_id, on_date)
);
alter table rhythm_briefs enable row level security;

-- The recap's summary, written once by Miles.
alter table iterations add column if not exists ai_summary text;

-- ---------------------------------------------------------------- personal reminders
alter table memberships add column if not exists reminders boolean not null default false;
create table if not exists reminder_sends (
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id  uuid not null references organizations(id) on delete cascade,
  on_date date not null,
  kinds   text[] not null default '{}',
  primary key (user_id, org_id, on_date)
);
alter table reminder_sends enable row level security;

drop function if exists set_my_reminders(uuid, boolean);
create or replace function set_my_reminders(p_on boolean)
returns void language sql security definer set search_path = public as $$
  update memberships set reminders = p_on where user_id = auth.uid();
$$;
grant execute on function set_my_reminders(boolean) to authenticated;

-- ---------------------------------------------------------------- jobs for AI emails
insert into ai_models (job, provider, model)
select j, provider, model from ai_models, unnest(array['brief', 'summary', 'notes']) j
 where ai_models.job = 'coach'
on conflict do nothing;

-- Miles writes briefs and recap summaries inside the sweep: give it two minutes, not pg_net's 5 seconds.
create or replace function call_rhythm_emails(p_body jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare u text; s text;
begin
  select decrypted_secret into u from vault.decrypted_secrets where name = 'rhythm_emails_url';
  select decrypted_secret into s from vault.decrypted_secrets where name = 'rhythm_cron_secret';
  if u is null or s is null then return; end if;
  perform net.http_post(url := u, body := p_body,
    headers := jsonb_build_object('x-cron-secret', s, 'Content-Type', 'application/json'),
    timeout_milliseconds := 120000);
end $$;
revoke execute on function call_rhythm_emails(jsonb) from public, anon, authenticated;
