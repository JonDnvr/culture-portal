-- R9.3 Six seeded systems for every org, systems and rituals that can be
-- archived or deleted, and filters an org makes for itself.
--
-- Seeding is by name and safe to run twice: a ritual the org already has with
-- the same name is reused, and a system already seeded (seeded_from) is left
-- alone. Behavior of the Week is always the org's own practice ritual.

alter table system_categories add column if not exists archived boolean not null default false;
alter table rituals add column if not exists archived boolean not null default false;
alter table rituals add column if not exists seeded_from text;

-- Filters an org makes: a built-in filter as the base, with saved settings.
create table if not exists ritual_filters (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references organizations(id) on delete cascade,
  name           text not null,
  purpose        text,
  base           text not null,
  settings       jsonb not null default '{}'::jsonb,
  practice_shows text not null default 'collapsed' check (practice_shows in ('open','collapsed','hidden')),
  archived       boolean not null default false,
  created_by     uuid references auth.users(id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now()
);
create index if not exists ritual_filters_org on ritual_filters (org_id);
alter table ritual_filters enable row level security;
drop policy if exists "members read filters" on ritual_filters;
create policy "members read filters" on ritual_filters for select using (is_member(org_id));
drop policy if exists "leaders add filters" on ritual_filters;
create policy "leaders add filters" on ritual_filters for insert with check (can_lead(org_id) and created_by = auth.uid());
drop policy if exists "editors and makers change filters" on ritual_filters;
create policy "editors and makers change filters" on ritual_filters for update
  using (can_edit(org_id) or (can_lead(org_id) and created_by = auth.uid()))
  with check (can_edit(org_id) or (can_lead(org_id) and created_by = auth.uid()));
drop policy if exists "editors and makers delete filters" on ritual_filters;
create policy "editors and makers delete filters" on ritual_filters for delete
  using (can_edit(org_id) or (can_lead(org_id) and created_by = auth.uid()));

alter table rituals add column if not exists custom_filter_id uuid references ritual_filters(id) on delete set null;

-- One ritual by name in an org, made if it isn't there. Returns its id.
create or replace function seed_ritual(o uuid, k text, nm text, flt text, mins int, st jsonb, prac text)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if nm = 'Behavior of the Week' then
    select id into rid from rituals where org_id = o and applies_to_all order by created_at limit 1;
    if rid is not null then
      update rituals set minutes = mins where id = rid and minutes is null;
      return rid;
    end if;
  end if;
  select id into rid from rituals where org_id = o and lower(trim(name)) = lower(trim(nm)) and not applies_to_all
   order by created_at limit 1;
  if rid is null then
    insert into rituals (org_id, name, practice, filter, minutes, settings, practice_shows, seeded_from, folded, created_by)
    values (o, nm, prac, flt, mins, coalesce(st, '{}'::jsonb), case when flt = 'discussion' then 'open' else 'collapsed' end, k, true, null)
    returning id into rid;
  end if;
  return rid;
end $$;

-- One seeded system in an org, with its agenda. Returns the system's id.
-- Admins, champions and leaders call it from Apply a system; the migration and
-- signup call it with no user.
create or replace function seed_system(o uuid, k text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  sys uuid;
  nm text; descr text;
  r record;
  rid uuid;
begin
  if auth.uid() is not null and not can_lead(o) then
    raise exception 'Only leaders, champions and admins add systems.';
  end if;
  select id into sys from system_categories where org_id = o and seeded_from = k limit 1;
  if sys is not null then
    update system_categories set archived = false where id = sys;
    return sys;
  end if;
  select x.nm, x.d into nm, descr from (values
    ('leadership_team',    'Leadership Team Meeting', 'Weekly, 85 minutes: the scorecard, rocks, to-dos and issues.'),
    ('standup',            'Standup',                 'Weekdays, 15 minutes. Meets, or only checks in.'),
    ('pact',               'PACT one-to-one',         'Weekly, about 50 minutes. The direct report leads.'),
    ('leadership_council', 'Leadership Council',      'Monthly, 60 minutes: headlines, insights and one or two topics.'),
    ('team_council',       'Team Council',            'Monthly, 60 minutes: context, progress and relevance.'),
    ('strategy_refresh',   'Strategy Refresh',        'Quarterly half or full day; yearly one or two day offsite.')
  ) as x(k, nm, d) where x.k = seed_system.k;
  if nm is null then raise exception 'No seeded system called %', k; end if;
  -- An org that already has a system of that name keeps it; the agenda goes on it.
  select id into sys from system_categories where org_id = o and lower(trim(name)) = lower(nm) limit 1;
  if sys is null then
    insert into system_categories (org_id, name, description, seeded_from, position, created_by)
    values (o, nm, descr, k, 50, null) returning id into sys;
  else
    update system_categories set seeded_from = k, archived = false, description = coalesce(description, descr) where id = sys;
  end if;

  for r in
    select * from (values
      -- Leadership Team Meeting
      ('leadership_team', 'before', 0, null::int, 'Session invite', 'invite', null::int, '{}'::jsonb, 'A calendar invite with the link and the agenda. It goes out when the rhythm is saved or changed.'),
      ('leadership_team', 'before', 1, -1440, 'Status request', 'status_request', null, '{"rocks":true,"measures":true,"commitments":true}', 'Each owner updates their rocks, measures and commitments before the session, so the room spends its time on what is off track.'),
      ('leadership_team', 'meeting', 0, null, 'Behavior of the Week', 'behavior_week', 5, '{}', null),
      ('leadership_team', 'meeting', 1, null, 'Rewards', 'awards', 5, '{}', 'Name one person and the behavior you saw. Each award posts as soon as it is added.'),
      ('leadership_team', 'meeting', 2, null, 'Scorecard review', 'measures', 5, '{"all_themes":true}', 'Each owner says the number and the zone. Anything Unacceptable becomes an issue; don''t solve it here.'),
      ('leadership_team', 'meeting', 3, null, 'Rock stand-up', 'rocks', 10, '{"owners_in_room":true,"open_only":true}', 'One owner at a time, in the order on screen. Say the code, and one sentence if it changed. Y or R: raise the issue, don''t solve it here. C only when "done means" is met.'),
      ('leadership_team', 'meeting', 4, null, 'To-dos', 'commitments', 5, '{"due":"since_last","owners_in_room":true}', 'Each commitment due since the last session: done or not done. Not done is moved once, or becomes an issue.'),
      ('leadership_team', 'meeting', 5, null, 'Issue resolution', 'issues', 50, '{"type":"blocker","high_first":true}', 'Take the highest priority first. Identify the real issue, discuss, then solve: a decision, a commitment, or drop it.'),
      ('leadership_team', 'meeting', 6, null, 'Wrap-up', 'wrap_up', 5, '{}', 'Read back what was decided and who owns what. Who else needs to hear it? Rate the session.'),
      ('leadership_team', 'after', 0, 0, 'New items owned', 'items_owned', null, '{}', 'Each person gets what they now own from the session.'),
      -- Standup
      ('standup', 'before', 0, -30, 'Check-in', 'check_in', 5, '{"prompts":["Yesterday","Today","Blocked"]}', 'Answer three prompts before the standup: yesterday, today, and anything blocking you.'),
      ('standup', 'meeting', 0, null, 'Check-in', 'check_in', 5, '{"prompts":["Yesterday","Today","Blocked"]}', null),
      ('standup', 'meeting', 1, null, 'Due today', 'commitments', 5, '{"due":"today","owners_in_room":true}', 'Commitments due today or overdue, from the people in the room.'),
      ('standup', 'meeting', 2, null, 'Blockers', 'issues', 5, '{"type":"blocker","raised":"today"}', 'Issues raised today. Name who will help, and take the rest offline.'),
      -- PACT one-to-one
      ('pact', 'before', 0, null, 'Session invite', 'invite', null, '{}', null),
      ('pact', 'before', 1, -2880, 'Topics', 'check_in', 5, '{"prompts":["What I want to talk about","Where I need help"],"who":"direct_report"}', 'The direct report sets the topics two days ahead.'),
      ('pact', 'meeting', 0, null, 'Topics', 'check_in', 5, '{"prompts":["What I want to talk about","Where I need help"],"who":"direct_report"}', null),
      ('pact', 'meeting', 1, null, 'People first', 'discussion', 10, '{}', 'Start with the person, not the work. How are you doing, really?'),
      ('pact', 'meeting', 2, null, 'Accountability', 'commitments', 15, '{"due":"open","who":"direct_report"}', 'The direct report''s commitments: kept? Still important? What''s in the way?'),
      ('pact', 'meeting', 3, null, 'Coaching', 'discussion', 10, '{}', 'Ask before telling. Capture any commitment that comes out of it.'),
      ('pact', 'meeting', 4, null, 'Transparent feedback', 'discussion', 10, '{}', 'Feedback both ways: one thing to keep doing and one thing to change.'),
      ('pact', 'after', 0, 0, 'New items owned', 'items_owned', null, '{}', null),
      -- Leadership Council
      ('leadership_council', 'before', 0, -10080, 'RSVP', 'rsvp', null, '{}', 'Are you coming? The agenda goes with it.'),
      ('leadership_council', 'before', 1, -4320, 'Headlines', 'headlines', 5, '{}', 'Decisions told to this group, and short headlines from each member.'),
      ('leadership_council', 'before', 2, -2880, 'Insights', 'check_in', 10, '{"prompts":["What I''m seeing","What it might mean"]}', 'One insight each, written ahead. Each can become an Insight issue.'),
      ('leadership_council', 'meeting', 0, null, 'Headlines', 'headlines', 5, '{}', null),
      ('leadership_council', 'meeting', 1, null, 'Insights', 'check_in', 10, '{"prompts":["What I''m seeing","What it might mean"]}', null),
      ('leadership_council', 'meeting', 2, null, '1–2 topics', 'issues', 40, '{"pick":"today"}', 'One or two issues picked for today, worked to a decision.'),
      ('leadership_council', 'meeting', 3, null, 'Wrap-up', 'wrap_up', 5, '{}', null),
      ('leadership_council', 'after', 0, 0, 'New items owned', 'items_owned', null, '{}', null),
      -- Team Council
      ('team_council', 'before', 0, null, 'Session invite', 'invite', null, '{}', null),
      ('team_council', 'before', 1, -2880, 'Headlines', 'headlines', 5, '{}', null),
      ('team_council', 'meeting', 0, null, 'Headlines', 'headlines', 5, '{}', null),
      ('team_council', 'meeting', 1, null, 'Context', 'strategy', 5, '{}', 'Where the org is headed: themes, initiatives and this quarter''s rocks.'),
      ('team_council', 'meeting', 2, null, 'Progress check', 'rocks', 20, '{"by_theme":true}', 'Rocks by theme. What moved, what is stuck.'),
      ('team_council', 'meeting', 3, null, 'Relevance check', 'discussion', 10, '{}', 'Does what we heard change what this team does? Capture any insight.'),
      ('team_council', 'meeting', 4, null, 'Mood check', 'check_in', 10, '{"prompts":["One word for how I''m doing"]}', 'One word each, in the room.'),
      ('team_council', 'meeting', 5, null, 'Closure', 'wrap_up', 10, '{"tell":"Leadership Council"}', 'What was decided, and who else needs to hear it, starting with Leadership Council.'),
      ('team_council', 'after', 0, 0, 'New items owned', 'items_owned', null, '{}', null),
      -- Strategy Refresh
      ('strategy_refresh', 'before', 0, null, 'Session invite', 'invite', null, '{}', null),
      ('strategy_refresh', 'before', 1, -20160, 'RSVP', 'rsvp', null, '{}', null),
      ('strategy_refresh', 'before', 2, -10080, 'Pre-work', 'check_in', 15, '{"prompts":["What went well last quarter","What didn''t","The one thing to change"]}', 'Written answers before the offsite, so the room starts from them.'),
      ('strategy_refresh', 'meeting', 0, null, 'Warm-up', 'awards', 30, '{}', 'Recognize each other for the quarter''s behaviors.'),
      ('strategy_refresh', 'meeting', 1, null, 'Pre-work', 'check_in', 15, '{"prompts":["What went well last quarter","What didn''t","The one thing to change"]}', null),
      ('strategy_refresh', 'meeting', 2, null, 'Last quarter', 'rocks', 60, '{"at_close":true}', 'Each rock at close: done or not, and what we learned.'),
      ('strategy_refresh', 'meeting', 3, null, 'Vision and scorecard', 'strategy', 60, '{}', 'Themes, initiatives and the measures that say whether it''s working.'),
      ('strategy_refresh', 'meeting', 4, null, 'New goals and rocks', 'strategy', 90, '{"plan_ahead":true}', 'Set next quarter''s rocks and measure goals. Opens Plan ahead.'),
      ('strategy_refresh', 'meeting', 5, null, 'Quarter''s focus', 'discussion', 30, '{}', 'If we only get one thing right next quarter, what is it?'),
      ('strategy_refresh', 'meeting', 6, null, 'Solve the top issues', 'issues', 90, '{"high_first":true}', 'The top issues, highest first, worked to decisions and commitments.'),
      ('strategy_refresh', 'meeting', 7, null, 'Offsite close', 'wrap_up', 15, '{}', null),
      ('strategy_refresh', 'after', 0, 0, 'New items owned', 'items_owned', null, '{}', null)
    ) as t(sk, part, pos, delay, name, filter, mins, st, prac)
    where t.sk = seed_system.k
  loop
    rid := seed_ritual(o, k, r.name, r.filter, r.mins, r.st, r.prac);
    insert into ritual_systems (ritual_id, system_category_id, part, position, delay_minutes)
    values (rid, sys, r.part, r.pos, case when r.part = 'meeting' then null else r.delay end)
    on conflict (ritual_id, system_category_id, part) do nothing;
  end loop;
  return sys;
end $$;

create or replace function seed_r9_systems(o uuid)
returns void language plpgsql security definer set search_path = public as $$
declare k text;
begin
  foreach k in array array['leadership_team','standup','pact','leadership_council','team_council','strategy_refresh'] loop
    perform seed_system(o, k);
  end loop;
end $$;

-- Archive a system, or bring it back. Its rituals that sit on no other active
-- system go with it (the practice ritual never does).
create or replace function archive_system(sys uuid, on_off boolean)
returns int language plpgsql security definer set search_path = public as $$
declare o uuid; mine uuid; n int;
begin
  select org_id, created_by into o, mine from system_categories where id = sys;
  if o is null then raise exception 'That system is gone.'; end if;
  if not (can_edit(o) or (can_lead(o) and mine = auth.uid())) then
    raise exception 'Only admins and champions, or the leader who made it, archive a system.';
  end if;
  update system_categories set archived = on_off where id = sys;
  update rituals r set archived = on_off
   where r.org_id = o and not r.applies_to_all
     and r.id in (select ritual_id from ritual_systems where system_category_id = sys)
     and not exists (select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id
                      where x.ritual_id = r.id and s.id <> sys and not s.archived);
  get diagnostics n = row_count;
  return n;
end $$;

-- Delete a system that has never been run. Its seeded rituals that sit on no
-- other system and were never run go with it. A system with recorded
-- sessions or behavior placements is archived instead, so nothing recorded
-- is lost.
create or replace function delete_system(sys uuid)
returns int language plpgsql security definer set search_path = public as $$
declare o uuid; mine uuid; n int := 0; drop_ids uuid[];
begin
  select org_id, created_by into o, mine from system_categories where id = sys;
  if o is null then raise exception 'That system is gone.'; end if;
  if not (can_edit(o) or (can_lead(o) and mine = auth.uid())) then
    raise exception 'Only admins and champions, or the leader who made it, delete a system.';
  end if;
  if exists (select 1 from iterations where system_category_id = sys) then
    raise exception 'This system has recorded sessions. Archive it instead, so they stay in the record.';
  end if;
  if exists (select 1 from placements where system_category_id = sys) then
    raise exception 'Behaviors are still built into this system. Archive it instead, or take them out first.';
  end if;
  select coalesce(array_agg(r.id), '{}') into drop_ids from rituals r
   where r.org_id = o and r.seeded_from is not null and not r.applies_to_all
     and r.id in (select ritual_id from ritual_systems where system_category_id = sys)
     and not exists (select 1 from ritual_systems x where x.ritual_id = r.id and x.system_category_id <> sys)
     and not exists (select 1 from iterations i where i.ritual_id = r.id);
  delete from system_categories where id = sys;
  delete from rituals where id = any(drop_ids);
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function seed_system(uuid, text) to authenticated;
grant execute on function archive_system(uuid, boolean) to authenticated;
grant execute on function delete_system(uuid) to authenticated;
revoke execute on function seed_ritual(uuid, text, text, text, int, jsonb, text) from public, anon, authenticated;
revoke execute on function seed_r9_systems(uuid) from public, anon, authenticated;

-- Every org gets the six.
do $$ declare o uuid; begin
  for o in select id from organizations loop perform seed_r9_systems(o); end loop;
end $$;
