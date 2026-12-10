-- R9.25 A team can be closed to joining: people ask, and whoever adds people
-- (leaders and up, or its starter) adds them or declines. Additive.

alter table teams add column if not exists closed boolean not null default false;

create table if not exists team_join_requests (
  id       uuid primary key default gen_random_uuid(),
  org_id   uuid not null references organizations(id) on delete cascade,
  team_id  uuid not null references teams(id) on delete cascade,
  user_id  uuid not null references auth.users(id) on delete cascade,
  asked_at timestamptz not null default now(),
  unique (team_id, user_id)
);
alter table team_join_requests enable row level security;
drop policy if exists "members see join requests" on team_join_requests;
create policy "members see join requests" on team_join_requests for select using (is_member(org_id));
drop policy if exists "ask to join" on team_join_requests;
create policy "ask to join" on team_join_requests for insert with check (user_id = auth.uid() and is_member(org_id));
drop policy if exists "withdraw or answer a request" on team_join_requests;
create policy "withdraw or answer a request" on team_join_requests for delete
  using (user_id = auth.uid() or can_lead(org_id)
         or exists (select 1 from teams t where t.id = team_id and t.created_by = auth.uid()));
