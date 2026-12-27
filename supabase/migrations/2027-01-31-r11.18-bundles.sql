-- R11.18: four bundles, chosen at subscription; a price per person past 75;
-- extra Miles credits. Runs after r11.17. Safe to run twice. Nothing is
-- deleted: what a bundle leaves out is held the way packages hold it, and
-- comes back on upgrade.
--
-- Organizations already here are marked legacy and change nothing (price,
-- features, headcount, Miles) until they choose a bundle. The one change for
-- everyone: an ended trial or lapsed plan has no Miles allowance.

-- 1. Tables (no foreign keys, so no new paths for Supabase embeds) ----------

do $$ begin
  if to_regclass('public.org_billing') is null then
    create table org_billing (
      org_id          uuid primary key,
      legacy          boolean not null default false,
      bundle          text check (bundle in ('practice', 'rhythm', 'execute', 'complete')),
      bundle_override text check (bundle_override in ('practice', 'rhythm', 'execute', 'complete')),
      pending_bundle  text,
      pending_cycle   text,
      pending_on      date,
      pending_prices  jsonb,
      prices          jsonb not null default '{}',   -- the super user's, for this organization
      locked_prices   jsonb not null default '{}',   -- what was in force when they subscribed
      features        jsonb not null default '{}',   -- {package key: true or false}
      miles_allowance numeric,
      approved_people int not null default 0,        -- how many people the champion agreed to pay for
      billed_people   int,                           -- how many Stripe was last told
      credit_used_usd numeric not null default 0,
      applied_rank    int,
      applied_annual  boolean,
      was_execute     boolean,                       -- the switches before a bundle set them
      was_rhythms     boolean
    );
    insert into org_billing (org_id, legacy) select id, true from organizations;
  end if;
end $$;
alter table org_billing enable row level security;
revoke all on org_billing from public, anon, authenticated;
grant select on org_billing to authenticated;
grant all on org_billing to service_role;
drop policy if exists "read your billing" on org_billing;
create policy "read your billing" on org_billing for select using (is_platform_admin());

create table if not exists billing_changes (
  id     bigint generated always as identity primary key,
  at     timestamptz not null default now(),
  by     uuid,
  org_id uuid,
  what   text not null,
  was    jsonb,
  now_   jsonb
);
alter table billing_changes enable row level security;
revoke all on billing_changes from public, anon, authenticated;
grant select on billing_changes to authenticated;
grant all on billing_changes to service_role;
drop policy if exists "super user reads changes" on billing_changes;
create policy "super user reads changes" on billing_changes for select using (is_platform_admin());

create table if not exists miles_purchases (
  id             text primary key,            -- the Stripe Checkout session: once per payment
  org_id         uuid not null,
  pack_usd       numeric not null,
  paid_usd       numeric not null,
  multiplier     numeric not null,
  credit_usd     numeric not null,            -- usage at our cost
  rates          jsonb not null default '[]', -- ai_prices in force when ordered
  payment_intent text,
  reversed_usd   numeric not null default 0,
  disputed       boolean not null default false,
  created_at     timestamptz not null default now()
);
create index if not exists miles_purchases_org on miles_purchases (org_id);
create index if not exists miles_purchases_intent on miles_purchases (payment_intent);
alter table miles_purchases enable row level security;
revoke all on miles_purchases from public, anon, authenticated;
grant select on miles_purchases to authenticated;
grant all on miles_purchases to service_role;
drop policy if exists "super user reads purchases" on miles_purchases;
create policy "super user reads purchases" on miles_purchases for select using (is_platform_admin());

-- Stripe delivers more than once; each event is handled once.
create table if not exists stripe_events (id text primary key, at timestamptz not null default now());
alter table stripe_events enable row level security;
revoke all on stripe_events from public, anon, authenticated;
grant all on stripe_events to service_role;

alter table ai_runs add column if not exists credit_usd numeric not null default 0;

alter table platform_settings add column if not exists bundles jsonb;
update platform_settings set bundles = '{
  "practice": {"small_monthly": 15, "large_monthly": 49,  "small_yearly": 150, "large_yearly": 490},
  "rhythm":   {"small_monthly": 29, "large_monthly": 99,  "small_yearly": 290, "large_yearly": 990},
  "execute":  {"small_monthly": 69, "large_monthly": 199, "small_yearly": 690, "large_yearly": 1990},
  "complete": {"small_monthly": 99, "large_monthly": 299, "small_yearly": 990, "large_yearly": 2990},
  "extra_monthly": 3, "extra_yearly": 30, "included": 75, "credit_multiplier": 2
}'::jsonb where id = 1 and bundles is null;

-- Miles, a month, in dollars of our provider cost. A trial keeps $5; 'free'
-- (an ended trial or lapsed plan) has none.
insert into ai_plan_limits (plan, monthly_allowance_usd) values
  ('practice', 1.50), ('rhythm', 3), ('execute', 6), ('complete', 10), ('trial', 5)
on conflict (plan) do nothing;
update ai_plan_limits set monthly_allowance_usd = 0 where plan = 'free' and monthly_allowance_usd = 3;

-- 2. What a bundle includes ---------------------------------------------------

create or replace function bundle_rank(b text)
returns int language sql immutable set search_path = public as $$
  select case b when 'practice' then 1 when 'rhythm' then 2 when 'execute' then 3 when 'complete' then 4 end;
$$;

create or replace function bundle_name(r int)
returns text language sql immutable set search_path = public as $$
  select (array['Practice', 'Rhythm', 'Execute', 'Complete'])[r];
$$;

-- The lowest bundle that has a system; culture's own also come with a year.
create or replace function system_rank(k text)
returns int language sql immutable set search_path = public as $$
  select case
    when k in ('standup', 'light_check_in', 'pact', 'thinking_time') then 2
    when k in ('leadership_team', 'strategy_refresh', 'strategy_annual') then 3
    when k in ('leadership_council', 'team_council', 'brainstorm', 'same_page', 'culture_gather', 'culture_refine', 'culture_launch', 'culture_refresh') then 4
    else 1 end;
$$;

-- The bundle that sets features today. A trial has everything, whatever was
-- picked; the super user's choice wins over Stripe's.
create or replace function effective_bundle(o uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(b.bundle_override, case when access_status(o) is distinct from 'trial' then b.bundle end)
    from org_billing b where b.org_id = o;
$$;
revoke execute on function effective_bundle(uuid) from public, anon, authenticated;

create or replace function annual_plan(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select billing_cycle = 'yearly' from organizations where id = o), false);
$$;
revoke execute on function annual_plan(uuid) from public, anon, authenticated;

-- The system keys the bundle, and the super user's switches, hold off.
create or replace function bundle_off(o uuid)
returns text[] language sql stable security definer set search_path = public as $$
  with e as (select bundle_rank(effective_bundle(o)) r, annual_plan(o) yr,
                    coalesce((select features from org_billing where org_id = o), '{}') f),
  s as (select p.key pkg, x.k from packages p, unnest(p.systems) x(k))
  select coalesce(array_agg(s.k), '{}') from s, e
   where coalesce(not (e.f ->> s.pkg)::boolean,
           e.r is not null and system_rank(s.k) > e.r and not (e.yr and s.k like 'culture\_%'));
$$;
revoke execute on function bundle_off(uuid) from public, anon, authenticated;

create or replace function context_off(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select not (features ->> 'three_year_context')::boolean from org_billing where org_id = o),
    bundle_rank(effective_bundle(o)) < 4, false);
$$;
revoke execute on function context_off(uuid) from public, anon, authenticated;

-- The system keys an org has off: the packages (R11.13a), less what the super
-- user switched on, plus what the bundle leaves out.
create or replace function systems_off(o uuid)
returns text[] language sql stable security definer set search_path = public as $$
  with pk as (
    select case when exists (select 1 from rollouts where org_id = o)
      then (select coalesce(array_agg(s), '{}') from rollouts r, packages p, unnest(p.systems) s
             where r.org_id = o and not (s = any (package_systems(r.stage, r.addons))))
      else (select coalesce(array_agg(s), '{}') from packages p, unnest(p.systems) s where p.starts_off) end off),
  forced as (
    select coalesce(array_agg(x.k), '{}') ks from org_billing b, packages p, unnest(p.systems) x(k)
     where b.org_id = o and (b.features ->> p.key)::boolean)
  select coalesce(array_agg(distinct k), '{}') from pk, forced,
    unnest(array(select u from unnest(pk.off) u where not (u = any (forced.ks))) || bundle_off(o)) k;
$$;
revoke execute on function systems_off(uuid) from public, anon, authenticated;

-- Launch your culture: held on a trial until a subscription (R11.16), and by a
-- bundle that doesn't include it.
create or replace function launch_held(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select (exists (select 1 from rollouts where org_id = o and trial_path)
     and not exists (select 1 from organizations g where g.id = o and (
           (g.override_kind = 'invoiced' and g.override_until >= portal_today())
        or (coalesce(g.plan, 'free') <> 'free'
            and g.paid_through + case when coalesce(g.cancel_at_period_end, false) then 0 else 7 end >= portal_today()))))
    or 'culture_launch' = any (bundle_off(o));
$$;
revoke execute on function launch_held(uuid) from public, anon, authenticated;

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
  if hit then raise exception 'Launch your culture is included with any annual plan, or with Complete.'; end if;
  return new;
end $$;

-- A person can't run or schedule what the bundle leaves out, even on a system
-- that was never archived.
create or replace function bundle_guard()
returns trigger language plpgsql security definer set search_path = public as $$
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
    raise exception 'That comes with %the % bundle. The culture champion can upgrade in Admin, Plan and billing.',
      case when k like 'culture\_%' then 'a yearly plan or ' else '' end, bundle_name(system_rank(k));
  end if;
  if tg_table_name = 'iterations' then
    if context_off(new.org_id) and exists (select 1 from rituals where id = new.ritual_id and filter = 'context_review') then
      raise exception 'Three-year context comes with the Complete bundle.';
    end if;
  end if;
  return new;
end $$;
revoke execute on function bundle_guard() from public, anon, authenticated;
drop trigger if exists bundle_guard on iterations;
create trigger bundle_guard before insert or update on iterations for each row execute function bundle_guard();
drop trigger if exists bundle_guard on rhythms;
create trigger bundle_guard before insert or update on rhythms for each row execute function bundle_guard();

-- Execute's records can't be added by an organization on a bundle without it.
-- Commitments stay. The Execute switch is what's read, so the super user's
-- switch wins here too.
create or replace function execute_held(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select effective_bundle(o) is not null and not (select execute_enabled from organizations where id = o);
$$;
revoke execute on function execute_held(uuid) from public, anon, authenticated;

create or replace function execute_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not execute_held(new.org_id) then return new; end if;
  if tg_table_name = 'items' then
    if new.kind = 'commitment' then return new; end if;
  end if;
  raise exception 'That comes with the Execute bundle. The culture champion can upgrade in Admin, Plan and billing.';
end $$;
revoke execute on function execute_guard() from public, anon, authenticated;

do $$
declare t text;
begin
  for t in select c.table_name from information_schema.columns c
            where c.table_schema = 'public' and c.column_name = 'org_id'
              and c.table_name in ('themes', 'outcomes', 'initiatives', 'items', 'measures', 'measure_goals', 'measure_values')
  loop
    execute format('drop trigger if exists execute_guard on %I', t);
    execute format('create trigger execute_guard before insert on %I for each row execute function execute_guard()', t);
  end loop;
end $$;

-- A bundle without Brainstorm still has the boards and small groups that Build
-- your culture needs (a yearly plan). Brainstorm the package must be on.
create or replace function culture_boards(o uuid, k text)
returns boolean language sql stable security definer set search_path = public as $$
  select 'brainstorm' = any (bundle_off(o))
     and coalesce((select 'brainstorm' = any (addons) from rollouts where org_id = o), true)
     and case when k is null then not ('culture_gather' = any (systems_off(o)))
              else k like 'culture\_%' and not (k = any (systems_off(o))) end;
$$;
revoke execute on function culture_boards(uuid, text) from public, anon, authenticated;

create or replace function board_off(o uuid, p_system uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when 'brainstorm' = any (systems_off(o))
         and not culture_boards(o, case when p_system is not null
           then coalesce((select seeded_from from system_categories where id = p_system and org_id = o), '-') end) then 'Brainstorm is off.'
    when exists (select 1 from system_categories s join packages p on p.key = 'define_culture' and s.seeded_from = any (p.systems)
                  where s.id = p_system and s.org_id = o and s.seeded_from = any (systems_off(o))) then 'Build your culture is off.'
  end;
$$;

create or replace function board_session_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if auth.uid() is null or new.status not in ('live', 'open') or not ('brainstorm' = any (systems_off(new.org_id))) then return new; end if;
  select coalesce(
      (select seeded_from from system_categories where id = new.system_category_id and org_id = new.org_id),
      (select seeded_from from rituals where id = new.ritual_id and org_id = new.org_id), '-') into k;
  if (board_ritual(new.ritual_id) or sg_ritual(new.ritual_id) or k = 'brainstorm') and not culture_boards(new.org_id, k) then
    raise exception 'Brainstorm is off.';
  end if;
  return new;
end $$;
revoke execute on function board_session_guard() from public, anon, authenticated;

-- 3. Making an organization match its bundle ----------------------------------

-- Running it again changes nothing. Execute, stage and add-ons move only when
-- the bundle or term changes, so choices made since stay.
create or replace function apply_bundle(o uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b org_billing; r rollouts; rk int; yr boolean; off text[]; want text[]; st int; ad text[];
  k text; p packages; was text := coalesce(current_setting('cp.rollout', true), '');
begin
  select * into b from org_billing where org_id = o for update;
  if b.org_id is null then return; end if;
  rk := bundle_rank(effective_bundle(o));
  yr := annual_plan(o);
  if rk is null and b.features = '{}' and b.applied_rank is null then return; end if;

  r := rollout_row(o);
  st := r.stage; ad := r.addons;
  off := bundle_off(o);

  perform set_config('cp.rollout', 'on', true);
  if rk is not null and b.applied_rank is null then
    update org_billing set (was_execute, was_rhythms) = (select execute_enabled, rhythms_enabled from organizations where id = o) where org_id = o;
  elsif rk is null and b.applied_rank is not null then
    update organizations set execute_enabled = coalesce(b.was_execute, execute_enabled), rhythms_enabled = coalesce(b.was_rhythms, rhythms_enabled) where id = o;
  end if;
  if rk is not null and (b.applied_rank is distinct from rk or b.applied_annual is distinct from yr) then
    update organizations set execute_enabled = rk >= 3, rhythms_enabled = true where id = o;
    -- A step up turns on what it adds.
    want := array(select x.k from packages q, unnest(q.systems) x(k)
      where not (x.k = any (off))
        and ((b.applied_rank is not null and system_rank(x.k) between b.applied_rank + 1 and rk
              and not (coalesce(b.applied_annual, false) and x.k like 'culture\_%'))
          or (yr and not coalesce(b.applied_annual, false) and x.k like 'culture\_%')));
  end if;
  want := coalesce(want, '{}') || array(select x.k from packages q, unnest(q.systems) x(k) where (b.features ->> q.key)::boolean);
  for p in select * from packages where systems && want order by position loop
    if p.kind = 'level' then st := greatest(st, p.level);
    elsif not (p.key = any (ad)) then ad := ad || p.key; end if;
  end loop;
  if 'define_culture' = any (ad) and not ('brainstorm' = any (ad)) then ad := ad || 'brainstorm'::text; end if;
  if st <> r.stage or not (ad <@ r.addons) then
    update rollouts set stage = st, addons = ad, changed_at = now(),
           not_offered = array(select x from unnest(not_offered) x where not (x = any (ad))) where org_id = o;
    insert into rollout_events (org_id, by, from_stage, to_stage, from_addons, to_addons)
    values (o, auth.uid(), r.stage, st, r.addons, ad);
  end if;

  perform apply_rollout(o);
  -- A system it adds that was never here is made now.
  foreach k in array want loop
    continue when k = any (systems_off(o)) or exists (select 1 from system_categories where org_id = o and seeded_from = k);
    perform seed_system(o, k);
  end loop;
  update org_billing set applied_rank = rk, applied_annual = case when rk is not null then yr end where org_id = o;
  perform set_config('cp.rollout', was, true);
end $$;
revoke execute on function apply_bundle(uuid) from public, anon, authenticated;
grant execute on function apply_bundle(uuid) to service_role;

-- apply_rollout as R11.13a left it, with the three-year context step.
create or replace function apply_rollout(o uuid)
returns void language plpgsql security definer set search_path = public as $$
declare off text[]; held uuid[];
  seeding text := coalesce(current_setting('cp.seeding', true), '');
  was text := coalesce(current_setting('cp.rollout', true), '');
begin
  if not exists (select 1 from rollouts where org_id = o) then return; end if;
  off := systems_off(o);
  perform set_config('cp.seeding', 'on', true);
  perform set_config('cp.rollout', 'on', true);

  update system_categories set archived = true, held_by_package = true
   where org_id = o and seeded_from = any (off) and not archived;
  update system_categories set archived = false, held_by_package = false
   where org_id = o and held_by_package and not (coalesce(seeded_from, '') = any (off));

  select coalesce(array_agg(id), '{}') into held from system_categories where org_id = o and held_by_package;
  update rituals r set archived = true, held_by_package = true
   where r.org_id = o and not r.archived and ritual_goes(r.id, held);
  update rituals r set archived = false, held_by_package = false
   where r.org_id = o and r.held_by_package and not (r.filter = 'context_review' and context_off(o))
     and (not exists (select 1 from ritual_systems x where x.ritual_id = r.id)
       or exists (select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id
                   where x.ritual_id = r.id and not s.archived));
  if context_off(o) then
    update rituals set archived = true, held_by_package = true where org_id = o and not archived and filter = 'context_review';
  end if;

  -- The general board rituals go with Brainstorm wherever they sit.
  if 'brainstorm' = any (off) then
    update rituals set archived = true, held_by_package = true
     where org_id = o and not archived and seeded_from = 'brainstorm' and filter = 'workshop_board';
  else
    update rituals set archived = false, held_by_package = false
     where org_id = o and held_by_package and seeded_from = 'brainstorm' and filter = 'workshop_board';
  end if;

  update rhythms set paused_at = portal_today(), held_by_package = true
   where org_id = o and system_category_id = any (held) and paused_at is null and not archived;
  update rhythms set pauses = pauses || jsonb_build_array(jsonb_build_object('from', paused_at, 'to', portal_today())),
                     paused_at = null, held_by_package = false
   where org_id = o and held_by_package and not (coalesce(system_category_id = any (held), false));

  perform set_config('cp.seeding', seeding, true);
  perform set_config('cp.rollout', was, true);
end $$;

create or replace function bundle_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'organizations' then perform apply_bundle(new.id);
  else perform apply_bundle(new.org_id); end if;
  return null;
end $$;
revoke execute on function bundle_changed() from public, anon, authenticated;
drop trigger if exists bundle_applies on organizations;
create trigger bundle_applies after update of plan, billing_cycle, paid_through, trial_ends_at, override_kind, override_until, cancel_at_period_end
  on organizations for each row execute function bundle_changed();
drop trigger if exists bundle_applies on org_billing;
create trigger bundle_applies after insert or update of bundle, bundle_override, features
  on org_billing for each row execute function bundle_changed();

-- A package comes with a bundle. Brainstorm also rides in with Build your
-- culture, for its boards.
create or replace function package_bundle(o uuid, p packages)
returns text language sql stable security definer set search_path = public as $$
  select case when cardinality(p.systems) > 0 and p.systems <@ bundle_off(o)
                   and not (p.key = 'brainstorm' and not ('culture_gather' = any (bundle_off(o))))
    then bundle_name((select min(system_rank(k)) from unnest(p.systems) k)) end;
$$;
revoke execute on function package_bundle(uuid, packages) from public, anon, authenticated;

create or replace function package_check(o uuid, p packages)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p.key = any (coalesce((select not_offered from rollouts where org_id = o), '{}')) then
    raise exception '% isn''t offered to your organization.', p.name;
  end if;
  if package_bundle(o, p) is not null then
    raise exception '% comes with the % bundle. The culture champion can upgrade in Admin, Plan and billing.', p.name, package_bundle(o, p);
  end if;
  if p.needs_execute and not (select execute_enabled from organizations where id = o)
     and not coalesce((select trial_path from rollouts where org_id = o), false) then
    raise exception '% needs Execute. Ask Horizon Line to turn it on.', p.name;
  end if;
end $$;
revoke execute on function package_check(uuid, packages) from public, anon, authenticated;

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
                    and package_bundle(o, nxt) is null
                  then nxt.level end,
    'packages', (select json_agg(json_build_object(
        'key', p.key, 'name', p.name, 'kind', p.kind, 'level', p.level, 'about', p.about,
        'needs_execute', p.needs_execute and not ex and package_bundle(o, p) is null,
        'bundle', package_bundle(o, p),
        'on', (case when p.kind = 'level' then p.level <= r.stage else p.key = any (r.addons) end) and package_bundle(o, p) is null,
        'offered', not (p.key = any (r.not_offered))) order by p.position) from packages p));
end $$;

-- 4. People and price ----------------------------------------------------------

create or replace function billable_people(o uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from memberships where org_id = o and not inactive;
$$;
revoke execute on function billable_people(uuid) from public, anon, authenticated;
grant execute on function billable_people(uuid) to service_role;

-- Global prices, then what was locked at subscription, then the super user's.
create or replace function bundle_prices(o uuid, with_locked boolean default true)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare out_ jsonb; l jsonb; layer jsonb; k text;
begin
  select bundles into out_ from platform_settings where id = 1;
  for layer in select x from org_billing b, unnest(array[case when with_locked then b.locked_prices else '{}' end, b.prices]) x where b.org_id = o loop
    for k, l in select * from jsonb_each(layer) loop
      out_ := jsonb_set(out_, array[k], case when jsonb_typeof(l) = 'object' then coalesce(out_ -> k, '{}') || l else l end);
    end loop;
  end loop;
  return out_;
end $$;
revoke execute on function bundle_prices(uuid, boolean) from public, anon, authenticated;
grant execute on function bundle_prices(uuid, boolean) to service_role;

create or replace function price_at(prices jsonb, b text, cycle text, n int)
returns numeric language sql immutable set search_path = public as $$
  select (prices -> b ->> (case when n <= 9 then 'small_' else 'large_' end || cycle))::numeric
       + greatest(0, n - greatest(coalesce((prices ->> 'included')::int, 75), 9)) * coalesce((prices ->> ('extra_' || cycle))::numeric, 0);
$$;

-- The bundle money is charged for, if any: what was subscribed to (a super
-- user's override is features, not a charge), and not under an invoiced arrangement.
create or replace function billed_bundle(o uuid)
returns text language sql stable security definer set search_path = public as $$
  select b.bundle from org_billing b join organizations g on g.id = b.org_id
   where b.org_id = o and not coalesce(g.override_kind = 'invoiced' and g.override_until >= portal_today(), false);
$$;
revoke execute on function billed_bundle(uuid) from public, anon, authenticated;

create or replace function can_buy(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select is_platform_admin() or exists (select 1 from memberships where org_id = o and user_id = auth.uid() and role in ('champion', 'owner'));
$$;
revoke execute on function can_buy(uuid) from public, anon, authenticated;

-- What adding people would do to the bill. Open invitations count.
create or replace function seat_quote(o uuid, adding int default 1)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b text; cyc text; n int; m int; pr jsonb; was numeric; new_ numeric; ok int;
begin
  if not (can_edit(o) or can_buy(o)) then raise exception 'Only admins and champions add people.'; end if;
  b := billed_bundle(o);
  if b is null then return jsonb_build_object('raises', false); end if;
  select coalesce(billing_cycle, 'monthly') into cyc from organizations where id = o;
  select approved_people into ok from org_billing where org_id = o;
  n := billable_people(o);
  -- An open invitation is someone on the way.
  m := n + greatest(adding, 0) + (select count(*) from org_invites where org_id = o and accepted_at is null)::int;
  pr := bundle_prices(o);
  was := price_at(pr, b, cyc, n);
  new_ := price_at(pr, b, cyc, m);
  return jsonb_build_object('raises', new_ > was and m > ok, 'people', n, 'to', m, 'was', was, 'now', new_,
    'cycle', cyc, 'can_approve', can_buy(o));
end $$;
revoke execute on function seat_quote(uuid, int) from public, anon;
grant execute on function seat_quote(uuid, int) to authenticated;

create or replace function approve_people(o uuid, n int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_buy(o) then raise exception 'Only the culture champion can agree to a higher bill.'; end if;
  update org_billing set approved_people = greatest(approved_people, n) where org_id = o;
  insert into billing_events (org_id, kind, detail) values (o, 'people-approved', jsonb_build_object('people', n));
end $$;
revoke execute on function approve_people(uuid, int) from public, anon;
grant execute on function approve_people(uuid, int) to authenticated;

-- Nobody who raises the bill is added until that was agreed, by any route.
create or replace function bill_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare b text; cyc text; n int; pr jsonb; ok int; was numeric; new_ numeric;
begin
  if coalesce(new.inactive, false) then return new; end if;
  if tg_op = 'UPDATE' then
    if new.org_id = old.org_id and not coalesce(old.inactive, false) then return new; end if;
  end if;
  b := billed_bundle(new.org_id);
  if b is null then return new; end if;
  select approved_people into ok from org_billing where org_id = new.org_id for update;
  select count(*)::int into n from memberships where org_id = new.org_id and not inactive and id <> new.id;
  if n + 1 <= ok then return new; end if;
  select coalesce(billing_cycle, 'monthly') into cyc from organizations where id = new.org_id;
  pr := bundle_prices(new.org_id);
  was := price_at(pr, b, cyc, n);
  new_ := price_at(pr, b, cyc, n + 1);
  if new_ > was then
    raise exception 'Adding this person raises the bill from $% to $% a %. The culture champion agrees to it first, in Admin.',
      was, new_, case cyc when 'yearly' then 'year' else 'month' end;
  end if;
  return new;
end $$;
revoke execute on function bill_guard() from public, anon, authenticated;
drop trigger if exists memberships_bill_guard on memberships;
create trigger memberships_bill_guard before insert or update on memberships for each row execute function bill_guard();

-- Someone leaving takes the agreement down with them, so re-adding asks again.
create or replace function bill_lower()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if not (coalesce(new.inactive, false) and not coalesce(old.inactive, false)) then return null; end if;
  end if;
  update org_billing set approved_people = least(approved_people, billable_people(old.org_id)) where org_id = old.org_id;
  return null;
end $$;
revoke execute on function bill_lower() from public, anon, authenticated;
drop trigger if exists memberships_bill_lower on memberships;
create trigger memberships_bill_lower after delete or update on memberships for each row execute function bill_lower();

-- As R4, but a bundle organization has no seat cap to fill back up to, and
-- reactivating someone costs money, so nobody is reactivated here.
create or replace function enforce_seats(p_org uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  ep text;
  cap int;
  n_in int := 0;
  n_re int := 0;
begin
  if auth.uid() is not null and not can_edit(p_org) then
    raise exception 'Only an editor of that organization can do that';
  end if;
  ep := effective_plan(p_org);
  if ep = 'free' or billed_bundle(p_org) is not null then return json_build_object('inactivated', 0, 'reactivated', 0); end if;
  cap := plan_seats(ep);
  with ranked as (
    select id, inactive,
           row_number() over (order by (role = 'champion') desc, created_at, id) as rn
      from memberships where org_id = p_org
  ), went as (
    update memberships m set inactive = true from ranked r
     where m.id = r.id and r.rn > cap and not r.inactive returning 1
  ), back as (
    update memberships m set inactive = false from ranked r
     where m.id = r.id and r.rn <= cap and r.inactive returning 1
  )
  select (select count(*) from went), (select count(*) from back) into n_in, n_re;
  return json_build_object('inactivated', n_in, 'reactivated', n_re);
end $$;

-- 5. Miles ----------------------------------------------------------------------

create or replace function miles_monthly(o uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select case when not access_full(o) then 0 else coalesce(
    (select miles_allowance from org_billing where org_id = o),
    (select monthly_allowance_usd from ai_plan_limits where plan =
       case when access_status(o) = 'trial' then 'trial' else coalesce(effective_bundle(o), effective_plan(o)) end),
    0)
    + coalesce((select addon_usd from ai_settings where org_id = o and addon_month = date_trunc('month', now())::date), 0) end;
$$;
revoke execute on function miles_monthly(uuid) from public, anon, authenticated;

create or replace function miles_spent(o uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(cost_usd), 0) from ai_runs where org_id = o and at >= date_trunc('month', now());
$$;
revoke execute on function miles_spent(uuid) from public, anon, authenticated;

-- Bought credit still unused, in dollars of cost. Kept, unusable, when lapsed.
create or replace function miles_credit(o uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select greatest(0,
    coalesce((select sum(credit_usd - reversed_usd) from miles_purchases where org_id = o and not disputed), 0)
    - coalesce((select credit_used_usd from org_billing where org_id = o), 0));
$$;
revoke execute on function miles_credit(uuid) from public, anon, authenticated;

-- The month's allowance is used first; only what goes past it draws on credit.
create or replace function miles_draw()
returns trigger language plpgsql security definer set search_path = public as $$
declare m numeric; s numeric; d numeric;
begin
  if coalesce(new.cost_usd, 0) <= 0 then return null; end if;
  perform 1 from org_billing where org_id = new.org_id for update;
  if not found then return null; end if;
  m := miles_monthly(new.org_id);
  s := miles_spent(new.org_id);
  d := least(greatest(0, s - m) - greatest(0, s - new.cost_usd - m), miles_credit(new.org_id));
  if d > 0 then
    update org_billing set credit_used_usd = credit_used_usd + d where org_id = new.org_id;
    update ai_runs set credit_usd = d where id = new.id;
  end if;
  return null;
end $$;
revoke execute on function miles_draw() from public, anon, authenticated;
drop trigger if exists miles_draw on ai_runs;
create trigger miles_draw after insert on ai_runs for each row execute function miles_draw();

-- "allowance" is what can be spent this month in all, so spent >= allowance
-- still means out. No prices or costs of credit are returned.
create or replace function ai_usage(p_org uuid)
returns json language sql stable security definer set search_path = public as $$
  with x as (select miles_monthly(p_org) m, miles_spent(p_org) s,
                    case when access_full(p_org) then miles_credit(p_org) else 0 end c),
  t as (select case when x.m = 0 and x.c = 0 then 0 when x.s > x.m then x.s + x.c else x.m + x.c end a, x.* from x)
  select json_build_object(
    'allowance', round(t.a, 4),
    'spent', round(t.s, 4),
    'mine_today', round(coalesce((select sum(cost_usd) from ai_runs r
                                   where r.org_id = p_org and r.user_id = auth.uid()
                                     and r.at >= date_trunc('day', now())), 0), 4),
    'daily_cap', round(t.a * coalesce((select daily_person_share from ai_plan_limits where plan = effective_plan(p_org)), 0.25), 4),
    'month_left_pct', case when t.m > 0 then round(100 * greatest(0, t.m - t.s) / t.m) else 0 end,
    'has_credit', t.c > 0,
    'can_buy', can_buy(p_org),
    'enabled', coalesce((select enabled from ai_settings where org_id = p_org), true),
    'coach_name', coalesce((select coach_name from ai_settings where org_id = p_org), 'Miles')
  )
  from t
  where is_member(p_org) or is_platform_admin();
$$;

create or replace function ai_org_room(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from ai_settings where org_id = p_org), true)
     and (miles_spent(p_org) < miles_monthly(p_org) or (access_full(p_org) and miles_credit(p_org) > 0));
$$;
revoke execute on function ai_org_room(uuid) from public, anon, authenticated;

-- 6. Reading it, and the super user's switches -------------------------------

create or replace function bundle_status(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b org_billing; g organizations; credit numeric; bought numeric; paid numeric; pr jsonb;
begin
  if not (coalesce(is_member(o), false) or is_platform_admin() or auth.role() = 'service_role') then
    raise exception 'Not a member of this organization.';
  end if;
  select * into b from org_billing where org_id = o;
  select * into g from organizations where id = o;
  credit := miles_credit(o);
  select coalesce(sum(credit_usd - reversed_usd), 0), coalesce(sum(paid_usd * (credit_usd - reversed_usd) / nullif(credit_usd, 0)), 0)
    into bought, paid from miles_purchases where org_id = o and not disputed;
  pr := bundle_prices(o) - 'credit_multiplier';
  return jsonb_build_object(
    'legacy', coalesce(b.legacy, false), 'bundle', b.bundle, 'override', b.bundle_override,
    'effective', effective_bundle(o), 'cycle', g.billing_cycle,
    'pending_bundle', b.pending_bundle, 'pending_cycle', b.pending_cycle, 'pending_on', b.pending_on,
    -- What a change would be priced at today.
    'offer', bundle_prices(o, false) - 'credit_multiplier',
    'prices', pr, 'people', billable_people(o), 'approved_people', coalesce(b.approved_people, 0),
    'features', case when is_platform_admin() then coalesce(b.features, '{}') end,
    'org_prices', case when is_platform_admin() then coalesce(b.prices, '{}') end,
    'miles_allowance', case when is_platform_admin() then b.miles_allowance end,
    'execute_enabled', g.execute_enabled,
    -- Extra credit in the dollars paid for it.
    'credit_left', case when bought > 0 then round(paid * least(credit, bought) / bought, 2) else 0 end,
    'month_left_pct', case when miles_monthly(o) > 0 then round(100 * greatest(0, miles_monthly(o) - miles_spent(o)) / miles_monthly(o)) else 0 end);
end $$;
revoke execute on function bundle_status(uuid) from public, anon;
grant execute on function bundle_status(uuid) to authenticated, service_role;

-- The prices on the sign-in page. Readable signed out.
create or replace function get_bundle_pricing()
returns jsonb language sql stable security definer set search_path = public as $$
  select bundles - 'credit_multiplier' from platform_settings where id = 1;
$$;
grant execute on function get_bundle_pricing() to anon, authenticated;

-- Only keys given change; a null clears.
create or replace function super_set_bundle(o uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Only Horizon Line changes this.'; end if;
  insert into org_billing (org_id) values (o) on conflict (org_id) do nothing;
  update org_billing set
    bundle_override = case when p ? 'bundle' then p ->> 'bundle' else bundle_override end,
    prices = case when p ? 'prices' then coalesce(p -> 'prices', '{}') else prices end,
    features = case when p ? 'features' then coalesce(p -> 'features', '{}') else features end,
    miles_allowance = case when p ? 'miles_allowance' then (p ->> 'miles_allowance')::numeric else miles_allowance end
   where org_id = o;
  if p ? 'bundle' and p ->> 'bundle' is not null then
    update organizations set plan = 'unlimited' where id = o and coalesce(plan, 'free') in ('free', 'small');
  end if;
  insert into billing_events (org_id, kind, detail) values (o, 'bundle-override', p);
end $$;
revoke execute on function super_set_bundle(uuid, jsonb) from public, anon;
grant execute on function super_set_bundle(uuid, jsonb) to authenticated;

-- Every change to what someone is charged or given, with who made it.
create or replace function billing_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare a jsonb := to_jsonb(old); b jsonb := to_jsonb(new); skip text[];
begin
  skip := array['approved_people', 'billed_people', 'pending_prices', 'credit_used_usd', 'applied_rank', 'applied_annual', 'was_execute', 'was_rhythms'];
  if (a - skip) is distinct from (b - skip) then
    insert into billing_changes (by, org_id, what, was, now_)
    values (auth.uid(), (b ->> 'org_id')::uuid, tg_table_name, a - skip, b - skip);
  end if;
  return null;
end $$;
revoke execute on function billing_log() from public, anon, authenticated;
drop trigger if exists billing_log on org_billing;
create trigger billing_log after update on org_billing for each row execute function billing_log();
drop trigger if exists billing_log on platform_settings;
create trigger billing_log after update on platform_settings for each row execute function billing_log();
drop trigger if exists billing_log on ai_plan_limits;
create trigger billing_log after update on ai_plan_limits for each row execute function billing_log();

notify pgrst, 'reload schema';
