-- R11.30: after Launch everyone follows every final behavior, and what changes on the behaviors you follow (how to
-- practice it, stories, recognition) arrives as one notice a day. Runs after r11.30e. Safe to run twice.

/* ------------------------------------------------- following */

create table if not exists behavior_launches (org_id uuid primary key references organizations(id) on delete cascade, at timestamptz not null default now());
create table if not exists behavior_unfollows (
  org_id uuid not null references organizations(id) on delete cascade, user_id uuid not null, behavior_id uuid not null,
  at timestamptz not null default now(), primary key (user_id, behavior_id));
alter table behavior_launches enable row level security;
alter table behavior_unfollows enable row level security;
revoke all on behavior_launches, behavior_unfollows from anon, authenticated;

create or replace function follow_behaviors(o uuid, p_user uuid default null, p_behavior uuid default null)
returns void language sql security definer set search_path = public as $$
  insert into record_follows (org_id, kind, record_id, user_id)
  select o, 'behavior', b.id, m.user_id from practice_final(o) b
    join memberships m on m.org_id = o and not coalesce(m.inactive, false) and (p_user is null or m.user_id = p_user)
   where (p_behavior is null or b.id = p_behavior)
     and not exists (select 1 from behavior_unfollows u where u.user_id = m.user_id and u.behavior_id = b.id)
  on conflict do nothing;
$$;
revoke execute on function follow_behaviors(uuid, uuid, uuid) from public, anon, authenticated;

-- Organizations that launched before this release are only marked: nobody there is made to follow anything now.
do $$ begin
  if not exists (select 1 from data_marks where mark = 'r11.30-launched') then
    insert into behavior_launches (org_id)
    select id from organizations o where exists (select 1 from culture_steps s where s.org_id = o.id and s.step = 'launch')
       or culture_evidence(o.id, 'launch', '-infinity', 'infinity') is not null
    on conflict do nothing;
    insert into data_marks (mark) values ('r11.30-launched');
  end if;
end $$;

-- The first Launch, run or recorded, brings everyone along. Later ones change nothing.
create or replace function behaviors_launched(o uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('cp.seeding', true), '') = 'on' then return; end if;
  insert into behavior_launches (org_id) values (o) on conflict do nothing;
  if found then perform follow_behaviors(o); end if;
end $$;
revoke execute on function behaviors_launched(uuid) from public, anon, authenticated;

create or replace function launch_step_follows() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.step = 'launch' then perform behaviors_launched(new.org_id); end if;
  return new;
end $$;
drop trigger if exists launch_step_follows on culture_steps;
create trigger launch_step_follows after insert on culture_steps for each row execute function launch_step_follows();

create or replace function launch_session_follows() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from system_categories s where s.id = new.system_category_id and s.seeded_from = 'culture_launch')
     and not exists (select 1 from behavior_launches l where l.org_id = new.org_id)
     and culture_evidence(new.org_id, 'launch', '-infinity', 'infinity') is not null then
    perform behaviors_launched(new.org_id);
  end if;
  return new;
end $$;
drop trigger if exists launch_session_follows on iterations;
create trigger launch_session_follows after insert or update of status, held_at, is_draft, archived on iterations
  for each row execute function launch_session_follows();

-- New members start with all; a behavior that becomes final is followed by everyone.
create or replace function member_follows() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from behavior_launches where org_id = new.org_id) then perform follow_behaviors(new.org_id, new.user_id); end if;
  return new;
end $$;
drop trigger if exists member_follows on memberships;
create trigger member_follows after insert or update of inactive on memberships for each row execute function member_follows();

create or replace function behavior_follows() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from behavior_launches where org_id = new.org_id) then perform follow_behaviors(new.org_id, null, new.id); end if;
  return new;
end $$;
drop trigger if exists behavior_follows on behaviors;
create trigger behavior_follows after insert or update of is_draft, archived, is_example on behaviors for each row execute function behavior_follows();

-- A person's own Unfollow is remembered, and their own Follow forgets it. Leaving and maintenance are neither.
create or replace function note_unfollow() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.kind = 'behavior' and old.user_id = auth.uid() then
      insert into behavior_unfollows (org_id, user_id, behavior_id) values (old.org_id, old.user_id, old.record_id) on conflict do nothing;
    end if;
    return old;
  end if;
  if new.kind = 'behavior' and new.user_id = auth.uid() then delete from behavior_unfollows where user_id = new.user_id and behavior_id = new.record_id; end if;
  return new;
end $$;
drop trigger if exists note_unfollow on record_follows;
create trigger note_unfollow after insert or delete on record_follows for each row execute function note_unfollow();

/* ------------------------------------------------- what changed */

-- One row per behavior, part, and day (per story or recognition), holding the latest wording. No foreign key to
-- behaviors: a second link breaks embeds, and a deleted one simply stops being read.
create table if not exists behavior_updates (
  id bigint generated always as identity primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  behavior_id uuid not null, part text not null, source_id uuid not null, quote text,
  actor_id uuid, day date not null default portal_today(), at timestamptz not null default now(),
  unique (org_id, day, behavior_id, part, source_id));
alter table behavior_updates enable row level security;
revoke all on behavior_updates from anon, authenticated;

create or replace function plain_cut(t text) returns text language sql immutable set search_path = public as $$
  select case when length(s) > 80 then rtrim(left(s, 79)) || '…' else s end
    from (select btrim(regexp_replace(regexp_replace(coalesce(t, ''), '<[^>]*>', ' ', 'g'), '\s+', ' ', 'g')) s) x;
$$;

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check check (kind in
  ('mention', 'reply', 'activity', 'asked', 'idea_added', 'invite', 'final', 'dri', 'weekly', 'weekly_preview', 'recommend', 'miles_added', 'declined',
   'feature_ask', 'review_open', 'review_recap', 'owner', 'behaviors'));
alter table notifications add column if not exists digested_through timestamptz;
create unique index if not exists notifications_behaviors_day on notifications (user_id, record_id) where kind = 'behaviors';

create or replace function note_behavior_update(o uuid, p_behavior uuid, p_part text, p_source uuid, p_quote text)
returns void language plpgsql security definer set search_path = public as $$
declare d date := portal_today(); me uuid := auth.uid();
begin
  if coalesce(current_setting('cp.seeding', true), '') = 'on' or coalesce(current_setting('cp.rollout', true), '') = 'on'
     or not exists (select 1 from practice_final(o) b where b.id = p_behavior) then return; end if;
  insert into behavior_updates (org_id, behavior_id, part, source_id, quote, actor_id, day)
  values (o, p_behavior, p_part, p_source, nullif(plain_cut(p_quote), ''), me, d)
  on conflict (org_id, day, behavior_id, part, source_id) do update set quote = excluded.quote, actor_id = excluded.actor_id, at = now();
  -- One notice each per day, unread again when something is added to it.
  insert into notifications (org_id, user_id, kind, record_kind, record_id, text)
  select o, f.user_id, 'behaviors', 'behaviors', md5(o::text || d::text)::uuid, d::text
    from record_follows f join memberships m on m.org_id = o and m.user_id = f.user_id and not coalesce(m.inactive, false)
   where f.org_id = o and f.kind = 'behavior' and f.record_id = p_behavior and f.user_id is distinct from me
  on conflict (user_id, record_id) where kind = 'behaviors' do update set read_at = null, digested_at = null, created_at = now();
end $$;
revoke execute on function note_behavior_update(uuid, uuid, text, uuid, text) from public, anon, authenticated;

create or replace function behavior_practice_updated() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := to_jsonb(old); n jsonb := to_jsonb(new); f text; parts text[] := '{}'; quote text; was jsonb;
begin
  foreach f in array array['quick_tip', 'hard_rule', 'failure_state', 'coaching_tips', 'teaching_points', 'questions'] loop
    if f in ('coaching_tips', 'teaching_points', 'questions') then
      was := coalesce(nullif(o -> f, 'null'), '[]');
      continue when was = coalesce(nullif(n -> f, 'null'), '[]') or coalesce(n -> f, 'null') in ('null', '[]');
      -- The newest line is the one nobody has seen.
      select x into quote from jsonb_array_elements_text(n -> f) with ordinality t(x, i) order by (was ? x), i desc limit 1;
    else
      continue when coalesce(o ->> f, '') = coalesce(n ->> f, '') or coalesce(btrim(n ->> f), '') = '';
      quote := n ->> f;
    end if;
    parts := parts || f;
  end loop;
  -- Several parts at once (an approval, or the edit form) are one update.
  if cardinality(parts) = 1 then perform note_behavior_update(new.org_id, new.id, parts[1], new.id, quote);
  elsif cardinality(parts) > 1 then perform note_behavior_update(new.org_id, new.id, 'practice', new.id, null);
  end if;
  return new;
end $$;
drop trigger if exists behavior_practice_updated on behaviors;
create trigger behavior_practice_updated after update of quick_tip, hard_rule, failure_state, coaching_tips, teaching_points, questions on behaviors
  for each row execute function behavior_practice_updated();

-- A story or recognition counts the moment it is posted.
create or replace function behavior_post_updated() returns trigger
language plpgsql security definer set search_path = public as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
begin
  if new.behavior_id is null or coalesce(new.is_draft, false) or coalesce(new.archived, false) or coalesce(new.is_example, false) then return new; end if;
  if o is not null and not coalesce((o ->> 'is_draft')::boolean, false) and o ->> 'behavior_id' = n ->> 'behavior_id' then return new; end if;
  perform note_behavior_update(new.org_id, new.behavior_id, tg_argv[0], new.id, coalesce(nullif(n ->> 'title', ''), n ->> 'body'));
  return new;
end $$;
drop trigger if exists behavior_story_updated on stories;
create trigger behavior_story_updated after insert or update of is_draft, behavior_id on stories
  for each row execute function behavior_post_updated('story');
drop trigger if exists behavior_recognition_updated on recognitions;
create trigger behavior_recognition_updated after insert or update of is_draft, behavior_id on recognitions
  for each row execute function behavior_post_updated('recognition');

-- The lines one person may read, newest first: still followed, still published, never their own doing.
create or replace function behavior_lines(o uuid, p_user uuid, p_day date default null, p_since timestamptz default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('behavior_id', u.behavior_id, 'number', b.number, 'title', b.title, 'part', u.part,
           'source_id', u.source_id, 'quote', u.quote, 'at', u.at) order by u.at desc, u.id desc), '[]')
    from behavior_updates u
    join behaviors b on b.id = u.behavior_id and not coalesce(b.archived, false) and not coalesce(b.is_draft, false) and not coalesce(b.is_example, false)
    join record_follows f on f.org_id = o and f.kind = 'behavior' and f.record_id = u.behavior_id and f.user_id = p_user
      and u.at > f.created_at   -- nothing from before they followed, such as what was written the morning of Launch
   where u.org_id = o and u.actor_id is distinct from p_user
     and (p_day is null or u.day = p_day) and (p_since is null or u.at > p_since)
     and case u.part
           when 'story' then exists (select 1 from stories s where s.id = u.source_id and not coalesce(s.is_draft, false) and not coalesce(s.archived, false))
           when 'recognition' then exists (select 1 from recognitions r where r.id = u.source_id and not coalesce(r.is_draft, false) and not coalesce(r.archived, false))
           else true end;
$$;
revoke execute on function behavior_lines(uuid, uuid, date, timestamptz) from public, anon, authenticated;
grant execute on function behavior_lines(uuid, uuid, date, timestamptz) to service_role;

create or replace function inbox(p_org uuid, p_limit integer default 60)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_org) then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  return jsonb_build_object(
    'unread', (select count(*) from notifications n where n.user_id = auth.uid() and n.org_id = p_org and n.read_at is null and n.kind <> 'activity'
                  and case when n.kind = 'behaviors' then behavior_lines(p_org, auth.uid(), n.text::date) <> '[]'::jsonb else true end),
    'items', coalesce((select jsonb_agg(q.x order by q.at desc) from (
      select jsonb_build_object('id', n.id, 'comment_id', n.comment_id, 'mine', n.actor_id = auth.uid(), 'kind', n.kind, 'record_kind', n.record_kind, 'record_id', n.record_id,
             'text', case when n.kind in ('weekly', 'weekly_preview', 'recommend', 'miles_added', 'feature_ask', 'behaviors') then null else n.text end, 'at', n.created_at,
             'part', c.part, 'read', n.read_at is not null, 'name', member_name(p_org, n.actor_id), 'lines', l.lines,
             'title', case when n.kind in ('weekly', 'weekly_preview', 'recommend', 'miles_added', 'feature_ask') then n.text
                      when n.kind = 'behaviors' then null
                      else coalesce(record_label(n.record_kind, n.record_id) ->> 'title', miles_record(p_org, n.record_kind, n.record_id) ->> 'title', case when n.record_kind = 'review' then 'Culture review' end) end) x, n.created_at at
        from notifications n left join record_comments c on c.id = n.comment_id
        left join lateral (select case when n.kind = 'behaviors' then behavior_lines(p_org, auth.uid(), n.text::date) end lines) l on true
       where n.user_id = auth.uid() and n.org_id = p_org and coalesce(l.lines, 'null'::jsonb) <> '[]'::jsonb
       order by n.created_at desc limit greatest(1, least(p_limit, 200))) q), '[]'::jsonb));
end $$;

notify pgrst, 'reload schema';
