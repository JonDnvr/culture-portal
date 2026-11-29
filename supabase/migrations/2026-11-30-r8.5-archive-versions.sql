-- R8.5 A closed version can be archived: it stays in History, marked
-- archived, but leaves the trailing closes on Year and 3-year views and is
-- not given to Miles. Unarchiving brings it back. Additive.

alter table period_versions add column if not exists archived boolean not null default false;
alter table period_versions add column if not exists archived_at timestamptz;
alter table period_versions add column if not exists archived_by uuid references auth.users(id) on delete set null;

create or replace function set_version_archived(p_version uuid, p_archived boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v period_versions;
begin
  select * into v from period_versions where id = p_version;
  if v.id is null or not can_lead(v.org_id) then raise exception 'Only leaders, champions and admins can archive a version.'; end if;
  if v.status <> 'closed' then raise exception 'Only a closed version can be archived.'; end if;
  update period_versions
     set archived = coalesce(p_archived, false),
         archived_at = case when p_archived then now() end,
         archived_by = case when p_archived then auth.uid() end
   where id = p_version;
end $$;
grant execute on function set_version_archived(uuid, boolean) to authenticated;
