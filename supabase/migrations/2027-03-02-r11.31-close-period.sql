-- R11.31: closing a period.
--
-- close_version as R11.9.2 left it, with two additions.
-- A week belongs to the period whose dates hold it. A close dated in the past:
-- codes already entered for weeks after the close date move to a carried
-- rock's copy, and a Complete or Dropped among them takes effect there.
-- A measures close: a measure whose final record says carry = false is
-- archived in the same transaction, before the bands copy, so its bands don't
-- go into the next period. Bands already planned ahead are left alone. A
-- record with no carry key, as the older app sends, carries as before.
-- Additive and safe to run twice.

create or replace function close_version(p_version uuid, p_close date, p_fiscal date, p_name text,
                                         p_final jsonb, p_decisions jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v period_versions; nxt uuid; n_fiscal date; r record; d text; new_ini uuid; new_rock uuid;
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
    for r in select * from initiatives where version_id = v.id and state = 'open' and active is not false loop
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
    -- A rock marked done or dropped only by a week after the close date was
    -- still open on that date: that code belongs to the new period.
    update items i set state = 'open'
     where i.version_id = v.id and i.kind = 'rock' and i.state in ('done','dropped') and not i.archived
       and (select w.week_ending > p_close and w.code in ('C','D') from item_weeks w where w.item_id = i.id order by w.week_ending desc limit 1)
       and coalesce((select w.code from item_weeks w where w.item_id = i.id and w.week_ending <= p_close order by w.week_ending desc limit 1), '') not in ('C','D');
    for r in select * from items where version_id = v.id and kind = 'rock'
               and state not in ('done','cancelled','dropped','solved','carried')
               and not archived loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        select id into new_ini from initiatives where carried_from = r.initiative_id order by year desc limit 1;
        insert into items (org_id, kind, level, team_id, title, body, owner_id, created_by, requested_by,
                           theme_id, initiative_id, parent_id, version_id, quarter_start, due_on, done_means, behavior_ids,
                           source, carried_from, series_id, is_example)
        values (r.org_id, 'rock', r.level, r.team_id, r.title, r.body, r.owner_id, auth.uid(), r.requested_by,
                r.theme_id, coalesce(new_ini, r.initiative_id), r.parent_id, nxt, n_fiscal, period_end('quarter', n_fiscal),
                r.done_means, r.behavior_ids, r.source, r.id, coalesce(r.series_id, r.id), r.is_example)
        returning id into new_rock;
        insert into item_weeks (org_id, item_id, week_ending, code, set_by, set_at)
        select w.org_id, new_rock, w.week_ending, w.code, w.set_by, w.set_at
          from item_weeks w where w.item_id = r.id and w.week_ending > p_close
        on conflict (item_id, week_ending) do nothing;
        update items set state = 'carried', outcome = 'carried' where id = r.id;
        -- The old rock keeps only its own weeks, and the status they left it with.
        delete from item_weeks where item_id = r.id and week_ending > p_close;
        if found then
          select code into d from item_weeks where item_id = r.id order by week_ending desc limit 1;
          update items set status_code = d,
                 track = case d when 'G' then 'on' when 'Y' then 'off' when 'R' then 'off' else track end
           where id = r.id;
        end if;
        carried := carried + 1;
      else
        update items set state = case d when 'done' then 'done' else 'dropped' end,
                         outcome = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  if v.scope = 'measures' then
    if jsonb_typeof(p_final->'measures') = 'object' then
      update measures set active = false
       where org_id = v.org_id and active
         and id::text in (select f.key from jsonb_each(p_final->'measures') f where f.value->>'carry' = 'false');
    end if;
    insert into measure_goals (org_id, measure_id, kind, starts_on, version_id, threshold, target, stretch)
    select g.org_id, g.measure_id, v.kind, n_fiscal, nxt, g.threshold, g.target, g.stretch
      from measure_goals g join measures m on m.id = g.measure_id and m.active
     where g.version_id = v.id
    on conflict (measure_id, version_id) do nothing;
  end if;

  return json_build_object('carried', carried, 'closed', closed, 'next', nxt);
end $$;
revoke execute on function close_version(uuid, date, date, text, jsonb, jsonb) from public, anon;
grant execute on function close_version(uuid, date, date, text, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------- weekly entry after a close
--
-- A week belongs to the period whose dates hold it. A closed period's weeks,
-- through its close date, stay editable with no expiry, until the period is
-- archived. A close locks only the final record: weekly edits never touch
-- period_versions, or a rock's status or state. The same rule is in
-- _shared/weekPeriod.js.

-- Locked: a week in an archived closed quarter. The "owners and leaders enter
-- values" policy already reads this.
create or replace function measure_week_closed(p_org uuid, d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from period_versions where org_id = p_org and scope = 'measures' and kind = 'quarter'
                   and status = 'closed' and archived and d between starts_on and ends_on);
$$;

-- Is the week inside a closed measures quarter?
create or replace function measure_week_in_close(p_org uuid, d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from period_versions where org_id = p_org and scope = 'measures' and kind = 'quarter'
                   and status = 'closed' and d between starts_on and ends_on);
$$;
revoke execute on function measure_week_in_close(uuid, date) from public, anon;
grant execute on function measure_week_in_close(uuid, date) to authenticated;

-- A rock in a closed quarter, carried, done, or dropped, takes codes for that
-- quarter's weeks from whoever could code it before the close.
create or replace function can_code_week(i items, d date)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if i.kind = 'rock' and version_closed(i.version_id) then
    if i.archived or not exists (select 1 from period_versions p where p.id = i.version_id
                                   and not p.archived and d between p.starts_on and p.ends_on) then
      return false;
    end if;
    i.version_id := null;          -- can_change_item without the closed-period lock
    return can_change_item(i);
  end if;
  return i.state <> 'carried' and can_change_item(i);
end $$;
revoke execute on function can_code_week(items, date) from public, anon;
grant execute on function can_code_week(items, date) to authenticated;

drop policy if exists "owners code rock weeks" on item_weeks;
create policy "owners code rock weeks" on item_weeks for all
  using (exists (select 1 from items i where i.id = item_id and can_code_week(i, week_ending)))
  with check (exists (select 1 from items i where i.id = item_id and can_code_week(i, week_ending)));

-- A code entered in a closed quarter changes neither the rock's status nor its state.
create or replace function item_weeks_apply()
returns trigger language plpgsql security definer set search_path = public as $$
declare it uuid := coalesce(new.item_id, old.item_id); latest text;
begin
  select code into latest from item_weeks where item_id = it order by week_ending desc limit 1;
  update items set
    status_code = latest,
    track = case latest when 'G' then 'on' when 'Y' then 'off' when 'R' then 'off' else track end,
    state = case when latest = 'C' and state in ('open','dropped') then 'done'
                 when latest = 'D' and state in ('open','done') then 'dropped'
                 when latest is not null and latest not in ('C','D') and state in ('done','dropped') then 'open'
                 else state end
  where id = it and state <> 'carried' and not (kind = 'rock' and version_closed(version_id));
  return null;
end $$;

-- The same locks for the server's own writes, such as a reply by email, which
-- row level security doesn't see. Only a change to the number or code counts:
-- clearing who entered it, when an account goes, is let through. An archived
-- measure takes numbers only for weeks of a closed period.
create or replace function closed_week_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare i items;
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'service_role') then return new; end if;
  if tg_table_name = 'measure_values' then
    if tg_op = 'UPDATE' and new.value is not distinct from old.value and new.week_ending = old.week_ending and new.measure_id = old.measure_id then return new; end if;
    if measure_week_closed(new.org_id, new.week_ending)
       or (not measure_week_in_close(new.org_id, new.week_ending) and exists (select 1 from measures m where m.id = new.measure_id and not m.active)) then
      raise exception 'That week is closed.';
    end if;
  else
    if tg_op = 'UPDATE' and new.code is not distinct from old.code and new.week_ending = old.week_ending and new.item_id = old.item_id then return new; end if;
    select * into i from items where id = new.item_id;
    if i.kind = 'rock' and version_closed(i.version_id)
       and (i.archived or not exists (select 1 from period_versions p where p.id = i.version_id
                                        and not p.archived and new.week_ending between p.starts_on and p.ends_on)) then
      raise exception 'That week is closed.';
    end if;
  end if;
  return new;
end $$;
revoke execute on function closed_week_guard() from public, anon, authenticated;
drop trigger if exists zz_closed_week on measure_values;
create trigger zz_closed_week before insert or update on measure_values for each row execute function closed_week_guard();
drop trigger if exists zz_closed_week on item_weeks;
create trigger zz_closed_week before insert or update on item_weeks for each row execute function closed_week_guard();
