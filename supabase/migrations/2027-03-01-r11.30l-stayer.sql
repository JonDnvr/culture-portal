-- R11.30: when someone leaves, the other person on a one-to-one item still has it. They could already see it as the one it
-- was for; now they can also change it, close it, and take it on. Nothing anyone could not see before is shown, except
-- that a one-to-one item with nobody named as the other person is given the one the session was between. "Only me" items
-- are untouched. Safe to run twice.

create or replace function can_change_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(is_member(i.org_id)
    and not (i.kind = 'rock' and version_closed(i.version_id))
    and (can_edit(i.org_id)
         or i.owner_id = auth.uid() or i.created_by = auth.uid()
         or (i.kind = 'goal' and can_lead(i.org_id))
         or (i.level = 'person' and i.requested_by = auth.uid()
             and (not exists (select 1 from memberships m where m.org_id = i.org_id and m.user_id = i.owner_id)
                  or not exists (select 1 from memberships m where m.org_id = i.org_id and m.user_id = i.created_by)))), false);
$$;

-- Run while the leaver is still on the session's lists.
create or replace function name_the_stayer(p_org uuid, p_user uuid)
returns void language sql security definer set search_path = public as $$
  with mine as (
    select i.id, i.owner_id, i.created_by, i.source_iteration_id from items i
     where i.org_id = p_org and i.level = 'person' and i.requested_by is null and p_user in (i.owner_id, i.created_by)
       and i.source_iteration_id is not null and session_one_to_one(i.source_iteration_id)),
  pair as (
    select m.id, m.owner_id, m.created_by,
           -- Who was recorded at that session, and only without a record, who the session is between.
           coalesce((select array_agg(distinct s.user_id) from session_people s where s.iteration_id = m.source_iteration_id and s.user_id is not null and s.status = 'present'
                      having count(*) > 0), session_between(m.source_iteration_id)) ids
      from mine m),
  other as (
    select p.id, (select u from unnest(p.ids) u where u <> p_user) u from pair p where cardinality(p.ids) = 2 and p_user = any (p.ids))
  update items i set requested_by = o.u from other o, pair p
   where i.id = o.id and p.id = o.id and o.u is distinct from p.created_by
     and exists (select 1 from memberships m where m.org_id = p_org and m.user_id = o.u);
$$;
revoke execute on function name_the_stayer(uuid, uuid) from public, anon, authenticated;

do $$
declare d text := replace(pg_get_functiondef('leave_org(uuid, uuid)'::regprocedure), E'\r', '');
begin
  if position('name_the_stayer' in d) > 0 then return; end if;
  if position('  update items set owner_id = null' in d) = 0 then raise exception 'leave_org is not as expected.'; end if;
  execute replace(d, '  update items set owner_id = null', E'  perform name_the_stayer(p_org, p_user);\n  update items set owner_id = null');
end $$;

notify pgrst, 'reload schema';
