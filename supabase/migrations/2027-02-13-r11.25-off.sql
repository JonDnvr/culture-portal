-- R11.25: off means off. A ritual held by a package stage or the plan is view only,
-- so are its links and saved filters, and with no plan all of Practice is too.
-- The weekly practice ritual and the culture's own rituals stay changeable.
-- Messages name the culture champion. Safe to run twice.

-- A function changed where it stands: `was` becomes `now_`. Skipped when already there; fails loudly when neither is.
create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if position(now_ in d) > 0 then return; end if;
  if position(was in d) = 0 then raise exception 'Nothing to change in %: %', fn, was; end if;
  execute replace(d, was, now_);
end $$;

/* ------------------------------------------------- who to ask */

-- Said after a refusal. Only Horizon Line turns a switch on; a super user does it in Admin.
create or replace function ask_line(o uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when is_platform_admin() then 'Turn it on in Admin, Plan and billing.'
    when exists (select 1 from memberships where org_id = o and user_id = auth.uid() and role = 'champion') then 'Contact Horizon Line to turn this on.'
    else 'Request access from your culture champion'
      || coalesce(': ' || (select nullif(email, '') from memberships where org_id = o and role = 'champion' and not coalesce(inactive, false)
                            order by email limit 1), '') || '.'
  end;
$$;
revoke execute on function ask_line(uuid) from public, anon, authenticated;

/* ------------------------------------------------- Practice off */

create or replace function has_practice_work(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from teams where org_id = o) or exists (select 1 from rhythms where org_id = o)
      or exists (select 1 from iterations where org_id = o and system_category_id is not null and not coalesce(is_example, false));
$$;
revoke execute on function has_practice_work(uuid) from public, anon, authenticated;

-- A plan ending puts the old value back. Where that takes Practice away from work already in it, it is view only.
create or replace function practice_switch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.rhythms_enabled then new.practice_off := false;
  elsif old.rhythms_enabled and coalesce(current_setting('cp.rollout', true), '') <> 'on' then new.practice_off := true;
  elsif old.rhythms_enabled then new.practice_off := has_practice_work(new.id);
  else new.practice_off := old.practice_off;
  end if;
  return new;
end $$;
revoke execute on function practice_switch() from public, anon, authenticated;

-- Those already left that way.
do $$
begin
  alter table organizations disable trigger zz_practice_switch;
  update organizations g set practice_off = true where not g.rhythms_enabled and not g.practice_off and has_practice_work(g.id);
  alter table organizations enable trigger zz_practice_switch;
end $$;

-- Practice is view only when switched off, and with no plan.
create or replace function practice_view(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select feature_no_plan(o) or exists (select 1 from organizations where id = o and practice_off);
$$;

/* ------------------------------------------------- held rituals */

-- Held by a package stage or the plan, and still off (as held_guard decides).
create or replace function ritual_held(p_ritual uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select r.held_by_package and not coalesce(r.applies_to_all, false) and (
       -- On no system in use, and on one that is off.
       (not exists (select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id
                     where x.ritual_id = r.id and not s.archived)
        and (exists (select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id
                      where x.ritual_id = r.id and (s.held_by_package or s.seeded_from = any (systems_off(r.org_id))))
          or coalesce(r.seeded_from = any (systems_off(r.org_id)), false)))
    or coalesce(r.seeded_from = 'brainstorm' and r.filter = 'workshop_board' and 'brainstorm' = any (systems_off(r.org_id))
                and not culture_ritual(r.id), false)
    or coalesce(r.filter = 'context_review' and context_off(r.org_id), false))
    from rituals r where r.id = p_ritual), false);
$$;
revoke execute on function ritual_held(uuid) from public, anon, authenticated;

create or replace function ritual_view(p_ritual uuid, r jsonb) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare o uuid := (r ->> 'org_id')::uuid;
begin
  if coalesce((r ->> 'applies_to_all')::boolean, false) then return false; end if;
  if ritual_held(p_ritual) then return true; end if;
  if practice_view(o) then
    return not ritual_always(r ->> 'filter', r ->> 'seeded_from')
        or (feature_no_plan(o) and coalesce(r ->> 'filter' in ('workshop_board', 'small_groups', 'context_review'), false)
            and not culture_ritual(p_ritual));
  end if;
  -- Otherwise only being held does it: the flag alone stays on a ritual archived with a system and brought back.
  return false;
end $$;
revoke execute on function ritual_view(uuid, jsonb) from public, anon, authenticated;

-- A held ritual run on its own.
select pg_temp.patch('session_view(uuid, uuid, uuid)',
  $a$if p_system is not null then$a$,
  $a$if p_system is null and p_ritual is not null and ritual_held(p_ritual) then return true; end if;
  if p_system is not null then$a$);

-- Rituals, their links to systems and behaviors, and saved ritual filters.
select pg_temp.patch('view_only_row(text, jsonb)',
  $a$when p_table = 'rituals' then
      return practice_view(o) and not (coalesce((r ->> 'applies_to_all')::boolean, false) or ritual_always(r ->> 'filter', r ->> 'seeded_from'));$a$,
  $a$when p_table = 'rituals' then
      return ritual_view((r ->> 'id')::uuid, r);
    when p_table = 'behavior_rituals' then
      return coalesce((select ritual_view(x.id, to_jsonb(x)) from rituals x where x.id = (r ->> 'ritual_id')::uuid), false);
    when p_table = 'ritual_systems' then
      return coalesce((select ritual_view(x.id, to_jsonb(x))
          or (not ritual_kept(x.id) and session_view(x.org_id, (r ->> 'system_category_id')::uuid, null))
        from rituals x where x.id = (r ->> 'ritual_id')::uuid), false);
    when p_table = 'ritual_filters' then
      return practice_view(o);$a$);

create or replace function view_only_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare r jsonb; o uuid; made boolean := false;
begin
  if tg_table_name = 'system_categories' and tg_op = 'INSERT' then
    made := practice_view((to_jsonb(new) ->> 'org_id')::uuid);
  end if;
  if auth.uid() is not null and pg_trigger_depth() = 1
     and coalesce(current_setting('cp.rollout', true), '') <> 'on' and (made or coalesce(current_setting('cp.seeding', true), '') <> 'on')
     and not (tg_op = 'DELETE' and coalesce((to_jsonb(old) ->> 'is_example')::boolean, false))
     -- A super user's clean-up.
     and not (tg_op = 'DELETE' and tg_table_name in ('system_categories', 'placements', 'rhythm_people', 'rhythm_rituals') and is_platform_admin()) then
    if tg_op <> 'INSERT' and view_only_row(tg_table_name, to_jsonb(old)) then r := to_jsonb(old);
    elsif tg_op <> 'DELETE' and view_only_row(tg_table_name, to_jsonb(new)) then r := to_jsonb(new);
    end if;
    if r is not null or made then
      r := coalesce(r, to_jsonb(new));
      o := coalesce((r ->> 'org_id')::uuid,
        (select org_id from boards where id = (r ->> 'board_id')::uuid),
        (select org_id from iterations where id = (r ->> 'iteration_id')::uuid),
        (select org_id from items where id = (r ->> 'item_id')::uuid),
        (select org_id from rhythms where id = (r ->> 'rhythm_id')::uuid),
        (select org_id from rituals where id = (r ->> 'ritual_id')::uuid),
        (select org_id from proposals where id = (r ->> 'proposal_id')::uuid),
        (select i.org_id from sg_runs s join iterations i on i.id = s.iteration_id where s.id = (r ->> 'run_id')::uuid));
      if not feature_no_plan(o) and not coalesce(execute_held(o) and bundle_rank(effective_bundle(o)) < 3, false)
         and (execute_view(o) or practice_view(o)) then
        raise exception 'View only. This is switched off for your organization, and nothing was deleted. %', ask_line(o) using detail = tg_op || ' ' || tg_table_name;
      end if;
      raise exception 'View only. This is off on your plan, and nothing was deleted. The culture champion can change it in Admin, Plan and billing.' using detail = tg_op || ' ' || tg_table_name;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke execute on function view_only_guard() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['ritual_systems', 'behavior_rituals', 'ritual_filters'] loop
    execute format('drop trigger if exists view_only on %I', t);
    execute format('create trigger view_only before insert or update or delete on %I for each row execute function view_only_guard()', t);
  end loop;
end $$;

select pg_temp.patch('execute_guard()',
  $a$raise exception 'View only. This is switched off for your organization, and nothing was deleted. Ask Horizon Line to turn it on.';$a$,
  $a$raise exception 'View only. This is switched off for your organization, and nothing was deleted. %', ask_line(new.org_id);$a$);

select pg_temp.patch('archive_team(uuid, text, uuid)',
  $a$raise exception 'View only. This is switched off for your organization, and nothing was deleted. Ask Horizon Line to turn it on.';$a$,
  $a$if feature_no_plan(t.org_id) then raise exception 'View only. This is off on your plan, and nothing was deleted. The culture champion can change it in Admin, Plan and billing.'; end if;
    raise exception 'View only. This is switched off for your organization, and nothing was deleted. %', ask_line(t.org_id);$a$);

select pg_temp.patch('set_rollout(uuid, integer, text[], text)',
  $a$raise exception 'Practice is switched off for your organization. Ask Horizon Line to turn it on.';$a$,
  $a$if feature_no_plan(o) then raise exception 'There''s no plan right now. The culture champion can choose one in Admin, Plan and billing.'; end if;
    raise exception 'Practice is switched off for your organization. %', ask_line(o);$a$);

select pg_temp.patch('package_check(uuid, packages)',
  $a$raise exception '% needs Execute. Ask Horizon Line to turn it on.', p.name;$a$,
  $a$raise exception '% needs Execute. %', p.name, ask_line(o);$a$);

-- Joining, and carrying surveys over, leave a team that is view only alone.
select pg_temp.patch('accept_org_invite(text)',
  $a$and org_id = i.org_id and not archived) then$a$,
  $a$and org_id = i.org_id and not archived and not practice_view(i.org_id)) then$a$);
select pg_temp.patch('check_claim(uuid)',
  $a$if made is null then return 0; end if;$a$,
  $a$if made is null then return 0; end if;
  if practice_view(p_org) then return 0; end if;$a$);

-- What the screens need: whether Practice was switched off, and the rituals that are view only.
select pg_temp.patch('off_state(uuid)',
  $a$'practice_view', practice_view(o),$a$,
  $a$'practice_view', practice_view(o), 'practice_switched', coalesce(g.practice_off, false),
    'view_rituals', (select coalesce(jsonb_agg(x.id), '[]') from rituals x where x.org_id = o and ritual_view(x.id, to_jsonb(x))),$a$);
