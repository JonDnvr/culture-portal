-- R8.3 Rocks and measures close separately. A closure now has a scope:
-- 'rocks' (rocks at a quarter, initiatives at a year, themes at 3 years) or
-- 'measures' (bands and weekly values). Closing measures can set each
-- measure's period-end value. Additive, apart from replacing R8.2's functions.

alter table period_closures add column if not exists scope text not null default 'rocks'
  check (scope in ('rocks','measures'));
alter table period_closures drop constraint if exists period_closures_org_id_kind_starts_on_key;
create unique index if not exists period_closures_scope_key on period_closures (org_id, scope, kind, starts_on);

create or replace function period_closed_for(p_org uuid, p_scope text, p_kind text, d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from period_closures c
                  where c.org_id = p_org and c.scope = p_scope and c.kind = p_kind and d between c.starts_on and c.ends_on);
$$;
grant execute on function period_closed_for(uuid, text, text, date) to authenticated;

-- Rocks lock with the rocks close; bands and values with the measures close.
create or replace function can_change_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id)
    and not (i.kind = 'rock' and i.quarter_start is not null and period_closed_for(i.org_id, 'rocks', 'quarter', i.quarter_start))
    and (can_edit(i.org_id)
         or i.owner_id = auth.uid() or i.created_by = auth.uid()
         or (i.kind = 'goal' and can_lead(i.org_id)));
$$;

drop policy if exists "leaders set open bands" on measure_goals;
create policy "leaders set open bands" on measure_goals for all
  using (can_lead(org_id) and not period_closed_for(org_id, 'measures', kind, starts_on))
  with check (can_lead(org_id) and not period_closed_for(org_id, 'measures', kind, starts_on));

drop policy if exists "owners and leaders enter values" on measure_values;
create policy "owners and leaders enter values" on measure_values for all
  using ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not period_closed_for(org_id, 'measures', 'quarter', week_ending))
  with check ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not period_closed_for(org_id, 'measures', 'quarter', week_ending));

drop policy if exists "owners code rock weeks" on item_weeks;
create policy "owners code rock weeks" on item_weeks for all
  using (exists (select 1 from items i where i.id = item_id and can_change_item(i)) and not period_closed_for(org_id, 'rocks', 'quarter', week_ending))
  with check (exists (select 1 from items i where i.id = item_id and can_change_item(i)) and not period_closed_for(org_id, 'rocks', 'quarter', week_ending));

drop function if exists close_period(uuid, text, date, jsonb, jsonb);
drop function if exists reopen_period(uuid, text, date);

-- p_decisions: for rocks, { item or initiative id: carry | done | drop }.
-- p_end_values: for measures, { measure id: number }, written on the
-- period's last Friday as its end value.
create or replace function close_period(p_org uuid, p_scope text, p_kind text, p_start date,
                                        p_decisions jsonb, p_end_values jsonb, p_snapshot jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  p_end date := period_end(p_kind, p_start);
  next_start date := period_end(p_kind, p_start) + 1;
  last_friday date := period_end(p_kind, p_start) - ((extract(isodow from period_end(p_kind, p_start))::int - 5 + 7) % 7);
  r record; d text; kv record; new_ini uuid; carried int := 0; closed int := 0; ends int := 0;
begin
  if not can_lead(p_org) then raise exception 'Only leaders and admins can close a period.'; end if;
  if p_scope not in ('rocks','measures') or p_kind not in ('quarter','year','three_year') then raise exception 'Unknown period.'; end if;
  if exists (select 1 from period_closures where org_id = p_org and scope = p_scope and kind = p_kind and starts_on = p_start) then
    raise exception 'That period is already closed.';
  end if;

  if p_scope = 'rocks' and p_kind = 'year' then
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

  if p_scope = 'rocks' and p_kind = 'quarter' then
    for r in select * from items where org_id = p_org and kind = 'rock' and quarter_start = p_start
               and state not in ('done','cancelled','dropped','solved','carried') loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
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

  if p_scope = 'measures' then
    for kv in select key, value from jsonb_each_text(coalesce(p_end_values, '{}'::jsonb)) loop
      if nullif(kv.value, '') is not null and exists (select 1 from measures m where m.id = kv.key::uuid and m.org_id = p_org) then
        insert into measure_values (org_id, measure_id, week_ending, value, note, entered_by)
        values (p_org, kv.key::uuid, last_friday, kv.value::numeric, 'Period end', auth.uid())
        on conflict (measure_id, week_ending) do update set value = excluded.value, note = 'Period end', entered_at = now();
        ends := ends + 1;
      end if;
    end loop;
    insert into measure_goals (org_id, measure_id, kind, starts_on, threshold, target, stretch)
    select g.org_id, g.measure_id, g.kind, next_start, g.threshold, g.target, g.stretch
      from measure_goals g join measures m on m.id = g.measure_id and m.active
     where g.org_id = p_org and g.kind = p_kind and g.starts_on = p_start
    on conflict (measure_id, kind, starts_on) do nothing;
  end if;

  insert into period_closures (org_id, scope, kind, starts_on, ends_on, snapshot)
  values (p_org, p_scope, p_kind, p_start, p_end, p_snapshot);
  return json_build_object('carried', carried, 'closed', closed, 'end_values', ends, 'next_start', next_start);
end $$;

-- Reopening lets an admin correct a closed period. Carried work stays carried.
create or replace function reopen_period(p_org uuid, p_scope text, p_kind text, p_start date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_edit(p_org) then raise exception 'Only admins can reopen a closed period.'; end if;
  delete from period_closures where org_id = p_org and scope = p_scope and kind = p_kind and starts_on = p_start;
end $$;

grant execute on function close_period(uuid, text, text, date, jsonb, jsonb, jsonb) to authenticated;
grant execute on function reopen_period(uuid, text, text, date) to authenticated;

-- A new code on a dropped rock (after its quarter is reopened) brings it back.
create or replace function item_weeks_apply()
returns trigger language plpgsql security definer set search_path = public as $$
declare it uuid := coalesce(new.item_id, old.item_id); latest text;
begin
  select code into latest from item_weeks where item_id = it order by week_ending desc limit 1;
  update items set
    status_code = latest,
    track = case latest when 'G' then 'on' when 'Y' then 'off' when 'R' then 'off' else track end,
    state = case when latest = 'C' and state in ('open','dropped') then 'done'
                 when latest is not null and latest <> 'C' and state in ('done','dropped') then 'open'
                 else state end
  where id = it and state <> 'carried';
  return null;
end $$;

-- A rock carried forward can't be re-coded, even after its quarter reopens.
drop policy if exists "owners code rock weeks" on item_weeks;
create policy "owners code rock weeks" on item_weeks for all
  using (exists (select 1 from items i where i.id = item_id and i.state <> 'carried' and can_change_item(i))
         and not period_closed_for(org_id, 'rocks', 'quarter', week_ending))
  with check (exists (select 1 from items i where i.id = item_id and i.state <> 'carried' and can_change_item(i))
         and not period_closed_for(org_id, 'rocks', 'quarter', week_ending));
