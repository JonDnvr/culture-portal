-- R10.7: the Inbox. Mentions of you and replies to you land here at once.
-- Everything else on records you follow is kept too, marked 'activity', so a
-- daily digest can be added later without changing this table.

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('mention', 'reply', 'activity')),
  record_kind text not null,
  record_id uuid not null,
  comment_id uuid references record_comments (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  text text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  digested_at timestamptz
);
create index if not exists notifications_user on notifications (user_id, org_id, created_at desc);
create index if not exists notifications_unread on notifications (user_id, org_id) where read_at is null;
alter table notifications enable row level security;
drop policy if exists "read my notifications" on notifications;
create policy "read my notifications" on notifications for select using (user_id = auth.uid());
drop policy if exists "mark my notifications" on notifications;
create policy "mark my notifications" on notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- A comment notifies whoever it replies to, whoever it names with @Name, and
-- (as activity) everyone following the record. Nobody is told twice, or about
-- their own words.
create or replace function notify_comment() returns trigger
language plpgsql security definer set search_path = public as $$
declare txt text := left(regexp_replace(new.body, '<[^>]+>', ' ', 'g'), 200);
begin
  if new.parent_id is not null then
    insert into notifications (org_id, user_id, kind, record_kind, record_id, comment_id, actor_id, text)
    select new.org_id, c.user_id, 'reply', new.kind, new.record_id, new.id, new.user_id, txt
      from record_comments c where c.id = new.parent_id and c.user_id <> new.user_id and c.user_id is not null;
  end if;
  insert into notifications (org_id, user_id, kind, record_kind, record_id, comment_id, actor_id, text)
  select new.org_id, m.user_id, 'mention', new.kind, new.record_id, new.id, new.user_id, txt
    from memberships m
   where m.org_id = new.org_id and m.user_id <> new.user_id and coalesce(btrim(m.display_name), '') <> ''
     and position(lower('@' || m.display_name) in lower(new.body)) > 0
     and not exists (select 1 from notifications n where n.comment_id = new.id and n.user_id = m.user_id);
  insert into notifications (org_id, user_id, kind, record_kind, record_id, comment_id, actor_id, text)
  select new.org_id, f.user_id, 'activity', new.kind, new.record_id, new.id, new.user_id, txt
    from record_follows f
   where f.org_id = new.org_id and f.kind = new.kind and f.record_id = new.record_id and f.user_id <> new.user_id
     and not exists (select 1 from notifications n where n.comment_id = new.id and n.user_id = f.user_id);
  return new;
end $$;
drop trigger if exists notify_comment on record_comments;
create trigger notify_comment after insert on record_comments for each row execute function notify_comment();

-- A new proposal is activity for followers.
create or replace function notify_proposal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text)
  select new.org_id, f.user_id, 'activity', new.kind, new.record_id, new.user_id, 'Proposed: ' || coalesce(new.short, '')
    from record_follows f
   where f.org_id = new.org_id and f.kind = new.kind and f.record_id = new.record_id and f.user_id <> new.user_id;
  return new;
end $$;
drop trigger if exists notify_proposal on proposals;
create trigger notify_proposal after insert on proposals for each row execute function notify_proposal();

-- The Inbox: newest first, with who and what, and the unread count.
create or replace function inbox(p_org uuid, p_limit int default 60) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_org) then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  return jsonb_build_object(
    'unread', (select count(*) from notifications where user_id = auth.uid() and org_id = p_org and read_at is null and kind in ('mention', 'reply')),
    'items', coalesce((select jsonb_agg(q.x order by q.at desc) from (
      select jsonb_build_object('id', n.id, 'kind', n.kind, 'record_kind', n.record_kind, 'record_id', n.record_id, 'text', n.text, 'at', n.created_at,
             'read', n.read_at is not null, 'name', member_name(p_org, n.actor_id), 'title', record_label(n.record_kind, n.record_id) ->> 'title') x, n.created_at at
        from notifications n where n.user_id = auth.uid() and n.org_id = p_org order by n.created_at desc limit greatest(1, least(p_limit, 200))) q), '[]'::jsonb));
end $$;
grant execute on function inbox(uuid, int) to authenticated;

create or replace function inbox_read(p_org uuid, p_ids uuid[] default null) returns void
language sql security definer set search_path = public as $$
  update notifications set read_at = now()
   where user_id = auth.uid() and org_id = p_org and read_at is null and (p_ids is null or id = any(p_ids));
$$;
grant execute on function inbox_read(uuid, uuid[]) to authenticated;
