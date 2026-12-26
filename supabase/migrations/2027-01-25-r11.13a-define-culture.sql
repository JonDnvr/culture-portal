-- R11.13 part 1: Define your culture. An add-on that starts off for every
-- organization, with two systems (Gather and Refine) and one new ritual filter,
-- the Workshop board. Safe to run twice. Nothing is changed for anyone until a
-- leader turns the group on.

-- 1. A package that starts off ----------------------------------------------

alter table packages add column if not exists starts_off boolean not null default false;

insert into packages (key, name, kind, level, position, about, systems, needs_execute, starts_off) values
  ('define_culture', 'Define your culture', 'addon', null, 8,
   'Gather what people see and want, then group, vote and write your behaviors and values.',
   '{culture_gather,culture_refine}', false, true)
on conflict (key) do update
  set name = excluded.name, kind = excluded.kind, level = excluded.level, position = excluded.position,
      about = excluded.about, systems = excluded.systems, needs_execute = excluded.needs_execute, starts_off = excluded.starts_off;

-- The system keys an org has off. No row: everything is on, except what starts off.
create or replace function systems_off(o uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from rollouts where org_id = o)
    then (select coalesce(array_agg(s), '{}') from rollouts r, packages p, unnest(p.systems) s
           where r.org_id = o and not (s = any (package_systems(r.stage, r.addons))))
    else (select coalesce(array_agg(s), '{}') from packages p, unnest(p.systems) s where p.starts_off) end;
$$;
revoke execute on function systems_off(uuid) from public, anon, authenticated;

create or replace function rollout_row(o uuid)
returns rollouts language plpgsql security definer set search_path = public as $$
declare r rollouts;
begin
  insert into rollouts (org_id, stage, addons)
  select o, 4, array(select key from packages where kind = 'addon' and not starts_off order by position)
  on conflict (org_id) do nothing;
  select * into r from rollouts where org_id = o for update;
  return r;
end $$;
revoke execute on function rollout_row(uuid) from public, anon, authenticated;

create or replace function rollout_status(o uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare r rollouts; ex boolean; weeks int; needed int; nxt packages;
begin
  if not (coalesce(is_member(o), false) or is_platform_admin() or auth.role() = 'service_role') then
    raise exception 'Not a member of this organization.';
  end if;
  select * into r from rollouts where org_id = o;
  if r.org_id is null then
    r.stage := 4; r.pace := 'steady'; r.not_offered := '{}';
    r.addons := array(select key from packages where kind = 'addon' and not starts_off order by position);
  end if;
  select execute_enabled into ex from organizations where id = o;
  weeks := rollout_weeks(o);
  needed := pace_weeks(r.pace);
  select * into nxt from packages where kind = 'level' and level = r.stage + 1;
  return json_build_object(
    'stage', r.stage, 'addons', r.addons, 'pace', r.pace, 'weeks', weeks, 'needed', needed,
    'ready', case when nxt.key is not null and needed is not null and weeks >= needed
                    and (r.snoozed_until is null or r.snoozed_until <= now())
                    and not (nxt.key = any (r.not_offered)) and (ex or not nxt.needs_execute)
                  then nxt.level end,
    'packages', (select json_agg(json_build_object(
        'key', p.key, 'name', p.name, 'kind', p.kind, 'level', p.level, 'about', p.about,
        'needs_execute', p.needs_execute and not ex,
        'on', case when p.kind = 'level' then p.level <= r.stage else p.key = any (r.addons) end,
        'offered', not (p.key = any (r.not_offered))) order by p.position) from packages p));
end $$;
revoke execute on function rollout_status(uuid) from public, anon;
grant execute on function rollout_status(uuid) to authenticated, service_role;

create or replace function rollout_preview(o uuid, p_stage int, p_addons text[])
returns json language plpgsql stable security definer set search_path = public as $$
declare r rollouts; now_on text[]; new_on text[]; adds uuid[]; hides uuid[]; held uuid[];
begin
  if not can_roll_out(o) then raise exception 'Only leaders, champions and admins change packages.'; end if;
  select * into r from rollouts where org_id = o;
  if r.org_id is null then r.stage := 4; r.addons := array(select key from packages where kind = 'addon' and not starts_off); end if;
  now_on := package_systems(r.stage, r.addons);
  new_on := package_systems(coalesce(p_stage, r.stage), coalesce(p_addons, r.addons));
  select coalesce(array_agg(id), '{}') into adds from system_categories
   where org_id = o and held_by_package and seeded_from = any (new_on);
  select coalesce(array_agg(id), '{}') into hides from system_categories
   where org_id = o and not archived and seeded_from = any (now_on) and not (seeded_from = any (new_on));
  select coalesce(array_agg(id), '{}') into held from system_categories where org_id = o and held_by_package;
  return json_build_object(
    'systems', (select coalesce(json_agg(json_build_object('id', s.id, 'name', s.name, 'about', s.description) order by s.position, s.name), '[]')
      from system_categories s where s.id = any (adds)),
    'new', (select coalesce(json_agg(t.name order by t.name), '[]') from rituals t
             where t.org_id = o and t.held_by_package and exists (select 1 from ritual_systems x where x.ritual_id = t.id and x.system_category_id = any (adds))),
    'kept', (select coalesce(json_agg(t.name order by t.name), '[]') from rituals t
             where t.org_id = o and not t.archived and exists (select 1 from ritual_systems x where x.ritual_id = t.id and x.system_category_id = any (adds))),
    'hidden_systems', (select coalesce(json_agg(s.name order by s.position, s.name), '[]') from system_categories s where s.id = any (hides)),
    'hidden_rituals', (select coalesce(json_agg(t.name order by t.name), '[]') from rituals t
             where t.org_id = o and not t.archived and cardinality(hides) > 0 and ritual_goes(t.id, held || hides)),
    'paused', (select coalesce(json_agg(h.name order by h.name), '[]') from rhythms h
             where h.org_id = o and h.system_category_id = any (hides) and h.paused_at is null and not h.archived));
end $$;
revoke execute on function rollout_preview(uuid, int, text[]) from public, anon;
grant execute on function rollout_preview(uuid, int, text[]) to authenticated;

-- 2. The rituals ------------------------------------------------------------

insert into ritual_library (key, name, filter, minutes, settings, practice, practice_shows)
values
  ('dyc_prework', 'Pre-work', 'workshop_board', 20,
   $j${"step":"prework","gap":"Where is the biggest gap between what we say we value and how we work day to day?","prompts":["Pick one value that matters most in your work. What would we see someone do when they live it, even on a hard day?","Think of someone you admire, or a moment that shaped you. What did they do that others don't?","What has someone here done that built your trust? What wears it down?","What do we do that makes us who we are? What must we start doing to become who we want to be?"]}$j$::jsonb,
   E'About 20 minutes, on your own time. Write one thing you could see someone do on each line. Only you see your answers until the session opens, when each line goes on the board.', 'collapsed'),
  ('dyc_survey', 'What the survey shows', 'workshop_board', 12,
   $j${"step":"survey"}$j$::jsonb,
   E'Look at what people said before the session. Start with the gap between what we say and what we do. Listen for what is true here; don''t argue with it or try to find who said it.', 'collapsed'),
  ('dyc_values', 'From values to behaviors', 'workshop_board', 15,
   $j${"step":"collect","q":0,"names":true,"question":"Pick one value that matters most in your work. What would we see someone do when they live it, even on a hard day?"}$j$::jsonb,
   E'A value on a wall changes nothing until someone can see it. Write what a person would do. Collect everything; no debate yet.', 'collapsed'),
  ('dyc_excellence', 'Learn from excellence', 'workshop_board', 15,
   $j${"step":"collect","q":1,"names":true,"question":"Think of someone you admire, or a moment that shaped you. What did they do that others don't?"}$j$::jsonb,
   E'Tell the story in a sentence, then write what the person did. Small acts count.', 'collapsed'),
  ('dyc_trust', 'Behaviors that build trust', 'workshop_board', 25,
   $j${"step":"collect","q":2,"names":true,"question":"What has someone here done that built your trust? What wears it down?"}$j$::jsonb,
   E'Write what was done, not who failed to do it. Both what builds trust and what wears it down are useful.', 'collapsed'),
  ('dyc_best', 'Us at our best', 'workshop_board', 15,
   $j${"step":"collect","q":3,"names":true,"question":"What do we do that makes us who we are? What must we start doing to become who we want to be?"}$j$::jsonb,
   E'Some of what you write you already do. Some you want to start. Both belong on the board.', 'collapsed'),
  ('dyc_picture', 'Picture three years out', 'workshop_board', 10,
   $j${"step":"talk","prompts":["It's three years from now and things went well. What are we known for?","What do people here do then that they don't do now?"]}$j$::jsonb,
   E'Picture it, then work backwards to what people would do. Add anything you hear to the board.', 'collapsed'),
  ('dyc_promise', 'One ritual, one promise', 'workshop_board', 10,
   $j${"step":"talk","prompts":["What is one regular habit that would help us live what we wrote?","What will you do before we meet again?"]}$j$::jsonb,
   E'End with something small and real. Each person makes one promise they can keep.', 'collapsed'),
  ('dyc_cover', 'Have we covered it?', 'workshop_board', 10,
   $j${"step":"cover","cq":{"Character":"Who are we when it costs us?","Connection":"How do we treat people?","Craft":"How do we make decisions and do our work?","Cause":"Who is this for? What impact will we make?","Change":"How do we adapt, grow, and accept to stay significant?","Cheer":"What brings joy? How do we recognize progress and stay sharp?"}}$j$::jsonb,
   E'A question, not a quota. Talk about the ones that look thin, and say so if they are fine as they are.', 'collapsed'),
  ('dyc_group', 'Group', 'workshop_board', 15,
   $j${"step":"group","movers":"all"}$j$::jsonb,
   E'Put notes together when they ask for the same thing. Keep original wording. Leave apart what is only related.', 'collapsed'),
  ('dyc_vote', 'Vote', 'workshop_board', 5,
   $j${"step":"vote"}$j$::jsonb,
   E'Which of these would change the most here? Vote quietly, on your own. Counts stay hidden until everyone is done.', 'collapsed'),
  ('dyc_choose', 'Choose', 'workshop_board', 20,
   $j${"step":"choose"}$j$::jsonb,
   E'The vote sorted the list. Spend your time on the ones people disagree on, and settle each together.', 'collapsed'),
  ('dyc_write', 'Write it so you can see it', 'workshop_board', 40,
   $j${"step":"write"}$j$::jsonb,
   E'Work in pairs and take a few each. A good one is something you could watch someone do, is specific to you and helps when things go wrong.', 'collapsed'),
  ('dyc_name_values', 'Name the values', 'workshop_board', 20,
   $j${"step":"values"}$j$::jsonb,
   E'Which behaviors belong together? Name what they have in common in a word or two. Two to seven values.', 'collapsed'),
  ('dyc_review', 'Make it ours', 'workshop_board', null,
   $j${"step":"review"}$j$::jsonb,
   E'Ask for input on the drafts before the wording is agreed. Over a week, on your own time, say which would matter most and which would be hardest, and suggest wording.', 'collapsed'),
  ('dyc_practice', 'How to practice it', 'workshop_board', null,
   $j${"step":"practice"}$j$::jsonb,
   E'Once the wording is agreed, fill in how to live each one. Miles can draft them; a person approves each.', 'collapsed')
on conflict (key) do update
  set name = excluded.name, filter = excluded.filter, minutes = excluded.minutes,
      settings = excluded.settings, practice = excluded.practice, practice_shows = excluded.practice_shows
  where (ritual_library.name, ritual_library.filter, ritual_library.minutes, ritual_library.settings, ritual_library.practice)
        is distinct from (excluded.name, excluded.filter, excluded.minutes, excluded.settings, excluded.practice);

-- One ready-made ritual in an org: the one of that name, or made from the
-- library. A workshop one is only the same when it shows the same screen, so an
-- org's own "Group" or "Pre-work" is never taken for it.
create or replace function seed_ritual(o uuid, k text, lib text)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; l ritual_library;
begin
  select * into l from ritual_library where key = lib;
  if l.key is null then raise exception 'No ready-made ritual called %', lib; end if;
  if lib = 'behavior_of_the_week' then
    select id into rid from rituals where org_id = o and applies_to_all order by created_at limit 1;
    if rid is not null then
      update rituals set minutes = l.minutes where id = rid and minutes is null;
      return rid;
    end if;
  end if;
  select id into rid from rituals where org_id = o and lower(trim(name)) = lower(l.name) and applies_to_all is not true
     and (l.filter <> 'workshop_board' or (filter = l.filter and settings ->> 'step' = l.settings ->> 'step'))
   order by created_at limit 1;
  if rid is null then
    insert into rituals (org_id, name, practice, filter, minutes, settings, practice_shows, seeded_from, folded, created_by)
    values (o, l.name, l.practice, l.filter, l.minutes, l.settings, l.practice_shows, k, true, null)
    returning id into rid;
  end if;
  return rid;
end $$;
revoke execute on function seed_ritual(uuid, text, text) from public, anon, authenticated;

-- seed_system as R11.12 left it, with Gather and Refine. They are made only when
-- the group is turned on: seed_r9_systems does not list them.
create or replace function seed_system(o uuid, k text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  sys uuid; held boolean;
  nm text; descr text; was text; pkg text;
  r record;
  rid uuid;
begin
  if auth.uid() is not null and not can_roll_out(o) then
    raise exception 'Only leaders, champions and admins add systems.';
  end if;
  if auth.uid() is not null and k = any (systems_off(o)) then
    select name into pkg from packages where k = any (systems);
    raise exception 'This is in the % package. Turn that on first.', pkg;
  end if;
  select id, held_by_package into sys, held from system_categories where org_id = o and seeded_from = k limit 1;
  if sys is not null then
    if not held then
      update system_categories set archived = false where id = sys;
      perform apply_rollout(o);
    end if;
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
    ('light_check_in',     'Lightweight check-in',      'Weekly, 15 minutes. A manager and one team member.'),
    ('thinking_time',      'Thinking time',             'Weekly, 2 hours, on your own.'),
    ('culture_gather',     'Gather',                    'About 1 hour 45 minutes: collect what people see and want.'),
    ('culture_refine',     'Refine',                    'About 1 hour 50 minutes: group, vote and write.')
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
      ('light_check_in', 'meeting', 0, null, 'light_check_in', null),
      ('thinking_time', 'before', 0, null, 'session_invite', null),
      ('thinking_time', 'meeting', 0, null, 'thinking_time', null),
      ('culture_gather', 'before', 0, null, 'session_invite', null),
      ('culture_gather', 'before', 1, -10080, 'dyc_prework', null),
      ('culture_gather', 'meeting', 0, null, 'dyc_survey', null),
      ('culture_gather', 'meeting', 1, null, 'dyc_values', null),
      ('culture_gather', 'meeting', 2, null, 'dyc_excellence', null),
      ('culture_gather', 'meeting', 3, null, 'dyc_trust', null),
      ('culture_gather', 'meeting', 4, null, 'dyc_best', null),
      ('culture_gather', 'meeting', 5, null, 'dyc_picture', null),
      ('culture_gather', 'meeting', 6, null, 'dyc_promise', null),
      ('culture_refine', 'before', 0, null, 'session_invite', null),
      ('culture_refine', 'meeting', 0, null, 'dyc_cover', null),
      ('culture_refine', 'meeting', 1, null, 'dyc_group', null),
      ('culture_refine', 'meeting', 2, null, 'dyc_vote', null),
      ('culture_refine', 'meeting', 3, null, 'dyc_choose', null),
      ('culture_refine', 'meeting', 4, null, 'dyc_write', null),
      ('culture_refine', 'meeting', 5, null, 'dyc_name_values', null),
      ('culture_refine', 'after', 0, 0, 'dyc_review', null),
      ('culture_refine', 'after', 1, 10080, 'dyc_practice', null)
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
  perform apply_rollout(o);
  return sys;
end $$;
revoke execute on function seed_system(uuid, text) from public, anon;
grant execute on function seed_system(uuid, text) to authenticated, service_role;

-- 3. The board ----------------------------------------------------------------

-- One open board per organization. No foreign keys into behaviors or values:
-- a second path between them would break the app's embedded selects.
create table if not exists boards (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  status     text not null default 'open' check (status in ('open', 'closed')),
  seq        bigint not null default 0,
  aim        int not null default 12 check (aim between 6 and 30),
  each       int check (each between 1 and 10),
  vote       text not null default 'none' check (vote in ('none', 'open', 'paused', 'closed')),
  round      int not null default 1,
  pool       uuid[],
  thin       text[],
  fine       text[] not null default '{}',
  created_by uuid,
  created_at timestamptz not null default now(),
  closed_at  timestamptz
);
create unique index if not exists boards_one_open on boards (org_id) where status = 'open';

create table if not exists board_sessions (
  board_id     uuid not null references boards(id) on delete cascade,
  iteration_id uuid not null references iterations(id) on delete cascade,
  primary key (board_id, iteration_id)
);

create table if not exists board_values (
  id       uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards(id) on delete cascade,
  name     text not null default '',
  value_id uuid,
  position int not null default 0
);

-- A card is what is voted on: one note, or several grouped.
create table if not exists board_cards (
  id          uuid primary key default gen_random_uuid(),
  board_id    uuid not null references boards(id) on delete cascade,
  title       text,
  state       text check (state in ('in', 'talk', 'no')),
  behavior_id uuid,
  value_id    uuid,
  moved_by    uuid,
  checks      int[] not null default '{}',
  saved_value uuid
);
create index if not exists board_cards_board on board_cards (board_id);

create table if not exists board_notes (
  id         uuid primary key default gen_random_uuid(),
  board_id   uuid not null references boards(id) on delete cascade,
  card_id    uuid not null references board_cards(id) on delete cascade,
  q          int check (q between 0 and 3),
  body       text not null check (length(body) between 1 and 500),
  category   text check (category in ('Character', 'Connection', 'Craft', 'Cause', 'Change', 'Cheer')),
  by_user    uuid not null,
  moved_by   uuid,
  seq        bigint generated always as identity
);
create index if not exists board_notes_board on board_notes (board_id);

-- A vote sits on a note of its card, so it follows the card however notes are
-- regrouped, and an undo puts it back with no arithmetic.
create table if not exists board_votes (
  board_id uuid not null references boards(id) on delete cascade,
  note_id  uuid not null references board_notes(id) on delete cascade,
  user_id  uuid not null,
  round    int not null,
  n        int not null check (n > 0),
  primary key (note_id, user_id, round)
);
create index if not exists board_votes_board on board_votes (board_id, round);

create table if not exists board_done (
  board_id uuid not null references boards(id) on delete cascade,
  user_id  uuid not null,
  primary key (board_id, user_id)
);

create table if not exists board_moves (
  id       bigint generated always as identity primary key,
  board_id uuid not null references boards(id) on delete cascade,
  by_user  uuid not null,
  what     text not null,
  undo     jsonb not null
);

-- Pre-work, private to its author. Once a session starts, each line is a note.
create table if not exists board_prework (
  id        uuid primary key default gen_random_uuid(),
  org_id    uuid not null references organizations(id) on delete cascade,
  user_id   uuid not null,
  q         int not null check (q between 0 and 3),
  body      text not null check (length(body) <= 4000),
  boarded   boolean not null default false
);
create unique index if not exists board_prework_waiting on board_prework (org_id, user_id, q) where not boarded;

-- The gap question never goes on the board. No id and no time: nothing in a row
-- says who wrote which. board_id is all zeros until the org has a board.
create table if not exists board_gaps (
  org_id   uuid not null references organizations(id) on delete cascade,
  board_id uuid not null default '00000000-0000-0000-0000-000000000000',
  user_id  uuid not null,
  body     text not null check (length(body) <= 4000),
  primary key (org_id, board_id, user_id)
);

do $$
declare t text;
begin
  foreach t in array array['boards', 'board_sessions', 'board_values', 'board_cards', 'board_notes', 'board_votes', 'board_done', 'board_moves', 'board_prework', 'board_gaps'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant all on %I to service_role', t);
  end loop;
end $$;

-- Who may see and work on a board: people who were in a session that used it,
-- and the leaders, champions and admins of its organization.
create or replace function board_can(b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from boards x where x.id = b and is_member(x.org_id) and (
    coalesce(can_lead(x.org_id), false)
    or exists (select 1 from board_sessions s join session_people p on p.iteration_id = s.iteration_id
                where s.board_id = b and p.user_id = auth.uid())));
$$;

-- Whether whoever started a session may lead the organization. recorded_by is
-- the signed-in person on every insert, so a session can't claim another's.
create or replace function board_by_lead(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from iterations i where i.id = p_iteration and (
    exists (select 1 from platform_admins a where a.user_id = i.recorded_by)
    or exists (select 1 from memberships m where m.org_id = i.org_id and m.user_id = i.recorded_by and m.role in ('leader', 'admin', 'champion', 'owner'))));
$$;

-- A session the board belongs in: Gather or Refine, or one whose agenda, as the
-- database has it, holds a Workshop board ritual. The blocks written on the
-- session count only when a leader started it.
create or replace function board_session_ok(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from iterations i where i.id = p_iteration and (
    exists (select 1 from system_categories s where s.id = i.system_category_id and s.org_id = i.org_id and s.seeded_from in ('culture_gather', 'culture_refine'))
    or exists (select 1 from rituals r where r.org_id = i.org_id and not r.archived
                 and (r.filter = 'workshop_board' or exists (select 1 from ritual_filters f where f.id = r.custom_filter_id and f.base = 'workshop_board'))
                 and (r.id = i.ritual_id
                      or exists (select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id and s.org_id = i.org_id
                                  where x.ritual_id = r.id and x.system_category_id = i.system_category_id)
                      or (board_by_lead(i.id) and jsonb_typeof(i.live_blocks) = 'array'
                          and exists (select 1 from jsonb_array_elements(i.live_blocks) k where k ->> 'ritual_id' = r.id::text))))));
$$;

-- A live Gather started by a leader: what releases pre-work and the gap answers.
create or replace function board_gather(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select board_by_lead(p_iteration) and exists (select 1 from iterations i join system_categories s on s.id = i.system_category_id and s.org_id = i.org_id
     where i.id = p_iteration and s.seeded_from = 'culture_gather' and i.status is distinct from 'open' and i.async_until is null);
$$;

create or replace function board_leads(b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from boards x where x.id = b and is_member(x.org_id) and (
    coalesce(can_lead(x.org_id), false)
    or exists (select 1 from board_sessions s join iterations i on i.id = s.iteration_id and i.status in ('live', 'open')
                where s.board_id = b and board_by_lead(i.id) and can_lead_session(i.id))));
$$;

create or replace function board_off(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select 'culture_gather' = any (systems_off(o));
$$;

-- Everything else goes through the functions below. These four reads are all a
-- client gets: the board row (so changes arrive live), and its own rows.
grant select on boards, board_votes, board_prework, board_gaps to authenticated;
drop policy if exists "see the board" on boards;
create policy "see the board" on boards for select using (board_can(id));
drop policy if exists "your own votes" on board_votes;
create policy "your own votes" on board_votes for select using (user_id = auth.uid());
drop policy if exists "your own pre-work" on board_prework;
create policy "your own pre-work" on board_prework for select using (user_id = auth.uid());
drop policy if exists "your own gap answer" on board_gaps;
create policy "your own gap answer" on board_gaps for select using (user_id = auth.uid());

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'boards') then
    alter publication supabase_realtime add table boards; end if;
end $$;

-- Locks the board for one change, so two people moving at once take turns.
create or replace function board_lock(b uuid, p_open boolean default true)
returns boards language plpgsql security definer set search_path = public as $$
declare x boards;
begin
  if not coalesce(board_can(b), false) then raise exception 'You can''t open that board.'; end if;
  select * into x from boards where id = b for update;
  if p_open and x.status <> 'open' then raise exception 'This board is closed. It stays here to read.'; end if;
  if p_open and board_off(x.org_id) then raise exception 'Define your culture is off.'; end if;
  return x;
end $$;

create or replace function board_bump(b uuid)
returns void language sql security definer set search_path = public as $$
  update boards set seq = seq + 1 where id = b;
$$;

-- The org's open board, made if there is none. Callers check who is asking.
create or replace function board_of(o uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare b uuid;
begin
  perform pg_advisory_xact_lock(hashtext('board:' || o::text));
  select id into b from boards where org_id = o and status = 'open';
  if b is null then
    if board_off(o) then raise exception 'Define your culture is off.'; end if;
    insert into boards (org_id, created_by) values (o, auth.uid()) returning id into b;
    update board_gaps set board_id = b where org_id = o and board_id = '00000000-0000-0000-0000-000000000000';
  end if;
  return b;
end $$;

-- Each non-empty line of the pre-work becomes a note, once.
create or replace function board_take_prework(b uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o uuid; r record; line text; c uuid; n int := 0;
begin
  select org_id into o from boards where id = b for update;
  -- New cards wait while a vote is open.
  if (select vote from boards where id = b) = 'open' then return; end if;
  for r in select * from board_prework where org_id = o and not boarded order by q, md5(body) for update loop
    foreach line in array string_to_array(replace(r.body, E'\r', ''), E'\n') loop
      line := left(btrim(regexp_replace(btrim(line), '^[-*•]\s*', '')), 500);
      continue when line = '';
      insert into board_cards (board_id) values (b) returning id into c;
      insert into board_notes (board_id, card_id, q, body, by_user) values (b, c, r.q, line, r.user_id);
      n := n + 1;
    end loop;
    update board_prework set boarded = true where id = r.id;
  end loop;
  if n > 0 then perform board_bump(b); end if;
end $$;

-- Opening the board inside a session: you are in it, the session is running.
create or replace function board_join(p_iteration uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare i iterations; b uuid; linked int;
begin
  select * into i from iterations where id = p_iteration;
  if i.id is null or not coalesce(is_member(i.org_id), false) then raise exception 'That session isn''t one you can see.'; end if;
  if i.status in ('live', 'open') then
    if not in_session(i.id) then raise exception 'Join the session first.'; end if;
    if not board_session_ok(i.id) then raise exception 'This session has no Workshop board.'; end if;
    if board_off(i.org_id) then raise exception 'Define your culture is off.'; end if;
    -- recorded_by is the one name on a session nobody can fake.
    if not board_by_lead(i.id) then raise exception 'A leader has to start this session.'; end if;
    b := board_of(i.org_id);
    insert into board_sessions (board_id, iteration_id) values (b, i.id) on conflict do nothing;
    get diagnostics linked = row_count;
    if linked > 0 then perform board_bump(b); end if;
    if i.status = 'live' and board_gather(i.id) then perform board_take_prework(b); end if;
  else
    select board_id into b from board_sessions where iteration_id = i.id limit 1;
    if b is null or not board_can(b) then raise exception 'No board to show.'; end if;
  end if;
  return b;
end $$;

-- Opening it outside a session: leaders, champions and admins.
create or replace function board_open(o uuid)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not (coalesce(is_member(o), false) and coalesce(can_lead(o), false)) then raise exception 'Only leaders, champions and admins open the board here.'; end if;
  return board_of(o);
end $$;

-- A new board closes the last, which stays readable.
create or replace function board_new(b uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare x boards; nb uuid;
begin
  x := board_lock(b);
  if not board_leads(b) then raise exception 'Only whoever leads starts a new board.'; end if;
  update boards set status = 'closed', closed_at = now(), seq = seq + 1, vote = case when vote in ('open', 'paused') then 'closed' else vote end where id = b;
  nb := board_of(x.org_id);
  insert into board_sessions (board_id, iteration_id)
  select nb, s.iteration_id from board_sessions s join iterations i on i.id = s.iteration_id where s.board_id = b and i.status in ('live', 'open')
  on conflict do nothing;
  return nb;
end $$;

create or replace function board_list(o uuid)
returns table (id uuid, status text, created_at timestamptz) language sql stable security definer set search_path = public as $$
  select x.id, x.status, x.created_at from boards x where x.org_id = o and board_can(x.id) order by x.created_at desc;
$$;

-- A ritual setting the database has to enforce, from the org's own ritual.
create or replace function board_setting(o uuid, p_step text, p_key text)
returns text language sql stable security definer set search_path = public as $$
  select settings ->> p_key from rituals where org_id = o and filter = 'workshop_board' and settings ->> 'step' = p_step and not archived order by created_at limit 1;
$$;

-- Votes each, suggested from how many cards and people there are.
create or replace function board_suggest(cards int, people int)
returns int language sql immutable set search_path = public as $$
  select case when people >= 15 then case when cards < 10 then 2 else 3 end
              when cards < 10 then least(3, greatest(2, round(cards * 0.3)::int))
              when cards <= 20 then least(5, greatest(3, round(cards * 0.3)::int))
              else least(7, greatest(5, round(cards * 0.2)::int)) end;
$$;

-- Votes and people for each card, from the latest round it was voted in that
-- three or more people voted in, so no total is one person's picks.
create or replace function board_tally(b uuid)
returns table (card_id uuid, votes int, people int) language sql stable security definer set search_path = public as $$
  with ok as (select round from board_votes where board_id = b group by round having count(distinct user_id) >= 3),
       v as (select n.card_id, x.user_id, x.round, x.n from board_votes x join board_notes n on n.id = x.note_id
              where x.board_id = b and x.round in (select round from ok)),
       last as (select v.card_id, max(v.round) r from v group by v.card_id)
  select v.card_id, sum(v.n)::int, count(distinct v.user_id)::int from v join last l on l.card_id = v.card_id and l.r = v.round group by v.card_id;
$$;

create or replace function board_totals(b uuid)
returns table (card_id uuid, votes int, people int) language plpgsql stable security definer set search_path = public as $$
declare x boards;
begin
  if not coalesce(board_can(b), false) then raise exception 'You can''t open that board.'; end if;
  select * into x from boards where id = b;
  if x.vote in ('open', 'paused') then raise exception 'Counts stay hidden until the vote is closed.'; end if;
  return query select * from board_tally(b);
end $$;

-- People present in the running sessions a leader started: who a vote waits for.
create or replace function board_room(b uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct p.user_id from board_sessions s join iterations i on i.id = s.iteration_id and i.status in ('live', 'open')
    join session_people p on p.iteration_id = i.id and p.status in ('present', 'late')
   where s.board_id = b and board_by_lead(i.id);
$$;

create or replace function board_people(b uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from board_room(b);
$$;

-- Whether a collect question shows who wrote each note. A note with no question
-- is named only when every question is.
create or replace function board_named(o uuid, p_q int)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from rituals where org_id = o and filter = 'workshop_board' and not archived
     and settings ->> 'step' = 'collect' and settings ->> 'names' = 'false' and (p_q is null or settings ->> 'q' = p_q::text));
$$;

create or replace function board_view(b uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare x boards; o uuid;
begin
  if not coalesce(board_can(b), false) then raise exception 'You can''t open that board.'; end if;
  select * into x from boards where id = b;
  o := x.org_id;
  return json_build_object(
    'board', json_build_object('id', x.id, 'org_id', x.org_id, 'status', x.status, 'seq', x.seq, 'aim', x.aim, 'each', x.each, 'vote', x.vote,
       'round', x.round, 'pool', x.pool, 'thin', x.thin, 'fine', x.fine),
    'lead', board_leads(b),
    'movers', coalesce(board_setting(o, 'group', 'movers'), 'all'),
    'people', board_people(b),
    'notes', (select coalesce(json_agg(json_build_object('id', n.id, 'card', n.card_id, 'q', n.q, 'body', n.body, 'category', n.category, 'by', case when n.by_user = auth.uid() or board_named(o, n.q) then n.by_user end,
                  'mine', n.by_user = auth.uid(), 'moved_by', n.moved_by) order by n.seq), '[]')
              from board_notes n where n.board_id = b),
    'cards', (select coalesce(json_agg(json_build_object('id', c.id, 'title', c.title, 'state', c.state, 'value', c.value_id, 'behavior', bh.id,
                  'draft_title', bh.title, 'good', bh.description, 'draft', coalesce(bh.is_draft or bh.is_example, false), 'unpublished', coalesce(bh.is_draft, false), 'moved_by', c.moved_by, 'checks', c.checks)
                  order by (select min(n.seq) from board_notes n where n.card_id = c.id)), '[]')
              from board_cards c left join behaviors bh on bh.id = c.behavior_id and bh.org_id = o where c.board_id = b),
    'values', (select coalesce(json_agg(json_build_object('id', v.id, 'name', v.name, 'saved', v.value_id is not null) order by v.position, v.name), '[]')
               from board_values v where v.board_id = b),
    'moves', (select coalesce(json_agg(json_build_object('id', m.id, 'by', m.by_user, 'what', m.what) order by m.id desc), '[]')
              from (select * from board_moves where board_id = b order by id desc limit 3) m),
    'mine', (select coalesce(json_object_agg(card_id, n), '{}') from (
               select n.card_id, sum(v.n)::int n from board_votes v join board_notes n on n.id = v.note_id
                where v.board_id = b and v.user_id = auth.uid() and v.round = x.round group by n.card_id) m),
    'done', json_build_object('n', (select count(*) from board_done d where d.board_id = b and d.user_id in (select board_room(b))),
       'me', exists (select 1 from board_done where board_id = b and user_id = auth.uid())));
end $$;

-- Collect ---------------------------------------------------------------------

create or replace function board_add(b uuid, p_body text, p_q int default null, p_category text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare c uuid; n uuid; t text := left(btrim(coalesce(p_body, '')), 500);
begin
  if (board_lock(b)).vote = 'open' then raise exception 'Voting is open, so cards stay put.'; end if;
  if t = '' then raise exception 'Write something first.'; end if;
  insert into board_cards (board_id) values (b) returning id into c;
  insert into board_notes (board_id, card_id, q, body, by_user, category) values (b, c, p_q, t, auth.uid(), p_category) returning id into n;
  perform board_bump(b);
  return n;
end $$;

-- A note leaves: its votes go to another note of its card, if there is one.
create or replace function board_reanchor(p_note uuid, p_keep uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_keep is null then return; end if;
  insert into board_votes (board_id, note_id, user_id, round, n)
  select board_id, p_keep, user_id, round, n from board_votes where note_id = p_note
  on conflict (note_id, user_id, round) do update set n = board_votes.n + excluded.n;
  delete from board_votes where note_id = p_note;
end $$;

create or replace function board_remove(b uuid, p_note uuid)
returns void language plpgsql security definer set search_path = public as $$
declare n board_notes;
begin
  if (board_lock(b)).vote = 'open' then raise exception 'Voting is open, so cards stay put.'; end if;
  select * into n from board_notes where id = p_note and board_id = b;
  if n.id is null then return; end if;
  if n.by_user <> auth.uid() and not board_leads(b) then raise exception 'Only your own note comes off.'; end if;
  perform board_reanchor(p_note, (select id from board_notes where card_id = n.card_id and id <> p_note order by seq limit 1));
  delete from board_notes where id = p_note;
  delete from board_cards c where c.id = n.card_id and not exists (select 1 from board_notes x where x.card_id = c.id);
  if found then update boards set pool = array_remove(pool, n.card_id) where id = b and pool is not null; end if;
  perform board_bump(b);
end $$;

-- Have we covered it? ---------------------------------------------------------

create or replace function board_category(b uuid, p_note uuid, p_category text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform board_lock(b);
  update board_notes set category = p_category where id = p_note and board_id = b;
  perform board_bump(b);
end $$;

-- Which of the six are thin: fewer than two thirds of an even share. Fixed, so
-- a card doesn't vanish while people add.
create or replace function board_count(b uuid, p_again boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; total int; t text[];
begin
  x := board_lock(b);
  if x.thin is not null and not p_again then return; end if;
  if x.thin is not null and not board_leads(b) then raise exception 'Only whoever leads counts again.'; end if;
  select count(*) into total from board_notes where board_id = b and category is not null;
  if total = 0 then return; end if;
  select coalesce(array_agg(c.name order by c.ord), '{}') into t
    from unnest(array['Character', 'Connection', 'Craft', 'Cause', 'Change', 'Cheer']) with ordinality as c(name, ord)
   where (select count(*) from board_notes n where n.board_id = b and n.category = c.name) * 9 < total;
  update boards set thin = t, seq = seq + 1 where id = b;
end $$;

-- Accepting Miles' sort: only notes of this board that are still unsorted.
create or replace function board_sort(b uuid, p_sorted jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform board_lock(b);
  update board_notes n set category = e.value
    from jsonb_each_text(coalesce(p_sorted, '{}'::jsonb)) e
   where n.board_id = b and n.id::text = e.key and n.category is null
     and e.value in ('Character', 'Connection', 'Craft', 'Cause', 'Change', 'Cheer');
  perform board_bump(b);
  perform board_count(b);
end $$;

create or replace function board_fine(b uuid, p_category text, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform board_lock(b);
  update boards set fine = case when p_on then array(select distinct unnest(fine || p_category)) else array_remove(fine, p_category) end, seq = seq + 1 where id = b;
end $$;

-- Group -----------------------------------------------------------------------

create or replace function board_may_move(b uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x boards;
begin
  x := board_lock(b);
  if x.vote = 'open' then raise exception 'Voting is open, so cards stay put.'; end if;
  if coalesce(board_setting(x.org_id, 'group', 'movers'), 'all') = 'lead' and not board_leads(b) then
    raise exception 'Only whoever leads moves cards.';
  end if;
end $$;

-- Puts notes on a card: an existing one, or a new one (grouping, or taking a
-- note back out of its group). p_title names a new card.
create or replace function board_move(b uuid, p_notes uuid[], p_to uuid default null, p_title text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare ids uuid[]; dest uuid := p_to; was jsonb; cards jsonb; n record; src uuid[]; gone uuid[]; what text; one text;
  old_pool uuid[]; d board_cards; g board_cards; open_one boolean; settled boolean;
begin
  perform board_may_move(b);
  select coalesce(array_agg(id order by seq), '{}') into ids from board_notes where board_id = b and id = any (p_notes);
  if cardinality(ids) = 0 then raise exception 'Those notes are gone.'; end if;
  if dest is not null and not exists (select 1 from board_cards where id = dest and board_id = b) then raise exception 'That group is gone.'; end if;
  if dest is not null then ids := array(select u from unnest(ids) u where not exists (select 1 from board_notes x where x.id = u and x.card_id = dest)); end if;
  if cardinality(ids) = 0 then return dest; end if;
  select coalesce(array_agg(distinct card_id), '{}') into src from board_notes where id = any (ids);
  select jsonb_object_agg(id, card_id) into was from board_notes where id = any (ids);
  select jsonb_agg(to_jsonb(c)) into cards from board_cards c where c.id = any (src) or c.id = p_to;
  select pool into old_pool from boards where id = b;
  if dest is null then
    insert into board_cards (board_id, title, moved_by) values (b, nullif(btrim(coalesce(p_title, '')), ''), auth.uid()) returning id into dest;
  end if;
  -- Votes stay with a card that keeps other notes.
  for n in select id, card_id from board_notes where id = any (ids) loop
    perform board_reanchor(n.id, (select id from board_notes where card_id = n.card_id and not (id = any (ids)) order by seq limit 1));
  end loop;
  update board_notes set card_id = dest, moved_by = auth.uid() where id = any (ids);
  gone := array(select u from unnest(src) u where u <> dest and not exists (select 1 from board_notes x where x.card_id = u));
  -- A card that takes others in keeps what was decided about them.
  select * into d from board_cards where id = dest;
  for g in select * from board_cards c where c.id = any (gone)
            order by array_position(array['in', 'talk', 'no'], c.state) nulls last loop
    if coalesce(array_position(array['in', 'talk', 'no'], g.state), 9) < coalesce(array_position(array['in', 'talk', 'no'], d.state), 9) then d.state := g.state; end if;
    if d.behavior_id is null or not exists (select 1 from behaviors where id = d.behavior_id) then
      d.behavior_id := g.behavior_id; d.saved_value := g.saved_value;
    end if;
    d.value_id := coalesce(d.value_id, g.value_id);
    if cardinality(d.checks) = 0 then d.checks := g.checks; end if;
  end loop;
  update board_cards set state = d.state, behavior_id = d.behavior_id, saved_value = d.saved_value, value_id = d.value_id, checks = d.checks, moved_by = auth.uid() where id = dest;
  delete from board_cards where id = any (gone);
  -- The cards still being voted on keep up.
  if old_pool is not null then
    open_one := dest = any (old_pool) or src && old_pool or (p_to is null and d.state is null);
    settled := d.state = 'in' and exists (select 1 from unnest(gone || dest) u where not (u = any (old_pool)) and (u <> dest or p_to is not null));
    update boards set pool = (select coalesce(array_agg(u), '{}') from (
        select u from unnest(pool) u where u <> dest and not (u = any (gone))
        union all select dest where open_one and not settled) x)
     where id = b;
    if settled then
      delete from board_votes v using board_notes k where k.id = v.note_id and k.card_id = dest and v.round = (select round from boards where id = b);
    end if;
  end if;
  select body into one from board_notes where id = ids[1];
  what := case when cardinality(ids) > 1 then cardinality(ids) || ' notes' else '“' || left(one, 80) || '”' end;
  what := 'moved ' || what || case
    when p_to is not null then ' to “' || left(coalesce((select title from board_cards where id = dest), (select body from board_notes where card_id = dest order by seq limit 1)), 80) || '”'
    when (select count(*) from board_notes where card_id = dest) > 1 then ' into a new group'
    else ' out of its group' end;
  insert into board_moves (board_id, by_user, what, undo)
  select b, auth.uid(), what, jsonb_build_object('kind', 'notes', 'notes', was, 'cards', cards, 'made', case when p_to is null then dest end, 'pool', to_jsonb(old_pool),
    'dest', dest, 'vote', x.vote, 'round', x.round,
    -- How the move left the cards, to tell what was decided after it.
    'after', (select jsonb_object_agg(c.id, to_jsonb(c)) from board_cards c where c.board_id = b and (c.id = dest or c.id = any (src))))
    from boards x where x.id = b;
  delete from board_moves where board_id = b and id not in (select id from board_moves where board_id = b order by id desc limit 20);
  perform board_bump(b);
  return dest;
end $$;

create or replace function board_title(b uuid, p_card uuid, p_title text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform board_may_move(b);
  update board_cards set title = nullif(left(btrim(coalesce(p_title, '')), 300), '') where id = p_card and board_id = b;
  perform board_bump(b);
end $$;

-- Undoes one move, of cards or of values, while it is still the latest.
create or replace function board_undo(b uuid, p_move bigint)
returns void language plpgsql security definer set search_path = public as $$
declare m board_moves; e record; c jsonb; made uuid; bh uuid; x boards;
  dest board_cards; cur board_cards; was board_cards; left_as board_cards; ahead board_cards; decided boolean; back uuid[] := '{}';
begin
  perform board_may_move(b);
  select * into m from board_moves where board_id = b order by id desc limit 1;
  if m.id is null then return; end if;
  if m.id is distinct from p_move then raise exception 'Someone moved something since. Check the latest moves, then undo.'; end if;
  if m.undo ->> 'kind' = 'values' then
    for e in select key, value from jsonb_each_text(m.undo -> 'cards') loop
      update board_cards set value_id = (select id from board_values where id = e.value::uuid and board_id = b) where id = e.key::uuid and board_id = b;
    end loop;
  else
    -- A draft made on the group since goes back with one of its cards.
    made := (m.undo ->> 'made')::uuid;
    select * into x from boards where id = b;
    select * into dest from board_cards where id = (m.undo ->> 'dest')::uuid;
    bh := (select behavior_id from board_cards where id = made);
    -- A vote closed since the move is a decision, even where it says the same.
    decided := x.vote = 'closed' and (m.undo ->> 'vote' is distinct from 'closed' or x.round is distinct from (m.undo ->> 'round')::int);
    for c in select * from jsonb_array_elements(coalesce(m.undo -> 'cards', '[]')) loop
      was := jsonb_populate_record(null::board_cards, c);
      select * into cur from board_cards where id = was.id and board_id = b;
      if cur.id is null then
        -- It comes back, with whatever was decided about the group it was in.
        left_as := jsonb_populate_record(null::board_cards, m.undo -> 'after' -> (m.undo ->> 'dest'));
        ahead := dest;
        back := back || was.id;
      else
        left_as := jsonb_populate_record(null::board_cards, m.undo -> 'after' -> (was.id::text));
        ahead := cur;
      end if;
      if ahead.id is not null then
        if decided or ahead.state is distinct from left_as.state then was.state := ahead.state; end if;
        if ahead.value_id is distinct from left_as.value_id then was.value_id := ahead.value_id; end if;
        if ahead.checks is distinct from left_as.checks then was.checks := ahead.checks; end if;
      end if;
      if cur.id is not null and cur.behavior_id is distinct from left_as.behavior_id then
        was.behavior_id := cur.behavior_id; was.saved_value := cur.saved_value;
      end if;
      insert into board_cards (id, board_id, title, state, behavior_id, value_id, checks, saved_value)
      values (was.id, b, was.title, was.state, was.behavior_id, was.value_id, coalesce(was.checks, '{}'), was.saved_value)
      on conflict (id) do update set state = excluded.state, behavior_id = excluded.behavior_id, value_id = excluded.value_id,
        checks = excluded.checks, saved_value = excluded.saved_value;
    end loop;
    -- A note goes back with whatever votes it carries.
    for e in select key, value from jsonb_each_text(m.undo -> 'notes') loop
      update board_notes set card_id = e.value::uuid, moved_by = auth.uid() where id = e.key::uuid and board_id = b;
    end loop;
    if bh is not null and not exists (select 1 from board_cards where board_id = b and behavior_id = bh and id <> made) then
      update board_cards set behavior_id = bh where id = (select id from board_cards where board_id = b and id <> made and behavior_id is null
        and id in (select value::uuid from jsonb_each_text(m.undo -> 'notes')) limit 1);
    end if;
    delete from board_cards y where y.board_id = b and not exists (select 1 from board_notes n where n.card_id = y.id);
    -- After a closed vote the pool stays, with the cards that came back beside their group.
    if decided then
      if dest.id = any (x.pool) then update boards set pool = x.pool || back where id = b; end if;
      update boards set pool = array(select u from unnest(pool) u where exists (select 1 from board_cards k where k.id = u)) where id = b and pool is not null;
    elsif jsonb_typeof(m.undo -> 'pool') = 'array' then
      update boards set pool = array(select v::uuid from jsonb_array_elements_text(m.undo -> 'pool') v) where id = b;
    end if;
  end if;
  delete from board_moves where id = m.id;
  perform board_bump(b);
end $$;

-- Vote and choose -------------------------------------------------------------

create or replace function board_pool(b uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select c.id from board_cards c join boards x on x.id = c.board_id
   where c.board_id = b and (x.pool is null or c.id = any (x.pool));
$$;

-- Sorted by the vote: in needs two people and a place under the number wanted;
-- a tie at the line, and anything else with a vote, is for talking about.
create or replace function board_sort_by_vote(b uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; room int; tie int; voters int;
begin
  select * into x from boards where id = b;
  select count(distinct user_id) into voters from board_votes where board_id = b and round = x.round;
  -- With fewer than three voters the states would show who picked what.
  if voters < 3 then
    update board_cards set state = 'talk' where id in (select board_pool(b));
    return;
  end if;
  room := x.aim - (select count(*) from board_cards where board_id = b and state = 'in' and id not in (select board_pool(b)));
  with q as (select p.id, coalesce(t.votes, 0) v, row_number() over (order by coalesce(t.votes, 0) desc, p.id) rn
               from board_pool(b) p(id) left join (select n.card_id, sum(v.n)::int votes, count(distinct v.user_id)::int people
                 from board_votes v join board_notes n on n.id = v.note_id where v.board_id = b and v.round = x.round group by n.card_id) t on t.card_id = p.id)
  select case when room > 0 and (select count(*) from q) > room
                and (select v from q where rn = room) = (select v from q where rn = room + 1)
              then (select v from q where rn = room) else -1 end into tie;
  with q as (select p.id, coalesce(t.votes, 0) v, coalesce(t.people, 0) p, row_number() over (order by coalesce(t.votes, 0) desc, p.id) rn
               from board_pool(b) p(id) left join (select n.card_id, sum(v.n)::int votes, count(distinct v.user_id)::int people
                 from board_votes v join board_notes n on n.id = v.note_id where v.board_id = b and v.round = x.round group by n.card_id) t on t.card_id = p.id)
  update board_cards c set state = case when q.p >= 2 and q.rn <= room and q.v <> tie then 'in' when q.v > 0 then 'talk' else 'no' end
    from q where q.id = c.id;
end $$;

create or replace function board_vote_set(b uuid, p_to text, p_each int default null)
returns void language plpgsql security definer set search_path = public as $$
declare x boards;
begin
  x := board_lock(b);
  if not board_leads(b) then raise exception 'Only whoever leads opens or closes the vote.'; end if;
  if p_to = 'open' then
    if x.vote = 'closed' then raise exception 'That vote is closed. Vote again to open another round.'; end if;
    update boards set vote = 'open', each = coalesce(p_each, each, board_suggest((select count(*)::int from board_pool(b)), board_people(b))), seq = seq + 1 where id = b;
  elsif p_to = 'pause' and x.vote = 'open' then
    update boards set vote = 'paused', seq = seq + 1 where id = b;
  elsif p_to = 'close' and x.vote in ('open', 'paused') then
    update boards set vote = 'closed', seq = seq + 1 where id = b;
    perform board_sort_by_vote(b);
  elsif p_to = 'each' and x.vote <> 'closed' and p_each between 1 and 10 then
    update boards set each = p_each, seq = seq + 1 where id = b;
  end if;
end $$;

-- One vote more or fewer on a card. Nothing is announced until you're done.
create or replace function board_vote(b uuid, p_card uuid, p_delta int)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; anchor uuid; used int; have int;
begin
  x := board_lock(b);
  if x.vote <> 'open' then raise exception 'The vote isn''t open.'; end if;
  if p_card not in (select board_pool(b)) then raise exception 'That card isn''t in this vote.'; end if;
  select coalesce(sum(n), 0) into used from board_votes where board_id = b and user_id = auth.uid() and round = x.round;
  select coalesce(sum(v.n), 0) into have from board_votes v join board_notes n on n.id = v.note_id
   where v.board_id = b and v.user_id = auth.uid() and v.round = x.round and n.card_id = p_card;
  if p_delta > 0 and used >= x.each then raise exception 'You''ve used all your votes.'; end if;
  if p_delta < 0 and have = 0 then return; end if;
  select id into anchor from board_notes where card_id = p_card order by seq limit 1;
  have := have + sign(p_delta)::int;
  delete from board_votes v using board_notes n where n.id = v.note_id and n.card_id = p_card and v.board_id = b and v.user_id = auth.uid() and v.round = x.round;
  if have > 0 then insert into board_votes (board_id, note_id, user_id, round, n) values (b, anchor, auth.uid(), x.round, have); end if;
end $$;

-- Once everyone in the room is done, the vote closes by itself.
create or replace function board_vote_done(b uuid, p_on boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; people int;
begin
  x := board_lock(b);
  if x.vote <> 'open' then return; end if;
  if p_on and not (auth.uid() in (select board_room(b))) then raise exception 'Join the session to be counted.'; end if;
  if p_on then insert into board_done (board_id, user_id) values (b, auth.uid()) on conflict do nothing;
  else delete from board_done where board_id = b and user_id = auth.uid(); end if;
  people := board_people(b);
  if people > 0 and (select count(*) from board_done where board_id = b and user_id in (select board_room(b))) >= people then
    update boards set vote = 'closed' where id = b;
    perform board_sort_by_vote(b);
  end if;
  perform board_bump(b);
end $$;

create or replace function board_choose(b uuid, p_card uuid, p_state text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform board_lock(b);
  update board_cards set state = p_state where id = p_card and board_id = b;
  perform board_bump(b);
end $$;

create or replace function board_aim(b uuid, p_aim int)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform board_lock(b);
  update boards set aim = greatest(6, least(30, p_aim)), seq = seq + 1 where id = b;
end $$;

create or replace function board_take_top(b uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x boards;
begin
  x := board_lock(b);
  if not board_leads(b) then raise exception 'Only whoever leads takes the top cards.'; end if;
  if x.vote <> 'closed' or not exists (select 1 from board_tally(b)) then
    raise exception 'Vote first, with three or more people.';
  end if;
  update board_cards c set state = case when q.rn <= x.aim then 'in' else 'no' end
    from (select k.id, row_number() over (order by (k.state is not distinct from 'in') desc, coalesce(t.votes, 0) desc, coalesce(t.people, 0) desc, k.id) rn
            from board_cards k left join board_tally(b) t on t.card_id = k.id where k.board_id = b) q
   where q.id = c.id;
  perform board_bump(b);
end $$;

-- Another round on what is still open; what is in stays in.
create or replace function board_vote_again(b uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; talk uuid[]; next uuid[]; kept int;
begin
  x := board_lock(b);
  if not board_leads(b) then raise exception 'Only whoever leads opens or closes the vote.'; end if;
  if x.vote <> 'closed' then raise exception 'Close this vote first.'; end if;
  select coalesce(array_agg(id) filter (where state = 'talk'), '{}'), count(*) filter (where state = 'in') into talk, kept from board_cards where board_id = b;
  next := case when cardinality(talk) > greatest(2, x.aim - kept) then talk
    else array(select id from board_cards where board_id = b and state is distinct from 'in') end;
  if cardinality(next) = 0 then raise exception 'Nothing is left to vote on.'; end if;
  delete from board_done where board_id = b;
  update boards set vote = 'open', round = round + 1, pool = next,
    each = board_suggest(cardinality(next), board_people(b)), seq = seq + 1 where id = b;
end $$;

-- Drafts, wording and values --------------------------------------------------

-- Chosen cards become draft behaviors in Name, once each.
create or replace function board_drafts(b uuid)
returns int language plpgsql security definer set search_path = public as $$
declare x boards; c record; examples boolean; num int; bid uuid; made int := 0;
begin
  x := board_lock(b);
  if not board_leads(b) then raise exception 'Only whoever leads makes the drafts.'; end if;
  select coalesce(has_example_content, false) into examples from organizations where id = x.org_id;
  select coalesce(max(number), 0) into num from behaviors where org_id = x.org_id;
  for c in select k.id, left(coalesce(k.title, (select body from board_notes n where n.card_id = k.id order by seq limit 1)), 300) title
             from board_cards k where k.board_id = b and k.state = 'in'
              and not exists (select 1 from behaviors h where h.id = k.behavior_id and h.org_id = x.org_id)
            order by (select min(seq) from board_notes n where n.card_id = k.id) loop
    num := num + 1;
    -- A Draft tag, or unpublished while the org still shows example content
    -- (clearing the examples would take a tagged one with them).
    insert into behaviors (org_id, number, title, description, is_example, is_draft)
    values (x.org_id, num, c.title, '', not examples, examples) returning id into bid;
    insert into behavior_categories (behavior_id, category)
    select distinct bid, n.category from board_notes n where n.card_id = c.id and n.category is not null
       and exists (select 1 from categories g where g.name = n.category)
    on conflict do nothing;
    update board_cards set behavior_id = bid where id = c.id;
    made := made + 1;
  end loop;
  perform board_bump(b);
  return made;
end $$;

-- What good looks like, written by anyone on the board while it is a draft.
create or replace function board_write(b uuid, p_card uuid, p_title text, p_good text, p_checks int[] default null)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; h behaviors;
begin
  x := board_lock(b);
  select h2.* into h from board_cards c join behaviors h2 on h2.id = c.behavior_id and h2.org_id = x.org_id where c.id = p_card and c.board_id = b;
  if h.id is null then raise exception 'Make the draft first.'; end if;
  if not (h.is_draft or coalesce(h.is_example, false)) and not coalesce(can_edit(x.org_id), false) then
    raise exception 'That one is final. A champion or admin changes it.';
  end if;
  update behaviors set title = coalesce(nullif(left(btrim(coalesce(p_title, '')), 300), ''), title),
         description = left(coalesce(p_good, description), 4000) where id = h.id;
  -- A change of wording takes the Draft tag off; it is still a draft here.
  if h.is_example then update behaviors set is_example = true where id = h.id; end if;
  if p_checks is not null then update board_cards set checks = p_checks where id = p_card; end if;
  perform board_bump(b);
end $$;

-- The organization's values are a start, once.
create or replace function board_values_start(b uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; examples boolean;
begin
  x := board_lock(b);
  if exists (select 1 from board_values where board_id = b) then return; end if;
  select coalesce(has_example_content, false) into examples from organizations where id = x.org_id;
  insert into board_values (board_id, name, value_id, position)
  select b, v.name, v.id, row_number() over (order by v.position, v.name) from values_ v
   where v.org_id = x.org_id and not (examples and coalesce(v.is_example, false))
   order by v.position, v.name limit 7;
  perform board_bump(b);
end $$;

-- Adds a value (no id), names one, or takes one off (a null name).
create or replace function board_value(b uuid, p_id uuid, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid := p_id;
begin
  perform board_may_move(b);
  if v is null then
    if (select count(*) from board_values where board_id = b) >= 7 then raise exception 'Seven values is the most.'; end if;
    insert into board_values (board_id, name, position)
    values (b, left(coalesce(p_name, ''), 80), coalesce((select max(position) + 1 from board_values where board_id = b), 1)) returning id into v;
  elsif p_name is null then
    update board_cards set value_id = null where board_id = b and value_id = v;
    delete from board_values where id = v and board_id = b;
  else
    update board_values set name = left(p_name, 80) where id = v and board_id = b;
  end if;
  perform board_bump(b);
  return v;
end $$;

create or replace function board_place(b uuid, p_cards uuid[], p_value uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare was jsonb; what text;
begin
  perform board_may_move(b);
  if p_value is not null and not exists (select 1 from board_values where id = p_value and board_id = b) then raise exception 'That value is gone.'; end if;
  select jsonb_object_agg(id, value_id) into was from board_cards where board_id = b and id = any (p_cards);
  if was is null then return; end if;
  update board_cards set value_id = p_value, moved_by = auth.uid() where board_id = b and id = any (p_cards);
  what := 'moved ' || (select case when count(*) > 1 then count(*) || ' behaviors' else '“' || left(min(coalesce(h.title, c.title, '')), 80) || '”' end
                         from board_cards c left join behaviors h on h.id = c.behavior_id where c.board_id = b and c.id = any (p_cards))
    || ' to ' || coalesce('“' || nullif((select name from board_values where id = p_value), '') || '”', case when p_value is null then 'Not placed' else 'a new value' end);
  insert into board_moves (board_id, by_user, what, undo) values (b, auth.uid(), what, jsonb_build_object('kind', 'values', 'cards', was));
  delete from board_moves where board_id = b and id not in (select id from board_moves where board_id = b order by id desc limit 20);
  perform board_bump(b);
end $$;

-- The values and which behavior sits under each, saved to Name. Running it
-- again changes nothing. A value already in Name is never renamed from here.
create or replace function board_save_values(b uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; v record; vid uuid; examples boolean; n int; added int;
begin
  x := board_lock(b);
  if not board_leads(b) then raise exception 'Only whoever leads saves the values.'; end if;
  select count(*) into n from board_values bv where bv.board_id = b and exists (select 1 from board_cards c where c.value_id = bv.id and c.behavior_id is not null and c.state = 'in');
  if n < 2 or n > 7 then raise exception 'Name two to seven values, each with a behavior.'; end if;
  if exists (select 1 from board_values bv where bv.board_id = b and btrim(bv.name) = '' and exists (select 1 from board_cards c where c.value_id = bv.id)) then
    raise exception 'Name each value first.';
  end if;
  select coalesce(has_example_content, false) into examples from organizations where id = x.org_id;
  for v in select * from board_values bv where bv.board_id = b and exists (select 1 from board_cards c where c.value_id = bv.id and c.behavior_id is not null and c.state = 'in') order by position loop
    select id into vid from values_ where org_id = x.org_id and lower(btrim(name)) = lower(btrim(v.name)) limit 1;
    if vid is null then
      insert into values_ (org_id, name, position, is_example) values (x.org_id, btrim(v.name), 99, not examples) returning id into vid;
    end if;
    update board_values set value_id = vid where id = v.id;
  end loop;
  for v in select c.id card, c.saved_value old, w.value_id new, h.id behavior
             from board_cards c join behaviors h on h.id = c.behavior_id and h.org_id = x.org_id
             left join board_values w on w.id = c.value_id
            where c.board_id = b and c.state = 'in' and (h.is_draft or coalesce(h.is_example, false) or coalesce(can_edit(x.org_id), false)) loop
    if v.old is not distinct from v.new then continue; end if;
    delete from behavior_values where behavior_id = v.behavior and value_id = v.old;
    added := 0;
    if v.new is not null then
      insert into behavior_values (behavior_id, value_id) values (v.behavior, v.new) on conflict do nothing;
      get diagnostics added = row_count;
    end if;
    -- A value someone else had already given it is theirs, not the board's.
    update board_cards set saved_value = case when added > 0 then v.new end where id = v.card;
  end loop;
  perform board_bump(b);
end $$;

-- Pre-work ------------------------------------------------------------------

-- Whether the session has started on the open board: the gap answers are out.
create or replace function gap_closed(o uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(is_member(o), false) then raise exception 'Not a member of this organization.'; end if;
  return exists (select 1 from boards x join board_sessions s on s.board_id = x.id
                  where x.org_id = o and x.status = 'open' and board_gather(s.iteration_id));
end $$;

-- Your own answer to one question; 4 is the gap question. Empty takes it off.
create or replace function prework_save(o uuid, p_q int, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare t text := btrim(coalesce(p_body, ''), E' \r\n\t'); b uuid;
begin
  if not coalesce(is_member(o), false) then raise exception 'Not a member of this organization.'; end if;
  if 'culture_gather' = any (systems_off(o)) then raise exception 'Define your culture is off.'; end if;
  if p_q = 4 then
    if gap_closed(o) then raise exception 'This question closed when the session started.'; end if;
    b := coalesce((select id from boards where org_id = o and status = 'open'), '00000000-0000-0000-0000-000000000000');
    if t = '' then delete from board_gaps where org_id = o and board_id = b and user_id = auth.uid();
    else insert into board_gaps (org_id, board_id, user_id, body) values (o, b, auth.uid(), left(t, 4000))
      on conflict (org_id, board_id, user_id) do update set body = excluded.body;
    end if;
  elsif p_q between 0 and 3 then
    if t = '' then delete from board_prework where org_id = o and user_id = auth.uid() and q = p_q and not boarded;
    else insert into board_prework (org_id, user_id, q, body) values (o, auth.uid(), p_q, left(t, 4000))
      on conflict (org_id, user_id, q) where not boarded do update set body = excluded.body;
    end if;
  end if;
end $$;

-- How many have answered, and nothing else.
create or replace function prework_count(o uuid)
returns int language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(is_member(o), false) then raise exception 'Not a member of this organization.'; end if;
  return (select count(distinct u)::int from (
    select user_id u from board_prework where org_id = o and (not boarded)
    union select n.by_user from board_notes n join boards x on x.id = n.board_id where x.org_id = o and x.status = 'open' and n.q is not null
    union select g.user_id from board_gaps g where g.org_id = o
      and g.board_id in ('00000000-0000-0000-0000-000000000000', coalesce((select id from boards where org_id = o and status = 'open'), '00000000-0000-0000-0000-000000000000'))) a);
end $$;

-- The gap answers, for whoever leads: no names, no order that means anything,
-- and none until three people have answered.
create or replace function gap_answers(o uuid)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare b uuid; texts text[]; people int;
begin
  if not (coalesce(is_member(o), false) and coalesce(can_lead(o), false)) then raise exception 'Only leaders, champions and admins see these.'; end if;
  b := coalesce((select id from boards where org_id = o and status = 'open'), '00000000-0000-0000-0000-000000000000');
  select count(distinct user_id), array_agg(body order by md5(body)) into people, texts
    from board_gaps where org_id = o and board_id in (b, '00000000-0000-0000-0000-000000000000');
  if people < 3 or not gap_closed(o) then return null; end if;
  return texts;
end $$;

-- Grants: the functions a person calls, and nothing else.
revoke execute on function board_can(uuid), board_leads(uuid), board_lock(uuid, boolean), board_bump(uuid), board_of(uuid), board_take_prework(uuid),
  board_join(uuid), board_open(uuid), board_new(uuid), board_list(uuid), board_setting(uuid, text, text), board_people(uuid), board_by_lead(uuid), board_session_ok(uuid), board_gather(uuid), board_off(uuid), board_room(uuid), board_named(uuid, int), gap_closed(uuid),
  board_suggest(int, int), board_tally(uuid), board_totals(uuid), board_view(uuid), board_add(uuid, text, int, text), board_reanchor(uuid, uuid),
  board_remove(uuid, uuid), board_category(uuid, uuid, text), board_count(uuid, boolean), board_sort(uuid, jsonb), board_fine(uuid, text, boolean),
  board_may_move(uuid), board_move(uuid, uuid[], uuid, text), board_title(uuid, uuid, text), board_undo(uuid, bigint), board_pool(uuid), board_sort_by_vote(uuid),
  board_vote_set(uuid, text, int), board_vote(uuid, uuid, int), board_vote_done(uuid, boolean), board_choose(uuid, uuid, text), board_aim(uuid, int),
  board_take_top(uuid), board_vote_again(uuid), board_drafts(uuid), board_write(uuid, uuid, text, text, int[]), board_values_start(uuid),
  board_value(uuid, uuid, text), board_place(uuid, uuid[], uuid), board_save_values(uuid), prework_save(uuid, int, text), prework_count(uuid),
  gap_answers(uuid) from public, anon, authenticated;
grant execute on function board_can(uuid), board_join(uuid), board_open(uuid), board_new(uuid), board_list(uuid), board_totals(uuid), board_view(uuid),
  board_add(uuid, text, int, text), board_remove(uuid, uuid), board_category(uuid, uuid, text), board_count(uuid, boolean), board_sort(uuid, jsonb),
  board_fine(uuid, text, boolean), board_move(uuid, uuid[], uuid, text), board_title(uuid, uuid, text), board_undo(uuid, bigint), board_vote_set(uuid, text, int),
  board_vote(uuid, uuid, int), board_vote_done(uuid, boolean), board_choose(uuid, uuid, text), board_aim(uuid, int), board_take_top(uuid),
  board_vote_again(uuid), board_drafts(uuid), board_write(uuid, uuid, text, text, int[]), board_values_start(uuid), board_value(uuid, uuid, text),
  board_place(uuid, uuid[], uuid), board_save_values(uuid), prework_save(uuid, int, text), prework_count(uuid), gap_answers(uuid), gap_closed(uuid) to authenticated;
