-- R11.16: the 30-day trial has everything except Launch your culture. Runs after
-- r11.15. Safe to run twice. Nothing is deleted, and no organization already
-- here changes, trials already running included: only one made from now on is
-- marked trial_path.

-- On rollouts, which nobody signed in can write.
alter table rollouts add column if not exists trial_path boolean not null default false;

-- 1. What an organization on this path may not do yet ---------------------

-- Launch your culture comes with a subscription: an invoiced arrangement, or a
-- paid period, its 7 days of grace included. A card on file during the trial,
-- or an extended trial, is not one yet.
create or replace function launch_held(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from rollouts where org_id = o and trial_path)
     and not exists (select 1 from organizations g where g.id = o and (
           (g.override_kind = 'invoiced' and g.override_until >= portal_today())
        or (coalesce(g.plan, 'free') <> 'free'
            and g.paid_through + case when coalesce(g.cancel_at_period_end, false) then 0 else 7 end >= portal_today())));
$$;
revoke execute on function launch_held(uuid) from public, anon, authenticated;

-- Refused for a signed-in person: a session of Launch (on its system, or one of
-- its own rituals anywhere), its small groups, a rhythm for it, and relabelling
-- it as something else. Session invite and Wrap-up are everyone's.
create or replace function launch_ritual(p_ritual uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from rituals r where r.id = p_ritual and r.seeded_from = 'culture_launch' and not ritual_always(r.filter, r.seeded_from));
$$;
revoke execute on function launch_ritual(uuid) from public, anon, authenticated;

create or replace function launch_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare hit boolean := false;
begin
  if auth.uid() is null or not launch_held(new.org_id) then return new; end if;
  if tg_table_name = 'iterations' then
    if tg_op = 'UPDATE' then
      if new.system_category_id is not distinct from old.system_category_id and new.ritual_id is not distinct from old.ritual_id
         and (new.status is not distinct from old.status or coalesce(new.status, '') not in ('live', 'open')) then return new; end if;
    end if;
    hit := launch_ritual(new.ritual_id) or exists (select 1 from system_categories where id = new.system_category_id and seeded_from = 'culture_launch');
  elsif tg_table_name = 'rhythms' then
    if tg_op = 'UPDATE' then
      if new.system_category_id is not distinct from old.system_category_id and (new.paused_at is not null or old.paused_at is null) then return new; end if;
    end if;
    hit := exists (select 1 from system_categories where id = new.system_category_id and seeded_from = 'culture_launch');
  elsif tg_table_name = 'sg_runs' then
    hit := launch_ritual(new.ritual_id);
  else
    hit := old.seeded_from = 'culture_launch' and new.seeded_from is distinct from old.seeded_from;
  end if;
  if hit then raise exception 'Launch your culture is included when you subscribe.'; end if;
  return new;
end $$;
revoke execute on function launch_guard() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['iterations', 'rhythms', 'sg_runs', 'system_categories', 'rituals'] loop
    execute format('drop trigger if exists launch_guard on %I', t);
    execute format('create trigger launch_guard before %s on %I for each row execute function launch_guard()',
      case when t in ('system_categories', 'rituals') then 'update' else 'insert or update' end, t);
  end loop;
end $$;

-- 2. A new trial ----------------------------------------------------------

-- As R11.12 left it, and a new organization on a trial: stage 1 with Build your
-- culture (and Brainstorm, which it needs) on, everything else there to turn on.
create or replace function seed_r9_systems(o uuid) returns void language plpgsql security definer set search_path = public as $$
declare k text; was text := coalesce(current_setting('cp.seeding', true), '');
  fresh boolean := not exists (select 1 from system_categories where org_id = o and seeded_from is not null);
  trial boolean := fresh and coalesce(access_status(o) = 'trial', false) and not exists (select 1 from rollouts where org_id = o);
begin
  foreach k in array array['leadership_team','standup','pact','leadership_council','team_council','strategy_refresh','strategy_annual','same_page','light_check_in','thinking_time'] loop
    perform seed_system(o, k);
  end loop;
  perform seed_highlights(o);
  perform set_config('cp.seeding', 'on', true);
  perform seed_ritual(o, 'attendance', 'attendance_log');
  perform set_config('cp.seeding', was, true);
  if trial then
    insert into rollouts (org_id, stage, addons, not_offered, trial_path) values (o, 1, '{brainstorm,define_culture}', '{}', true);
    update organizations set rhythms_enabled = true where id = o;
    foreach k in array array['brainstorm','culture_gather','culture_refine','culture_launch','culture_refresh'] loop
      perform seed_system(o, k);
    end loop;
  elsif fresh then
    insert into rollouts (org_id) values (o) on conflict (org_id) do nothing;
  end if;
  perform apply_rollout(o);
end $$;
revoke execute on function seed_r9_systems(uuid) from public, anon, authenticated;
grant execute on function seed_r9_systems(uuid) to service_role;

-- 3. What needs Execute ---------------------------------------------------

-- On this path Execute is there to take: turning on a package that needs it
-- turns it on, as Practice already does.
create or replace function package_check(o uuid, p packages)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p.key = any (coalesce((select not_offered from rollouts where org_id = o), '{}')) then
    raise exception '% isn''t offered to your organization.', p.name;
  end if;
  if p.needs_execute and not (select execute_enabled from organizations where id = o)
     and not coalesce((select trial_path from rollouts where org_id = o), false) then
    raise exception '% needs Execute. Ask Horizon Line to turn it on.', p.name;
  end if;
end $$;
revoke execute on function package_check(uuid, packages) from public, anon, authenticated;

create or replace function organizations_guard_switch()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Direct SQL (no signed-in user) is the platform's own; anyone signed in must be the super user.
  if auth.uid() is not null and not is_platform_admin() then
    if new.execute_enabled is distinct from old.execute_enabled and coalesce(current_setting('cp.rollout', true), '') <> 'on' then
      new.execute_enabled := old.execute_enabled;
    end if;
    if new.rhythms_enabled is distinct from old.rhythms_enabled and coalesce(current_setting('cp.rollout', true), '') <> 'on' then
      new.rhythms_enabled := old.rhythms_enabled;
    end if;
    if new.rhythm_emails_enabled is distinct from old.rhythm_emails_enabled then new.rhythm_emails_enabled := old.rhythm_emails_enabled; end if;
  end if;
  return new;
end $$;

create or replace function set_rollout(o uuid, p_stage int default null, p_addons text[] default null, p_pace text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r rollouts; st int; ad text[]; p packages; k text; added boolean := false; execute_too boolean := false; was text;
begin
  if not can_roll_out(o) then raise exception 'Only leaders, champions and admins change packages.'; end if;
  r := rollout_row(o);
  st := coalesce(p_stage, r.stage);
  ad := array(select key from packages where kind = 'addon' and key = any (coalesce(p_addons, r.addons)) order by position);
  ad := addons_fit(r.addons, ad);
  ad := array(select key from packages where kind = 'addon' and key = any (ad) order by position);
  if st not between 1 and 4 then raise exception 'There are four stages.'; end if;
  for p in select * from packages
            where (kind = 'level' and level > r.stage and level <= st) or (kind = 'addon' and key = any (ad) and not (key = any (r.addons)))
            order by position
  loop
    perform package_check(o, p);
    added := true;
    execute_too := execute_too or p.needs_execute;
  end loop;

  update rollouts set stage = st, addons = ad, pace = coalesce(p_pace, pace),
         stage_since = case when st <> r.stage then now() else stage_since end,
         snoozed_until = case when st <> r.stage then null else snoozed_until end,
         changed_by = auth.uid(), changed_at = now()
   where org_id = o;
  if st <> r.stage or not (ad <@ r.addons and r.addons <@ ad) then
    insert into rollout_events (org_id, by, from_stage, to_stage, from_addons, to_addons)
    values (o, auth.uid(), r.stage, st, r.addons, ad);
  end if;

  was := coalesce(current_setting('cp.rollout', true), '');
  perform set_config('cp.rollout', 'on', true);
  if (st > r.stage and st >= 2) or exists (select 1 from unnest(ad) a where not (a = any (r.addons))) then
    update organizations set rhythms_enabled = true where id = o and not rhythms_enabled;
  end if;
  if execute_too and r.trial_path then
    update organizations set execute_enabled = true where id = o and not execute_enabled;
  end if;
  perform set_config('cp.rollout', was, true);
  perform apply_rollout(o);
  -- A system of a newly added package that was never here is made now.
  if added then
    foreach k in array package_systems(st, ad) loop
      continue when k = any (package_systems(r.stage, r.addons));
      continue when exists (select 1 from system_categories where org_id = o and seeded_from = k);
      perform seed_system(o, k);
    end loop;
  end if;
end $$;
revoke execute on function set_rollout(uuid, int, text[], text) from public, anon;
grant execute on function set_rollout(uuid, int, text[], text) to authenticated, service_role;

create or replace function rollout_status(o uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare r rollouts; ex boolean; weeks int; needed int; nxt packages;
begin
  if not (coalesce(is_member(o), false) or is_platform_admin() or auth.role() = 'service_role') then
    raise exception 'Not a member of this organization.';
  end if;
  select * into r from rollouts where org_id = o;
  if r.org_id is null then
    r.stage := 4; r.pace := 'steady'; r.not_offered := array(select key from packages where starts_off order by position);
    r.addons := array(select key from packages where kind = 'addon' and not starts_off order by position);
  end if;
  select execute_enabled or coalesce(r.trial_path, false) into ex from organizations where id = o;
  weeks := rollout_weeks(o);
  needed := pace_weeks(r.pace);
  select * into nxt from packages where kind = 'level' and level = r.stage + 1;
  return json_build_object(
    'stage', r.stage, 'addons', r.addons, 'pace', r.pace, 'weeks', weeks, 'needed', needed,
    'launch_held', launch_held(o),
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

-- 4. The first 30 days ----------------------------------------------------

-- What the screens need to know: whether Launch is held, and for the champion
-- of a trial on this path, how far they have got. Read from what was done;
-- example content never counts. The guide is null once closed.
create or replace function trial_state(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g organizations; d int; done jsonb; drafts int;
begin
  if not (coalesce(is_member(o), false) or is_platform_admin()) then
    raise exception 'Not a member of this organization.';
  end if;
  select * into g from organizations where id = o;
  if not exists (select 1 from rollouts where org_id = o and trial_path)
     or access_status(o) is distinct from 'trial'
     or not exists (select 1 from memberships where org_id = o and user_id = auth.uid() and role = 'champion')
     or exists (select 1 from notice_dismissals where user_id = auth.uid() and key = 'trialguide:' || o) then
    return jsonb_build_object('launch_held', launch_held(o), 'guide', null);
  end if;
  d := greatest(1, least(30, 30 - (g.trial_ends_at - portal_today())));
  -- Sessions that happened: not an example, a draft, or still running.
  with ran as (
    select i.ritual_id, s.seeded_from
      from iterations i left join system_categories s on s.id = i.system_category_id
     where i.org_id = o and not i.is_draft and not i.archived and not coalesce(i.is_example, false)
       and coalesce(i.status, '') not in ('live', 'open') and i.held_at <= now())
  select jsonb_build_object(
    'check', exists (select 1 from check_surveys where org_id = o and kind = 'team')
          or exists (select 1 from check_results where user_id = auth.uid() and kind = 'team'),
    'gather', exists (select 1 from ran where seeded_from = 'culture_gather'),
    'refine', exists (select 1 from behaviors where org_id = o and not coalesce(is_example, false) and not is_draft and not coalesce(archived, false)),
    'practice', exists (select 1 from ran join rituals r on r.id = ran.ritual_id where r.applies_to_all),
    'plan', g.billing_cycle is not null)
    into done;
  select count(*)::int into drafts from behaviors where org_id = o and is_draft and not coalesce(archived, false);
  return jsonb_build_object('launch_held', launch_held(o), 'guide', done || jsonb_build_object(
    'day', d, 'week', least(4, (d - 1) / 7 + 1), 'ends', g.trial_ends_at, 'drafts', drafts,
    'behavior', (select id from behaviors where org_id = o and not coalesce(is_example, false) and not is_draft and not coalesce(archived, false) order by number limit 1)));
end $$;
revoke execute on function trial_state(uuid) from public, anon;
grant execute on function trial_state(uuid) to authenticated;

notify pgrst, 'reload schema';
