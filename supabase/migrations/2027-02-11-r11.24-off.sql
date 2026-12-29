-- R11.24: a switch turned off keeps what was there, view only; Packages belongs
-- to admins. Safe to run twice.

/* ------------------------------------------- 1. the two switches, view only */

-- Execute is off and what was built stays: by plan, by no plan, or by the switch.
create or replace function execute_view(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(execute_held(o), false) or feature_no_plan(o)
      or exists (select 1 from organizations where id = o and not coalesce(execute_enabled, false));
$$;

-- Practice (Teams, Calendar, Playbook, and Rhythms) is switched off.
create or replace function practice_view(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from organizations where id = o and not coalesce(rhythms_enabled, false));
$$;

-- The weekly practice and the culture's own rituals stay changeable without Practice.
create or replace function ritual_kept(p_ritual uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(applies_to_all, false) or ritual_always(filter, seeded_from) from rituals where id = p_ritual), false);
$$;

create or replace function session_view(o uuid, p_system uuid, p_ritual uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare k text; held boolean; f text; always boolean;
begin
  if practice_view(o) and (p_system is not null or (p_ritual is not null and not ritual_kept(p_ritual))) then
    return true;
  end if;
  if p_system is not null then
    select seeded_from, held_by_package into k, held from system_categories where id = p_system;
  end if;
  if p_ritual is not null then
    select filter, ritual_always(filter, seeded_from) into f, always from rituals where id = p_ritual;
    if p_system is null and not coalesce(always, true) then
      select seeded_from, held_by_package into k, held from rituals where id = p_ritual;
    end if;
  end if;
  if feature_no_plan(o) then
    return coalesce(system_rank(k) > 1, false) or coalesce(f in ('workshop_board', 'small_groups', 'context_review'), false);
  end if;
  return coalesce(held, false) or coalesce(k = any (bundle_off(o)), false)
      or coalesce(f = 'context_review' and context_off(o), false);
end $$;

create or replace function rhythm_view(p_rhythm uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select practice_view(org_id) or session_view(org_id, system_category_id, null) from rhythms where id = p_rhythm), false);
$$;

create or replace function view_only_row(p_table text, r jsonb) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare o uuid := (r ->> 'org_id')::uuid; b boards;
begin
  case
    when p_table in ('themes', 'initiatives', 'outcomes', 'measures', 'measure_goals', 'measure_values', 'measure_entries', 'period_closures', 'period_versions') then
      return execute_view(o);
    when p_table = 'items' then
      return r ->> 'kind' not in ('commitment', 'notice') and execute_view(o);
    when p_table in ('item_attachments', 'item_events', 'item_weeks') then
      return item_view((r ->> 'item_id')::uuid);
    when p_table in ('record_comments', 'proposals') then
      return record_view(o, r ->> 'kind', (r ->> 'record_id')::uuid);
    when p_table = 'proposal_votes' then
      return coalesce((select record_view(p.org_id, p.kind, p.record_id) from proposals p where p.id = (r ->> 'proposal_id')::uuid), false);
    when p_table = 'iterations' then
      return session_view(o, (r ->> 'system_category_id')::uuid, (r ->> 'ritual_id')::uuid)
          or coalesce(r ->> 'about_kind' = 'item' and item_view((r ->> 'about_id')::uuid), false)
          or coalesce(r ->> 'about_kind' in ('theme', 'measure') and execute_view(o), false);
    when p_table in ('iteration_attachments', 'session_answers', 'session_people', 'session_ratings', 'session_highlights', 'council_notes', 'sg_runs') then
      return iteration_view((r ->> 'iteration_id')::uuid);
    when p_table in ('sg_answers', 'sg_marks', 'sg_people') then
      return coalesce((select iteration_view(x.iteration_id) from sg_runs x where x.id = (r ->> 'run_id')::uuid), false);
    when p_table = 'rhythms' then
      return practice_view(o) or session_view(o, (r ->> 'system_category_id')::uuid, null);
    when p_table in ('rhythm_answers', 'rhythm_rsvps', 'rhythm_people', 'rhythm_rituals') then
      return rhythm_view((r ->> 'rhythm_id')::uuid);
    when p_table in ('teams', 'team_members', 'team_join_requests') then
      return practice_view(o);
    when p_table = 'rituals' then
      return practice_view(o) and not (coalesce((r ->> 'applies_to_all')::boolean, false) or ritual_always(r ->> 'filter', r ->> 'seeded_from'));
    -- A system's own setup, while it is off.
    when p_table = 'system_categories' then
      return session_view(o, (r ->> 'id')::uuid, null);
    when p_table = 'placements' then
      return session_view(o, (r ->> 'system_category_id')::uuid, null);
    when p_table = 'boards' then
      return practice_view(o) or board_locked(o, (r ->> 'system_id')::uuid);
    when p_table = 'board_prework' then
      return practice_view(o) or board_locked(o, null);
    else   -- the board tables, by board
      select * into b from boards where id = (r ->> 'board_id')::uuid;
      return b.id is not null and (practice_view(b.org_id) or board_locked(b.org_id, b.system_id));
  end case;
end $$;

-- As R11.23, and a switch names who can turn it back on. Making a system while
-- Practice is off is refused even from the functions that seed.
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
        (select org_id from proposals where id = (r ->> 'proposal_id')::uuid),
        (select i.org_id from sg_runs s join iterations i on i.id = s.iteration_id where s.id = (r ->> 'run_id')::uuid));
      if not feature_no_plan(o) and not coalesce(execute_held(o) and bundle_rank(effective_bundle(o)) < 3, false) and (execute_view(o) or practice_view(o)) then
        raise exception 'View only. This is switched off for your organization, and nothing was deleted. Ask Horizon Line to turn it on.' using detail = tg_op || ' ' || tg_table_name;
      end if;
      raise exception 'View only. This is off on your plan, and nothing was deleted. The culture champion can change it in Admin, Plan and billing.' using detail = tg_op || ' ' || tg_table_name;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

-- A new Execute record on a plan or switch without it. Notices are team news, not Execute.
create or replace function execute_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not execute_held(new.org_id) then return new; end if;
  if tg_table_name = 'items' then
    if new.kind in ('commitment', 'notice') then return new; end if;
  end if;
  if coalesce(bundle_rank(effective_bundle(new.org_id)) >= 3, false) and not feature_no_plan(new.org_id) then
    raise exception 'View only. This is switched off for your organization, and nothing was deleted. Ask Horizon Line to turn it on.';
  end if;
  raise exception 'That comes with the Execute plan. The culture champion can change it in Admin, Plan and billing.';
end $$;
revoke execute on function execute_guard() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['teams', 'team_members', 'team_join_requests', 'rituals'] loop
    execute format('drop trigger if exists view_only on %I', t);
    execute format('create trigger view_only before insert or update or delete on %I for each row execute function view_only_guard()', t);
  end loop;
  foreach t in array array['execute_view(uuid)', 'practice_view(uuid)', 'ritual_kept(uuid)', 'session_view(uuid, uuid, uuid)',
    'rhythm_view(uuid)', 'view_only_row(text, jsonb)', 'view_only_guard()'] loop
    execute 'revoke execute on function ' || t || ' from public, anon, authenticated';
  end loop;
end $$;

create or replace function off_state(o uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b org_billing; g organizations; r rollouts;
begin
  if not (coalesce(is_member(o), false) or is_platform_admin()) then
    raise exception 'Not a member of this organization.';
  end if;
  select * into b from org_billing where org_id = o;
  select * into g from organizations where id = o;
  select * into r from rollouts where org_id = o;
  return jsonb_build_object(
    'status', access_status(o), 'no_plan', feature_no_plan(o), 'execute_view', execute_view(o), 'boards_locked', practice_view(o) or board_locked(o, null),
    'practice_view', practice_view(o),
    -- Off by a super user's switch, not by the plan: only Horizon Line turns it back on.
    'execute_switched', not coalesce(g.execute_enabled, false) and not coalesce(execute_held(o) and bundle_rank(effective_bundle(o)) < 3, false) and not feature_no_plan(o),
    'view_systems', (select coalesce(jsonb_agg(c.id), '[]') from system_categories c where c.org_id = o and session_view(o, c.id, null)), 'annual', coalesce(annual_plan(o), false),
    'systems_off', to_jsonb(systems_off(o)), 'bundle_off', to_jsonb(bundle_off(o)),
    'live_off', live_off(o), 'context_off', context_off(o), 'execute_off', execute_held(o) or not coalesce(g.execute_enabled, false),
    'launch_held', launch_held(o), 'trial_path', coalesce(r.trial_path, false),
    'bundle', b.bundle, 'legacy', coalesce(b.legacy, false), 'effective', effective_bundle(o),
    'cycle', g.billing_cycle, 'people', billable_people(o),
    'offer', bundle_prices(o, false) - 'credit_multiplier', 'prices', bundle_prices(o) - 'credit_multiplier',
    -- What a super user has said this organization does not get.
    'not_offered', to_jsonb(coalesce(r.not_offered, array(select key from packages where starts_off))),
    'refused', (select coalesce(jsonb_agg(key), '[]') from jsonb_each_text(coalesce(b.features, '{}')) where value = 'false'),
    'stage', coalesce(r.stage, 4),
    'addons', to_jsonb(coalesce(r.addons, array(select key from packages where kind = 'addon' and not starts_off order by position))),
    'asked', (select coalesce(jsonb_object_agg(feature, asked_at), '{}') from feature_asks
               where org_id = o and user_id = auth.uid() and asked_at > now() - interval '7 days'));
end $$;
revoke execute on function off_state(uuid) from public, anon;
grant execute on function off_state(uuid) to authenticated;

-- Archiving moves a team's work past the guard, so it asks first.
create or replace function archive_team(p_team uuid, p_move text default 'keep', p_to uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare t teams; n int := 0;
begin
  select * into t from teams where id = p_team;
  if not found then raise exception 'No such team.'; end if;
  if not (can_edit(t.org_id) or t.created_by = auth.uid()) then
    raise exception 'Only whoever started the team, or an admin, can archive it.';
  end if;
  if practice_view(t.org_id) then
    raise exception 'View only. This is switched off for your organization, and nothing was deleted. Ask Horizon Line to turn it on.';
  end if;
  -- Archiving a team moves its work, view only or not.
  perform set_config('cp.rollout', 'on', true);
  if p_move = 'org' then
    update items set level = 'org', team_id = null
     where team_id = p_team and kind <> 'notice' and state not in ('done','cancelled','dropped','solved','carried') and not archived;
    get diagnostics n = row_count;
  elsif p_move = 'team' then
    if p_to is null or not exists (select 1 from teams x where x.id = p_to and x.org_id = t.org_id and not x.archived) then
      raise exception 'Pick the team the items go to.';
    end if;
    update items set team_id = p_to
     where team_id = p_team and kind <> 'notice' and state not in ('done','cancelled','dropped','solved','carried') and not archived;
    get diagnostics n = row_count;
  end if;
  update teams set archived = true, archived_at = now() where id = p_team;
  return n;
end $$;
revoke execute on function archive_team(uuid, text, uuid) from public, anon;
grant execute on function archive_team(uuid, text, uuid) to authenticated;
