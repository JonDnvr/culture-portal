-- R11.8.2 Practice ideas. An idea is a comment with a label, on a behavior whose
-- wording is final. Admins and champions can add one to the behavior's list. Also
-- a daily digest switch per organization, and one notice when drafts are finished.

alter table record_comments add column if not exists part text;
alter table record_comments add column if not exists added_at timestamptz;
alter table record_comments add column if not exists added_by uuid;
alter table record_comments add column if not exists added_text text;
alter table record_comments drop constraint if exists record_comments_part_check;
alter table record_comments add constraint record_comments_part_check check (part is null or part in ('tip', 'point', 'question'));

-- Runs as whoever is writing: a signed-in person can never mark their own comment
-- as added, or relabel or move one. add_idea() runs as the owner and can.
create or replace function guard_idea() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' and (new.added_at is not null or new.added_by is not null or new.added_text is not null) then
      raise exception 'Only an admin or champion can add an idea to the list.';
    end if;
    if tg_op = 'UPDATE' and ((new.part, new.added_at, new.added_by, new.added_text) is distinct from (old.part, old.added_at, old.added_by, old.added_text)
        or (old.part is not null and (new.kind, new.record_id, new.parent_id) is distinct from (old.kind, old.record_id, old.parent_id))) then
      raise exception 'You cannot change that.';
    end if;
  end if;
  if tg_op = 'INSERT' and new.part is not null and (new.kind <> 'behavior' or new.parent_id is not null
      or not exists (select 1 from behaviors b where b.id = new.record_id and b.org_id = new.org_id and not b.is_example and not b.is_draft and not b.archived)) then
    raise exception 'Ideas open once the wording is final.';
  end if;
  return new;
end $$;
drop trigger if exists guard_idea on record_comments;
create trigger guard_idea before insert or update on record_comments for each row execute function guard_idea();

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check
  check (kind in ('mention', 'reply', 'activity', 'asked', 'idea_added', 'invite', 'final'));

-- Appends an idea to the behavior's list, in the admin's words. Not a change of the
-- title or description, so no tag moves. A change waiting to be published gets the
-- line too, so publishing it does not drop it.
create or replace function add_idea(p_comment uuid, p_text text default null) returns void
language plpgsql security definer set search_path = public as $$
declare c record_comments; b behaviors; t text; col text;
begin
  select * into c from record_comments where id = p_comment for update;
  if c.id is null or c.part is null or not can_edit(c.org_id) then raise exception 'Only an admin or champion can add an idea to the list.'; end if;
  if c.added_at is not null then raise exception 'That one is already on the list.'; end if;
  select * into b from behaviors where id = c.record_id and org_id = c.org_id;
  if b.id is null or b.is_example or b.is_draft or b.archived then raise exception 'Ideas open once the wording is final.'; end if;
  t := btrim(coalesce(nullif(btrim(p_text), ''), c.body));
  col := case c.part when 'tip' then 'coaching_tips' when 'point' then 'teaching_points' else 'questions' end;
  execute format('update behaviors set %I = array_append(coalesce(%I, ''{}''), $1) where id = $2', col, col) using t, b.id;
  update behavior_changes set fields = jsonb_set(fields, array[col], (fields -> col) || to_jsonb(t))
   where behavior_id = b.id and fields ? col;
  update record_comments set added_at = now(), added_by = auth.uid(), added_text = t where id = c.id;
  if c.user_id is not null and c.user_id <> auth.uid() then
    insert into notifications (org_id, user_id, kind, record_kind, record_id, comment_id, actor_id, text)
    values (c.org_id, c.user_id, 'idea_added', 'behavior', b.id, c.id, auth.uid(), left(t, 200));
  end if;
end $$;
revoke all on function add_idea(uuid, text) from public, anon;
grant execute on function add_idea(uuid, text) to authenticated;

-- Make final also tells a behavior's followers, in the Inbox only.
create or replace function make_final(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid; n int;
begin
  o := record_org(p_kind, p_id);
  if p_kind not in ('behavior', 'value') or o is null or not can_edit(o) then raise exception 'You cannot do that.'; end if;
  if (select has_example_content from organizations where id = o) then raise exception 'Clear the example content first.'; end if;
  if p_kind = 'behavior' then
    update behaviors set is_example = false where id = p_id and is_example;
    get diagnostics n = row_count;
    if n > 0 then
      insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text)
      select o, f.user_id, 'final', 'behavior', p_id, auth.uid(), 'The wording is settled. You can add coaching tips, teaching points and questions.'
        from record_follows f join memberships m on m.org_id = f.org_id and m.user_id = f.user_id and not coalesce(m.inactive, false)
       where f.org_id = o and f.kind = 'behavior' and f.record_id = p_id and f.user_id <> auth.uid()
         and exists (select 1 from behaviors b where b.id = p_id and not b.is_draft and not b.archived);
    end if;
  else update values_ set is_example = false where id = p_id; end if;
end $$;

-- One Inbox notice and one email per person for the whole set, at most once a day.
alter table organizations add column if not exists ideas_invited_at timestamptz;
create or replace function invite_ideas(p_org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare b uuid; n int;
begin
  if not can_edit(p_org) then raise exception 'Only an admin or champion can invite people.'; end if;
  if (select has_example_content from organizations where id = p_org) then raise exception 'Clear the example content first.'; end if;
  -- The behavior of the week if it is final, else the first that is.
  select x.id into b from behaviors x join organizations o on o.id = x.org_id
   where x.org_id = p_org and not x.is_example and not x.is_draft and not x.archived
   order by (x.id is not distinct from o.weekly_behavior_id) desc, x.number limit 1;
  if b is null then return 0; end if;
  update organizations set ideas_invited_at = now() where id = p_org and (ideas_invited_at is null or ideas_invited_at < now() - interval '1 day');
  if not found then return 0; end if;
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text)
  select p_org, m.user_id, 'invite', 'behavior', b, auth.uid(), 'Add your coaching tips, teaching points and questions.'
    from memberships m where m.org_id = p_org and m.user_id is distinct from auth.uid() and m.user_id is not null and not coalesce(m.inactive, false);
  get diagnostics n = row_count;
  perform call_rhythm_emails(jsonb_build_object('ideasInvite', p_org, 'behavior', b, 'by', auth.uid()));
  return n;
end $$;
revoke all on function invite_ideas(uuid) from public, anon;
grant execute on function invite_ideas(uuid) to authenticated;

-- The daily digest is switched per organization, off for every one. digest_since
-- is when it was last turned on, so nothing older is ever sent.
alter table organizations add column if not exists digest_enabled boolean not null default false;
alter table organizations add column if not exists digest_since timestamptz;
create or replace function organizations_digest_since() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.digest_since := case when new.digest_enabled then now() end;
  else
    new.digest_since := case when new.digest_enabled and not old.digest_enabled then now() else old.digest_since end;
  end if;
  return new;
end $$;
drop trigger if exists organizations_digest_since on organizations;
create trigger organizations_digest_since before insert or update on organizations for each row execute function organizations_digest_since();

-- The Inbox says what kind of idea it was, and counts the new notices.
create or replace function inbox(p_org uuid, p_limit integer default 60) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_org) then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  return jsonb_build_object(
    'unread', (select count(*) from notifications where user_id = auth.uid() and org_id = p_org and read_at is null and kind <> 'activity'),
    'items', coalesce((select jsonb_agg(q.x order by q.at desc) from (
      select jsonb_build_object('id', n.id, 'comment_id', n.comment_id, 'mine', n.actor_id = auth.uid(), 'kind', n.kind, 'record_kind', n.record_kind, 'record_id', n.record_id, 'text', n.text, 'at', n.created_at,
             'part', c.part, 'read', n.read_at is not null, 'name', member_name(p_org, n.actor_id), 'title', record_label(n.record_kind, n.record_id) ->> 'title') x, n.created_at at
        from notifications n left join record_comments c on c.id = n.comment_id
       where n.user_id = auth.uid() and n.org_id = p_org order by n.created_at desc limit greatest(1, least(p_limit, 200))) q), '[]'::jsonb));
end $$;

-- A record's comments carry their label.
do $$
declare d text := pg_get_functiondef('get_record(text,uuid)'::regprocedure);
  a text := '''parent_id'', c.parent_id, ''behavior_ids''';
begin
  if d like '%''added_text'', c.added_text%' then return; end if;
  if position(a in d) = 0 then raise exception 'get_record: place not found'; end if;
  execute replace(d, a, '''part'', c.part, ''added_at'', c.added_at, ''added_text'', c.added_text, ' || a);
end $$;

notify pgrst, 'reload schema';
