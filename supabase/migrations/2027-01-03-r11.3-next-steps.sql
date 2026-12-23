-- R11.3 Next steps: six additions that carry one thing into the next.
--   1. Notices you dismiss stay dismissed, on every device.
--   2. A private calendar link per person, for the sessions they are in.
--   3. Your week: one list, on Home and in a Monday email you can turn off.
--   4. Concerns on a proposal are answered when it is chosen.
--   5. A decision can carry a date to check if it worked.
-- Additive: nothing existing is changed or removed.

/* ------------------------------------------------------- 1. dismissed notices */

create table if not exists notice_dismissals (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null check (length(key) between 3 and 200),
  at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table notice_dismissals enable row level security;
drop policy if exists "see my dismissals" on notice_dismissals;
create policy "see my dismissals" on notice_dismissals for select using (user_id = auth.uid());

create or replace function dismiss_notice(p_key text) returns void
language sql security definer set search_path = public as $$
  insert into notice_dismissals (user_id, key) select auth.uid(), left(p_key, 200) where auth.uid() is not null
  on conflict do nothing;
$$;

/* ----------------------------------------------------------- 2. calendar link */

-- Only a fingerprint of each link is kept, so the link itself can't be read
-- back out of the database. One row per link; one is made for each calendar.
create table if not exists calendar_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  app text not null default 'other' check (app in ('google', 'outlook', 'apple', 'other')),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_read_at timestamptz
);
create index if not exists calendar_links_user on calendar_links (user_id);
alter table calendar_links enable row level security;

create or replace function make_calendar_link(p_app text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare o uuid; t text := encode(gen_random_bytes(24), 'hex'); a text := case when p_app in ('google', 'outlook', 'apple') then p_app else 'other' end;
begin
  select org_id into o from memberships where user_id = auth.uid() and not coalesce(inactive, false) limit 1;
  if o is null then raise exception 'Only members of an organization have a calendar link.'; end if;
  -- A link made for the same calendar and never used is replaced.
  delete from calendar_links where user_id = auth.uid() and app = a and last_read_at is null;
  if (select count(*) from calendar_links where user_id = auth.uid()) >= 12 then
    raise exception 'You have many calendar links already. Turn them off in Email preferences, then add it again.';
  end if;
  insert into calendar_links (org_id, user_id, app, token_hash) values (o, auth.uid(), a, encode(digest(t, 'sha256'), 'hex'));
  return t;
end $$;

create or replace function my_calendar() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('links', count(*) filter (where last_read_at is not null), 'read_at', max(last_read_at),
    'hidden', exists (select 1 from notice_dismissals d where d.user_id = auth.uid() and d.key = 'calendar'))
  from calendar_links where user_id = auth.uid();
$$;

/** Every link stops working at once, and the offer to add one shows again. */
create or replace function reset_calendar_links() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from calendar_links where user_id = auth.uid();
  delete from notice_dismissals where user_id = auth.uid() and key = 'calendar';
end $$;

/* --------------------------------------------------- 5. did the decision work */

alter table items add column if not exists check_on date;
alter table items add column if not exists check_result text check (check_result in ('keep', 'adjust', 'undo'));
alter table items add column if not exists check_note text;
alter table items add column if not exists checked_at timestamptz;
alter table items add column if not exists checked_by uuid references auth.users (id) on delete set null;
create index if not exists items_check_on on items (org_id, check_on) where check_on is not null;

/** Is a decision's check due? Once checked, it is due again only on a later date. */
create or replace function check_due(i items) returns boolean
language sql stable set search_path = public as $$
  select i.kind = 'decision' and i.state = 'open' and not i.archived and not i.is_draft
     and i.check_on is not null and i.check_on <= portal_today()
     and (i.checked_at is null or (i.checked_at at time zone 'America/Denver')::date < i.check_on);
$$;

create or replace function check_decision(p_id uuid, p_result text, p_note text default null, p_again date default null, p_reopen boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i items; par items; n text := nullif(btrim(coalesce(p_note, '')), ''); reopened boolean := false;
begin
  select * into i from items where id = p_id;
  if i.id is null or i.kind <> 'decision' or not can_change_item(i) then raise exception 'Only whoever decided it, or an admin, can check it.'; end if;
  if p_result is null or p_result not in ('keep', 'adjust', 'undo') then raise exception 'Choose keep, adjust or undo.'; end if;
  if p_result = 'adjust' and n is null then raise exception 'Say what changes.'; end if;
  if p_again is not null and p_again <= portal_today() then raise exception 'Pick a later date to check it again.'; end if;
  update items set check_result = p_result, check_note = n, checked_at = now(), checked_by = auth.uid(),
         check_on = case when p_again is not null and p_result <> 'undo' then p_again else least(coalesce(check_on, portal_today()), portal_today()) end,
         state = case when p_result = 'undo' then 'dropped' else state end
   where id = p_id;
  if p_result = 'undo' and p_reopen and i.parent_id is not null then
    select * into par from items where id = i.parent_id;
    if par.kind = 'issue' and par.state in ('solved', 'dropped') and can_change_item(par) then
      update items set state = 'open' where id = par.id;
      reopened := true;
    end if;
  end if;
  insert into item_events (item_id, org_id, kind, to_val, note, via, by) values (i.id, i.org_id, 'checked', p_result, n, 'portal', auth.uid());
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (i.org_id, 'item', i.id, auth.uid(), 'Did it work? ' || case p_result when 'keep' then 'Yes, keep it.' when 'adjust' then 'Partly, so it changes.' else 'No, it is undone.' end
    || coalesce(' ' || n, '') || case when p_again is not null and p_result <> 'undo' then ' Checking again ' || to_char(p_again, 'FMMon FMDD, YYYY') || '.' else '' end);
  return jsonb_build_object('reopened', reopened);
end $$;

/** The measure a decision was meant to move, averaged over the four weeks before it and the last four. Null when none is tied. */
create or replace function decision_measure(p_id uuid) returns jsonb
language plpgsql stable set search_path = public as $$
declare i items; par items; m measures; mid uuid; d date; t date := portal_today();
begin
  select * into i from items where id = p_id;
  if i.id is null or i.kind <> 'decision' then return null; end if;
  if i.parent_id is not null then select * into par from items where id = i.parent_id; end if;
  mid := coalesce(i.measure_id, par.measure_id);
  if mid is null and coalesce(i.theme_id, par.theme_id) is not null then
    select x.id into mid from measures x where x.theme_id = coalesce(i.theme_id, par.theme_id) and x.active
      and (select count(*) from measures y where y.theme_id = x.theme_id and y.active) = 1;
  end if;
  if mid is null then return null; end if;
  select * into m from measures where id = mid;
  if m.id is null then return null; end if;
  d := (i.created_at at time zone 'America/Denver')::date;
  return jsonb_build_object('id', m.id, 'name', m.name, 'unit', m.unit, 'direction', m.direction,
    'before', (select round(avg(v.value), 2) from measure_values v where v.measure_id = mid and v.week_ending > d - 28 and v.week_ending <= d),
    'after', (select round(avg(v.value), 2) from measure_values v where v.measure_id = mid and v.week_ending > greatest(d, t - 28) and v.week_ending <= t + 6));
end $$;

/* ------------------------------------------------- 4. concerns get an answer */

alter table proposal_votes add column if not exists concern_id uuid not null default gen_random_uuid();
alter table proposal_votes add column if not exists answer text;
alter table proposal_votes add column if not exists answered_at timestamptz;
alter table proposal_votes add column if not exists answered_by uuid references auth.users (id) on delete set null;
create unique index if not exists proposal_votes_concern on proposal_votes (concern_id);

-- As before, and a changed vote or concern loses an answer meant for the old one.
create or replace function vote_proposal(p_id uuid, p_vote text, p_change_mind text default null) returns void
language plpgsql security definer set search_path = public as $$
declare p proposals;
begin
  select * into p from proposals where id = p_id;
  if p.id is null or not is_member(p.org_id) then raise exception 'You cannot vote on that.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is closed.'; end if;
  if p_vote is null then
    delete from proposal_votes where proposal_id = p_id and user_id = auth.uid();
    return;
  end if;
  insert into proposal_votes (proposal_id, user_id, vote, change_mind)
  values (p_id, auth.uid(), p_vote, case when p_vote = 'concern' then nullif(btrim(p_change_mind), '') end)
  on conflict (proposal_id, user_id) do update set vote = excluded.vote, change_mind = excluded.change_mind, answer = null, answered_at = null, answered_by = null;
  insert into record_follows (org_id, kind, record_id, user_id) values (p.org_id, p.kind, p.record_id, auth.uid()) on conflict do nothing;
  perform round_input(p.org_id, p.record_id, auth.uid(), '(voted on a proposal)');
end $$;

/**
 * The concerns on a proposal, in words and never with a name. While it is
 * open, only whoever can choose it sees them. Once it is chosen, everyone who
 * can see the record sees the ones that were answered, with the answer.
 */
create or replace function proposal_concerns(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p proposals; i items;
begin
  select * into p from proposals where id = p_id;
  if p.id is null or not is_member(p.org_id) then return null; end if;
  if p.kind = 'item' then select * into i from items where id = p.record_id; if i.id is null or not can_see_item(i) then return null; end if; end if;
  if p.kind = 'rhythm' and not can_see_rhythm(p.record_id) then return null; end if;
  if p.state = 'open' then
    if not can_choose(p.kind, p.record_id) then return null; end if;
    return jsonb_build_object(
      'concerns', coalesce((select jsonb_agg(jsonb_build_object('id', v.concern_id, 'need', v.change_mind, 'answer', v.answer) order by v.concern_id)
        from proposal_votes v where v.proposal_id = p.id and v.vote = 'concern' and v.change_mind is not null), '[]'),
      'silent', (select count(*) from proposal_votes v where v.proposal_id = p.id and v.vote = 'concern' and v.change_mind is null));
  end if;
  return jsonb_build_object('silent', 0,
    'concerns', coalesce((select jsonb_agg(jsonb_build_object('id', v.concern_id, 'need', v.change_mind, 'answer', v.answer) order by v.concern_id)
      from proposal_votes v where v.proposal_id = p.id and v.vote = 'concern' and v.change_mind is not null and v.answer is not null), '[]'));
end $$;

/** The answers, saved just before the proposal is chosen: { "<concern id>": "the answer" }. */
create or replace function answer_concerns(p_id uuid, p_answers jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare p proposals; n int;
begin
  select * into p from proposals where id = p_id;
  if p.id is null or not is_member(p.org_id) or not can_choose(p.kind, p.record_id) then raise exception 'Only whoever chooses can answer the concerns.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is already closed.'; end if;
  update proposal_votes v set answer = left(btrim(a.value), 2000), answered_at = now(), answered_by = auth.uid()
    from jsonb_each_text(coalesce(p_answers, '{}')) a
   where v.proposal_id = p.id and v.vote = 'concern' and v.change_mind is not null and v.concern_id::text = a.key and btrim(a.value) <> '';
  get diagnostics n = row_count;
  return n;
end $$;

/* -------------------------------------------------------------- 3. your week */

-- On to start, except for anyone who already turned meeting or shared emails off.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'memberships' and column_name = 'week_emails') then
    alter table memberships add column week_emails boolean not null default true;
    update memberships set week_emails = false where email_opt_out or not meeting_emails;
  end if;
end $$;
create or replace function set_my_week_emails(p_on boolean) returns void
language sql security definer set search_path = public as $$
  update memberships set week_emails = coalesce(p_on, true) where user_id = auth.uid();
$$;

create table if not exists week_sends (
  user_id uuid not null references auth.users (id) on delete cascade,
  org_id uuid not null references organizations (id) on delete cascade,
  on_date date not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, org_id, on_date)
);
alter table week_sends enable row level security;

/**
 * What is waiting on one person: rounds to weigh in on, proposals to choose,
 * decisions to check, what is due by Sunday, someone to thank, and one pattern
 * worth raising. Home and the Monday email both read this, so they agree.
 */
create or replace function week_for(p_org uuid, p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t date := portal_today(); sunday date; w jsonb; c jsonb; k jsonb; d jsonb; th jsonb; pat jsonb;
begin
  sunday := t + ((7 - extract(dow from t)::int) % 7);

  select coalesce(jsonb_agg(jsonb_build_object('kind', x.about_kind, 'id', x.about_id, 'title', x.l ->> 'title', 'until', x.async_until) order by x.async_until), '[]') into w
  from (select i.*, record_label(i.about_kind, i.about_id) l from iterations i
         where i.org_id = p_org and i.about_id is not null and i.status = 'open' and p_user = any (i.live_invites)
           and not exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = p_user)
           and not exists (select 1 from record_comments cm where cm.record_id = i.about_id and cm.user_id = p_user and cm.created_at >= i.started_at)
           and not exists (select 1 from proposals q where q.record_id = i.about_id and q.user_id = p_user and q.created_at >= i.started_at)
           and not exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.record_id = i.about_id and v.user_id = p_user and v.created_at >= i.started_at)) x
  where x.l is not null;

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'n', x.n) order by x.created_at), '[]') into c
  from (select i.id, i.title, i.created_at, (select count(*) from proposals q where q.kind = 'item' and q.record_id = i.id and q.state = 'open') n
          from items i where i.org_id = p_org and i.owner_id = p_user and i.state = 'open' and i.kind in ('issue', 'goal', 'rock') and not i.archived and not i.is_draft
           and not exists (select 1 from iterations r where r.about_id = i.id and r.status = 'open' and r.async_until > now())) x
  where x.n > 0;

  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'on', i.check_on) order by i.check_on), '[]') into k
  from items i where i.org_id = p_org and i.owner_id = p_user and check_due(i);

  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', i.title, 'due', i.due_on, 'late', i.due_on < t) order by i.due_on, i.title), '[]') into d
  from items i where i.org_id = p_org and i.owner_id = p_user and i.kind in ('commitment', 'rock', 'issue') and not i.archived and not i.is_draft
    and i.state in ('open', 'working') and i.due_on is not null and i.due_on <= sunday;

  -- Someone else solved an issue you raised, or finished what you asked for, in the last two weeks, and you haven't recognized them since.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'title', x.title, 'who', x.owner_id, 'name', x.name, 'behavior', x.behavior_ids[1]) order by x.closed_at desc), '[]') into th
  from (select i.id, i.kind, i.title, i.owner_id, i.closed_at, i.behavior_ids, coalesce(m.display_name, m.email) as name
          from items i join memberships m on m.org_id = i.org_id and m.user_id = i.owner_id and not coalesce(m.inactive, false)
         where i.org_id = p_org and i.owner_id <> p_user and not i.archived and not i.is_draft and i.closed_at > now() - interval '14 days'
           and ((i.kind = 'issue' and i.state = 'solved' and i.created_by = p_user) or (i.kind = 'commitment' and i.state = 'done' and i.requested_by = p_user))
           and not exists (select 1 from recognitions r where r.org_id = p_org and r.author_id = p_user and r.recipient_user_id = i.owner_id and r.created_at >= i.closed_at)
           and not exists (select 1 from notice_dismissals n where n.user_id = p_user and n.key = 'thank:item:' || i.id)
         order by i.closed_at desc limit 3) x;

  -- One pattern: a rock of yours at risk two weeks running or more, else an action item whose date keeps moving.
  select jsonb_build_object('id', x.id, 'kind', 'rock', 'title', x.title, 'n', x.n) into pat
  from (select i.id, i.title, (select count(*) from item_weeks w1 where w1.item_id = i.id and w1.code in ('Y', 'R')
                 and w1.week_ending > coalesce((select max(w2.week_ending) from item_weeks w2 where w2.item_id = i.id and w2.code not in ('Y', 'R')), '2000-01-01')) n
          from items i where i.org_id = p_org and i.owner_id = p_user and i.kind = 'rock' and i.state = 'open' and not i.archived and not i.is_draft
           and exists (select 1 from item_weeks w3 where w3.item_id = i.id and w3.week_ending >= t - 14)
           and not exists (select 1 from items s where s.parent_id = i.id and s.kind = 'issue' and s.state in ('open', 'working') and not s.archived)
           and not exists (select 1 from notice_dismissals n where n.user_id = p_user and n.key = 'pattern:' || i.id)) x
  where x.n >= 2 order by x.n desc limit 1;
  if pat is null then
    select jsonb_build_object('id', x.id, 'kind', 'commitment', 'title', x.title, 'n', x.n) into pat
    from (select i.id, i.title, (select count(*) from item_events e where e.item_id = i.id and e.kind = 'due' and e.from_val is not null) n
            from items i where i.org_id = p_org and i.owner_id = p_user and i.kind = 'commitment' and i.state in ('open', 'working') and not i.archived and not i.is_draft
             and not exists (select 1 from items s where s.parent_id = i.id and s.kind = 'issue' and s.state in ('open', 'working') and not s.archived)
             and not exists (select 1 from notice_dismissals n where n.user_id = p_user and n.key = 'pattern:' || i.id)) x
    where x.n >= 2 order by x.n desc limit 1;
  end if;

  return jsonb_build_object('weigh', w, 'choose', c, 'check', k, 'due', d, 'thank', th, 'pattern', pat);
end $$;

create or replace function my_week(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when is_member(p_org) then week_for(p_org, auth.uid()) end;
$$;

/* ------------------------------------------- a thank-you drafted from a reply */

alter table email_changes drop constraint if exists email_changes_kind_check;
alter table email_changes add constraint email_changes_kind_check check (kind = any (array['answer', 'done', 'rating', 'item', 'item_new', 'rsvp', 'code', 'measure', 'before', 'proposal', 'vote', 'comment', 'recognition']));

/* ------------------------------------------------------------------ who may */

revoke execute on function dismiss_notice(text), make_calendar_link(text), my_calendar(), reset_calendar_links(), check_due(items), check_decision(uuid, text, text, date, boolean),
  decision_measure(uuid), vote_proposal(uuid, text, text), proposal_concerns(uuid), answer_concerns(uuid, jsonb), set_my_week_emails(boolean), my_week(uuid), week_for(uuid, uuid) from public, anon;
revoke execute on function week_for(uuid, uuid) from authenticated;
grant execute on function dismiss_notice(text), make_calendar_link(text), my_calendar(), reset_calendar_links(), check_due(items), check_decision(uuid, text, text, date, boolean),
  decision_measure(uuid), vote_proposal(uuid, text, text), proposal_concerns(uuid), answer_concerns(uuid, jsonb), set_my_week_emails(boolean), my_week(uuid) to authenticated;
grant execute on function week_for(uuid, uuid) to service_role;
revoke all on calendar_links, week_sends from anon, authenticated;
revoke all on notice_dismissals from anon;

notify pgrst, 'reload schema';
