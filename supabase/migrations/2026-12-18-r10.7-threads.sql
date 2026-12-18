-- R10.7 Threads, phase 1: one Activity feed on every record.
-- Replies and behavior tags on comments, reactions, Follow, behaviors as a
-- record kind, and the gaps in an item's history closed.

-- Comments: behaviors can be commented on, replies go one level deep, and a
-- comment can tag the behaviors it shows ("Seen in action").
alter table record_comments drop constraint if exists record_comments_kind_check;
alter table record_comments add constraint record_comments_kind_check
  check (kind in ('item', 'iteration', 'story', 'recognition', 'award', 'behavior'));
alter table record_comments add column if not exists parent_id uuid references record_comments (id) on delete cascade;
alter table record_comments add column if not exists behavior_ids uuid[] not null default '{}';
create index if not exists record_comments_parent on record_comments (parent_id) where parent_id is not null;
create index if not exists record_comments_behaviors on record_comments using gin (behavior_ids);

create or replace function record_org(p_kind text, p_id uuid) returns uuid
language sql stable set search_path = public as $$
  select case p_kind
    when 'item' then (select org_id from items where id = p_id)
    when 'iteration' then (select org_id from iterations where id = p_id)
    when 'story' then (select org_id from stories where id = p_id)
    when 'recognition' then (select org_id from recognitions where id = p_id)
    when 'award' then (select org_id from award_grants where id = p_id)
    when 'behavior' then (select org_id from behaviors where id = p_id)
  end $$;

-- A reply answers a top-level comment on the same record.
create or replace function record_comment_reply() returns trigger
language plpgsql set search_path = public as $$
declare p record_comments;
begin
  if new.parent_id is null then return new; end if;
  select * into p from record_comments where id = new.parent_id;
  if p.id is null or p.parent_id is not null or p.kind <> new.kind or p.record_id <> new.record_id then
    raise exception 'A reply goes under a comment on the same record.';
  end if;
  return new;
end $$;
drop trigger if exists record_comment_reply on record_comments;
create trigger record_comment_reply before insert on record_comments for each row execute function record_comment_reply();

-- Reactions: Agree, Thanks, Insightful. One per person per target; a new one
-- replaces the old. comment_id null means a reaction to the record itself.
create table if not exists record_reactions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  kind text not null check (kind in ('item', 'iteration', 'story', 'recognition', 'award', 'behavior')),
  record_id uuid not null,
  comment_id uuid references record_comments (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  reaction text not null check (reaction in ('agree', 'thanks', 'insightful')),
  created_at timestamptz not null default now()
);
create unique index if not exists record_reactions_one on record_reactions (user_id, kind, record_id, coalesce(comment_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists record_reactions_on on record_reactions (kind, record_id);
alter table record_reactions enable row level security;
drop policy if exists "see reactions" on record_reactions;
create policy "see reactions" on record_reactions for select using (is_member(org_id) and record_org(kind, record_id) = org_id);
drop policy if exists "react" on record_reactions;
create policy "react" on record_reactions for insert with check (
  user_id = auth.uid() and is_member(org_id) and record_org(kind, record_id) = org_id
  and (comment_id is null or exists (select 1 from record_comments c where c.id = comment_id and c.kind = record_reactions.kind and c.record_id = record_reactions.record_id)));
drop policy if exists "unreact" on record_reactions;
create policy "unreact" on record_reactions for delete using (user_id = auth.uid());

-- Follow: on any record. Commenting follows you; unfollowing is allowed.
create table if not exists record_follows (
  org_id uuid not null references organizations (id) on delete cascade,
  kind text not null check (kind in ('item', 'iteration', 'story', 'recognition', 'award', 'behavior')),
  record_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, kind, record_id)
);
create index if not exists record_follows_on on record_follows (kind, record_id);
alter table record_follows enable row level security;
drop policy if exists "see follows" on record_follows;
create policy "see follows" on record_follows for select using (is_member(org_id) and record_org(kind, record_id) = org_id);
drop policy if exists "follow" on record_follows;
create policy "follow" on record_follows for insert with check (user_id = auth.uid() and is_member(org_id) and record_org(kind, record_id) = org_id);
drop policy if exists "unfollow" on record_follows;
create policy "unfollow" on record_follows for delete using (user_id = auth.uid());

create or replace function record_comment_follow() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into record_follows (org_id, kind, record_id, user_id) values (new.org_id, new.kind, new.record_id, new.user_id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists record_comment_follow on record_comments;
create trigger record_comment_follow after insert on record_comments for each row execute function record_comment_follow();

create or replace function item_follow() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.created_by is not null then
    insert into record_follows (org_id, kind, record_id, user_id) values (new.org_id, 'item', new.id, new.created_by) on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists item_follow on items;
create trigger item_follow after insert on items for each row execute function item_follow();

-- The counts, who reacted, and your own reaction, for a record or one comment.
create or replace function reaction_summary(p_kind text, p_id uuid, p_comment uuid) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'agree', count(*) filter (where reaction = 'agree'),
    'thanks', count(*) filter (where reaction = 'thanks'),
    'insightful', count(*) filter (where reaction = 'insightful'),
    'total', count(*),
    'mine', (select x.reaction from record_reactions x where x.kind = p_kind and x.record_id = p_id and x.comment_id is not distinct from p_comment and x.user_id = auth.uid()),
    'who', coalesce(jsonb_agg(jsonb_build_object('user_id', r.user_id, 'name', member_name(r.org_id, r.user_id), 'reaction', r.reaction) order by r.created_at), '[]'))
  from record_reactions r where r.kind = p_kind and r.record_id = p_id and r.comment_id is not distinct from p_comment $$;

-- Pick a reaction, change it, or take it back (null, or the same one again).
create or replace function react(p_kind text, p_id uuid, p_comment uuid, p_reaction text) returns void
language plpgsql set search_path = public as $$
declare o uuid := record_org(p_kind, p_id); cur text;
begin
  if o is null or not is_member(o) then raise exception 'You cannot react to that.'; end if;
  select reaction into cur from record_reactions where user_id = auth.uid() and kind = p_kind and record_id = p_id and comment_id is not distinct from p_comment;
  delete from record_reactions where user_id = auth.uid() and kind = p_kind and record_id = p_id and comment_id is not distinct from p_comment;
  if p_reaction is not null and p_reaction is distinct from cur then
    insert into record_reactions (org_id, kind, record_id, comment_id, reaction) values (o, p_kind, p_id, p_comment, p_reaction);
  end if;
end $$;
grant execute on function react(text, uuid, uuid, text) to authenticated;

create or replace function set_follow(p_kind text, p_id uuid, p_on boolean) returns void
language plpgsql set search_path = public as $$
declare o uuid := record_org(p_kind, p_id);
begin
  if o is null or not is_member(o) then raise exception 'You cannot follow that.'; end if;
  if p_on then insert into record_follows (org_id, kind, record_id) values (o, p_kind, p_id) on conflict do nothing;
  else delete from record_follows where user_id = auth.uid() and kind = p_kind and record_id = p_id; end if;
end $$;
grant execute on function set_follow(text, uuid, boolean) to authenticated;

-- A behavior's history: added, reworded (the old wording stays), moved.
create or replace function log_record_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k text := tg_argv[0];
  v text := coalesce(nullif(current_setting('cp.via', true), ''), 'portal');
  o jsonb; n jsonb; f text; i int; last_id uuid; long boolean;
begin
  if tg_op = 'INSERT' then
    insert into record_events (org_id, kind, record_id, field, via, by) values (new.org_id, k, new.id, 'created', v, auth.uid());
    return new;
  end if;
  o := to_jsonb(old); n := to_jsonb(new);
  for i in 1 .. tg_nargs - 1 loop
    f := tg_argv[i];
    continue when (o -> f) is not distinct from (n -> f);
    continue when k = 'iteration' and f = 'notes' and n ->> 'status' = 'live';
    long := f in ('body', 'notes', 'citation', 'description');
    select id into last_id from record_events
     where kind = k and record_id = new.id and field = f and by is not distinct from auth.uid() and at > now() - interval '10 minutes'
     order by at desc limit 1;
    if last_id is not null then
      update record_events set to_val = case when long then null else n ->> f end, at = now() where id = last_id;
      delete from record_events where id = last_id and not long and from_val is not distinct from n ->> f;
    else
      insert into record_events (org_id, kind, record_id, field, from_val, to_val, via, by)
      values (new.org_id, k, new.id, f, o ->> f, case when long then null else n ->> f end, v, auth.uid());
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists log_behavior on behaviors;
create trigger log_behavior after insert or update on behaviors for each row
  execute function log_record_event('behavior', 'title', 'description', 'category', 'archived');

-- An item's history also records its type, who sees it, what it is tied to
-- and the behaviors it practices.
CREATE OR REPLACE FUNCTION public.items_after_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  via text := coalesce(nullif(current_setting('cp.via', true), ''), 'portal');
  today date := portal_today();
begin
  if tg_op = 'INSERT' then
    insert into item_events (item_id, org_id, kind, to_val, via, by)
    values (new.id, new.org_id, 'created', new.kind, case when new.source = 'coach' then 'coach' else via end, auth.uid());
    return new;
  end if;
  if new.state is distinct from old.state then
    insert into item_events (item_id, org_id, kind, from_val, to_val, in_time, via, by)
    values (new.id, new.org_id, 'state', old.state, new.state,
            case when new.kind = 'commitment' and new.state = 'cancelled' then today <= coalesce(old.due_on, today) end,
            via, auth.uid());
  end if;
  if new.due_on is distinct from old.due_on then
    insert into item_events (item_id, org_id, kind, from_val, to_val, in_time, via, by)
    values (new.id, new.org_id, 'due', old.due_on::text, new.due_on::text,
            old.due_on is null or today <= old.due_on, via, auth.uid());
  end if;
  if new.owner_id is distinct from old.owner_id then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'owner', old.owner_id::text, new.owner_id::text, via, auth.uid());
  end if;
  if new.track is distinct from old.track then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'track', old.track, new.track, via, auth.uid());
  end if;
  if new.title is distinct from old.title then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'title', old.title, new.title, via, auth.uid());
  end if;
  if new.body is distinct from old.body then
    insert into item_events (item_id, org_id, kind, from_val, via, by) values (new.id, new.org_id, 'body', old.body, via, auth.uid());
  end if;
  if new.archived is distinct from old.archived then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'archived', old.archived::text, new.archived::text, via, auth.uid());
  end if;
  if new.priority is distinct from old.priority then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'priority', old.priority::text, new.priority::text, via, auth.uid());
  end if;
  if new.issue_type is distinct from old.issue_type then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'type', old.issue_type, new.issue_type, via, auth.uid());
  end if;
  if new.level is distinct from old.level then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'level', old.level, new.level, via, auth.uid());
  end if;
  if new.team_id is distinct from old.team_id then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'team', old.team_id::text, new.team_id::text, via, auth.uid());
  end if;
  if new.parent_id is distinct from old.parent_id then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'parent', old.parent_id::text, new.parent_id::text, via, auth.uid());
  end if;
  if new.behavior_ids is distinct from old.behavior_ids then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'behaviors', array_to_string(old.behavior_ids, ','), array_to_string(new.behavior_ids, ','), via, auth.uid());
  end if;
  return new;
end $function$;

-- One record, one shape, for the page, Miles and the MCP server.
CREATE OR REPLACE FUNCTION public.get_record(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  r jsonb; org uuid; title text; status text; at timestamptz; body text;
  by_ jsonb := '[]'; for_ jsonb := '[]'; ties jsonb := '[]'; bids uuid[] := '{}'; vids uuid[] := '{}';
  from_ jsonb := '[]'; to_ jsonb := '[]'; tid uuid;
begin
  if p_kind = 'item' then select to_jsonb(x) into r from items x where x.id = p_id;
  elsif p_kind = 'iteration' then select to_jsonb(x) into r from iterations x where x.id = p_id;
  elsif p_kind = 'story' then select to_jsonb(x) into r from stories x where x.id = p_id;
  elsif p_kind = 'recognition' then select to_jsonb(x) into r from recognitions x where x.id = p_id;
  elsif p_kind = 'award' then select to_jsonb(x) into r from award_grants x where x.id = p_id;
  elsif p_kind = 'behavior' then select to_jsonb(x) into r from behaviors x where x.id = p_id;
  end if;
  if r is null then return null; end if;
  org := (r ->> 'org_id')::uuid;

  if p_kind = 'item' then
    title := r ->> 'title'; status := r ->> 'state'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'body';
    if r ->> 'owner_id' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'owner_id', 'name', member_name(org, (r ->> 'owner_id')::uuid), 'role', 'owner'); end if;
    if r ->> 'created_by' is not null and r ->> 'created_by' is distinct from r ->> 'owner_id' then
      by_ := by_ || jsonb_build_object('id', r ->> 'created_by', 'name', member_name(org, (r ->> 'created_by')::uuid), 'role', 'added'); end if;
    if r ->> 'requested_by' is not null then for_ := for_ || jsonb_build_object('kind', 'person', 'id', r ->> 'requested_by', 'name', member_name(org, (r ->> 'requested_by')::uuid), 'role', 'asked'); end if;
    bids := array(select jsonb_array_elements_text(coalesce(r -> 'behavior_ids', '[]'))::uuid);
    select coalesce(jsonb_agg(l), '[]') into from_ from (
      select record_label('item', (r ->> 'parent_id')::uuid) l where r ->> 'parent_id' is not null
      union all select record_label('iteration', (r ->> 'source_iteration_id')::uuid) where r ->> 'source_iteration_id' is not null) z where l is not null;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (
      select record_label('item', i.id) l from items i where i.parent_id = p_id
      union all select record_label('iteration', t.id) from iterations t where t.about_item_id = p_id) z where l is not null;
    if r ->> 'parent_id' is not null then
      ties := ties || coalesce((select jsonb_build_object('kind', 'rock', 'id', i.id, 'name', i.title) from items i where i.id = (r ->> 'parent_id')::uuid and i.kind = 'rock'), '[]');
    end if;
    if r ->> 'measure_id' is not null then ties := ties || coalesce((select jsonb_build_object('kind', 'measure', 'id', m.id, 'name', m.name) from measures m where m.id = (r ->> 'measure_id')::uuid), '[]'); end if;
  elsif p_kind = 'iteration' then
    title := coalesce((select name from system_categories where id = (r ->> 'system_category_id')::uuid), (select name from rituals where id = (r ->> 'ritual_id')::uuid), 'Session');
    status := r ->> 'status'; at := (r ->> 'held_at')::timestamptz; body := r ->> 'notes';
    by_ := by_ || jsonb_build_object('id', coalesce(r ->> 'run_by', r ->> 'recorded_by'), 'name', member_name(org, coalesce(r ->> 'run_by', r ->> 'recorded_by')::uuid), 'role', 'ran');
    if (r ->> 'practiced_org')::boolean then for_ := for_ || jsonb_build_object('kind', 'org', 'id', org, 'name', (select name from organizations where id = org)); end if;
    for_ := for_ || coalesce((select jsonb_agg(jsonb_build_object('kind', 'team', 'id', tm.id, 'name', tm.name)) from teams tm where tm.id::text in (select jsonb_array_elements_text(coalesce(r -> 'practiced_team_ids', '[]')))), '[]');
    for_ := for_ || coalesce((select jsonb_agg(jsonb_build_object('kind', 'person', 'id', u, 'name', member_name(org, u::uuid), 'role', 'there')) from jsonb_array_elements_text(coalesce(r -> 'practiced_user_ids', '[]')) u), '[]');
    bids := array(select jsonb_array_elements_text(coalesce(r -> 'behavior_ids', '[]'))::uuid);
    select coalesce(jsonb_agg(l), '[]') into from_ from (
      select record_label('iteration', (r ->> 'parent_id')::uuid) l where r ->> 'parent_id' is not null
      union all select record_label('item', (r ->> 'about_item_id')::uuid) where r ->> 'about_item_id' is not null) z where l is not null;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (
      select record_label('item', i.id) l from items i where i.source_iteration_id = p_id
      union all select record_label('recognition', x.id) from recognitions x where x.from_id = p_id
      union all select record_label('story', s.id) from stories s where s.from_id = p_id
      union all select record_label('award', g.id) from award_grants g where g.from_id = p_id) z where l is not null;
    if r ->> 'about_measure_id' is not null then ties := ties || coalesce((select jsonb_build_object('kind', 'measure', 'id', m.id, 'name', m.name) from measures m where m.id = (r ->> 'about_measure_id')::uuid), '[]'); end if;
    if r ->> 'about_theme_id' is not null then ties := ties || coalesce((select jsonb_build_object('kind', 'theme', 'id', t.id, 'name', t.title) from themes t where t.id = (r ->> 'about_theme_id')::uuid), '[]'); end if;
  elsif p_kind = 'story' then
    title := 'Story'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'body';
    status := case when (r ->> 'is_draft')::boolean then 'draft' end;
    by_ := by_ || jsonb_build_object('id', r ->> 'author_id', 'name', coalesce(member_name(org, (r ->> 'author_id')::uuid), r ->> 'author_name'), 'role', 'wrote');
    if r ->> 'behavior_id' is not null then bids := array[(r ->> 'behavior_id')::uuid]; end if;
    if r ->> 'value_id' is not null then vids := array[(r ->> 'value_id')::uuid]; end if;
    if r ->> 'tie' in ('purpose', 'vision') then ties := ties || jsonb_build_object('kind', r ->> 'tie', 'id', org, 'name', initcap(r ->> 'tie')); end if;
    if r ->> 'from_id' is not null then from_ := coalesce((select jsonb_agg(l) from (select record_label(r ->> 'from_kind', (r ->> 'from_id')::uuid) l) z where l is not null), '[]'); end if;
  elsif p_kind = 'recognition' then
    title := coalesce(nullif(r ->> 'title', ''), 'Recognition'); at := (r ->> 'created_at')::timestamptz; body := r ->> 'body';
    status := case when (r ->> 'is_draft')::boolean then 'draft' end;
    by_ := by_ || jsonb_build_object('id', r ->> 'author_id', 'name', coalesce(member_name(org, (r ->> 'author_id')::uuid), r ->> 'author_name'), 'role', 'recognized');
    for_ := for_ || jsonb_build_object('kind', 'person', 'id', r ->> 'recipient_user_id', 'name', coalesce(member_name(org, (r ->> 'recipient_user_id')::uuid), r ->> 'recipient'), 'role', 'recognized');
    if r ->> 'behavior_id' is not null then bids := array[(r ->> 'behavior_id')::uuid]; end if;
    if r ->> 'from_id' is not null then from_ := coalesce((select jsonb_agg(l) from (select record_label(r ->> 'from_kind', (r ->> 'from_id')::uuid) l) z where l is not null), '[]'); end if;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (
      select record_label('award', g.id) l from award_grants g where g.from_id = p_id
      union all select record_label('story', s.id) from stories s where s.from_id = p_id) z where l is not null;
  elsif p_kind = 'behavior' then
    title := r ->> 'title'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'description';
    status := case when (r ->> 'archived')::boolean then 'archived' end;
    vids := array(select value_id from behavior_values where behavior_id = p_id);
  elsif p_kind = 'award' then
    title := coalesce((select name from award_types where id = (r ->> 'award_type_id')::uuid), 'Award'); at := (r ->> 'granted_at')::timestamptz; body := r ->> 'citation';
    status := case when (r ->> 'is_draft')::boolean then 'draft' end;
    by_ := by_ || jsonb_build_object('id', r ->> 'granted_by', 'name', coalesce(member_name(org, (r ->> 'granted_by')::uuid), r ->> 'granted_by_name'), 'role', 'gave');
    if r ->> 'recipient_user_id' is not null or r ->> 'recipient_name' is not null then
      for_ := for_ || jsonb_build_object('kind', 'person', 'id', r ->> 'recipient_user_id', 'name', coalesce(member_name(org, (r ->> 'recipient_user_id')::uuid), r ->> 'recipient_name'), 'role', 'awarded'); end if;
    vids := array(select value_id from award_type_values where award_type_id = (r ->> 'award_type_id')::uuid);
    if r ->> 'from_id' is not null then from_ := coalesce((select jsonb_agg(l) from (select record_label(r ->> 'from_kind', (r ->> 'from_id')::uuid) l) z where l is not null), '[]'); end if;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (select record_label('story', s.id) l from stories s where s.from_id = p_id) z where l is not null;
  end if;

  -- Ties shared by every kind: behaviors and their values, a theme, a team.
  vids := vids || array(select value_id from behavior_values where behavior_id = any(bids));
  ties := ties
    || coalesce((select jsonb_agg(jsonb_build_object('kind', 'value', 'id', v.id, 'name', v.name) order by v.position) from values_ v where v.id = any(vids)), '[]')
    || coalesce((select jsonb_agg(jsonb_build_object('kind', 'behavior', 'id', b.id, 'name', b.title, 'number', b.number) order by b.number) from behaviors b where b.id = any(bids)), '[]');
  if r ->> 'theme_id' is not null then ties := ties || coalesce((select jsonb_build_object('kind', 'theme', 'id', t.id, 'name', t.title) from themes t where t.id = (r ->> 'theme_id')::uuid), '[]'); end if;
  tid := (r ->> 'team_id')::uuid;
  if tid is not null then ties := ties || coalesce((select jsonb_build_object('kind', 'team', 'id', tm.id, 'name', tm.name) from teams tm where tm.id = tid), '[]'); end if;

  return jsonb_build_object(
    'kind', p_kind, 'id', p_id, 'org_id', org, 'title', title, 'status', status, 'date', at, 'body', body,
    'draft', coalesce((r ->> 'is_draft')::boolean, false), 'archived', coalesce((r ->> 'archived')::boolean, false),
    'by', by_, 'for', for_, 'ties', ties, 'led_from', from_, 'led_to', to_,
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'user_id', c.user_id, 'name', member_name(org, c.user_id), 'body', c.body, 'via', c.via, 'at', c.created_at, 'edited_at', c.edited_at,
        'parent_id', c.parent_id, 'behavior_ids', to_jsonb(c.behavior_ids), 'rx', reaction_summary(p_kind, p_id, c.id)) order by c.created_at)
      from record_comments c where c.kind = p_kind and c.record_id = p_id), '[]'),
    'rx', reaction_summary(p_kind, p_id, null),
    'followers', coalesce((select jsonb_agg(jsonb_build_object('user_id', f.user_id, 'name', member_name(org, f.user_id)) order by f.created_at) from record_follows f where f.kind = p_kind and f.record_id = p_id), '[]'),
    'following', exists (select 1 from record_follows f where f.kind = p_kind and f.record_id = p_id and f.user_id = auth.uid()),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'field', h.field, 'from_val', h.from_val, 'to_val', h.to_val, 'via', h.via, 'by', h.by, 'name', member_name(org, h.by), 'at', h.at, 'change_id', h.change_id) order by h.at desc)
      from (select * from record_history where kind = p_kind and record_id = p_id order by at desc limit 100) h), '[]'));
end $function$;
grant execute on function get_record(text, uuid) to authenticated;
