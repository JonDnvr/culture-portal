-- R9.13 Live mode. A session can run live: everyone opens it on their own
-- screen, the facilitator moves through the agenda, and every change shows on
-- every screen. Joining marks you in the room. Each person rates it 1 to 10,
-- with a comment only the facilitator reads; the numbers show once everyone
-- in the room has rated, or rating is closed. The facilitator ends it.

alter table iterations add column if not exists status           text check (status in ('live','closed'));  -- null: recorded the usual way
alter table iterations add column if not exists current_block    uuid;          -- the ritual on screen
alter table iterations add column if not exists live_blocks      jsonb not null default '[]'::jsonb;
  -- [{ ritual_id, min, skipped, added, seconds }] in agenda order, for this run only
alter table iterations add column if not exists block_started_at timestamptz;   -- when the block on screen opened
alter table iterations add column if not exists started_at       timestamptz;
alter table iterations add column if not exists ended_at         timestamptz;
alter table iterations add column if not exists ended_by         uuid references auth.users(id) on delete set null;
alter table iterations add column if not exists rating_closed_at timestamptz;
create index if not exists iterations_live on iterations (org_id) where status = 'live';

-- Who runs a live session: whoever started it, whoever leads it, or whoever runs its rhythm.
create or replace function can_lead_session(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from iterations i where i.id = p_iteration and (
    i.recorded_by = auth.uid() or i.run_by = auth.uid() or can_edit(i.org_id)
    or (i.rhythm_id is not null and can_run_rhythm(i.rhythm_id))));
$$;
grant execute on function can_lead_session(uuid) to authenticated;

-- The facilitator moves the agenda, skips or adds a block, and ends the session.
create or replace function live_set(p_iteration uuid, p_current uuid, p_blocks jsonb, p_end boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare i iterations;
begin
  select * into i from iterations where id = p_iteration;
  if not found or i.status is distinct from 'live' then raise exception 'This session is not live.'; end if;
  if not can_lead_session(p_iteration) then raise exception 'Only the facilitator moves the session.'; end if;
  update iterations set
    current_block = p_current,
    live_blocks = coalesce(p_blocks, live_blocks),
    block_started_at = case when p_current is distinct from i.current_block then now() else block_started_at end,
    status = case when p_end then 'closed' else 'live' end,
    ended_at = case when p_end then now() else null end,
    ended_by = case when p_end then auth.uid() else null end,
    run_seconds = case when p_end then greatest(0, extract(epoch from now() - coalesce(i.started_at, now()))::int) else run_seconds end,
    -- Ending records who was there: everyone in the room, and the team it ran for.
    practiced_user_ids = case when p_end then coalesce((select array_agg(p.user_id) from session_people p
                          where p.iteration_id = p_iteration and p.status in ('present','late','early')), '{}') else practiced_user_ids end,
    practiced_team_ids = case when p_end and i.team_id is not null then array[i.team_id] else practiced_team_ids end
   where id = p_iteration;
end $$;
grant execute on function live_set(uuid, uuid, jsonb, boolean) to authenticated;

-- ------------------------------------------------------------ joining

-- Anyone who can see a live session marks themselves in the room, or late.
drop policy if exists "join a live session" on session_people;
create policy "join a live session" on session_people for insert
  with check (user_id = auth.uid() and status in ('present','late')
    and exists (select 1 from iterations i where i.id = iteration_id and i.status = 'live' and is_member(i.org_id)
                and (i.rhythm_id is null or can_see_rhythm(i.rhythm_id))));
drop policy if exists "rejoin a live session" on session_people;
create policy "rejoin a live session" on session_people for update
  using (user_id = auth.uid() and exists (select 1 from iterations i where i.id = iteration_id and i.status = 'live'))
  with check (user_id = auth.uid() and status in ('present','late','early'));
drop policy if exists "facilitator marks the room" on session_people;
create policy "facilitator marks the room" on session_people for all
  using (can_lead_session(iteration_id)) with check (can_lead_session(iteration_id));

-- ------------------------------------------------------------ ratings

create table if not exists session_ratings (
  iteration_id uuid not null references iterations(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  rating       int not null check (rating between 1 and 10),
  comment      text,                    -- for the facilitator only
  rated_at     timestamptz not null default now(),
  primary key (iteration_id, user_id)
);
alter table session_ratings enable row level security;
drop policy if exists "rate a session" on session_ratings;
create policy "rate a session" on session_ratings for insert
  with check (user_id = auth.uid() and exists (select 1 from iterations i where i.id = iteration_id and is_member(i.org_id)));
drop policy if exists "change your rating" on session_ratings;
create policy "change your rating" on session_ratings for update using (user_id = auth.uid()) with check (user_id = auth.uid());
-- Your own rating, and every rating with its comment for the facilitator.
drop policy if exists "see ratings" on session_ratings;
create policy "see ratings" on session_ratings for select using (user_id = auth.uid() or can_lead_session(iteration_id));

-- The numbers, by name, for everyone: once all in the room have rated, or rating is closed.
create or replace function session_ratings_shown(p_iteration uuid)
returns table (user_id uuid, rating int) language sql stable security definer set search_path = public as $$
  select r.user_id, r.rating from session_ratings r join iterations i on i.id = r.iteration_id
   where r.iteration_id = p_iteration and is_member(i.org_id)
     and (i.rating_closed_at is not null
          or not exists (select 1 from session_people p
                          where p.iteration_id = p_iteration and p.status in ('present','late','early')
                            and not exists (select 1 from session_ratings x where x.iteration_id = p_iteration and x.user_id = p.user_id)));
$$;
grant execute on function session_ratings_shown(uuid) to authenticated;

create or replace function close_rating(p_iteration uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_lead_session(p_iteration) then raise exception 'Only the facilitator closes rating.'; end if;
  update iterations set rating_closed_at = now() where id = p_iteration;
end $$;
grant execute on function close_rating(uuid) to authenticated;

-- ------------------------------------------------------------ realtime

-- Changes to these reach every open screen, filtered by the same rules.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'iterations') then
    alter publication supabase_realtime add table iterations; end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'session_people') then
    alter publication supabase_realtime add table session_people; end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'session_ratings') then
    alter publication supabase_realtime add table session_ratings; end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'items') then
    alter publication supabase_realtime add table items; end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'item_weeks') then
    alter publication supabase_realtime add table item_weeks; end if;
end $$;
