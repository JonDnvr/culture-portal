-- R11.30: a behavior has one owner, the same field rituals and systems have. A leader may claim one nobody owns; only a
-- champion or admin sets, changes, or clears it after that. The typed owner on placements is retired: it stops being
-- required here and is dropped by r11.30f once the new site is live. Runs after r11.30d. Safe to run twice.

create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if position(now_ in d) > 0 then return; end if;
  if position(was in d) = 0 then raise exception 'Nothing to change in %: %', fn, was; end if;
  execute replace(d, was, now_);
end $$;

alter table behaviors add column if not exists owner_id uuid references auth.users (id) on delete set null;
create index if not exists behaviors_owner on behaviors (owner_id) where owner_id is not null;

-- is_example means an example only while the organization has example content; after that it means a draft, and a
-- draft can be owned.
create or replace function real_example(o uuid, flag boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(flag, false) and coalesce((select has_example_content from organizations where id = o), false);
$$;
revoke execute on function real_example(uuid, boolean) from public, anon, authenticated;

-- Checked for every write, direct or through a function.
create or replace function guard_behavior_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.owner_id is null then return new; end if;
  elsif new.owner_id is not distinct from old.owner_id then return new;
  -- Someone leaving, or being removed, ends their ownership.
  elsif new.owner_id is null and pg_trigger_depth() = 1
    and not exists (select 1 from memberships where org_id = old.org_id and user_id = old.owner_id) then return new;
  end if;
  if can_edit(new.org_id) or is_platform_admin() then return new; end if;
  if tg_op = 'UPDATE' and old.owner_id is null and new.owner_id = auth.uid() and can_lead(new.org_id) then return new; end if;
  raise exception 'Only a champion or admin can change the owner.';
end $$;
drop trigger if exists guard_behavior_owner on behaviors;
create trigger guard_behavior_owner before insert or update of owner_id on behaviors for each row execute function guard_behavior_owner();

-- As for rituals: someone in the organization, who then follows it.
drop trigger if exists record_owner on behaviors;
create trigger record_owner after insert or update of owner_id on behaviors for each row execute function record_owner('behavior');

select pg_temp.patch('leave_org(uuid, uuid)', $a$  update rituals set owner_id = null where org_id = p_org and owner_id = p_user;$a$,
  $a$  update behaviors set owner_id = null where org_id = p_org and owner_id = p_user;
  update rituals set owner_id = null where org_id = p_org and owner_id = p_user;$a$);

-- One Inbox notice to someone made an owner by somebody else. Claiming it yourself sends none.
alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check check (kind in
  ('mention', 'reply', 'activity', 'asked', 'idea_added', 'invite', 'final', 'dri', 'weekly', 'weekly_preview', 'recommend', 'miles_added', 'declined',
   'feature_ask', 'review_open', 'review_recap', 'owner'));

create or replace function tell_behavior_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.owner_id is null or auth.uid() is null or new.owner_id = auth.uid() or real_example(new.org_id, new.is_example) then return new; end if;
  if tg_op = 'UPDATE' then
    if new.owner_id is not distinct from old.owner_id then return new; end if;
  end if;
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text)
  values (new.org_id, new.owner_id, 'owner', 'behavior', new.id, auth.uid(), 'You can write how to practice it.');
  return new;
end $$;
drop trigger if exists tell_owner on behaviors;
create trigger tell_owner after insert or update of owner_id on behaviors for each row execute function tell_behavior_owner();

-- Two people claiming at once: the row lock makes the second see the first.
create or replace function claim_behavior(p_behavior uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b behaviors;
begin
  select * into b from behaviors where id = p_behavior for update;
  if b.id is null or not coalesce(is_member(b.org_id), false) or (b.is_draft and not can_edit(b.org_id)) then raise exception 'That is no longer there.'; end if;
  if not can_lead(b.org_id) then raise exception 'Only a leader can own one.'; end if;
  if coalesce(b.archived, false) or real_example(b.org_id, b.is_example) then raise exception 'That one can’t be owned.'; end if;
  if b.owner_id = auth.uid() then return; end if;
  if b.owner_id is not null then
    raise exception '% already owns this.', coalesce((select coalesce(display_name, email) from memberships where org_id = b.org_id and user_id = b.owner_id), 'Someone');
  end if;
  update behaviors set owner_id = auth.uid() where id = p_behavior;
end $$;
revoke execute on function claim_behavior(uuid) from public, anon;
grant execute on function claim_behavior(uuid) to authenticated;

-- An owner writes its practice content, and adds the team's ideas to its lists. Nothing else.
create or replace function can_practice(p_behavior uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select not coalesce(b.archived, false) and (can_edit(b.org_id) or (b.owner_id = auth.uid() and is_member(b.org_id)))
    from behaviors b where b.id = p_behavior), false);
$$;

select pg_temp.patch('add_idea(uuid, text)', $a$not can_edit(c.org_id) then$a$,
  $a$not (can_edit(c.org_id) or can_practice(c.record_id)) then$a$);

-- History: who changed the owner, and who changed how to practice it.
drop trigger if exists log_behavior on behaviors;
create trigger log_behavior after insert or update on behaviors for each row
  execute function log_record_event('behavior', 'title', 'description', 'category', 'archived', 'is_draft',
    'owner_id', 'quick_tip', 'hard_rule', 'failure_state', 'coaching_tips', 'teaching_points', 'questions');

alter table placements alter column owner drop not null;

notify pgrst, 'reload schema';
