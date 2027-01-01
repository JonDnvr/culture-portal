-- R11.30: "Write how to practice each behavior", a step between the review and Launch. Approval is a saved fact;
-- drafts are kept until someone approves them. Runs after r11.30c. Safe to run twice.

create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if now_ <> '' and position(now_ in d) > 0 then return; end if;
  if position(was in d) = 0 then
    if now_ = '' then return; end if;
    raise exception 'Nothing to change in %: %', fn, was;
  end if;
  execute replace(d, was, now_);
end $$;

alter table behaviors add column if not exists practice_approved_at timestamptz;
alter table behaviors add column if not exists practice_approved_by uuid;

-- A final behavior that already has its rule or its "Try this" counts as approved, once. A draft or an example never
-- does: nobody has read it as the organization's own.
do $$
begin
  if not exists (select 1 from data_marks where mark = 'r11.30-practice-approved') then
    update behaviors set practice_approved_at = now()
     where (btrim(coalesce(hard_rule, '')) <> '' or btrim(coalesce(quick_tip, '')) <> '')
       and not coalesce(archived, false) and not coalesce(is_draft, false) and not coalesce(is_example, false);
    insert into data_marks (mark) values ('r11.30-practice-approved');
  end if;
end $$;

-- What someone drafted and nobody has approved yet. Read and written only through the functions below.
create table if not exists practice_drafts (
  behavior_id uuid primary key references behaviors(id) on delete cascade,
  org_id      uuid not null references organizations(id) on delete cascade,
  parts       jsonb not null,
  by          uuid,
  at          timestamptz not null default now()
);
alter table practice_drafts enable row level security;
revoke all on practice_drafts from public, anon, authenticated;
grant all on practice_drafts to service_role;

-- The steps every final behavior goes through: not archived, not a draft of any kind.
create or replace function practice_final(o uuid)
returns setof behaviors language sql stable security definer set search_path = public as $$
  select * from behaviors where org_id = o and not coalesce(archived, false) and not coalesce(is_draft, false) and not coalesce(is_example, false);
$$;
revoke execute on function practice_final(uuid) from public, anon, authenticated;

-- Whether any of the six parts has something in it.
create or replace function practice_written(b behaviors)
returns boolean language sql stable set search_path = public as $$
  select exists (select 1 from jsonb_each(to_jsonb(b)) x
    cross join lateral jsonb_array_elements_text(case jsonb_typeof(x.value) when 'array' then x.value else jsonb_build_array(x.value) end) t
   where x.key in ('quick_tip', 'hard_rule', 'failure_state', 'coaching_tips', 'teaching_points', 'questions') and btrim(t) <> '');
$$;
revoke execute on function practice_written(behaviors) from public, anon, authenticated;

-- Who may write a behavior's practice content.
create or replace function can_practice(p_behavior uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select can_edit(b.org_id) and not coalesce(b.archived, false) from behaviors b where b.id = p_behavior), false);
$$;
revoke execute on function can_practice(uuid) from public, anon;
grant execute on function can_practice(uuid) to authenticated, service_role;

-- Where each behavior stands. Drafts go only to someone who can edit them.
create or replace function practice_state(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(is_member(o), false) or is_platform_admin()) then raise exception 'Not a member of this organization.'; end if;
  return (select coalesce(jsonb_object_agg(b.id, jsonb_build_object(
      'approved_at', b.practice_approved_at,
      'approved_by', (select coalesce(m.display_name, m.email) from memberships m where m.org_id = o and m.user_id = b.practice_approved_by),
      'can', can_practice(b.id),
      'draft', case when can_practice(b.id) then d.parts end)), '{}')
    from behaviors b left join practice_drafts d on d.behavior_id = b.id
   where b.org_id = o and not coalesce(b.archived, false));
end $$;
revoke execute on function practice_state(uuid) from public, anon;
grant execute on function practice_state(uuid) to authenticated;

create or replace function save_practice_draft(p_behavior uuid, p_parts jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  if not can_practice(p_behavior) then raise exception 'You can’t write how to practice this one.'; end if;
  select org_id into o from behaviors where id = p_behavior;
  if p_parts is null then delete from practice_drafts where behavior_id = p_behavior; return; end if;
  if length(p_parts::text) > 20000 then raise exception 'That is too long to keep.'; end if;
  insert into practice_drafts (behavior_id, org_id, parts, by) values (p_behavior, o, p_parts, auth.uid())
    on conflict (behavior_id) do update set parts = excluded.parts, by = excluded.by, at = now();
end $$;
revoke execute on function save_practice_draft(uuid, jsonb) from public, anon;
grant execute on function save_practice_draft(uuid, jsonb) to authenticated;

-- The six parts, as approved. Each change is on the behavior's history.
create or replace function approve_practice(p_behavior uuid, p_parts jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare b behaviors; f text; was text; now_ text; lines text[]; changed int := 0;
begin
  if not can_practice(p_behavior) then raise exception 'You can’t write how to practice this one.'; end if;
  select * into b from behaviors where id = p_behavior for update;
  if coalesce(b.is_draft, false) or coalesce(b.is_example, false) then raise exception 'Finish its wording first.'; end if;
  if not exists (select 1 from jsonb_each(coalesce(p_parts, '{}')) x
                  cross join lateral jsonb_array_elements_text(case jsonb_typeof(x.value) when 'array' then x.value else jsonb_build_array(x.value) end) t
                 where btrim(t) <> '') then
    raise exception 'Write something before approving.';
  end if;
  foreach f in array array['quick_tip', 'hard_rule', 'failure_state', 'coaching_tips', 'teaching_points', 'questions'] loop
    continue when not p_parts ? f;
    if f in ('coaching_tips', 'teaching_points', 'questions') then
      lines := array(select btrim(x) from jsonb_array_elements_text(p_parts -> f) x where btrim(x) <> '');
      was := (select string_agg(x, E'\n') from jsonb_array_elements_text(coalesce(to_jsonb(b) -> f, '[]')) x);
      now_ := array_to_string(lines, E'\n');
      if coalesce(was, '') = now_ then continue; end if;
      execute format('update behaviors set %I = $1 where id = $2', f) using lines, p_behavior;
    else
      was := to_jsonb(b) ->> f;
      now_ := btrim(coalesce(p_parts ->> f, ''));
      if coalesce(was, '') = now_ then continue; end if;
      execute format('update behaviors set %I = $1 where id = $2', f) using nullif(now_, ''), p_behavior;
    end if;
    insert into behavior_edits (org_id, behavior_id, field, from_val, to_val, via, by) values (b.org_id, p_behavior, f, was, now_, 'portal', auth.uid());
    changed := changed + 1;
  end loop;
  -- Changed parts each have their line in History. Approved as it stood, the approval is the line.
  if changed = 0 and b.practice_approved_at is null then
    insert into record_events (org_id, kind, record_id, field, via, by) values (b.org_id, 'behavior', p_behavior, 'practice_approved', 'portal', auth.uid());
  end if;
  update behaviors set practice_approved_at = now(), practice_approved_by = auth.uid() where id = p_behavior;
  delete from practice_drafts where behavior_id = p_behavior;
end $$;
revoke execute on function approve_practice(uuid, jsonb) from public, anon;
grant execute on function approve_practice(uuid, jsonb) to authenticated;

-- "Approve all": what is written and waiting, exactly as written, on the ones this person may edit. One with a draft
-- still to read is left for them to open.
create or replace function approve_practice_as_written(o uuid)
returns int language plpgsql security definer set search_path = public as $$
declare b behaviors; n int := 0;
begin
  for b in select * from practice_final(o) x where x.practice_approved_at is null order by x.number for update loop
    continue when not practice_written(b) or not can_practice(b.id) or exists (select 1 from practice_drafts d where d.behavior_id = b.id);
    update behaviors set practice_approved_at = now(), practice_approved_by = auth.uid() where id = b.id;
    insert into record_events (org_id, kind, record_id, field, via, by) values (o, 'behavior', b.id, 'practice_approved', 'portal', auth.uid());
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function approve_practice_as_written(uuid) from public, anon;
grant execute on function approve_practice_as_written(uuid) to authenticated;

create or replace function reopen_practice(p_behavior uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_practice(p_behavior) then raise exception 'You can’t write how to practice this one.'; end if;
  update behaviors set practice_approved_at = null, practice_approved_by = null where id = p_behavior;
end $$;
revoke execute on function reopen_practice(uuid) from public, anon;
grant execute on function reopen_practice(uuid) to authenticated;

/* ------------------------------------------------- the step */

alter table culture_steps drop constraint if exists culture_steps_step_check;
alter table culture_steps add constraint culture_steps_step_check check (step in ('gather', 'refine', 'review', 'howto', 'launch', 'practice'));

-- The same rule as passedSteps in _shared/trialTips.js. How-to and practice never pass anything over.
create or replace function culture_round_skips(st jsonb)
returns text[] language sql immutable set search_path = public as $$
  with ord(k, i) as (values ('gather', 1), ('refine', 2), ('review', 3), ('howto', 4), ('launch', 5), ('practice', 6))
  select coalesce(array_agg(o.k order by o.i), '{}') from ord o
   where o.i < (select max(a.i) from ord a where a.k not in ('howto', 'practice') and st -> a.k ->> 'how' is not null)
     and st ? o.k and not coalesce((st -> o.k ->> 'done')::boolean, false) and not coalesce((st -> o.k ->> 'before')::boolean, false);
$$;

create or replace function practice_count(o uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('total', count(*), 'approved', count(*) filter (where b.practice_approved_at is not null),
    'to_check', count(*) filter (where b.practice_approved_at is null
      and (practice_written(b.*::behaviors) or exists (select 1 from practice_drafts d where d.behavior_id = b.id)))) from practice_final(o) b;
$$;
revoke execute on function practice_count(uuid) from public, anon, authenticated;

-- Done when every final behavior is approved; with none yet, it isn't counted.
select pg_temp.patch('culture_round_steps(uuid)', $a$  -- Once the organization has ever launched, Launch is optional in every later round.$a$,
  $a$  e := practice_count(o);
  st := st || jsonb_build_object('howto', e || jsonb_build_object('how', null, 'before', false, 'optional', (e ->> 'total')::int = 0,
    'done', (e ->> 'total')::int > 0 and e ->> 'approved' = e ->> 'total'));
  -- Once the organization has ever launched, Launch is optional in every later round.$a$);

select pg_temp.patch('trial_facts(uuid, uuid)', $a$'refine_run', culture_evidence(o, 'refine', '-infinity', 'infinity') is not null,$a$,
  $a$'refine_run', culture_evidence(o, 'refine', '-infinity', 'infinity') is not null,
    'howto', practice_count(o),$a$);

/* ------------------------------------------------- the screen that replaces the Refine ritual */

select pg_temp.patch('seed_system(uuid, text)', $a$,
      ('culture_refine', 'after', 1, 10080, 'dyc_practice', null)$a$, '');

-- Taken off an organization's Culture Refine only where it is still as seeded. The ritual and its past runs stay.
do $$
declare was_seeding text := coalesce(current_setting('cp.seeding', true), ''); was_rollout text := coalesce(current_setting('cp.rollout', true), '');
begin
  perform set_config('cp.seeding', 'on', true);
  perform set_config('cp.rollout', 'on', true);
  delete from ritual_systems x using rituals r, system_categories s, ritual_library l
   where r.id = x.ritual_id and s.id = x.system_category_id and l.key = r.library_key
     and r.library_key = 'dyc_practice' and s.seeded_from = 'culture_refine'
     and x.part = 'after' and x.position = 1 and x.delay_minutes = 10080 and x.minutes is null
     and coalesce(x.settings, '{}') = coalesce(board_slot('culture_refine', 'dyc_practice'), seed_slot('culture_refine', 'dyc_practice', 'after'), '{}')
     and r.name = l.name and r.practice is not distinct from l.practice;
  perform set_config('cp.seeding', was_seeding, true);
  perform set_config('cp.rollout', was_rollout, true);
end $$;

notify pgrst, 'reload schema';
