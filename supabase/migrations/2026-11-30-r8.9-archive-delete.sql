-- R8.9 Any item can be archived (kept, out of view) or deleted (gone, and
-- whatever was attached to it is left unattached). Additive.

alter table items add column if not exists archived boolean not null default false;

-- Deleting a theme leaves its initiatives unattached instead of deleting them.
alter table initiatives alter column theme_id drop not null;
alter table initiatives drop constraint if exists initiatives_theme_id_fkey;
alter table initiatives add constraint initiatives_theme_id_fkey foreign key (theme_id) references themes(id) on delete set null;

-- Leaders and champions can delete items too, as they can everything else.
drop policy if exists "creators remove items" on items;
create policy "creators remove items" on items for delete using (can_edit(org_id) or can_lead(org_id) or created_by = auth.uid());
