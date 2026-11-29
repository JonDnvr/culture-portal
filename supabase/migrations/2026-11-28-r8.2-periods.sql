-- R8.2 Periods you close. Measures get threshold / target / stretch bands per
-- quarter, year and 3-year period, and a number every week. Rocks get a
-- weekly code (G on schedule, Y issues, R blocked, C complete). Closing a
-- period archives it: open work carries forward, and the closed period can
-- still be viewed but no longer changed. Additive only.

-- ---------------------------------------------------------------- periods

-- 3-year periods run from this date in 3-year steps. Quarters and years
-- follow fiscal_year_start (R8).
alter table organizations add column if not exists three_year_start date;
update organizations set three_year_start = make_date(2026, fiscal_year_start, 1) where three_year_start is null;

create or replace function default_three_year_start()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.three_year_start is null then
    new.three_year_start := make_date(extract(year from now())::int, coalesce(new.fiscal_year_start, 1), 1);
  end if;
  return new;
end $$;
drop trigger if exists organizations_three_year on organizations;
create trigger organizations_three_year before insert on organizations
  for each row execute function default_three_year_start();

-- A closed period: archived, read-only, with a snapshot of what it said.
create table if not exists period_closures (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  kind       text not null check (kind in ('quarter','year','three_year')),
  starts_on  date not null,
  ends_on    date not null,
  closed_at  timestamptz not null default now(),
  closed_by  uuid references auth.users(id) on delete set null default auth.uid(),
  snapshot   jsonb,
  unique (org_id, kind, starts_on)
);

create or replace function period_closed(p_org uuid, p_kind text, d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from period_closures c
                  where c.org_id = p_org and c.kind = p_kind and d between c.starts_on and c.ends_on);
$$;

create or replace function period_end(p_kind text, p_start date)
returns date language sql immutable as $$
  select (p_start + case p_kind when 'quarter' then interval '3 months'
                                when 'year' then interval '12 months'
                                else interval '36 months' end - interval '1 day')::date;
$$;

-- ---------------------------------------------------------------- strategy text

alter table themes      add column if not exists success_outcome text;
alter table initiatives add column if not exists done_means text;
alter table initiatives add column if not exists state text not null default 'open'
  check (state in ('open','done','dropped','carried'));
alter table initiatives add column if not exists carried_from uuid references initiatives(id) on delete set null;

-- ---------------------------------------------------------------- measures

-- Three bands per measure per period: below threshold is Unacceptable,
-- threshold to target Satisfactory, target to stretch Good, stretch and up
-- Outstanding. Lower-is-better measures run the other way.
create table if not exists measure_goals (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  measure_id uuid not null references measures(id) on delete cascade,
  kind       text not null check (kind in ('quarter','year','three_year')),
  starts_on  date not null,
  threshold  numeric,
  target     numeric,
  stretch    numeric,
  updated_by uuid references auth.users(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (measure_id, kind, starts_on)
);
create index if not exists measure_goals_org on measure_goals (org_id, kind, starts_on);

-- One number per measure per week, by the week's ending date.
create table if not exists measure_values (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  measure_id  uuid not null references measures(id) on delete cascade,
  week_ending date not null,
  value       numeric not null,
  note        text,
  entered_by  uuid references auth.users(id) on delete set null default auth.uid(),
  entered_at  timestamptz not null default now(),
  unique (measure_id, week_ending)
);
create index if not exists measure_values_org on measure_values (org_id, week_ending desc);

-- Values recorded the old way, as text per named period, become weekly
-- numbers on the Friday of the week they were recorded. The text stays.
insert into measure_values (org_id, measure_id, week_ending, value, note, entered_by)
select e.org_id, kv.key::uuid,
       e.recorded_at::date + ((5 - extract(isodow from e.recorded_at::date)::int + 7) % 7),
       nullif(regexp_replace(kv.value, '[^0-9.\-]', '', 'g'), '')::numeric,
       e.period, null
  from measure_entries e, jsonb_each_text(e.values) kv
 where nullif(regexp_replace(kv.value, '[^0-9.\-]', '', 'g'), '') is not null
   and exists (select 1 from measures m where m.id = kv.key::uuid)
on conflict (measure_id, week_ending) do nothing;
update measures m set unit = '%'
 where unit is null and exists (
   select 1 from measure_entries e, jsonb_each_text(e.values) kv
    where kv.key = m.id::text and kv.value like '%\%%');

-- ---------------------------------------------------------------- rocks

alter table items add column if not exists carried_from uuid references items(id) on delete set null;
alter table items add column if not exists series_id    uuid;
-- The latest weekly code, kept here so lists and Miles needn't look it up.
alter table items add column if not exists status_code  text check (status_code in ('G','Y','R','C'));

create table if not exists item_weeks (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  item_id     uuid not null references items(id) on delete cascade,
  week_ending date not null,
  code        text not null check (code in ('G','Y','R','C')),
  set_by      uuid references auth.users(id) on delete set null default auth.uid(),
  set_at      timestamptz not null default now(),
  unique (item_id, week_ending)
);
create index if not exists item_weeks_item on item_weeks (item_id, week_ending desc);

-- The latest code sets the rock's status: C completes it, anything else
-- reopens it; G is on track, Y and R are off. Nothing derived is typed.
create or replace function item_weeks_apply()
returns trigger language plpgsql security definer set search_path = public as $$
declare it uuid := coalesce(new.item_id, old.item_id); latest text;
begin
  select code into latest from item_weeks where item_id = it order by week_ending desc limit 1;
  update items set
    status_code = latest,
    track = case latest when 'G' then 'on' when 'Y' then 'off' when 'R' then 'off' else track end,
    state = case when latest = 'C' and state = 'open' then 'done'
                 when latest is distinct from 'C' and state = 'done' then 'open'
                 else state end
  where id = it and (status_code is distinct from latest
                     or (latest = 'C' and state = 'open') or (latest is distinct from 'C' and state = 'done'));
  return null;
end $$;
drop trigger if exists item_weeks_after on item_weeks;
create trigger item_weeks_after after insert or update or delete on item_weeks
  for each row execute function item_weeks_apply();

-- 'carried' closes an item too: it went forward into the next period.
create or replace function items_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare today date := portal_today(); moved_late boolean := false;
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    new.owner_id := coalesce(new.owner_id, new.created_by);
    if new.kind = 'commitment' and new.due_on is not null then
      new.first_due_on := new.due_on;
    end if;
    if new.kind = 'issue' and new.issue_type is null then new.issue_type := 'blocker'; end if;
    if new.kind = 'rock' and new.quarter_start is null then
      new.quarter_start := quarter_start(new.org_id, coalesce(new.due_on, today));
    end if;
    if new.kind = 'rock' and new.initiative_id is null and new.theme_id is not null then
      select id into new.initiative_id from initiatives
       where theme_id = new.theme_id and is_default limit 1;
    end if;
    if new.initiative_id is not null and new.theme_id is null then
      select theme_id into new.theme_id from initiatives where id = new.initiative_id;
    end if;
    return new;
  end if;

  new.created_by := old.created_by;
  new.first_due_on := coalesce(old.first_due_on, new.first_due_on);
  if new.initiative_id is distinct from old.initiative_id and new.initiative_id is not null then
    select theme_id into new.theme_id from initiatives where id = new.initiative_id;
  end if;

  if new.state is distinct from old.state then
    if new.state in ('done','cancelled','dropped','solved','carried') then
      new.closed_at := now();
      if new.kind = 'commitment' then
        moved_late := exists (select 1 from item_events e where e.item_id = old.id and e.kind = 'due' and e.in_time = false);
        new.outcome := case
          when moved_late and new.state = 'done' then 'late'
          when moved_late then 'missed'
          when new.state = 'done' and today <= coalesce(old.due_on, today) and old.due_on = old.first_due_on then 'kept'
          when new.state = 'done' and today <= coalesce(old.due_on, today) then 'kept_moved'
          when new.state = 'done' then 'late'
          when new.state = 'cancelled' and today <= coalesce(old.due_on, today) then 'cancelled_in_time'
          else 'missed' end;
      end if;
    elsif old.state in ('done','cancelled','dropped','solved','carried') then
      new.closed_at := null;
      if new.kind = 'commitment' then new.outcome := null; end if;
    end if;
  end if;
  return new;
end $$;

-- A rock in a closed quarter can be read but not changed.
create or replace function can_change_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id)
    and not (i.kind = 'rock' and i.quarter_start is not null and period_closed(i.org_id, 'quarter', i.quarter_start))
    and (can_edit(i.org_id)
         or i.owner_id = auth.uid() or i.created_by = auth.uid()
         or (i.kind = 'goal' and can_lead(i.org_id)));
$$;

-- ---------------------------------------------------------------- closing

-- Close a period: every open rock (quarter) or initiative (year) is carried
-- forward, marked done, or dropped, as decided; bands are copied forward as a
-- starting point; the snapshot keeps what the period said. Leaders and admins.
create or replace function close_period(p_org uuid, p_kind text, p_start date, p_decisions jsonb, p_snapshot jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  p_end date := period_end(p_kind, p_start);
  next_start date := period_end(p_kind, p_start) + 1;
  r record; d text; new_ini uuid; carried int := 0; closed int := 0;
begin
  if not can_lead(p_org) then raise exception 'Only leaders and admins can close a period.'; end if;
  if p_kind not in ('quarter','year','three_year') then raise exception 'Unknown period.'; end if;
  if exists (select 1 from period_closures where org_id = p_org and kind = p_kind and starts_on = p_start) then
    raise exception 'That period is already closed.';
  end if;

  if p_kind = 'year' then
    for r in select * from initiatives where org_id = p_org and not is_default and state = 'open'
               and year = extract(year from p_start)::int loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        insert into initiatives (org_id, theme_id, year, title, description, owner_id, done_means, carried_from, is_example)
        values (r.org_id, r.theme_id, r.year + 1, r.title, r.description, r.owner_id, r.done_means, r.id, r.is_example);
        update initiatives set state = 'carried' where id = r.id;
        carried := carried + 1;
      else
        update initiatives set state = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  if p_kind = 'quarter' then
    for r in select * from items where org_id = p_org and kind = 'rock' and quarter_start = p_start
               and state not in ('done','cancelled','dropped','solved','carried') loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        -- A rock whose initiative was carried into a new year follows it.
        select id into new_ini from initiatives where carried_from = r.initiative_id order by year desc limit 1;
        insert into items (org_id, kind, level, team_id, title, body, owner_id, created_by, requested_by,
                           theme_id, initiative_id, parent_id, quarter_start, due_on, done_means, behavior_ids,
                           source, carried_from, series_id, is_example)
        values (r.org_id, 'rock', r.level, r.team_id, r.title, r.body, r.owner_id, auth.uid(), r.requested_by,
                r.theme_id, coalesce(new_ini, r.initiative_id), r.parent_id, next_start, period_end('quarter', next_start),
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

  -- Bands carry forward as a starting point, where the next period has none.
  insert into measure_goals (org_id, measure_id, kind, starts_on, threshold, target, stretch)
  select g.org_id, g.measure_id, g.kind, next_start, g.threshold, g.target, g.stretch
    from measure_goals g join measures m on m.id = g.measure_id and m.active
   where g.org_id = p_org and g.kind = p_kind and g.starts_on = p_start
  on conflict (measure_id, kind, starts_on) do nothing;

  insert into period_closures (org_id, kind, starts_on, ends_on, snapshot)
  values (p_org, p_kind, p_start, p_end, p_snapshot);
  return json_build_object('carried', carried, 'closed', closed, 'next_start', next_start);
end $$;

-- Reopening lets an admin correct a closed period. Carried work stays carried.
create or replace function reopen_period(p_org uuid, p_kind text, p_start date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_edit(p_org) then raise exception 'Only admins can reopen a closed period.'; end if;
  delete from period_closures where org_id = p_org and kind = p_kind and starts_on = p_start;
end $$;

-- ---------------------------------------------------------------- policies

alter table period_closures enable row level security;
alter table measure_goals   enable row level security;
alter table measure_values  enable row level security;
alter table item_weeks      enable row level security;

drop policy if exists "members read closures" on period_closures;
create policy "members read closures" on period_closures for select using (is_member(org_id));

drop policy if exists "members read measure goals" on measure_goals;
create policy "members read measure goals" on measure_goals for select using (is_member(org_id));
drop policy if exists "leaders set open bands" on measure_goals;
create policy "leaders set open bands" on measure_goals for all
  using (can_lead(org_id) and not period_closed(org_id, kind, starts_on))
  with check (can_lead(org_id) and not period_closed(org_id, kind, starts_on));

drop policy if exists "members read measure values" on measure_values;
create policy "members read measure values" on measure_values for select using (is_member(org_id));
drop policy if exists "owners and leaders enter values" on measure_values;
create policy "owners and leaders enter values" on measure_values for all
  using ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not period_closed(org_id, 'quarter', week_ending))
  with check ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not period_closed(org_id, 'quarter', week_ending));

drop policy if exists "see rock weeks" on item_weeks;
create policy "see rock weeks" on item_weeks for select
  using (exists (select 1 from items i where i.id = item_id and can_see_item(i)));
drop policy if exists "owners code rock weeks" on item_weeks;
create policy "owners code rock weeks" on item_weeks for all
  using (exists (select 1 from items i where i.id = item_id and can_change_item(i)) and not period_closed(org_id, 'quarter', week_ending))
  with check (exists (select 1 from items i where i.id = item_id and can_change_item(i)) and not period_closed(org_id, 'quarter', week_ending));

grant select on period_closures to authenticated;
grant select, insert, update, delete on measure_goals, measure_values, item_weeks to authenticated;
grant execute on function close_period(uuid, text, date, jsonb, jsonb) to authenticated;
grant execute on function reopen_period(uuid, text, date) to authenticated;
grant execute on function period_closed(uuid, text, date) to authenticated;
