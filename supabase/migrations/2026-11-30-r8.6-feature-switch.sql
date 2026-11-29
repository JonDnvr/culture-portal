-- R8.6 A per-org switch for Execute and Miles. Off by default; only the
-- super user can turn it on or off. With it off, an org keeps its measures
-- (under Measures in the rail) and sees no themes, rocks, items or Miles.
-- Additive.

alter table organizations add column if not exists execute_enabled boolean not null default false;

create or replace function organizations_guard_switch()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Direct SQL (no signed-in user) is the platform's own; anyone signed in must be the super user.
  if new.execute_enabled is distinct from old.execute_enabled and auth.uid() is not null and not is_platform_admin() then
    new.execute_enabled := old.execute_enabled;
  end if;
  return new;
end $$;
drop trigger if exists organizations_guard_switch on organizations;
create trigger organizations_guard_switch before update on organizations
  for each row execute function organizations_guard_switch();
