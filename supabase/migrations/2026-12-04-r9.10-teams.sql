-- R9.10 Teams that come and go. A person can be on any number of teams, and
-- the portal keeps the dates they joined and left. Anyone can start a team;
-- leaders and up (and whoever started a team) can add people, who are told
-- and can leave. Leader becomes an app role only: the rule that let a leader
-- see items owned by people on their team goes away.
--
-- memberships.team_id stays, kept in step with each person's earliest current
-- team, so older readers (the coach, share emails) keep working.

alter table teams add column if not exists purpose     text;
alter table teams add column if not exists created_by  uuid references auth.users(id) on delete set null default auth.uid();
alter table teams add column if not exists private     boolean not null default false;
alter table teams add column if not exists archived_at timestamptz;

create table if not exists team_members (
  id         uuid primary key default gen_random_uuid(),
  team_id    uuid not null references teams(id) on delete cascade,
  org_id     uuid not null references organizations(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  joined_on  date not null default current_date,
  left_on    date,
  added_by   uuid references auth.users(id) on delete set null,  -- null when they joined themselves
  seen_at    timestamptz,                                         -- when they saw that they were added
  created_at timestamptz not null default now(),
  check (left_on is null or left_on >= joined_on)
);
create unique index if not exists team_members_current on team_members (team_id, user_id) where left_on is null;
create index if not exists team_members_person on team_members (org_id, user_id);

-- Everyone's one team becomes their first membership, dated from when they joined the org.
insert into team_members (team_id, org_id, user_id, joined_on, seen_at)
select m.team_id, m.org_id, m.user_id, coalesce(m.created_at::date, current_date), now()
  from memberships m join teams t on t.id = m.team_id and t.org_id = m.org_id
 where m.team_id is not null
   and not exists (select 1 from team_members x where x.team_id = m.team_id and x.user_id = m.user_id);

-- ------------------------------------------------------------ helpers

create or replace function on_team(p_team uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from team_members where team_id = p_team and user_id = auth.uid() and left_on is null);
$$;

create or replace function my_teams(p_org uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select team_id from team_members where org_id = p_org and user_id = auth.uid() and left_on is null;
$$;

-- Kept for older callers: the earliest team you're on now.
create or replace function my_team(p_org uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select team_id from team_members where org_id = p_org and user_id = auth.uid() and left_on is null
   order by joined_on, created_at limit 1;
$$;

create or replace function can_see_team(p_team uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from teams t where t.id = p_team and is_member(t.org_id)
                 and (not t.private or can_edit(t.org_id) or t.created_by = auth.uid() or on_team(t.id)));
$$;

-- Leaders and up, and whoever started the team, add people to a team they can see.
create or replace function can_add_to_team(p_team uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from teams t where t.id = p_team and can_see_team(t.id)
                 and (can_lead(t.org_id) or t.created_by = auth.uid()));
$$;

grant execute on function on_team(uuid), my_teams(uuid), my_team(uuid), can_see_team(uuid), can_add_to_team(uuid) to authenticated;

-- ------------------------------------------------------------ teams

drop policy if exists "members read teams" on teams;
drop policy if exists "editors write teams" on teams;
drop policy if exists "see teams" on teams;
drop policy if exists "start teams" on teams;
drop policy if exists "manage teams" on teams;
drop policy if exists "editors delete teams" on teams;
-- Read from the row itself, so a team just inserted can be returned to whoever made it.
create policy "see teams" on teams for select
  using (is_member(org_id) and (not private or can_edit(org_id) or created_by = auth.uid() or on_team(id)));
-- Anyone in the org starts a team.
create policy "start teams" on teams for insert with check (is_member(org_id) and (created_by = auth.uid() or can_edit(org_id)));
-- Whoever started it, and admins, rename or archive it.
create policy "manage teams" on teams for update
  using (can_edit(org_id) or created_by = auth.uid()) with check (can_edit(org_id) or created_by = auth.uid());
create policy "editors delete teams" on teams for delete using (can_edit(org_id));

-- ------------------------------------------------------------ team_members

alter table team_members enable row level security;
drop policy if exists "see team members" on team_members;
drop policy if exists "join or add" on team_members;
drop policy if exists "keep or leave" on team_members;
drop policy if exists "remove members" on team_members;
create policy "see team members" on team_members for select using (is_member(org_id) and can_see_team(team_id));
-- Join an open team yourself, or add someone if you may.
create policy "join or add" on team_members for insert with check (
  org_id = (select t.org_id from teams t where t.id = team_id)
  and exists (select 1 from memberships m where m.org_id = team_members.org_id and m.user_id = team_members.user_id)
  and (
    (user_id = auth.uid() and exists (select 1 from teams t where t.id = team_id and not t.private and not t.archived))
    or can_add_to_team(team_id)));
create policy "keep or leave" on team_members for update
  using (user_id = auth.uid() or can_add_to_team(team_id))
  with check (user_id = auth.uid() or can_add_to_team(team_id));
create policy "remove members" on team_members for delete
  using (user_id = auth.uid() or can_add_to_team(team_id));

-- Who added whom is the database's to say, not the client's.
create or replace function team_members_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    if new.user_id = auth.uid() then
      new.added_by := null;
      new.seen_at := coalesce(new.seen_at, now());
    else
      new.added_by := auth.uid();
      new.seen_at := null;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists team_members_stamp on team_members;
create trigger team_members_stamp before insert on team_members for each row execute function team_members_stamp();

-- memberships.team_id follows the earliest current team.
create or replace function team_members_sync()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select distinct org_id, user_id from (
    select new.org_id, new.user_id where tg_op <> 'DELETE'
    union all select old.org_id, old.user_id where tg_op <> 'INSERT') x
  loop
    update memberships m set team_id = (
      select tm.team_id from team_members tm
       where tm.org_id = r.org_id and tm.user_id = r.user_id and tm.left_on is null
       order by tm.joined_on, tm.created_at limit 1)
     where m.org_id = r.org_id and m.user_id = r.user_id;
  end loop;
  return null;
end $$;
drop trigger if exists team_members_sync on team_members;
create trigger team_members_sync after insert or update or delete on team_members
  for each row execute function team_members_sync();

-- Leave a team. Before the team has held anything since you joined, it's as if
-- you were never on it; after that, you leave as of today and keep your history.
create or replace function leave_team(p_team uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r team_members;
begin
  select * into r from team_members where team_id = p_team and user_id = auth.uid() and left_on is null;
  if not found then return 'not_on'; end if;
  if r.joined_on = current_date or not exists (
       select 1 from iterations i
        where i.org_id = r.org_id and not i.is_draft and i.held_at::date >= r.joined_on
          and (i.team_id = p_team or p_team = any(coalesce(i.practiced_team_ids, '{}')))) then
    delete from team_members where id = r.id;
    return 'removed';
  end if;
  update team_members set left_on = current_date where id = r.id;
  return 'left';
end $$;
grant execute on function leave_team(uuid) to authenticated;

-- ------------------------------------------------------------ who's on a team

-- Each person's teams, current and past, for everything a page shows by team.
drop function if exists org_people(uuid);
create or replace function org_people(p_org uuid)
returns table (user_id uuid, display_name text, role text, team_id uuid, avatar_path text, in_org boolean, teams jsonb)
language sql stable security definer set search_path = public as $$
  select m.user_id, coalesce(m.display_name, m.email), m.role::text, m.team_id, m.avatar_path, true,
         coalesce((select jsonb_agg(jsonb_build_object('team_id', tm.team_id, 'from', tm.joined_on, 'to', tm.left_on)
                                    order by tm.joined_on)
                     from team_members tm
                    where tm.org_id = p_org and tm.user_id = m.user_id and can_see_team(tm.team_id)), '[]'::jsonb)
    from memberships m
   where m.org_id = p_org and is_member(p_org)
  union all
  select pa.user_id,
         coalesce(u.raw_user_meta_data->>'display_name', u.email),
         'owner', null::uuid, pa.avatar_path, false, '[]'::jsonb
    from platform_admins pa
    join auth.users u on u.id = pa.user_id
   where is_member(p_org)
     and not exists (select 1 from memberships m2 where m2.user_id = pa.user_id and m2.org_id = p_org);
$$;
grant execute on function org_people(uuid) to authenticated;

-- A team award goes to the team's people on the day it's published.
create or replace function snapshot_award_recipients()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if not (old.is_draft and not new.is_draft) then return new; end if;
    delete from award_grant_recipients where grant_id = new.id;
  end if;
  if new.team_id is not null then
    insert into award_grant_recipients (grant_id, user_id)
    select new.id, tm.user_id from team_members tm where tm.team_id = new.team_id and tm.left_on is null
    on conflict do nothing;
  else
    insert into award_grant_recipients (grant_id, user_id) values (new.id, new.recipient_user_id)
    on conflict do nothing;
  end if;
  return new;
end $$;

-- ------------------------------------------------------------ seeing items

-- Team items are seen by the team's people. Leader opens features, not a
-- view of teammates' items.
create or replace function can_see_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id) and case
    when i.level = 'private' then i.owner_id = auth.uid() or i.created_by = auth.uid()
    else (
      can_edit(i.org_id)
      or i.owner_id = auth.uid() or i.created_by = auth.uid() or i.requested_by = auth.uid()
      or (i.level = 'org' and not i.is_draft)
      or (i.level = 'team' and not i.is_draft and i.team_id is not null and on_team(i.team_id))
      -- Earlier owners keep read access to what they held.
      or exists (select 1 from item_events e where e.item_id = i.id and e.kind = 'owner' and e.from_val = auth.uid()::text)
    ) end;
$$;
