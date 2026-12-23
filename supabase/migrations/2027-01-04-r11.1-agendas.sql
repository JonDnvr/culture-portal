-- R11.1: agendas that match the meeting sheets. The saved settings do what they
-- say, any row can be picked for today, issues are worked one at a time through
-- five steps, Highlights is a ritual of its own, one-to-ones carry prompts, and
-- the Same Page Meeting joins the ready-made systems. Existing agendas change in
-- place. Additive: nothing is dropped, and no written practice is replaced
-- except Issue resolution's, whose old steps these take the place of.

-- 0. Yes or no ------------------------------------------------------------------

-- These answered "unknown" for someone outside the organization, or for an item
-- nobody asked for, and "if not unknown" lets a person through. Now they always
-- answer yes or no, which closes that in every function that asks them.
create or replace function can_edit(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(org_role(p_org) in ('admin','champion','owner'), false);
$$;
create or replace function can_lead(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(org_role(p_org) in ('leader','admin','champion','owner'), false);
$$;
create or replace function can_see_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(is_member(i.org_id) and case
    when i.level = 'private' then i.owner_id = auth.uid() or i.created_by = auth.uid()
    else (
      can_edit(i.org_id)
      or i.owner_id = auth.uid() or i.created_by = auth.uid() or i.requested_by = auth.uid()
      or (i.level = 'org' and not i.is_draft)
      or (i.level = 'team' and not i.is_draft and i.team_id is not null and on_team(i.team_id))
      -- Earlier owners keep read access to what they held.
      or exists (select 1 from item_events e where e.item_id = i.id and e.kind = 'owner' and e.from_val = auth.uid()::text)
    ) end, false);
$$;
create or replace function can_change_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(is_member(i.org_id)
    and not (i.kind = 'rock' and version_closed(i.version_id))
    and (can_edit(i.org_id)
         or i.owner_id = auth.uid() or i.created_by = auth.uid()
         or (i.kind = 'goal' and can_lead(i.org_id))), false);
$$;

-- 1. What a session keeps while it runs --------------------------------------

-- picks: the issues picked for today, in order. focus: the one being worked and
-- its step, the same on every screen. tell: who hears about it when it ends.
alter table iterations add column if not exists picks uuid[] not null default '{}';
alter table iterations add column if not exists focus jsonb;
alter table iterations add column if not exists tell jsonb;
-- What an issue's five steps hold beyond its title and description:
-- { step, skipped: [], questions: [{ id, q, by, at, a, a_by, a_at }], root_cause }.
alter table items add column if not exists work jsonb not null default '{}'::jsonb;
-- Rules a system keeps in view while it runs, one a line.
alter table system_categories add column if not exists rules text;

-- In the session: whoever leads it, was invited to it or came in.
create or replace function in_session(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from iterations i where i.id = p_iteration and i.status in ('live', 'open') and is_member(i.org_id) and (
    can_lead_session(i.id) or auth.uid() = any (coalesce(i.live_invites, '{}'))
    or exists (select 1 from session_people p where p.iteration_id = i.id and p.user_id = auth.uid())
    or (i.rhythm_id is not null and can_see_rhythm(i.rhythm_id))
    or (i.team_id is not null and on_team(i.team_id))));
$$;

-- Pick it: anyone in the session puts an issue on today's list, or takes it off.
create or replace function session_pick(p_iteration uuid, p_item uuid, p_on boolean default true)
returns uuid[] language plpgsql security definer set search_path = public as $$
declare i iterations; x items; r uuid[];
begin
  if not in_session(p_iteration) then raise exception 'That session isn''t running, or you''re not in it.'; end if;
  select * into i from iterations where id = p_iteration for update;
  if p_on then
    select * into x from items where id = p_item;
    if not found or x.org_id <> i.org_id or x.kind <> 'issue' or not can_see_item(x) then raise exception 'That issue isn''t one you can see.'; end if;
    if cardinality(i.picks) >= 50 then raise exception 'That''s enough for one session.'; end if;
  end if;
  update iterations set
    picks = case when not p_on then array_remove(picks, p_item) when p_item = any (picks) then picks else picks || p_item end,
    focus = case when not p_on and focus->>'item' = p_item::text then null else focus end
   where id = p_iteration returning picks into r;
  return r;
end $$;

-- The facilitator puts one issue, at one step, on every screen; null puts it away.
create or replace function session_focus(p_iteration uuid, p_item uuid, p_step text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i iterations; f jsonb;
begin
  select * into i from iterations where id = p_iteration;
  if not found or i.status is distinct from 'live' then raise exception 'This session is not live.'; end if;
  if not can_lead_session(p_iteration) then raise exception 'Only the facilitator moves the session.'; end if;
  if p_item is not null then
    if not (p_item = any (i.picks)) then raise exception 'Pick it first.'; end if;
    if p_step is not null and p_step not in ('how_to', 'clarify', 'root', 'propose', 'solve') then raise exception 'No such step.'; end if;
    f := jsonb_build_object('item', p_item, 'step', coalesce(p_step, 'how_to'));
    -- The issue reopens where it was left, in this session or on its own page.
    update items set work = work || jsonb_build_object('step', coalesce(p_step, 'how_to'))
     where id = p_item and org_id = i.org_id and work->>'step' is distinct from coalesce(p_step, 'how_to');
  end if;
  update iterations set focus = f where id = p_iteration;
  return f;
end $$;

-- Who else needs to hear, kept until the session ends.
create or replace function session_tell(p_iteration uuid, p_tell jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_lead_session(p_iteration) then raise exception 'Only the facilitator says who hears.'; end if;
  update iterations set tell = p_tell where id = p_iteration and status = 'live';
end $$;

-- 2. An issue's five steps ----------------------------------------------------

-- Its owner, whoever raised it, an admin or champion; and a leader while it is
-- on the list of a session they lead.
create or replace function can_work_issue(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select can_change_item(i) or (can_lead(i.org_id) and exists (
    select 1 from iterations s where s.org_id = i.org_id and s.status in ('live', 'open') and i.id = any (s.picks) and can_lead_session(s.id)));
$$;

-- One change to an issue's steps at a time, so two people writing at once keep
-- both. Anyone who can see the issue asks and answers; the rest is for whoever
-- can work it. Returns the issue as it now is.
create or replace function issue_work(p_item uuid, p_do text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i items; w jsonb; qs jsonb; q jsonb; may boolean; me uuid := auth.uid(); txt text; k text;
begin
  select * into i from items where id = p_item for update;
  if not found or i.kind <> 'issue' or not can_see_item(i) then raise exception 'That issue isn''t one you can see.'; end if;
  if i.state in ('solved', 'dropped') or i.archived then raise exception 'That issue is closed. Reopen it first.'; end if;
  may := can_work_issue(i);
  w := coalesce(i.work, '{}'::jsonb);
  qs := coalesce(w->'questions', '[]'::jsonb);

  if p_do = 'ask' then
    txt := left(btrim(coalesce(p_data->>'q', '')), 500);
    if txt = '' then raise exception 'Write the question.'; end if;
    if jsonb_array_length(qs) >= 60 then raise exception 'That''s enough questions for one issue.'; end if;
    w := w || jsonb_build_object('questions', qs || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'q', txt, 'by', me, 'at', now())));
  elsif p_do in ('answer', 'unask') then
    select x into q from jsonb_array_elements(qs) x where x->>'id' = p_data->>'id';
    if q is null then raise exception 'That question is gone.'; end if;
    if p_do = 'answer' then
      if q ? 'a_by' and not may and me::text not in (q->>'a_by', coalesce(q->>'by', '')) then raise exception 'Someone has answered that. Ask another question instead.'; end if;
      txt := left(btrim(coalesce(p_data->>'a', '')), 2000);
      q := case when txt = '' then q - 'a' - 'a_by' - 'a_at' else q || jsonb_build_object('a', txt, 'a_by', me, 'a_at', now()) end;
      w := w || jsonb_build_object('questions', (select jsonb_agg(case when x->>'id' = q->>'id' then q else x end order by n) from jsonb_array_elements(qs) with ordinality t(x, n)));
    else
      if not may and q->>'by' is distinct from me::text then raise exception 'Only whoever asked it, or whoever owns the issue, takes it off.'; end if;
      w := w || jsonb_build_object('questions', coalesce((select jsonb_agg(x order by n) from jsonb_array_elements(qs) with ordinality t(x, n) where x->>'id' <> q->>'id'), '[]'::jsonb));
    end if;
  else
    if not may then raise exception 'Only its owner, whoever raised it, or whoever leads the session can change that.'; end if;
    if p_do = 'root' then
      w := w || jsonb_build_object('root_cause', nullif(left(btrim(coalesce(p_data->>'text', '')), 2000), ''));
    elsif p_do in ('skip', 'step') then
      k := p_data->>'step';
      if k is null or k not in ('how_to', 'clarify', 'root', 'propose', 'solve') then raise exception 'No such step.'; end if;
      if p_do = 'step' then w := w || jsonb_build_object('step', k);
      elsif k = 'solve' then raise exception 'Every issue ends with Solve.';
      elsif coalesce((p_data->>'on')::boolean, true) then
        w := w || jsonb_build_object('skipped', (coalesce(w->'skipped', '[]'::jsonb) - k) || to_jsonb(k));
      else w := w || jsonb_build_object('skipped', coalesce(w->'skipped', '[]'::jsonb) - k); end if;
    elsif p_do = 'howto' then
      txt := left(btrim(coalesce(p_data->>'title', i.title)), 300);
      if txt = '' then raise exception 'Give it a title.'; end if;
      update items set title = txt, body = case when p_data ? 'body' then nullif(btrim(coalesce(p_data->>'body', '')), '') else body end where id = p_item;
    elsif p_do = 'close' then
      k := p_data->>'state';
      if k is null or k not in ('solved', 'dropped') then raise exception 'Solve it or drop it.'; end if;
      update items set state = k where id = p_item;
    else raise exception 'Nothing to do.';
    end if;
  end if;

  if w is distinct from i.work then update items set work = w where id = p_item; end if;
  select * into i from items where id = p_item;
  return to_jsonb(i);
end $$;

-- 3. Highlights ----------------------------------------------------------------

create table if not exists session_highlights (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  iteration_id uuid not null references iterations(id) on delete cascade,
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tone         text not null check (tone in ('good', 'bad')),
  body         text not null check (length(btrim(body)) between 1 and 1000),
  became_kind  text check (became_kind in ('recognition', 'story', 'issue', 'idea')),
  became_id    uuid,
  created_at   timestamptz not null default now()
);
create index if not exists session_highlights_run on session_highlights (iteration_id, created_at);
alter table session_highlights enable row level security;
-- Seen with the session: the subquery is under the session's own rules.
drop policy if exists "see highlights" on session_highlights;
create policy "see highlights" on session_highlights for select using (exists (select 1 from iterations i where i.id = iteration_id));
drop policy if exists "add a highlight" on session_highlights;
create policy "add a highlight" on session_highlights for insert
  with check (user_id = auth.uid() and in_session(iteration_id) and exists (select 1 from iterations i where i.id = iteration_id and i.org_id = session_highlights.org_id));
drop policy if exists "take a highlight off" on session_highlights;
create policy "take a highlight off" on session_highlights for delete using (user_id = auth.uid() or can_lead_session(iteration_id));
revoke all on session_highlights from anon, authenticated;
grant select, insert, delete on session_highlights to authenticated;

-- What a highlight became, when someone chose to add more.
create or replace function highlight_became(p_id uuid, p_kind text, p_ref uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare h session_highlights;
begin
  select * into h from session_highlights where id = p_id;
  if not found or not in_session(h.iteration_id) then raise exception 'That highlight isn''t in a session you''re in.'; end if;
  update session_highlights set became_kind = p_kind, became_id = p_ref where id = p_id;
end $$;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'session_highlights') then
    alter publication supabase_realtime add table session_highlights; end if;
end $$;

revoke execute on function in_session(uuid), session_pick(uuid, uuid, boolean), session_focus(uuid, uuid, text), session_tell(uuid, jsonb),
  can_work_issue(items), issue_work(uuid, text, jsonb), highlight_became(uuid, text, uuid) from public, anon;
grant execute on function in_session(uuid), session_pick(uuid, uuid, boolean), session_focus(uuid, uuid, text), session_tell(uuid, jsonb),
  can_work_issue(items), issue_work(uuid, text, jsonb), highlight_became(uuid, text, uuid) to authenticated;

-- 4. The ready-made systems ----------------------------------------------------

create or replace function seed_rules(k text) returns text language sql immutable set search_path = public as $$
  select case when k = 'same_page' then 'Stay on the Same Page.
No End Runs.
The Integrator Is the Tie Breaker.
You Are an Employee When Working "in" the Business.
Maintain Mutual Respect.' end;
$$;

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
    ('leadership_team',    'Leadership Team Meeting', 'Weekly, 90 minutes: the scorecard, rocks, to-dos and issues.'),
    ('standup',            'Standup',                 'Weekdays, 15 minutes. Meets, or only checks in.'),
    ('pact',               'PACT one-to-one',         'Weekly, about 50 minutes. The direct report leads.'),
    ('leadership_council', 'Leadership Council',      'Monthly, 60 minutes: headlines, insights and one or two topics.'),
    ('team_council',       'Team Council',            'Monthly, 60 minutes: context, progress and relevance.'),
    ('strategy_refresh',   'Strategy Refresh',        'Quarterly half or full day; yearly one or two day offsite.'),
    ('same_page',          'Same Page Meeting',       'Monthly, 2 to 4 hours, for the visionary and the integrator.')
  ) as x(k, nm, d) where x.k = seed_system.k;
  if nm is null then raise exception 'No seeded system called %', k; end if;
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
      -- Leadership Team Meeting
      ('leadership_team', 'before', 0, null::int, 'Session invite', 'invite', null::int, '{}'::jsonb, 'A calendar invite with the link and the agenda. It goes out when the rhythm is saved or changed.'),
      ('leadership_team', 'before', 1, -1440, 'Status request', 'status_request', null, '{"rocks":true,"measures":true,"commitments":true}', 'Each owner updates their rocks, measures and commitments before the session, so the room spends its time on what is off track.'),
      ('leadership_team', 'meeting', 0, null, 'Behavior of the Week', 'behavior_week', 5, '{}', null),
      ('leadership_team', 'meeting', 1, null, 'Rewards', 'awards', 5, '{}', 'Name one person and the behavior you saw. Each award posts as soon as it is added.'),
      ('leadership_team', 'meeting', 2, null, 'Scorecard review', 'measures', 5, '{"all_themes":true}', 'Each owner says the number and the zone. Anything Unacceptable becomes an issue; don''t solve it here.'),
      ('leadership_team', 'meeting', 3, null, 'Rock stand-up', 'rocks', 10, '{"owners_in_room":true,"open_only":true}', 'One owner at a time, in the order on screen. Say the code, and one sentence if it changed. Y or R: raise the issue, don''t solve it here. C only when "done means" is met.'),
      ('leadership_team', 'meeting', 4, null, 'To-dos', 'commitments', 5, '{"due":"since_last","owners_in_room":true}', 'Each commitment due since the last session: done or not done. Not done is moved once, or becomes an issue.'),
      ('leadership_team', 'meeting', 5, null, 'Issue resolution', 'issues', 50, '{"type":["blocker","idea","insight"],"high_first":true,"pick":"today","limit":3}', 'Pick the top three. Take one at a time through the five steps: How to, Clarify, Root cause, Propose, Solve. Skip any step but the last.'),
      ('leadership_team', 'meeting', 6, null, 'Wrap-up', 'wrap_up', 10, '{}', 'Read back what was decided and who owns what. Who else needs to hear it? Rate the session.'),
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
      ('pact', 'meeting', 1, null, 'People first', 'discussion', 10, '{"prompts":["How are you doing, really?","What’s one highlight since we last talked, at work or outside it?","What do you want to learn or grow into next?"]}', 'Start with the person, not the work. How are you doing, really?'),
      ('pact', 'meeting', 2, null, 'Accountability', 'commitments', 15, '{"due":"open","from":"sessions","prompts":["What did we each say we’d do, and did we?","If not: is it still important? What’s in the way? What might help?","What are we each promising before next time?"]}', 'What you each promised in these one-to-ones: kept? Still important? What''s in the way?'),
      ('pact', 'meeting', 3, null, 'Coaching', 'discussion', 10, '{"prompts":["What’s working, and what isn’t?","Where do you want help? What have you already tried?","What will you do next, and what do you need for it?"]}', 'Ask before telling. Capture any commitment that comes out of it.'),
      ('pact', 'meeting', 4, null, 'Transparent feedback', 'discussion', 10, '{"prompts":["One thing I’d like more of from you…","One thing that would make my work easier…","The direct report goes first. Then the lead answers the same two."]}', 'Feedback both ways: one thing to keep doing and one thing to change.'),
      ('pact', 'after', 0, 0, 'New items owned', 'items_owned', null, '{}', null),
      -- Leadership Council
      ('leadership_council', 'before', 0, -10080, 'RSVP', 'rsvp', null, '{}', 'Are you coming? The agenda goes with it.'),
      ('leadership_council', 'before', 1, -4320, 'Headlines', 'headlines', 5, '{}', 'Decisions told to this group, and short headlines from each member.'),
      ('leadership_council', 'before', 2, -2880, 'Insights', 'check_in', 10, '{"prompts":["What I''m seeing","What it might mean"]}', 'One insight each, written ahead. Each can become an Insight issue.'),
      ('leadership_council', 'meeting', 0, null, 'Headlines', 'headlines', 5, '{}', null),
      ('leadership_council', 'meeting', 1, null, 'Insights', 'check_in', 10, '{"prompts":["What I''m seeing","What it might mean"]}', null),
      ('leadership_council', 'meeting', 2, null, '1–2 topics', 'issues', 40, '{"pick":"today","limit":2}', 'One or two issues picked for today, worked to a decision.'),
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
      ('strategy_refresh', 'meeting', 2, null, 'Quarterly review', 'quarter_review', 60, '{}', 'The quarter against its bands, the rocks delivered and follow-through. Then Miles drafts next quarter''s rocks and bands for the New goals and rocks block.'),
      ('strategy_refresh', 'meeting', 3, null, 'Vision and scorecard', 'strategy', 60, '{}', 'Themes, initiatives and the measures that say whether it''s working.'),
      ('strategy_refresh', 'meeting', 4, null, 'New goals and rocks', 'strategy', 90, '{"plan_ahead":true}', 'Set next quarter''s rocks and measure goals. Opens Plan ahead.'),
      ('strategy_refresh', 'meeting', 5, null, 'Quarter''s focus', 'discussion', 30, '{}', 'If we only get one thing right next quarter, what is it?'),
      ('strategy_refresh', 'meeting', 6, null, 'Solve the top issues', 'issues', 90, '{"high_first":true,"pick":"today","limit":3}', 'The top issues, highest first, worked to decisions and commitments.'),
      ('strategy_refresh', 'meeting', 7, null, 'Offsite close', 'wrap_up', 15, '{}', null),
      ('strategy_refresh', 'after', 0, 0, 'New items owned', 'items_owned', null, '{}', null),
      -- Same Page Meeting: reuses Accountability and Issue resolution, which work from whichever sessions they run in.
      ('same_page', 'before', 0, null, 'Session invite', 'invite', null, '{}', null),
      ('same_page', 'meeting', 0, null, 'Same page check-in', 'discussion', 20, '{"prompts":["Personal: how are you, outside work?","Business: how does it feel right now?","Role: how effective are you in yours, and what gets in the way?","What’s a highlight since last month?"]}', 'Start with each other, before the business.'),
      ('same_page', 'meeting', 1, null, 'Accountability', 'commitments', 15, '{"due":"open","from":"sessions","prompts":["What did we each say we’d do, and did we?","If not: is it still important? What’s in the way? What might help?","What are we each promising before next time?"]}', 'What you each promised in these one-to-ones: kept? Still important? What’s in the way?'),
      ('same_page', 'meeting', 2, null, 'Key milestones', 'rocks', 15, '{"owners":"all","open_only":true,"by_theme":true,"prompts":["Which milestones and deliverables matter most to both of us?","Are they where we need them to be?"]}', 'The few that matter to both of you. Pick any that needs talking about; solve it later.'),
      ('same_page', 'meeting', 3, null, 'State of the business', 'discussion', 40, '{"prompts":["Relevance: do we still have the right business model?","Progress: are we making the right progress?","Mood: is everyone still on board?"]}', 'Coach each other on the business as a whole, not on this week’s work.'),
      ('same_page', 'meeting', 4, null, 'Same page feedback', 'discussion', 20, '{"prompts":["These are the specific actions that I like that you are doing.","These are the specific actions that I wish you would do differently."]}', 'Both ways, and specific. One of you goes first, then the other answers the same two.'),
      ('same_page', 'meeting', 5, null, 'Issue resolution', 'issues', 60, '{"type":["blocker","idea","insight"],"high_first":true,"pick":"today","limit":3}', 'Pick the top three. Take one at a time through the five steps: How to, Clarify, Root cause, Propose, Solve. Skip any step but the last.'),
      ('same_page', 'meeting', 6, null, 'Wrap-up', 'wrap_up', 10, '{}', 'Read back what was decided and who owns what. Who else needs to hear it? Rate the session.'),
      ('same_page', 'after', 0, 0, 'New items owned', 'items_owned', null, '{}', null)
    ) as t(sk, part, pos, delay, name, filter, mins, st, prac)
    where t.sk = seed_system.k
  loop
    rid := seed_ritual(o, k, r.name, r.filter, r.mins, r.st, r.prac);
    insert into ritual_systems (ritual_id, system_category_id, part, position, delay_minutes, minutes)
    values (rid, sys, r.part, r.pos, case when r.part = 'meeting' then null else r.delay end,
            (select r.mins from rituals x where x.id = rid and r.mins is not null and x.minutes is distinct from r.mins))
    on conflict (ritual_id, system_category_id, part) do nothing;
  end loop;
  return sys;
end $$;

-- Highlights: a ritual of its own, on no agenda until someone adds it to one.
create or replace function seed_highlights(o uuid) returns uuid language sql security definer set search_path = public as $$
  select seed_ritual(o, 'highlights', 'Highlights', 'highlights', 10, '{}'::jsonb, 'Go round the room: one highlight each, good news or bad. Name it, don''t solve it. Most just get noted. If one deserves more, recognize someone, tell the story, or add an issue or an idea.');
$$;

-- A new organization starts with all of them.
create or replace function seed_r9_systems(o uuid) returns void language plpgsql security definer set search_path = public as $$
declare k text;
begin
  foreach k in array array['leadership_team','standup','pact','leadership_council','team_council','strategy_refresh','same_page'] loop
    perform seed_system(o, k);
  end loop;
  perform seed_highlights(o);
end $$;
revoke execute on function seed_rules(text), seed_highlights(uuid), seed_r9_systems(uuid) from public, anon, authenticated;

-- 5. Agendas already in use ------------------------------------------------------

-- Leadership Team Meeting: every type of issue, the top three, 10 minutes to wrap up.
update rituals r set settings = r.settings || '{"type":["blocker","idea","insight"],"high_first":true,"pick":"today","limit":3}'::jsonb,
       practice = 'Pick the top three. Take one at a time through the five steps: How to, Clarify, Root cause, Propose, Solve. Skip any step but the last.'
 where r.filter = 'issues' and r.seeded_from = 'leadership_team';
update ritual_systems rs set minutes = 10
  from system_categories s, rituals r
 where s.id = rs.system_category_id and r.id = rs.ritual_id and s.seeded_from = 'leadership_team' and rs.part = 'meeting'
   and r.filter = 'wrap_up' and coalesce(rs.minutes, r.minutes, 0) < 10;
update system_categories set description = replace(description, '85 minutes', '90 minutes') where seeded_from = 'leadership_team';

-- Councils and Strategy Refresh: start from today's picks.
update rituals set settings = settings || '{"pick":"today","limit":2}'::jsonb where filter = 'issues' and seeded_from = 'leadership_council';
update rituals set settings = settings || '{"pick":"today","limit":3}'::jsonb where filter = 'issues' and seeded_from = 'strategy_refresh';

-- PACT: prompts for each part, and Accountability starts from what came out of these one-to-ones.
update rituals r set settings = (r.settings - 'who') || '{"prompts":["How are you doing, really?","What’s one highlight since we last talked, at work or outside it?","What do you want to learn or grow into next?"]}'::jsonb
 where exists (select 1 from ritual_systems rs join system_categories s on s.id = rs.system_category_id
                where rs.ritual_id = r.id and s.seeded_from = 'pact' and rs.part = 'meeting')
   and r.filter = 'discussion' and r.seeded_from = 'pact' and r.name = 'People first';
update rituals r set settings = (r.settings - 'who') || '{"prompts":["What’s working, and what isn’t?","Where do you want help? What have you already tried?","What will you do next, and what do you need for it?"]}'::jsonb
 where exists (select 1 from ritual_systems rs join system_categories s on s.id = rs.system_category_id
                where rs.ritual_id = r.id and s.seeded_from = 'pact' and rs.part = 'meeting')
   and r.filter = 'discussion' and r.seeded_from = 'pact' and r.name = 'Coaching';
update rituals r set settings = (r.settings - 'who') || '{"prompts":["One thing I’d like more of from you…","One thing that would make my work easier…","The direct report goes first. Then the lead answers the same two."]}'::jsonb
 where exists (select 1 from ritual_systems rs join system_categories s on s.id = rs.system_category_id
                where rs.ritual_id = r.id and s.seeded_from = 'pact' and rs.part = 'meeting')
   and r.filter = 'discussion' and r.seeded_from = 'pact' and r.name = 'Transparent feedback';
update rituals r set settings = (r.settings - 'who') || '{"due":"open","from":"sessions","prompts":["What did we each say we’d do, and did we?","If not: is it still important? What’s in the way? What might help?","What are we each promising before next time?"]}'::jsonb
 where exists (select 1 from ritual_systems rs join system_categories s on s.id = rs.system_category_id
                where rs.ritual_id = r.id and s.seeded_from = 'pact' and rs.part = 'meeting')
   and r.filter = 'commitments' and r.seeded_from = 'pact' and true;

-- Every organization gets the Same Page Meeting and Highlights.
do $$ declare o uuid; begin
  for o in select id from organizations loop perform seed_system(o, 'same_page'); perform seed_highlights(o); end loop;
end $$;
