-- R11.24: plans and prices. Runs after r11.23. Safe to run twice.
--
-- A person past the included number is $1.50 a month or $15 a year; Miles
-- credit doubles past 9 people; an arrangement can be "Up to 75 people"; the
-- two older plans' defaults go; and every organization already here is
-- arranged, invoiced, through December 12, 2027.

-- 1. Prices --------------------------------------------------------------------

-- Only where the old figures were never changed. What a subscriber locked in
-- stays as it was until they next change plan.
update platform_settings set bundles = bundles || '{"extra_monthly": 1.5, "extra_yearly": 15}'::jsonb
 where id = 1 and (bundles ->> 'extra_monthly')::numeric = 3 and (bundles ->> 'extra_yearly')::numeric = 30;
update platform_settings set bundles = bundles || '{"miles_large_multiplier": 2}'::jsonb
 where id = 1 and bundles is not null and not (bundles ? 'miles_large_multiplier');

-- Money as people read it: "$49", or "$50.50".
create or replace function money_text(n numeric)
returns text language sql immutable set search_path = public as $$
  select '$' || case when n = trunc(n) then trunc(n)::text else to_char(n, 'FM999999999990.00') end;
$$;
revoke execute on function money_text(numeric) from public, anon, authenticated;

-- As R11.18, with the two figures written as money.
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
    raise exception 'Adding this person raises the bill from % to % a %. The culture champion agrees to it first, in Admin.',
      money_text(was), money_text(new_), case cyc when 'yearly' then 'year' else 'month' end;
  end if;
  return new;
end $$;
revoke execute on function bill_guard() from public, anon, authenticated;

-- The prices on the pricing and sign-in pages. A minute's cache is plenty.
create or replace function get_bundle_pricing()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform set_config('response.headers', '[{"Cache-Control": "public, max-age=60"}]', true);
  return (select bundles - 'credit_multiplier' - 'miles_large_multiplier' from platform_settings where id = 1);
end $$;
grant execute on function get_bundle_pricing() to anon, authenticated;

-- 2. Miles past 9 people -------------------------------------------------------

-- While an arrangement runs its size says so; otherwise the people there are.
-- A trial is one amount, whatever its size.
create or replace function miles_large(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case access_status(o)
    when 'trial' then false
    when 'override' then coalesce((select override_plan from organizations where id = o), 'unlimited') <> 'small'
    else billable_people(o) > 9 end;
$$;
revoke execute on function miles_large(uuid) from public, anon, authenticated;

-- As R11.18, doubled past 9. An allowance set for one organization is exact.
create or replace function miles_monthly(o uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select case when not access_full(o) then 0 else coalesce(
    (select miles_allowance from org_billing where org_id = o),
    (select monthly_allowance_usd from ai_plan_limits where plan =
       case when access_status(o) = 'trial' then 'trial' else coalesce(effective_bundle(o), effective_plan(o)) end)
      * case when miles_large(o)
             then coalesce((select (bundles ->> 'miles_large_multiplier')::numeric from platform_settings where id = 1), 2)
             else 1 end,
    0)
    + coalesce((select addon_usd from ai_settings where org_id = o and addon_month = date_trunc('month', now())::date), 0) end;
$$;
revoke execute on function miles_monthly(uuid) from public, anon, authenticated;

-- 3. "Up to 75 people" in an arrangement ---------------------------------------

alter table organizations drop constraint if exists organizations_override_plan_check;
alter table organizations add constraint organizations_override_plan_check
  check (override_plan in ('small', 'large', 'unlimited'));

create or replace function plan_seats(p_plan text)
returns int language sql immutable set search_path = public as $$
  select case p_plan when 'unlimited' then 2147483647 when 'large' then 75 when 'small' then 9 else 1 end;
$$;

insert into ai_plan_limits (plan, monthly_allowance_usd, daily_person_share)
  select 'large', monthly_allowance_usd, daily_person_share from ai_plan_limits where plan = 'unlimited'
  on conflict (plan) do nothing;

-- 4. The older plans -----------------------------------------------------------

-- Only Admin's "Older plans' prices" read this. The column stays.
drop function if exists get_platform_pricing();

-- 5. Organizations already here -----------------------------------------------

do $$ begin
  if exists (select 1 from data_marks where mark = 'r11.24-arranged') then return; end if;
  with x as (
    update organizations set override_kind = 'invoiced', override_plan = 'unlimited', override_until = date '2027-12-12'
     where created_at < date '2026-12-29' returning id)
  insert into billing_events (org_id, kind, detail)
    select id, 'override-set', jsonb_build_object('kind', 'invoiced', 'plan', 'unlimited', 'until', '2027-12-12', 'by', 'Horizon Line') from x;
  insert into data_marks (mark) values ('r11.24-arranged');
end $$;

notify pgrst, 'reload schema';
