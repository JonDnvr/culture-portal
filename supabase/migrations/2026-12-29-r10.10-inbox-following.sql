-- R10.10: the Inbox's Following tab shows every comment on what you follow,
-- yours included, and each row opens the record at that comment.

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
  -- Everyone following sees it under Following, the writer too (already read), so the Inbox
  -- keeps the whole conversation on what you follow (R10.10).
  insert into notifications (org_id, user_id, kind, record_kind, record_id, comment_id, actor_id, text, read_at)
  select new.org_id, f.user_id, 'activity', new.kind, new.record_id, new.id, new.user_id, txt, case when f.user_id = new.user_id then now() end
    from record_follows f
   where f.org_id = new.org_id and f.kind = new.kind and f.record_id = new.record_id
     and not exists (select 1 from notifications n where n.comment_id = new.id and n.user_id = f.user_id);
  return new;
end $$;
drop trigger if exists notify_comment on record_comments;
create trigger notify_comment after insert on record_comments for each row execute function notify_comment();

do $$
declare d text;
begin
  d := pg_get_functiondef('public.inbox(uuid, int)'::regprocedure);
  d := replace(d, $x$jsonb_build_object('id', n.id, 'kind', n.kind,$x$, $x$jsonb_build_object('id', n.id, 'comment_id', n.comment_id, 'mine', n.actor_id = auth.uid(), 'kind', n.kind,$x$);
  execute d;
end $$;
