-- R10.8: a Decide Async round is a round of proposals on the item. Everyone
-- asked gets an Inbox item ('asked') and follows the item. Who follows on
-- their own: an item's owner and creator, anyone asked, anyone mentioned.

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check check (kind in ('mention', 'reply', 'activity', 'asked'));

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
  -- Whoever is mentioned follows the record from then on (R10.8).
  insert into record_follows (org_id, kind, record_id, user_id)
  select new.org_id, new.kind, new.record_id, n.user_id from notifications n where n.comment_id = new.id and n.kind = 'mention'
  on conflict do nothing;
  insert into notifications (org_id, user_id, kind, record_kind, record_id, comment_id, actor_id, text)
  select new.org_id, f.user_id, 'activity', new.kind, new.record_id, new.id, new.user_id, txt
    from record_follows f
   where f.org_id = new.org_id and f.kind = new.kind and f.record_id = new.record_id and f.user_id <> new.user_id
     and not exists (select 1 from notifications n where n.comment_id = new.id and n.user_id = f.user_id);
  return new;
end $$;
drop trigger if exists notify_comment on record_comments;
create trigger notify_comment after insert on record_comments for each row execute function notify_comment();

create or replace function inbox(p_org uuid, p_limit int default 60) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_org) then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  return jsonb_build_object(
    'unread', (select count(*) from notifications where user_id = auth.uid() and org_id = p_org and read_at is null and kind in ('mention', 'reply', 'asked')),
    'items', coalesce((select jsonb_agg(q.x order by q.at desc) from (
      select jsonb_build_object('id', n.id, 'kind', n.kind, 'record_kind', n.record_kind, 'record_id', n.record_id, 'text', n.text, 'at', n.created_at,
             'read', n.read_at is not null, 'name', member_name(p_org, n.actor_id), 'title', record_label(n.record_kind, n.record_id) ->> 'title') x, n.created_at at
        from notifications n where n.user_id = auth.uid() and n.org_id = p_org order by n.created_at desc limit greatest(1, least(p_limit, 200))) q), '[]'::jsonb));
end $$;
grant execute on function inbox(uuid, int) to authenticated;

create or replace function round_asked() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.about_item_id is null or new.status <> 'open' then return new; end if;
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text)
  select new.org_id, u, 'asked', 'item', new.about_item_id, coalesce(new.run_by, new.recorded_by),
         'asked for your view' || coalesce(' by ' || to_char(new.async_until at time zone 'UTC', 'Mon DD'), '')
    from unnest(coalesce(new.live_invites, '{}')) u
   where u <> coalesce(new.run_by, new.recorded_by, '00000000-0000-0000-0000-000000000000'::uuid)
     and not exists (select 1 from notifications n where n.user_id = u and n.kind = 'asked' and n.record_id = new.about_item_id and n.created_at >= coalesce(new.started_at, new.held_at, now() - interval '1 day'));
  insert into record_follows (org_id, kind, record_id, user_id)
  select new.org_id, 'item', new.about_item_id, u from unnest(coalesce(new.live_invites, '{}')) u
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists round_asked on iterations;
create trigger round_asked after insert or update of live_invites, status on iterations
  for each row execute function round_asked();

create or replace function follow_item_people() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into record_follows (org_id, kind, record_id, user_id)
  select new.org_id, 'item', new.id, u from unnest(array_remove(array[new.owner_id, new.created_by], null)) u
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists follow_item_people on items;
create trigger follow_item_people after insert or update of owner_id on items
  for each row execute function follow_item_people();
