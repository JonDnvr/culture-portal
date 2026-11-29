-- R8.4 Period versions. Rocks and measures each run one version at a time
-- per horizon (quarter, year, 3-year): one current, at most one ahead for
-- planning, and the closed ones before them. A version can be closed on any
-- date; the close date sets its end and, by default, the fiscal period it
-- counts as. A closed version is never reopened: its final values and
-- statuses can be revised, nothing else. Replaces R8.3's closures, which are
-- carried over as closed versions.

create table if not exists period_versions (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  scope        text not null check (scope in ('rocks','measures')),
  kind         text not null check (kind in ('quarter','year','three_year')),
  status       text not null check (status in ('closed','current','ahead')),
  name         text,                       -- null shows the fiscal label, such as Q4 2026
  fiscal_start date not null,              -- the fiscal period it counts as
  starts_on    date not null,
  ends_on      date,                       -- the close date
  final        jsonb not null default '{}'::jsonb,
  closed_at    timestamptz,
  closed_by    uuid references auth.users(id) on delete set null,
  revised_at   timestamptz,
  revised_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  created_by   uuid references auth.users(id) on delete set null default auth.uid()
);
create unique index if not exists period_versions_current on period_versions (org_id, scope, kind) where status = 'current';
create unique index if not exists period_versions_ahead on period_versions (org_id, scope, kind) where status = 'ahead';
create index if not exists period_versions_org on period_versions (org_id, scope, kind, starts_on);
alter table period_versions enable row level security;
drop policy if exists "members read versions" on period_versions;
create policy "members read versions" on period_versions for select using (is_member(org_id));
-- Writes go through the functions below.

alter table measure_goals add column if not exists version_id uuid references period_versions(id) on delete cascade;
alter table items         add column if not exists version_id uuid references period_versions(id) on delete set null;
alter table initiatives   add column if not exists version_id uuid references period_versions(id) on delete set null;

-- Issues: H, M, L as 1, 2, 3.
alter table items drop constraint if exists items_priority_check;
alter table items add constraint items_priority_check check (priority is null or priority between 1 and 3);

-- ---------------------------------------------------------------- fiscal periods

create or replace function fiscal_start(p_org uuid, p_kind text, d date)
returns date language plpgsql stable set search_path = public as $$
declare
  fy int := coalesce((select fiscal_year_start from organizations where id = p_org), 1);
  a date; months int; ys date;
begin
  if p_kind = 'quarter' then return quarter_start(p_org, d); end if;
  if p_kind = 'year' then
    ys := make_date(extract(year from d)::int, fy, 1);
    if ys > d then ys := (ys - interval '1 year')::date; end if;
    return ys;
  end if;
  a := coalesce((select three_year_start from organizations where id = p_org), make_date(2026, fy, 1));
  months := (extract(year from d)::int - extract(year from a)::int) * 12 + (extract(month from d)::int - extract(month from a)::int);
  return (a + make_interval(months => (floor(months / 36.0)::int) * 36))::date;
end $$;
grant execute on function fiscal_start(uuid, text, date) to authenticated;

-- The first day of the fiscal year that starts in calendar year y.
create or replace function year_start(p_org uuid, y int)
returns date language sql stable set search_path = public as $$
  select make_date(y, coalesce((select fiscal_year_start from organizations where id = p_org), 1), 1);
$$;

-- The current version of a scope and horizon, made if there isn't one yet.
create or replace function current_version(p_org uuid, p_scope text, p_kind text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid; last_end date; fs date;
begin
  select id into v from period_versions where org_id = p_org and scope = p_scope and kind = p_kind and status = 'current';
  if v is not null then return v; end if;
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
end $$;

-- Every member's screens call this once: a current version for each scope and horizon.
create or replace function ensure_versions(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s text; k text;
begin
  if not is_member(p_org) then raise exception 'Not a member.'; end if;
  foreach s in array array['rocks','measures'] loop
    foreach k in array array['quarter','year','three_year'] loop
      perform current_version(p_org, s, k);
    end loop;
  end loop;
end $$;
grant execute on function ensure_versions(uuid) to authenticated;

-- The version a fiscal period start belongs to: a closed or ahead one that
-- counts as it, otherwise the current one.
create or replace function version_for(p_org uuid, p_scope text, p_kind text, p_fiscal date)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select id from period_versions where org_id = p_org and scope = p_scope and kind = p_kind
        and status = 'ahead' and fiscal_start = p_fiscal limit 1),
    (select id from period_versions where org_id = p_org and scope = p_scope and kind = p_kind
        and status = 'current' and fiscal_start = p_fiscal limit 1),
    (select id from period_versions where org_id = p_org and scope = p_scope and kind = p_kind
        and status = 'closed' and fiscal_start = p_fiscal order by closed_at desc limit 1),
    current_version(p_org, p_scope, p_kind));
$$;

-- ---------------------------------------------------------------- carrying over R8.3

do $$
declare o record; s text; k text; c record; fs date;
begin
  for o in select id from organizations loop
    -- Closures become closed versions, oldest first.
    for c in select * from period_closures where org_id = o.id order by starts_on loop
      if not exists (select 1 from period_versions where org_id = o.id and scope = c.scope and kind = c.kind and fiscal_start = c.starts_on and status = 'closed') then
        insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on, ends_on, closed_at, final)
        values (o.id, c.scope, c.kind, 'closed', c.starts_on, c.starts_on, c.ends_on, c.closed_at,
          case when c.scope = 'measures' then jsonb_build_object('measures', coalesce((
                 select jsonb_object_agg(m->>'id', jsonb_build_object('value', m->'close', 'zone', m->'zone', 'score', m->'score',
                        'bands', m->'bands', 'name', m->'name', 'unit', m->'unit', 'direction', m->'direction', 'owner_id', m->'owner_id'))
                   from jsonb_array_elements(coalesce(c.snapshot->'measures', '[]'::jsonb)) m), '{}'::jsonb))
               when c.kind = 'quarter' then jsonb_build_object('rocks', coalesce((
                 select jsonb_object_agg(r->>'id', jsonb_build_object('code', r->'code', 'title', r->'title', 'owner_id', r->'owner_id',
                        'disposition', case when r->>'state' = 'carried' then 'carry' when r->>'state' = 'done' then 'done' else 'drop' end))
                   from jsonb_array_elements(coalesce(c.snapshot->'rocks', '[]'::jsonb)) r), '{}'::jsonb))
               else '{}'::jsonb end);
      end if;
    end loop;
    foreach s in array array['rocks','measures'] loop
      foreach k in array array['quarter','year','three_year'] loop
        perform current_version(o.id, s, k);
      end loop;
    end loop;
  end loop;

  -- Bands, rocks and initiatives join their version. Anything in a past
  -- fiscal period with no close becomes a closed version of that period;
  -- anything later than the current one becomes the ahead version.
  for c in
    select distinct g.org_id, 'measures' as scope, g.kind, g.starts_on as fs from measure_goals g where g.version_id is null
    union select distinct i.org_id, 'rocks', 'quarter', i.quarter_start from items i where i.kind = 'rock' and i.version_id is null and i.quarter_start is not null
    union select distinct n.org_id, 'rocks', 'year', year_start(n.org_id, n.year) from initiatives n where not n.is_default and n.version_id is null
  loop
    if not exists (select 1 from period_versions v where v.org_id = c.org_id and v.scope = c.scope and v.kind = c.kind and v.fiscal_start = c.fs) then
      if c.fs > (select fiscal_start from period_versions v where v.org_id = c.org_id and v.scope = c.scope and v.kind = c.kind and v.status = 'current') then
        if not exists (select 1 from period_versions v where v.org_id = c.org_id and v.scope = c.scope and v.kind = c.kind and v.status = 'ahead') then
          insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on)
          values (c.org_id, c.scope, c.kind, 'ahead', c.fs, c.fs);
        end if;
      else
        insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on, ends_on, closed_at)
        values (c.org_id, c.scope, c.kind, 'closed', c.fs, c.fs, period_end(c.kind, c.fs), now());
      end if;
    end if;
  end loop;
end $$;

update measure_goals g set version_id = version_for(g.org_id, 'measures', g.kind, g.starts_on) where version_id is null;
update items i set version_id = version_for(i.org_id, 'rocks', 'quarter', i.quarter_start)
 where kind = 'rock' and version_id is null and quarter_start is not null;
update initiatives n set version_id = version_for(n.org_id, 'rocks', 'year', year_start(n.org_id, n.year))
 where not is_default and version_id is null;

-- Bands are per measure per version now.
alter table measure_goals drop constraint if exists measure_goals_measure_id_kind_starts_on_key;
drop index if exists measure_goals_measure_id_kind_starts_on_key;
create unique index if not exists measure_goals_version_key on measure_goals (measure_id, version_id);

-- ---------------------------------------------------------------- joining a version on write

-- A new rock joins the version its quarter belongs to (the current one by
-- default); its quarter is the version's fiscal quarter.
create or replace function items_a_version()
returns trigger language plpgsql security definer set search_path = public as $$
declare fs date;
begin
  if new.kind <> 'rock' then return new; end if;
  if new.version_id is null then
    new.version_id := case when new.quarter_start is not null
                           then version_for(new.org_id, 'rocks', 'quarter', new.quarter_start)
                           else current_version(new.org_id, 'rocks', 'quarter') end;
  end if;
  if tg_op = 'INSERT' or new.version_id is distinct from old.version_id then
    select fiscal_start into fs from period_versions where id = new.version_id;
    new.quarter_start := fs;
    if tg_op = 'INSERT' and new.due_on is null then new.due_on := period_end('quarter', fs); end if;
  end if;
  return new;
end $$;
drop trigger if exists items_a_version on items;
create trigger items_a_version before insert or update of version_id on items
  for each row execute function items_a_version();

create or replace function initiatives_version()
returns trigger language plpgsql security definer set search_path = public as $$
declare fs date;
begin
  if new.is_default then return new; end if;
  if new.version_id is null then
    new.version_id := case when new.year is not null
                           then version_for(new.org_id, 'rocks', 'year', year_start(new.org_id, new.year))
                           else current_version(new.org_id, 'rocks', 'year') end;
  end if;
  select fiscal_start into fs from period_versions where id = new.version_id;
  new.year := extract(year from fs)::int;
  return new;
end $$;
drop trigger if exists initiatives_version on initiatives;
create trigger initiatives_version before insert or update of version_id on initiatives
  for each row execute function initiatives_version();

create or replace function measure_goals_version()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.version_id is null then
    new.version_id := version_for(new.org_id, 'measures', new.kind, coalesce(new.starts_on, fiscal_start(new.org_id, new.kind, portal_today())));
  end if;
  select kind, fiscal_start into new.kind, new.starts_on from period_versions where id = new.version_id;
  return new;
end $$;
drop trigger if exists measure_goals_version on measure_goals;
create trigger measure_goals_version before insert or update on measure_goals
  for each row execute function measure_goals_version();

-- ---------------------------------------------------------------- what a close locks

create or replace function version_closed(p_version uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from period_versions where id = p_version and status = 'closed');
$$;
grant execute on function version_closed(uuid) to authenticated;

-- A week belongs to a closed quarter of measures when its Friday falls inside it.
create or replace function measure_week_closed(p_org uuid, d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from period_versions where org_id = p_org and scope = 'measures' and kind = 'quarter'
                   and status = 'closed' and d between starts_on and ends_on);
$$;
grant execute on function measure_week_closed(uuid, date) to authenticated;

create or replace function can_change_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id)
    and not (i.kind = 'rock' and version_closed(i.version_id))
    and (can_edit(i.org_id)
         or i.owner_id = auth.uid() or i.created_by = auth.uid()
         or (i.kind = 'goal' and can_lead(i.org_id)));
$$;

drop policy if exists "leaders set open bands" on measure_goals;
create policy "leaders set open bands" on measure_goals for all
  using (can_lead(org_id) and not version_closed(version_id))
  with check (can_lead(org_id) and not version_closed(version_id));

drop policy if exists "owners and leaders enter values" on measure_values;
create policy "owners and leaders enter values" on measure_values for all
  using ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not measure_week_closed(org_id, week_ending))
  with check ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not measure_week_closed(org_id, week_ending));

drop policy if exists "owners code rock weeks" on item_weeks;
create policy "owners code rock weeks" on item_weeks for all
  using (exists (select 1 from items i where i.id = item_id and i.state <> 'carried' and can_change_item(i)))
  with check (exists (select 1 from items i where i.id = item_id and i.state <> 'carried' and can_change_item(i)));

drop policy if exists "leaders write initiatives" on initiatives;
create policy "leaders write initiatives" on initiatives for all
  using (can_lead(org_id) and not version_closed(version_id))
  with check (can_lead(org_id) and not version_closed(version_id));

-- ---------------------------------------------------------------- planning, closing, revising

-- One version ahead, for planning. It starts the fiscal period after the
-- current one, with the current bands copied in as a starting point.
create or replace function plan_ahead(p_org uuid, p_scope text, p_kind text)
returns uuid language plpgsql security definer set search_path = public as $$
declare cur period_versions; v uuid; fs date;
begin
  if not can_lead(p_org) then raise exception 'Only leaders, champions and admins can plan ahead.'; end if;
  select id into v from period_versions where org_id = p_org and scope = p_scope and kind = p_kind and status = 'ahead';
  if v is not null then return v; end if;
  select * into cur from period_versions where id = current_version(p_org, p_scope, p_kind);
  fs := period_end(p_kind, cur.fiscal_start) + 1;
  insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on)
  values (p_org, p_scope, p_kind, 'ahead', fs, fs) returning id into v;
  if p_scope = 'measures' then
    insert into measure_goals (org_id, measure_id, kind, starts_on, version_id, threshold, target, stretch)
    select g.org_id, g.measure_id, p_kind, fs, v, g.threshold, g.target, g.stretch
      from measure_goals g join measures m on m.id = g.measure_id and m.active
     where g.version_id = cur.id
    on conflict (measure_id, version_id) do nothing;
  end if;
  return v;
end $$;

-- Close the current version on a date. p_final holds what it ended as:
--   measures: { measures: { id: { value, zone, score, bands, ... } } }
--   rocks:    { rocks: { id: { code, disposition, ... } } } for a quarter,
--             { initiatives: { id: { status, disposition, ... } } } for a year,
--             { themes: { id: { success_outcome, ... } } } for 3 years.
-- p_decisions: { rock or initiative id: carry | done | drop }. The ahead
-- version goes live; if there is none, a new current one starts the next day.
create or replace function close_version(p_version uuid, p_close date, p_fiscal date, p_name text,
                                         p_final jsonb, p_decisions jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v period_versions; nxt uuid; n_fiscal date; r record; d text; new_ini uuid;
  carried int := 0; closed int := 0;
begin
  select * into v from period_versions where id = p_version for update;
  if v.id is null then raise exception 'No such version.'; end if;
  if not can_lead(v.org_id) then raise exception 'Only leaders, champions and admins can close.'; end if;
  if v.status <> 'current' then raise exception 'Only the current version can be closed.'; end if;
  if p_close is null or p_close < v.starts_on then raise exception 'The close date can''t be before the version started.'; end if;
  p_fiscal := coalesce(p_fiscal, v.fiscal_start);
  n_fiscal := period_end(v.kind, p_fiscal) + 1;

  update period_versions set status = 'closed', ends_on = p_close, fiscal_start = p_fiscal,
         name = nullif(trim(coalesce(p_name, '')), ''), final = coalesce(p_final, '{}'::jsonb),
         closed_at = now(), closed_by = auth.uid()
   where id = v.id;

  select id into nxt from period_versions where org_id = v.org_id and scope = v.scope and kind = v.kind and status = 'ahead';
  if nxt is not null then
    update period_versions set status = 'current', starts_on = p_close + 1, fiscal_start = n_fiscal where id = nxt;
  else
    insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on)
    values (v.org_id, v.scope, v.kind, 'current', n_fiscal, p_close + 1) returning id into nxt;
  end if;

  if v.scope = 'rocks' and v.kind = 'year' then
    update initiatives set year = extract(year from p_fiscal)::int where version_id = v.id;
    for r in select * from initiatives where version_id = v.id and state = 'open' loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        insert into initiatives (org_id, theme_id, year, version_id, title, description, owner_id, done_means, carried_from, is_example)
        values (r.org_id, r.theme_id, extract(year from n_fiscal)::int, nxt, r.title, r.description, r.owner_id, r.done_means, r.id, r.is_example);
        update initiatives set state = 'carried' where id = r.id;
        carried := carried + 1;
      else
        update initiatives set state = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  if v.scope = 'rocks' and v.kind = 'quarter' then
    update items set quarter_start = p_fiscal where version_id = v.id;
    for r in select * from items where version_id = v.id and kind = 'rock'
               and state not in ('done','cancelled','dropped','solved','carried') loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        select id into new_ini from initiatives where carried_from = r.initiative_id order by year desc limit 1;
        insert into items (org_id, kind, level, team_id, title, body, owner_id, created_by, requested_by,
                           theme_id, initiative_id, parent_id, version_id, quarter_start, due_on, done_means, behavior_ids,
                           source, carried_from, series_id, is_example)
        values (r.org_id, 'rock', r.level, r.team_id, r.title, r.body, r.owner_id, auth.uid(), r.requested_by,
                r.theme_id, coalesce(new_ini, r.initiative_id), r.parent_id, nxt, n_fiscal, period_end('quarter', n_fiscal),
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

  if v.scope = 'measures' then
    insert into measure_goals (org_id, measure_id, kind, starts_on, version_id, threshold, target, stretch)
    select g.org_id, g.measure_id, v.kind, n_fiscal, nxt, g.threshold, g.target, g.stretch
      from measure_goals g join measures m on m.id = g.measure_id and m.active
     where g.version_id = v.id
    on conflict (measure_id, version_id) do nothing;
  end if;

  return json_build_object('carried', carried, 'closed', closed, 'next', nxt);
end $$;

-- A closed version is never reopened. Its final values and statuses, and its
-- name, can be revised.
create or replace function revise_version(p_version uuid, p_final jsonb, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare v period_versions;
begin
  select * into v from period_versions where id = p_version;
  if v.id is null or not can_lead(v.org_id) then raise exception 'Only leaders, champions and admins can revise a close.'; end if;
  if v.status <> 'closed' then raise exception 'Only a closed version can be revised.'; end if;
  update period_versions set final = coalesce(p_final, final), name = nullif(trim(coalesce(p_name, '')), ''),
         revised_at = now(), revised_by = auth.uid()
   where id = p_version;
end $$;

create or replace function rename_version(p_version uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare v period_versions;
begin
  select * into v from period_versions where id = p_version;
  if v.id is null or not can_lead(v.org_id) then raise exception 'Only leaders, champions and admins can rename a version.'; end if;
  update period_versions set name = nullif(trim(coalesce(p_name, '')), '') where id = p_version;
end $$;

grant execute on function plan_ahead(uuid, text, text) to authenticated;
grant execute on function close_version(uuid, date, date, text, jsonb, jsonb) to authenticated;
grant execute on function revise_version(uuid, jsonb, text) to authenticated;
grant execute on function rename_version(uuid, text) to authenticated;

drop function if exists close_period(uuid, text, text, date, jsonb, jsonb, jsonb);
drop function if exists reopen_period(uuid, text, text, date);
