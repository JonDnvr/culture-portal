-- R11.27: the Culture review (any time, on people's own time or live), one Build your culture list, and the yearly
-- notice. Runs after r11.26. Safe to run twice.

-- A function changed where it stands: `was` becomes `now_`. Skipped when already there; fails loudly when neither is.
create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if position(now_ in d) > 0 and now_ <> '' then return; end if;
  if position(was in d) = 0 then
    if now_ = '' then return; end if;
    raise exception 'Nothing to change in %: %', fn, was;
  end if;
  execute replace(d, was, now_);
end $$;

/* ------------------------------------------- the system is the Culture review */

do $$
declare was_seeding text := coalesce(current_setting('cp.seeding', true), ''); was_rollout text := coalesce(current_setting('cp.rollout', true), '');
begin
  perform set_config('cp.seeding', 'on', true);
  perform set_config('cp.rollout', 'on', true);
  update system_categories s set name = 'Culture review'
   where s.seeded_from = 'culture_refresh' and s.name = 'Culture refresh'
     and not exists (select 1 from system_categories o where o.org_id = s.org_id and o.id <> s.id and lower(trim(o.name)) = 'culture review');
  update system_categories set description = 'Any time, about 1 hour: look at each value, then keep, reword, or retire each behavior.'
   where seeded_from = 'culture_refresh' and description in ('Yearly, about 1 hour: keep, reword or retire each behavior.', 'Yearly, about 1 hour: keep, reword, or retire each behavior.');
  perform set_config('cp.seeding', was_seeding, true);
  perform set_config('cp.rollout', was_rollout, true);
end $$;

select pg_temp.patch('seed_system(uuid, text)', $a$'Culture refresh',$a$, $a$'Culture review',$a$);
select pg_temp.patch('seed_system(uuid, text)', 'Yearly, about 1 hour: keep, reword, or retire each behavior.', 'Any time, about 1 hour: look at each value, then keep, reword, or retire each behavior.');

/* ------------------------------------------------------------------- wording */

-- The review takes values too, and is not only yearly. Copies someone edited stay as they are.
do $$
declare was_seeding text := coalesce(current_setting('cp.seeding', true), ''); was_rollout text := coalesce(current_setting('cp.rollout', true), '');
  old_ text := 'Once a year, take each behavior in turn.'; new_ text := 'Take each value and behavior in turn.';
begin
  perform set_config('cp.seeding', 'on', true);
  perform set_config('cp.rollout', 'on', true);
  update rituals r set practice = replace(r.practice, old_, new_) from ritual_library l
   where l.key = 'dyc_still' and r.library_key = l.key and trim(replace(r.practice, E'\r', '')) = trim(replace(l.practice, E'\r', ''));
  update ritual_systems x set settings = jsonb_set(x.settings, '{practice}', to_jsonb(replace(x.settings ->> 'practice', old_, new_)))
    from rituals r, ritual_library l
   where r.id = x.ritual_id and l.key = 'dyc_still' and r.library_key = l.key and x.settings ->> 'practice' = l.practice;
  update ritual_library set practice = replace(practice, old_, new_) where key = 'dyc_still';
  update system_categories set description = 'Four weeks: gather what people see, write your values and behaviors, review them as a team, launch them, and start to practice.'
   where seeded_from = 'build_culture' and description = 'Four weeks: gather what people see, write your values and behaviors, launch them, and start to practice.';
  perform set_config('cp.seeding', was_seeding, true);
  perform set_config('cp.rollout', was_rollout, true);
end $$;
select pg_temp.patch('seed_build(uuid)', 'write your values and behaviors, launch them,', 'write your values and behaviors, review them as a team, launch them,');

/* ------------------------------------------------------------------- values */

-- A value the review archives stays, out of the lists.
alter table values_ add column if not exists archived boolean not null default false;

select pg_temp.patch('sg_items(uuid, jsonb)', 'and y.org_id = o', 'and y.org_id = o and not y.archived');
-- The boards pass over an archived value too; naming one on a values board brings it back.
select pg_temp.patch('board_values_start(uuid)', 'where v.org_id = x.org_id and not (', 'where v.org_id = x.org_id and not v.archived and not (');
select pg_temp.patch('board_send(uuid, uuid[], text, uuid, boolean)', 'from values_ where org_id = o order by', 'from values_ where org_id = o and not archived order by');
select pg_temp.patch('board_save_values(uuid)', 'lower(btrim(v.name)) limit 1;',
  'lower(btrim(v.name)) order by archived limit 1;
    update values_ set archived = false where id = vid and archived;');
-- Adopting a new value under an archived value's name brings that one back (a name is held once); renaming to it is still refused.
select pg_temp.patch('adopt_value_proposal(uuid, text, text, text)', '(p.type = ''new_value'' or x.id <> v.id)',
  '(p.type = ''new_value'' and not x.archived or p.type <> ''new_value'' and x.id <> v.id)');
select pg_temp.patch('adopt_value_proposal(uuid, text, text, text)', 'if p.type = ''new_value'' then',
  'if p.type = ''new_value'' and exists (select 1 from values_ x where x.org_id = v.org_id and x.archived and lower(btrim(x.name)) = lower(nm)) then
    update values_ set archived = false, name = nm, description = ds
     where id = (select x.id from values_ x where x.org_id = v.org_id and x.archived and lower(btrim(x.name)) = lower(nm) limit 1) returning id into nid;
    update proposals set result_kind = ''value'', result_id = nid where id = p.id;
    insert into record_follows (org_id, kind, record_id, user_id) values (v.org_id, ''value'', nid, p.user_id) on conflict do nothing;
  elsif p.type = ''new_value'' then');

/* ------------------------------------------------------------------- tables */

-- One review for one session. `content` is what was up for review, fixed when it opened. `audience` null is everyone.
create table if not exists culture_reviews (
  iteration_id uuid primary key references iterations(id) on delete cascade,
  org_id       uuid not null references organizations(id) on delete cascade,
  what         text not null default 'both' check (what in ('both', 'behaviors', 'values')),
  audience     uuid[],
  content      jsonb not null default '{}'::jsonb,
  choices      jsonb not null default '{}'::jsonb,   -- what has been settled, until Finish applies it
  finished_at  timestamptz,
  finished_by  uuid,
  recap        jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists culture_reviews_org on culture_reviews (org_id, created_at desc);
-- Nobody reads these but through the functions below, which never say who wrote what. No time or order is kept.
create table if not exists review_marks (
  iteration_id uuid not null references culture_reviews(iteration_id) on delete cascade,
  user_id      uuid not null,
  target       uuid not null,
  kind         text not null check (kind in ('value', 'behavior')),
  mark         text not null check (mark in ('keep', 'reword', 'retire')),
  words        text,
  comment      text,
  primary key (iteration_id, user_id, target)
);
create table if not exists review_ideas (
  id           uuid primary key default gen_random_uuid(),
  iteration_id uuid not null references culture_reviews(iteration_id) on delete cascade,
  user_id      uuid not null,
  kind         text not null check (kind in ('behavior', 'value')),
  value_id     uuid,
  name         text,
  body         text not null check (length(btrim(body)) between 1 and 2000)
);
-- A step checked off another way than by running it: imported, from a document, or with Miles.
create table if not exists culture_steps (
  org_id uuid not null references organizations(id) on delete cascade,
  round  int not null,
  step   text not null check (step in ('gather', 'refine', 'review', 'launch', 'practice')),
  how    text not null check (how in ('imported', 'document', 'miles')),
  note   text,
  at     timestamptz not null default now(),
  by     uuid,
  primary key (org_id, round, step)
);
do $$
declare t text;
begin
  foreach t in array array['culture_reviews', 'review_marks', 'review_ideas', 'culture_steps'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant all on %I to service_role', t);
  end loop;
end $$;

/* ------------------------------------------------- proposals from a review */

alter table proposals add column if not exists from_review boolean not null default false;
alter table proposals drop constraint if exists proposals_author_check;
alter table proposals add constraint proposals_author_check check (
  (from_miles and not from_review and user_id is null and kind in ('behavior', 'ritual', 'system'))
  or (from_review and not from_miles and user_id is null and kind = 'behavior')
  or (not from_miles and not from_review and user_id is not null));
drop policy if exists "propose" on proposals;
create policy "propose" on proposals for insert with check (
  user_id = auth.uid() and not from_miles and not from_review and declined_at is null and state = 'open'
  and is_member(org_id) and record_org(kind, record_id) = org_id);

select pg_temp.patch('get_record(text, uuid)', $a$'user_id', x.user_id,$a$, $a$'user_id', x.user_id, 'from_review', x.from_review,$a$);

/* ------------------------------------------------------------- the content */

-- What a review puts in front of people: every value and behavior not archived, drafts included.
create or replace function review_content(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare ex boolean;
begin
  ex := coalesce((select has_example_content from organizations where id = o), false)
    and exists (select 1 from behaviors where org_id = o and not coalesce(archived, false) and not coalesce(is_example, false));
  return jsonb_build_object(
    'values', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'text', v.description, 'draft', coalesce(v.is_example, false)) order by v.position, v.name), '[]')
                 from values_ v where v.org_id = o and not v.archived and not (ex and coalesce(v.is_example, false))),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'number', b.number, 'title', b.title, 'text', b.description,
                  'value_id', (select y.id from behavior_values bv join values_ y on y.id = bv.value_id and y.org_id = o and not y.archived
                                where bv.behavior_id = b.id order by y.position, y.name limit 1),
                  'draft', coalesce(b.is_draft, false) or coalesce(b.is_example, false)) order by b.number), '[]')
                from behaviors b where b.org_id = o and not coalesce(b.archived, false) and not (ex and coalesce(b.is_example, false))));
end $$;
revoke execute on function review_content(uuid) from public, anon, authenticated;

create or replace function review_system(i iterations)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from system_categories s where s.org_id = i.org_id and s.seeded_from = 'culture_refresh'
    and s.id = coalesce(i.system_category_id, nullif(i.live_blocks -> 0 ->> 'system_id', '')::uuid));
$$;
revoke execute on function review_system(iterations) from public, anon, authenticated;

-- One open review at a time. A live one forgotten for 12 hours is over, as the portal has it.
create or replace function review_one_open() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or new.status not in ('live', 'open') or coalesce(new.is_draft, false) or coalesce(new.live_here, false)
     or new.parent_id is not null or not review_system(new) then return new; end if;
  if exists (select 1 from iterations x where x.org_id = new.org_id and x.id <> new.id and x.parent_id is null
       and not coalesce(x.live_here, false) and review_system(x)
       and ((x.status = 'open' and x.async_until > now()) or (x.status = 'live' and x.started_at > now() - interval '12 hours'))) then
    raise exception 'A Culture review is already open. Finish that one first.';
  end if;
  return new;
end $$;
revoke execute on function review_one_open() from public, anon, authenticated;
drop trigger if exists review_one_open on iterations;
create trigger review_one_open before insert on iterations for each row execute function review_one_open();

-- Every way a review session starts gets its review, with what is there now.
create or replace function review_begins() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('live', 'open') and new.parent_id is null and review_system(new) then
    insert into culture_reviews (iteration_id, org_id, content) values (new.id, new.org_id, review_content(new.org_id))
      on conflict (iteration_id) do nothing;
  end if;
  return new;
end $$;
revoke execute on function review_begins() from public, anon, authenticated;
drop trigger if exists review_begins on iterations;
create trigger review_begins after insert on iterations for each row execute function review_begins();

/* ------------------------------------------------------------ rounds */

-- What shows each step was done, from `since` up to `upto`.
create or replace function culture_evidence(o uuid, p_step text, since timestamptz, upto timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('at', i.held_at, 'people', greatest(coalesce(cardinality(i.practiced_user_ids), 0),
           (select count(*) from session_people p where p.iteration_id = i.id and p.status in ('present', 'late', 'early'))))
    from iterations i left join system_categories s on s.id = i.system_category_id left join rituals r on r.id = i.ritual_id
   where i.org_id = o and not i.is_draft and not i.archived and not coalesce(i.is_example, false)
     and not exists (select 1 from culture_reviews cr where cr.iteration_id = i.id and cr.finished_at is null)
     and coalesce(i.status, '') not in ('live', 'open') and i.held_at <= now() and i.held_at >= since and i.held_at < upto
     and case p_step when 'gather' then s.seeded_from = 'culture_gather' when 'refine' then s.seeded_from = 'culture_refine'
           when 'review' then s.seeded_from = 'culture_refresh' or r.library_key = 'dyc_review'
           when 'launch' then s.seeded_from = 'culture_launch' when 'practice' then coalesce(r.applies_to_all, false) else false end
   order by i.held_at desc limit 1;
$$;
revoke execute on function culture_evidence(uuid, text, timestamptz, timestamptz) from public, anon, authenticated;

-- The current round, step by step. `done` is this round; `before` an earlier one (never for the review itself, which is
-- what a round is for).
create or replace function culture_round_steps(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare since timestamptz; n int; k text; st jsonb := '{}'; e jsonb; rec culture_steps; done boolean; before boolean; written boolean; ever boolean;
begin
  select max(started_at), count(*) + 1 into since, n from culture_rounds where org_id = o;
  -- The first round counts what is already written; a later one needs Refine run again or recorded.
  written := exists (select 1 from behaviors where org_id = o and not coalesce(is_example, false) and not is_draft and not coalesce(archived, false))
    and not exists (select 1 from behaviors where org_id = o and not coalesce(is_example, false) and is_draft and not coalesce(archived, false)
      and created_at < now() - interval '3 days');
  foreach k in array array['gather', 'refine', 'review', 'launch', 'practice'] loop
    e := culture_evidence(o, k, coalesce(since, '-infinity'), 'infinity');
    select * into rec from culture_steps where org_id = o and round = n and step = k;
    done := e is not null or rec.step is not null or (k = 'refine' and since is null and written);
    before := since is not null and k <> 'review'
      and (culture_evidence(o, k, '-infinity', since) is not null or exists (select 1 from culture_steps where org_id = o and round < n and step = k)
           or (k = 'refine' and written));
    st := st || jsonb_build_object(k, jsonb_build_object('done', done, 'before', before and not done,
      'how', case when rec.step is not null then rec.how when e is not null then 'run' end, 'at', coalesce(e ->> 'at', rec.at::text), 'people', e -> 'people', 'note', rec.note));
  end loop;
  -- Once the organization has ever launched, Launch is optional in every later round.
  ever := since is not null and (culture_evidence(o, 'launch', '-infinity', since) is not null
    or exists (select 1 from culture_steps where org_id = o and round < n and step = 'launch'));
  st := jsonb_set(st, '{launch,optional}', to_jsonb(ever or (launch_held(o) and not (st -> 'launch' ->> 'done')::boolean)));
  return st;
end $$;
revoke execute on function culture_round_steps(uuid) from public, anon, authenticated;

create or replace function culture_round_finished(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from jsonb_each(culture_round_steps(o)) s
    where not coalesce((s.value ->> 'optional')::boolean, false) and not (s.value ->> 'done')::boolean and not (s.value ->> 'before')::boolean);
$$;
revoke execute on function culture_round_finished(uuid) from public, anon, authenticated;

create or replace function culture_program(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare since timestamptz; n int;
begin
  if not (coalesce(is_member(o), false) or is_platform_admin()) then raise exception 'Not a member of this organization.'; end if;
  select max(started_at), count(*) into since, n from culture_rounds where org_id = o;
  return jsonb_build_object(
    'round', n + 1, 'since', since, 'allowed', build_allowed(o),
    'on_home', coalesce(access_status(o) = 'trial', false)
      and exists (select 1 from rollouts where org_id = o and trial_path)
      and exists (select 1 from memberships where org_id = o and user_id = auth.uid() and role = 'champion')
      and not exists (select 1 from notice_dismissals where user_id = auth.uid() and key = 'trialguide:' || o),
    'added', exists (select 1 from system_categories where org_id = o and seeded_from = 'build_culture' and not archived),
    'survey', exists (select 1 from check_results where user_id = auth.uid() and kind in ('team', 'culture') and taken_at >= coalesce(since, '-infinity'))
      or exists (select 1 from check_surveys s where s.org_id = o and s.kind in ('team', 'culture') and s.created_at >= coalesce(since, '-infinity')
        and (select count(*) from check_answers a where a.survey_id = s.id) >= 3),
    'survey_people', (select count(*) from check_answers a join check_surveys s on s.id = a.survey_id
      where s.org_id = o and s.kind in ('team', 'culture') and s.created_at >= coalesce(since, '-infinity')),
    'steps', culture_round_steps(o),
    'launch_held', launch_held(o),
    'behavior', (select id from behaviors where org_id = o and not coalesce(is_example, false) and not is_draft
      and not coalesce(archived, false) order by number limit 1),
    'drafts', jsonb_build_object(
      'behaviors', (select count(*) from behaviors where org_id = o and not coalesce(archived, false) and (is_draft or is_example)),
      'values', (select count(*) from values_ where org_id = o and not archived and is_example)));
end $$;
revoke execute on function culture_program(uuid) from public, anon;
grant execute on function culture_program(uuid) to authenticated;

-- Champions, admins, and super admins say how a step was done; null takes it back.
create or replace function set_culture_step(o uuid, p_step text, p_how text)
returns void language plpgsql security definer set search_path = public as $$
declare n int; b int; v int; nt text;
begin
  if not (coalesce(can_edit(o), false) or is_platform_admin()) then raise exception 'Only a champion or admin marks a step.'; end if;
  if p_step not in ('gather', 'refine') then raise exception 'That step is done by running it.'; end if;
  select count(*) + 1 into n from culture_rounds where org_id = o;
  if p_how is null then delete from culture_steps where org_id = o and round = n and step = p_step; return; end if;
  select count(*) into b from behaviors where org_id = o and not coalesce(archived, false) and (is_draft or is_example);
  select count(*) into v from values_ where org_id = o and not archived and is_example;
  if p_step = 'refine' and b + v > 0 then nt := v || ' ' || case when v = 1 then 'value' else 'values' end || ' and ' || b || ' ' || case when b = 1 then 'behavior' else 'behaviors' end; end if;
  insert into culture_steps (org_id, round, step, how, note, by) values (o, n, p_step, p_how, nt, auth.uid())
    on conflict (org_id, round, step) do update set how = excluded.how, note = excluded.note, at = now(), by = excluded.by;
end $$;
revoke execute on function set_culture_step(uuid, text, text) from public, anon;
grant execute on function set_culture_step(uuid, text, text) to authenticated;

/* ------------------------------------------------------------ opening one */

-- Opens a review, on people's own time or live. Whoever may run a session may run it, async included.
create or replace function review_start(o uuid, p_what text, p_how text, p_blocks jsonb, p_until timestamptz default null,
  p_note text default null, p_who uuid[] default null, p_team uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare sys uuid; held boolean; iid uuid; ids uuid[]; who uuid[]; nm text;
begin
  if not coalesce(can_lead(o), false) then raise exception 'Only leaders, champions, and admins open a review.'; end if;
  select id, held_by_package into sys, held from system_categories where org_id = o and seeded_from = 'culture_refresh' and not archived limit 1;
  if sys is null or held or 'culture_refresh' = any (systems_off(o)) then raise exception 'The Culture review isn''t on for your organization.'; end if;
  if p_what not in ('both', 'behaviors', 'values') or p_how not in ('async', 'live') then raise exception 'Pick what to review, and how.'; end if;
  if p_how = 'async' and (p_until is null or p_until <= now()) then raise exception 'Pick a day still to come.'; end if;
  -- A finished round: this review starts the next one.
  if exists (select 1 from system_categories where org_id = o and seeded_from = 'build_culture' and not archived) and culture_round_finished(o) then
    insert into culture_rounds (org_id, started_by) values (o, auth.uid());
  end if;
  who := case when p_team is not null then array(select user_id from team_members where team_id = p_team and user_id is not null)
              else p_who end;
  ids := coalesce(who, array(select user_id from memberships where org_id = o and user_id is not null and not coalesce(inactive, false)));
  select coalesce(display_name, email) into nm from memberships where org_id = o and user_id = auth.uid();
  insert into iterations (org_id, system_category_id, team_id, held_at, started_at, block_started_at, status, is_draft, async_until, async_note,
      async_invited, recorded_by, recorded_by_name, run_by, run_by_name, live_blocks, current_block, behavior_ids, live_invites)
  values (o, sys, p_team, now(), now(), now(), case when p_how = 'async' then 'open' else 'live' end, false,
      case when p_how = 'async' then p_until end, nullif(btrim(coalesce(p_note, '')), ''), case when p_how = 'async' then cardinality(ids) end,
      auth.uid(), nm, auth.uid(), nm, coalesce(p_blocks, '[]'), case when p_how = 'live' then (p_blocks -> 0 ->> 'ritual_id')::uuid end, '{}', ids)
  returning id into iid;
  update culture_reviews set what = p_what, audience = who where iteration_id = iid;
  if p_how = 'async' then
    insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text, digested_at)
    select o, u, 'review_open', 'review', iid, auth.uid(), 'Culture review: your answers are wanted', now()
      from unnest(ids) u where u <> auth.uid();
  end if;
  return iid;
end $$;
revoke execute on function review_start(uuid, text, text, jsonb, timestamptz, text, uuid[], uuid) from public, anon;
grant execute on function review_start(uuid, text, text, jsonb, timestamptz, text, uuid[], uuid) to authenticated;

-- Whoever leads it moves the day an open review closes.
create or replace function review_until(p_iteration uuid, p_until timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(can_lead_session(p_iteration), false) then raise exception 'Only whoever leads it changes the date.'; end if;
  if p_until is null or p_until <= now() then raise exception 'Pick a day still to come.'; end if;
  update iterations set async_until = p_until where id = p_iteration and status = 'open'
    and exists (select 1 from culture_reviews where iteration_id = p_iteration);
  if not found then raise exception 'The review has closed.'; end if;
end $$;
revoke execute on function review_until(uuid, timestamptz) from public, anon;
grant execute on function review_until(uuid, timestamptz) to authenticated;

/* ------------------------------------------------------------ answering */

create or replace function review_open_now(i iterations)
returns boolean language sql stable security definer set search_path = public as $$
  select i.status = 'live' or (i.status = 'open' and (i.async_until is null or i.async_until > now()));
$$;
revoke execute on function review_open_now(iterations) from public, anon, authenticated;

-- May this person answer: everyone, or the people or team it was opened for.
create or replace function review_may(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from culture_reviews r join iterations i on i.id = r.iteration_id
    where r.iteration_id = p_iteration and is_member(r.org_id)
      and (r.audience is null or auth.uid() = any (r.audience) or auth.uid() = any (coalesce(i.live_invites, '{}')) or i.recorded_by = auth.uid()));
$$;
revoke execute on function review_may(uuid) from public, anon, authenticated;

create or replace function review_counts(p_iteration uuid, p_target uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when count(*) >= 3 then jsonb_build_object('keep', count(*) filter (where mark = 'keep'),
      'reword', count(*) filter (where mark = 'reword'), 'retire', count(*) filter (where mark = 'retire')) end
    from review_marks where iteration_id = p_iteration and target = p_target;
$$;
revoke execute on function review_counts(uuid, uuid) from public, anon, authenticated;

-- What one person sees while answering: the content and their own marks and suggestions.
create or replace function review_view(p_iteration uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r culture_reviews; i iterations;
begin
  if not coalesce(review_may(p_iteration), false) then raise exception 'That review isn''t one you were asked to answer.'; end if;
  select * into r from culture_reviews where iteration_id = p_iteration;
  select * into i from iterations where id = p_iteration;
  return jsonb_build_object('id', i.id, 'what', r.what, 'status', i.status, 'until', i.async_until, 'note', i.async_note,
    'open', review_open_now(i), 'finished', r.finished_at is not null, 'content', r.content,
    'marks', (select coalesce(jsonb_object_agg(target, jsonb_build_object('mark', mark, 'words', words, 'comment', comment)), '{}')
                from review_marks where iteration_id = p_iteration and user_id = auth.uid()),
    'ideas', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'value_id', value_id, 'name', name, 'body', body) order by md5(body)), '[]')
                from review_ideas where iteration_id = p_iteration and user_id = auth.uid()),
    'responded', (select count(*) from session_people where iteration_id = p_iteration and status in ('present', 'late', 'early')),
    'invited', coalesce(i.async_invited, cardinality(i.live_invites), 0),
    'done', exists (select 1 from session_people where iteration_id = p_iteration and user_id = auth.uid() and status in ('present', 'late', 'early')));
end $$;
revoke execute on function review_view(uuid) from public, anon;
grant execute on function review_view(uuid) to authenticated;

create or replace function review_writable(p_iteration uuid)
returns culture_reviews language plpgsql stable security definer set search_path = public as $$
declare r culture_reviews; i iterations;
begin
  if not coalesce(review_may(p_iteration), false) then raise exception 'That review isn''t one you were asked to answer.'; end if;
  select * into r from culture_reviews where iteration_id = p_iteration;
  select * into i from iterations where id = p_iteration;
  if r.finished_at is not null or not review_open_now(i) then raise exception 'The review has closed.'; end if;
  return r;
end $$;
revoke execute on function review_writable(uuid) from public, anon, authenticated;

create or replace function review_mark(p_iteration uuid, p_target uuid, p_mark text, p_words text default null, p_comment text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r culture_reviews; k text;
begin
  r := review_writable(p_iteration);
  k := case when r.what <> 'behaviors' and exists (select 1 from jsonb_array_elements(r.content -> 'values') e where e ->> 'id' = p_target::text) then 'value'
            when r.what <> 'values' and exists (select 1 from jsonb_array_elements(r.content -> 'items') e where e ->> 'id' = p_target::text) then 'behavior' end;
  if k is null then raise exception 'That isn''t up for review.'; end if;
  if p_mark is null then
    delete from review_marks where iteration_id = p_iteration and user_id = auth.uid() and target = p_target;
    return;
  end if;
  insert into review_marks (iteration_id, user_id, target, kind, mark, words, comment)
  values (p_iteration, auth.uid(), p_target, k, p_mark,
    case when p_mark = 'reword' then nullif(btrim(left(coalesce(p_words, ''), 2000)), '') end,
    case when p_mark in ('reword', 'retire') then nullif(btrim(left(coalesce(p_comment, ''), 1000)), '') end)
  on conflict (iteration_id, user_id, target) do update set mark = excluded.mark, words = excluded.words, comment = excluded.comment;
end $$;
revoke execute on function review_mark(uuid, uuid, text, text, text) from public, anon;
grant execute on function review_mark(uuid, uuid, text, text, text) to authenticated;

create or replace function review_suggest(p_iteration uuid, p_kind text, p_value uuid, p_name text, p_body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare r culture_reviews; id_ uuid;
begin
  r := review_writable(p_iteration);
  if p_kind not in ('behavior', 'value') or nullif(btrim(coalesce(p_body, p_name, '')), '') is null then raise exception 'Say what you would add.'; end if;
  if (select count(*) from review_ideas where iteration_id = p_iteration and user_id = auth.uid()) >= 50 then raise exception 'That is enough for one review.'; end if;
  insert into review_ideas (iteration_id, user_id, kind, value_id, name, body)
  values (p_iteration, auth.uid(), p_kind,
    case when p_kind = 'behavior' and exists (select 1 from jsonb_array_elements(r.content -> 'values') e where e ->> 'id' = p_value::text) then p_value end,
    nullif(btrim(left(coalesce(p_name, ''), 80)), ''), left(btrim(coalesce(nullif(btrim(p_body), ''), p_name)), 2000))
  returning id into id_;
  return id_;
end $$;
revoke execute on function review_suggest(uuid, text, uuid, text, text) from public, anon;
grant execute on function review_suggest(uuid, text, uuid, text, text) to authenticated;

create or replace function review_unsuggest(p_iteration uuid, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform review_writable(p_iteration);
  delete from review_ideas where id = p_id and iteration_id = p_iteration and user_id = auth.uid();
end $$;
revoke execute on function review_unsuggest(uuid, uuid) from public, anon;
grant execute on function review_unsuggest(uuid, uuid) to authenticated;

/* ------------------------------------------------------------ live, in the room */

-- A mark in the room counts as a mark in the review.
create or replace function review_from_room() returns trigger
language plpgsql security definer set search_path = public as $$
declare x sg_runs; e jsonb; m sg_marks; r culture_reviews;
begin
  m := case when tg_op = 'DELETE' then old else new end;
  select * into x from sg_runs where id = m.run_id;
  if x.step is distinct from 'still_true' then return null; end if;
  select * into r from culture_reviews where iteration_id = x.iteration_id;
  e := x.content -> 'items' -> m.round;
  if r.iteration_id is null or e is null then return null; end if;
  if tg_op = 'DELETE' then
    delete from review_marks where iteration_id = x.iteration_id and user_id = m.user_id and target = (e ->> 'key')::uuid;
  else
    insert into review_marks (iteration_id, user_id, target, kind, mark)
    values (x.iteration_id, m.user_id, (e ->> 'key')::uuid, coalesce(e ->> 'kind', 'behavior'), m.key)
    on conflict (iteration_id, user_id, target) do update set mark = excluded.mark,
      words = case when excluded.mark = 'reword' then review_marks.words end,
      comment = case when excluded.mark in ('reword', 'retire') then review_marks.comment end;
  end if;
  return null;
end $$;
revoke execute on function review_from_room() from public, anon, authenticated;
drop trigger if exists review_from_room on sg_marks;
create trigger review_from_room after insert or update or delete on sg_marks for each row execute function review_from_room();

-- In a review, the room's list is the review's: each value, then its behaviors.
create or replace function review_room_items(p_iteration uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with r as (select what, content from culture_reviews where iteration_id = p_iteration),
  vals as (select e, n from r, jsonb_array_elements(r.content -> 'values') with ordinality t(e, n)),
  beh as (select e, n from r, jsonb_array_elements(r.content -> 'items') with ordinality t(e, n) where r.what <> 'values'),
  rows as (
    select v.n g, 0 h, 0::bigint n, jsonb_build_object('key', v.e ->> 'id', 'kind', 'value', 'title', v.e ->> 'name', 'body', v.e ->> 'text', 'value', v.e ->> 'name') x
      from vals v, r where r.what <> 'behaviors'
    union all
    select coalesce(v.n, 100000), 1, b.n, jsonb_build_object('key', b.e ->> 'id', 'kind', 'behavior', 'title', b.e ->> 'title', 'body', b.e ->> 'text',
        'number', (b.e ->> 'number')::int, 'value', v.e ->> 'name', 'value_id', v.e ->> 'id')
      from beh b left join vals v on v.e ->> 'id' = b.e ->> 'value_id')
  select coalesce(jsonb_agg(x order by g, h, n), '[]') from rows;
$$;
revoke execute on function review_room_items(uuid) from public, anon, authenticated;

select pg_temp.patch('sg_content(uuid)', $a$items := sg_items(x.org_id, st);$a$,
  $a$items := case when x.step = 'still_true' and exists (select 1 from culture_reviews where iteration_id = x.iteration_id)
    then review_room_items(x.iteration_id) else sg_items(x.org_id, st) end;$a$);

-- Settling what the room said works after the session has ended too, until the review is finished.
create or replace function sg_settle(p_run uuid, p_key text, p_choice text default null)
returns void language plpgsql security definer set search_path = public as $$
declare x sg_runs;
begin
  select * into x from sg_runs where id = p_run;
  if x.id is null or sg_running(x.iteration_id) then
    x := sg_lock(p_run);
    if not sg_leads(p_run) then raise exception 'Only whoever leads settles one.'; end if;
  elsif not (coalesce(sg_can(p_run), false) or coalesce(can_edit(x.org_id), false)) or not coalesce(can_edit(x.org_id), false)
     or not exists (select 1 from culture_reviews where iteration_id = x.iteration_id and finished_at is null) then
    raise exception 'The session has ended. It stays here to read.';
  end if;
  if x.step <> 'still_true' or not (0 = any (x.shown)) or not exists (select 1 from jsonb_array_elements(x.content -> 'items') e where e ->> 'key' = p_key)
     or coalesce(p_choice not in ('keep', 'reword', 'retire'), false) then raise exception 'Show the room first.'; end if;
  update sg_runs set settled = case when p_choice is null then settled - p_key else settled || jsonb_build_object(p_key, p_choice) end, seq = seq + 1 where id = p_run;
end $$;
revoke execute on function sg_settle(uuid, text, text) from public, anon;
grant execute on function sg_settle(uuid, text, text) to authenticated;

/* ------------------------------------------------------------ settling */

create or replace function review_for_settle(p_iteration uuid)
returns culture_reviews language plpgsql stable security definer set search_path = public as $$
declare r culture_reviews; i iterations;
begin
  select * into r from culture_reviews where iteration_id = p_iteration;
  if r.iteration_id is null or not coalesce(can_edit(r.org_id), false) then raise exception 'A champion or admin settles the review.'; end if;
  select * into i from iterations where id = p_iteration;
  if i.status = 'open' and i.async_until > now() then raise exception 'Close the review first.'; end if;
  return r;
end $$;
revoke execute on function review_for_settle(uuid) from public, anon, authenticated;

-- Everything to decide, with no name on any suggestion or comment and in an order that says nothing.
create or replace function review_settle_view(p_iteration uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r culture_reviews; i iterations; rows_ jsonb; fresh jsonb; vals jsonb;
begin
  r := review_for_settle(p_iteration);
  select * into i from iterations where id = p_iteration;
  with targets as (
    select (e ->> 'id')::uuid id, 'value' kind, n g from jsonb_array_elements(r.content -> 'values') with ordinality t(e, n) where r.what <> 'behaviors'
    union all
    select (e ->> 'id')::uuid, 'behavior', 1000 + n from jsonb_array_elements(r.content -> 'items') with ordinality t(e, n) where r.what <> 'values'
  ), now_ as (
    select t.id, t.kind, t.g, b.number, b.title name, b.description text from targets t join behaviors b on b.id = t.id and b.org_id = r.org_id
      where t.kind = 'behavior' and (not coalesce(b.archived, false) or r.finished_at is not null)
    union all
    select t.id, t.kind, t.g, null, v.name, v.description from targets t join values_ v on v.id = t.id and v.org_id = r.org_id
      where t.kind = 'value' and (not v.archived or r.finished_at is not null)
  )
  select coalesce(jsonb_agg(jsonb_build_object('key', n.id, 'kind', n.kind, 'number', n.number, 'name', n.name, 'text', n.text,
      'counts', review_counts(p_iteration, n.id),
      'words', (select coalesce(jsonb_agg(said order by md5(said.w)), '[]') from (
          select m.words w, null::uuid proposal from review_marks m where m.iteration_id = p_iteration and m.target = n.id and m.words is not null
             and m.words is distinct from n.text
          union all
          select p.body, p.id from proposals p where p.org_id = r.org_id and p.state = 'open' and p.type = 'change' and p.record_id = n.id
             and p.kind = n.kind) said),
      'comments', (select coalesce(jsonb_agg(m.comment order by md5(m.comment)), '[]') from review_marks m
          where m.iteration_id = p_iteration and m.target = n.id and m.comment is not null),
      'reworded', exists (select 1 from review_marks m where m.iteration_id = p_iteration and m.target = n.id and m.mark = 'reword'),
      'retired', exists (select 1 from review_marks m where m.iteration_id = p_iteration and m.target = n.id and m.mark = 'retire'),
      'room', (select x.settled ->> (n.id::text) from sg_runs x where x.iteration_id = p_iteration and x.step = 'still_true' limit 1),
      'choice', r.choices -> (n.id::text)) order by n.g), '[]') into rows_ from now_ n;
  -- New ones: suggestions in this review, the same words together, then open proposals.
  with ideas as (
    select 'i:' || min(id::text) k, kind, value_id, max(name) name, min(body) body, count(*) n, 0 src
      from review_ideas where iteration_id = p_iteration group by kind, value_id, lower(btrim(body)), lower(btrim(coalesce(name, '')))
    union all
    select 'p:' || p.id, case when p.kind = 'value' then 'value' else 'behavior' end,
        case when p.kind = 'behavior' then (select bv.value_id from behavior_values bv where bv.behavior_id = p.record_id limit 1) end,
        null, p.body, 1, 1
      from proposals p where p.org_id = r.org_id and p.state = 'open' and ((p.kind = 'behavior' and p.type = 'new_behavior') or (p.kind = 'value' and p.type = 'new_value'))
  )
  select coalesce(jsonb_agg(jsonb_build_object('key', k, 'kind', kind, 'value_id', value_id, 'name', name, 'text', body, 'n', n, 'choice', r.choices -> k)
      order by kind, src, md5(body)), '[]') into fresh from ideas;
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name) order by v.position, v.name), '[]') into vals from values_ v where v.org_id = r.org_id and not v.archived;
  return jsonb_build_object('id', p_iteration, 'what', r.what, 'finished', r.finished_at is not null,
    'closed_at', i.ended_at, 'status', i.status,
    'responded', (select count(*) from session_people where iteration_id = p_iteration and status in ('present', 'late', 'early')),
    'invited', coalesce(i.async_invited, cardinality(i.live_invites), 0),
    'items', rows_, 'new', fresh, 'values', vals);
end $$;
revoke execute on function review_settle_view(uuid) from public, anon;
grant execute on function review_settle_view(uuid) to authenticated;

-- One choice, or null to take it back. Nothing changes until Finish.
create or replace function review_choose(p_iteration uuid, p_key text, p_choice jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare r culture_reviews;
begin
  r := review_for_settle(p_iteration);
  if r.finished_at is not null then raise exception 'This review is finished.'; end if;
  if p_choice is not null and coalesce(p_choice ->> 'action', '') not in ('keep', 'accept', 'add', 'refine', 'archive', 'not_now') then
    raise exception 'Pick what to do with it.';
  end if;
  update culture_reviews set choices = case when p_choice is null then choices - p_key else choices || jsonb_build_object(p_key, p_choice) end
   where iteration_id = p_iteration;
end $$;
revoke execute on function review_choose(uuid, text, jsonb) from public, anon;
grant execute on function review_choose(uuid, text, jsonb) to authenticated;

-- A proposal settled in a review closes as it would on its own page, with the usual notice.
create or replace function review_close_proposal(p_id uuid, p_chosen boolean)
returns void language plpgsql security definer set search_path = public as $$
declare p proposals;
begin
  select * into p from proposals where id = p_id for update;
  if p.id is null or p.state <> 'open' then return; end if;
  if p_chosen then
    update proposals set state = 'chosen', chosen_by = auth.uid(), chosen_at = now() where id = p.id;
    insert into record_comments (org_id, kind, record_id, user_id, body) values (p.org_id, p.kind, p.record_id, auth.uid(), 'Adopted "' || p.short || '" in the Culture review.');
    perform close_round(p.record_id);
  else
    update proposals set state = 'not_chosen', chosen_by = auth.uid(), chosen_at = now(), declined_at = now() where id = p.id;
    if p.user_id is not null and p.user_id <> auth.uid() then
      insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text, digested_at)
      values (p.org_id, p.user_id, 'declined', p.kind, p.record_id, auth.uid(), 'Thank you for your proposal. It isn''t being taken up this time.', now());
    end if;
  end if;
  insert into record_events (org_id, kind, record_id, field, to_val, via, by)
  values (p.org_id, p.kind, p.record_id, case when p_chosen then 'adopted' else 'declined' end, p.short, 'portal', auth.uid());
end $$;
revoke execute on function review_close_proposal(uuid, boolean) from public, anon, authenticated;

create or replace function review_tally(c jsonb) returns text language sql immutable set search_path = public as $$
  select case when c is null then null else concat_ws(' · ',
    case when (c ->> 'keep')::int > 0 then (c ->> 'keep') || ' keep' end,
    case when (c ->> 'reword')::int > 0 then (c ->> 'reword') || ' reword' end,
    case when (c ->> 'retire')::int > 0 then (c ->> 'retire') || ' retire' end) end;
$$;
revoke execute on function review_tally(jsonb) from public, anon, authenticated;

create or replace function review_finish(p_iteration uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r culture_reviews; i iterations; o uuid; c record; ch jsonb; a text; nm text; tx text; pid uuid; vid uuid; nid uuid; n int;
  b behaviors; v values_; p proposals; kb int := 0; kv int := 0; changed jsonb := '[]'; added jsonb := '[]'; gone jsonb := '[]';
  newvals jsonb := '[]'; other jsonb := '[]'; refine jsonb := '[]'; cards jsonb := '[]'; turned jsonb := '[]'; ideas jsonb; lines jsonb; wording text; made int; sys uuid; board uuid; card uuid; e jsonb;
begin
  r := review_for_settle(p_iteration);
  select * into r from culture_reviews where iteration_id = p_iteration for update;
  if r.finished_at is not null then raise exception 'This review is finished.'; end if;
  o := r.org_id;
  select * into i from iterations where id = p_iteration;
  perform pg_advisory_xact_lock(hashtext('behaviors-' || o));

  -- Values first, so new behaviors can sit under a new name.
  for c in select t.e, t.n from jsonb_array_elements(r.content -> 'values') with ordinality t(e, n) where r.what <> 'behaviors' order by t.n loop
    select * into v from values_ where id = (c.e ->> 'id')::uuid and org_id = o;
    continue when v.id is null or v.archived;
    ch := r.choices -> v.id::text; a := ch ->> 'action'; pid := nullif(ch ->> 'from', '')::uuid;
    if a = 'keep' then update values_ set is_example = false where id = v.id; kv := kv + 1;
    elsif a = 'accept' then
      nm := coalesce(nullif(btrim(ch ->> 'name'), ''), v.name); tx := coalesce(nullif(btrim(ch ->> 'text'), ''), v.description);
      if exists (select 1 from values_ x where x.org_id = o and x.id <> v.id and lower(btrim(x.name)) = lower(nm)) then raise exception 'There is already a value called %.', nm; end if;
      update values_ set name = nm, description = tx, is_example = false where id = v.id;
      changed := changed || jsonb_build_object('title', nm, 'value', true, 'text', tx, 'note', review_tally(review_counts(p_iteration, v.id)));
    elsif a = 'archive' then
      update values_ set archived = true where id = v.id;
      gone := gone || jsonb_build_object('title', v.name, 'value', true, 'note', review_tally(review_counts(p_iteration, v.id)));
    elsif a = 'refine' then refine := refine || to_jsonb(v.name); cards := cards || jsonb_build_object('title', v.name);
    end if;
    if a in ('keep', 'accept', 'archive') then
      for p in select * from proposals where org_id = o and kind = 'value' and record_id = v.id and type = 'change' and state = 'open' loop
        perform review_close_proposal(p.id, a = 'accept' and p.id = pid);
      end loop;
    end if;
    -- Wording for a value shows in the recap only.
    select coalesce(jsonb_agg(w order by md5(w)), '[]') into lines from (select distinct btrim(words) w from review_marks
      where iteration_id = p_iteration and target = v.id and words is not null
        and btrim(words) is distinct from btrim(coalesce(case when a = 'accept' then ch ->> 'text' else v.description end, v.description, ''))
        and btrim(words) is distinct from btrim(coalesce(v.description, ''))) x;
    if jsonb_array_length(lines) > 0 then other := other || jsonb_build_object('title', v.name, 'value', true, 'lines', lines); end if;
  end loop;

  for c in select t.e, t.n from jsonb_array_elements(r.content -> 'items') with ordinality t(e, n) where r.what <> 'values' order by t.n loop
    select * into b from behaviors where id = (c.e ->> 'id')::uuid and org_id = o;
    continue when b.id is null or coalesce(b.archived, false);
    ch := r.choices -> b.id::text; a := ch ->> 'action'; pid := nullif(ch ->> 'from', '')::uuid;
    nm := coalesce(nullif(btrim(ch ->> 'name'), ''), b.title); tx := coalesce(nullif(btrim(ch ->> 'text'), ''), b.description);
    if a = 'keep' then update behaviors set is_example = false, is_draft = false where id = b.id; kb := kb + 1;
    elsif a = 'accept' then
      update behaviors set title = nm, description = tx, is_example = false, is_draft = false where id = b.id;
      changed := changed || jsonb_build_object('title', b.number || '. ' || nm, 'text', tx, 'note', review_tally(review_counts(p_iteration, b.id)));
    elsif a = 'archive' then
      update behaviors set archived = true where id = b.id;
      gone := gone || jsonb_build_object('title', b.number || '. ' || b.title, 'note', review_tally(review_counts(p_iteration, b.id)));
    elsif a = 'refine' then refine := refine || to_jsonb(b.title); cards := cards || jsonb_build_object('title', b.title, 'behavior', b.id);
    end if;
    if a in ('keep', 'accept', 'archive') then
      for p in select * from proposals where org_id = o and kind = 'behavior' and record_id = b.id and type = 'change' and state = 'open' loop
        perform review_close_proposal(p.id, a = 'accept' and p.id = pid);
      end loop;
    end if;
    -- Wordings not used become proposals on the behavior, with no author.
    made := 0;
    if a is distinct from 'archive' then
      for wording in select x.words from (select distinct btrim(words) words from review_marks
          where iteration_id = p_iteration and target = b.id and words is not null
            and btrim(words) is distinct from btrim(b.description) and btrim(words) is distinct from btrim(case when a = 'accept' then tx else b.description end)) x order by md5(x.words) loop
        continue when exists (select 1 from proposals where org_id = o and kind = 'behavior' and record_id = b.id and state = 'open' and btrim(body) = wording);
        insert into proposals (org_id, kind, record_id, type, body, user_id, from_review) values (o, 'behavior', b.id, 'change', wording, null, true);
        made := made + 1;
      end loop;
    end if;
    if made > 0 then other := other || jsonb_build_object('title', b.number || '. ' || nm, 'proposals', made); end if;
  end loop;

  -- New values and behaviors.
  for c in select key k, value v from jsonb_each(r.choices) where key like 'i:%' or key like 'p:%' order by key loop
    ch := c.v; a := ch ->> 'action'; pid := null; nid := null;
    if c.k like 'p:%' then
      select * into p from proposals where id = substr(c.k, 3)::uuid and org_id = o and state = 'open';
      continue when p.id is null;
      pid := p.id; tx := p.body; vid := case when p.kind = 'behavior' then (select value_id from behavior_values where behavior_id = p.record_id limit 1) end;
      nm := case when p.kind = 'value' then 'value' else 'behavior' end;
    else
      select kind, value_id, body into nm, vid, tx from review_ideas where id = substr(c.k, 3)::uuid and iteration_id = p_iteration;
      continue when nm is null;
    end if;
    tx := coalesce(nullif(btrim(ch ->> 'text'), ''), tx);
    vid := coalesce(nullif(ch ->> 'value_id', '')::uuid, vid);
    if a = 'add' then
      if nm = 'value' then
        nm := nullif(btrim(ch ->> 'name'), '');
        if nm is null then raise exception 'Give the new value a name.'; end if;
        if exists (select 1 from values_ x where x.org_id = o and lower(btrim(x.name)) = lower(nm)) then raise exception 'There is already a value called %.', nm; end if;
        insert into values_ (org_id, name, description, position, is_example)
          values (o, nm, tx, (select coalesce(max(position), 0) + 1 from values_ where org_id = o), false) returning id into nid;
        newvals := newvals || jsonb_build_object('title', nm, 'text', tx, 'note', 'Added');
      else
        nm := nullif(btrim(ch ->> 'name'), '');
        if nm is null then raise exception 'Give the new behavior a name.'; end if;
        select coalesce(max(number), 0) + 1 into n from behaviors where org_id = o;
        insert into behaviors (org_id, number, title, description, is_draft, is_example) values (o, n, nm, tx, false, false) returning id into nid;
        if vid is not null and exists (select 1 from values_ where id = vid and org_id = o) then insert into behavior_values (behavior_id, value_id) values (nid, vid); end if;
        added := added || jsonb_build_object('title', n || '. ' || nm, 'text', tx, 'note', (select name from values_ where id = vid and org_id = o));
      end if;
      if pid is not null then perform review_close_proposal(pid, true); end if;
    elsif a = 'refine' then
      refine := refine || to_jsonb(coalesce(nullif(btrim(ch ->> 'name'), ''), tx)); cards := cards || jsonb_build_object('title', coalesce(nullif(btrim(ch ->> 'name'), ''), tx));
    elsif a = 'not_now' and pid is not null then
      perform review_close_proposal(pid, false);
      if nm = 'behavior' then turned := turned || jsonb_build_object('title', tx, 'value', (select name from values_ where id = vid and org_id = o)); end if;
    end if;
  end loop;
  -- Suggested behaviors neither added nor sent to Refine are listed, so none disappear.
  select coalesce(jsonb_agg(jsonb_build_object('title', x.body, 'value', (select name from values_ where id = x.value_id and org_id = o)) order by md5(x.body)), '[]') into ideas
    from (select min(id::text) k, value_id, min(body) body from review_ideas where iteration_id = p_iteration and kind = 'behavior'
           group by value_id, lower(btrim(body)), lower(btrim(coalesce(name, '')))) x
   where coalesce(r.choices -> ('i:' || x.k) ->> 'action', '') not in ('add', 'refine');
  -- Suggested values not added show in the recap.
  for c in select name, body from review_ideas where iteration_id = p_iteration and kind = 'value' order by md5(body) loop
    continue when exists (select 1 from jsonb_array_elements(newvals) x where lower(x ->> 'title') = lower(coalesce(c.name, '')) or x ->> 'text' = c.body);
    newvals := newvals || jsonb_build_object('title', coalesce(c.name, c.body), 'text', case when c.name is not null and c.name <> c.body then c.body end, 'note', 'Not now');
  end loop;

  -- Taken to Refine: cards on a new board.
  select id into sys from system_categories where org_id = o and seeded_from = 'culture_refine' and not archived limit 1;
  if jsonb_array_length(cards) > 0 and sys is not null then
    perform pg_advisory_xact_lock(hashtext('board:' || o::text));
    update boards set status = 'closed', closed_at = now(), seq = seq + 1, vote = case when vote in ('open', 'paused') then 'closed' else vote end
     where org_id = o and scope = 'culture' and status = 'open';
    board := board_make(o, 'culture', sys);
    for e in select x from jsonb_array_elements(cards) x loop
      insert into board_cards (board_id, state, behavior_id, title) values (board, 'in', (e ->> 'behavior')::uuid, left(e ->> 'title', 300)) returning id into card;
      insert into board_notes (board_id, card_id, named, body, by_user) values (board, card, false, left(e ->> 'title', 500), null);
    end loop;
  end if;

  update culture_reviews set finished_at = now(), finished_by = auth.uid(), recap = jsonb_build_object(
    'date', now(), 'responded', (select count(*) from session_people where iteration_id = p_iteration and status in ('present', 'late', 'early')),
    'invited', coalesce(i.async_invited, cardinality(i.live_invites), 0),
    'changed', changed, 'added', added, 'archived', gone, 'kept', jsonb_build_object('behaviors', kb, 'values', kv),
    'values', newvals, 'ideas', ideas || turned, 'other', other, 'refine', refine)
   where iteration_id = p_iteration;
  -- One recap for everyone who answered. The email goes from the portal, so the digest leaves it alone.
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text, digested_at)
  select o, u, 'review_recap', 'review', p_iteration, auth.uid(), 'Culture review: what was decided', now() from review_answered(p_iteration) u;
end $$;
revoke execute on function review_finish(uuid) from public, anon;
grant execute on function review_finish(uuid) to authenticated;

create or replace function review_answered(p_iteration uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select user_id from review_marks where iteration_id = p_iteration
  union select user_id from review_ideas where iteration_id = p_iteration
  union select user_id from session_people where iteration_id = p_iteration and status in ('present', 'late', 'early');
$$;
revoke execute on function review_answered(uuid) from public, anon, authenticated;
grant execute on function review_answered(uuid) to service_role;

create or replace function review_recap(p_iteration uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r culture_reviews;
begin
  select * into r from culture_reviews where iteration_id = p_iteration;
  if r.iteration_id is null or not coalesce(is_member(r.org_id), false) then raise exception 'That review isn''t one you can see.'; end if;
  return r.recap;
end $$;
revoke execute on function review_recap(uuid) from public, anon;
grant execute on function review_recap(uuid) to authenticated;

/* ------------------------------------------------------------ where it stands */

-- What Name, Home, and the yearly notice show, for whoever can act on it.
create or replace function review_status(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare live jsonb; wait jsonb; last_done timestamptz; anchor timestamptz; due boolean := false; sys record;
begin
  if not coalesce(is_member(o), false) then raise exception 'Not a member of this organization.'; end if;
  select id, held_by_package into sys from system_categories where org_id = o and seeded_from = 'culture_refresh' and not archived limit 1;
  select jsonb_build_object('id', i.id, 'status', i.status, 'until', i.async_until,
      'responded', (select count(*) from session_people p where p.iteration_id = i.id and p.status in ('present', 'late', 'early')),
      'invited', coalesce(i.async_invited, cardinality(i.live_invites), 0)) into live
    from culture_reviews r join iterations i on i.id = r.iteration_id
   where r.org_id = o and r.finished_at is null and not coalesce(i.live_here, false)
     and ((i.status = 'open' and i.async_until > now()) or (i.status = 'live' and i.started_at > now() - interval '12 hours'))
   order by i.started_at desc limit 1;
  select jsonb_build_object('id', i.id, 'closed_at', i.ended_at) into wait
    from culture_reviews r join iterations i on i.id = r.iteration_id
   where r.org_id = o and r.finished_at is null and not i.is_draft
     and (i.status = 'closed' or (i.status = 'open' and i.async_until <= now()) or i.status is null)
     and exists (select 1 from review_answered(i.id))
     and not exists (select 1 from culture_reviews d where d.org_id = o and d.finished_at > r.created_at)
   order by r.created_at desc limit 1;
  select max(finished_at) into last_done from culture_reviews where org_id = o;
  anchor := coalesce(last_done, (select min(i.held_at) from iterations i join system_categories s on s.id = i.system_category_id
    where i.org_id = o and s.seeded_from = 'culture_launch' and not i.is_draft and not coalesce(i.is_example, false) and coalesce(i.status, '') not in ('live', 'open')));
  due := anchor is not null and anchor <= now() - interval '12 months' and live is null and wait is null
    and coalesce((select role::text from memberships where org_id = o and user_id = auth.uid()), '') = 'champion'
    and not exists (select 1 from notice_dismissals where user_id = auth.uid() and key = 'reviewdue:' || o and at > now() - interval '30 days');
  return jsonb_build_object(
    'can_open', coalesce(can_lead(o), false) and sys.id is not null and not sys.held_by_package and not ('culture_refresh' = any (systems_off(o))),
    'can_settle', coalesce(can_edit(o), false), 'open', live, 'settle', wait, 'due', due,
    'under_way', exists (select 1 from system_categories where org_id = o and seeded_from = 'build_culture' and not archived)
      and build_allowed(o) and not culture_round_finished(o));
end $$;
revoke execute on function review_status(uuid) from public, anon;
grant execute on function review_status(uuid) to authenticated;

/* ------------------------------------------------------------ Inbox kinds */

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check check (kind in
  ('mention', 'reply', 'activity', 'asked', 'idea_added', 'invite', 'final', 'dri', 'weekly', 'weekly_preview', 'recommend', 'miles_added', 'declined',
   'feature_ask', 'review_open', 'review_recap'));

/* ------------------------------------------------------------ the first 30 days */

-- The review is step 4 and the survey is never counted; a step checked off another way counts.
select pg_temp.patch('trial_facts(uuid, uuid)', $a$where i.org_id = o and r.library_key = 'dyc_review' and not i.is_draft and not i.archived$a$,
  $a$where i.org_id = o and (r.library_key = 'dyc_review' or i.system_category_id in (select id from system_categories where org_id = o and seeded_from = 'culture_refresh')) and not exists (select 1 from culture_reviews cr where cr.iteration_id = i.id and cr.finished_at is null) and not i.is_draft and not i.archived$a$);
select pg_temp.patch('trial_facts(uuid, uuid)', $a$from iterations i join rituals r on r.id = i.ritual_id
      where i.org_id = o and (r.library_key$a$, $a$from iterations i left join rituals r on r.id = i.ritual_id
      where i.org_id = o and (r.library_key$a$);
select pg_temp.patch('trial_facts(uuid, uuid)', $a$'plan', g.billing_cycle is not null,$a$,
  $a$'plan', g.billing_cycle is not null,
    'recorded', (select coalesce(jsonb_agg(step), '[]') from culture_steps where org_id = o),$a$);

select pg_temp.patch('inbox(uuid, integer)', $a$miles_record(p_org, n.record_kind, n.record_id) ->> 'title') end$a$,
  $a$miles_record(p_org, n.record_kind, n.record_id) ->> 'title', case when n.record_kind = 'review' then 'Culture review' end) end$a$);

notify pgrst, 'reload schema';
