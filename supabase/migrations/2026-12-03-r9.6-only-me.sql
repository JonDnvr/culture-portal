-- R9.6 "Only me": an item its owner keeps to themselves. Nobody else sees it,
-- not admins, the champion or team leaders. Only the person who owns it (and
-- whoever made it, the same person when they pick it) can see it.
alter table items drop constraint if exists items_level_check;
alter table items add constraint items_level_check check (level in ('org','team','person','private'));

create or replace function can_see_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id) and case
    when i.level = 'private' then i.owner_id = auth.uid() or i.created_by = auth.uid()
    else (
      can_edit(i.org_id)
      or i.owner_id = auth.uid() or i.created_by = auth.uid() or i.requested_by = auth.uid()
      or (i.level = 'org' and not i.is_draft)
      or (i.level = 'team' and not i.is_draft and i.team_id is not null and i.team_id = my_team(i.org_id))
      or (can_lead(i.org_id) and my_team(i.org_id) is not null and exists (
            select 1 from memberships m
             where m.org_id = i.org_id and m.team_id = my_team(i.org_id)
               and m.user_id in (i.owner_id, i.created_by)))
      -- Earlier owners keep read access to what they held.
      or exists (select 1 from item_events e where e.item_id = i.id and e.kind = 'owner' and e.from_val = auth.uid()::text)
    ) end;
$$;
