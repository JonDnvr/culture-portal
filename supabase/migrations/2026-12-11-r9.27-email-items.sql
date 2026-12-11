-- R9.27 Replies by email, part 2: Miles changes and adds the person's own
-- items from a reply. Each change runs as that person (so history says who),
-- marked "by email", and its history line links to the change for Undo.
-- Additive.

-- Which emailed change made a history line, for its Undo.
alter table item_events add column if not exists change_id text;

alter table email_changes drop constraint if exists email_changes_kind_check;
alter table email_changes add constraint email_changes_kind_check
  check (kind in ('answer', 'done', 'rating', 'item', 'item_new'));
alter table email_changes add column if not exists item_id uuid references items(id) on delete cascade;
alter table email_changes add column if not exists ritual_n int;

-- Undo all: one key for every change a reply made.
alter table inbound_emails add column if not exists undo_key text unique;

-- The person sees their own emailed replies and changes in the portal.
drop policy if exists "own inbound" on inbound_emails;
create policy "own inbound" on inbound_emails for select using (user_id = auth.uid());
drop policy if exists "own email changes" on email_changes;
create policy "own email changes" on email_changes for select using (user_id = auth.uid());

-- Runs the rest of a transaction as this person: auth.uid() and history's "by".
create or replace function email_act_as(p_user uuid, p_change text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('cp.via', 'email', true);
  perform set_config('cp.change', coalesce(p_change, ''), true);
end $$;
revoke execute on function email_act_as(uuid, text) from public, anon, authenticated;

-- One change to one of the person's own items (they own it, or made it and
-- nobody owns it). Returns the item as it was before, for Undo.
create or replace function email_item_update(p_user uuid, p_item uuid, p_changes jsonb, p_change text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b items; r items;
begin
  select * into b from items where id = p_item;
  if not found or b.archived or not (b.owner_id = p_user or (b.owner_id is null and b.created_by = p_user)) then
    raise exception 'Not one of your items.';
  end if;
  perform email_act_as(p_user, p_change);
  update items set
    state    = case when p_changes ? 'state'    then p_changes->>'state'              else state end,
    due_on   = case when p_changes ? 'due_on'   then (p_changes->>'due_on')::date     else due_on end,
    priority = case when p_changes ? 'priority' then (p_changes->>'priority')::int    else priority end,
    title    = case when p_changes ? 'title'    then p_changes->>'title'              else title end,
    closed_at = case when p_changes ? 'state' and p_changes->>'state' in ('done','cancelled','dropped','solved') then coalesce(closed_at, now())
                     when p_changes ? 'state' then null else closed_at end,
    updated_at = now()
  where id = p_item returning * into r;
  update item_events set change_id = p_change where item_id = p_item and via = 'email' and change_id is null and at >= now();
  return jsonb_build_object('state', b.state, 'due_on', b.due_on, 'priority', b.priority, 'title', b.title);
end $$;
revoke execute on function email_item_update(uuid, uuid, jsonb, text) from public, anon, authenticated;

-- A new item, owned by the person, tied to the session it came from.
create or replace function email_item_create(p_user uuid, p_org uuid, p_fields jsonb, p_change text)
returns uuid language plpgsql security definer set search_path = public as $$
declare r items;
begin
  if not exists (select 1 from memberships where org_id = p_org and user_id = p_user) then raise exception 'Not a member.'; end if;
  perform email_act_as(p_user, p_change);
  insert into items (org_id, kind, level, team_id, title, body, owner_id, created_by, due_on, priority, issue_type, source, source_iteration_id, state)
  values (p_org, p_fields->>'kind', coalesce(p_fields->>'level', 'org'), (p_fields->>'team_id')::uuid, p_fields->>'title', nullif(p_fields->>'body', ''),
          p_user, p_user, (p_fields->>'due_on')::date, (p_fields->>'priority')::int, p_fields->>'issue_type', 'email',
          (p_fields->>'source_iteration_id')::uuid, 'open')
  returning * into r;
  update item_events set change_id = p_change where item_id = r.id and change_id is null;
  return r.id;
end $$;
revoke execute on function email_item_create(uuid, uuid, jsonb, text) from public, anon, authenticated;
