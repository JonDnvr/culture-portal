-- R9.26 Replies by email (R9.5, part 1: async answers). Each async email
-- carries its own Reply-To, reply+<token>@<reply domain>. A reply comes in
-- through Cloudflare Email Routing and the email-inbound function, which saves
-- the person's answers at once and writes back with an Undo link for each
-- change. Tokens, the log and the changes are read and written only by the
-- server (no policies). Additive.

-- On for every org and person unless turned off.
alter table organizations add column if not exists email_replies_enabled boolean not null default true;
alter table memberships add column if not exists email_replies boolean not null default true;

create or replace function set_my_email_replies(p_on boolean)
returns void language sql security definer set search_path = public as $$
  update memberships set email_replies = p_on where user_id = auth.uid();
$$;
grant execute on function set_my_email_replies(boolean) to authenticated;

-- An answer that came by email says so.
alter table session_answers add column if not exists via text;

-- One reply address per person per async run: the token is the address.
create table if not exists reply_tokens (
  id           text primary key,
  org_id       uuid not null references organizations(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  kind         text not null default 'async',
  iteration_id uuid references iterations(id) on delete cascade,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  unique (kind, iteration_id, user_id)
);
alter table reply_tokens enable row level security;

-- Every reply that came in, and what was done with it.
create table if not exists inbound_emails (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid references organizations(id) on delete cascade,
  user_id     uuid references auth.users(id) on delete set null,
  token       text,
  from_addr   text,
  to_addr     text,
  subject     text,
  message_id  text unique,
  body        text,
  status      text not null default 'received' check (status in ('received', 'applied', 'nothing', 'rejected', 'error')),
  reason      text,
  received_at timestamptz not null default now()
);
-- The receiving server's sender checks, as it reported them.
alter table inbound_emails add column if not exists checks text;
create index if not exists inbound_emails_org on inbound_emails (org_id, received_at desc);
alter table inbound_emails enable row level security;

-- Each change a reply made, with what was there before, so it can be undone.
-- The id is the Undo link's secret.
create table if not exists email_changes (
  id           text primary key,
  inbound_id   uuid not null references inbound_emails(id) on delete cascade,
  org_id       uuid not null references organizations(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  kind         text not null check (kind in ('answer', 'done', 'rating')),
  iteration_id uuid references iterations(id) on delete cascade,
  ritual_id    uuid references rituals(id) on delete cascade,
  label        text,
  before       jsonb,
  after        jsonb,
  created_at   timestamptz not null default now(),
  undone_at    timestamptz
);
alter table email_changes enable row level security;

-- Miles reads replies with the same model as the coach unless set apart.
insert into ai_models (job, provider, model)
select 'reply', provider, model from ai_models where job = 'coach'
on conflict (job) do nothing;

-- For the server reading a reply (no one signed in): is Miles on for the org,
-- with allowance left this month?
create or replace function ai_org_room(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from ai_settings where org_id = p_org), true)
     and coalesce((select sum(cost_usd) from ai_runs where org_id = p_org and at >= date_trunc('month', now())), 0)
       < coalesce((select monthly_allowance_usd from ai_plan_limits where plan = effective_plan(p_org)), 0)
       + coalesce((select addon_usd from ai_settings where org_id = p_org and addon_month = date_trunc('month', now())::date), 0);
$$;
revoke execute on function ai_org_room(uuid) from public, anon, authenticated;
