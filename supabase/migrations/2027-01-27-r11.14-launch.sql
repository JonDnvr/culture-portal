-- R11.14: Small groups, Launch your culture and the yearly refresh.
-- Runs after r11.13b. Safe to run twice.

-- 1. Rituals ------------------------------------------------------------

insert into ritual_library (key, name, filter, minutes, settings, practice, practice_shows)
values
  ('dyc_why', 'Why we''re here', 'discussion', 5,
   $j${"prompts":["Why do these behaviors matter to you?","What do you hope will be different a year from now?"]}$j$::jsonb,
   E'Whoever leads says in their own words why this matters to them. Keep it short and personal.', 'open'),
  ('dyc_how', 'How we got here', 'discussion', 10,
   $j${"prompts":["What did people say?","How did it become this list?","Where is it going from here?"]}$j$::jsonb,
   E'Tell the story: what people said, how it became this list and what happens next.', 'open'),
  ('dyc_favorite', 'Favorite and hardest', 'small_groups', 30,
   $j${"step":"rounds","source":"behaviors","size":5,"per":4,"marks":["Favorite","Hardest"],"question":"Which is your favorite? Which is hardest to practice here? Tell your group why.","follow":"What makes the hardest one hard?"}$j$::jsonb,
   E'Five minutes in your group, then five with the whole room. Everyone gets a turn.', 'collapsed'),
  ('dyc_break', 'Break', 'discussion', 10, '{}'::jsonb, E'Take ten minutes.', 'collapsed'),
  ('dyc_situations', 'Try it on real situations', 'small_groups', 60,
   $j${"step":"situations","source":"behaviors","per":4,"question":"Which behaviors help here?","follow":"What would we do, and say? Do any of these pull against each other?","situations":[
     {"title":"A date about to slip","text":"You promised something for Friday. It is Tuesday, and you can now see it will not be ready. Nobody else knows yet."},
     {"title":"The disagreement nobody said","text":"The meeting ended with everyone agreeing. In the hallway, two people tell you they think it is a mistake."},
     {"title":"Fast or right","text":"A customer needs an answer today. The quick answer will probably do. Checking properly takes until next week."}]}$j$::jsonb,
   E'Twelve minutes in your group, eight together, for each situation.', 'collapsed'),
  ('dyc_keep', 'Keep it going', 'small_groups', 15, $j${"step":"keep","source":"behaviors"}$j$::jsonb,
   E'Each person picks one behavior to practice and a day to start.', 'collapsed'),
  ('dyc_still', 'Still true?', 'small_groups', 45, $j${"step":"still_true","source":"behaviors"}$j$::jsonb,
   E'Look at each one honestly. Mark it on your own first, then settle it together.', 'collapsed')
on conflict (key) do update
  set name = excluded.name, filter = excluded.filter, minutes = excluded.minutes,
      settings = excluded.settings, practice = excluded.practice, practice_shows = excluded.practice_shows
  where (ritual_library.name, ritual_library.filter, ritual_library.minutes, ritual_library.settings, ritual_library.practice)
        is distinct from (excluded.name, excluded.filter, excluded.minutes, excluded.settings, excluded.practice);

-- 2. The package --------------------------------------------------------

update packages set systems = '{culture_gather,culture_refine,culture_launch,culture_refresh}',
  about = 'Gather what people see and want, write your behaviors and values, launch them and look again each year.'
 where key = 'define_culture';

-- seed_ritual, board_slot and seed_system as r11.13a left them, plus Small
-- groups and the two new systems. Only Gather and Refine share a board.
create or replace function seed_ritual(o uuid, k text, lib text)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; l ritual_library;
begin
  -- The general board rituals belong to Brainstorm, whoever asks first, so no
  -- package ever hides them.
  if lib like 'bs\_%' then k := 'brainstorm'; end if;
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
     and (l.filter not in ('workshop_board', 'small_groups') or (filter = l.filter and settings ->> 'step' = l.settings ->> 'step'))
   order by created_at limit 1;
  if rid is null then
    insert into rituals (org_id, name, practice, filter, minutes, settings, practice_shows, seeded_from, folded, created_by)
    values (o, l.name, l.practice, l.filter, l.minutes, l.settings, l.practice_shows, k, true, null)
    returning id into rid;
  end if;
  return rid;
end $$;
revoke execute on function seed_ritual(uuid, text, text) from public, anon, authenticated;

create or replace function board_slot(sk text, lib text)
returns jsonb language sql immutable set search_path = public as $$
  select case
    when sk = 'culture_launch' and lib = 'session_invite' then jsonb_build_object('link', 'behaviors')
    when sk = 'culture_gather' and lib = 'bs_prework' then jsonb_build_object(
      'gap', 'Where is the biggest gap between what we say we value and how we work day to day?',
      'practice', 'About 20 minutes, on your own time. Write one thing you could see someone do on each line.')
    when sk = 'culture_refine' and lib = 'bs_gaps' then jsonb_build_object('areas', $j$[
      {"name":"Character","question":"Who are we when it costs us?"},{"name":"Connection","question":"How do we treat people?"},
      {"name":"Craft","question":"How do we make decisions and do our work?"},{"name":"Cause","question":"Who is this for? What impact will we make?"},
      {"name":"Change","question":"How do we adapt, grow, and accept to stay significant?"},{"name":"Cheer","question":"What brings joy? How do we recognize progress and stay sharp?"}]$j$::jsonb)
    when sk = 'culture_refine' and lib = 'bs_vote' then jsonb_build_object('practice', 'Which of these would change the most here? Vote quietly, on your own. Counts stay hidden until everyone is done.')
  end;
$$;
revoke execute on function board_slot(text, text) from public, anon, authenticated;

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
    ('brainstorm',         'Brainstorm',                 'About 1 hour: write ideas first, then collect, group, vote and choose.'),
    ('culture_gather',     'Gather',                    'About 1 hour 45 minutes: collect what people see and want.'),
    ('culture_refine',     'Refine',                    'About 1 hour 50 minutes: group, vote and write.'),
    ('culture_launch',     'Launch your culture',       'About 2 hours 15 minutes: read them, talk them through and start one. Longer with more behaviors.'),
    ('culture_refresh',    'Culture refresh',           'Yearly, about 1 hour: keep, reword or retire each behavior.')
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
      ('brainstorm', 'before', 0, null, 'session_invite', null),
      ('brainstorm', 'before', 1, -2880, 'bs_prework', null),
      ('brainstorm', 'meeting', 0, null, 'bs_collect', null),
      ('brainstorm', 'meeting', 1, null, 'bs_group', null),
      ('brainstorm', 'meeting', 2, null, 'bs_vote', null),
      ('brainstorm', 'meeting', 3, null, 'bs_choose', null),
      ('brainstorm', 'after', 0, 0, 'wrap_up', null),
      ('culture_gather', 'before', 0, null, 'session_invite', null),
      ('culture_gather', 'before', 1, -10080, 'bs_prework', null),
      ('culture_gather', 'meeting', 0, null, 'dyc_survey', null),
      ('culture_gather', 'meeting', 1, null, 'dyc_values', null),
      ('culture_gather', 'meeting', 2, null, 'dyc_excellence', null),
      ('culture_gather', 'meeting', 3, null, 'dyc_trust', null),
      ('culture_gather', 'meeting', 4, null, 'dyc_best', null),
      ('culture_gather', 'meeting', 5, null, 'dyc_picture', null),
      ('culture_gather', 'meeting', 6, null, 'dyc_promise', null),
      ('culture_refine', 'before', 0, null, 'session_invite', null),
      ('culture_refine', 'meeting', 0, null, 'bs_gaps', null),
      ('culture_refine', 'meeting', 1, null, 'bs_group', null),
      ('culture_refine', 'meeting', 2, null, 'bs_vote', null),
      ('culture_refine', 'meeting', 3, null, 'bs_choose', null),
      ('culture_refine', 'meeting', 4, null, 'dyc_write', null),
      ('culture_refine', 'meeting', 5, null, 'dyc_name_values', null),
      ('culture_refine', 'after', 0, 0, 'dyc_review', null),
      ('culture_refine', 'after', 1, 10080, 'dyc_practice', null),
      ('culture_launch', 'before', 0, null, 'session_invite', null),
      ('culture_launch', 'meeting', 0, null, 'dyc_why', null),
      ('culture_launch', 'meeting', 1, null, 'dyc_how', null),
      ('culture_launch', 'meeting', 2, null, 'dyc_favorite', null),
      ('culture_launch', 'meeting', 3, null, 'dyc_break', null),
      ('culture_launch', 'meeting', 4, null, 'dyc_situations', null),
      ('culture_launch', 'meeting', 5, null, 'dyc_keep', null),
      ('culture_launch', 'meeting', 6, null, 'wrap_up', 5),
      ('culture_launch', 'after', 0, 0, 'wrap_up', null),
      ('culture_refresh', 'before', 0, null, 'session_invite', null),
      ('culture_refresh', 'meeting', 0, null, 'dyc_still', null),
      ('culture_refresh', 'meeting', 1, null, 'wrap_up', 5),
      ('culture_refresh', 'after', 0, 0, 'wrap_up', null)
    ) as t(sk, part, pos, delay, lib, mins)
    where t.sk = seed_system.k
  loop
    rid := seed_ritual(o, k, r.lib);
    insert into ritual_systems (ritual_id, system_category_id, part, position, delay_minutes, minutes, settings)
    values (rid, sys, r.part, r.pos, case when r.part = 'meeting' then null else r.delay end,
            (select coalesce(r.mins, l.minutes) from ritual_library l, rituals x
              where r.part = 'meeting' and l.key = r.lib and x.id = rid and x.minutes is distinct from coalesce(r.mins, l.minutes)),
            coalesce(board_slot(k, r.lib), seed_slot(k, r.lib, r.part)))
    on conflict (ritual_id, system_category_id, part) do nothing;
  end loop;
  if k = 'brainstorm' then perform seed_ritual(o, k, 'bs_gaps'); end if;
  if k in ('culture_gather', 'culture_refine') then update system_categories set board_scope = 'culture' where id = sys; end if;
  perform set_config('cp.seeding', was, true);
  perform apply_rollout(o);
  return sys;
end $$;
revoke execute on function seed_system(uuid, text) from public, anon;
grant execute on function seed_system(uuid, text) to authenticated, service_role;

-- Organizations that already have Build your culture on get the two new
-- systems, once.
do $$
declare o uuid;
begin
  if exists (select 1 from data_marks where mark = 'r11.14-launch') then return; end if;
  for o in select org_id from rollouts where 'define_culture' = any (addons) loop
    perform seed_system(o, 'culture_launch');
    perform seed_system(o, 'culture_refresh');
  end loop;
  insert into data_marks (mark) values ('r11.14-launch');
end $$;

-- 3. Small groups -------------------------------------------------------

-- One run for a session and a ritual. `at` is the round, situation or screen the
-- leader is on; `shown` are those the room has seen. No foreign key on the
-- ritual, and none into behaviors, so no second path between embedded tables.
create table if not exists sg_runs (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  iteration_id uuid not null references iterations(id) on delete cascade,
  ritual_id    uuid not null,
  step         text not null check (step in ('rounds', 'situations', 'still_true')),
  content      jsonb,   -- what is discussed, fixed once groups are made
  own          jsonb,   -- situations as edited for this run
  at           int not null default 0,
  shown        int[] not null default '{}',
  shown_at     jsonb not null default '{}'::jsonb,  -- when each was shown
  answered     boolean not null default false,
  settled      jsonb not null default '{}'::jsonb,
  seq          bigint not null default 0,
  created_at   timestamptz not null default now(),
  unique (iteration_id, ritual_id)
);
create table if not exists sg_people (
  run_id  uuid not null references sg_runs(id) on delete cascade,
  user_id uuid not null,
  grp     int not null,
  primary key (run_id, user_id)
);
-- rounds: round = which round, slot 0 or 1 = which mark, key = what it is on.
-- still_true: round = which behavior, slot 0, key = keep, reword or retire.
create table if not exists sg_marks (
  run_id  uuid not null references sg_runs(id) on delete cascade,
  user_id uuid not null,
  round   int not null,
  slot    int not null check (slot in (0, 1)),
  key     text not null,
  primary key (run_id, user_id, round, slot)
);
create table if not exists sg_answers (
  run_id uuid not null references sg_runs(id) on delete cascade,
  at     int not null,
  grp    int not null,
  body   text not null default '' check (length(body) <= 4000),
  picks  text[] not null default '{}',
  ready  boolean not null default false,
  by     uuid,
  primary key (run_id, at, grp)
);
do $$
declare t text;
begin
  foreach t in array array['sg_runs', 'sg_people', 'sg_marks', 'sg_answers'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant all on %I to service_role', t);
  end loop;
end $$;

create or replace function sg_ritual(p_ritual uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from rituals r where r.id = p_ritual and not r.archived
    and (r.filter = 'small_groups' or exists (select 1 from ritual_filters f where f.id = r.custom_filter_id and f.base = 'small_groups')));
$$;

-- As for boards: the people in the session, nobody else whatever their role.
create or replace function sg_can(p_run uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from sg_runs x where x.id = p_run and is_member(x.org_id) and board_in_session(x.iteration_id));
$$;

create or replace function sg_running(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from iterations where id = p_iteration and status in ('live', 'open'));
$$;

create or replace function sg_leads(p_run uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(sg_can(p_run), false) and exists (select 1 from sg_runs x where x.id = p_run and can_lead_session(x.iteration_id));
$$;

grant select on sg_runs, sg_marks to authenticated;
drop policy if exists "see the run" on sg_runs;
create policy "see the run" on sg_runs for select using (sg_can(id));
drop policy if exists "your own marks" on sg_marks;
create policy "your own marks" on sg_marks for select using (user_id = auth.uid());
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'sg_runs') then
    alter publication supabase_realtime add table sg_runs; end if;
end $$;

-- How many are in each group: nobody alone, five or fewer stay together.
create or replace function sg_sizes(n int, per int)
returns int[] language sql immutable set search_path = public as $$
  select case when n <= 0 then '{}'::int[] else
    (select array_agg(n / g + case when i <= n % g then 1 else 0 end order by i)
       from (select case when n <= 5 then 1 else ceil(n::numeric / greatest(per, 4))::int end g) x, generate_series(1, x.g) i) end;
$$;

-- Where each round ends. Even sizes, moved by up to two to keep a value's
-- behaviors together, and never a round of one.
create or replace function sg_cuts(p_values text[], p_size int)
returns int[] language plpgsql immutable set search_path = public as $$
declare n int := coalesce(cardinality(p_values), 0); r int; cuts int[] := '{}'; prev int := 0; ideal int; best int; c int; d int; left_ int;
begin
  if n = 0 then return cuts; end if;
  r := ceil(n::numeric / p_size)::int;
  for k in 1 .. r - 1 loop
    ideal := round(k::numeric * n / r)::int;
    best := null;
    foreach d in array array[0, -1, 1, -2, 2] loop
      c := ideal + d; left_ := n - c;
      continue when c - prev < 2 or c - prev > p_size or left_ < 2 * (r - k) or left_ > p_size * (r - k);
      if best is null then best := c; end if;
      if p_values[c] is distinct from p_values[c + 1] then best := c; exit; end if;
    end loop;
    prev := coalesce(best, ideal);
    cuts := cuts || prev;
  end loop;
  return cuts || n;
end $$;

-- What a run discusses: its own list, one a line, or the organization's
-- behaviors (final ones; those tagged Draft only when none is final), by value.
-- An unpublished draft never, since only editors may read it.
create or replace function sg_items(o uuid, st jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare out jsonb; final boolean;
begin
  if st ->> 'source' = 'list' then
    return (select coalesce(jsonb_agg(jsonb_build_object('key', 'l' || n, 'title', left(line, 200)) order by n), '[]')
              from (select btrim(t.line) line, row_number() over (order by t.ord) n
                      from unnest(string_to_array(replace(coalesce(st ->> 'list', ''), E'\r', ''), E'\n')) with ordinality t(line, ord)
                     where btrim(t.line) <> '') x where n <= 30);
  end if;
  final := exists (select 1 from behaviors b where b.org_id = o and not coalesce(b.archived, false) and not coalesce(b.is_draft, false) and not coalesce(b.is_example, false));
  select coalesce(jsonb_agg(jsonb_build_object('key', b.id, 'title', b.title, 'body', b.description, 'number', b.number, 'value', v.name, 'value_id', v.id)
           order by v.position nulls last, v.name, b.number), '[]') into out
    from behaviors b
    left join lateral (select y.id, y.name, y.position from behavior_values bv join values_ y on y.id = bv.value_id and y.org_id = o
                        where bv.behavior_id = b.id order by y.position, y.name limit 1) v on true
   where b.org_id = o and not coalesce(b.archived, false) and not coalesce(b.is_draft, false) and (not final or not coalesce(b.is_example, false));
  return out;
end $$;

-- The system a run's session works for, and the ritual's settings there.
create or replace function sg_settings(p_iteration uuid, p_ritual uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select board_settings(i.org_id, coalesce(i.system_category_id, (select system_category_id from iterations where id = i.parent_id),
      (select x.system_category_id from ritual_systems x where x.ritual_id = i.ritual_id and x.system_category_id::text = i.live_blocks -> 0 ->> 'system_id' limit 1)), p_ritual)
    from iterations i where i.id = p_iteration;
$$;

create or replace function sg_content(p_run uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare x sg_runs; st jsonb; items jsonb; sit jsonb; size int; cuts int[];
begin
  select * into x from sg_runs where id = p_run;
  if x.content is not null then return x.content; end if;
  st := coalesce(sg_settings(x.iteration_id, x.ritual_id), '{}');
  items := sg_items(x.org_id, st);
  size := least(6, greatest(3, coalesce((st ->> 'size')::int, 5)));
  sit := (select coalesce(jsonb_agg(jsonb_build_object('title', left(btrim(coalesce(s ->> 'title', '')), 120), 'text', left(btrim(coalesce(s ->> 'text', '')), 1000)) order by n), '[]')
            from (select s, n from jsonb_array_elements(case when jsonb_typeof(coalesce(x.own, st -> 'situations')) = 'array' then coalesce(x.own, st -> 'situations') else '[]' end)
                   with ordinality t(s, n) where btrim(coalesce(s ->> 'title', '') || coalesce(s ->> 'text', '')) <> '' limit 5) y);
  cuts := sg_cuts(array(select e ->> 'value' from jsonb_array_elements(items) with ordinality t(e, n) order by n), size);
  return jsonb_build_object('items', items, 'cuts', to_jsonb(cuts), 'situations', sit,
    'per', case when coalesce((st ->> 'per')::int, 4) > 4 then 6 else 4 end,
    'marks', jsonb_build_array(coalesce(nullif(btrim(st -> 'marks' ->> 0), ''), 'Favorite'), coalesce(nullif(btrim(st -> 'marks' ->> 1), ''), 'Hardest')),
    'question', coalesce(st ->> 'question', ''), 'follow', coalesce(st ->> 'follow', ''));
end $$;

-- The keys of one round (rounds are counted from 0).
create or replace function sg_round(c jsonb, p_at int)
returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(e ->> 'key' order by n), '{}') from jsonb_array_elements(c -> 'items') with ordinality t(e, n)
   where n > case when p_at = 0 then 0 else (c -> 'cuts' ->> (p_at - 1))::int end and n <= (c -> 'cuts' ->> p_at)::int;
$$;

-- How many screens a run steps through.
create or replace function sg_length(p_step text, c jsonb)
returns int language sql immutable set search_path = public as $$
  select case p_step when 'rounds' then jsonb_array_length(c -> 'cuts') when 'situations' then jsonb_array_length(c -> 'situations')
    else least(1, jsonb_array_length(c -> 'items')) end;
$$;

-- A newcomer goes to the smallest group.
create or replace function sg_seat(p_run uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x sg_runs; g int;
begin
  select * into x from sg_runs where id = p_run for update;
  if not sg_running(x.iteration_id) or not in_session(x.iteration_id)
     or exists (select 1 from sg_people where run_id = p_run and user_id = auth.uid()) then return; end if;
  select grp into g from sg_people where run_id = p_run group by grp order by count(*), grp limit 1;
  if g is null then return; end if;
  insert into sg_people (run_id, user_id, grp) values (p_run, auth.uid(), g);
  update sg_runs set seq = seq + 1 where id = p_run;
end $$;

-- Opening the screen inside a session. A running one gets its run; an ended one
-- shows what it had.
create or replace function sg_open(p_iteration uuid, p_ritual uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare i iterations; rid uuid; st text; sys uuid;
begin
  select * into i from iterations where id = p_iteration;
  if i.id is null or not coalesce(is_member(i.org_id), false) or not board_in_session(i.id) then raise exception 'That session isn''t one you can see.'; end if;
  select id into rid from sg_runs where iteration_id = i.id and ritual_id = p_ritual;
  if i.status not in ('live', 'open') then
    if rid is null then raise exception 'Nothing was recorded here.'; end if;
    return rid;
  end if;
  if not in_session(i.id) then raise exception 'Join the session first.'; end if;
  if rid is null then
    sys := coalesce(i.system_category_id, (select system_category_id from iterations where id = i.parent_id));
    if not exists (select 1 from rituals where id = p_ritual and org_id = i.org_id and sg_ritual(id)) then raise exception 'That ritual has no small groups.'; end if;
    if board_off(i.org_id, sys) is not null then raise exception '%', board_off(i.org_id, sys); end if;
    st := coalesce(sg_settings(i.id, p_ritual) ->> 'step', 'rounds');
    if st not in ('rounds', 'situations', 'still_true') then raise exception 'There are no groups in this step.'; end if;
    insert into sg_runs (org_id, iteration_id, ritual_id, step) values (i.org_id, i.id, p_ritual, st)
      on conflict (iteration_id, ritual_id) do nothing;
    select id into rid from sg_runs where iteration_id = i.id and ritual_id = p_ritual;
  end if;
  perform sg_seat(rid);
  return rid;
end $$;

-- Locks the run for one change, so two people take turns.
create or replace function sg_lock(p_run uuid)
returns sg_runs language plpgsql security definer set search_path = public as $$
declare x sg_runs;
begin
  if not coalesce(sg_can(p_run), false) then raise exception 'You can''t open those groups.'; end if;
  select * into x from sg_runs where id = p_run for update;
  if not sg_running(x.iteration_id) then raise exception 'The session has ended. It stays here to read.'; end if;
  if not in_session(x.iteration_id) then raise exception 'Join the session first.'; end if;
  if board_off(x.org_id, null) is not null then raise exception '%', board_off(x.org_id, null); end if;
  return x;
end $$;

-- Make groups, or shuffle them until the first answer is in. Still true? takes
-- the whole room, so it only fixes the list.
create or replace function sg_make(p_run uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x sg_runs; c jsonb; people uuid[]; sizes int[]; at_ int := 0; g int;
begin
  x := sg_lock(p_run);
  if not sg_leads(p_run) then raise exception 'Only whoever leads makes the groups.'; end if;
  if x.answered then raise exception 'Answers are in, so the groups stay. You can still move one person.'; end if;
  c := sg_content(p_run);
  if sg_length(x.step, c) = 0 then
    raise exception '%', case when x.step = 'situations' then 'Add a situation first.' else 'There is nothing to discuss yet.' end;
  end if;
  update sg_runs set content = c, seq = seq + 1 where id = p_run;
  if x.step = 'still_true' then return; end if;
  people := array(select p.user_id from session_people p where p.iteration_id = x.iteration_id and p.status in ('present', 'late')
                    and exists (select 1 from memberships m where m.org_id = x.org_id and m.user_id = p.user_id) order by random());
  if cardinality(people) = 0 then people := array[auth.uid()]; end if;
  sizes := sg_sizes(cardinality(people), (c ->> 'per')::int);
  delete from sg_people where run_id = p_run;
  for g in 1 .. cardinality(sizes) loop
    insert into sg_people (run_id, user_id, grp) select p_run, u, g from unnest(people[at_ + 1 : at_ + sizes[g]]) u;
    at_ := at_ + sizes[g];
  end loop;
end $$;

create or replace function sg_move(p_run uuid, p_user uuid, p_grp int)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform sg_lock(p_run);
  if not sg_leads(p_run) then raise exception 'Only whoever leads moves people.'; end if;
  if not exists (select 1 from sg_people where run_id = p_run and grp = p_grp) then raise exception 'There is no group %.', p_grp; end if;
  update sg_people set grp = p_grp where run_id = p_run and user_id = p_user;
  update sg_runs set seq = seq + 1 where id = p_run;
end $$;

-- Situations as this run will use them, before groups are made.
create or replace function sg_setup(p_run uuid, p_situations jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare x sg_runs;
begin
  x := sg_lock(p_run);
  if not sg_leads(p_run) then raise exception 'Only whoever leads changes these.'; end if;
  if x.content is not null then raise exception 'The groups are made, so these stay.'; end if;
  if jsonb_typeof(p_situations) is distinct from 'array' or jsonb_array_length(p_situations) > 5 then raise exception 'One to five situations.'; end if;
  update sg_runs set own = p_situations, seq = seq + 1 where id = p_run;
end $$;

-- Whoever leads moves everyone, forward or back.
create or replace function sg_step(p_run uuid, p_at int)
returns void language plpgsql security definer set search_path = public as $$
declare x sg_runs;
begin
  x := sg_lock(p_run);
  if not sg_leads(p_run) then raise exception 'Only whoever leads moves on.'; end if;
  if x.content is null or p_at < 0 or p_at >= sg_length(x.step, x.content) then return; end if;
  update sg_runs set at = p_at, seq = seq + 1 where id = p_run;
end $$;

create or replace function sg_show(p_run uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x sg_runs;
begin
  x := sg_lock(p_run);
  if not sg_leads(p_run) then raise exception 'Only whoever leads shows the room.'; end if;
  if x.content is null or x.at = any (x.shown) then return; end if;
  update sg_runs set shown = shown || at, shown_at = shown_at || jsonb_build_object(at, clock_timestamp()), seq = seq + 1 where id = p_run;
end $$;

-- Your own mark, until the room is shown. p_mark is 'first' or 'second' for a
-- round, and keep, reword or retire for Still true?.
create or replace function sg_mark(p_run uuid, p_key text, p_mark text, p_on boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare x sg_runs; r int; s int; k text;
begin
  x := sg_lock(p_run);
  if x.content is null then raise exception 'It hasn''t started yet.'; end if;
  if x.at = any (x.shown) then raise exception 'The room is shown, so marks stay as they are.'; end if;
  if x.step = 'rounds' and p_mark in ('first', 'second') and p_key = any (sg_round(x.content, x.at)) then
    r := x.at; s := case when p_mark = 'first' then 0 else 1 end; k := p_key;
  elsif x.step = 'still_true' and p_mark in ('keep', 'reword', 'retire') then
    select (n - 1)::int into r from jsonb_array_elements(x.content -> 'items') with ordinality t(e, n) where e ->> 'key' = p_key;
    s := 0; k := p_mark;
  end if;
  if r is null then raise exception 'That isn''t on this screen.'; end if;
  if p_on then
    insert into sg_marks (run_id, user_id, round, slot, key) values (p_run, auth.uid(), r, s, k)
      on conflict (run_id, user_id, round, slot) do update set key = excluded.key;
    update sg_runs set answered = true, seq = seq + case when answered then 0 else 1 end where id = p_run;
  else
    delete from sg_marks where run_id = p_run and user_id = auth.uid() and round = r and slot = s and key = k;
  end if;
end $$;

-- Your group's box: the last save wins. p_at is the screen the words were typed
-- on, so a save that arrives late never lands on the next one. For ten seconds
-- after that screen is shown, words still on their way are taken; nothing else.
create or replace function sg_write(p_run uuid, p_at int, p_body text default null, p_picks text[] default null, p_ready boolean default null)
returns void language plpgsql security definer set search_path = public as $$
declare x sg_runs; g int; keys text[];
begin
  x := sg_lock(p_run);
  select grp into g from sg_people where run_id = p_run and user_id = auth.uid();
  if g is null then raise exception 'You aren''t in a group yet.'; end if;
  if p_at < 0 or p_at >= sg_length(x.step, x.content) or (p_at = any (x.shown) and not coalesce(p_body is not null and p_picks is null and p_ready is null
       and clock_timestamp() <= (x.shown_at ->> p_at::text)::timestamptz + interval '10 seconds', false)) then
    raise exception 'The room is shown, so this stays as it is.';
  end if;
  keys := array(select e ->> 'key' from jsonb_array_elements(x.content -> 'items') e);
  insert into sg_answers (run_id, at, grp, body, picks, ready, by)
  values (p_run, p_at, g, left(coalesce(p_body, ''), 4000), array(select k from unnest(coalesce(p_picks, '{}')) k where k = any (keys)), coalesce(p_ready, false), auth.uid())
  on conflict (run_id, at, grp) do update set body = case when p_body is null then sg_answers.body else excluded.body end,
    picks = case when p_picks is null then sg_answers.picks else excluded.picks end,
    ready = coalesce(p_ready, sg_answers.ready), by = excluded.by;
  update sg_runs set answered = answered or p_body is not null or p_picks is not null, seq = seq + 1 where id = p_run;
end $$;

create or replace function sg_settle(p_run uuid, p_key text, p_choice text default null)
returns void language plpgsql security definer set search_path = public as $$
declare x sg_runs;
begin
  x := sg_lock(p_run);
  if not sg_leads(p_run) then raise exception 'Only whoever leads settles one.'; end if;
  if x.step <> 'still_true' or not (0 = any (x.shown)) or not exists (select 1 from jsonb_array_elements(x.content -> 'items') e where e ->> 'key' = p_key)
     or coalesce(p_choice not in ('keep', 'reword', 'retire'), false) then raise exception 'Show the room first.'; end if;
  update sg_runs set settled = case when p_choice is null then settled - p_key else settled || jsonb_build_object(p_key, p_choice) end, seq = seq + 1 where id = p_run;
end $$;

-- Counts for the whole room, never a group or a person, and each kind only when
-- three or more people marked it.
create or replace function sg_counts(p_run uuid, p_round int, p_slot int)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when count(*) >= 3 then (select jsonb_object_agg(k, n) from (
      select key k, count(*) n from sg_marks where run_id = p_run and round = p_round and slot = p_slot group by key) y) end
    from sg_marks where run_id = p_run and round = p_round and slot = p_slot;
$$;

create or replace function sg_view(p_run uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare x sg_runs; c jsonb; g int; lead boolean; results jsonb := '{}'; r int; i int;
begin
  if not coalesce(sg_can(p_run), false) then raise exception 'You can''t open those groups.'; end if;
  select * into x from sg_runs where id = p_run;
  c := sg_content(p_run);
  lead := sg_leads(p_run) and sg_running(x.iteration_id);
  select grp into g from sg_people where run_id = p_run and user_id = auth.uid();
  foreach r in array x.shown loop
    if x.step = 'rounds' then
      results := results || jsonb_build_object(r, jsonb_build_object('first', sg_counts(p_run, r, 0), 'second', sg_counts(p_run, r, 1),
        -- What groups said, with no group number and in an order that says nothing.
        'words', (select coalesce(jsonb_agg(body order by md5(body)), '[]') from sg_answers where run_id = p_run and at = r and btrim(body) <> '')));
    elsif x.step = 'situations' then
      results := results || jsonb_build_object(r, jsonb_build_object(
        'groups', (select coalesce(jsonb_agg(jsonb_build_object('g', grp, 'body', body, 'picks', picks) order by grp), '[]')
                     from sg_answers where run_id = p_run and at = r and (btrim(body) <> '' or cardinality(picks) > 0))));
    else
      for i in 0 .. jsonb_array_length(c -> 'items') - 1 loop
        results := results || jsonb_build_object(c -> 'items' -> i ->> 'key', sg_counts(p_run, i, 0));
      end loop;
    end if;
  end loop;
  return jsonb_build_object(
    'id', x.id, 'step', x.step, 'at', x.at, 'shown', to_jsonb(x.shown), 'seq', x.seq, 'made', x.content is not null, 'answered', x.answered,
    'settled', x.settled, 'running', sg_running(x.iteration_id), 'lead', lead, 'content', c,
    'grp', g,
    -- Your own group's names; whoever leads sees every group, to move people.
    'groups', (select coalesce(jsonb_agg(jsonb_build_object('g', y.grp, 'people', y.people) order by y.grp), '[]')
                 from (select grp, jsonb_agg(user_id order by user_id) people from sg_people where run_id = p_run and (lead or grp = g) group by grp) y),
    'count', (select count(distinct grp) from sg_people where run_id = p_run),
    'ready', (select count(*) from sg_answers a where a.run_id = p_run and a.at = x.at and a.ready
                 and exists (select 1 from sg_people p where p.run_id = p_run and p.grp = a.grp)),
    'box', (select jsonb_build_object('at', a.at, 'body', a.body, 'picks', a.picks, 'ready', a.ready, 'by', a.by) from sg_answers a where a.run_id = p_run and a.at = x.at and a.grp = g),
    'mine', (select coalesce(jsonb_agg(jsonb_build_object('round', round, 'slot', slot, 'key', key)), '[]') from sg_marks where run_id = p_run and user_id = auth.uid()),
    'results', results);
end $$;

-- The runs of a session, in the order they were made, for its recap.
create or replace function sg_list(p_iteration uuid)
returns table (id uuid, ritual_id uuid) language sql stable security definer set search_path = public as $$
  select x.id, x.ritual_id from sg_runs x where x.iteration_id = p_iteration and sg_can(x.id) and x.content is not null order by x.created_at, x.id;
$$;

-- This session's behaviors, the most often marked hardest first: counts only,
-- and only from rounds the room has seen with three or more answering.
create or replace function sg_hardest(p_iteration uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(k order by n desc, k), '{}') from (
    select e.key k, sum(e.value::int) n from sg_runs x, unnest(x.shown) r, jsonb_each_text(coalesce(sg_counts(x.id, r, 1), '{}')) e
     where x.iteration_id = p_iteration and x.step = 'rounds' and sg_can(x.id) group by e.key) y;
$$;

-- A new Refine board holding what was kept and reworded, each card linked to its
-- behavior, so Make drafts never makes a second one. The board open now closes
-- and stays readable.
create or replace function sg_to_board(p_run uuid)
returns int language plpgsql security definer set search_path = public as $$
declare x sg_runs; sys uuid; b uuid; e jsonb; card uuid; n int := 0;
begin
  x := sg_lock(p_run);
  if x.step <> 'still_true' or not sg_leads(p_run) or not coalesce(can_lead(x.org_id), false) then raise exception 'A leader, champion or admin leading this brings them over.'; end if;
  select id into sys from system_categories where org_id = x.org_id and seeded_from = 'culture_refine' and not archived limit 1;
  if sys is null then raise exception 'Turn on Build your culture first.'; end if;
  if not exists (select 1 from jsonb_each_text(x.settled) s join behaviors h on h.id::text = s.key and h.org_id = x.org_id and not coalesce(h.archived, false) and not coalesce(h.is_draft, false) where s.value <> 'retire') then
    raise exception 'Settle one as Keep or Reword first.';
  end if;
  perform pg_advisory_xact_lock(hashtext('board:' || x.org_id::text));
  update boards set status = 'closed', closed_at = now(), seq = seq + 1, vote = case when vote in ('open', 'paused') then 'closed' else vote end
   where org_id = x.org_id and scope = 'culture' and status = 'open';
  b := board_make(x.org_id, 'culture', sys);
  for e in select t.e from jsonb_array_elements(x.content -> 'items') with ordinality t(e, o)
            join behaviors h on h.id::text = t.e ->> 'key' and h.org_id = x.org_id and not coalesce(h.archived, false) and not coalesce(h.is_draft, false)
           where x.settled ->> (t.e ->> 'key') in ('keep', 'reword') order by t.o loop
    insert into board_cards (board_id, state, behavior_id, title)
      values (b, 'in', (e ->> 'key')::uuid, left(e ->> 'title', 300)) returning id into card;
    insert into board_notes (board_id, card_id, named, body, by_user)
      values (b, card, false, left(e ->> 'title', 500), null);
    n := n + 1;
  end loop;
  return n;
end $$;

-- The Turn on dialog lists a package's systems in the package's own order, not
-- by name. Otherwise as r11.13b left it.
create or replace function rollout_preview(o uuid, p_stage int, p_addons text[])
returns json language plpgsql volatile security definer set search_path = public as $$
declare r rollouts; want text[]; now_on text[]; new_on text[]; adds uuid[]; hides uuid[]; held uuid[];
  missing text[]; had uuid[]; k text;
  made json := '[]'; made_new jsonb := '[]'; made_kept jsonb := '[]';
begin
  if not can_roll_out(o) then raise exception 'Only leaders, champions and admins change packages.'; end if;
  select * into r from rollouts where org_id = o;
  if r.org_id is null then r.stage := 4; r.addons := array(select key from packages where kind = 'addon' and not starts_off); end if;
  now_on := package_systems(r.stage, r.addons);
  want := addons_fit(r.addons, coalesce(p_addons, r.addons));
  new_on := package_systems(coalesce(p_stage, r.stage), want);
  select coalesce(array_agg(id), '{}') into adds from system_categories
   where org_id = o and held_by_package and seeded_from = any (new_on);
  select coalesce(array_agg(id), '{}') into hides from system_categories
   where org_id = o and not archived and seeded_from = any (now_on) and not (seeded_from = any (new_on));
  select coalesce(array_agg(id), '{}') into held from system_categories where org_id = o and held_by_package;

  missing := array(select x from unnest(new_on) x where not (x = any (now_on))
                    and not exists (select 1 from system_categories s where s.org_id = o and s.seeded_from = x));
  if cardinality(missing) > 0 then
    begin
      had := array(select id from rituals where org_id = o);
      perform rollout_row(o);
      update rollouts set stage = coalesce(p_stage, stage), addons = want where org_id = o;
      foreach k in array missing loop
        perform seed_system(o, k);
      end loop;
      select coalesce(json_agg(json_build_object('id', null, 'key', s.seeded_from, 'name', s.name, 'about', s.description) order by s.position, (select p.position from packages p where s.seeded_from = any (p.systems) limit 1),
              (select array_position(p.systems, s.seeded_from) from packages p where s.seeded_from = any (p.systems) limit 1), s.name), '[]')
        into made from system_categories s where s.org_id = o and s.seeded_from = any (missing);
      select coalesce(jsonb_agg(t.name), '[]') into made_new from rituals t where t.org_id = o and not (t.id = any (had));
      select coalesce(jsonb_agg(t.name), '[]') into made_kept from rituals t
       where t.org_id = o and not t.archived and t.id = any (had) and exists (select 1 from ritual_systems x
             join system_categories s on s.id = x.system_category_id where x.ritual_id = t.id and s.seeded_from = any (missing));
      raise exception using errcode = 'CP001', message = 'undo the preview';
    exception when sqlstate 'CP001' then null;
    end;
  end if;

  return json_build_object(
    'systems', (select coalesce(json_agg(q.x), '[]') from (
        select x from (
          select json_build_object('id', s.id, 'key', s.seeded_from, 'name', s.name, 'about', s.description) x
            from system_categories s where s.id = any (adds) order by s.position, (select p.position from packages p where s.seeded_from = any (p.systems) limit 1),
              (select array_position(p.systems, s.seeded_from) from packages p where s.seeded_from = any (p.systems) limit 1), s.name) a
        union all select value from json_array_elements(made)) q),
    'new', (select coalesce(json_agg(n.name order by n.name), '[]') from (
        select t.name from rituals t
         where t.org_id = o and t.held_by_package and (exists (select 1 from ritual_systems x where x.ritual_id = t.id and x.system_category_id = any (adds))
           or (t.seeded_from = 'brainstorm' and t.filter = 'workshop_board' and 'brainstorm' = any (want) and not ('brainstorm' = any (r.addons))))
        union select jsonb_array_elements_text(made_new)) n),
    'kept', (select coalesce(json_agg(n.name order by n.name), '[]') from (
        select t.name from rituals t
         where t.org_id = o and not t.archived and exists (select 1 from ritual_systems x where x.ritual_id = t.id and x.system_category_id = any (adds))
        union select jsonb_array_elements_text(made_kept)) n),
    'hidden_systems', (select coalesce(json_agg(s.name order by s.position, s.name), '[]') from system_categories s where s.id = any (hides)),
    'hidden_rituals', (select coalesce(json_agg(t.name order by t.name), '[]') from rituals t
             where t.org_id = o and not t.archived and ((cardinality(hides) > 0 and ritual_goes(t.id, held || hides))
               or (t.seeded_from = 'brainstorm' and t.filter = 'workshop_board' and 'brainstorm' = any (r.addons) and not ('brainstorm' = any (want))))),
    'paused', (select coalesce(json_agg(h.name order by h.name), '[]') from rhythms h
             where h.org_id = o and h.system_category_id = any (hides) and h.paused_at is null and not h.archived));
end $$;
revoke execute on function rollout_preview(uuid, int, text[]) from public, anon;
grant execute on function rollout_preview(uuid, int, text[]) to authenticated;

-- A new small groups session needs Brainstorm, as an Idea board does.
create or replace function board_session_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or new.status not in ('live', 'open') or not ('brainstorm' = any (systems_off(new.org_id))) then return new; end if;
  if board_ritual(new.ritual_id) or sg_ritual(new.ritual_id)
     or exists (select 1 from system_categories where id = new.system_category_id and org_id = new.org_id and seeded_from = 'brainstorm') then
    raise exception 'Brainstorm is off.';
  end if;
  return new;
end $$;
revoke execute on function board_session_guard() from public, anon, authenticated;

-- Grants: the functions a person calls, and nothing else.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'sg\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname = any (array['sg_can', 'sg_open', 'sg_view', 'sg_make', 'sg_move', 'sg_setup', 'sg_step', 'sg_show', 'sg_mark', 'sg_write', 'sg_settle', 'sg_list', 'sg_hardest', 'sg_to_board']) then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
notify pgrst, 'reload schema';
