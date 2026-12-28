-- R11.23: Miles credit in and after a trial. Runs after r11.18. Safe to run
-- twice. It does not depend on 2027-02-05, and nothing is deleted.
--
-- A trial has $2.50 of Miles (at cost) in all, not a month. When it ends the
-- included allowance is nothing, and bought credit still works for whoever can
-- still open the portal (the champion). The first paid month starts fresh.

update ai_plan_limits set monthly_allowance_usd = 2.50 where plan = 'trial' and monthly_allowance_usd = 5;

-- When a run was made: in a trial, after one ended, or (null) neither. A trial
-- counts its own runs in all; a paid month counts neither kind.
alter table ai_runs add column if not exists phase text check (phase in ('trial', 'ended'));

create or replace function ai_run_phase()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.phase := case access_status(new.org_id) when 'trial' then 'trial' when 'trial_ended' then 'ended' end;
  return new;
end $$;
revoke execute on function ai_run_phase() from public, anon, authenticated;
drop trigger if exists ai_run_phase on ai_runs;
create trigger ai_run_phase before insert on ai_runs for each row execute function ai_run_phase();

-- What was spent in a trial that has not been paid for, before this.
update ai_runs r set phase = 'trial' from organizations o
 where o.id = r.org_id and r.phase is null and o.paid_through is null
   and access_status(o.id) in ('trial', 'trial_ended')
   and r.at < ((o.trial_ends_at + 1)::timestamp at time zone 'America/Denver');

-- In a trial, everything spent in it; otherwise this month's.
create or replace function miles_spent(o uuid)
returns numeric language sql stable security definer set search_path = public as $$
  with s as (select access_status(o) st)
  select coalesce(sum(r.cost_usd), 0) from ai_runs r, s
   where r.org_id = o and case when s.st = 'trial' then r.phase = 'trial'
     else r.at >= date_trunc('month', now()) and r.phase is not distinct from (case when s.st = 'trial_ended' then 'ended' end) end;
$$;
revoke execute on function miles_spent(uuid) from public, anon, authenticated;

-- May bought credit be bought and used? Kept, unusable, when lapsed or ended.
create or replace function miles_open(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(access_full(o) or access_status(o) = 'trial_ended', false);
$$;
revoke execute on function miles_open(uuid) from public, anon, authenticated;

-- As R11.18, but an organization with a purchase and no billing row gets one:
-- without it the credit was never drawn down.
create or replace function miles_draw()
returns trigger language plpgsql security definer set search_path = public as $$
declare m numeric; s numeric; d numeric;
begin
  if coalesce(new.cost_usd, 0) <= 0 then return null; end if;
  if exists (select 1 from miles_purchases where org_id = new.org_id) then
    insert into org_billing (org_id) values (new.org_id) on conflict (org_id) do nothing;
  end if;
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

-- How much of it one person may use in a day. The culture champion has no daily
-- limit. The same two figures are DAY_SHARE in _shared/miles.js. This replaces
-- ai_plan_limits.daily_person_share, which is no longer read.
create or replace function miles_day_share(o uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select case when access_status(o) = 'trial' then 0.20 else 0.30 end;
$$;
revoke execute on function miles_day_share(uuid) from public, anon, authenticated;

-- "allowance" is what can be spent in all (this month, or in a trial the whole
-- of it), so spent >= allowance still means out.
create or replace function ai_usage(p_org uuid)
returns json language sql stable security definer set search_path = public as $$
  with x as (select miles_monthly(p_org) m, miles_spent(p_org) s, access_status(p_org) st,
                    case when miles_open(p_org) then miles_credit(p_org) else 0 end c),
  t as (select case when x.m = 0 and x.c = 0 then 0 when x.s > x.m then x.s + x.c else x.m + x.c end a, x.* from x)
  select json_build_object(
    'allowance', round(t.a, 4),
    'spent', round(t.s, 4),
    'mine_today', round(coalesce((select sum(cost_usd) from ai_runs r
                                   where r.org_id = p_org and r.user_id = auth.uid()
                                     and r.at >= date_trunc('day', now())
                                     and r.phase is not distinct from (case t.st when 'trial' then 'trial' when 'trial_ended' then 'ended' end)), 0), 4),
    -- 0 is no daily limit: the culture champion's.
    'daily_cap', case when exists (select 1 from memberships where org_id = p_org and user_id = auth.uid() and role = 'champion')
                      then 0 else round(t.a * miles_day_share(p_org), 4) end,
    'month_left_pct', case when t.m > 0 then round(100 * greatest(0, t.m - t.s) / t.m) else 0 end,
    'has_credit', t.c > 0,
    'can_buy', can_buy(p_org) and miles_open(p_org),
    'access', t.st,
    'enabled', coalesce((select enabled from ai_settings where org_id = p_org), true),
    'coach_name', coalesce((select coach_name from ai_settings where org_id = p_org), 'Miles')
  )
  from t
  where is_member(p_org) or is_platform_admin();
$$;

-- ai_org_room stays as it is: after a trial it is false, so nothing Miles writes
-- on a schedule spends bought credit. This is the same question for something
-- one person asked for: after a trial only the champion's asking spends it.
create or replace function ai_room_for(p_org uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select ai_org_room(p_org) or (
         coalesce((select enabled from ai_settings where org_id = p_org), true)
     and access_status(p_org) = 'trial_ended' and miles_credit(p_org) > 0
     and exists (select 1 from memberships where org_id = p_org and user_id = p_user and role = 'champion'));
$$;
revoke execute on function ai_room_for(uuid, uuid) from public, anon, authenticated;
grant execute on function ai_room_for(uuid, uuid) to service_role;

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
    'can_buy_miles', can_buy(o) and miles_open(o),
    'month_left_pct', case when miles_monthly(o) > 0 then round(100 * greatest(0, miles_monthly(o) - miles_spent(o)) / miles_monthly(o)) else 0 end);
end $$;
revoke execute on function bundle_status(uuid) from public, anon;
grant execute on function bundle_status(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
