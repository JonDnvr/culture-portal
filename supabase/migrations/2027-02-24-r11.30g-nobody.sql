-- R11.30: an owner, once set, is only ever changed to someone else. "None" is a state: before a first owner, or after
-- an owner leaves. Runs after r11.30e. Safe to run twice.

-- A signed-in person can't empty it, whether writing the row or through a function. Leaving or being removed, deleting
-- an account, and maintenance run without a signed-in person, so they still can.
create or replace function keep_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.owner_id is not null and new.owner_id is null and auth.uid() is not null
     and exists (select 1 from auth.users where id = old.owner_id) then
    raise exception 'An owner can be changed to someone else, not removed.';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['items', 'measures', 'themes', 'initiatives', 'rituals', 'system_categories', 'rhythms', 'behaviors'] loop
    execute format('drop trigger if exists keep_owner on %I', t);
    execute format('create trigger keep_owner before update of owner_id on %I for each row execute function keep_owner()', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
