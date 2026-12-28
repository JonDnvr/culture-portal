-- R11.23: features that are off stay in view with a way to turn them on, and
-- what was built before a downgrade stays readable but not changeable.
-- Safe to run twice.

/* ------------------------------------------------- the words people see */

CREATE OR REPLACE FUNCTION public.bundle_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k text; off text[];
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' then
    if tg_table_name = 'iterations' then
      if new.system_category_id is not distinct from old.system_category_id and new.ritual_id is not distinct from old.ritual_id
         and (new.status is not distinct from old.status or coalesce(new.status, '') not in ('live', 'open')) then return new; end if;
    elsif new.system_category_id is not distinct from old.system_category_id and (new.paused_at is not null or old.paused_at is null) then
      return new;
    end if;
  end if;
  off := bundle_off(new.org_id);
  select seeded_from into k from system_categories where id = new.system_category_id;
  -- A ritual run on its own carries the system it came with.
  if tg_table_name = 'iterations' then
    if new.system_category_id is null then
      select seeded_from into k from rituals where id = new.ritual_id and not ritual_always(filter, seeded_from);
    end if;
  end if;
  if k = any (off) and k <> 'culture_launch' then
    raise exception 'That comes with %the % plan. The culture champion can change it in Admin, Plan and billing.',
      case when k like 'culture\_%' then 'annual billing or ' else '' end, bundle_name(system_rank(k));
  end if;
  if tg_table_name = 'iterations' then
    if context_off(new.org_id) and exists (select 1 from rituals where id = new.ritual_id and filter = 'context_review') then
      raise exception 'Three-year context comes with the Complete plan.';
    end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.execute_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or not execute_held(new.org_id) then return new; end if;
  if tg_table_name = 'items' then
    if new.kind = 'commitment' then return new; end if;
  end if;
  raise exception 'That comes with the Execute plan. The culture champion can change it in Admin, Plan and billing.';
end $function$;

CREATE OR REPLACE FUNCTION public.package_check(o uuid, p packages)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if p.key = any (coalesce((select not_offered from rollouts where org_id = o), '{}')) then
    raise exception '% isn''t offered to your organization.', p.name;
  end if;
  if package_bundle(o, p) is not null then
    raise exception '% comes with the % plan. The culture champion can change it in Admin, Plan and billing.', p.name, package_bundle(o, p);
  end if;
  if p.needs_execute and not (select execute_enabled from organizations where id = o)
     and not coalesce((select trial_path from rollouts where org_id = o), false) then
    raise exception '% needs Execute. Ask Horizon Line to turn it on.', p.name;
  end if;
end $function$;

/* ------------------------------------------------- what is off, and asking */

-- A trial that ended with no plan, and a plan that ran out: only the culture
-- stays changeable. 'free' is an organization nothing has been billed to.
create or replace function feature_no_plan(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(access_status(o) in ('trial_ended', 'lapsed', 'ended'), false);
$$;
revoke execute on function feature_no_plan(uuid) from public, anon;
grant execute on function feature_no_plan(uuid) to authenticated, service_role;

create table if not exists feature_asks (
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null,
  asked_at timestamptz not null default now(),
  primary key (org_id, user_id, feature)
);
alter table feature_asks enable row level security;
revoke all on feature_asks from anon, authenticated;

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
    'status', access_status(o), 'no_plan', feature_no_plan(o), 'execute_view', execute_view(o), 'boards_locked', board_locked(o, null),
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

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check check (kind in
  ('mention', 'reply', 'activity', 'asked', 'idea_added', 'invite', 'final', 'dri', 'weekly', 'weekly_preview', 'recommend', 'miles_added', 'declined', 'feature_ask'));

-- One item in the champion's Inbox, once per person and feature each 7 days.
-- Marked digested: it sends no email.
create or replace function ask_feature(o uuid, p_feature text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare nm text; at timestamptz;
begin
  if not (coalesce(can_lead(o), false)) then raise exception 'Only leaders and admins ask for a feature.'; end if;
  nm := case p_feature
    when 'execute' then 'Execute' when 'standup' then 'Standup' when 'one_to_ones' then 'One-to-ones'
    when 'leadership_team' then 'Leadership Team Meeting' when 'same_page' then 'Same Page Meeting'
    when 'strategy' then 'Strategy Refresh' when 'annual_strategy' then 'Annual Strategy Refresh'
    when 'live' then 'Live and async sessions' when 'councils' then 'Councils' when 'thinking_time' then 'Thinking time'
    when 'brainstorm' then 'Brainstorm' when 'context' then 'Three-year context' when 'build' then 'Build your culture'
    when 'launch' then 'Launch your culture' when 'review' then 'Annual culture review' end;
  if nm is null then raise exception 'No such feature.'; end if;
  insert into feature_asks as a (org_id, user_id, feature) values (o, auth.uid(), p_feature)
    on conflict (org_id, user_id, feature) do update set asked_at = now() where a.asked_at <= now() - interval '7 days'
    returning a.asked_at into at;
  if at is null then
    return (select asked_at from feature_asks where org_id = o and user_id = auth.uid() and feature = p_feature);
  end if;
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text, digested_at)
  select o, m.user_id, 'feature_ask', 'feature:' || p_feature, o, auth.uid(),
         coalesce(member_name(o, auth.uid()), 'Someone') || ' asked you to turn on ' || nm, now()
    from memberships m where m.org_id = o and m.role = 'champion' and m.user_id is not null and m.user_id <> auth.uid();
  return at;
end $$;
revoke execute on function ask_feature(uuid, text) from public, anon;
grant execute on function ask_feature(uuid, text) to authenticated;

CREATE OR REPLACE FUNCTION public.inbox(p_org uuid, p_limit integer DEFAULT 60)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_member(p_org) then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  return jsonb_build_object(
    'unread', (select count(*) from notifications where user_id = auth.uid() and org_id = p_org and read_at is null and kind <> 'activity'),
    'items', coalesce((select jsonb_agg(q.x order by q.at desc) from (
      select jsonb_build_object('id', n.id, 'comment_id', n.comment_id, 'mine', n.actor_id = auth.uid(), 'kind', n.kind, 'record_kind', n.record_kind, 'record_id', n.record_id,
             'text', case when n.kind in ('weekly', 'weekly_preview', 'recommend', 'miles_added', 'feature_ask') then null else n.text end, 'at', n.created_at,
             'part', c.part, 'read', n.read_at is not null, 'name', member_name(p_org, n.actor_id),
             'title', case when n.kind in ('weekly', 'weekly_preview', 'recommend', 'miles_added', 'feature_ask') then n.text
                      else coalesce(record_label(n.record_kind, n.record_id) ->> 'title', miles_record(p_org, n.record_kind, n.record_id) ->> 'title') end) x, n.created_at at
        from notifications n left join record_comments c on c.id = n.comment_id
       where n.user_id = auth.uid() and n.org_id = p_org order by n.created_at desc limit greatest(1, least(p_limit, 200))) q), '[]'::jsonb));
end $function$;

/* ------------------------------------- view only: what was built before */

-- Execute is off and what was built stays: switched off under a plan, or no plan.
create or replace function execute_view(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(execute_held(o), false) or feature_no_plan(o);
$$;

-- A system's (or a lone ritual's) sessions and rhythms. With no plan, only the
-- culture's own stay changeable.
create or replace function session_view(o uuid, p_system uuid, p_ritual uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare k text; held boolean; f text; always boolean;
begin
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

create or replace function board_locked(o uuid, p_system uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select feature_no_plan(o) or board_off(o, p_system) is not null;
$$;

create or replace function item_view(p_item uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select i.kind not in ('commitment', 'notice') and execute_view(i.org_id) from items i where i.id = p_item), false);
$$;

create or replace function iteration_view(p_iteration uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare i iterations;
begin
  select * into i from iterations where id = p_iteration;
  if i.id is null then return false; end if;
  return session_view(i.org_id, i.system_category_id, i.ritual_id)
      or coalesce(i.about_kind = 'item' and item_view(i.about_id), false)
      or coalesce(i.about_kind in ('theme', 'measure') and execute_view(i.org_id), false);
end $$;

create or replace function rhythm_view(p_rhythm uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select session_view(org_id, system_category_id, null) from rhythms where id = p_rhythm), false);
$$;

-- What a comment or a proposal is on.
create or replace function record_view(o uuid, p_kind text, p_record uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return case p_kind
    when 'item' then item_view(p_record)
    when 'theme' then execute_view(o)
    when 'measure' then execute_view(o)
    when 'iteration' then iteration_view(p_record)
    when 'rhythm' then rhythm_view(p_record)
    when 'system' then session_view(o, p_record, null)
    else false end;
end $$;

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
      return session_view(o, (r ->> 'system_category_id')::uuid, null);
    when p_table in ('rhythm_answers', 'rhythm_rsvps') then
      return rhythm_view((r ->> 'rhythm_id')::uuid);
    -- A system's own setup, while it is off.
    when p_table = 'system_categories' then
      return session_view(o, (r ->> 'id')::uuid, null);
    when p_table = 'placements' then
      return session_view(o, (r ->> 'system_category_id')::uuid, null);
    when p_table in ('rhythm_people', 'rhythm_rituals') then
      return rhythm_view((r ->> 'rhythm_id')::uuid);
    when p_table = 'boards' then
      return board_locked(o, (r ->> 'system_id')::uuid);
    when p_table = 'board_prework' then
      return board_locked(o, null);
    else   -- the board tables, by board
      select * into b from boards where id = (r ->> 'board_id')::uuid;
      return b.id is not null and board_locked(b.org_id, b.system_id);
  end case;
end $$;

-- Refuses a signed-in person's change to a record that is view only. Left
-- alone: service jobs, a plan change being applied, what a delete or another
-- trigger carries along, and clearing example content.
create or replace function view_only_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and pg_trigger_depth() = 1
     and coalesce(current_setting('cp.rollout', true), '') <> 'on' and coalesce(current_setting('cp.seeding', true), '') <> 'on'
     and not (tg_op = 'DELETE' and coalesce((to_jsonb(old) ->> 'is_example')::boolean, false))
     -- A super user's clean-up.
     and not (tg_op = 'DELETE' and tg_table_name in ('system_categories', 'placements', 'rhythm_people', 'rhythm_rituals') and is_platform_admin()) then
    if (tg_op <> 'INSERT' and view_only_row(tg_table_name, to_jsonb(old)))
       or (tg_op <> 'DELETE' and view_only_row(tg_table_name, to_jsonb(new))) then
      raise exception 'View only. This is off on your plan, and nothing was deleted. The culture champion can change it in Admin, Plan and billing.' using detail = tg_op || ' ' || tg_table_name;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

do $$
declare t text;
begin
  -- Runs after bundle_guard and execute_guard, so theirs is the message on a new record.
  foreach t in array array['themes', 'initiatives', 'outcomes', 'items', 'item_attachments', 'item_events', 'item_weeks',
    'measures', 'measure_goals', 'measure_values', 'measure_entries', 'period_closures', 'period_versions',
    'record_comments', 'proposals', 'proposal_votes', 'iterations', 'iteration_attachments', 'session_answers', 'session_people',
    'session_ratings', 'session_highlights', 'council_notes', 'rhythms', 'rhythm_answers', 'rhythm_rsvps',
    'boards', 'board_cards', 'board_done', 'board_gaps', 'board_moves', 'board_notes', 'board_prework', 'board_sends',
    'board_sessions', 'board_values', 'board_votes', 'sg_runs', 'sg_answers', 'sg_marks', 'sg_people',
    'system_categories', 'placements', 'rhythm_people', 'rhythm_rituals'] loop
    execute format('drop trigger if exists view_only on %I', t);
    execute format('create trigger view_only before insert or update or delete on %I for each row execute function view_only_guard()', t);
  end loop;
  foreach t in array array['execute_view(uuid)', 'session_view(uuid, uuid, uuid)', 'board_locked(uuid, uuid)', 'item_view(uuid)',
    'iteration_view(uuid)', 'rhythm_view(uuid)', 'record_view(uuid, text, uuid)', 'view_only_row(text, jsonb)', 'view_only_guard()'] loop
    execute 'revoke execute on function ' || t || ' from public, anon, authenticated';
  end loop;
end $$;

CREATE OR REPLACE FUNCTION public.current_version(p_org uuid, p_scope text, p_kind text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v uuid; last_end date; fs date;
begin
  select id into v from period_versions where org_id = p_org and scope = p_scope and kind = p_kind and status = 'current';
  if v is not null then return v; end if;
  -- Reading a view-only Execute starts no new period.
  if auth.uid() is not null and execute_view(p_org) then return null; end if;
  select max(ends_on) into last_end from period_versions where org_id = p_org and scope = p_scope and kind = p_kind and status = 'closed';
  fs := fiscal_start(p_org, p_kind, coalesce(last_end + 1, portal_today()));
  insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on)
  values (p_org, p_scope, p_kind, 'current', fs, coalesce(last_end + 1, fs))
  on conflict do nothing
  returning id into v;
  if v is null then
    select id into v from period_versions where org_id = p_org and scope = p_scope and kind = p_kind and status = 'current';
  end if;
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.archive_team(p_team uuid, p_move text DEFAULT 'keep'::text, p_to uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t teams; n int := 0;
begin
  -- Archiving a team moves its work, view only or not.
  perform set_config('cp.rollout', 'on', true);
  select * into t from teams where id = p_team;
  if not found then raise exception 'No such team.'; end if;
  if not (can_edit(t.org_id) or t.created_by = auth.uid()) then
    raise exception 'Only whoever started the team, or an admin, can archive it.';
  end if;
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
end $function$;

/* ------------------------------------- deleting what has view-only history */

-- A delete carries sessions, answers and rhythms with it, past the guard above.
create or replace function keep_past() returns trigger
language plpgsql security definer set search_path = public as $$
declare past boolean;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 or is_platform_admin()
     or coalesce(current_setting('cp.rollout', true), '') = 'on' or coalesce(current_setting('cp.seeding', true), '') = 'on' then
    return old;
  end if;
  if tg_table_name = 'rituals' then
    past := exists (select 1 from iterations i where i.ritual_id = old.id and view_only_row('iterations', to_jsonb(i)))
         or exists (select 1 from session_answers a where a.ritual_id = old.id and iteration_view(a.iteration_id))
         or exists (select 1 from rhythm_answers a where a.ritual_id = old.id and rhythm_view(a.rhythm_id));
  else
    past := exists (select 1 from iterations i where i.system_category_id = old.id and view_only_row('iterations', to_jsonb(i)))
         or exists (select 1 from rhythms r where r.system_category_id = old.id and rhythm_view(r.id));
  end if;
  if past then
    -- Archiving is offered only where it works: a ritual that isn't the weekly one or held with its system.
    if tg_table_name = 'rituals' and not coalesce((to_jsonb(old) ->> 'applies_to_all')::boolean, false)
       and not coalesce((to_jsonb(old) ->> 'held_by_package')::boolean, false) then
      raise exception 'This has past sessions that are view only. Archive it instead.';
    end if;
    raise exception 'This has past sessions that are view only, so it can''t be deleted.';
  end if;
  return old;
end $$;
revoke execute on function keep_past() from public, anon, authenticated;
drop trigger if exists keep_past on rituals;
create trigger keep_past before delete on rituals for each row execute function keep_past();
drop trigger if exists keep_past on system_categories;
create trigger keep_past before delete on system_categories for each row execute function keep_past();

/* ------------------------------------------------- one screen on Essentials */

-- The Annual Strategy Refresh comes with Complete; the quarterly one stays in Execute.
create or replace function system_rank(k text)
returns int language sql immutable set search_path = public as $$
  select case
    when k in ('standup', 'light_check_in', 'pact', 'thinking_time') then 2
    when k in ('leadership_team', 'strategy_refresh') then 3
    when k in ('strategy_annual', 'leadership_council', 'team_council', 'brainstorm', 'same_page', 'culture_gather', 'culture_refine', 'culture_launch', 'culture_refresh') then 4
    else 1 end;
$$;

-- Essentials runs sessions on one screen. A trial, a plan from before plans and
-- a free override keep every way.
create or replace function live_off(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(b.bundle_override, case when access_status(o) not in ('trial', 'override') then b.bundle end) = 'practice'
                     from org_billing b where b.org_id = o), false);
$$;
revoke execute on function live_off(uuid) from public, anon, authenticated;
grant execute on function live_off(uuid) to service_role;

-- Only starting is refused: a session already under way is joined, answered and closed.
create or replace function live_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if auth.uid() is null or pg_trigger_depth() > 1
     or coalesce(current_setting('cp.rollout', true), '') = 'on' or coalesce(current_setting('cp.seeding', true), '') = 'on' then
    return new;
  end if;
  if new.status not in ('live', 'open') or coalesce(new.live_here, false) then return new; end if;
  if tg_op = 'UPDATE' then
    if old.status in ('live', 'open') and not coalesce(old.live_here, false) then return new; end if;
  end if;
  if not live_off(new.org_id) then return new; end if;
  -- A round of proposals on one record is not a session.
  if new.about_id is not null and new.system_category_id is null and new.rhythm_id is null then return new; end if;
  -- A run inside a session already under way.
  if exists (select 1 from iterations p where p.id = new.parent_id and p.org_id = new.org_id and p.status in ('live', 'open')) then return new; end if;
  -- Build and Launch your culture need everyone in the session, so where they are on they keep every way.
  select s.seeded_from into k from system_categories s
   where s.org_id = new.org_id and s.id = coalesce(new.system_category_id,
     (select system_category_id from rhythms where id = new.rhythm_id),
     nullif(new.live_blocks -> 0 ->> 'system_id', '')::uuid);
  if k like 'culture\_%' and not k = any (systems_off(new.org_id)) then return new; end if;
  -- One of their rituals run on its own, with a year of the plan.
  if k is null and annual_plan(new.org_id) and exists (select 1 from rituals where id = new.ritual_id and seeded_from like 'culture%') then return new; end if;
  raise exception 'Live and async sessions come with the Practice plan. Run It Here works on yours. The culture champion can change it in Admin, Plan and billing.';
end $$;
revoke execute on function live_guard() from public, anon, authenticated;
drop trigger if exists zz_live_guard on iterations;
create trigger zz_live_guard before insert or update on iterations for each row execute function live_guard();
