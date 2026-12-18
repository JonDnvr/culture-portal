-- R10.7: faster behavior and ritual reads.
-- Each row used to call is_member, which calls org_role, is_platform_admin and
-- access_full, and that repeated for every embedded row. Now the orgs the
-- caller may read are worked out once per statement (my_org_ids) and the
-- policies test membership in that set. Who can read or write is unchanged:
-- the same rules as org_role (platform admin; a champion; or full access and
-- not inactive).

create or replace function my_org_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select o.id from organizations o where is_platform_admin()
  union
  select m.org_id from memberships m
   where m.user_id = (select auth.uid()) and (m.role = 'champion' or (access_full(m.org_id) and not m.inactive))
$$;
grant execute on function my_org_ids() to authenticated;

-- The orgs where the caller edits: org_role is admin, champion or owner.
create or replace function my_editor_org_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select o.id from organizations o where is_platform_admin()
  union
  select m.org_id from memberships m
   where m.user_id = (select auth.uid()) and m.role in ('admin', 'champion', 'owner') and (m.role = 'champion' or (access_full(m.org_id) and not m.inactive))
$$;
grant execute on function my_editor_org_ids() to authenticated;

-- Indexes for the joins and the org filters.
create index if not exists behavior_rituals_ritual on behavior_rituals (ritual_id);
create index if not exists rituals_org on rituals (org_id);
create index if not exists values_org on values_ (org_id);
create index if not exists system_categories_org on system_categories (org_id);
create index if not exists placements_org on placements (org_id);

-- Reads.
drop policy if exists "members read behaviors" on behaviors;
create policy "members read behaviors" on behaviors for select
  using (org_id in (select my_org_ids()) and (not is_draft or org_id in (select my_editor_org_ids())));
drop policy if exists "members read values_" on values_;
create policy "members read values_" on values_ for select using (org_id in (select my_org_ids()));
drop policy if exists "members read system_categories" on system_categories;
create policy "members read system_categories" on system_categories for select using (org_id in (select my_org_ids()));
drop policy if exists "members read placements" on placements;
create policy "members read placements" on placements for select using (org_id in (select my_org_ids()));
drop policy if exists "members read rituals" on rituals;
create policy "members read rituals" on rituals for select using (org_id in (select my_org_ids()));

drop policy if exists "members read behavior_values" on behavior_values;
create policy "members read behavior_values" on behavior_values for select
  using (exists (select 1 from behaviors b where b.id = behavior_values.behavior_id and b.org_id in (select my_org_ids())));
drop policy if exists "members read behavior_rituals" on behavior_rituals;
create policy "members read behavior_rituals" on behavior_rituals for select
  using (exists (select 1 from behaviors b where b.id = behavior_rituals.behavior_id and b.org_id in (select my_org_ids())));
drop policy if exists "members read behavior categories" on behavior_categories;
create policy "members read behavior categories" on behavior_categories for select
  using (exists (select 1 from behaviors b where b.id = behavior_categories.behavior_id and b.org_id in (select my_org_ids())));
drop policy if exists "members read ritual systems" on ritual_systems;
create policy "members read ritual systems" on ritual_systems for select
  using (exists (select 1 from rituals r where r.id = ritual_systems.ritual_id and r.org_id in (select my_org_ids())));

-- The editors' write policies covered every command, reads included, so each
-- read still ran can_edit per row. Same writes, now one policy per write
-- command; reading is the policies above (an editor is always a member).
do $$
declare x record;
begin
  for x in select * from (values
    ('values_', 'champions write values_', 'org_id in (select my_editor_org_ids())'),
    ('system_categories', 'champions write system_categories', 'org_id in (select my_editor_org_ids())'),
    ('placements', 'champions write placements', 'org_id in (select my_editor_org_ids())'),
    ('rituals', 'champions write rituals', 'org_id in (select my_editor_org_ids())'),
    ('behaviors', 'champions write behaviors', 'org_id in (select my_editor_org_ids())'),
    ('behavior_values', 'champions write behavior_values', 'exists (select 1 from behaviors b where b.id = behavior_values.behavior_id and b.org_id in (select my_editor_org_ids()))'),
    ('behavior_rituals', 'champions write behavior_rituals', 'exists (select 1 from behaviors b where b.id = behavior_rituals.behavior_id and b.org_id in (select my_editor_org_ids()))'),
    ('behavior_categories', 'editors write behavior categories', 'exists (select 1 from behaviors b where b.id = behavior_categories.behavior_id and b.org_id in (select my_editor_org_ids()))')
  ) v(t, pol, cond) loop
    execute format('drop policy if exists %I on %I', x.pol, x.t);
    execute format('create policy %I on %I for insert with check (%s)', x.pol || ' (add)', x.t, x.cond);
    execute format('create policy %I on %I for update using (%s) with check (%s)', x.pol || ' (change)', x.t, x.cond, x.cond);
    execute format('create policy %I on %I for delete using (%s)', x.pol || ' (remove)', x.t, x.cond);
  end loop;
end $$;
