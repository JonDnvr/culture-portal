-- R11.9.2: what was archived stays where it is when a period closes.
--
-- close_version as R11.9.1 left it, with two changes. A quarter close skips
-- every archived rock (combined ones included), and a year close skips
-- archived initiatives (active = false; empty counts as active). The screens
-- already hide both, so they got no decision and came back as carried.
-- A skipped one keeps its state and stays in the period just closed.
-- Additive and safe to run twice.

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
revoke execute on function close_version(uuid, date, date, text, jsonb, jsonb) from public, anon;
grant execute on function close_version(uuid, date, date, text, jsonb, jsonb) to authenticated;
