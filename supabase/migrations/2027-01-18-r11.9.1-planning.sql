-- R11.9.1: three-year context and finer planning. A ritual that looks three
-- years out, two rocks combined into one while planning, and a budget for each
-- initiative. Additive, and safe to run twice.

-- 1. Three-year context: notes ---------------------------------------------

-- The same shared notes the council pulse keeps. A note with a topic is one of
-- the four groups and answers one of its three questions; it has no theme.
alter table council_notes add column if not exists topic text;
alter table council_notes drop constraint if exists council_notes_question_check;
alter table council_notes add constraint council_notes_question_check
  check (question in ('progress', 'relevance', 'mood', 'matters', 'strength', 'gap'));
alter table council_notes drop constraint if exists council_notes_topic_check;
alter table council_notes add constraint council_notes_topic_check check (
  case when topic is null then question in ('progress', 'relevance', 'mood')
       else topic in ('employees', 'customers', 'suppliers', 'competitors') and question in ('matters', 'strength', 'gap') and theme_id is null
  end);
drop index if exists council_notes_one;
create unique index council_notes_one
  on council_notes (iteration_id, coalesce(theme_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(topic, ''), question);

-- p_topic comes last with a default, so callers that name their arguments and
-- leave it out keep working. The old signature goes: two would be ambiguous.
drop function if exists save_council_note(uuid, uuid, text, text, text);
create or replace function save_council_note(p_iteration uuid, p_theme uuid, p_question text, p_body text, p_was text default '', p_topic text default null)
returns jsonb language plpgsql set search_path = public as $$
declare s record; n council_notes; txt text := coalesce(p_body, '');
begin
  select id, org_id into s from iterations where id = p_iteration;
  if not found then raise exception 'That session isn''t one you can open.'; end if;
  if not can_note_session(p_iteration) then
    raise exception 'Notes are written by the people in the session while it runs, and by whoever leads it afterwards.';
  end if;
  if p_topic is null then
    if p_question is null or p_question not in ('progress', 'relevance', 'mood') then raise exception 'No such question.'; end if;
  else
    if p_topic not in ('employees', 'customers', 'suppliers', 'competitors') then raise exception 'No such group.'; end if;
    if p_question is null or p_question not in ('matters', 'strength', 'gap') then raise exception 'No such question.'; end if;
    if p_theme is not null then raise exception 'A group''s note has no theme.'; end if;
  end if;
  if length(txt) > 4000 then raise exception 'That note is too long: 4,000 characters at most.'; end if;

  select * into n from council_notes where iteration_id = p_iteration and theme_id is not distinct from p_theme and topic is not distinct from p_topic and question = p_question for update;
  if not found then
    if btrim(txt) = '' then return jsonb_build_object('conflict', false, 'note', null); end if;
    if p_theme is not null and not exists (select 1 from themes t where t.id = p_theme and t.org_id = s.org_id) then
      raise exception 'That theme isn''t there any more.';
    end if;
    insert into council_notes (org_id, iteration_id, theme_id, topic, question, body, updated_by, updated_at)
    values (s.org_id, p_iteration, p_theme, p_topic, p_question, txt, auth.uid(), clock_timestamp())
    on conflict do nothing returning * into n;
    if found then return jsonb_build_object('conflict', false, 'note', to_jsonb(n)); end if;
    -- Someone else wrote the first word in the same moment.
    select * into n from council_notes where iteration_id = p_iteration and theme_id is not distinct from p_theme and topic is not distinct from p_topic and question = p_question for update;
  end if;
  if n.body = txt then return jsonb_build_object('conflict', false, 'note', to_jsonb(n)); end if;
  if n.body is distinct from coalesce(p_was, '') then return jsonb_build_object('conflict', true, 'note', to_jsonb(n)); end if;
  update council_notes set body = txt, updated_by = auth.uid(), updated_at = clock_timestamp() where id = n.id returning * into n;
  return jsonb_build_object('conflict', false, 'note', to_jsonb(n));
end $$;
revoke execute on function save_council_note(uuid, uuid, text, text, text, text) from public, anon;
grant execute on function save_council_note(uuid, uuid, text, text, text, text) to authenticated;

-- 2. Three-year context: the ritual -----------------------------------------

insert into ritual_library (key, name, filter, minutes, settings, practice, practice_shows)
values ('three_year_context', 'Three-year context', 'context_review', 40, '{}'::jsonb,
  'Look three years out, one group at a time: employees, customers and prospects, suppliers and partners, then competitors and substitutes. Keep only what would guide or change your positioning and themes, and raise it as an idea, issue or insight.',
  'collapsed')
on conflict (key) do update
  set name = excluded.name, filter = excluded.filter, minutes = excluded.minutes,
      settings = excluded.settings, practice = excluded.practice, practice_shows = excluded.practice_shows
  where (ritual_library.name, ritual_library.filter, ritual_library.minutes, ritual_library.settings, ritual_library.practice)
        is distinct from (excluded.name, excluded.filter, excluded.minutes, excluded.settings, excluded.practice);

-- seed_system as R12.0 left it, with one change: the annual refresh looks three
-- years out right after Recognize.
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
revoke execute on function seed_system(uuid, text) from public, anon;
grant execute on function seed_system(uuid, text) to authenticated, service_role;

-- Organizations already here (once). The ritual goes on the annual refresh right
-- after Recognize, or first; an agenda that already looks three years out is
-- left alone. An org without that system gets the ritual to add where it likes.
-- The history shows it as a portal update.
do $r1191$
declare o record; s record; rid uuid; at_pos int;
begin
  if exists (select 1 from data_marks where mark = 'r11.9.1') then return; end if;
  perform set_config('cp.via', 'migration', true);
  for o in select id from organizations order by created_at loop
    if not exists (select 1 from system_categories where org_id = o.id and seeded_from = 'strategy_annual') then
      perform seed_ritual(o.id, 'strategy_annual', 'three_year_context');
      continue;
    end if;
    for s in select id from system_categories where org_id = o.id and seeded_from = 'strategy_annual' loop
      continue when exists (select 1 from ritual_systems rs join rituals x on x.id = rs.ritual_id
                             where rs.system_category_id = s.id and x.filter = 'context_review');
      rid := seed_ritual(o.id, 'strategy_annual', 'three_year_context');
      select min(rs.position) + 1 into at_pos from ritual_systems rs join rituals x on x.id = rs.ritual_id
       where rs.system_category_id = s.id and rs.part = 'meeting' and x.filter = 'awards';
      if at_pos is null then
        select coalesce(min(position), 0) into at_pos from ritual_systems where system_category_id = s.id and part = 'meeting';
      end if;
      update ritual_systems set position = position + 1 where system_category_id = s.id and part = 'meeting' and position >= at_pos;
      insert into ritual_systems (ritual_id, system_category_id, part, position)
      values (rid, s.id, 'meeting', at_pos)
      on conflict (ritual_id, system_category_id, part) do nothing;
    end loop;
  end loop;
  insert into data_marks (mark) values ('r11.9.1');
  perform set_config('cp.via', '', true);
end $r1191$;

-- 3. Two rocks combined while planning --------------------------------------

-- Where a combined rock went. No foreign key: items already point at items, and
-- another link would break the portal's embedded reads.
alter table items add column if not exists combined_into uuid;

-- Keep one rock, put the other into it: both say what done means, the other's
-- work moves across, and the other is archived with its state as it was. Its
-- comments stay on it.
create or replace function combine_rocks(p_keep uuid, p_other uuid, p_title text, p_owner uuid, p_done_means text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  k items; o items; ver period_versions;
  named text := btrim(coalesce(p_title, ''));
  ini uuid; thm uuid; under uuid;
begin
  if p_keep is null or p_other is null or p_keep = p_other then raise exception 'Choose two different rocks.'; end if;
  select * into k from items where id = p_keep;
  if k.id is null or not can_lead(k.org_id) then raise exception 'Only leaders, champions and admins can combine rocks.'; end if;
  -- The period first, as a close takes it, then both rocks in id order.
  select * into ver from period_versions where id = k.version_id for share;
  perform 1 from items where id in (p_keep, p_other) order by id for update;
  select * into k from items where id = p_keep;
  select * into o from items where id = p_other;
  if o.id is null or o.org_id <> k.org_id or not can_see_item(k) or not can_see_item(o) then
    raise exception 'Those are not two rocks you can combine.';
  end if;
  if k.kind <> 'rock' or o.kind <> 'rock' then raise exception 'Only rocks are combined.'; end if;
  if ver.id is null or k.version_id is distinct from ver.id or o.version_id is distinct from ver.id then
    raise exception 'Both have to be in the same period.';
  end if;
  if ver.status = 'closed' then raise exception 'That period is closed.'; end if;
  if k.state in ('done', 'cancelled', 'dropped', 'solved', 'carried') or o.state in ('done', 'cancelled', 'dropped', 'solved', 'carried') then
    raise exception 'Both have to be open.';
  end if;
  if k.archived or o.archived then raise exception 'One of them is archived.'; end if;
  if k.level = 'private' or o.level = 'private' then raise exception 'A private one stays on its own.'; end if;
  if k.is_draft or o.is_draft then raise exception 'Publish the draft first.'; end if;
  if named = '' then raise exception 'Give it a title.'; end if;
  if not exists (select 1 from memberships m where m.org_id = k.org_id and m.user_id = p_owner and not m.inactive) then
    raise exception 'Choose an owner who is in the organization.';
  end if;

  -- The kept rock's theme and initiative stay; the other's fill what is empty.
  -- A theme's stand-in initiative counts as empty beside a real one under it.
  thm := k.theme_id;
  ini := k.initiative_id;
  select theme_id into under from initiatives where id = o.initiative_id and not is_default;
  if under is not null and under = thm and exists (select 1 from initiatives where id = ini and is_default) then ini := o.initiative_id; end if;
  if ini is null and o.initiative_id is not null
     and (thm is null or thm = (select theme_id from initiatives where id = o.initiative_id)) then
    ini := o.initiative_id;
  end if;
  thm := coalesce(thm, o.theme_id);

  update items set
      title = named,
      owner_id = p_owner,
      done_means = nullif(btrim(coalesce(p_done_means, '')), ''),
      body = case when btrim(coalesce(o.body, '')) = '' then k.body
                  when btrim(coalesce(k.body, '')) = '' then o.body
                  else k.body || E'\n\n' || o.body end,
      behavior_ids = k.behavior_ids || array(select x from unnest(o.behavior_ids) x where x <> all (k.behavior_ids)),
      value_ids = k.value_ids || array(select x from unnest(o.value_ids) x where x <> all (k.value_ids)),
      theme_id = thm,
      initiative_id = ini,
      parent_id = case when k.parent_id = o.id then nullif(o.parent_id, k.id) else k.parent_id end
    where id = k.id;

  update items set parent_id = k.id where parent_id = o.id and id <> k.id;
  update item_attachments set item_id = k.id where item_id = o.id;
  insert into record_follows (org_id, kind, record_id, user_id)
  select f.org_id, f.kind, k.id, f.user_id from record_follows f where f.kind = 'item' and f.record_id = o.id
  on conflict do nothing;
  -- Whatever was combined into the other now leads here.
  update items set combined_into = k.id where combined_into = o.id;
  update items set archived = true, combined_into = k.id where id = o.id;

  insert into item_events (item_id, org_id, kind, from_val, to_val, note, via, by)
  values (k.id, k.org_id, 'combined', 'with', o.id::text, o.title, 'portal', auth.uid()),
         (o.id, k.org_id, 'combined', 'into', k.id::text, named, 'portal', auth.uid());
  return k.id;
end $$;
revoke execute on function combine_rocks(uuid, uuid, text, uuid, text) from public, anon;
grant execute on function combine_rocks(uuid, uuid, text, uuid, text) to authenticated;

-- close_version as R8.4 left it, with one change: a rock that was combined into
-- another is not carried forward again.
create or replace function close_version(p_version uuid, p_close date, p_fiscal date, p_name text,
                                         p_final jsonb, p_decisions jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v period_versions; nxt uuid; n_fiscal date; r record; d text; new_ini uuid;
  carried int := 0; closed int := 0;
begin
  select * into v from period_versions where id = p_version for update;
  if v.id is null then raise exception 'No such version.'; end if;
  if not can_lead(v.org_id) then raise exception 'Only leaders, champions and admins can close.'; end if;
  if v.status <> 'current' then raise exception 'Only the current version can be closed.'; end if;
  if p_close is null or p_close < v.starts_on then raise exception 'The close date can''t be before the version started.'; end if;
  p_fiscal := coalesce(p_fiscal, v.fiscal_start);
  n_fiscal := period_end(v.kind, p_fiscal) + 1;

  update period_versions set status = 'closed', ends_on = p_close, fiscal_start = p_fiscal,
         name = nullif(trim(coalesce(p_name, '')), ''), final = coalesce(p_final, '{}'::jsonb),
         closed_at = now(), closed_by = auth.uid()
   where id = v.id;

  select id into nxt from period_versions where org_id = v.org_id and scope = v.scope and kind = v.kind and status = 'ahead';
  if nxt is not null then
    update period_versions set status = 'current', starts_on = p_close + 1, fiscal_start = n_fiscal where id = nxt;
  else
    insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on)
    values (v.org_id, v.scope, v.kind, 'current', n_fiscal, p_close + 1) returning id into nxt;
  end if;

  if v.scope = 'rocks' and v.kind = 'year' then
    update initiatives set year = extract(year from p_fiscal)::int where version_id = v.id;
    for r in select * from initiatives where version_id = v.id and state = 'open' loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        insert into initiatives (org_id, theme_id, year, version_id, title, description, owner_id, done_means, carried_from, is_example)
        values (r.org_id, r.theme_id, extract(year from n_fiscal)::int, nxt, r.title, r.description, r.owner_id, r.done_means, r.id, r.is_example);
        update initiatives set state = 'carried' where id = r.id;
        carried := carried + 1;
      else
        update initiatives set state = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  if v.scope = 'rocks' and v.kind = 'quarter' then
    update items set quarter_start = p_fiscal where version_id = v.id;
    for r in select * from items where version_id = v.id and kind = 'rock'
               and state not in ('done','cancelled','dropped','solved','carried')
               and not (archived and combined_into is not null) loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        select id into new_ini from initiatives where carried_from = r.initiative_id order by year desc limit 1;
        insert into items (org_id, kind, level, team_id, title, body, owner_id, created_by, requested_by,
                           theme_id, initiative_id, parent_id, version_id, quarter_start, due_on, done_means, behavior_ids,
                           source, carried_from, series_id, is_example)
        values (r.org_id, 'rock', r.level, r.team_id, r.title, r.body, r.owner_id, auth.uid(), r.requested_by,
                r.theme_id, coalesce(new_ini, r.initiative_id), r.parent_id, nxt, n_fiscal, period_end('quarter', n_fiscal),
                r.done_means, r.behavior_ids, r.source, r.id, coalesce(r.series_id, r.id), r.is_example);
        update items set state = 'carried', outcome = 'carried' where id = r.id;
        carried := carried + 1;
      else
        update items set state = case d when 'done' then 'done' else 'dropped' end,
                         outcome = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  if v.scope = 'measures' then
    insert into measure_goals (org_id, measure_id, kind, starts_on, version_id, threshold, target, stretch)
    select g.org_id, g.measure_id, v.kind, n_fiscal, nxt, g.threshold, g.target, g.stretch
      from measure_goals g join measures m on m.id = g.measure_id and m.active
     where g.version_id = v.id
    on conflict (measure_id, version_id) do nothing;
  end if;

  return json_build_object('carried', carried, 'closed', closed, 'next', nxt);
end $$;
revoke execute on function close_version(uuid, date, date, text, jsonb, jsonb) from public, anon;
grant execute on function close_version(uuid, date, date, text, jsonb, jsonb) to authenticated;

-- 4. A budget for each initiative --------------------------------------------

-- For its year, in US dollars. Whoever reads the initiative reads it. A close
-- leaves it behind: next year's copy starts with none.
alter table initiatives add column if not exists budget numeric(14,2);
alter table initiatives drop constraint if exists initiatives_budget_check;
alter table initiatives add constraint initiatives_budget_check check (budget is null or budget >= 0);

notify pgrst, 'reload schema';
