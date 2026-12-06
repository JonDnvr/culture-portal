-- R9.19 Async runs: a session people answer on their own time. It is open
-- until its deadline; each person answers each ritual in the portal, adds
-- items, rates it, and says they're done. It closes at the deadline (the
-- morning job) or when its facilitator closes it, and counts as held when
-- at least half the people it was for responded. Additive.

alter table iterations drop constraint if exists iterations_status_check;
alter table iterations add constraint iterations_status_check check (status in ('live', 'open', 'closed'));
alter table iterations add column if not exists async_until timestamptz;
alter table iterations add column if not exists async_note text;
alter table iterations add column if not exists async_invited int;
alter table iterations add column if not exists async_responded int;
alter table iterations add column if not exists async_reminded_at timestamptz;
create index if not exists iterations_open on iterations (org_id) where status = 'open';

-- Each person's answer to each ritual in the session.
create table if not exists session_answers (
  id           uuid primary key default gen_random_uuid(),
  iteration_id uuid not null references iterations(id) on delete cascade,
  ritual_id    uuid not null references rituals(id) on delete cascade,
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  answer       text not null,
  answered_at  timestamptz not null default now(),
  unique (iteration_id, ritual_id, user_id)
);
alter table session_answers enable row level security;
drop policy if exists "see answers" on session_answers;
create policy "see answers" on session_answers for select
  using (exists (select 1 from iterations i where i.id = iteration_id and is_member(i.org_id)));
drop policy if exists "answer while open" on session_answers;
create policy "answer while open" on session_answers for all
  using (user_id = auth.uid() and exists (select 1 from iterations i where i.id = iteration_id and i.status = 'open'))
  with check (user_id = auth.uid() and exists (select 1 from iterations i where i.id = iteration_id and i.status = 'open' and is_member(i.org_id)));
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'session_answers') then
    alter publication supabase_realtime add table session_answers; end if;
end $$;

-- Saying you're done marks you in, as joining a live session does.
drop policy if exists "join a live session" on session_people;
create policy "join a live session" on session_people for insert
  with check (user_id = auth.uid() and status in ('present','late')
    and exists (select 1 from iterations i where i.id = iteration_id and i.status in ('live','open') and is_member(i.org_id)
                and (i.rhythm_id is null or can_see_rhythm(i.rhythm_id))));
drop policy if exists "rejoin a live session" on session_people;
create policy "rejoin a live session" on session_people for update
  using (user_id = auth.uid() and exists (select 1 from iterations i where i.id = iteration_id and i.status in ('live','open')))
  with check (user_id = auth.uid() and status in ('present','late','early'));

-- Closing: by its facilitator any time, or by anyone (or the job) once past its
-- deadline. Who responded becomes who was there; each ritual answered counts
-- as run inside the session, crediting the behaviors its block carries.
create or replace function close_async(p_iteration uuid)
returns void language plpgsql security definer set search_path = public as $$
declare i iterations; who uuid[];
begin
  select * into i from iterations where id = p_iteration;
  if not found or i.status is distinct from 'open' then raise exception 'This session is not open.'; end if;
  if auth.uid() is not null and not can_lead_session(p_iteration) and (i.async_until is null or i.async_until > now()) then
    raise exception 'Only whoever leads it closes it before its deadline.'; end if;
  select coalesce(array_agg(distinct u), '{}') into who from (
    select user_id u from session_answers where iteration_id = p_iteration
    union select user_id from session_people where iteration_id = p_iteration and status in ('present','late','early')) x;
  if i.system_category_id is not null then
    insert into iterations (org_id, ritual_id, parent_id, behavior_ids, recorded_by, recorded_by_name, held_at, team_id)
    select i.org_id, (b->>'ritual_id')::uuid, i.id,
           coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(b->'behavior_ids', '[]'::jsonb)) x), '{}'),
           i.recorded_by, i.recorded_by_name, i.held_at, i.team_id
      from jsonb_array_elements(coalesce(i.live_blocks, '[]'::jsonb)) b
     where exists (select 1 from session_answers a where a.iteration_id = i.id and a.ritual_id = (b->>'ritual_id')::uuid)
       and not exists (select 1 from iterations c where c.parent_id = i.id and c.ritual_id = (b->>'ritual_id')::uuid);
  end if;
  update iterations set status = 'closed', ended_at = now(), ended_by = auth.uid(), async_responded = coalesce(array_length(who, 1), 0),
    practiced_user_ids = who,
    practiced_team_ids = case when team_id is not null then array[team_id] else practiced_team_ids end
   where id = p_iteration;
end $$;
grant execute on function close_async(uuid) to authenticated;

-- An async run closing sends its After rituals at 0 days, as a live one ending does.
create or replace function iterations_rhythm_emails()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.rhythm_id is null or new.scheduled_for is null or new.parent_id is not null
     or new.is_draft or new.status in ('live', 'open') then return new; end if;
  if tg_op = 'UPDATE' and not ((old.is_draft and not new.is_draft) or (old.status in ('live', 'open'))) then return new; end if;
  if exists (select 1 from organizations o where o.id = new.org_id and o.rhythm_emails_enabled and o.rhythms_enabled) then
    perform call_rhythm_emails(jsonb_build_object('orgId', new.org_id, 'rhythmId', new.rhythm_id, 'onDate', new.scheduled_for, 'event', 'session'));
  end if;
  return new;
end $$;
