-- R12.0: one library of ready-made rituals, fewer and better rituals, Strategy
-- Refresh split into quarterly and annual, wording of its own for one agenda,
-- and a history for rituals and systems. Additive. What goes: two rituals the
-- owner asked to fold into behaviors (with their runs), and rituals merged into
-- another, whose runs, answers and comments move with them first.
--
-- Safe to run twice: structure is "if not exists" or "or replace", and the data
-- steps run once (data_marks).

-- 1. Structure ----------------------------------------------------------------

-- Questions, "talk them through" and text for one agenda; they win over the ritual's.
alter table ritual_systems add column if not exists settings jsonb not null default '{}'::jsonb;
-- The ritual an item was added from. No foreign key: the item outlives the ritual.
alter table items add column if not exists source_ritual_id uuid;
create index if not exists items_source_ritual on items (source_ritual_id) where source_ritual_id is not null;

-- The standard text of every ready-made ritual. Seeding reads it.
create table if not exists ritual_library (
  key            text primary key,
  name           text not null,
  filter         text not null,
  minutes        int,
  settings       jsonb not null default '{}'::jsonb,
  practice       text,
  practice_shows text not null default 'collapsed' check (practice_shows in ('open', 'collapsed', 'hidden'))
);
alter table ritual_library enable row level security;
revoke all on ritual_library from public, anon, authenticated;

-- Data steps that have run.
create table if not exists data_marks (mark text primary key, at timestamptz not null default now());
alter table data_marks enable row level security;
revoke all on data_marks from public, anon, authenticated;

-- 2. The library ----------------------------------------------------------------

insert into ritual_library (key, name, filter, minutes, settings, practice, practice_shows)
select v.key, v.name, v.filter, v.minutes, v.settings, v.practice, case when v.filter = 'discussion' then 'open' else 'collapsed' end
  from (values
    ('session_invite', 'Session invite', 'invite', null::int, $j${}$j$::jsonb, 'A calendar invite with the link and the agenda. It goes out when the rhythm is saved or changed.'),
    ('status_request', 'Status request', 'status_request', null, $j${"rocks":true,"measures":true,"commitments":true}$j$::jsonb, 'Each owner updates their rocks, measures and commitments before the session, so the room spends its time on what is off track.'),
    ('behavior_of_the_week', 'Behavior of the Week', 'behavior_week', 5, $j${}$j$::jsonb, null),
    ('recognize', 'Recognize', 'awards', 5, $j${}$j$::jsonb, 'Recognize each other for the exemplary behavior.'),
    ('scorecard_review', 'Scorecard review', 'measures', 5, $j${"all_themes":true}$j$::jsonb, 'Each owner says the number and the zone. Anything Unacceptable becomes an issue; don''t solve it here.'),
    ('rock_standup', 'Rock stand-up', 'rocks', 10, $j${"owners_in_room":true,"open_only":true}$j$::jsonb, 'One owner at a time, in the order on screen. Say the code, and one sentence if it changed. Y or R: raise the issue, don''t solve it here. C only when "done means" is met.'),
    ('todos', 'To-dos', 'commitments', 5, $j${"due":"since_last","owners_in_room":true}$j$::jsonb, 'Each commitment due since the last session: done or not done. Not done is moved once, or becomes an issue.'),
    ('issue_resolution', 'Issue resolution', 'issues', 50, $j${"type":["blocker","idea","insight"],"high_first":true,"pick":"today","limit":3}$j$::jsonb, 'Pick the top three. Take one at a time through the five steps: How to, Clarify, Root cause, Propose, Solve. Skip any step but the last.'),
    ('wrap_up', 'Wrap-up', 'wrap_up', 10, $j${}$j$::jsonb, 'Read back what was decided and who owns what. Who else needs to hear it? Rate the session.'),
    ('check_in', 'Check-in', 'check_in', 5, $j${"prompts":["Yesterday","Today","Blocked"]}$j$::jsonb, 'Answer three prompts before the standup: yesterday, today, and anything blocking you.'),
    ('due_today', 'Due today', 'commitments', 5, $j${"due":"today","owners_in_room":true}$j$::jsonb, 'Commitments due today or overdue, from the people in the room.'),
    ('blockers', 'Blockers', 'issues', 5, $j${"type":"blocker","raised":"today"}$j$::jsonb, 'Issues raised today. Name who will help, and take the rest offline.'),
    ('topics', 'Topics', 'check_in', 5, $j${"prompts":["What I want to talk about","Where I need help"],"who":"direct_report"}$j$::jsonb, 'The direct report sets the topics two days ahead.'),
    ('people_first', 'People first', 'discussion', 10, $j${"prompts":["How are you doing, really?","What’s one highlight since we last talked, at work or outside it?","What do you want to learn or grow into next?"]}$j$::jsonb, E'Connecting people to each other, and to your mission, vision, and values.  How are you doing, really?\n\nConnect across three dimensions: open with Connecting, go deep on a Belonging element, and close on Growing by marking progress and naming a growth commitment. This is two-way dialogue; the best leaders go first, modeling appropriate vulnerability.\n\nPeople-First connection runs across:\n\ni. **Connecting** is leading with the heart before any work:\n\n- How are we doing, whole person\n- What should we know about each other’s world right now\n- What''s one thing you wish I understood about your current work\n- Are you getting energy from what you''re working on\n\nii. **Belonging** is going deep on a shared cultural element, rotating one focus item each cycle:\n\n- Purpose/Mission: how our work connects to why we exist\n- High-performance value or behavior: where did we do well and what to strengthen; when did we stay true despite potential costs\n- Mattering: what difference did our work make, who was served, did anyone notice; whose contribution mattered to you\n\niii. **Growth** is acknowledging progress and committing to action:\n\n- Mark specific growth that has happened (inner, personal, professional)\n- Name one or two growth commitments going forward\n- Agree to what good looks like for each\n- Confirm understanding by having each other play it back\n\nGrowth commitments uncovered here are tracked in the ACT rhythm to ensure progress. P creates them; ACT sustains them.'),
    ('accountability', 'Accountability', 'commitments', 15, $j${"due":"open","from":"sessions","prompts":["What did we each say we’d do, and did we?","If not: is it still important? What’s in the way? What might help?","What are we each promising before next time?"]}$j$::jsonb, E'For each commitment: Kept? Still important? What''s in the way? Any resources needed?\n\nWhat you promised and if kept?\n\nAgreeing to:\n\n- A priority outcome (vision, objectives, results, goals, measures)\n- Actions to deliver it (action items, rocks, initiatives, resolving issues)\n- Whether actions were completed – if not: is it still needed; if so, what got in the way and how can it be resolved/what might help\n- Whether you achieved the outcome – if not: what is still needed; what''s in the way; what else can be done?\n\nGrowth Commitments surfaced in P conversations are tracked here alongside commitments from strategy and operations: owned, with a clear picture of what good looks like, and an honest check on progress each cycle.'),
    ('coaching', 'Coaching', 'discussion', 10, $j${"prompts":["What’s working, and what isn’t?","Where do you want help? What have you already tried?","What will you do next, and what do you need for it?"],"items":"same_people"}$j$::jsonb, E'Ask before telling to uncover the real issue and build ownership.\n\nAssessing the current health of an entity (person, team, department, initiative, or business.) State both the good and the not good. For the not good detail:\n\n- What is the issue and its causes\n- Desired outcome and proposed solution (by the person raising it)\n- The best approach by problem-solving together\n\nOutcomes can include creating new insights, agreeing to action items, and providing resources for success like: Training, Tools and Technology, People, Focus, Advice and Guidance, Support. Capture them as action commitments with owners.'),
    ('transparent_feedback', 'Transparent feedback', 'discussion', 10, $j${"prompts":["These are the specific actions that I like that you are doing.","These are the specific actions that I wish you would do differently."]}$j$::jsonb, E'Feedback both ways: one thing to keep doing and one thing to change.\n\nSharing (to a manager, peer, or report) feedback on what they are doing, using the following format:\n\n- Like: "These are the specific actions that I like that you are doing."\n- Wish that: "These are the specific actions that I wish you would do differently."\n\nThe giver of the Feedback should follow a supportive format such as that from the GIVE model:\n\n- +Get permission; transition to Transparency in PACT meetings\n- +Identify a specific behavior\n- +Validate the person’s reaction/feelings\n- +Explore openness to change\n\nThe receiver of the Feedback should:\n\n- +Ensure understanding by rephrasing it\n- +Thank and let the giver know that you will consider how to address it\n- +Decide what changes, if any, you will make\n- +Get back to the giver with a decision and reasoning when ready\n- +Follow-up to see whether changes help'),
    ('rsvp', 'RSVP', 'rsvp', null, $j${}$j$::jsonb, 'Are you coming? The agenda goes with it.'),
    ('headlines', 'Headlines', 'headlines', 5, $j${}$j$::jsonb, 'Decisions told to this group, and short headlines from each member.'),
    ('insights', 'Insights', 'check_in', 10, $j${"prompts":["What I'm seeing","What it might mean"]}$j$::jsonb, 'One insight each, written ahead. Each can become an Insight issue.'),
    ('one_two_topics', '1–2 topics', 'issues', 40, $j${"pick":"today","limit":2,"from_councils":true,"days":31}$j$::jsonb, 'One or a few of the highest priority issues, picked for today and worked to a decision that solves the root cause.'),
    ('context', 'Context', 'strategy', 10, $j${}$j$::jsonb, 'Where the org is headed: themes, initiatives and this quarter''s rocks.'),
    ('progress_relevance_mood', 'Progress, relevance and mood', 'council_pulse', 40, $j${}$j$::jsonb, 'For each theme, hear what moved and what is stuck, whether it still matters to your team and how people feel about it. Note anything the Leadership Council should hear.'),
    ('closure', 'Closure', 'wrap_up', 10, $j${"tell":"Leadership Council"}$j$::jsonb, 'What was decided, and who else needs to hear it, starting with Leadership Council.'),
    ('vision_scorecard', 'Vision and scorecard', 'strategy', 30, $j${}$j$::jsonb, 'Themes, initiatives and the measures that say whether it''s working.'),
    ('quarterly_goal_review', 'Quarterly goal review', 'goal_review', 60, $j${"horizons":["quarter"]}$j$::jsonb, 'Go through the quarter''s goals one at a time: enter the final value, see where it stands against Threshold, Target and Stretch, and raise an issue where it needs one. Then set next quarter''s three numbers.'),
    ('annual_goal_review', 'Annual goal review', 'goal_review', 90, $j${"horizons":["year","quarter","three_year"]}$j$::jsonb, 'Go through the year''s goals, then its last quarter''s: enter the final values, see where each stands against Threshold, Target and Stretch, and say why. Raise an issue where one needs it. Then set next year''s numbers and next quarter''s. The 3-year tab shows where those goals stand and sets the next ones.'),
    ('quarterly_rock_review', 'Quarterly rock review', 'quarter_review', 60, $j${"horizons":["quarter"]}$j$::jsonb, 'Close the quarter''s rocks one by one against what "done" meant. Say what got in the way of the ones that missed. Then set the next quarter''s rocks.'),
    ('annual_rock_review', 'Annual rock review', 'quarter_review', 90, $j${"horizons":["year","quarter"]}$j$::jsonb, 'Look at the year''s initiatives and the quarter''s rocks together: what got done, what slipped and what it cost. Close the year first, then the quarter. Then update or add next year''s initiatives and set the first quarter''s rocks.'),
    ('theme_review', 'Theme review', 'theme_review', 60, $j${}$j$::jsonb, 'Take each theme in turn: is it still the right thing to pursue? Keep it, renew it with a new outcome and date, or close it and say how it ended.'),
    ('attendance_log', 'Attendance log', 'attendance', 5, $j${}$j$::jsonb, 'Mark everyone who was invited. Absence with notice is respect. Absence without it is the behavior we are tracking.'),
    ('quarter_focus', 'Quarter''s focus', 'discussion', 30, $j${}$j$::jsonb, 'If we only get one thing right next quarter, what is it?'),
    ('solve_top_issues', 'Solve the top issues', 'issues', 90, $j${"high_first":true,"pick":"today","limit":3}$j$::jsonb, 'The top issues, highest first, worked to decisions and commitments.'),
    ('pre_work', 'Pre-work', 'check_in', 15, $j${"prompts":["What went well last quarter","What didn't","The one thing to change"]}$j$::jsonb, 'Written answers before the offsite, so the room starts from them.'),
    ('key_milestones', 'Key milestones', 'rocks', 15, $j${"owners":"all","open_only":true,"by_theme":true,"prompts":["Which milestones and deliverables matter most to both of us?","Are they where we need them to be?"]}$j$::jsonb, 'The few that matter to both of you. Pick any that needs talking about; solve it later.'),
    ('highlights', 'Highlights', 'highlights', 10, $j${}$j$::jsonb, 'Go round the room: one highlight each, good news or bad. Name it, don''t solve it. Most just get noted. If one deserves more, recognize someone, tell the story, or add an issue or an idea.'),
    ('decide_async', 'Decide Async', 'decide_async', null, $j${}$j$::jsonb, E'To collect input from interests before making a decision about any important issue.\n\nWrite up the request in the description: the issue, the outcome wanted, the options with the one you prefer, and who it touches.\n\nEveryone asked comments in writing, by replying to the email or here. When all the input is in, the owner decides: a decision that solves it and the action items that follow, and the issue closes.')
  ) as v(key, name, filter, minutes, settings, practice)
on conflict (key) do update
  set name = excluded.name, filter = excluded.filter, minutes = excluded.minutes,
      settings = excluded.settings, practice = excluded.practice, practice_shows = excluded.practice_shows
  where (ritual_library.name, ritual_library.filter, ritual_library.minutes, ritual_library.settings, ritual_library.practice)
        is distinct from (excluded.name, excluded.filter, excluded.minutes, excluded.settings, excluded.practice);

-- 3. Seeding ------------------------------------------------------------------

-- One ready-made ritual in an org: the one of that name, or made from the library.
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
   order by created_at limit 1;
  if rid is null then
    insert into rituals (org_id, name, practice, filter, minutes, settings, practice_shows, seeded_from, folded, created_by)
    values (o, l.name, l.practice, l.filter, l.minutes, l.settings, l.practice_shows, k, true, null)
    returning id into rid;
  end if;
  return rid;
end $$;

-- What one agenda says differently from the ritual, as seeded.
create or replace function seed_slot(sk text, lib text, part text)
returns jsonb language sql immutable set search_path = public as $$
  select case
    when sk = 'pact' and lib = 'transparent_feedback' and part = 'meeting' then jsonb_build_object('prompts', $j$["These are the specific actions that I like that you are doing.","These are the specific actions that I wish you would do differently.","The direct report goes first. Then the lead answers the same two."]$j$::jsonb)
    when sk = 'same_page' and lib = 'check_in' and part = 'meeting' then jsonb_build_object('talk', true, 'prompts', $j$["Personal: how are you, outside work?","Business: how does it feel right now?","Role: how effective are you in yours, and what gets in the way?","What’s a highlight since last month?"]$j$::jsonb, 'practice', E'Start with each other, before the business. What''s good, what''s challenging.\n\nUncover possible highlights (to add as stories) and challenges (to add as issues).')
    when sk = 'same_page' and lib = 'coaching' and part = 'meeting' then jsonb_build_object('prompts', $j$["Relevance: do we still have the right business model?","Progress: are we making the right progress?","Mood: is everyone still on board?"]$j$::jsonb, 'practice', E'Coach each other on the business as a whole, not on this week’s work. Uncover real issues and build ownership.\n\nAssessing the current health of an entity (person, team, department, initiative, or business.) State both the good and the not good. For the not good detail:\n\n- What is the issue and its causes\n- Desired outcome and proposed solution (by the person raising it)\n- The best approach by problem-solving together\n\nOutcomes can include creating new insights, agreeing to action items, and providing resources for success like: Training, Tools and Technology, People, Focus, Advice and Guidance, Support. Capture them as action commitments with owners.')
    when sk = 'same_page' and lib = 'transparent_feedback' and part = 'meeting' then jsonb_build_object('practice', 'Both ways, and specific. One of you goes first, then the other answers the same two.')
    when sk = 'strategy_annual' and lib = 'pre_work' then jsonb_build_object('prompts', $j$["What went well last year","What didn't","The one thing to change"]$j$::jsonb)
    when sk = 'strategy_annual' and lib = 'quarter_focus' and part = 'meeting' then jsonb_build_object('practice', 'If we only get one thing right next year, what is it? Then: what must the first quarter do for it?')
    else '{}'::jsonb
  end;
$$;

create or replace function seed_highlights(o uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare was text := coalesce(current_setting('cp.seeding', true), ''); rid uuid;
begin
  perform set_config('cp.seeding', 'on', true);
  rid := seed_ritual(o, 'highlights', 'highlights');
  perform set_config('cp.seeding', was, true);
  return rid;
end $$;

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
    ('pact',               'PACT one-to-one',           'Weekly, about 50 minutes. The direct report leads.'),
    ('leadership_council', 'Leadership Council',        'Monthly, 60 minutes: headlines, insights and one or two topics.'),
    ('team_council',       'Team Council',              'Monthly, 60 minutes: context, progress and relevance.'),
    ('strategy_refresh',   'Quarterly Strategy Refresh', 'Quarterly, half to a full day: close the quarter and set the next one.'),
    ('strategy_annual',    'Annual Strategy Refresh',   'Yearly, a one or two day offsite: renew the vision, close the year and set the next one.'),
    ('same_page',          'Same Page Meeting',         'Monthly, 2 to 4 hours, for the visionary and the integrator.')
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
      ('pact', 'meeting', 3, null, 'coaching', null),
      ('pact', 'meeting', 4, null, 'transparent_feedback', null),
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
      ('strategy_annual', 'meeting', 1, null, 'vision_scorecard', 90),
      ('strategy_annual', 'meeting', 2, null, 'theme_review', null),
      ('strategy_annual', 'meeting', 3, null, 'annual_goal_review', null),
      ('strategy_annual', 'meeting', 4, null, 'annual_rock_review', null),
      ('strategy_annual', 'meeting', 5, null, 'quarter_focus', null),
      ('strategy_annual', 'meeting', 6, null, 'solve_top_issues', 120),
      ('strategy_annual', 'meeting', 7, null, 'wrap_up', 15),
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
      ('same_page', 'after', 0, 0, 'wrap_up', null)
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

-- A new organization starts with all of them.
create or replace function seed_r9_systems(o uuid) returns void language plpgsql security definer set search_path = public as $$
declare k text; was text := coalesce(current_setting('cp.seeding', true), '');
begin
  foreach k in array array['leadership_team','standup','pact','leadership_council','team_council','strategy_refresh','strategy_annual','same_page'] loop
    perform seed_system(o, k);
  end loop;
  perform seed_highlights(o);
  perform set_config('cp.seeding', 'on', true);
  perform seed_ritual(o, 'attendance', 'attendance_log');
  perform set_config('cp.seeding', was, true);
end $$;

create or replace function decide_async_ritual(p_org uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; was text := coalesce(current_setting('cp.seeding', true), '');
begin
  if auth.uid() is not null and not is_member(p_org) then raise exception 'Not a member of this organization.'; end if;
  select id into rid from rituals where org_id = p_org and seeded_from = 'decide_async' order by created_at limit 1;
  if rid is null then
    perform set_config('cp.seeding', 'on', true);
    insert into rituals (org_id, name, practice, filter, minutes, settings, practice_shows, seeded_from, folded, created_by)
    select p_org, l.name, l.practice, l.filter, l.minutes, l.settings, l.practice_shows, 'decide_async', true, null
      from ritual_library l where l.key = 'decide_async'
    returning id into rid;
    perform set_config('cp.seeding', was, true);
  end if;
  return rid;
end $$;

-- These ran for a caller with no user, which an anonymous visitor also is.
revoke execute on function seed_system(uuid, text), decide_async_ritual(uuid) from public, anon;
grant execute on function seed_system(uuid, text), decide_async_ritual(uuid) to authenticated, service_role;
revoke execute on function seed_ritual(uuid, text, text), seed_slot(text, text, text), seed_highlights(uuid), seed_r9_systems(uuid) from public, anon, authenticated;
grant execute on function seed_r9_systems(uuid) to service_role;

-- 4. History for rituals and systems -------------------------------------------

-- Nothing is written while an org is being seeded, or by the service with no
-- user (signup). A migration that sets cp.via shows as a portal update.
create or replace function log_quiet() returns boolean language sql stable set search_path = public as $$
  select coalesce(current_setting('cp.seeding', true), '') = 'on'
      or (auth.uid() is null and coalesce(current_setting('cp.via', true), '') = '');
$$;

create or replace function log_record_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k text := tg_argv[0];
  v text := coalesce(nullif(current_setting('cp.via', true), ''), 'portal');
  o jsonb; n jsonb; f text; i int; last_id uuid; long boolean;
begin
  if k in ('ritual', 'system') and log_quiet() then return new; end if;
  if tg_op = 'INSERT' then
    insert into record_events (org_id, kind, record_id, field, via, by) values (new.org_id, k, new.id, 'created', v, auth.uid());
    return new;
  end if;
  o := to_jsonb(old); n := to_jsonb(new);
  for i in 1 .. tg_nargs - 1 loop
    f := tg_argv[i];
    continue when (o -> f) is not distinct from (n -> f);
    continue when k = 'iteration' and f = 'notes' and n ->> 'status' = 'live';
    long := f in ('body', 'notes', 'citation', 'description', 'practice', 'rules');
    select id into last_id from record_events
     where kind = k and record_id = new.id and field = f and by is not distinct from auth.uid() and at > now() - interval '10 minutes'
     order by at desc limit 1;
    if last_id is not null then
      update record_events set to_val = case when long then null else n ->> f end, at = now() where id = last_id;
      delete from record_events where id = last_id and not long and from_val is not distinct from n ->> f;
    else
      insert into record_events (org_id, kind, record_id, field, from_val, to_val, via, by)
      values (new.org_id, k, new.id, f, o ->> f, case when long then null else n ->> f end, v, auth.uid());
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists log_ritual on rituals;
create trigger log_ritual after insert or update on rituals for each row
  execute function log_record_event('ritual', 'name', 'practice', 'description', 'cadence', 'filter', 'minutes', 'settings', 'practice_shows', 'archived');
drop trigger if exists log_system on system_categories;
create trigger log_system after insert or update on system_categories for each row
  execute function log_record_event('system', 'name', 'description', 'rules', 'archived');

-- One line for something added or removed; taking it straight back clears it.
create or replace function log_pair(o uuid, k text, rec uuid, f text, opposite text, p_from text, p_to text)
returns void language plpgsql security definer set search_path = public as $$
declare hit uuid;
begin
  select id into hit from record_events
   where kind = k and record_id = rec and field = opposite and from_val is not distinct from p_from and to_val is not distinct from p_to
     and by is not distinct from auth.uid() and at > now() - interval '10 minutes'
   order by at desc limit 1;
  if hit is not null then
    delete from record_events where id = hit;
    return;
  end if;
  insert into record_events (org_id, kind, record_id, field, from_val, to_val, via, by)
  values (o, k, rec, f, p_from, p_to, coalesce(nullif(current_setting('cp.via', true), ''), 'portal'), auth.uid());
end $$;

-- One line per thing in ten minutes; the first "was" is kept.
create or replace function log_once(o uuid, k text, rec uuid, f text, p_from text, p_to text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update record_events set at = now()
   where kind = k and record_id = rec and field = f and to_val is not distinct from p_to
     and by is not distinct from auth.uid() and at > now() - interval '10 minutes';
  if found then return; end if;
  insert into record_events (org_id, kind, record_id, field, from_val, to_val, via, by)
  values (o, k, rec, f, p_from, p_to, coalesce(nullif(current_setting('cp.via', true), ''), 'portal'), auth.uid());
end $$;

-- What changes on a system's agenda, on the system.
create or replace function log_agenda() returns trigger
language plpgsql security definer set search_path = public as $$
declare sys uuid; rid uuid; o uuid; nm text;
begin
  if log_quiet() then return null; end if;
  if tg_op = 'DELETE' then sys := old.system_category_id; rid := old.ritual_id;
  else sys := new.system_category_id; rid := new.ritual_id;
  end if;
  -- Gone with its system, ritual or organization: there is nothing to say it on.
  select s.org_id into o from system_categories s join organizations g on g.id = s.org_id where s.id = sys;
  if o is null then return null; end if;
  select name into nm from rituals where id = rid;
  if nm is null then return null; end if;
  if tg_op = 'INSERT' then
    perform log_pair(o, 'system', sys, 'agenda_added', 'agenda_removed', new.part, nm);
  elsif tg_op = 'DELETE' then
    perform log_pair(o, 'system', sys, 'agenda_removed', 'agenda_added', old.part, nm);
  else
    if new.ritual_id <> old.ritual_id then
      perform log_once(o, 'system', sys, 'agenda_replaced', (select name from rituals where id = old.ritual_id), nm);
    end if;
    if new.part <> old.part then
      perform log_once(o, 'system', sys, 'agenda_part', old.part, nm);
    elsif new.position is distinct from old.position then
      perform log_once(o, 'system', sys, 'agenda_order', null, null);
    end if;
    if new.minutes is distinct from old.minutes then
      perform log_once(o, 'system', sys, 'agenda_minutes', old.minutes::text, nm);
    end if;
    if new.settings is distinct from old.settings then
      perform log_once(o, 'system', sys, 'agenda_wording', old.settings ->> 'practice', nm);
    end if;
  end if;
  return null;
end $$;
drop trigger if exists log_agenda on ritual_systems;
create trigger log_agenda after insert or update or delete on ritual_systems for each row execute function log_agenda();

-- A deleted ritual leaves its agendas; say so while its name is still here.
create or replace function log_ritual_gone() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not log_quiet() and exists (select 1 from organizations where id = old.org_id) then
    insert into record_events (org_id, kind, record_id, field, from_val, to_val, via, by)
    select old.org_id, 'system', rs.system_category_id, 'agenda_removed', rs.part, old.name,
           coalesce(nullif(current_setting('cp.via', true), ''), 'portal'), auth.uid()
      from ritual_systems rs where rs.ritual_id = old.id;
  end if;
  return old;
end $$;
drop trigger if exists log_ritual_gone on rituals;
create trigger log_ritual_gone before delete on rituals for each row execute function log_ritual_gone();

-- The behaviors a ritual practices, on the ritual.
create or replace function log_ritual_behavior() returns trigger
language plpgsql security definer set search_path = public as $$
declare rid uuid; bid uuid; o uuid; t text;
begin
  if log_quiet() then return null; end if;
  if tg_op = 'DELETE' then rid := old.ritual_id; bid := old.behavior_id;
  else rid := new.ritual_id; bid := new.behavior_id;
  end if;
  select r.org_id into o from rituals r join organizations g on g.id = r.org_id where r.id = rid;
  select title into t from behaviors where id = bid;
  if o is null or t is null then return null; end if;
  if tg_op = 'DELETE' then
    perform log_pair(o, 'ritual', rid, 'behavior_removed', 'behavior_added', null, t);
  else
    perform log_pair(o, 'ritual', rid, 'behavior_added', 'behavior_removed', null, t);
  end if;
  return null;
end $$;
drop trigger if exists log_ritual_behavior on behavior_rituals;
create trigger log_ritual_behavior after insert or delete on behavior_rituals for each row execute function log_ritual_behavior();

revoke execute on function log_quiet(), log_pair(uuid, text, uuid, text, text, text, text), log_once(uuid, text, uuid, text, text, text),
  log_agenda(), log_ritual_gone(), log_ritual_behavior() from public, anon, authenticated;

-- 5. Merging one ritual into another ------------------------------------------

-- Two agenda rows that become one: the one there wins, and no text is lost.
create or replace function merge_slot(a jsonb, b jsonb, base text)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  r jsonb := coalesce(b, '{}'::jsonb) || coalesce(a, '{}'::jsonb);
  has text := a ->> 'practice';
  more text := b ->> 'practice';
begin
  if more is not null then
    if has is not null then
      if position(more in has) = 0 then r := r || jsonb_build_object('practice', has || E'\n\n' || more); end if;
    elsif position(more in coalesce(base, '')) = 0 then
      r := r || jsonb_build_object('practice', concat_ws(E'\n\n', nullif(btrim(base), ''), more));
    else
      r := r - 'practice';
    end if;
  end if;
  if a ? 'prompts' and b ? 'prompts' then
    r := r || jsonb_build_object('prompts', (a -> 'prompts') || coalesce(
      (select jsonb_agg(x) from jsonb_array_elements(b -> 'prompts') x where not (a -> 'prompts') @> jsonb_build_array(x)), '[]'::jsonb));
  end if;
  return r;
end $$;

-- A session's blocks with one ritual swapped for another; two blocks of the
-- target become one, with their time added.
create or replace function merge_blocks(blocks jsonb, p_from uuid, p_to uuid)
returns jsonb language plpgsql immutable set search_path = public as $$
declare kept jsonb := '[]'::jsonb; b jsonb; a jsonb; j int; hit int;
begin
  for b in select x.value from jsonb_array_elements(blocks) with ordinality as x(value, n) order by x.n loop
    if b ->> 'ritual_id' = p_from::text then b := jsonb_set(b, '{ritual_id}', to_jsonb(p_to::text)); end if;
    hit := null;
    if b ->> 'ritual_id' = p_to::text then
      for j in 0 .. jsonb_array_length(kept) - 1 loop
        if kept -> j ->> 'ritual_id' = p_to::text then hit := j; exit; end if;
      end loop;
    end if;
    if hit is null then
      kept := kept || jsonb_build_array(b);
    else
      a := kept -> hit;
      a := b || a || jsonb_strip_nulls(jsonb_build_object(
        'seconds', case when a ->> 'seconds' is not null or b ->> 'seconds' is not null then coalesce((a ->> 'seconds')::numeric, 0) + coalesce((b ->> 'seconds')::numeric, 0) end,
        'min', case when a ->> 'min' is not null or b ->> 'min' is not null then coalesce((a ->> 'min')::numeric, 0) + coalesce((b ->> 'min')::numeric, 0) end,
        'skipped', case when a ? 'skipped' or b ? 'skipped' then coalesce((a ->> 'skipped')::boolean, false) and coalesce((b ->> 'skipped')::boolean, false) end,
        'behavior_ids', case when a ? 'behavior_ids' or b ? 'behavior_ids' then
          (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(coalesce(a -> 'behavior_ids', '[]') || coalesce(b -> 'behavior_ids', '[]')) x) end));
      kept := jsonb_set(kept, array[hit::text], a);
    end if;
  end loop;
  return kept;
end $$;

-- Move everything on p_from to p_to, then delete p_from. p_drop lists seeded
-- texts not worth keeping; any other wording that differs stays on its agenda.
create or replace function merge_ritual(p_from uuid, p_to uuid, p_drop text[] default '{}')
returns void language plpgsql security definer set search_path = public as $$
declare
  f rituals;
  t rituals;
  s ritual_systems;
  d ritual_systems;
  extra jsonb := '{}'::jsonb;
  own text;
begin
  if p_from is null or p_to is null or p_from = p_to then return; end if;
  select * into f from rituals where id = p_from for update;
  select * into t from rituals where id = p_to for update;
  if f.id is null or t.id is null then return; end if;
  if f.org_id <> t.org_id then raise exception 'Those rituals are in different organizations.'; end if;
  if f.applies_to_all then raise exception 'The weekly practice ritual is not merged away.'; end if;

  -- What its agendas need to go on saying.
  own := btrim(replace(coalesce(f.practice, ''), E'\r', ''));
  if own = any(p_drop) then own := ''; end if;
  if btrim(coalesce(f.description, '')) <> '' and position(btrim(f.description) in own) = 0 then
    own := concat_ws(E'\n\n', btrim(f.description), nullif(own, ''));
  end if;
  if own <> '' and own <> btrim(replace(coalesce(t.practice, ''), E'\r', '')) then
    extra := extra || jsonb_build_object('practice', own);
  end if;
  if jsonb_typeof(f.settings -> 'prompts') = 'array' and jsonb_array_length(f.settings -> 'prompts') > 0
     and (f.settings -> 'prompts') is distinct from (t.settings -> 'prompts') and not (f.settings -> 'prompts')::text = any(p_drop) then
    extra := extra || jsonb_build_object('prompts', f.settings -> 'prompts');
  end if;
  if f.filter = 'discussion' and t.filter = 'check_in' then
    extra := extra || '{"talk": true}'::jsonb;
  end if;

  -- Agenda rows.
  for s in select * from ritual_systems where ritual_id = p_from order by position loop
    select * into d from ritual_systems where ritual_id = p_to and system_category_id = s.system_category_id and part = s.part;
    if d.id is null then
      update ritual_systems set ritual_id = p_to, settings = extra || s.settings,
             minutes = coalesce(s.minutes, case when s.part = 'meeting' and f.minutes is distinct from t.minutes then f.minutes end)
       where id = s.id;
    else
      update ritual_systems set settings = merge_slot(d.settings, extra || s.settings, t.practice) where id = d.id;
      delete from ritual_systems where id = s.id;
    end if;
  end loop;

  -- Rhythms: who leads it and when, what was sent, what came back.
  update rhythm_rituals x set lead_user_id = coalesce(x.lead_user_id, y.lead_user_id), delay_minutes = coalesce(x.delay_minutes, y.delay_minutes)
    from rhythm_rituals y where x.ritual_id = p_to and y.ritual_id = p_from and x.rhythm_id = y.rhythm_id and x.part = y.part;
  delete from rhythm_rituals y where y.ritual_id = p_from
     and exists (select 1 from rhythm_rituals x where x.ritual_id = p_to and x.rhythm_id = y.rhythm_id and x.part = y.part);
  update rhythm_rituals set ritual_id = p_to where ritual_id = p_from;
  delete from rhythm_sends y where y.ritual_id = p_from
     and exists (select 1 from rhythm_sends x where x.ritual_id = p_to and x.rhythm_id = y.rhythm_id and x.part = y.part and x.on_date = y.on_date);
  update rhythm_sends set ritual_id = p_to where ritual_id = p_from;
  update rhythm_answers x set answer = x.answer || E'\n\n' || y.answer
    from rhythm_answers y where x.ritual_id = p_to and y.ritual_id = p_from and x.rhythm_id = y.rhythm_id and x.on_date = y.on_date and x.user_id = y.user_id and x.answer <> y.answer;
  delete from rhythm_answers y where y.ritual_id = p_from
     and exists (select 1 from rhythm_answers x where x.ritual_id = p_to and x.rhythm_id = y.rhythm_id and x.on_date = y.on_date and x.user_id = y.user_id);
  update rhythm_answers set ritual_id = p_to where ritual_id = p_from;
  update session_answers x set answer = x.answer || E'\n\n' || y.answer
    from session_answers y where x.ritual_id = p_to and y.ritual_id = p_from and x.iteration_id = y.iteration_id and x.user_id = y.user_id and x.answer <> y.answer;
  delete from session_answers y where y.ritual_id = p_from
     and exists (select 1 from session_answers x where x.ritual_id = p_to and x.iteration_id = y.iteration_id and x.user_id = y.user_id);
  update session_answers set ritual_id = p_to where ritual_id = p_from;
  update email_changes set ritual_id = p_to where ritual_id = p_from;
  update reply_tokens set about = (select jsonb_agg(case when x.value ->> 'ritual_id' = p_from::text then jsonb_set(x.value, '{ritual_id}', to_jsonb(p_to::text)) else x.value end order by x.n)
                                     from jsonb_array_elements(about) with ordinality as x(value, n))
   where about @> jsonb_build_array(jsonb_build_object('ritual_id', p_from));
  update scribe_imports set rituals = (select jsonb_agg(case when x.value ->> 'ritual_id' = p_from::text then jsonb_set(x.value, '{ritual_id}', to_jsonb(p_to::text)) else x.value end order by x.n)
                                         from jsonb_array_elements(rituals) with ordinality as x(value, n))
   where rituals @> jsonb_build_array(jsonb_build_object('ritual_id', p_from));

  -- Runs. A run inside a session must be of a ritual on that agenda; an old one
  -- may not be any more, so the check is held off while the id changes.
  update iterations set status = 'closed', ended_at = coalesce(ended_at, now())
   where about_ritual_id = p_from and status = 'open'
     and exists (select 1 from iterations x where x.about_ritual_id = p_to and x.status = 'open');
  update iterations set about_ritual_id = p_to where about_ritual_id = p_from;
  alter table iterations disable trigger iterations_guard_parent;
  update iterations set ritual_id = p_to where ritual_id = p_from;
  alter table iterations enable trigger iterations_guard_parent;
  update iterations set live_blocks = merge_blocks(live_blocks, p_from, p_to)
   where org_id = f.org_id and live_blocks @> jsonb_build_array(jsonb_build_object('ritual_id', p_from));
  update iterations set current_block = p_to where current_block = p_from;
  update items set source_ritual_id = p_to where source_ritual_id = p_from;

  -- Behaviors, proposals to change it, and the talk on it.
  insert into behavior_rituals (behavior_id, ritual_id)
  select behavior_id, p_to from behavior_rituals where ritual_id = p_from
  on conflict do nothing;
  update ritual_changes set ritual_id = p_to where ritual_id = p_from;
  update record_comments set record_id = p_to where kind = 'ritual' and record_id = p_from;
  update record_events set record_id = p_to where kind = 'ritual' and record_id = p_from;
  update proposals set record_id = p_to where kind = 'ritual' and record_id = p_from;
  update notifications set record_id = p_to where record_kind = 'ritual' and record_id = p_from;
  delete from record_follows y where y.kind = 'ritual' and y.record_id = p_from
     and exists (select 1 from record_follows x where x.kind = 'ritual' and x.record_id = p_to and x.user_id = y.user_id);
  update record_follows set record_id = p_to where kind = 'ritual' and record_id = p_from;
  delete from record_reactions y where y.kind = 'ritual' and y.record_id = p_from
     and exists (select 1 from record_reactions x where x.kind = 'ritual' and x.record_id = p_to and x.user_id = y.user_id and x.comment_id is not distinct from y.comment_id);
  update record_reactions set record_id = p_to where kind = 'ritual' and record_id = p_from;
  update stories set from_id = p_to where from_kind = 'ritual' and from_id = p_from;
  update recognitions set from_id = p_to where from_kind = 'ritual' and from_id = p_from;
  update award_grants set from_id = p_to where from_kind = 'ritual' and from_id = p_from;

  if t.archived and not f.archived then update rituals set archived = false where id = p_to; end if;
  insert into record_events (org_id, kind, record_id, field, from_val, to_val, via, by)
  values (t.org_id, 'ritual', p_to, 'merged', f.practice, f.name, coalesce(nullif(current_setting('cp.via', true), ''), 'migration'), auth.uid());
  delete from rituals where id = p_from;
end $$;

revoke execute on function merge_slot(jsonb, jsonb, text), merge_blocks(jsonb, uuid, uuid), merge_ritual(uuid, uuid, text[]) from public, anon, authenticated;

-- 6. Organizations already here (once) ----------------------------------------

do $r12$
declare
  o record;
  r record;
  s record;
  f record;
  old jsonb := $j${"people first":["Start with the person, not the work. How are you doing, really?"],"coaching":["Ask before telling. Capture any commitment that comes out of it."],"transparent feedback":["Feedback both ways: one thing to keep doing and one thing to change."],"accountability":["The direct report's commitments: kept? Still important? What's in the way?","What you each promised in these one-to-ones: kept? Still important? What's in the way?","What you each promised in these one-to-ones: kept? Still important? What’s in the way?","What you promised and if kept?\n\nAgreeing to:\n\n- A priority outcome (vision, objectives, results, goals, measures)\n- Actions to deliver it (action items, rocks, initiatives, resolving issues)\n- Whether actions were completed – if not: is it still needed; if so, what got in the way and how can it be resolved/what might help\n- Whether you achieved the outcome – if not: what is still needed; what's in the way; what else can be done?\n\nGrowth Commitments surfaced in P conversations are tracked here alongside commitments from strategy and operations: owned, with a clear picture of what good looks like, and an honest check on progress each cycle."],"decide async":["For a call that is hard to undo, reaches past one team or costs real money. Write it up in the description: the issue, the outcome wanted, the options with the one you prefer, and who it touches. Everyone asked comments in writing, by replying to the email or here. When all the input is in, the owner decides: a decision that solves it and the action items that follow, and the issue closes."],"1–2 topics":["One or two issues picked for today, worked to a decision."],"rewards":["Name one person and the behavior you saw. Each award posts as soon as it is added."],"warm-up":["Recognize each other for the quarter's behaviors."],"state of the business":["Coach each other on the business as a whole, not on this week’s work."],"same page check-in":["Start with each other, before the business."],"same page feedback":["Both ways, and specific. One of you goes first, then the other answers the same two."],"progress check":["Rocks by theme. What moved, what is stuck."],"relevance check":["Does what we heard change what this team does? Capture any insight."],"mood check":["One word each, in the room."],"quarterly review":["The quarter against its bands, the rocks delivered and follow-through. Then Miles drafts next quarter's rocks and bands for the New goals and rocks block."],"new goals and rocks":["Set next quarter's rocks and measure goals. Opens Plan ahead."],"new items owned":["Each person gets what they now own from the session."]}$j$::jsonb;
  drops text[];
  libs text[];
  rid uuid; w uuid; prm uuid; q uuid; sys uuid; b2 uuid; b13 uuid;
  binder text;
begin
  if exists (select 1 from data_marks where mark = 'r12.0') then return; end if;
  perform set_config('cp.via', 'migration', true);
  select coalesce(array_agg(x), '{}') || array['["One word for how I''m doing"]'::jsonb::text]
    into drops from jsonb_each(old) e, jsonb_array_elements_text(e.value) x;

  for o in select id, name from organizations order by created_at loop

    -- Standard text, only where the org never wrote its own.
    for r in select * from ritual_library where key in ('people_first', 'coaching', 'transparent_feedback', 'accountability', 'one_two_topics') loop
      update rituals x set practice = r.practice
       where x.org_id = o.id and lower(trim(x.name)) = lower(r.name) and x.filter = r.filter
         and (nullif(btrim(x.practice), '') is null
           or btrim(replace(x.practice, E'\r', '')) in (select jsonb_array_elements_text(old -> lower(r.name))));
    end loop;
    update rituals x set practice = l.practice from ritual_library l
     where l.key = 'decide_async' and x.org_id = o.id and x.seeded_from = 'decide_async'
       and (nullif(btrim(x.practice), '') is null
         or btrim(replace(x.practice, E'\r', '')) in (select jsonb_array_elements_text(old -> 'decide async')));

    -- Feedback asks the same two things everywhere; PACT says who goes first.
    update rituals x set settings = (x.settings - 'who') || jsonb_build_object('prompts', l.settings -> 'prompts')
      from ritual_library l
     where l.key = 'transparent_feedback' and x.org_id = o.id and lower(trim(x.name)) = lower(l.name) and x.filter = l.filter
       and (x.settings -> 'prompts' is null or x.settings -> 'prompts' = '[]'::jsonb
         or x.settings -> 'prompts' = $j$["One thing I’d like more of from you…","One thing that would make my work easier…","The direct report goes first. Then the lead answers the same two."]$j$::jsonb);
    update ritual_systems rs set settings = seed_slot('pact', 'transparent_feedback', 'meeting') || rs.settings
      from rituals x, system_categories sc, ritual_library l
     where rs.ritual_id = x.id and sc.id = rs.system_category_id and x.org_id = o.id and sc.seeded_from = 'pact' and rs.part = 'meeting'
       and l.key = 'transparent_feedback' and lower(trim(x.name)) = lower(l.name) and x.settings -> 'prompts' = l.settings -> 'prompts';
    update rituals set settings = settings || '{"items": "same_people"}'::jsonb
     where org_id = o.id and lower(trim(name)) = 'coaching' and filter = 'discussion' and not settings ? 'items';

    -- Mountain Vistage only: two rituals become behaviors' tips, one becomes a
    -- guide, attendance is marked, and the MyVistage check-in moves to its meeting.
    if o.name = 'Mountain Vistage' then
      select id into b2 from behaviors where org_id = o.id and number = 2 and lower(trim(title)) = 'guard and respect time';
      select id into b13 from behaviors where org_id = o.id and number = 13 and lower(trim(title)) = 'speak your truth';
      if b2 is null or b13 is null then
        raise exception 'R12.0: Mountain Vistage behavior 2 "Guard and respect time" or 13 "Speak your truth" was not found.';
      end if;
      update behaviors b set coaching_tips = coalesce(b.coaching_tips, '{}') || array(
          select x.t from unnest(array[
            'Block the meeting day as unavailable for the full year, set each December.',
            'Half a day is not attendance. If the day can''t be protected, that is a conversation with the chair, not a quiet early exit.'
          ]) with ordinality as x(t, n) where not x.t = any(coalesce(b.coaching_tips, '{}')) order by x.n)
       where b.id = b2;
      update behaviors b set coaching_tips = coalesce(b.coaching_tips, '{}') || array(
          select x.t from unnest(array[
            'Ask early, while the problem is still small enough to be interesting. Message the group or any member, and name what you need: perspective, an introduction, or someone who has done this before.'
          ]) x(t) where not x.t = any(coalesce(b.coaching_tips, '{}'))),
        teaching_points = coalesce(b.teaching_points, '{}') || array(
          select x.t from unnest(array['If you are rehearsing whether to ask, you have already waited too long.']) x(t)
           where not x.t = any(coalesce(b.teaching_points, '{}')))
       where b.id = b13;

      update rituals set filter = 'discussion', practice_shows = 'open'
       where org_id = o.id and lower(trim(name)) = 'rsvp on myvistage, five days before' and filter = 'rsvp';

      update rituals x set name = 'Attendance log', filter = 'attendance', practice_shows = 'collapsed',
             practice = case when x.practice like '%Absence with notice is respect%'
               then 'Absence with notice is respect. Absence without it is the behavior we are tracking.' else x.practice end,
             description = case when x.description like '%Absence with notice is respect%' then null else x.description end
       where x.org_id = o.id and lower(trim(x.name)) = 'attendance log' and x.filter = 'discussion';

      update rituals set name = 'Quarterly goal review', filter = 'goal_review', settings = settings || '{"horizons": ["quarter"]}'::jsonb
       where org_id = o.id and lower(trim(name)) = 'annual and quarterly goal review';

      for f in select id, practice from rituals where org_id = o.id and lower(trim(name)) = 'check-in' and filter = 'check_in' and practice ilike '%myvistage%' loop
        update ritual_systems rs set settings = jsonb_build_object('practice', f.practice, 'prompts', jsonb_build_array(
                 'One most significant event since last meeting', 'This month''s question',
                 'What issue, decision, challenge or opportunity would benefit from the group?')) || rs.settings
          from system_categories sc
         where rs.ritual_id = f.id and sc.id = rs.system_category_id and lower(trim(sc.name)) = 'peer team meeting' and rs.part = 'meeting';
        if found then
          update rituals set practice = (select practice from ritual_library where key = 'check_in') where id = f.id;
        else
          raise notice 'R12.0: Check-in names MyVistage but is not on the Peer Team Meeting agenda; its text stays.';
        end if;
      end loop;
    end if;

    -- The two that are behaviors now. Their runs go with them.
    for f in select id, name, (select count(*) from iterations i where i.ritual_id = x.id) as runs from rituals x
              where x.org_id = o.id and lower(replace(trim(x.name), '’', '''')) in ('full day, protected', 'ask for help, don''t wait until struggling') loop
      raise notice 'R12.0: deleting "%" in % (% runs)', f.name, o.name, f.runs;
      delete from notifications where record_kind = 'ritual' and record_id = f.id;
      delete from rituals where id = f.id;
    end loop;

    -- One Recognize for Rewards and Warm-up.
    for f in select id from rituals where org_id = o.id and lower(trim(name)) in ('rewards', 'warm-up') and filter = 'awards' loop
      perform merge_ritual(f.id, seed_ritual(o.id, 'leadership_team', 'recognize'), drops);
    end loop;

    -- The Same Page rituals become the ones everyone uses, worded for that meeting.
    for r in select * from (values ('state of the business', 'discussion', 'coaching'),
                                   ('same page check-in', 'discussion', 'check_in'),
                                   ('same page feedback', 'discussion', 'transparent_feedback')) as m(nm, flt, lib) loop
      for f in select id, array(select distinct rs.system_category_id from ritual_systems rs where rs.ritual_id = x.id and rs.part = 'meeting') as on_
                 from rituals x where x.org_id = o.id and lower(trim(x.name)) = r.nm and x.filter = r.flt loop
        rid := seed_ritual(o.id, 'same_page', r.lib);
        perform merge_ritual(f.id, rid, drops);
        update ritual_systems set settings = seed_slot('same_page', r.lib, 'meeting') || settings
         where ritual_id = rid and system_category_id = any(f.on_) and part = 'meeting';
      end loop;
    end loop;

    -- Mountain Vistage's Accountability Binder. PACT one-to-ones take the
    -- standard text; its other meetings keep the Binder's.
    if o.name = 'Mountain Vistage' then
      for f in select id, btrim(replace(practice, E'\r', '')) as practice from rituals where org_id = o.id and lower(trim(name)) = 'accountability binder' and filter = 'commitments' loop
        rid := seed_ritual(o.id, 'same_page', 'accountability');
        perform merge_ritual(f.id, rid, drops);
        update ritual_systems rs set settings = rs.settings - 'practice' from system_categories sc
         where rs.ritual_id = rid and sc.id = rs.system_category_id and sc.seeded_from = 'pact' and rs.settings ->> 'practice' = f.practice;
      end loop;
    end if;

    for f in select id from rituals where org_id = o.id and (
               (lower(trim(name)) = 'quarterly review' and filter = 'quarter_review')
            or (lower(trim(name)) = 'new goals and rocks' and filter = 'strategy'))
             order by (filter = 'quarter_review') desc loop
      perform merge_ritual(f.id, seed_ritual(o.id, 'strategy_refresh', 'quarterly_rock_review'), drops);
    end loop;

    for f in select id from rituals where org_id = o.id and lower(trim(name)) = 'offsite close' and filter = 'wrap_up' loop
      perform merge_ritual(f.id, seed_ritual(o.id, 'strategy_refresh', 'wrap_up'), drops);
    end loop;

    -- Strategy Refresh is now the quarterly one.
    update system_categories x set name = 'Quarterly Strategy Refresh',
           description = case when x.description = 'Quarterly half or full day; yearly one or two day offsite.'
             then 'Quarterly, half to a full day: close the quarter and set the next one.' else x.description end
     where x.org_id = o.id and x.seeded_from = 'strategy_refresh' and x.name = 'Strategy Refresh'
       and not exists (select 1 from system_categories y where y.org_id = o.id and y.name = 'Quarterly Strategy Refresh');

    select id into q from system_categories where org_id = o.id and seeded_from = 'strategy_refresh' limit 1;
    if q is not null then
      delete from ritual_systems rs using rituals x
       where rs.ritual_id = x.id and rs.system_category_id = q and rs.part = 'meeting' and x.filter = 'check_in' and lower(trim(x.name)) = 'pre-work';
      for r in select * from (values
          ('before', 0, null::int, 'session_invite', 'invite', null::int), ('before', 1, -20160, 'rsvp', 'rsvp', null), ('before', 2, -10080, 'pre_work', null, null),
          ('meeting', 0, null, 'recognize', null, 30), ('meeting', 1, null, 'vision_scorecard', null, 30), ('meeting', 2, null, 'quarterly_goal_review', null, 60),
          ('meeting', 3, null, 'quarterly_rock_review', null, 60), ('meeting', 4, null, 'quarter_focus', null, 30), ('meeting', 5, null, 'solve_top_issues', null, 90),
          ('meeting', 6, null, 'wrap_up', 'wrap_up', 15)) as a(part, pos, delay, lib, one_of, mins) order by part, pos loop
        -- A meeting keeps the close it has (Rating and recap), and one invite and RSVP are enough.
        continue when r.one_of is not null and exists (select 1 from ritual_systems rs join rituals x on x.id = rs.ritual_id
          where rs.system_category_id = q and rs.part = r.part and x.filter = r.one_of
            and (r.one_of <> 'wrap_up' or lower(trim(x.name)) <> 'wrap-up'));
        rid := seed_ritual(o.id, 'strategy_refresh', r.lib);
        insert into ritual_systems (ritual_id, system_category_id, part, position, delay_minutes, minutes)
        values (rid, q, r.part, r.pos, r.delay, (select r.mins from rituals x where x.id = rid and x.minutes is distinct from r.mins))
        on conflict (ritual_id, system_category_id, part) do update
          set minutes = case when excluded.part = 'meeting' then excluded.minutes else ritual_systems.minutes end;
      end loop;
      update rituals set archived = false where archived and id in (select ritual_id from ritual_systems where system_category_id = q)
         and exists (select 1 from system_categories where id = q and not archived);
      -- The standard order, then what the org added, then the close.
      with ranked as (
        select rs.id, row_number() over (order by
                 case when x.filter = 'wrap_up' then 1000 else coalesce(std.n, 100 + rs.position) end, rs.position) - 1 as n
          from ritual_systems rs join rituals x on x.id = rs.ritual_id
          left join (values ('recognize', 0), ('vision and scorecard', 1), ('quarterly goal review', 2), ('quarterly rock review', 3),
                            ('quarter''s focus', 4), ('solve the top issues', 5)) as std(nm, n) on std.nm = lower(trim(x.name))
         where rs.system_category_id = q and rs.part = 'meeting')
      update ritual_systems rs set position = ranked.n from ranked where rs.id = ranked.id and rs.position <> ranked.n;
    end if;

    -- Every org gets the annual one, and the attendance log.
    perform seed_system(o.id, 'strategy_annual');
    perform seed_ritual(o.id, 'attendance', 'attendance_log');
    if o.name = 'Mountain Vistage' then
      insert into behavior_rituals (behavior_id, ritual_id)
      select br.behavior_id, a.id from behavior_rituals br
        join rituals g on g.id = br.ritual_id and g.org_id = o.id and lower(trim(g.name)) = 'quarterly goal review'
        join rituals a on a.org_id = o.id and lower(trim(a.name)) = 'annual goal review'
      on conflict do nothing;
    end if;

    -- Team Council: context, then progress, relevance and mood theme by theme, then closure.
    for s in select id from system_categories where org_id = o.id and seeded_from = 'team_council' loop
      prm := seed_ritual(o.id, 'team_council', 'progress_relevance_mood');
      for f in select x.id from ritual_systems rs join rituals x on x.id = rs.ritual_id
                where rs.system_category_id = s.id and rs.part = 'meeting' and (lower(trim(x.name)), x.filter) in
                      (('progress check', 'rocks'), ('relevance check', 'discussion'), ('mood check', 'check_in'))
                order by rs.position loop
        if exists (select 1 from ritual_systems rs join system_categories sc on sc.id = rs.system_category_id
                    where rs.ritual_id = f.id and sc.seeded_from is distinct from 'team_council') then
          -- Used elsewhere too: only Team Council changes.
          delete from ritual_systems where ritual_id = f.id and system_category_id = s.id;
          delete from rhythm_rituals x using rhythms h where x.rhythm_id = h.id and h.system_category_id = s.id and x.ritual_id = f.id;
        else
          perform merge_ritual(f.id, prm, drops);
        end if;
      end loop;
      delete from ritual_systems rs using rituals x
       where rs.ritual_id = x.id and rs.system_category_id = s.id and rs.part = 'meeting' and x.filter = 'headlines' and lower(trim(x.name)) = 'headlines';
      insert into ritual_systems (ritual_id, system_category_id, part, position)
      select prm, s.id, 'meeting', 1 on conflict (ritual_id, system_category_id, part) do nothing;
      update ritual_systems rs set minutes = case when x.minutes is distinct from v.mins then v.mins end
        from rituals x, (values ('context', 10), ('progress, relevance and mood', 40), ('closure', 10)) as v(nm, mins)
       where rs.ritual_id = x.id and rs.system_category_id = s.id and rs.part = 'meeting' and lower(trim(x.name)) = v.nm;
      with ranked as (
        select rs.id, row_number() over (order by
                 case when x.filter = 'wrap_up' then 1000 when lower(trim(x.name)) = 'context' then 0
                      when x.filter = 'council_pulse' then 1 else 100 + rs.position end, rs.position) - 1 as n
          from ritual_systems rs join rituals x on x.id = rs.ritual_id where rs.system_category_id = s.id and rs.part = 'meeting')
      update ritual_systems rs set position = ranked.n from ranked where rs.id = ranked.id and rs.position <> ranked.n;
    end loop;

    -- Leadership Council's topics start from the Team Councils' recaps.
    update rituals x set settings = x.settings || '{"from_councils": true}'::jsonb
                         || case when x.settings ? 'days' then '{}'::jsonb else '{"days": 31}'::jsonb end
     where x.org_id = o.id and x.filter = 'issues' and lower(trim(x.name)) in ('1–2 topics', 'process issues') and not x.settings ? 'from_councils'
       and exists (select 1 from ritual_systems rs join system_categories sc on sc.id = rs.system_category_id
                    where rs.ritual_id = x.id and (sc.seeded_from = 'leadership_council' or lower(trim(sc.name)) = 'leadership council'));

    -- New items owned: each system's own wrap-up sends it now.
    for s in select rs.id, rs.ritual_id, rs.system_category_id as sys, sc.seeded_from, x.practice
               from ritual_systems rs join rituals x on x.id = rs.ritual_id join system_categories sc on sc.id = rs.system_category_id
              where sc.org_id = o.id and rs.part = 'after' and x.filter = 'items_owned' loop
      w := null;
      select rs.ritual_id into w from ritual_systems rs join rituals x on x.id = rs.ritual_id
       where rs.system_category_id = s.sys and rs.part = 'meeting' and x.filter = 'wrap_up' order by rs.position limit 1;
      if w is null then w := seed_ritual(o.id, coalesce(s.seeded_from, 'leadership_team'), 'wrap_up'); end if;
      update rhythm_rituals x set ritual_id = w from rhythms h
       where x.rhythm_id = h.id and h.system_category_id = s.sys and x.ritual_id = s.ritual_id and x.part = 'after'
         and not exists (select 1 from rhythm_rituals y where y.rhythm_id = x.rhythm_id and y.ritual_id = w and y.part = 'after');
      update rhythm_sends x set ritual_id = w from rhythms h
       where x.rhythm_id = h.id and h.system_category_id = s.sys and x.ritual_id = s.ritual_id and x.part = 'after'
         and not exists (select 1 from rhythm_sends y where y.rhythm_id = x.rhythm_id and y.ritual_id = w and y.part = 'after' and y.on_date = x.on_date);
      delete from rhythm_rituals x using rhythms h where x.rhythm_id = h.id and h.system_category_id = s.sys and x.ritual_id = s.ritual_id and x.part = 'after';
      delete from rhythm_sends x using rhythms h where x.rhythm_id = h.id and h.system_category_id = s.sys and x.ritual_id = s.ritual_id and x.part = 'after';
      if exists (select 1 from ritual_systems where ritual_id = w and system_category_id = s.sys and part = 'after') then
        delete from ritual_systems where id = s.id;
      else
        update ritual_systems set ritual_id = w where id = s.id;
      end if;
    end loop;
    for f in select id from rituals where org_id = o.id and filter = 'items_owned' and lower(trim(name)) = 'new items owned' loop
      perform merge_ritual(f.id, seed_ritual(o.id, 'leadership_team', 'wrap_up'), drops);
    end loop;
    -- A quarterly agenda with no After part gets its close there.
    if q is not null and not exists (select 1 from ritual_systems where system_category_id = q and part = 'after') then
      insert into ritual_systems (ritual_id, system_category_id, part, position, delay_minutes)
      select rs.ritual_id, q, 'after', 0, 0 from ritual_systems rs join rituals x on x.id = rs.ritual_id
       where rs.system_category_id = q and rs.part = 'meeting' and x.filter = 'wrap_up' order by rs.position limit 1;
    end if;

    -- Mountain Vistage's two councils come back.
    if o.name = 'Mountain Vistage' then
      for s in select id from system_categories where org_id = o.id
                and (seeded_from in ('team_council', 'leadership_council') or lower(trim(name)) in ('team council', 'leadership council')) loop
        update system_categories set archived = false where id = s.id and archived;
        update rituals set archived = false where archived and id in (select ritual_id from ritual_systems where system_category_id = s.id);
      end loop;
    end if;
  end loop;

  insert into data_marks (mark) values ('r12.0');
  perform set_config('cp.via', '', true);
end $r12$;
