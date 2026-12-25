-- R11.11.1: two ready-made rituals for one-to-ones. A lightweight check-in, on
-- its own and as a system of its own, and Decision rights in the PACT
-- one-to-one. One list says what counts as a one-to-one. Additive, and safe to
-- run twice.

-- 1. What is a one-to-one ---------------------------------------------------

-- A session is one by its system, or, when a ritual is run alone, by the ritual
-- (p_ritual is that ritual's seeded_from, null inside a system). The client and
-- the edge functions keep the same list: _shared/oneToOne.js.
create or replace function is_one_to_one(p_system text, p_ritual text default null)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_system in ('pact', 'same_page', 'light_check_in'), false) or coalesce(p_ritual = 'light_check_in', false);
$$;
revoke execute on function is_one_to_one(text, text) from public, anon, authenticated;

-- Who decides ----------------------------------------------------------------

-- A commitment with a decision right is an outcome handed over: act (decide and
-- act), share (decide and share), consult (consult, then decide) or together.
alter table items add column if not exists decision_right text;
alter table items drop constraint if exists items_decision_right;
alter table items add constraint items_decision_right
  check (decision_right is null or (kind = 'commitment' and decision_right in ('act', 'share', 'consult', 'together')));

-- An outcome needs no date. Finished or dropped without one, it was neither kept
-- nor missed. One dated later has that as its first date. (Runs after
-- items_before, by name; a date taken off after it passed still counts.)
create or replace function items_outcome_undated()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.decision_right is not null then
    new.first_due_on := coalesce(new.first_due_on, new.due_on);
    if new.due_on is null and new.outcome in ('kept', 'kept_moved', 'cancelled_in_time') then new.outcome := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists items_outcome_undated on items;
create trigger items_outcome_undated before insert or update on items for each row execute function items_outcome_undated();

create or replace function items_right_history()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
  values (new.id, new.org_id, 'decision_right', old.decision_right, new.decision_right,
          coalesce(nullif(current_setting('cp.via', true), ''), 'portal'), auth.uid());
  return new;
end $$;
drop trigger if exists items_right_history on items;
create trigger items_right_history after update on items for each row
  when (old.decision_right is distinct from new.decision_right) execute function items_right_history();

-- Who decides can be changed by whoever may change the item, and by the other
-- person on an item kept between two. Nothing else about it changes here.
create or replace function set_decision_right(p_item uuid, p_right text)
returns items language plpgsql security definer set search_path = public as $$
declare i items;
begin
  select * into i from items where id = p_item;
  if i.id is null or i.kind <> 'commitment' or not can_see_item(i)
     or not (can_change_item(i) or (i.level = 'person' and i.requested_by is not distinct from auth.uid())) then
    raise exception 'You can''t change that item.';
  end if;
  update items set decision_right = p_right where id = p_item returning * into i;
  return i;
end $$;
revoke execute on function set_decision_right(uuid, text) from public, anon;
grant execute on function set_decision_right(uuid, text) to authenticated;

-- 2. The library ------------------------------------------------------------

insert into ritual_library (key, name, filter, minutes, settings, practice, practice_shows)
values
  ('light_check_in', 'Lightweight check-in', 'discussion', 15,
   $j${"prompts":["How are you, really?","How do you feel about last week?","What are you doing this week?","How can I help?"]}$j$::jsonb,
   E'A short, frequent check-in between a manager and each team member. Once a week, 15 minutes.\n\nOpen with a people-first question, so connection and purpose get airtime alongside the work. It''s hard to be motivated when your leader barely knows you or doesn''t seem to care whether you succeed.\n\nIt''s a good way to start building PACT with less formal, regular conversations, and it''s the least every leader should do. Move to the full PACT one-to-one when you''re both ready.',
   'open'),
  ('decision_rights', 'Decision rights', 'commitments', 5,
   $j${"show":"outcomes","prompts":["Where are you ready for more say?"]}$j$::jsonb,
   E'Delegate outcomes, not just tasks. Then make sure you both know who decides what. For each outcome, agree which one applies:\n\n1. **Decide and act.** Make the decision and take action on your own.\n2. **Decide and share.** Make the decision, then tell me.\n3. **Consult, then decide.** Ask me for context before you decide.\n4. **Decide together.** Gather options, and we decide before you act.\n\nThis builds ownership while giving support. As someone''s capabilities grow, relax their decision rights. The more leaders practice this and avoid rescuing, the more everyone feels coordinated, productive and accomplished in working toward a common purpose.\n\nSkip it when nothing new has been handed over and nothing needs to change.',
   'open')
on conflict (key) do update
  set name = excluded.name, filter = excluded.filter, minutes = excluded.minutes,
      settings = excluded.settings, practice = excluded.practice, practice_shows = excluded.practice_shows
  where (ritual_library.name, ritual_library.filter, ritual_library.minutes, ritual_library.settings, ritual_library.practice)
        is distinct from (excluded.name, excluded.filter, excluded.minutes, excluded.settings, excluded.practice);

-- 3. Seeding ----------------------------------------------------------------

-- seed_system as R11.9.1 left it, with Decision rights in the PACT one-to-one
-- after Accountability, and the Lightweight check-in system.
create or replace function seed_system(o uuid, k text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  sys uuid;
  nm text; descr text; was text;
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
    ('leadership_team',    'Leadership Team Meeting',   'Weekly, 90 minutes: the scorecard, rocks, to-dos and issues.'),
    ('standup',            'Standup',                   'Weekdays, 15 minutes. Meets, or only checks in.'),
    ('pact',               'PACT one-to-one',           'Weekly, about 55 minutes. The direct report leads.'),
    ('leadership_council', 'Leadership Council',        'Monthly, 60 minutes: headlines, insights and one or two topics.'),
    ('team_council',       'Team Council',              'Monthly, 60 minutes: context, progress and relevance.'),
    ('strategy_refresh',   'Quarterly Strategy Refresh', 'Quarterly, half to a full day: close the quarter and set the next one.'),
    ('strategy_annual',    'Annual Strategy Refresh',   'Yearly, a one or two day offsite: renew the vision, close the year and set the next one.'),
    ('same_page',          'Same Page Meeting',         'Monthly, 2 to 4 hours, for the visionary and the integrator.'),
    ('light_check_in',     'Lightweight check-in',      'Weekly, 15 minutes. A manager and one team member.')
  ) as x(k, nm, d) where x.k = seed_system.k;
  if nm is null then raise exception 'No seeded system called %', k; end if;
  was := coalesce(current_setting('cp.seeding', true), '');
  perform set_config('cp.seeding', 'on', true);
  -- An org that already has a system of that name keeps it; the agenda goes on it.
  select id into sys from system_categories where org_id = o and lower(trim(name)) = lower(nm) limit 1;
  if sys is null then
    insert into system_categories (org_id, name, description, seeded_from, position, created_by, rules)
    values (o, nm, descr, k, 50, null, seed_rules(k)) returning id into sys;
  else
    update system_categories set seeded_from = k, archived = false, description = coalesce(description, descr), rules = coalesce(rules, seed_rules(k)) where id = sys;
  end if;

  for r in
    select * from (values
      -- system, part, position, delay, ready-made ritual, minutes here
      ('leadership_team', 'before', 0, null::int, 'session_invite', null::int),
      ('leadership_team', 'before', 1, -1440, 'status_request', null),
      ('leadership_team', 'meeting', 0, null, 'behavior_of_the_week', null),
      ('leadership_team', 'meeting', 1, null, 'recognize', null),
      ('leadership_team', 'meeting', 2, null, 'scorecard_review', null),
      ('leadership_team', 'meeting', 3, null, 'rock_standup', null),
      ('leadership_team', 'meeting', 4, null, 'todos', null),
      ('leadership_team', 'meeting', 5, null, 'issue_resolution', null),
      ('leadership_team', 'meeting', 6, null, 'wrap_up', null),
      ('leadership_team', 'after', 0, 0, 'wrap_up', null),
      ('standup', 'before', 0, -30, 'check_in', null),
      ('standup', 'meeting', 0, null, 'check_in', null),
      ('standup', 'meeting', 1, null, 'due_today', null),
      ('standup', 'meeting', 2, null, 'blockers', null),
      ('pact', 'before', 0, null, 'session_invite', null),
      ('pact', 'before', 1, -2880, 'topics', null),
      ('pact', 'meeting', 0, null, 'topics', null),
      ('pact', 'meeting', 1, null, 'people_first', null),
      ('pact', 'meeting', 2, null, 'accountability', null),
      ('pact', 'meeting', 3, null, 'decision_rights', null),
      ('pact', 'meeting', 4, null, 'coaching', null),
      ('pact', 'meeting', 5, null, 'transparent_feedback', null),
      ('pact', 'after', 0, 0, 'wrap_up', null),
      ('leadership_council', 'before', 0, -10080, 'rsvp', null),
      ('leadership_council', 'before', 1, -4320, 'headlines', null),
      ('leadership_council', 'before', 2, -2880, 'insights', null),
      ('leadership_council', 'meeting', 0, null, 'headlines', null),
      ('leadership_council', 'meeting', 1, null, 'insights', null),
      ('leadership_council', 'meeting', 2, null, 'one_two_topics', null),
      ('leadership_council', 'meeting', 3, null, 'wrap_up', 5),
      ('leadership_council', 'after', 0, 0, 'wrap_up', null),
      ('team_council', 'before', 0, null, 'session_invite', null),
      ('team_council', 'before', 1, -2880, 'headlines', null),
      ('team_council', 'meeting', 0, null, 'context', null),
      ('team_council', 'meeting', 1, null, 'progress_relevance_mood', null),
      ('team_council', 'meeting', 2, null, 'closure', null),
      ('team_council', 'after', 0, 0, 'closure', null),
      ('strategy_refresh', 'before', 0, null, 'session_invite', null),
      ('strategy_refresh', 'before', 1, -20160, 'rsvp', null),
      ('strategy_refresh', 'before', 2, -10080, 'pre_work', null),
      ('strategy_refresh', 'meeting', 0, null, 'recognize', 30),
      ('strategy_refresh', 'meeting', 1, null, 'vision_scorecard', null),
      ('strategy_refresh', 'meeting', 2, null, 'quarterly_goal_review', null),
      ('strategy_refresh', 'meeting', 3, null, 'quarterly_rock_review', null),
      ('strategy_refresh', 'meeting', 4, null, 'quarter_focus', null),
      ('strategy_refresh', 'meeting', 5, null, 'solve_top_issues', null),
      ('strategy_refresh', 'meeting', 6, null, 'wrap_up', 15),
      ('strategy_refresh', 'after', 0, 0, 'wrap_up', null),
      ('strategy_annual', 'before', 0, null, 'session_invite', null),
      ('strategy_annual', 'before', 1, -40320, 'rsvp', null),
      ('strategy_annual', 'before', 2, -20160, 'pre_work', null),
      ('strategy_annual', 'meeting', 0, null, 'recognize', 30),
      ('strategy_annual', 'meeting', 1, null, 'three_year_context', null),
      ('strategy_annual', 'meeting', 2, null, 'vision_scorecard', 90),
      ('strategy_annual', 'meeting', 3, null, 'theme_review', null),
      ('strategy_annual', 'meeting', 4, null, 'annual_goal_review', null),
      ('strategy_annual', 'meeting', 5, null, 'annual_rock_review', null),
      ('strategy_annual', 'meeting', 6, null, 'quarter_focus', null),
      ('strategy_annual', 'meeting', 7, null, 'solve_top_issues', 120),
      ('strategy_annual', 'meeting', 8, null, 'wrap_up', 15),
      ('strategy_annual', 'after', 0, 0, 'wrap_up', null),
      -- Same Page Meeting: the same rituals, worded for two people.
      ('same_page', 'before', 0, null, 'session_invite', null),
      ('same_page', 'meeting', 0, null, 'check_in', 20),
      ('same_page', 'meeting', 1, null, 'accountability', null),
      ('same_page', 'meeting', 2, null, 'key_milestones', null),
      ('same_page', 'meeting', 3, null, 'coaching', 40),
      ('same_page', 'meeting', 4, null, 'transparent_feedback', 20),
      ('same_page', 'meeting', 5, null, 'issue_resolution', 60),
      ('same_page', 'meeting', 6, null, 'wrap_up', null),
      ('same_page', 'after', 0, 0, 'wrap_up', null),
      ('light_check_in', 'before', 0, null, 'session_invite', null),
      ('light_check_in', 'meeting', 0, null, 'light_check_in', null)
    ) as t(sk, part, pos, delay, lib, mins)
    where t.sk = seed_system.k
  loop
    rid := seed_ritual(o, k, r.lib);
    insert into ritual_systems (ritual_id, system_category_id, part, position, delay_minutes, minutes, settings)
    values (rid, sys, r.part, r.pos, case when r.part = 'meeting' then null else r.delay end,
            (select coalesce(r.mins, l.minutes) from ritual_library l, rituals x
              where r.part = 'meeting' and l.key = r.lib and x.id = rid and x.minutes is distinct from coalesce(r.mins, l.minutes)),
            seed_slot(k, r.lib, r.part))
    on conflict (ritual_id, system_category_id, part) do nothing;
  end loop;
  perform set_config('cp.seeding', was, true);
  return sys;
end $$;
revoke execute on function seed_system(uuid, text) from public, anon;
grant execute on function seed_system(uuid, text) to authenticated, service_role;

-- A new organization starts with all of them.
create or replace function seed_r9_systems(o uuid) returns void language plpgsql security definer set search_path = public as $$
declare k text; was text := coalesce(current_setting('cp.seeding', true), '');
begin
  foreach k in array array['leadership_team','standup','pact','leadership_council','team_council','strategy_refresh','strategy_annual','same_page','light_check_in'] loop
    perform seed_system(o, k);
  end loop;
  perform seed_highlights(o);
  perform set_config('cp.seeding', 'on', true);
  perform seed_ritual(o, 'attendance', 'attendance_log');
  perform set_config('cp.seeding', was, true);
end $$;
revoke execute on function seed_r9_systems(uuid) from public, anon, authenticated;
grant execute on function seed_r9_systems(uuid) to service_role;

-- 4. Miles never looks at one-to-ones ---------------------------------------

-- A session every member can open: published, organization-wide or an open
-- team's, never a one-to-one, a private rhythm or a round of proposals.
create or replace function miles_run_open(p_org uuid, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from iterations i join organizations o on o.id = i.org_id
      left join rhythms h on h.id = i.rhythm_id
      left join system_categories s on s.id = i.system_category_id
      left join rituals x on x.id = i.ritual_id
     where i.id = p_id and i.org_id = p_org and not i.is_draft and not i.archived and not i.live_here and i.about_id is null
       and i.status is distinct from 'live' and i.status is distinct from 'open'
       and not coalesce((to_jsonb(i) ->> 'is_example')::boolean, false)
       and weekly_open_team(i.team_id)
       and (i.rhythm_id is null or (o.rhythms_enabled and (h.visibility = 'org' or h.audience = 'org') and weekly_open_team(h.team_id)))
       and not is_one_to_one(s.seeded_from, case when i.system_category_id is null then x.seeded_from end) and not coalesce(s.is_example, false));
$$;
revoke execute on function miles_run_open(uuid, uuid) from public, anon, authenticated;

/** A behavior, ritual or system Miles may talk about: its name and current words, or null. */
create or replace function miles_record(p_org uuid, p_kind text, p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'behavior' then (select jsonb_build_object('title', weekly_text(b.title, 120), 'text', weekly_text(b.description, 1200)) from behaviors b
       where b.id = p_id and b.org_id = p_org and not b.is_draft and not coalesce(b.archived, false) and not coalesce(b.is_example, false))
    when 'ritual' then (select jsonb_build_object('title', weekly_text(r.name, 120), 'text', weekly_text(concat_ws(' ', r.description, r.practice), 1200)) from rituals r
       where r.id = p_id and r.org_id = p_org and not r.archived and not coalesce((to_jsonb(r) ->> 'is_example')::boolean, false))
    when 'system' then (select jsonb_build_object('title', weekly_text(s.name, 120), 'text', weekly_text(concat_ws(' ', s.description, s.rules), 1200)) from system_categories s
       where s.id = p_id and s.org_id = p_org and not s.archived and not coalesce(s.is_example, false) and not is_one_to_one(s.seeded_from))
  end;
$$;
revoke execute on function miles_record(uuid, text, uuid) from public, anon, authenticated;

-- 5. What a one-to-one makes stays between the two ----------------------------

-- Whether a session is a one-to-one: by its system (its own, its parent's or its
-- rhythm's), or by its ritual when there is none.
create or replace function session_one_to_one(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(bool_or(is_one_to_one(s.seeded_from, case when x.system is null then r.seeded_from end)), false)
    from iterations i
    left join iterations p on p.id = i.parent_id
    left join rhythms h on h.id = coalesce(i.rhythm_id, p.rhythm_id)
   cross join lateral (select coalesce(i.system_category_id, p.system_category_id, h.system_category_id) as system) x
    left join system_categories s on s.id = x.system
    left join rituals r on r.id = i.ritual_id
   where i.id = p_iteration;
$$;
revoke execute on function session_one_to_one(uuid) from public, anon, authenticated;

-- Who a session is between: its rhythm's people, or without one, whoever was
-- invited, came in or recorded it.
create or replace function session_between(p_iteration uuid)
returns uuid[] language sql stable security definer set search_path = public as $$
  with i as (
    select coalesce(p.id, i.id) id, i.org_id, coalesce(i.rhythm_id, p.rhythm_id) rhythm,
           coalesce(p.live_invites, i.live_invites) invites, coalesce(p.recorded_by, i.recorded_by) recorder
      from iterations i left join iterations p on p.id = i.parent_id where i.id = p_iteration),
  who as (
    select x.user_id from i join rhythm_people x on x.rhythm_id = i.rhythm
    union select t.user_id from i join rhythms h on h.id = i.rhythm join team_members t on t.team_id = h.team_id and t.left_on is null
    union select m.user_id from i join rhythms h on h.id = i.rhythm and h.audience = 'org' join memberships m on m.org_id = i.org_id and not coalesce(m.inactive, false)
    union select x.user_id from i join session_people x on x.iteration_id = i.id where i.rhythm is null
    union select unnest(i.invites) from i where i.rhythm is null
    union select i.recorder from i where i.rhythm is null)
  select coalesce(array_agg(user_id), '{}') from who where user_id is not null;
$$;
revoke execute on function session_between(uuid) from public, anon, authenticated;

-- An item made in a one-to-one (or first tied to one, as a run saved on one
-- screen does) is seen by the two people on it, however it was made. Whoever
-- owns it can share it wider afterwards. Never widens an item.
create or replace function items_one_to_one()
returns trigger language plpgsql security definer set search_path = public as $$
declare ids uuid[]; me uuid;
begin
  if tg_op = 'UPDATE' then
    if old.source_iteration_id is not null then return new; end if;
  end if;
  if new.source_iteration_id is null or new.kind = 'notice' or not session_one_to_one(new.source_iteration_id) then return new; end if;
  me := coalesce(new.created_by, auth.uid());
  new.owner_id := coalesce(new.owner_id, me);
  if new.level = 'private' then return new; end if;
  new.level := 'person';
  new.team_id := null;
  ids := session_between(new.source_iteration_id);
  -- Not exactly two: it stays with whoever it already names.
  if cardinality(ids) = 2 and not coalesce(new.requested_by = any (ids) and new.requested_by <> me, false) then
    select u into new.requested_by from unnest(ids) u where u <> case when me = any (ids) then me else new.owner_id end limit 1;
  end if;
  return new;
end $$;
revoke execute on function items_one_to_one() from public, anon, authenticated;
drop trigger if exists items_one_to_one on items;
create trigger items_one_to_one before insert or update of source_iteration_id on items
  for each row execute function items_one_to_one();

-- email_item_create as R9.27 left it, and it keeps who else an item is for: a
-- reply about a one-to-one that has no session yet.
create or replace function email_item_create(p_user uuid, p_org uuid, p_fields jsonb, p_change text)
returns uuid language plpgsql security definer set search_path = public as $$
declare r items; other uuid := (p_fields->>'requested_by')::uuid;
begin
  if not exists (select 1 from memberships where org_id = p_org and user_id = p_user) then raise exception 'Not a member.'; end if;
  if other is not null and not exists (select 1 from memberships where org_id = p_org and user_id = other) then raise exception 'Not a member.'; end if;
  perform email_act_as(p_user, p_change);
  insert into items (org_id, kind, level, team_id, title, body, owner_id, created_by, requested_by, due_on, priority, issue_type, source, source_iteration_id, state)
  values (p_org, p_fields->>'kind', coalesce(p_fields->>'level', 'org'), (p_fields->>'team_id')::uuid, p_fields->>'title', nullif(p_fields->>'body', ''),
          p_user, p_user, other, (p_fields->>'due_on')::date, (p_fields->>'priority')::int, p_fields->>'issue_type', 'email',
          (p_fields->>'source_iteration_id')::uuid, 'open')
  returning * into r;
  update item_events set change_id = p_change where item_id = r.id and change_id is null;
  return r.id;
end $$;
revoke execute on function email_item_create(uuid, uuid, jsonb, text) from public, anon, authenticated;

-- Follow-through ------------------------------------------------------------

-- As R8's, less outcomes with no date: they are neither kept nor missed.
create or replace function my_follow_through(p_org uuid)
returns json language sql stable security definer set search_path = public as $$
  with mine as (
    select * from items i
     where i.org_id = p_org and i.owner_id = auth.uid() and i.kind = 'commitment' and not i.is_draft
  ),
  q as (select quarter_start(p_org, portal_today()) as start),
  quarter as (
    select m.* from mine m, q
     where coalesce(m.closed_at::date, m.due_on) >= q.start
       and (m.state in ('done','cancelled') or m.due_on < portal_today())
       and not (m.decision_right is not null and m.due_on is null and m.outcome is null)
  ),
  last_broken as (
    select max(coalesce(case when m.outcome in ('late','missed') then m.first_due_on end,
                        case when m.state not in ('done','cancelled') then m.due_on end)) as d
      from mine m
     where m.outcome in ('late','missed')
        or (m.state not in ('done','cancelled') and m.due_on < portal_today())
  ),
  first_made as (select min(created_at)::date as d from mine)
  select json_build_object(
    'quarter_start', (select start from q),
    'closed', (select count(*) from quarter),
    'honored', (select count(*) from quarter where outcome in ('kept','kept_moved','cancelled_in_time')),
    'kept_first_date', (select count(*) from quarter where outcome = 'kept'),
    'moved_in_time', (select count(*) from quarter where outcome = 'kept_moved'),
    'cancelled_in_time', (select count(*) from quarter where outcome = 'cancelled_in_time'),
    'broken', (select count(*) from quarter
                where outcome in ('late','missed') or (state not in ('done','cancelled') and due_on < portal_today())),
    'last_broken_on', (select d from last_broken),
    'word_kept_weeks', case when (select d from first_made) is null then 0
      else ((portal_today() - greatest(coalesce((select d from last_broken), (select d from first_made)),
                                       (select d from first_made))) / 7) end,
    'open', (select count(*) from mine where state not in ('done','cancelled')),
    'overdue', (select count(*) from mine where state not in ('done','cancelled') and due_on < portal_today())
  )
  where is_member(p_org);
$$;

-- 6. Organizations already here (once) --------------------------------------

-- Each gets the check-in and its system, and Decision rights after
-- Accountability in its PACT one-to-one (last where there is none). A ritual of
-- either name already there is left as it is and nothing is added for it. An
-- archived PACT one-to-one is not touched. The history shows a portal update.
do $r11111$
declare o record; s record; rid uuid; at_pos int;
begin
  if exists (select 1 from data_marks where mark = 'r11.11.1') then return; end if;
  perform set_config('cp.via', 'migration', true);
  for o in select id from organizations order by created_at loop
    if not exists (select 1 from rituals where org_id = o.id and lower(trim(name)) = 'lightweight check-in') then
      -- A system of theirs by that name is theirs: only the ritual is added.
      if exists (select 1 from system_categories where org_id = o.id and lower(trim(name)) = 'lightweight check-in') then
        perform seed_ritual(o.id, 'light_check_in', 'light_check_in');
      else
        perform seed_system(o.id, 'light_check_in');
      end if;
    end if;

    continue when exists (select 1 from rituals where org_id = o.id and lower(trim(name)) = 'decision rights');
    rid := seed_ritual(o.id, 'pact', 'decision_rights');
    for s in select id from system_categories where org_id = o.id and seeded_from = 'pact' and not archived loop
      -- Accountability by its name, or the one that works from these sessions if renamed.
      select rs.position + 1 into at_pos from ritual_systems rs join rituals x on x.id = rs.ritual_id
       where rs.system_category_id = s.id and rs.part = 'meeting'
         and (lower(trim(x.name)) = 'accountability' or (x.filter = 'commitments' and x.settings ->> 'from' = 'sessions'))
       order by (lower(trim(x.name)) = 'accountability') desc, rs.position limit 1;
      if at_pos is null then
        select coalesce(max(position) + 1, 0) into at_pos from ritual_systems where system_category_id = s.id and part = 'meeting';
      end if;
      update ritual_systems set position = position + 1 where system_category_id = s.id and part = 'meeting' and position >= at_pos;
      insert into ritual_systems (ritual_id, system_category_id, part, position) values (rid, s.id, 'meeting', at_pos);
      update system_categories set description = 'Weekly, about 55 minutes. The direct report leads.'
       where id = s.id and description = 'Weekly, about 50 minutes. The direct report leads.';
    end loop;
  end loop;
  insert into data_marks (mark) values ('r11.11.1');
end $r11111$;
