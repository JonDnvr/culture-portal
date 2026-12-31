-- R11.30: "Nobody" is a real choice of owner. Someone still has to own a private item, and an item with a round open.
-- Runs after r11.30e. Safe to run twice.

create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if position(now_ in d) > 0 then return; end if;
  if position(was in d) = 0 then raise exception 'Nothing to change in %: %', fn, was; end if;
  execute replace(d, was, now_);
end $$;

-- Only what a person writes is checked: leaving the organization clears owners as before.
create or replace function guard_item_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 or new.owner_id is not null then return new; end if;
  if tg_op = 'UPDATE' then
    if old.owner_id is null and new.level is not distinct from old.level then return new; end if;
    if old.owner_id is not null and not exists (select 1 from memberships where org_id = old.org_id and user_id = old.owner_id) then return new; end if;
  end if;
  if new.level = 'private' then raise exception 'A private one keeps an owner.'; end if;
  if exists (select 1 from iterations where about_item_id = new.id and status = 'open') then
    raise exception 'Someone has to decide. Keep an owner while a round is open.';
  end if;
  return new;
end $$;
drop trigger if exists guard_item_owner on items;
create trigger guard_item_owner before insert or update of owner_id, level on items for each row execute function guard_item_owner();

select pg_temp.patch('combine_rocks(uuid, uuid, text, uuid, text)',
  $a$if not exists (select 1 from memberships m where m.org_id = k.org_id and m.user_id = p_owner and not m.inactive) then$a$,
  $a$if p_owner is not null and not exists (select 1 from memberships m where m.org_id = k.org_id and m.user_id = p_owner and not m.inactive) then$a$);

-- A follow-up added while choosing a proposal: the all-zero id is how the screen says Nobody, since null already means
-- "whoever proposed it".
select pg_temp.patch(p.oid::regprocedure, 'coalesce(p_commit_owner, p.user_id)',
  'case when p_commit_owner = ''00000000-0000-0000-0000-000000000000'' then null else coalesce(p_commit_owner, p.user_id) end')
  from pg_proc p where p.proname = 'choose_proposal' and p.pronamespace = 'public'::regnamespace and p.prosrc like '%p_commit_owner%';

notify pgrst, 'reload schema';
