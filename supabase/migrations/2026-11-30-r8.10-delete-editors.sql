-- R8.10 Only admins and champions delete. Leaders and creators archive instead.
-- Restrictive policies narrow the existing "for all" write policies for delete.

drop policy if exists "creators remove items" on items;
create policy "creators remove items" on items for delete using (can_edit(org_id));

drop policy if exists "only editors delete themes" on themes;
create policy "only editors delete themes" on themes as restrictive for delete using (can_edit(org_id));
drop policy if exists "only editors delete initiatives" on initiatives;
create policy "only editors delete initiatives" on initiatives as restrictive for delete using (can_edit(org_id));
drop policy if exists "only editors delete measures" on measures;
create policy "only editors delete measures" on measures as restrictive for delete using (can_edit(org_id));
