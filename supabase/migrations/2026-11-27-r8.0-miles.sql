-- R8.0 Miles, the coach: the shared AI layer, its dollar meter and the
-- coach's private conversations. Additive only.
--
-- Every AI call is recorded in ai_runs with a cost in dollars from ai_prices,
-- so plan allowances hold whichever model or provider does the work.

-- What each model costs, per million tokens. The super user keeps this.
create table if not exists ai_prices (
  provider     text not null,
  model        text not null,
  input_per_m  numeric not null,
  output_per_m numeric not null,
  effective_on date not null default current_date,
  primary key (provider, model, effective_on)
);

-- Which provider and model does each job.
create table if not exists ai_models (
  job      text primary key,
  provider text not null,
  model    text not null
);

-- A flat monthly allowance per plan, in dollars, whatever the org's size.
create table if not exists ai_plan_limits (
  plan                  text primary key,
  monthly_allowance_usd numeric not null,
  -- One person can use at most this share of the org's month in a day.
  daily_person_share    numeric not null default 0.25
);

-- Per org: on or off, add-ons bought this month, and the coach's name.
create table if not exists ai_settings (
  org_id      uuid primary key references organizations(id) on delete cascade,
  enabled     boolean not null default true,
  addon_usd   numeric not null default 0,
  addon_month date,
  coach_name  text not null default 'Miles'
);

create table if not exists ai_runs (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references organizations(id) on delete cascade,
  user_id       uuid references auth.users(id) on delete set null,
  job           text not null,
  provider      text not null,
  model         text not null,
  input_tokens  int not null default 0,
  output_tokens int not null default 0,
  cost_usd      numeric not null default 0,
  ok            boolean not null default true,
  error         text,
  at            timestamptz not null default now()
);
create index if not exists ai_runs_org_at on ai_runs (org_id, at desc);
create index if not exists ai_runs_user_at on ai_runs (user_id, at desc);

-- Coach conversations are private to the person who had them.
create table if not exists coach_threads (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  title      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists coach_threads_user on coach_threads (user_id, updated_at desc);

create table if not exists coach_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references coach_threads(id) on delete cascade,
  role       text not null check (role in ('user','assistant')),
  content    text not null,
  page       jsonb,
  ai_run_id  uuid references ai_runs(id) on delete set null,
  rating     int check (rating in (-1, 1)),
  created_at timestamptz not null default now()
);
create index if not exists coach_messages_thread on coach_messages (thread_id, created_at);

alter table ai_prices      enable row level security;
alter table ai_models      enable row level security;
alter table ai_plan_limits enable row level security;
alter table ai_settings    enable row level security;
alter table ai_runs        enable row level security;
alter table coach_threads  enable row level security;
alter table coach_messages enable row level security;

drop policy if exists "super user manages prices" on ai_prices;
create policy "super user manages prices" on ai_prices for all
  using (is_platform_admin()) with check (is_platform_admin());
drop policy if exists "super user manages models" on ai_models;
create policy "super user manages models" on ai_models for all
  using (is_platform_admin()) with check (is_platform_admin());
drop policy if exists "anyone reads plan limits" on ai_plan_limits;
create policy "anyone reads plan limits" on ai_plan_limits for select using (auth.role() = 'authenticated');
drop policy if exists "super user manages plan limits" on ai_plan_limits;
create policy "super user manages plan limits" on ai_plan_limits for all
  using (is_platform_admin()) with check (is_platform_admin());

drop policy if exists "members read ai settings" on ai_settings;
create policy "members read ai settings" on ai_settings for select using (is_member(org_id) or is_platform_admin());
drop policy if exists "editors write ai settings" on ai_settings;
create policy "editors write ai settings" on ai_settings for all
  using (can_edit(org_id) or is_platform_admin()) with check (can_edit(org_id) or is_platform_admin());

-- Runs are written by the server only. You see your own; editors see the org's.
drop policy if exists "read own or org ai runs" on ai_runs;
create policy "read own or org ai runs" on ai_runs for select
  using (user_id = auth.uid() or can_edit(org_id) or is_platform_admin());

drop policy if exists "own coach threads" on coach_threads;
create policy "own coach threads" on coach_threads for all
  using (user_id = auth.uid()) with check (user_id = auth.uid() and is_member(org_id));
drop policy if exists "own coach messages" on coach_messages;
create policy "own coach messages" on coach_messages for select
  using (exists (select 1 from coach_threads t where t.id = thread_id and t.user_id = auth.uid()));
drop policy if exists "rate own coach messages" on coach_messages;
create policy "rate own coach messages" on coach_messages for update
  using (exists (select 1 from coach_threads t where t.id = thread_id and t.user_id = auth.uid()));

-- This month's spend against the allowance, for the coach panel and Admin.
create or replace function ai_usage(p_org uuid)
returns json language sql stable security definer set search_path = public as $$
  with m as (select date_trunc('month', now()) as start),
  lim as (
    select coalesce((select monthly_allowance_usd from ai_plan_limits where plan = effective_plan(p_org)), 0)
         + coalesce((select addon_usd from ai_settings s, m
                      where s.org_id = p_org and s.addon_month = (m.start)::date), 0) as allowance,
           coalesce((select daily_person_share from ai_plan_limits where plan = effective_plan(p_org)), 0.25) as share
  )
  select json_build_object(
    'allowance', round(lim.allowance, 4),
    'spent', round(coalesce((select sum(cost_usd) from ai_runs r, m where r.org_id = p_org and r.at >= m.start), 0), 4),
    'mine_today', round(coalesce((select sum(cost_usd) from ai_runs r
                                   where r.org_id = p_org and r.user_id = auth.uid()
                                     and r.at >= date_trunc('day', now())), 0), 4),
    'daily_cap', round(lim.allowance * lim.share, 4),
    'enabled', coalesce((select enabled from ai_settings where org_id = p_org), true),
    'coach_name', coalesce((select coach_name from ai_settings where org_id = p_org), 'Miles')
  )
  from lim
  where is_member(p_org) or is_platform_admin();
$$;

-- Seeds. Prices are per million tokens, set high on purpose (the design's
-- Mistral Medium 3.5 figure) so the meter never undercounts; check Mistral's
-- pricing page and correct them.
insert into ai_prices (provider, model, input_per_m, output_per_m, effective_on)
values ('mistral', 'mistral-medium-latest', 1.50, 7.50, '2026-01-01'),
       ('anthropic', 'claude-haiku-5-5', 0.10, 0.50, '2026-01-01')
on conflict do nothing;
insert into ai_models (job, provider, model) values ('coach', 'mistral', 'mistral-medium-latest')
on conflict (job) do nothing;
insert into ai_plan_limits (plan, monthly_allowance_usd) values ('free', 3), ('small', 3), ('unlimited', 5)
on conflict (plan) do nothing;

-- Pulse ratings by behavior for the coach: groups of three or more only, so
-- no one's score can be worked out.
create or replace function ai_pulse_by_behavior(p_org uuid)
returns table (behavior_id uuid, avg_score numeric, responses bigint, last_round int)
language sql stable security definer set search_path = public as $$
  select p.behavior_id, round(avg(p.score)::numeric, 2), count(*), max(p.round)
    from pulse_responses p
   where p.org_id = p_org
     and p.created_at >= now() - interval '180 days'
     and (is_member(p_org) or is_platform_admin())
   group by p.behavior_id
  having count(*) >= 3;
$$;

grant execute on function ai_usage(uuid) to authenticated;
grant execute on function ai_pulse_by_behavior(uuid) to authenticated;
grant select on ai_plan_limits, ai_settings, ai_runs to authenticated;
grant select, insert, update, delete on coach_threads to authenticated;
grant select, update on coach_messages to authenticated;
grant insert, update, delete on ai_settings, ai_prices, ai_models, ai_plan_limits to authenticated;
grant select on ai_prices, ai_models to authenticated;
