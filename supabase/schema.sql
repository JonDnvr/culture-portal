-- Culture Portal schema for Supabase / Postgres
-- Run in the Supabase SQL editor, or: supabase db push

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------- organizations

create table organizations (
  id            uuid primary key default gen_random_uuid(),
  slug          text unique not null,
  name          text not null,
  subtitle      text,
  initials      text,
  accent        text default '#0E3A52',
  vision        text,
  mission       text,
  creed         text,
  -- Billing. Two paid tiers plus a free one; rates are per organization and
  -- set by the super user, so a client can be quoted their own price.
  plan          text default 'free' check (plan in ('free','small','unlimited')),
  billing_cycle text check (billing_cycle in ('monthly','yearly')),
  rate_small_monthly     numeric default 49,
  rate_small_yearly      numeric default 490,
  rate_unlimited_monthly numeric default 149,
  rate_unlimited_yearly  numeric default 1490,
  paid_through   date,
  -- A plan the organization has chosen but that is not yet paid for. Cleared
  -- when a payment is recorded, by the super user or by the Stripe webhook.
  pending_change jsonb,
  has_example_content boolean default false,
  cancel_at_period_end boolean default false,
  stripe_customer_id     text,
  stripe_subscription_id text,
  -- How far back "recent" reaches on behavior pages and in Conviction.
  recent_days   int default 45,
  -- How many behaviors a person is asked to rate when they sign in.
  pulse_per_signin int default 2,
  -- When on, the behavior of the week steps through the rotation with the
  -- calendar instead of being set by hand.
  auto_advance  boolean default false,
  weekly_behavior_id uuid,
  weekly_set_at timestamptz,
  created_at    timestamptz default now()
);

-- Several people can be admin; exactly one is the culture champion, whose
-- seat is the free tier and survives a lapsed subscription.
create type member_role as enum ('member','leader','admin','champion','owner');

-- One membership per person: a user belongs to exactly one organization and
-- can only ever see that organization's data. The super user is handled
-- separately, through platform_admins.
create table memberships (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade unique,
  role       member_role not null default 'member',
  display_name text,
  email      text,
  created_at timestamptz default now()
);
create index on memberships (org_id);
create unique index one_champion_per_org on memberships (org_id) where role = 'champion';

-- Horizon Line staff: access to every organization.
create table platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table billing_events (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  kind       text not null,
  stripe_id  text,
  detail     jsonb,
  created_at timestamptz default now()
);

-- Someone asking to join. The account exists but has no membership, so it
-- cannot sign in until an admin turns the request into one.
create table access_requests (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  user_id    uuid references auth.users(id) on delete set null,
  name       text not null,
  email      text not null,
  note       text,
  status     text not null default 'pending' check (status in ('pending','approved','declined')),
  created_at timestamptz default now()
);
create index on access_requests (org_id, status);

-- ---------------------------------------------------------------- helpers
-- security definer so policies can read memberships without recursing through RLS

-- Exposed to the client as an rpc so the app can tell whether to show the
-- organization switcher.
create or replace function is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins where user_id = auth.uid());
$$;

create or replace function org_role(p_org uuid)
returns member_role language sql stable security definer set search_path = public as $$
  select case when is_platform_admin() then 'owner'::member_role
    else (select role from memberships where org_id = p_org and user_id = auth.uid()) end;
$$;

create or replace function is_member(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select org_role(p_org) is not null;
$$;

-- Seats by tier. The free tier is the culture champion's own access, which
-- never lapses; an organization that stops paying keeps its content and its
-- champion, and everyone else is locked out.
create or replace function plan_seats(p_plan text)
returns int language sql immutable as $$
  select case p_plan when 'unlimited' then 2147483647 when 'small' then 9 else 1 end;
$$;

-- Current is worked out from the paid-through date. There is no separate flag
-- to fall out of step with it.
create or replace function billing_is_current(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select paid_through is not null and paid_through >= current_date
    from organizations where id = p_org;
$$;

create or replace function effective_plan(p_org uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when (select plan from organizations where id = p_org) = 'free' then 'free'
    when billing_is_current(p_org) then (select plan from organizations where id = p_org)
    else 'free'
  end;
$$;

create or replace function billing_status(p_org uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'plan', o.plan,
    'cycle', o.billing_cycle,
    'paid_through', o.paid_through,
    'current', billing_is_current(p_org),
    'lapsed', o.plan <> 'free' and not billing_is_current(p_org),
    'cancel_at_period_end', coalesce(o.cancel_at_period_end, false),
    'expiring', coalesce(o.cancel_at_period_end, false) and billing_is_current(p_org),
    'pending_change', o.pending_change,
    'seats_used', (select count(*) from memberships m where m.org_id = o.id),
    'seats_allowed', case when effective_plan(p_org) = 'unlimited' then null
                          else plan_seats(effective_plan(p_org)) end,
    'rates', json_build_object(
      'small', json_build_object('monthly', o.rate_small_monthly, 'yearly', o.rate_small_yearly),
      'unlimited', json_build_object('monthly', o.rate_unlimited_monthly, 'yearly', o.rate_unlimited_yearly))
  )
  from organizations o where o.id = p_org and is_member(p_org);
$$;

-- Seats are enforced in the database, not only in the interface.
create or replace function guard_seats()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  used int;
  allowed int;
begin
  if tg_op = 'UPDATE' and new.org_id = old.org_id then return new; end if;
  select count(*) into used from memberships where org_id = new.org_id;
  allowed := plan_seats(effective_plan(new.org_id));
  if used >= allowed and not is_platform_admin() then
    raise exception 'That plan covers % people and % are in use', allowed, used;
  end if;
  return new;
end $$;

create trigger memberships_guard_seats
  before insert or update on memberships
  for each row execute function guard_seats();

create or replace function can_edit(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select org_role(p_org) in ('admin','champion','owner');
$$;

create or replace function can_lead(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select org_role(p_org) in ('leader','admin','champion','owner');
$$;

-- ---------------------------------------------------------------- content

-- The five categories are shared across every organization.
create table categories (
  name           text primary key,
  question       text not null,
  considerations text,
  position       int  not null
);

create table values_ (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  name        text not null,
  description text,
  position    int default 0,
  is_example  boolean default false,
  unique (org_id, name)
);

create table system_categories (
  id       uuid primary key default gen_random_uuid(),
  org_id   uuid not null references organizations(id) on delete cascade,
  name     text not null,
  position int default 0,
  is_example boolean default false,
  unique (org_id, name)
);

create table behaviors (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  number      int  not null,
  title       text not null,
  description text not null,
  category    text references categories(name),
  quick_tip   text,
  coaching_tips  text[] default '{}',
  teaching_points text[] default '{}',
  questions   text[] default '{}',
  failure_state text,
  hard_rule   text,
  archived    boolean default false,
  is_example  boolean default false,
  created_at  timestamptz default now(),
  unique (org_id, number)
);
create index on behaviors (org_id);

alter table organizations
  add constraint organizations_weekly_fk
  foreign key (weekly_behavior_id) references behaviors(id) on delete set null;

create table behavior_values (
  behavior_id uuid references behaviors(id) on delete cascade,
  value_id    uuid references values_(id) on delete cascade,
  primary key (behavior_id, value_id)
);

-- A behavior applied to a system category, with the artifact that makes it real.
create table placements (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  behavior_id  uuid not null references behaviors(id) on delete cascade,
  system_category_id uuid not null references system_categories(id) on delete cascade,
  owner        text not null,
  cadence      text not null,
  artifact     text not null,
  template     text,
  created_at   timestamptz default now(),
  unique (behavior_id, system_category_id)
);

-- Rituals are written once and shared across behaviors.
create table rituals (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  -- A ritual that applies to every behavior rather than to a list of them:
  -- the weekly practice session is one of these.
  applies_to_all boolean default false,
  name        text not null,
  cadence     text not null,
  owner       text not null,
  description text,
  practice    text,
  created_at  timestamptz default now()
);

create table behavior_rituals (
  behavior_id uuid references behaviors(id) on delete cascade,
  ritual_id   uuid references rituals(id) on delete cascade,
  primary key (behavior_id, ritual_id)
);

-- ---------------------------------------------------------------- activity

create table stories (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  behavior_id uuid not null references behaviors(id) on delete cascade,
  author_id   uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  body        text not null,
  created_at  timestamptz default now()
);
create index on stories (org_id, created_at desc);

create table story_attachments (
  id           uuid primary key default gen_random_uuid(),
  story_id     uuid not null references stories(id) on delete cascade,
  storage_path text not null,          -- bucket: story-media, key: {org_id}/{story_id}/{filename}
  file_name    text not null,
  mime_type    text,
  byte_size    bigint,
  kind         text check (kind in ('image','video','file')) default 'file',
  created_at   timestamptz default now()
);

create table story_shares (
  id         uuid primary key default gen_random_uuid(),
  story_id   uuid not null references stories(id) on delete cascade,
  sent_by    uuid not null references auth.users(id),
  recipients text[] not null,
  note       text,
  sent_at    timestamptz default now(),
  status     text default 'sent'
);

create table recognitions (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  behavior_id uuid not null references behaviors(id) on delete cascade,
  author_id   uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  recipient   text not null,
  body        text not null,
  created_at  timestamptz default now()
);
create index on recognitions (org_id, created_at desc);

-- One recorded run of a ritual. Recency and count on Conviction come from here.
create table iterations (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  ritual_id    uuid not null references rituals(id) on delete cascade,
  behavior_ids uuid[] default '{}',
  recorded_by  uuid references auth.users(id),
  recorded_by_name text,
  held_at      timestamptz not null default now(),
  notes        text,
  created_at   timestamptz default now()
);
create index on iterations (org_id, held_at desc);
create index on iterations using gin (behavior_ids);

create table iteration_attachments (
  id           uuid primary key default gen_random_uuid(),
  iteration_id uuid not null references iterations(id) on delete cascade,
  storage_path text not null,
  file_name    text not null,
  mime_type    text,
  byte_size    bigint,
  kind         text check (kind in ('image','video','file')) default 'file'
);

create table recognition_attachments (
  id             uuid primary key default gen_random_uuid(),
  recognition_id uuid not null references recognitions(id) on delete cascade,
  storage_path   text not null,
  file_name      text not null,
  mime_type      text,
  byte_size      bigint,
  kind           text check (kind in ('image','video','file')) default 'file'
);

-- Measures are defined once; a value is recorded per period.
create table measures (
  id       uuid primary key default gen_random_uuid(),
  org_id   uuid not null references organizations(id) on delete cascade,
  name     text not null,
  note     text,
  position int default 0
);

create table measure_entries (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  period      text not null,
  values      jsonb not null default '{}'::jsonb,   -- { measure_id: "64%" }
  recorded_by_name text,
  recorded_at timestamptz default now()
);

-- ---------------------------------------------------------------- measurement

-- Two behaviors per sign-in. A round closes once every behavior has been
-- scored by a quarter of the organization; then the next round opens.
create table pulse_responses (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  behavior_id uuid not null references behaviors(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  round       int not null default 1,
  score       int not null check (score between 1 and 5),
  created_at  timestamptz default now(),
  unique (round, behavior_id, user_id)
);

create or replace function pulse_status(p_org uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare
  members int;
  target  int;
  r       int;
  covered int;
  total   int;
begin
  if not is_member(p_org) then raise exception 'Not a member of that organization'; end if;

  select count(*) into members from memberships where org_id = p_org;
  target := greatest(1, ceil(coalesce(members,1) * 0.25));
  select coalesce(max(round),1) into r from pulse_responses where org_id = p_org;
  -- Example content is not rated, so it does not count toward a round.
  select count(*) into total from behaviors
   where org_id = p_org and archived = false and not is_example;

  select count(*) into covered from behaviors b
   where b.org_id = p_org and b.archived = false and not b.is_example
     and (select count(*) from pulse_responses p
           where p.behavior_id = b.id and p.round = r) >= target;

  -- Every behavior covered means the round is finished; the next one opens.
  if total > 0 and covered >= total then
    r := r + 1;
    covered := 0;
  end if;

  return json_build_object('round', r, 'target', target, 'scored', covered, 'total', total);
end $$;

-- The two behaviors to put in front of the caller: the least-answered ones
-- they have not scored in this round.
create or replace function pulse_assignment(p_org uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare
  st json;
  r int;
  target int;
begin
  st := pulse_status(p_org);
  r := (st->>'round')::int;
  target := (st->>'target')::int;

  return json_build_object(
    'round', r,
    'target', target,
    'behaviors', coalesce((
      select json_agg(x) from (
        select b.id, b.number, b.title, b.description, b.category
          from behaviors b
         where b.org_id = p_org and b.archived = false
           and not exists (select 1 from pulse_responses p
                            where p.behavior_id = b.id and p.round = r and p.user_id = auth.uid())
           and not b.is_example
           and (select count(*) from pulse_responses p
                 where p.behavior_id = b.id and p.round = r) < target
         order by (select count(*) from pulse_responses p
                    where p.behavior_id = b.id and p.round = r), b.number
         limit (select coalesce(pulse_per_signin, 2) from organizations where id = p_org)
      ) x), '[]'::json)
  );
end $$;

-- Average and spread per behavior. Spread is the diagnostic, not the average.
create or replace view behavior_pulse as
select
  b.id as behavior_id,
  b.org_id,
  b.number,
  b.title,
  round(avg(r.score)::numeric, 2)          as avg_score,
  round(coalesce(stddev_samp(r.score),0)::numeric, 2) as spread,
  count(r.id)                              as responses
from behaviors b
left join pulse_responses r on r.behavior_id = b.id
group by b.id, b.org_id, b.number, b.title;

-- Behaviors reinforced in fewer than two systems: the coverage gap report.
create or replace view behavior_coverage as
select
  b.id as behavior_id, b.org_id, b.number, b.title,
  count(p.id) as placement_count,
  count(p.id) filter (where p.template is not null) as template_count,
  (select count(*) from behavior_rituals br where br.behavior_id = b.id) as ritual_count,
  (select count(*) from iterations it where b.id = any(it.behavior_ids)) as iteration_count,
  (select max(it.held_at) from iterations it where b.id = any(it.behavior_ids)) as last_run,
  (count(p.id) < 2) as is_gap
from behaviors b
left join placements p on p.behavior_id = b.id
where b.archived = false
group by b.id, b.org_id, b.number, b.title;

-- ---------------------------------------------------------------- row level security

alter table organizations    enable row level security;
alter table memberships      enable row level security;
alter table platform_admins  enable row level security;
alter table billing_events   enable row level security;
alter table categories       enable row level security;
alter table values_          enable row level security;
alter table system_categories enable row level security;
alter table behaviors        enable row level security;
alter table behavior_values  enable row level security;
alter table placements       enable row level security;
alter table rituals          enable row level security;
alter table behavior_rituals enable row level security;
alter table stories          enable row level security;
alter table story_attachments enable row level security;
alter table story_shares     enable row level security;
alter table recognitions     enable row level security;
alter table iterations       enable row level security;
alter table iteration_attachments enable row level security;
alter table recognition_attachments enable row level security;
alter table measures         enable row level security;
alter table measure_entries  enable row level security;
alter table pulse_responses  enable row level security;

create policy "read own orgs" on organizations for select using (is_member(id));
create policy "champions edit org" on organizations for update using (can_edit(id));

create policy "read memberships in my org" on memberships for select using (is_member(org_id));
create policy "champions manage memberships" on memberships for all
  using (can_edit(org_id)) with check (can_edit(org_id));

-- Roles are assigned, never self-selected, and only the super user can mint
-- another owner. Enforced in a trigger so it holds for the edge function too.
create or replace function guard_role_assignment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'owner' and not is_platform_admin() then
    raise exception 'Only the super user can assign the owner role';
  end if;

  if tg_op = 'UPDATE'
     and new.user_id = auth.uid()
     and new.role is distinct from old.role
     and not is_platform_admin() then
    raise exception 'You cannot change your own role';
  end if;

  return new;
end $$;

create trigger memberships_guard_role
  before insert or update on memberships
  for each row execute function guard_role_assignment();

-- Only the super user creates organizations.
create policy "super user creates orgs" on organizations for insert
  with check (is_platform_admin());

-- Rates and payment state are the super user's to set; a champion changes the
-- rest of the organization record but not what it is charged.
create or replace function guard_billing_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if is_platform_admin() then return new; end if;
  if new.plan is distinct from old.plan
     or new.paid_through is distinct from old.paid_through
     or new.rate_small_monthly is distinct from old.rate_small_monthly
     or new.rate_small_yearly is distinct from old.rate_small_yearly
     or new.rate_unlimited_monthly is distinct from old.rate_unlimited_monthly
     or new.rate_unlimited_yearly is distinct from old.rate_unlimited_yearly then
    raise exception 'Billing is set by the super user or by Stripe, not from the app';
  end if;
  return new;
end $$;

create trigger organizations_guard_billing
  before update on organizations
  for each row execute function guard_billing_fields();

create policy "members read billing events" on billing_events for select using (is_member(org_id));

create policy "read platform admins" on platform_admins for select using (is_platform_admin());

alter table access_requests enable row level security;
create policy "admins read requests" on access_requests for select using (can_edit(org_id));
create policy "admins update requests" on access_requests for update
  using (can_edit(org_id)) with check (can_edit(org_id));

-- The join form needs organization names and nothing else, so it gets a
-- function rather than read access to the table.
create or replace function organization_names()
returns table (id uuid, name text) language sql stable security definer set search_path = public as $$
  select id, name from organizations order by name;
$$;
grant execute on function organization_names() to anon, authenticated;
create policy "categories readable" on categories for select using (auth.role() = 'authenticated');

-- Content: everyone in the org reads, champions and owners write.
do $$
declare t text;
begin
  foreach t in array array['values_','system_categories','behaviors','placements','rituals','measures']
  loop
    execute format($f$
      create policy "members read %1$s" on %1$I for select using (is_member(org_id));
      create policy "champions write %1$s" on %1$I for all
        using (can_edit(org_id)) with check (can_edit(org_id));
    $f$, t);
  end loop;
end $$;

-- Join tables inherit the behavior's organization.
create policy "members read behavior_values" on behavior_values for select
  using (exists (select 1 from behaviors b where b.id = behavior_id and is_member(b.org_id)));
create policy "champions write behavior_values" on behavior_values for all
  using (exists (select 1 from behaviors b where b.id = behavior_id and can_edit(b.org_id)))
  with check (exists (select 1 from behaviors b where b.id = behavior_id and can_edit(b.org_id)));

create policy "members read behavior_rituals" on behavior_rituals for select
  using (exists (select 1 from behaviors b where b.id = behavior_id and is_member(b.org_id)));
create policy "champions write behavior_rituals" on behavior_rituals for all
  using (exists (select 1 from behaviors b where b.id = behavior_id and can_edit(b.org_id)))
  with check (exists (select 1 from behaviors b where b.id = behavior_id and can_edit(b.org_id)));

-- Stories and recognition: every member posts, authors edit their own,
-- champions can remove anything.
create policy "members read stories" on stories for select using (is_member(org_id));
create policy "members write stories" on stories for insert
  with check (is_member(org_id) and author_id = auth.uid());
create policy "authors edit stories" on stories for update
  using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "authors or champions delete stories" on stories for delete
  using (author_id = auth.uid() or can_edit(org_id));

create policy "members read recognitions" on recognitions for select using (is_member(org_id));
create policy "members write recognitions" on recognitions for insert
  with check (is_member(org_id) and author_id = auth.uid());
create policy "authors edit recognitions" on recognitions for update
  using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "authors or champions delete recognitions" on recognitions for delete
  using (author_id = auth.uid() or can_edit(org_id));

create policy "members read attachments" on story_attachments for select
  using (exists (select 1 from stories s where s.id = story_id and is_member(s.org_id)));
create policy "authors write attachments" on story_attachments for all
  using (exists (select 1 from stories s where s.id = story_id and s.author_id = auth.uid()))
  with check (exists (select 1 from stories s where s.id = story_id and s.author_id = auth.uid()));

create policy "members read shares" on story_shares for select
  using (exists (select 1 from stories s where s.id = story_id and is_member(s.org_id)));
create policy "members create shares" on story_shares for insert
  with check (sent_by = auth.uid()
    and exists (select 1 from stories s where s.id = story_id and is_member(s.org_id)));

create policy "members read iterations" on iterations for select using (is_member(org_id));
create policy "leaders record iterations" on iterations for insert
  with check (can_lead(org_id) and recorded_by = auth.uid());
create policy "recorder or champion edits iterations" on iterations for all
  using (recorded_by = auth.uid() or can_edit(org_id))
  with check (recorded_by = auth.uid() or can_edit(org_id));

create policy "members read iteration files" on iteration_attachments for select
  using (exists (select 1 from iterations i where i.id = iteration_id and is_member(i.org_id)));
create policy "recorder writes iteration files" on iteration_attachments for all
  using (exists (select 1 from iterations i where i.id = iteration_id and i.recorded_by = auth.uid()))
  with check (exists (select 1 from iterations i where i.id = iteration_id and i.recorded_by = auth.uid()));

create policy "members read recognition files" on recognition_attachments for select
  using (exists (select 1 from recognitions r where r.id = recognition_id and is_member(r.org_id)));
create policy "authors write recognition files" on recognition_attachments for all
  using (exists (select 1 from recognitions r where r.id = recognition_id and r.author_id = auth.uid()))
  with check (exists (select 1 from recognitions r where r.id = recognition_id and r.author_id = auth.uid()));

-- Measure definitions are champion-only (covered by the loop above);
-- recording a period is open to anyone leading.
create policy "members read measure entries" on measure_entries for select using (is_member(org_id));
create policy "leaders record measure entries" on measure_entries for insert
  with check (can_lead(org_id));

-- Pulse: you write your own answers, leaders read the aggregate.
create policy "own pulse responses" on pulse_responses for all
  using (user_id = auth.uid()) with check (user_id = auth.uid() and is_member(org_id));
create policy "leaders read pulse" on pulse_responses for select using (can_lead(org_id));

-- ---------------------------------------------------------------- storage

insert into storage.buckets (id, name, public)
values ('story-media','story-media', false)
on conflict (id) do nothing;

-- Keys are {org_id}/{story_id}/{filename}, so the first path segment carries the tenant.
create policy "members read story media" on storage.objects for select
  using (bucket_id = 'story-media' and is_member(((storage.foldername(name))[1])::uuid));
create policy "members upload story media" on storage.objects for insert
  with check (bucket_id = 'story-media' and is_member(((storage.foldername(name))[1])::uuid));
create policy "owners delete story media" on storage.objects for delete
  using (bucket_id = 'story-media' and owner = auth.uid());

-- ---------------------------------------------------------------- seed the shared categories

insert into categories (name, question, considerations, position) values
 ('Character','Who are we when it costs us?','Integrity, trust, accountability, courage, results-focused, candor, transparency, humility, persistence',1),
 ('Connection','How do we treat people?','Care, teamwork, flourishing, belonging, inclusion, respect, safety, wellbeing, fun, spirit',2),
 ('Craft','How do we make decisions and do our work?','Excellence, high standards, speed, bias for action, rigor, stewardship, value delivery, truth-seeking, simplicity',3),
 ('Cause','Who is this for? What impact will we make?','Customer devotion, broader responsibility, long-term orientation, mattering, intrinsic motivation',4),
 ('Change','How do we adapt, grow, and accept to stay significant?','Innovation, creativity, learning, growth, continuous improvement, facing loss, limits, surrender versus ownership',5)
on conflict (name) do nothing;

-- ================================================================ R1
-- Teams, avatars, system iterations, member recognition, value awards and
-- fluency. Identical to migrations/2026-09-25-r1-gamification.sql, which is
-- what an existing project runs instead of this whole file.

-- ---------------------------------------------------------------- teams

-- Every member belongs to one team. Teams are chosen when a member is added
-- and changed from the same dropdown in Admin.
create table if not exists teams (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  name       text not null,
  archived   boolean default false,
  created_at timestamptz default now()
);
create unique index if not exists teams_org_name on teams (org_id, lower(name));
alter table teams enable row level security;

drop policy if exists "members read teams" on teams;
create policy "members read teams" on teams for select using (is_member(org_id));
drop policy if exists "editors write teams" on teams;
create policy "editors write teams" on teams for all
  using (can_edit(org_id)) with check (can_edit(org_id));

alter table memberships add column if not exists team_id uuid references teams(id) on delete set null;
create index if not exists memberships_team on memberships (team_id);

-- ---------------------------------------------------------------- avatars

-- The picture lives in storage; the membership row holds its path. A member
-- changes their own picture and nothing else about their membership, so this
-- goes through a function rather than opening updates on memberships.
alter table memberships     add column if not exists avatar_path text;
alter table platform_admins add column if not exists avatar_path text;

create or replace function set_my_avatar(p_path text)
returns void language plpgsql security definer set search_path = public as $$
begin
  -- Keys are {org_id}/{user_id}/{file}; the second segment must be the caller.
  if p_path is not null and split_part(p_path, '/', 2) <> auth.uid()::text then
    raise exception 'That picture belongs to someone else';
  end if;
  update memberships     set avatar_path = p_path where user_id = auth.uid();
  update platform_admins set avatar_path = p_path where user_id = auth.uid();
end $$;
grant execute on function set_my_avatar(text) to authenticated;

-- Everyone who can appear on this organization's pages, with name, team and
-- picture: the members, plus the super user, who authors content without
-- holding a membership.
-- in_org is false for the super user, who can author but cannot be recognized.
drop function if exists org_people(uuid);
create or replace function org_people(p_org uuid)
returns table (user_id uuid, display_name text, role text, team_id uuid, avatar_path text, in_org boolean)
language sql stable security definer set search_path = public as $$
  select m.user_id, coalesce(m.display_name, m.email), m.role::text, m.team_id, m.avatar_path, true
    from memberships m
   where m.org_id = p_org and is_member(p_org)
  union all
  select pa.user_id,
         coalesce(u.raw_user_meta_data->>'display_name', u.email),
         'owner', null::uuid, pa.avatar_path, false
    from platform_admins pa
    join auth.users u on u.id = pa.user_id
   where is_member(p_org)
     and not exists (select 1 from memberships m2 where m2.user_id = pa.user_id and m2.org_id = p_org);
$$;
grant execute on function org_people(uuid) to authenticated;

-- Pictures are small and not sensitive, so the bucket is public-read: one
-- plain URL per face instead of a signed link per page load. The path carries
-- two random ids, so it cannot be guessed.
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists "members upload own avatar" on storage.objects;
create policy "members upload own avatar" on storage.objects for insert
  with check (bucket_id = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
    and is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "members replace own avatar" on storage.objects;
create policy "members replace own avatar" on storage.objects for update
  using (bucket_id = 'avatars' and owner = auth.uid());
drop policy if exists "members delete own avatar" on storage.objects;
create policy "members delete own avatar" on storage.objects for delete
  using (bucket_id = 'avatars' and owner = auth.uid());

-- ---------------------------------------------------------------- iterations

-- An iteration is now a run of a ritual OR an execution of a system, never
-- both, and it can be credited to a team.
alter table iterations alter column ritual_id drop not null;
alter table iterations add column if not exists system_category_id uuid
  references system_categories(id) on delete cascade;
alter table iterations add column if not exists team_id uuid
  references teams(id) on delete set null;
create index if not exists iterations_team on iterations (team_id);
create index if not exists iterations_system on iterations (system_category_id);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'iterations_one_source') then
    alter table iterations add constraint iterations_one_source
      check (num_nonnulls(ritual_id, system_category_id) = 1);
  end if;
end $$;

-- A team tagged on an iteration must belong to the same organization.
drop policy if exists "leaders record iterations" on iterations;
create policy "leaders record iterations" on iterations for insert
  with check (can_lead(org_id) and recorded_by = auth.uid()
    and (team_id is null or exists (select 1 from teams t where t.id = team_id and t.org_id = iterations.org_id)));

-- The old edit policy was FOR ALL, which also admitted inserts from any member
-- recording as themselves and skipped the check above. Edits and deletes
-- keep their old rule; inserts now go through the leader policy only.
drop policy if exists "recorder or champion edits iterations" on iterations;
drop policy if exists "recorder or champion updates iterations" on iterations;
create policy "recorder or champion updates iterations" on iterations for update
  using (recorded_by = auth.uid() or can_edit(org_id))
  with check (recorded_by = auth.uid() or can_edit(org_id));
drop policy if exists "recorder or champion deletes iterations" on iterations;
create policy "recorder or champion deletes iterations" on iterations for delete
  using (recorded_by = auth.uid() or can_edit(org_id));

-- ---------------------------------------------------------------- recognition

-- New recognitions name a member, so the gold star lands on that person's
-- trophy wall. Older ones keep their typed name and earn no star.
alter table recognitions add column if not exists recipient_user_id uuid
  references auth.users(id) on delete set null;
alter table recognitions add column if not exists title text;
create index if not exists recognitions_recipient on recognitions (recipient_user_id);

drop policy if exists "members write recognitions" on recognitions;
create policy "members write recognitions" on recognitions for insert
  with check (is_member(org_id) and author_id = auth.uid()
    and (recipient_user_id is null
         or (recipient_user_id <> auth.uid()
             and exists (select 1 from memberships m
                          where m.user_id = recipient_user_id and m.org_id = recognitions.org_id))));

-- ---------------------------------------------------------------- value awards

-- The award catalog: each organization names its own awards and the Values
-- each one stands for. The crest shows one pip per Value.
create table if not exists award_types (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  name         text not null,
  description  text,
  grantable_to text not null default 'both' check (grantable_to in ('member','team','both')),
  grant_cap    int check (grant_cap is null or grant_cap > 0),
  cap_period   text check (cap_period in ('month','quarter','year')),
  active       boolean default true,
  created_at   timestamptz default now()
);
create index if not exists award_types_org on award_types (org_id);

create table if not exists award_type_values (
  award_type_id uuid references award_types(id) on delete cascade,
  value_id      uuid references values_(id) on delete cascade,
  primary key (award_type_id, value_id)
);

create table if not exists award_grants (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references organizations(id) on delete cascade,
  award_type_id     uuid not null references award_types(id) on delete cascade,
  recipient_user_id uuid references auth.users(id) on delete cascade,
  team_id           uuid references teams(id) on delete cascade,
  recipient_name    text not null,
  granted_by        uuid not null references auth.users(id),
  granted_by_name   text,
  citation          text not null,
  granted_at        timestamptz default now(),
  check (num_nonnulls(recipient_user_id, team_id) = 1)
);
create index if not exists award_grants_org on award_grants (org_id, granted_at desc);

-- Who was on the team when a team award was given. The award stays on each
-- person's wall after they move teams.
create table if not exists award_grant_recipients (
  grant_id uuid references award_grants(id) on delete cascade,
  user_id  uuid references auth.users(id) on delete cascade,
  primary key (grant_id, user_id)
);

-- Scarcity is enforced here, not only in the form: the recipient kind must
-- match the award, and a grantor stays under the cap for the period.
create or replace function guard_award_grant()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t award_types%rowtype;
  used int;
  since timestamptz;
begin
  select * into t from award_types where id = new.award_type_id;
  if t.org_id <> new.org_id then raise exception 'That award belongs to another organization'; end if;
  if not t.active then raise exception 'That award is retired'; end if;
  if t.grantable_to = 'member' and new.team_id is not null then
    raise exception '% goes to a person, not a team', t.name;
  end if;
  if t.grantable_to = 'team' and new.recipient_user_id is not null then
    raise exception '% goes to a team, not a person', t.name;
  end if;
  if t.grant_cap is not null and t.cap_period is not null then
    since := date_trunc(t.cap_period, now());
    select count(*) into used from award_grants
     where award_type_id = t.id and granted_by = new.granted_by and granted_at >= since;
    if used >= t.grant_cap then
      raise exception 'You have given % % this %, the limit for this award', used, t.name, t.cap_period;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists award_grants_guard on award_grants;
create trigger award_grants_guard before insert on award_grants
  for each row execute function guard_award_grant();

create or replace function snapshot_award_recipients()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.team_id is not null then
    insert into award_grant_recipients (grant_id, user_id)
    select new.id, m.user_id from memberships m where m.team_id = new.team_id
    on conflict do nothing;
  else
    insert into award_grant_recipients (grant_id, user_id) values (new.id, new.recipient_user_id)
    on conflict do nothing;
  end if;
  return new;
end $$;

drop trigger if exists award_grants_snapshot on award_grants;
create trigger award_grants_snapshot after insert on award_grants
  for each row execute function snapshot_award_recipients();

alter table award_types            enable row level security;
alter table award_type_values      enable row level security;
alter table award_grants           enable row level security;
alter table award_grant_recipients enable row level security;

drop policy if exists "members read award types" on award_types;
create policy "members read award types" on award_types for select using (is_member(org_id));
drop policy if exists "editors write award types" on award_types;
create policy "editors write award types" on award_types for all
  using (can_edit(org_id)) with check (can_edit(org_id));

drop policy if exists "members read award values" on award_type_values;
create policy "members read award values" on award_type_values for select
  using (exists (select 1 from award_types t where t.id = award_type_id and is_member(t.org_id)));
drop policy if exists "editors write award values" on award_type_values;
create policy "editors write award values" on award_type_values for all
  using (exists (select 1 from award_types t where t.id = award_type_id and can_edit(t.org_id)))
  with check (exists (select 1 from award_types t where t.id = award_type_id and can_edit(t.org_id)));

-- Leaders give Value awards. This is the first write in the portal gated on
-- role rather than membership.
drop policy if exists "members read grants" on award_grants;
create policy "members read grants" on award_grants for select using (is_member(org_id));
drop policy if exists "leaders give awards" on award_grants;
create policy "leaders give awards" on award_grants for insert
  with check (can_lead(org_id) and granted_by = auth.uid()
    and (recipient_user_id is null or recipient_user_id <> auth.uid()));
drop policy if exists "editors remove grants" on award_grants;
create policy "editors remove grants" on award_grants for delete using (can_edit(org_id));

drop policy if exists "members read grant recipients" on award_grant_recipients;
create policy "members read grant recipients" on award_grant_recipients for select
  using (exists (select 1 from award_grants g where g.id = grant_id and is_member(g.org_id)));

-- ---------------------------------------------------------------- fluency

-- The two fluency steps that are reading rather than doing. The other two
-- come from iterations, and Fully Fluent from recognition and stories.
create table if not exists fluency_marks (
  user_id     uuid not null references auth.users(id) on delete cascade,
  behavior_id uuid not null references behaviors(id) on delete cascade,
  org_id      uuid not null references organizations(id) on delete cascade,
  step        text not null check (step in ('description','template')),
  marked_at   timestamptz default now(),
  primary key (user_id, behavior_id, step)
);
alter table fluency_marks enable row level security;

-- Private to the person. Nobody else, including admins, reads it.
drop policy if exists "own fluency" on fluency_marks;
create policy "own fluency" on fluency_marks for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and is_member(org_id));

-- ---------------------------------------------------------------- pulse history

-- Average spread per round, for the Gap Closed badge. Spread only, never an
-- individual's answer, so every member can read it.
create or replace function pulse_spread_by_round(p_org uuid)
returns table (round int, spread numeric, responses bigint)
language sql stable security definer set search_path = public as $$
  select x.round, round(avg(x.sd)::numeric, 3), sum(x.n)::bigint
    from (select p.round, p.behavior_id,
                 coalesce(stddev_samp(p.score), 0) as sd, count(*) as n
            from pulse_responses p
           where p.org_id = p_org
           group by p.round, p.behavior_id) x
   where is_member(p_org)
   group by x.round
   order by x.round;
$$;
grant execute on function pulse_spread_by_round(uuid) to authenticated;

-- ---------------------------------------------------------------- access
-- Supabase normally grants these on its own; stating them makes the migration
-- work the same on a project where default privileges were changed. Row level
-- security above still decides which rows anyone sees.
grant select, insert, update, delete on
  teams, award_types, award_type_values, award_grants, award_grant_recipients, fluency_marks
  to authenticated;

-- ================================================================ R2
-- Identical to migrations/2026-09-25-r2-members-files-terms.sql.

-- ---------------------------------------------------------------- recording

-- Recording a ritual or system run is now open to every member, not only
-- leaders. The team check from R1 stays.
drop policy if exists "leaders record iterations" on iterations;
drop policy if exists "members record iterations" on iterations;
create policy "members record iterations" on iterations for insert
  with check (is_member(org_id) and recorded_by = auth.uid()
    and (team_id is null or exists (select 1 from teams t where t.id = team_id and t.org_id = iterations.org_id)));

-- Their files follow the same rule: whoever recorded the run attaches to it.
-- (Unchanged from before; restated so the two stay visibly in step.)

-- ---------------------------------------------------------------- award files

create table if not exists award_grant_attachments (
  id           uuid primary key default gen_random_uuid(),
  grant_id     uuid not null references award_grants(id) on delete cascade,
  storage_path text not null,          -- bucket: story-media, key: {org_id}/awards/{grant_id}/{file}
  file_name    text not null,
  mime_type    text,
  byte_size    bigint,
  kind         text check (kind in ('image','video','file')) default 'file',
  created_at   timestamptz default now()
);
alter table award_grant_attachments enable row level security;

drop policy if exists "members read award files" on award_grant_attachments;
create policy "members read award files" on award_grant_attachments for select
  using (exists (select 1 from award_grants g where g.id = grant_id and is_member(g.org_id)));
drop policy if exists "giver writes award files" on award_grant_attachments;
create policy "giver writes award files" on award_grant_attachments for all
  using (exists (select 1 from award_grants g where g.id = grant_id and g.granted_by = auth.uid()))
  with check (exists (select 1 from award_grants g where g.id = grant_id and g.granted_by = auth.uid()));

grant select, insert, update, delete on award_grant_attachments to authenticated;

-- ---------------------------------------------------------------- the word

-- What this organization calls its behaviors: Foundations, Fundamentals,
-- Behaviors. Empty means the default.
alter table organizations add column if not exists behavior_label text;
alter table organizations add column if not exists behavior_label_plural text;

-- ================================================================ R3
-- Identical to migrations/2026-09-26-r3-edit-drafts.sql.

-- ---------------------------------------------------------------- drafts

alter table stories      add column if not exists is_draft boolean not null default false;
alter table recognitions add column if not exists is_draft boolean not null default false;
alter table iterations   add column if not exists is_draft boolean not null default false;
alter table award_grants add column if not exists is_draft boolean not null default false;

alter table stories      add column if not exists updated_at timestamptz;
alter table recognitions add column if not exists updated_at timestamptz;
alter table iterations   add column if not exists updated_at timestamptz;
alter table award_grants add column if not exists updated_at timestamptz;

-- Everyone in the organization reads published records; a draft only its author.
drop policy if exists "members read stories" on stories;
create policy "members read stories" on stories for select
  using (is_member(org_id) and (not is_draft or author_id = auth.uid()));

drop policy if exists "members read recognitions" on recognitions;
create policy "members read recognitions" on recognitions for select
  using (is_member(org_id) and (not is_draft or author_id = auth.uid()));

drop policy if exists "members read iterations" on iterations;
create policy "members read iterations" on iterations for select
  using (is_member(org_id) and (not is_draft or recorded_by = auth.uid()));

drop policy if exists "members read grants" on award_grants;
create policy "members read grants" on award_grants for select
  using (is_member(org_id) and (not is_draft or granted_by = auth.uid()));

-- ---------------------------------------------------------------- edit and delete

drop policy if exists "authors edit stories" on stories;
drop policy if exists "authors or editors edit stories" on stories;
create policy "authors or editors edit stories" on stories for update
  using (author_id = auth.uid() or can_edit(org_id))
  with check (author_id = auth.uid() or can_edit(org_id));
drop policy if exists "authors or champions delete stories" on stories;
create policy "authors or champions delete stories" on stories for delete
  using (author_id = auth.uid() or can_edit(org_id));

drop policy if exists "authors edit recognitions" on recognitions;
drop policy if exists "authors or editors edit recognitions" on recognitions;
create policy "authors or editors edit recognitions" on recognitions for update
  using (author_id = auth.uid() or can_edit(org_id))
  with check (author_id = auth.uid() or can_edit(org_id));
drop policy if exists "authors or champions delete recognitions" on recognitions;
create policy "authors or champions delete recognitions" on recognitions for delete
  using (author_id = auth.uid() or can_edit(org_id));

drop policy if exists "recorder or champion updates iterations" on iterations;
create policy "recorder or champion updates iterations" on iterations for update
  using (recorded_by = auth.uid() or can_edit(org_id))
  with check ((recorded_by = auth.uid() or can_edit(org_id))
    and (team_id is null or exists (select 1 from teams t where t.id = team_id and t.org_id = iterations.org_id)));
drop policy if exists "recorder or champion deletes iterations" on iterations;
create policy "recorder or champion deletes iterations" on iterations for delete
  using (recorded_by = auth.uid() or can_edit(org_id));

drop policy if exists "givers or editors edit grants" on award_grants;
create policy "givers or editors edit grants" on award_grants for update
  using (granted_by = auth.uid() or can_edit(org_id))
  with check (granted_by = auth.uid() or can_edit(org_id));
drop policy if exists "editors remove grants" on award_grants;
drop policy if exists "givers or editors remove grants" on award_grants;
create policy "givers or editors remove grants" on award_grants for delete
  using (granted_by = auth.uid() or can_edit(org_id));

-- ---------------------------------------------------------------- what an edit cannot change

-- One function for all four tables. Authorship and organization are fixed;
-- a published record cannot go back to draft; publishing stamps the time, so
-- a draft written last week appears as new when it goes out.
create or replace function guard_record_edit()
returns trigger language plpgsql set search_path = public as $$
begin
  new.org_id := old.org_id;
  if old.is_draft = false and new.is_draft = true then
    raise exception 'A published record cannot go back to draft';
  end if;
  new.updated_at := now();

  if tg_table_name in ('stories', 'recognitions') then
    new.author_id := old.author_id;
    new.author_name := old.author_name;
    new.created_at := case when old.is_draft and not new.is_draft then now() else old.created_at end;
  end if;

  -- Nested, not joined with AND: a row from another table has no recipient.
  if tg_table_name = 'recognitions' then
    if new.recipient_user_id is not null then
      if new.recipient_user_id = new.author_id then
        raise exception 'Recognition goes to someone else';
      end if;
      if not exists (select 1 from memberships m
                      where m.user_id = new.recipient_user_id and m.org_id = new.org_id) then
        raise exception 'That person is not in this organization';
      end if;
    end if;
  end if;

  if tg_table_name = 'iterations' then
    new.recorded_by := old.recorded_by;
    new.recorded_by_name := old.recorded_by_name;
  end if;

  if tg_table_name = 'award_grants' then
    new.granted_by := old.granted_by;
    new.granted_by_name := old.granted_by_name;
    new.award_type_id := old.award_type_id;
    new.recipient_user_id := old.recipient_user_id;
    new.team_id := old.team_id;
    new.recipient_name := old.recipient_name;
    new.granted_at := case when old.is_draft and not new.is_draft then now() else old.granted_at end;
  end if;
  return new;
end $$;

drop trigger if exists stories_edit_guard on stories;
create trigger stories_edit_guard before update on stories
  for each row execute function guard_record_edit();
drop trigger if exists recognitions_edit_guard on recognitions;
create trigger recognitions_edit_guard before update on recognitions
  for each row execute function guard_record_edit();
drop trigger if exists iterations_edit_guard on iterations;
create trigger iterations_edit_guard before update on iterations
  for each row execute function guard_record_edit();
drop trigger if exists award_grants_edit_guard on award_grants;
create trigger award_grants_edit_guard before update on award_grants
  for each row execute function guard_record_edit();

-- ---------------------------------------------------------------- award limits count published awards

-- A draft does not use up one of the leader's awards for the period; the
-- limit is checked when it is published.
create or replace function guard_award_grant()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t award_types%rowtype;
  used int;
  since timestamptz;
begin
  if tg_op = 'UPDATE' and not (old.is_draft and not new.is_draft) then
    return new;
  end if;
  select * into t from award_types where id = new.award_type_id;
  if t.org_id <> new.org_id then raise exception 'That award belongs to another organization'; end if;
  if not t.active then raise exception 'That award is retired'; end if;
  if t.grantable_to = 'member' and new.team_id is not null then
    raise exception '% goes to a person, not a team', t.name;
  end if;
  if t.grantable_to = 'team' and new.recipient_user_id is not null then
    raise exception '% goes to a team, not a person', t.name;
  end if;
  if new.is_draft then return new; end if;
  if t.grant_cap is not null and t.cap_period is not null then
    since := date_trunc(t.cap_period, now());
    select count(*) into used from award_grants
     where award_type_id = t.id and granted_by = new.granted_by and granted_at >= since
       and not is_draft and id <> new.id;
    if used >= t.grant_cap then
      raise exception 'You have given % % this %, the limit for this award', used, t.name, t.cap_period;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists award_grants_guard on award_grants;
create trigger award_grants_guard before insert or update on award_grants
  for each row execute function guard_award_grant();

-- A team award lands on the walls of whoever is on the team when it is
-- published, not when the draft was started.
create or replace function snapshot_award_recipients()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if not (old.is_draft and not new.is_draft) then return new; end if;
    delete from award_grant_recipients where grant_id = new.id;
  end if;
  if new.team_id is not null then
    insert into award_grant_recipients (grant_id, user_id)
    select new.id, m.user_id from memberships m where m.team_id = new.team_id
    on conflict do nothing;
  else
    insert into award_grant_recipients (grant_id, user_id) values (new.id, new.recipient_user_id)
    on conflict do nothing;
  end if;
  return new;
end $$;

drop trigger if exists award_grants_snapshot on award_grants;
create trigger award_grants_snapshot after insert or update on award_grants
  for each row execute function snapshot_award_recipients();

-- ---------------------------------------------------------------- files on a record

-- Whoever may edit a record may add or remove its files.
drop policy if exists "authors write attachments" on story_attachments;
drop policy if exists "authors or editors write story files" on story_attachments;
create policy "authors or editors write story files" on story_attachments for all
  using (exists (select 1 from stories s where s.id = story_id and (s.author_id = auth.uid() or can_edit(s.org_id))))
  with check (exists (select 1 from stories s where s.id = story_id and (s.author_id = auth.uid() or can_edit(s.org_id))));

drop policy if exists "authors write recognition files" on recognition_attachments;
drop policy if exists "authors or editors write recognition files" on recognition_attachments;
create policy "authors or editors write recognition files" on recognition_attachments for all
  using (exists (select 1 from recognitions r where r.id = recognition_id and (r.author_id = auth.uid() or can_edit(r.org_id))))
  with check (exists (select 1 from recognitions r where r.id = recognition_id and (r.author_id = auth.uid() or can_edit(r.org_id))));

drop policy if exists "recorder writes iteration files" on iteration_attachments;
drop policy if exists "recorder or editors write iteration files" on iteration_attachments;
create policy "recorder or editors write iteration files" on iteration_attachments for all
  using (exists (select 1 from iterations i where i.id = iteration_id and (i.recorded_by = auth.uid() or can_edit(i.org_id))))
  with check (exists (select 1 from iterations i where i.id = iteration_id and (i.recorded_by = auth.uid() or can_edit(i.org_id))));

drop policy if exists "giver writes award files" on award_grant_attachments;
drop policy if exists "giver or editors write award files" on award_grant_attachments;
create policy "giver or editors write award files" on award_grant_attachments for all
  using (exists (select 1 from award_grants g where g.id = grant_id and (g.granted_by = auth.uid() or can_edit(g.org_id))))
  with check (exists (select 1 from award_grants g where g.id = grant_id and (g.granted_by = auth.uid() or can_edit(g.org_id))));

-- Editors may remove any file in their organization's folder; everyone else
-- keeps the old rule of removing only what they uploaded.
drop policy if exists "editors delete org media" on storage.objects;
create policy "editors delete org media" on storage.objects for delete
  using (bucket_id = 'story-media' and can_edit(((storage.foldername(name))[1])::uuid));

-- ---------------------------------------------------------------- reports ignore drafts

create or replace view behavior_coverage as
select
  b.id as behavior_id, b.org_id, b.number, b.title,
  count(p.id) as placement_count,
  count(p.id) filter (where p.template is not null) as template_count,
  (select count(*) from behavior_rituals br where br.behavior_id = b.id) as ritual_count,
  (select count(*) from iterations it where b.id = any(it.behavior_ids) and not it.is_draft) as iteration_count,
  (select max(it.held_at) from iterations it where b.id = any(it.behavior_ids) and not it.is_draft) as last_run,
  (count(p.id) < 2) as is_gap
from behaviors b
left join placements p on p.behavior_id = b.id
where b.archived = false
group by b.id, b.org_id, b.number, b.title;


-- ================================================================ R4
-- Identical to migrations/2026-09-26-r4.sql.


-- -------------------------------------------------------- new columns

alter table organizations add column if not exists show_categories boolean not null default false;

alter table organizations add column if not exists logo_url text;

alter table organizations add column if not exists trial_ends_at date;

alter table organizations add column if not exists trial_used boolean not null default false;

alter table organizations add column if not exists has_payment_method boolean not null default false;

alter table organizations add column if not exists card_last4 text;

alter table organizations add column if not exists subscription_status text;

alter table organizations add column if not exists override_kind text;

alter table organizations add column if not exists override_plan text;

alter table organizations add column if not exists override_until date;

alter table organizations add column if not exists override_note text;

do $$ begin
  alter table organizations add constraint organizations_override_kind_check
    check (override_kind in ('invoiced','extension'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table organizations add constraint organizations_override_plan_check
    check (override_plan in ('small','unlimited'));
exception when duplicate_object then null; end $$;

alter table categories add column if not exists definition text;

alter table values_ add column if not exists category text;

do $$ begin
  alter table values_ add constraint values_category_check
    check (category in ('Character','Connection','Craft','Cause','Change'));
exception when duplicate_object then null; end $$;

alter table organizations add column if not exists botw_cadence text not null default 'weekly';

alter table organizations add column if not exists botw_day int not null default 1;

do $$ begin
  alter table organizations add constraint organizations_botw_cadence_check check (botw_cadence in ('daily','weekly','monthly'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table organizations add constraint organizations_botw_day_check check (botw_day between 1 and 28);
exception when duplicate_object then null; end $$;

alter table memberships add column if not exists email_opt_out boolean not null default false;

alter table organizations alter column rate_small_monthly set default 15;

alter table organizations alter column rate_small_yearly set default 159;

alter table organizations alter column rate_unlimited_monthly set default 49;

alter table organizations alter column rate_unlimited_yearly set default 499;

alter table memberships add column if not exists inactive boolean not null default false;

-- -------------------------------------------------------- new tables

create table if not exists billing_notices (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  notice_key text not null,
  kind       text not null,
  sent_to    text,
  sent_at    timestamptz default now(),
  unique (org_id, notice_key)
);

create table if not exists platform_settings (
  id    int primary key default 1 check (id = 1),
  rates jsonb not null
);

insert into platform_settings (id, rates)
values (1, '{"small":{"monthly":15,"yearly":159},"unlimited":{"monthly":49,"yearly":499}}')
on conflict (id) do nothing;

-- -------------------------------------------------------- access rules and functions

create or replace function portal_today()
returns date language sql stable as $$
  select (now() at time zone 'America/Denver')::date;
$$;

create or replace function access_status(p_org uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when o.override_kind is not null and o.override_until >= portal_today() then 'override'
    when coalesce(o.plan, 'free') = 'free' then 'free'
    when o.paid_through >= portal_today() then
      case when coalesce(o.cancel_at_period_end, false) then 'cancelling' else 'active' end
    when o.trial_ends_at >= portal_today() then 'trial'
    when o.paid_through is not null and not coalesce(o.cancel_at_period_end, false)
         and o.paid_through + 7 >= portal_today() then 'grace'
    when o.paid_through is not null and not coalesce(o.cancel_at_period_end, false) then 'lapsed'
    when o.paid_through is not null then 'ended'
    when o.trial_ends_at is not null then 'trial_ended'
    else 'lapsed'
  end
  from organizations o where o.id = p_org;
$$;

create or replace function access_full(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select access_status(p_org) in ('override','active','cancelling','trial','grace');
$$;

create or replace function billing_is_current(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select access_full(p_org);
$$;

create or replace function effective_plan(p_org uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when not access_full(p_org) then 'free'
    when access_status(p_org) = 'override' then
      coalesce(o.override_plan, case when coalesce(o.plan, 'free') = 'free' then 'unlimited' else o.plan end)
    when access_status(p_org) = 'trial' then 'unlimited'
    else o.plan
  end
  from organizations o where o.id = p_org;
$$;

create or replace function org_role(p_org uuid)
returns member_role language sql stable security definer set search_path = public as $$
  select case when is_platform_admin() then 'owner'::member_role
    else (select m.role from memberships m
          where m.org_id = p_org and m.user_id = auth.uid()
            and (m.role = 'champion' or (access_full(p_org) and not m.inactive))) end;
$$;

create or replace function my_paused_org()
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'org_name', o.name,
    'inactive', m.inactive and access_full(o.id),
    'champion', (select c.display_name from memberships c where c.org_id = o.id and c.role = 'champion'))
  from memberships m join organizations o on o.id = m.org_id
  where m.user_id = auth.uid() and m.role <> 'champion' and (m.inactive or not access_full(o.id))
  limit 1;
$$;

create or replace function billing_status(p_org uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'org', json_build_object(
      'id', o.id, 'name', o.name, 'plan', o.plan, 'billing_cycle', o.billing_cycle,
      'paid_through', o.paid_through, 'cancel_at_period_end', coalesce(o.cancel_at_period_end, false),
      'trial_ends_at', o.trial_ends_at, 'trial_used', o.trial_used,
      'has_payment_method', o.has_payment_method, 'card_last4', o.card_last4,
      'subscription_status', o.subscription_status,
      'override_kind', o.override_kind, 'override_plan', o.override_plan,
      'override_until', o.override_until, 'override_note', o.override_note,
      'rate_small_monthly', o.rate_small_monthly, 'rate_small_yearly', o.rate_small_yearly,
      'rate_unlimited_monthly', o.rate_unlimited_monthly, 'rate_unlimited_yearly', o.rate_unlimited_yearly),
    'plan', o.plan,
    'cycle', o.billing_cycle,
    'paid_through', o.paid_through,
    'status', access_status(p_org),
    'current', access_full(p_org),
    'lapsed', o.plan <> 'free' and not access_full(p_org),
    'cancel_at_period_end', coalesce(o.cancel_at_period_end, false),
    'expiring', access_status(p_org) = 'cancelling',
    'pending_change', o.pending_change,
    'seats_used', (select count(*) from memberships m where m.org_id = o.id and not m.inactive),
    'total_people', (select count(*) from memberships m where m.org_id = o.id),
    'seats_allowed', case when effective_plan(p_org) = 'unlimited' then null
                          else plan_seats(effective_plan(p_org)) end,
    'rates', json_build_object(
      'small', json_build_object('monthly', o.rate_small_monthly, 'yearly', o.rate_small_yearly),
      'unlimited', json_build_object('monthly', o.rate_unlimited_monthly, 'yearly', o.rate_unlimited_yearly))
  )
  from organizations o where o.id = p_org and is_member(p_org);
$$;

create or replace function guard_billing_fields()
returns trigger language plpgsql set search_path = public as $$
begin
  if is_platform_admin() or current_user in ('service_role', 'postgres', 'supabase_admin') then
    return new;
  end if;
  if new.plan is distinct from old.plan
     or new.billing_cycle is distinct from old.billing_cycle
     or new.paid_through is distinct from old.paid_through
     or new.rate_small_monthly is distinct from old.rate_small_monthly
     or new.rate_small_yearly is distinct from old.rate_small_yearly
     or new.rate_unlimited_monthly is distinct from old.rate_unlimited_monthly
     or new.rate_unlimited_yearly is distinct from old.rate_unlimited_yearly
     or new.trial_ends_at is distinct from old.trial_ends_at
     or new.trial_used is distinct from old.trial_used
     or new.has_payment_method is distinct from old.has_payment_method
     or new.card_last4 is distinct from old.card_last4
     or new.subscription_status is distinct from old.subscription_status
     or new.cancel_at_period_end is distinct from old.cancel_at_period_end
     or new.stripe_customer_id is distinct from old.stripe_customer_id
     or new.stripe_subscription_id is distinct from old.stripe_subscription_id
     or new.override_kind is distinct from old.override_kind
     or new.override_plan is distinct from old.override_plan
     or new.override_until is distinct from old.override_until
     or new.override_note is distinct from old.override_note then
    raise exception 'Billing is set by the super user or by Stripe, not from the app';
  end if;
  return new;
end $$;

create or replace function guard_seats()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  used int;
  allowed int;
begin
  if tg_op = 'UPDATE' and new.org_id = old.org_id
     and not (coalesce(old.inactive, false) and not coalesce(new.inactive, false)) then
    return new;
  end if;
  if coalesce(new.inactive, false) then return new; end if;
  select count(*) into used from memberships
   where org_id = new.org_id and not inactive and id <> new.id;
  allowed := plan_seats(effective_plan(new.org_id));
  if used >= allowed and not is_platform_admin() and auth.uid() is not null then
    raise exception 'That plan covers % people and % are in use', allowed, used;
  end if;
  return new;
end $$;

create or replace function enforce_seats(p_org uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  ep text;
  cap int;
  n_in int := 0;
  n_re int := 0;
begin
  if auth.uid() is not null and not can_edit(p_org) then
    raise exception 'Only an editor of that organization can do that';
  end if;
  ep := effective_plan(p_org);
  if ep = 'free' then return json_build_object('inactivated', 0, 'reactivated', 0); end if;
  cap := plan_seats(ep);
  with ranked as (
    select id, inactive,
           row_number() over (order by (role = 'champion') desc, created_at, id) as rn
      from memberships where org_id = p_org
  ), went as (
    update memberships m set inactive = true from ranked r
     where m.id = r.id and r.rn > cap and not r.inactive returning 1
  ), back as (
    update memberships m set inactive = false from ranked r
     where m.id = r.id and r.rn <= cap and r.inactive returning 1
  )
  select (select count(*) from went), (select count(*) from back) into n_in, n_re;
  return json_build_object('inactivated', n_in, 'reactivated', n_re);
end $$;

create or replace function botw_period_start(d date, kind text, dom int)
returns date language sql immutable as $$
  select case kind
    when 'daily' then case extract(isodow from d)::int when 6 then d - 1 when 7 then d - 2 else d end
    when 'monthly' then case
      when extract(day from d)::int >= dom then make_date(extract(year from d)::int, extract(month from d)::int, dom)
      else (make_date(extract(year from d)::int, extract(month from d)::int, dom) - interval '1 month')::date end
    else date_trunc('week', d)::date
  end;
$$;

create or replace function maybe_advance_weekly(p_org uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  o organizations;
  kind text;
  a date;
  b date;
  steps int;
  list uuid[];
  n int;
  idx int;
begin
  if not is_member(p_org) then return null; end if;
  select * into o from organizations where id = p_org;
  if not coalesce(o.auto_advance, false) then return null; end if;
  kind := coalesce(o.botw_cadence, 'weekly');
  b := botw_period_start(portal_today(), kind, coalesce(o.botw_day, 1));
  if o.weekly_set_at is null then
    steps := 1;
  else
    a := botw_period_start((o.weekly_set_at at time zone 'America/Denver')::date, kind, coalesce(o.botw_day, 1));
    steps := case kind
      when 'daily' then (select count(*)::int from generate_series(a + 1, b, interval '1 day') g
                          where extract(isodow from g) < 6)
      when 'monthly' then (extract(year from age(b, a)) * 12 + extract(month from age(b, a)))::int
      else (b - a) / 7
    end;
  end if;
  if coalesce(steps, 0) < 1 then return null; end if;

  select array_agg(id order by number) into list from behaviors where org_id = p_org and archived = false;
  n := coalesce(array_length(list, 1), 0);
  if n < 2 then return null; end if;
  idx := coalesce(array_position(list, o.weekly_behavior_id), 1);
  update organizations
     set weekly_behavior_id = list[((idx - 1 + steps) % n) + 1],
         weekly_set_at = (b::timestamp at time zone 'America/Denver')
   where id = p_org;
  return list[((idx - 1 + steps) % n) + 1];
end $$;

create or replace function set_my_email_opt_out(p_opt_out boolean)
returns void language sql security definer set search_path = public as $$
  update memberships set email_opt_out = p_opt_out where user_id = auth.uid();
$$;

create or replace function pulse_status(p_org uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare
  members int;
  target  int;
  r       int;
  total   int;
  done    int;
  mine    int;
begin
  if not is_member(p_org) then raise exception 'Not a member of that organization'; end if;

  select count(*) into members from memberships where org_id = p_org;
  target := greatest(1, ceil(coalesce(members, 1) * 0.8));
  select coalesce(max(round), 1) into r from pulse_responses where org_id = p_org;
  select count(*) into total from behaviors
   where org_id = p_org and archived = false and not is_example;

  select count(*) into done from (
    select p.user_id
      from pulse_responses p
      join behaviors b on b.id = p.behavior_id and b.archived = false and not b.is_example
      join memberships m on m.user_id = p.user_id and m.org_id = p_org
     where p.org_id = p_org and p.round = r
     group by p.user_id
    having count(distinct p.behavior_id) >= total) x;

  if total > 0 and done >= target then
    r := r + 1;
    done := 0;
  end if;

  select count(*) into mine from behaviors b
   where b.org_id = p_org and b.archived = false and not b.is_example
     and not exists (select 1 from pulse_responses p
                      where p.behavior_id = b.id and p.round = r and p.user_id = auth.uid());
  if is_platform_admin() then mine := 0; end if;

  return json_build_object('round', r, 'target', target, 'done', done, 'members', members,
    'total', total, 'mine_left', mine, 'scored', done);
end $$;

create or replace function pulse_assignment(p_org uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare
  st json;
  r int;
begin
  st := pulse_status(p_org);
  r := (st->>'round')::int;
  return json_build_object(
    'round', r,
    'target', (st->>'target')::int,
    'behaviors', coalesce((
      select json_agg(x) from (
        select b.id, b.number, b.title, b.description, b.category
          from behaviors b
         where b.org_id = p_org and b.archived = false and not b.is_example
           and not exists (select 1 from pulse_responses p
                            where p.behavior_id = b.id and p.round = r and p.user_id = auth.uid())
         order by (select count(*) from pulse_responses p where p.behavior_id = b.id and p.round = r), b.number
         limit (select coalesce(pulse_per_signin, 2) from organizations where id = p_org)
      ) x), '[]'::json)
  );
end $$;

create or replace function get_platform_pricing()
returns jsonb language sql stable security definer set search_path = public as $$
  select rates from platform_settings where id = 1;
$$;

grant execute on function my_paused_org() to authenticated;

grant execute on function maybe_advance_weekly(uuid) to authenticated;

grant execute on function set_my_email_opt_out(boolean) to authenticated;

grant execute on function get_platform_pricing() to anon, authenticated;

grant execute on function enforce_seats(uuid) to authenticated;

-- -------------------------------------------------------- triggers

drop trigger if exists organizations_guard_billing on organizations;

create trigger organizations_guard_billing
  before update on organizations
  for each row execute function guard_billing_fields();

-- -------------------------------------------------------- row level security

alter table billing_notices enable row level security;

drop policy if exists "super user reads notices" on billing_notices;

create policy "super user reads notices" on billing_notices for select using (is_platform_admin());

drop policy if exists "super user writes billing events" on billing_events;

create policy "super user writes billing events" on billing_events for insert with check (is_platform_admin());

drop policy if exists "read own membership" on memberships;

create policy "read own membership" on memberships for select using (user_id = auth.uid());

alter table platform_settings enable row level security;

drop policy if exists "super user edits platform settings" on platform_settings;

create policy "super user edits platform settings" on platform_settings for update
  using (is_platform_admin()) with check (is_platform_admin());

drop policy if exists "anyone reads platform settings" on platform_settings;

create policy "anyone reads platform settings" on platform_settings for select using (true);

-- -------------------------------------------------------- logos bucket

insert into storage.buckets (id, name, public)
values ('logos', 'logos', true)
on conflict (id) do nothing;

drop policy if exists "anyone reads logos" on storage.objects;

create policy "anyone reads logos" on storage.objects for select
  using (bucket_id = 'logos');

drop policy if exists "editors upload logo" on storage.objects;

create policy "editors upload logo" on storage.objects for insert
  with check (bucket_id = 'logos' and can_edit(((storage.foldername(name))[1])::uuid));

drop policy if exists "editors replace logo" on storage.objects;

create policy "editors replace logo" on storage.objects for update
  using (bucket_id = 'logos' and can_edit(((storage.foldername(name))[1])::uuid))
  with check (bucket_id = 'logos' and can_edit(((storage.foldername(name))[1])::uuid));

drop policy if exists "editors delete logo" on storage.objects;

create policy "editors delete logo" on storage.objects for delete
  using (bucket_id = 'logos' and can_edit(((storage.foldername(name))[1])::uuid));

-- -------------------------------------------------------- data

update categories set question = 'Who are we when it costs us?',
  definition = 'We keep our word when it is costly. What we say and what we do match, so people can trust both.'
  where name = 'Character';

update categories set question = 'How do we treat people?',
  definition = 'People feel safe, seen and free to speak up. Belonging is something we build on purpose.'
  where name = 'Connection';

update categories set question = 'How do we create clarity and excel?',
  definition = 'Clear decisions, high standards, and getting better at the work every week.'
  where name = 'Craft';

update categories set question = 'Who is this for and why does it matter?',
  definition = 'Everyone can see who the work serves and how their part makes a difference.'
  where name = 'Cause';

update categories set question = 'How do we stay significant?',
  definition = 'We name reality, adapt fast, and accept what we cannot control, so we keep mattering.'
  where name = 'Change';

update organizations set
  plan = case when plan = 'free' then 'unlimited' else plan end,
  override_kind = 'invoiced', override_plan = 'unlimited', override_until = date '2099-12-12',
  override_note = 'Pilot. Invoiced outside Stripe until reset.'
where (slug in ('mv', 'vd') or name in ('Mountain Vistage', 'Vail Daily'))
  and override_kind is null;

update values_ set category = case name
  when 'Trust' then 'Character' when 'Commitment' then 'Character' when 'Humility' then 'Character'
  when 'Candor' then 'Character' when 'Care' then 'Connection' when 'Vulnerability' then 'Connection'
  when 'Challenge' then 'Craft' when 'Leadership Excellence' then 'Craft' when 'Growth' then 'Change' end
where category is null;

update organizations set rate_small_monthly = 15, rate_small_yearly = 159,
                         rate_unlimited_monthly = 49, rate_unlimited_yearly = 499
 where rate_small_monthly = 49 and rate_small_yearly = 490
   and rate_unlimited_monthly = 149 and rate_unlimited_yearly = 1490
   and slug not in ('mv', 'vd') and name not in ('Mountain Vistage', 'Vail Daily');


-- ================================================================ R5
-- Identical to migrations/2026-09-28-r5-pulse-rounds.sql.


-- -------------------------------------------------------- the setting

alter table organizations add column if not exists pulse_close_pct int not null default 80;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'organizations_pulse_close_pct_check') then
    alter table organizations add constraint organizations_pulse_close_pct_check
      check (pulse_close_pct between 10 and 100);
  end if;
end $$;

-- -------------------------------------------------------- closed rounds

-- A round gets a row, and a date, only when it closes. The open round is the
-- one after the last row. finished and members are what participation was at
-- that moment; they are empty for rounds closed before R5 recorded them.
create table if not exists pulse_rounds (
  org_id         uuid not null references organizations(id) on delete cascade,
  round          int  not null,
  closed_at      timestamptz not null default now(),
  reason         text not null check (reason in ('participation', 'manual')),
  closed_by      uuid references auth.users(id) on delete set null,
  closed_by_name text,
  finished       int,
  members        int,
  close_pct      int,
  primary key (org_id, round)
);
alter table pulse_rounds enable row level security;

-- Read by anyone in the organization; written only by the functions below.
drop policy if exists "members read pulse rounds" on pulse_rounds;
create policy "members read pulse rounds" on pulse_rounds for select using (is_member(org_id));
grant select on pulse_rounds to authenticated;

-- -------------------------------------------------------- where a round stands

create or replace function pulse_open_round(p_org uuid)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(max(round), 0) + 1 from pulse_rounds where org_id = p_org;
$$;

-- Active members, real behaviors, and how many of those members have rated
-- every one of them in the round. Inactive members (over a plan's seat limit)
-- cannot sign in, so they are not counted either way.
create or replace function pulse_counts(p_org uuid, p_round int,
  out members int, out total int, out finished int)
language plpgsql stable security definer set search_path = public as $$
begin
  select count(*) into members from memberships where org_id = p_org and not inactive;
  select count(*) into total from behaviors
   where org_id = p_org and archived = false and not is_example;
  select count(*) into finished from (
    select p.user_id
      from pulse_responses p
      join behaviors b on b.id = p.behavior_id and b.archived = false and not b.is_example
      join memberships m on m.user_id = p.user_id and m.org_id = p_org and not m.inactive
     where p.org_id = p_org and p.round = p_round
     group by p.user_id
    having count(distinct p.behavior_id) >= total) x;
end $$;

-- Closes the open round if participation has reached the setting. Called by
-- everything that reads or changes the pulse, so a round closes as soon as the
-- last person needed finishes, or the setting is lowered, or someone leaves.
create or replace function pulse_sync(p_org uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  r   int := pulse_open_round(p_org);
  c   record;
  pct int;
begin
  select * into c from pulse_counts(p_org, r);
  select coalesce(pulse_close_pct, 80) into pct from organizations where id = p_org;
  if c.total > 0 and c.finished >= greatest(1, ceil(c.members * pct / 100.0)) then
    insert into pulse_rounds (org_id, round, reason, finished, members, close_pct)
    values (p_org, r, 'participation', c.finished, c.members, pct)
    on conflict do nothing;
    return true;
  end if;
  return false;
end $$;

-- Internal: callable from the functions here, not by anyone through the API.
revoke execute on function pulse_counts(uuid, int) from public, anon, authenticated;
revoke execute on function pulse_sync(uuid) from public, anon, authenticated;
revoke execute on function pulse_open_round(uuid) from public, anon, authenticated;

-- Volatile rather than stable: it may close the round before answering.
create or replace function pulse_status(p_org uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  r      int;
  c      record;
  pct    int;
  target int;
  mine   int;
  answers int;
begin
  if not is_member(p_org) then raise exception 'Not a member of that organization'; end if;
  perform pulse_sync(p_org);

  r := pulse_open_round(p_org);
  select * into c from pulse_counts(p_org, r);
  select coalesce(pulse_close_pct, 80) into pct from organizations where id = p_org;
  target := greatest(1, ceil(c.members * pct / 100.0));
  select count(*) into answers from pulse_responses where org_id = p_org and round = r;

  select count(*) into mine from behaviors b
   where b.org_id = p_org and b.archived = false and not b.is_example
     and not exists (select 1 from pulse_responses p
                      where p.behavior_id = b.id and p.round = r and p.user_id = auth.uid());
  if not exists (select 1 from memberships where org_id = p_org and user_id = auth.uid() and not inactive) then
    mine := 0;
  end if;

  return json_build_object(
    'round', r, 'target', target, 'done', c.finished, 'scored', c.finished,
    'members', c.members, 'total', c.total, 'mine_left', mine,
    'pct', pct, 'answers', answers,
    'participation', case when c.members > 0 then round(100.0 * c.finished / c.members) else 0 end,
    'closed', (select count(*) from pulse_rounds where org_id = p_org));
end $$;

-- A few of the least-answered behaviors the person has not rated this round,
-- or with p_all, every one they have left.
drop function if exists pulse_assignment(uuid);
create or replace function pulse_assignment(p_org uuid, p_all boolean default false)
returns json language plpgsql security definer set search_path = public as $$
declare
  st json;
  r  int;
begin
  st := pulse_status(p_org);
  r := (st->>'round')::int;
  return json_build_object(
    'round', r,
    'target', (st->>'target')::int,
    'mine_left', (st->>'mine_left')::int,
    'behaviors', case when (st->>'mine_left')::int = 0 then '[]'::json else coalesce((
      select json_agg(x) from (
        select b.id, b.number, b.title, b.description, b.category
          from behaviors b
         where b.org_id = p_org and b.archived = false and not b.is_example
           and not exists (select 1 from pulse_responses p
                            where p.behavior_id = b.id and p.round = r and p.user_id = auth.uid())
         order by (select count(*) from pulse_responses p where p.behavior_id = b.id and p.round = r), b.number
         limit case when p_all then null
                    else (select coalesce(pulse_per_signin, 2) from organizations where id = p_org) end
      ) x), '[]'::json) end
  );
end $$;

-- -------------------------------------------------------- answering

-- The only way in. The round is the open one, whatever the browser says; each
-- behavior must be one of this organization's real, current behaviors.
create or replace function submit_pulse(p_org uuid, p_answers jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  r int;
  k text;
  v jsonb;
  s int;
begin
  if not exists (select 1 from memberships where org_id = p_org and user_id = auth.uid() and not inactive) then
    raise exception 'Only people in this organization answer its pulse';
  end if;
  -- One answer at a time per organization, so a round cannot close between
  -- reading its number and writing to it.
  perform 1 from organizations where id = p_org for update;
  perform pulse_sync(p_org);
  r := pulse_open_round(p_org);

  for k, v in select * from jsonb_each(coalesce(p_answers, '{}'::jsonb)) loop
    s := (v #>> '{}')::int;
    if s is null or s < 1 or s > 5 then raise exception 'A rating is a whole number from 1 to 5'; end if;
    if not exists (select 1 from behaviors b where b.id = k::uuid and b.org_id = p_org
                    and b.archived = false and not b.is_example) then
      raise exception 'That is not one of this organization''s current behaviors';
    end if;
    insert into pulse_responses (org_id, behavior_id, user_id, round, score)
    values (p_org, k::uuid, auth.uid(), r, s)
    on conflict (round, behavior_id, user_id) do update set score = excluded.score, created_at = now();
  end loop;

  return pulse_status(p_org);
end $$;

-- -------------------------------------------------------- admins

create or replace function set_pulse_close_pct(p_org uuid, p_pct int)
returns json language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(can_edit(p_org), false) then raise exception 'Only an admin can change when a pulse round closes'; end if;
  if p_pct is null or p_pct < 10 or p_pct > 100 then raise exception 'Choose between 10%% and 100%%'; end if;
  update organizations set pulse_close_pct = p_pct where id = p_org;
  -- Lowering it can close the round on the spot.
  return pulse_status(p_org);
end $$;

-- Closes the open round now, with whatever answers it has.
create or replace function close_pulse_round(p_org uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  r   int;
  c   record;
  pct int;
  nm  text;
begin
  if not coalesce(can_edit(p_org), false) then raise exception 'Only an admin can close a pulse round'; end if;
  perform 1 from organizations where id = p_org for update;
  r := pulse_open_round(p_org);
  if not exists (select 1 from pulse_responses where org_id = p_org and round = r) then
    raise exception 'Round % has no answers yet, so there is nothing to close', r;
  end if;

  select * into c from pulse_counts(p_org, r);
  select coalesce(pulse_close_pct, 80) into pct from organizations where id = p_org;
  select coalesce(m.display_name, m.email) into nm from memberships m
   where m.user_id = auth.uid() and m.org_id = p_org;
  if nm is null then
    select coalesce(u.raw_user_meta_data->>'display_name', u.email) into nm from auth.users u where u.id = auth.uid();
  end if;

  insert into pulse_rounds (org_id, round, reason, closed_by, closed_by_name, finished, members, close_pct)
  values (p_org, r, 'manual', auth.uid(), nm, c.finished, c.members, pct);
  return pulse_status(p_org);
end $$;

-- -------------------------------------------------------- reports

-- Average and spread per behavior for one round; the open round when none is
-- given. Leaders and up, the same people who read the answers.
create or replace function pulse_results(p_org uuid, p_round int default null)
returns table (behavior_id uuid, number int, title text, avg_score numeric, spread numeric, responses bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  r int := coalesce(p_round, pulse_open_round(p_org));
begin
  if not coalesce(can_lead(p_org), false) then raise exception 'Only leaders see pulse results'; end if;
  return query
    select b.id, b.number, b.title,
           round(avg(p.score)::numeric, 2),
           round(coalesce(stddev_samp(p.score), 0)::numeric, 2),
           count(p.id)
      from behaviors b
      left join pulse_responses p on p.behavior_id = b.id and p.round = r
     where b.org_id = p_org and not b.is_example
       and (b.archived = false or p.id is not null)
     group by b.id, b.number, b.title
     order by b.number;
end $$;

-- Every round, newest first: the open one (no date) and each closed one, with
-- how it closed and what came in.
create or replace function pulse_round_history(p_org uuid)
returns table (round int, is_open boolean, closed_at timestamptz, reason text, closed_by_name text,
               finished int, members int, close_pct int, raters bigint, responses bigint,
               avg_score numeric, spread numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  r   int := pulse_open_round(p_org);
  c   record;
  pct int;
begin
  if not coalesce(can_lead(p_org), false) then raise exception 'Only leaders see pulse results'; end if;
  select * into c from pulse_counts(p_org, r);
  select coalesce(pulse_close_pct, 80) into pct from organizations where id = p_org;
  return query
    with rounds as (
      select pr.round, false as is_open, pr.closed_at, pr.reason, pr.closed_by_name,
             pr.finished, pr.members, pr.close_pct
        from pulse_rounds pr where pr.org_id = p_org
      union all
      select r, true, null::timestamptz, null::text, null::text, c.finished, c.members, pct
    )
    select x.round, x.is_open, x.closed_at, x.reason, x.closed_by_name,
           x.finished, x.members, x.close_pct,
           (select count(distinct p.user_id) from pulse_responses p where p.org_id = p_org and p.round = x.round),
           (select count(*) from pulse_responses p where p.org_id = p_org and p.round = x.round),
           (select round(avg(p.score)::numeric, 2) from pulse_responses p where p.org_id = p_org and p.round = x.round),
           (select round(coalesce(stddev_samp(p.score), 0)::numeric, 2) from pulse_responses p where p.org_id = p_org and p.round = x.round)
      from rounds x
     order by x.round desc;
end $$;

grant execute on function pulse_status(uuid) to authenticated;
grant execute on function pulse_assignment(uuid, boolean) to authenticated;
grant execute on function submit_pulse(uuid, jsonb) to authenticated;
grant execute on function set_pulse_close_pct(uuid, int) to authenticated;
grant execute on function close_pulse_round(uuid) to authenticated;
grant execute on function pulse_results(uuid, int) to authenticated;
grant execute on function pulse_round_history(uuid) to authenticated;

-- -------------------------------------------------------- security

-- Views run as their owner unless told otherwise, which skipped row level
-- security: anyone signed in could read every organization's behavior titles,
-- pulse scores and coverage through the API. Now they run as the caller.
-- A later "create or replace view" on either must keep this option.
alter view behavior_pulse set (security_invoker = true);
alter view behavior_coverage set (security_invoker = true);

-- Answers were written straight into the table with a round number the
-- browser chose, so one person could move a whole organization to round 99.
-- They now go only through submit_pulse. You still read your own answers;
-- leaders still read everyone's.
drop policy if exists "own pulse responses" on pulse_responses;
drop policy if exists "read own pulse responses" on pulse_responses;
create policy "read own pulse responses" on pulse_responses for select using (user_id = auth.uid());
revoke insert, update, delete on pulse_responses from anon, authenticated;

-- -------------------------------------------------------- history

-- Before R5 a round ended when the next one started. Every round below the
-- latest one with answers is recorded as closed on its last answer.
insert into pulse_rounds (org_id, round, closed_at, reason)
select p.org_id, p.round, max(p.created_at), 'participation'
  from pulse_responses p
 where p.round < (select max(q.round) from pulse_responses q where q.org_id = p.org_id)
 group by p.org_id, p.round
on conflict do nothing;

-- ================================================================ R5.1
-- Identical to migrations/2026-09-28-r5.1-examples-progress.sql.


-- -------------------------------------------------------- example flags

alter table rituals      add column if not exists is_example boolean not null default false;
alter table iterations   add column if not exists is_example boolean not null default false;
alter table recognitions add column if not exists is_example boolean not null default false;
alter table stories      add column if not exists is_example boolean not null default false;

-- New portals give their example values a 5C home. Ones already made got a
-- first guess in R4; only example Trust differs, and only while it is still
-- an example (editing a value clears the flag).
update values_ set category = case name
    when 'Trust' then 'Change' when 'Candor' then 'Character' when 'Care' then 'Connection' end
 where is_example and name in ('Trust', 'Candor', 'Care');

-- -------------------------------------------------------- pulse progress

-- As in R5, plus rated and possible: ratings in for the open round from active
-- members on current behaviors, against every active member rating every one.
create or replace function pulse_status(p_org uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  r      int;
  c      record;
  pct    int;
  target int;
  mine   int;
  answers int;
  rated  int;
begin
  if not is_member(p_org) then raise exception 'Not a member of that organization'; end if;
  perform pulse_sync(p_org);

  r := pulse_open_round(p_org);
  select * into c from pulse_counts(p_org, r);
  select coalesce(pulse_close_pct, 80) into pct from organizations where id = p_org;
  target := greatest(1, ceil(c.members * pct / 100.0));
  select count(*) into answers from pulse_responses where org_id = p_org and round = r;
  select count(*) into rated
    from pulse_responses p
    join behaviors b on b.id = p.behavior_id and b.archived = false and not b.is_example
    join memberships m on m.user_id = p.user_id and m.org_id = p_org and not m.inactive
   where p.org_id = p_org and p.round = r;

  select count(*) into mine from behaviors b
   where b.org_id = p_org and b.archived = false and not b.is_example
     and not exists (select 1 from pulse_responses p
                      where p.behavior_id = b.id and p.round = r and p.user_id = auth.uid());
  if not exists (select 1 from memberships where org_id = p_org and user_id = auth.uid() and not inactive) then
    mine := 0;
  end if;

  return json_build_object(
    'round', r, 'target', target, 'done', c.finished, 'scored', c.finished,
    'members', c.members, 'total', c.total, 'mine_left', mine,
    'pct', pct, 'answers', answers,
    'participation', case when c.members > 0 then round(100.0 * c.finished / c.members) else 0 end,
    'rated', rated, 'possible', c.members * c.total,
    'complete', case when c.members * c.total > 0 then round(100.0 * rated / (c.members * c.total)) else 0 end,
    'closed', (select count(*) from pulse_rounds where org_id = p_org));
end $$;

grant execute on function pulse_status(uuid) to authenticated;

-- ================================================================ R5.2
-- Identical to migrations/2026-09-28-r5.2-example-awards.sql.


alter table award_types  add column if not exists is_example boolean not null default false;
alter table award_grants add column if not exists is_example boolean not null default false;
alter table teams        add column if not exists is_example boolean not null default false;

-- ================================================================ R5.3
-- Identical to migrations/2026-10-03-r5.3-award-date.sql.


-- As in R3, except for granted_at on award_grants.
create or replace function guard_record_edit()
returns trigger language plpgsql set search_path = public as $$
begin
  new.org_id := old.org_id;
  if old.is_draft = false and new.is_draft = true then
    raise exception 'A published record cannot go back to draft';
  end if;
  new.updated_at := now();

  if tg_table_name in ('stories', 'recognitions') then
    new.author_id := old.author_id;
    new.author_name := old.author_name;
    new.created_at := case when old.is_draft and not new.is_draft then now() else old.created_at end;
  end if;

  -- Nested, not joined with AND: a row from another table has no recipient.
  if tg_table_name = 'recognitions' then
    if new.recipient_user_id is not null then
      if new.recipient_user_id = new.author_id then
        raise exception 'Recognition goes to someone else';
      end if;
      if not exists (select 1 from memberships m
                      where m.user_id = new.recipient_user_id and m.org_id = new.org_id) then
        raise exception 'That person is not in this organization';
      end if;
    end if;
  end if;

  if tg_table_name = 'iterations' then
    new.recorded_by := old.recorded_by;
    new.recorded_by_name := old.recorded_by_name;
  end if;

  if tg_table_name = 'award_grants' then
    new.granted_by := old.granted_by;
    new.granted_by_name := old.granted_by_name;
    new.award_type_id := old.award_type_id;
    new.recipient_user_id := old.recipient_user_id;
    new.team_id := old.team_id;
    new.recipient_name := old.recipient_name;
    -- The date may be edited. A draft being published takes today's date,
    -- unless the same edit chose one.
    if old.is_draft and not new.is_draft and new.granted_at is not distinct from old.granted_at then
      new.granted_at := now();
    end if;
    if new.granted_at is null then new.granted_at := old.granted_at; end if;
    if new.granted_at > now() + interval '1 day' then
      raise exception 'An award date cannot be in the future';
    end if;
  end if;
  return new;
end $$;

-- ================================================================ R6
-- Identical to migrations/2026-10-03-r6-system-sessions.sql.


-- -------------------------------------------------------- rituals in systems

create table if not exists ritual_systems (
  ritual_id          uuid not null references rituals(id) on delete cascade,
  system_category_id uuid not null references system_categories(id) on delete cascade,
  primary key (ritual_id, system_category_id)
);
create index if not exists ritual_systems_system on ritual_systems (system_category_id);
alter table ritual_systems enable row level security;

drop policy if exists "members read ritual systems" on ritual_systems;
create policy "members read ritual systems" on ritual_systems for select
  using (exists (select 1 from rituals r where r.id = ritual_id and is_member(r.org_id)));

-- Editors only, and the system must be the ritual's own organization's.
drop policy if exists "editors write ritual systems" on ritual_systems;
create policy "editors write ritual systems" on ritual_systems for all
  using (exists (select 1 from rituals r where r.id = ritual_id and can_edit(r.org_id)))
  with check (exists (select 1 from rituals r join system_categories s on s.id = system_category_id
                       where r.id = ritual_id and s.org_id = r.org_id and can_edit(r.org_id)));

grant select, insert, update, delete on ritual_systems to authenticated;

-- -------------------------------------------------------- rituals in sessions

alter table iterations add column if not exists parent_id uuid references iterations(id) on delete cascade;
create index if not exists iterations_parent on iterations (parent_id);

-- A run with a parent is a ritual included in a system session: same
-- organization, a ritual the system includes, and the session's date, team
-- and draft state. Which rituals a system includes is checked when the run is
-- added, not again later, so taking a ritual out of a system does not stop
-- its past sessions from being edited.
create or replace function guard_iteration_parent()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p iterations%rowtype;
begin
  if new.parent_id is null then return new; end if;
  select * into p from iterations where id = new.parent_id;
  if p.id is null then raise exception 'That session is no longer here'; end if;
  if p.org_id <> new.org_id then raise exception 'That session belongs to another organization'; end if;
  if p.system_category_id is null or p.parent_id is not null then
    raise exception 'Rituals can only be included in a system session';
  end if;
  if new.ritual_id is null then raise exception 'Only a ritual can be included in a system session'; end if;
  if tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id or new.ritual_id is distinct from old.ritual_id then
    if not exists (select 1 from rituals r
                    where r.id = new.ritual_id and r.org_id = new.org_id
                      and (r.applies_to_all or exists (select 1 from ritual_systems rs
                             where rs.ritual_id = r.id and rs.system_category_id = p.system_category_id))) then
      raise exception 'That ritual is not one this system includes';
    end if;
  end if;
  new.held_at := p.held_at;
  new.team_id := p.team_id;
  new.is_draft := p.is_draft;
  return new;
end $$;

drop trigger if exists iterations_guard_parent on iterations;
create trigger iterations_guard_parent before insert or update on iterations
  for each row execute function guard_iteration_parent();

-- When a session's date, team or draft state changes, its rituals follow.
create or replace function sync_iteration_children()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.held_at is distinct from old.held_at or new.team_id is distinct from old.team_id
     or new.is_draft is distinct from old.is_draft then
    update iterations set held_at = new.held_at, team_id = new.team_id, is_draft = new.is_draft
     where parent_id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists iterations_sync_children on iterations;
create trigger iterations_sync_children after update on iterations
  for each row when (new.parent_id is null) execute function sync_iteration_children();

-- -------------------------------------------------------- coverage

-- As in R3, except that a behavior credited by a session and by a ritual
-- inside it counts once. Still runs as the caller (R5).
create or replace view behavior_coverage with (security_invoker = true) as
select
  b.id as behavior_id, b.org_id, b.number, b.title,
  count(p.id) as placement_count,
  count(p.id) filter (where p.template is not null) as template_count,
  (select count(*) from behavior_rituals br where br.behavior_id = b.id) as ritual_count,
  (select count(distinct coalesce(it.parent_id, it.id)) from iterations it
    where b.id = any(it.behavior_ids) and not it.is_draft) as iteration_count,
  (select max(it.held_at) from iterations it where b.id = any(it.behavior_ids) and not it.is_draft) as last_run,
  (count(p.id) < 2) as is_gap
from behaviors b
left join placements p on p.behavior_id = b.id
where b.archived = false
group by b.id, b.org_id, b.number, b.title;

-- ================================================================ R7
-- Identical to migrations/2026-10-20-r7-6cs.sql.


-- -------------------------------------------------------- the six Cs

insert into categories (name, question, position) values ('Cheer', 'What brings us joy?', 6)
on conflict (name) do nothing;

update categories set position = 1, question = 'Who are we when it costs us?',
  definition = 'Acting on our values when it costs us something. What we say and what we do match, so people can trust both.'
  where name = 'Character';
update categories set position = 2, question = 'How do we treat people?',
  definition = 'Making people feel belonging, seen, safe, and supported, so they speak up, take risks, and bring their best.'
  where name = 'Connection';
update categories set position = 3, question = 'How do we create clarity and build capability?',
  definition = 'Clear decisions, high standards, improving work, and the discipline to build capability in all.'
  where name = 'Craft';
update categories set position = 4, question = 'Who is this for and why does it matter?',
  definition = 'Everyone sees who the work serves, why it matters, and how they contribute. It aligns direction and keeps setbacks in perspective.'
  where name = 'Cause';
update categories set position = 5, question = 'How do we stay significant?',
  definition = 'Facing reality, letting go of what no longer works, accepting what we cannot control, and acting boldly on what we own to grow impact.'
  where name = 'Change';
update categories set position = 6, question = 'What brings us joy?',
  definition = 'Celebrating people: noticing what''s good, encouraging effort, enjoying the work together, and recharging so we keep mattering.'
  where name = 'Cheer';

-- -------------------------------------------------------- Cs on behaviors

create table if not exists behavior_categories (
  behavior_id uuid not null references behaviors(id) on delete cascade,
  category    text not null references categories(name) on update cascade,
  primary key (behavior_id, category)
);
create index if not exists behavior_categories_category on behavior_categories (category);
alter table behavior_categories enable row level security;

drop policy if exists "members read behavior categories" on behavior_categories;
create policy "members read behavior categories" on behavior_categories for select
  using (exists (select 1 from behaviors b where b.id = behavior_id and is_member(b.org_id)));
drop policy if exists "editors write behavior categories" on behavior_categories;
create policy "editors write behavior categories" on behavior_categories for all
  using (exists (select 1 from behaviors b where b.id = behavior_id and can_edit(b.org_id)))
  with check (exists (select 1 from behaviors b where b.id = behavior_id and can_edit(b.org_id)));

grant select, insert, update, delete on behavior_categories to authenticated;

-- Filled once, on the first run only: a second run must not bring back a C
-- someone has since taken off a behavior.
do $$
begin
  if not exists (select 1 from behavior_categories) then
    insert into behavior_categories (behavior_id, category)
    select b.id, b.category from behaviors b
     where b.category is not null
    union
    select bv.behavior_id, v.category
      from behavior_values bv join values_ v on v.id = bv.value_id
     where v.category is not null
    on conflict do nothing;
  end if;
end $$;


-- ================================================================ R7.1
-- Identical to migrations/2026-11-16-r7.1-cheer.sql.

update categories set
  definition = 'Celebrating people: noticing what''s good, recognizing progress, enjoying the work together, and recharging for lasting significance.'
  where name = 'Cheer';

-- ================================================================ R7.2
-- Identical to migrations/2026-11-16-r7.2-team-email.sql.

alter table stories      add column if not exists notify_team boolean not null default false;
alter table recognitions add column if not exists notify_team boolean not null default false;

-- ================================================================ R8.0
-- Identical to migrations/2026-11-27-r8.0-miles.sql.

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

-- ================================================================ R8
-- Identical to migrations/2026-11-28-r8-execute.sql.

-- R8 Execute: themes, initiatives and outcomes, and the items that carry the
-- work (goals, rocks, issues, commitments, decisions), each with an owner,
-- visibility, history, and honoring decided on the server's clock.
-- Additive only.

-- ---------------------------------------------------------------- org settings

-- Each org names the item kinds, as it names behaviors: { "rock": ["Rock","Rocks"], ... }
alter table organizations add column if not exists item_labels jsonb not null default '{}'::jsonb;
-- Quarters follow the calendar unless an org's fiscal year starts in another month.
alter table organizations add column if not exists fiscal_year_start int not null default 1
  check (fiscal_year_start between 1 and 12);

-- The first day of the quarter that holds d, for this org's fiscal year.
create or replace function quarter_start(p_org uuid, d date)
returns date language sql stable set search_path = public as $$
  with f as (select coalesce((select fiscal_year_start from organizations where id = p_org), 1) as m)
  select (date_trunc('month', d)
          - make_interval(months => (((extract(month from d)::int - f.m) % 3 + 3) % 3)))::date
  from f;
$$;

-- ---------------------------------------------------------------- strategy

-- 3 to 7 org-wide destinations, about three years out.
create table if not exists themes (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  position    int not null default 0,
  title       text not null,
  description text,
  starts_on   date,
  ends_on     date,
  active      boolean not null default true,
  is_example  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists themes_org on themes (org_id, position);

-- What changes when a theme is carried out well.
create table if not exists outcomes (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  theme_id    uuid not null references themes(id) on delete cascade,
  position    int not null default 0,
  title       text not null,
  description text,
  is_example  boolean not null default false
);

-- A one-year effort that moves a theme. When a theme has none for the year,
-- its default initiative (is_default) stands in, so a rock always has a home.
create table if not exists initiatives (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  theme_id    uuid not null references themes(id) on delete cascade,
  year        int not null default extract(year from now())::int,
  title       text not null,
  description text,
  owner_id    uuid references auth.users(id) on delete set null,
  is_default  boolean not null default false,
  active      boolean not null default true,
  is_example  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists initiatives_theme on initiatives (theme_id, year);

-- Every theme gets its default initiative the moment it is made.
create or replace function add_default_initiative()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into initiatives (org_id, theme_id, title, is_default, is_example)
  values (new.org_id, new.id, new.title, true, new.is_example);
  return new;
end $$;
drop trigger if exists themes_default_initiative on themes;
create trigger themes_default_initiative after insert on themes
  for each row execute function add_default_initiative();

-- The default initiative keeps its theme's name.
create or replace function rename_default_initiative()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.title is distinct from old.title then
    update initiatives set title = new.title where theme_id = new.id and is_default;
  end if;
  return new;
end $$;
drop trigger if exists themes_rename_default on themes;
create trigger themes_rename_default after update on themes
  for each row execute function rename_default_initiative();

-- ---------------------------------------------------------------- items

create table if not exists items (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references organizations(id) on delete cascade,
  kind          text not null check (kind in ('goal','rock','issue','commitment','decision')),
  -- Who sees it: the whole org, a team, or the people on it.
  level         text not null default 'person' check (level in ('org','team','person')),
  team_id       uuid references teams(id) on delete set null,
  title         text not null,
  body          text,
  owner_id      uuid references auth.users(id) on delete set null,
  created_by    uuid references auth.users(id) on delete set null,
  requested_by  uuid references auth.users(id) on delete set null,
  theme_id      uuid references themes(id) on delete set null,
  initiative_id uuid references initiatives(id) on delete set null,
  parent_id     uuid references items(id) on delete set null,
  issue_type    text check (issue_type in ('blocker','idea','insight')),
  -- Goals step up: quarter -> year -> three_year.
  period_kind   text check (period_kind in ('quarter','year','three_year')),
  quarter_start date,
  measure_id    uuid references measures(id) on delete set null,
  target        text,
  done_means    text,
  -- open | on_track | off_track | done | cancelled | dropped | solved
  state         text not null default 'open',
  track         text check (track in ('on','off')),
  outcome       text,
  outcome_reason text,
  first_due_on  date,
  due_on        date,
  closed_at     timestamptz,
  priority      int,
  behavior_ids  uuid[] not null default '{}',
  source_iteration_id uuid references iterations(id) on delete set null,
  source        text not null default 'person' check (source in ('person','session','coach','import','email')),
  is_draft      boolean not null default false,
  is_example    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists items_org_kind on items (org_id, kind, state);
create index if not exists items_owner on items (owner_id, kind, state);
create index if not exists items_iteration on items (source_iteration_id);
create index if not exists items_parent on items (parent_id);

-- Every change, on the server's clock. Never edited.
create table if not exists item_events (
  id        uuid primary key default gen_random_uuid(),
  item_id   uuid not null references items(id) on delete cascade,
  org_id    uuid not null references organizations(id) on delete cascade,
  kind      text not null,          -- created | state | due | owner | title | body | track | coach_edit ...
  from_val  text,
  to_val    text,
  in_time   boolean,                -- for a moved or cancelled commitment
  note      text,
  via       text not null default 'portal',   -- portal | coach | email | import
  by        uuid references auth.users(id) on delete set null,
  at        timestamptz not null default now()
);
create index if not exists item_events_item on item_events (item_id, at);

-- ---------------------------------------------------------------- visibility

create or replace function my_team(p_org uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select team_id from memberships where org_id = p_org and user_id = auth.uid();
$$;

-- Org-level items: everyone. Team items: the whole team. Person items: the
-- owner, creator and requester, leaders on the owner's or creator's team, and
-- admins and the champion. Leaders on a team also see that team's items.
create or replace function can_see_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id) and (
    can_edit(i.org_id)
    or i.owner_id = auth.uid() or i.created_by = auth.uid() or i.requested_by = auth.uid()
    or (i.level = 'org' and not i.is_draft)
    or (i.level = 'team' and not i.is_draft and i.team_id is not null and i.team_id = my_team(i.org_id))
    or (can_lead(i.org_id) and my_team(i.org_id) is not null and exists (
          select 1 from memberships m
           where m.org_id = i.org_id and m.team_id = my_team(i.org_id)
             and m.user_id in (i.owner_id, i.created_by)))
    -- Earlier owners keep read access to what they held.
    or exists (select 1 from item_events e where e.item_id = i.id and e.kind = 'owner' and e.from_val = auth.uid()::text)
  );
$$;

create or replace function can_change_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id) and (
    can_edit(i.org_id)
    or i.owner_id = auth.uid() or i.created_by = auth.uid()
    or (i.kind = 'goal' and can_lead(i.org_id))
  );
$$;

-- ---------------------------------------------------------------- honoring

-- Commitments: honored if done, moved or cancelled before the date. Decided
-- here, on the server's clock, so an edit after the fact can't turn a miss
-- into a kept. Everything else gets its history written the same way.
create or replace function items_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare today date := portal_today(); moved_late boolean := false;
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    new.owner_id := coalesce(new.owner_id, new.created_by);
    if new.kind = 'commitment' and new.due_on is not null then
      new.first_due_on := new.due_on;
    end if;
    if new.kind = 'issue' and new.issue_type is null then new.issue_type := 'blocker'; end if;
    if new.kind = 'rock' and new.quarter_start is null then
      new.quarter_start := quarter_start(new.org_id, coalesce(new.due_on, today));
    end if;
    -- A rock links to an initiative; with only a theme, the theme's default stands in.
    if new.kind = 'rock' and new.initiative_id is null and new.theme_id is not null then
      select id into new.initiative_id from initiatives
       where theme_id = new.theme_id and is_default limit 1;
    end if;
    if new.initiative_id is not null and new.theme_id is null then
      select theme_id into new.theme_id from initiatives where id = new.initiative_id;
    end if;
    return new;
  end if;

  -- Fields nobody sets by hand.
  new.created_by := old.created_by;
  new.first_due_on := coalesce(old.first_due_on, new.first_due_on);
  if new.initiative_id is distinct from old.initiative_id and new.initiative_id is not null then
    select theme_id into new.theme_id from initiatives where id = new.initiative_id;
  end if;

  if new.state is distinct from old.state then
    if new.state in ('done','cancelled','dropped','solved') then
      new.closed_at := now();
      if new.kind = 'commitment' then
        -- A date moved after it had passed already broke it.
        moved_late := exists (select 1 from item_events e where e.item_id = old.id and e.kind = 'due' and e.in_time = false);
        new.outcome := case
          when moved_late and new.state = 'done' then 'late'
          when moved_late then 'missed'
          when new.state = 'done' and today <= coalesce(old.due_on, today) and old.due_on = old.first_due_on then 'kept'
          when new.state = 'done' and today <= coalesce(old.due_on, today) then 'kept_moved'
          when new.state = 'done' then 'late'
          when new.state = 'cancelled' and today <= coalesce(old.due_on, today) then 'cancelled_in_time'
          else 'missed' end;
      end if;
    elsif old.state in ('done','cancelled','dropped','solved') then
      new.closed_at := null;
      if new.kind = 'commitment' then new.outcome := null; end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists items_before on items;
create trigger items_before before insert or update on items
  for each row execute function items_before_write();

create or replace function items_after_write()
returns trigger language plpgsql security definer set search_path = public as $$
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
    insert into item_events (item_id, org_id, kind, via, by) values (new.id, new.org_id, 'body', via, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists items_after on items;
create trigger items_after after insert or update on items
  for each row execute function items_after_write();

-- A commitment is broken when it closes late or missed, or sits open past its date.
create or replace function commitment_broken(i items)
returns boolean language sql stable set search_path = public as $$
  select i.kind = 'commitment' and not i.is_draft and (
    i.outcome in ('late','missed')
    or (i.state not in ('done','cancelled') and i.due_on is not null and i.due_on < portal_today()));
$$;

-- Your follow-through: this quarter's counts and the Word Kept streak (whole
-- weeks since your last broken commitment, counted from the first one you made).
create or replace function my_follow_through(p_org uuid)
returns json language sql stable security definer set search_path = public as $$
  with mine as (
    select * from items i
     where i.org_id = p_org and i.owner_id = auth.uid() and i.kind = 'commitment' and not i.is_draft
  ),
  q as (select quarter_start(p_org, portal_today()) as start),
  quarter as (
    select m.* from mine m, q
     where coalesce(m.closed_at::date, m.due_on) >= q.start
       and (m.state in ('done','cancelled') or m.due_on < portal_today())
  ),
  last_broken as (
    select max(coalesce(case when m.outcome in ('late','missed') then m.first_due_on end,
                        case when m.state not in ('done','cancelled') then m.due_on end)) as d
      from mine m
     where m.outcome in ('late','missed')
        or (m.state not in ('done','cancelled') and m.due_on < portal_today())
  ),
  first_made as (select min(created_at)::date as d from mine)
  select json_build_object(
    'quarter_start', (select start from q),
    'closed', (select count(*) from quarter),
    'honored', (select count(*) from quarter where outcome in ('kept','kept_moved','cancelled_in_time')),
    'kept_first_date', (select count(*) from quarter where outcome = 'kept'),
    'moved_in_time', (select count(*) from quarter where outcome = 'kept_moved'),
    'cancelled_in_time', (select count(*) from quarter where outcome = 'cancelled_in_time'),
    'broken', (select count(*) from quarter
                where outcome in ('late','missed') or (state not in ('done','cancelled') and due_on < portal_today())),
    'last_broken_on', (select d from last_broken),
    'word_kept_weeks', case when (select d from first_made) is null then 0
      else ((portal_today() - greatest(coalesce((select d from last_broken), (select d from first_made)),
                                       (select d from first_made))) / 7) end,
    'open', (select count(*) from mine where state not in ('done','cancelled')),
    'overdue', (select count(*) from mine where state not in ('done','cancelled') and due_on < portal_today())
  )
  where is_member(p_org);
$$;

-- ---------------------------------------------------------------- policies

alter table themes      enable row level security;
alter table outcomes    enable row level security;
alter table initiatives enable row level security;
alter table items       enable row level security;
alter table item_events enable row level security;

-- Strategy is visible to everyone; admins and leaders edit it.
drop policy if exists "members read themes" on themes;
create policy "members read themes" on themes for select using (is_member(org_id));
drop policy if exists "leaders write themes" on themes;
create policy "leaders write themes" on themes for all using (can_lead(org_id)) with check (can_lead(org_id));
drop policy if exists "members read outcomes" on outcomes;
create policy "members read outcomes" on outcomes for select using (is_member(org_id));
drop policy if exists "leaders write outcomes" on outcomes;
create policy "leaders write outcomes" on outcomes for all using (can_lead(org_id)) with check (can_lead(org_id));
drop policy if exists "members read initiatives" on initiatives;
create policy "members read initiatives" on initiatives for select using (is_member(org_id));
drop policy if exists "leaders write initiatives" on initiatives;
create policy "leaders write initiatives" on initiatives for all using (can_lead(org_id)) with check (can_lead(org_id));

drop policy if exists "see items" on items;
create policy "see items" on items for select using (can_see_item(items));
drop policy if exists "members raise items" on items;
create policy "members raise items" on items for insert
  with check (is_member(org_id) and created_by = auth.uid() and (kind <> 'goal' or can_lead(org_id)));
drop policy if exists "owners change items" on items;
create policy "owners change items" on items for update using (can_change_item(items)) with check (is_member(org_id));
drop policy if exists "creators remove items" on items;
create policy "creators remove items" on items for delete using (can_edit(org_id) or created_by = auth.uid());

drop policy if exists "see item history" on item_events;
create policy "see item history" on item_events for select
  using (exists (select 1 from items i where i.id = item_id and can_see_item(i)));

grant select, insert, update, delete on themes, outcomes, initiatives, items to authenticated;
grant select on item_events to authenticated;
grant execute on function my_follow_through(uuid) to authenticated;
grant execute on function quarter_start(uuid, date) to authenticated;
grant execute on function can_see_item(items) to authenticated;
grant execute on function can_change_item(items) to authenticated;

-- ---------------------------------------------------------------- Miles edits

-- What Miles proposed in a reply, and what became of each: proposed, saved,
-- undone or declined. The change itself is made by the person, as themselves.
alter table coach_messages add column if not exists actions jsonb;
drop policy if exists "rate own coach messages" on coach_messages;
create policy "rate own coach messages" on coach_messages for update
  using (exists (select 1 from coach_threads t where t.id = thread_id and t.user_id = auth.uid()));

-- Behavior edits Miles helped make, kept so they can be undone and traced.
create table if not exists behavior_edits (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  behavior_id uuid not null references behaviors(id) on delete cascade,
  field       text not null,
  from_val    text,
  to_val      text,
  via         text not null default 'coach',
  by          uuid references auth.users(id) on delete set null,
  at          timestamptz not null default now()
);
alter table behavior_edits enable row level security;
drop policy if exists "editors read behavior edits" on behavior_edits;
create policy "editors read behavior edits" on behavior_edits for select using (can_edit(org_id));
drop policy if exists "editors log behavior edits" on behavior_edits;
create policy "editors log behavior edits" on behavior_edits for insert
  with check (can_edit(org_id) and by = auth.uid());
grant select, insert on behavior_edits to authenticated;

-- A draft session's items publish with it.
create or replace function publish_session_items()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.is_draft and not new.is_draft then
    update items set is_draft = false where source_iteration_id = new.id and is_draft;
  end if;
  return new;
end $$;
drop trigger if exists iterations_publish_items on iterations;
create trigger iterations_publish_items after update of is_draft on iterations
  for each row execute function publish_session_items();

-- A change Miles proposed and the person confirmed. It runs as the person,
-- under the same rules as any edit, and its history says it came by Miles.
create or replace function coach_update_item(p_id uuid, p_changes jsonb)
returns items language plpgsql security invoker set search_path = public as $$
declare r items;
begin
  perform set_config('cp.via', 'coach', true);
  update items set
    state      = case when p_changes ? 'state'    then p_changes->>'state'          else state end,
    due_on     = case when p_changes ? 'due_on'   then (p_changes->>'due_on')::date else due_on end,
    owner_id   = case when p_changes ? 'owner_id' then (p_changes->>'owner_id')::uuid else owner_id end,
    title      = case when p_changes ? 'title'    then p_changes->>'title'          else title end,
    body       = case when p_changes ? 'body'     then p_changes->>'body'           else body end,
    track      = case when p_changes ? 'track'    then nullif(p_changes->>'track', '') else track end,
    theme_id   = case when p_changes ? 'theme_id' then (p_changes->>'theme_id')::uuid else theme_id end,
    initiative_id = case when p_changes ? 'initiative_id' then (p_changes->>'initiative_id')::uuid else initiative_id end
  where id = p_id
  returning * into r;
  if r.id is null then raise exception 'You can''t change that item.'; end if;
  return r;
end $$;
grant execute on function coach_update_item(uuid, jsonb) to authenticated;

-- ================================================================ R8.1
-- Identical to migrations/2026-11-28-r8.1-measures-owners.sql.

-- R8.1 Measures move from Track into Execute, under a theme; every theme,
-- initiative and measure has an owner. Additive only.

alter table themes   add column if not exists owner_id uuid references auth.users(id) on delete set null;

alter table measures add column if not exists theme_id   uuid references themes(id) on delete set null;
alter table measures add column if not exists owner_id   uuid references auth.users(id) on delete set null;
alter table measures add column if not exists unit       text;
alter table measures add column if not exists direction  text not null default 'up' check (direction in ('up','down'));
-- A measure runs until it is retired.
alter table measures add column if not exists active     boolean not null default true;
alter table measures add column if not exists retired_at timestamptz;
alter table measures add column if not exists created_at timestamptz not null default now();

-- Whoever makes a theme, initiative or measure owns it until it is handed on.
create or replace function default_owner()
returns trigger language plpgsql set search_path = public as $$
begin
  new.owner_id := coalesce(new.owner_id, auth.uid());
  return new;
end $$;
drop trigger if exists themes_default_owner on themes;
create trigger themes_default_owner before insert on themes for each row execute function default_owner();
drop trigger if exists initiatives_default_owner on initiatives;
create trigger initiatives_default_owner before insert on initiatives for each row execute function default_owner();
drop trigger if exists measures_default_owner on measures;
create trigger measures_default_owner before insert on measures for each row execute function default_owner();

-- A theme's default initiative is owned by the theme's owner.
create or replace function add_default_initiative()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into initiatives (org_id, theme_id, title, is_default, is_example, owner_id)
  values (new.org_id, new.id, new.title, true, new.is_example, new.owner_id);
  return new;
end $$;

-- Measures are strategy now: leaders and admins define them, as they do themes.
drop policy if exists "champions write measures" on measures;
drop policy if exists "leaders write measures" on measures;
create policy "leaders write measures" on measures for all using (can_lead(org_id)) with check (can_lead(org_id));

-- Retiring stamps the date; bringing one back clears it.
create or replace function measures_retire_stamp()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.active is distinct from old.active then
    new.retired_at := case when new.active then null else now() end;
  end if;
  return new;
end $$;
drop trigger if exists measures_retire on measures;
create trigger measures_retire before update on measures for each row execute function measures_retire_stamp();

-- Every org that has measures gets a "High-Perf Culture" theme to hold them,
-- owned by its culture champion, and its measures move under it.
do $$
declare o record; t uuid; champ uuid;
begin
  for o in select distinct org_id from measures where theme_id is null loop
    select m.user_id into champ from memberships m where m.org_id = o.org_id and m.role = 'champion' limit 1;
    select id into t from themes where org_id = o.org_id and title = 'High-Perf Culture' limit 1;
    if t is null then
      insert into themes (org_id, title, description, owner_id, position)
      values (o.org_id, 'High-Perf Culture',
              'The culture that makes the rest possible: the measures our behaviors are meant to move.',
              champ, -1)
      returning id into t;
    end if;
    update measures set theme_id = t, owner_id = coalesce(owner_id, champ) where org_id = o.org_id and theme_id is null;
    update initiatives set owner_id = coalesce(owner_id, champ) where theme_id = t and is_default;
  end loop;
end $$;

-- ================================================================ R8.2
-- Identical to migrations/2026-11-28-r8.2-periods.sql.

-- R8.2 Periods you close. Measures get threshold / target / stretch bands per
-- quarter, year and 3-year period, and a number every week. Rocks get a
-- weekly code (G on schedule, Y issues, R blocked, C complete). Closing a
-- period archives it: open work carries forward, and the closed period can
-- still be viewed but no longer changed. Additive only.

-- ---------------------------------------------------------------- periods

-- 3-year periods run from this date in 3-year steps. Quarters and years
-- follow fiscal_year_start (R8).
alter table organizations add column if not exists three_year_start date;
update organizations set three_year_start = make_date(2026, fiscal_year_start, 1) where three_year_start is null;

create or replace function default_three_year_start()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.three_year_start is null then
    new.three_year_start := make_date(extract(year from now())::int, coalesce(new.fiscal_year_start, 1), 1);
  end if;
  return new;
end $$;
drop trigger if exists organizations_three_year on organizations;
create trigger organizations_three_year before insert on organizations
  for each row execute function default_three_year_start();

-- A closed period: archived, read-only, with a snapshot of what it said.
create table if not exists period_closures (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  kind       text not null check (kind in ('quarter','year','three_year')),
  starts_on  date not null,
  ends_on    date not null,
  closed_at  timestamptz not null default now(),
  closed_by  uuid references auth.users(id) on delete set null default auth.uid(),
  snapshot   jsonb,
  unique (org_id, kind, starts_on)
);

create or replace function period_closed(p_org uuid, p_kind text, d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from period_closures c
                  where c.org_id = p_org and c.kind = p_kind and d between c.starts_on and c.ends_on);
$$;

create or replace function period_end(p_kind text, p_start date)
returns date language sql immutable as $$
  select (p_start + case p_kind when 'quarter' then interval '3 months'
                                when 'year' then interval '12 months'
                                else interval '36 months' end - interval '1 day')::date;
$$;

-- ---------------------------------------------------------------- strategy text

alter table themes      add column if not exists success_outcome text;
alter table initiatives add column if not exists done_means text;
alter table initiatives add column if not exists state text not null default 'open'
  check (state in ('open','done','dropped','carried'));
alter table initiatives add column if not exists carried_from uuid references initiatives(id) on delete set null;

-- ---------------------------------------------------------------- measures

-- Three bands per measure per period: below threshold is Unacceptable,
-- threshold to target Satisfactory, target to stretch Good, stretch and up
-- Outstanding. Lower-is-better measures run the other way.
create table if not exists measure_goals (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  measure_id uuid not null references measures(id) on delete cascade,
  kind       text not null check (kind in ('quarter','year','three_year')),
  starts_on  date not null,
  threshold  numeric,
  target     numeric,
  stretch    numeric,
  updated_by uuid references auth.users(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (measure_id, kind, starts_on)
);
create index if not exists measure_goals_org on measure_goals (org_id, kind, starts_on);

-- One number per measure per week, by the week's ending date.
create table if not exists measure_values (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  measure_id  uuid not null references measures(id) on delete cascade,
  week_ending date not null,
  value       numeric not null,
  note        text,
  entered_by  uuid references auth.users(id) on delete set null default auth.uid(),
  entered_at  timestamptz not null default now(),
  unique (measure_id, week_ending)
);
create index if not exists measure_values_org on measure_values (org_id, week_ending desc);

-- Values recorded the old way, as text per named period, become weekly
-- numbers on the Friday of the week they were recorded. The text stays.
insert into measure_values (org_id, measure_id, week_ending, value, note, entered_by)
select e.org_id, kv.key::uuid,
       e.recorded_at::date + ((5 - extract(isodow from e.recorded_at::date)::int + 7) % 7),
       nullif(regexp_replace(kv.value, '[^0-9.\-]', '', 'g'), '')::numeric,
       e.period, null
  from measure_entries e, jsonb_each_text(e.values) kv
 where nullif(regexp_replace(kv.value, '[^0-9.\-]', '', 'g'), '') is not null
   and exists (select 1 from measures m where m.id = kv.key::uuid)
on conflict (measure_id, week_ending) do nothing;
update measures m set unit = '%'
 where unit is null and exists (
   select 1 from measure_entries e, jsonb_each_text(e.values) kv
    where kv.key = m.id::text and kv.value like '%\%%');

-- ---------------------------------------------------------------- rocks

alter table items add column if not exists carried_from uuid references items(id) on delete set null;
alter table items add column if not exists series_id    uuid;
-- The latest weekly code, kept here so lists and Miles needn't look it up.
alter table items add column if not exists status_code  text check (status_code in ('G','Y','R','C'));

create table if not exists item_weeks (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  item_id     uuid not null references items(id) on delete cascade,
  week_ending date not null,
  code        text not null check (code in ('G','Y','R','C')),
  set_by      uuid references auth.users(id) on delete set null default auth.uid(),
  set_at      timestamptz not null default now(),
  unique (item_id, week_ending)
);
create index if not exists item_weeks_item on item_weeks (item_id, week_ending desc);

-- The latest code sets the rock's status: C completes it, anything else
-- reopens it; G is on track, Y and R are off. Nothing derived is typed.
create or replace function item_weeks_apply()
returns trigger language plpgsql security definer set search_path = public as $$
declare it uuid := coalesce(new.item_id, old.item_id); latest text;
begin
  select code into latest from item_weeks where item_id = it order by week_ending desc limit 1;
  update items set
    status_code = latest,
    track = case latest when 'G' then 'on' when 'Y' then 'off' when 'R' then 'off' else track end,
    state = case when latest = 'C' and state = 'open' then 'done'
                 when latest is distinct from 'C' and state = 'done' then 'open'
                 else state end
  where id = it and (status_code is distinct from latest
                     or (latest = 'C' and state = 'open') or (latest is distinct from 'C' and state = 'done'));
  return null;
end $$;
drop trigger if exists item_weeks_after on item_weeks;
create trigger item_weeks_after after insert or update or delete on item_weeks
  for each row execute function item_weeks_apply();

-- 'carried' closes an item too: it went forward into the next period.
create or replace function items_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare today date := portal_today(); moved_late boolean := false;
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    new.owner_id := coalesce(new.owner_id, new.created_by);
    if new.kind = 'commitment' and new.due_on is not null then
      new.first_due_on := new.due_on;
    end if;
    if new.kind = 'issue' and new.issue_type is null then new.issue_type := 'blocker'; end if;
    if new.kind = 'rock' and new.quarter_start is null then
      new.quarter_start := quarter_start(new.org_id, coalesce(new.due_on, today));
    end if;
    if new.kind = 'rock' and new.initiative_id is null and new.theme_id is not null then
      select id into new.initiative_id from initiatives
       where theme_id = new.theme_id and is_default limit 1;
    end if;
    if new.initiative_id is not null and new.theme_id is null then
      select theme_id into new.theme_id from initiatives where id = new.initiative_id;
    end if;
    return new;
  end if;

  new.created_by := old.created_by;
  new.first_due_on := coalesce(old.first_due_on, new.first_due_on);
  if new.initiative_id is distinct from old.initiative_id and new.initiative_id is not null then
    select theme_id into new.theme_id from initiatives where id = new.initiative_id;
  end if;

  if new.state is distinct from old.state then
    if new.state in ('done','cancelled','dropped','solved','carried') then
      new.closed_at := now();
      if new.kind = 'commitment' then
        moved_late := exists (select 1 from item_events e where e.item_id = old.id and e.kind = 'due' and e.in_time = false);
        new.outcome := case
          when moved_late and new.state = 'done' then 'late'
          when moved_late then 'missed'
          when new.state = 'done' and today <= coalesce(old.due_on, today) and old.due_on = old.first_due_on then 'kept'
          when new.state = 'done' and today <= coalesce(old.due_on, today) then 'kept_moved'
          when new.state = 'done' then 'late'
          when new.state = 'cancelled' and today <= coalesce(old.due_on, today) then 'cancelled_in_time'
          else 'missed' end;
      end if;
    elsif old.state in ('done','cancelled','dropped','solved','carried') then
      new.closed_at := null;
      if new.kind = 'commitment' then new.outcome := null; end if;
    end if;
  end if;
  return new;
end $$;

-- A rock in a closed quarter can be read but not changed.
create or replace function can_change_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id)
    and not (i.kind = 'rock' and i.quarter_start is not null and period_closed(i.org_id, 'quarter', i.quarter_start))
    and (can_edit(i.org_id)
         or i.owner_id = auth.uid() or i.created_by = auth.uid()
         or (i.kind = 'goal' and can_lead(i.org_id)));
$$;

-- ---------------------------------------------------------------- closing

-- Close a period: every open rock (quarter) or initiative (year) is carried
-- forward, marked done, or dropped, as decided; bands are copied forward as a
-- starting point; the snapshot keeps what the period said. Leaders and admins.
create or replace function close_period(p_org uuid, p_kind text, p_start date, p_decisions jsonb, p_snapshot jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  p_end date := period_end(p_kind, p_start);
  next_start date := period_end(p_kind, p_start) + 1;
  r record; d text; new_ini uuid; carried int := 0; closed int := 0;
begin
  if not can_lead(p_org) then raise exception 'Only leaders and admins can close a period.'; end if;
  if p_kind not in ('quarter','year','three_year') then raise exception 'Unknown period.'; end if;
  if exists (select 1 from period_closures where org_id = p_org and kind = p_kind and starts_on = p_start) then
    raise exception 'That period is already closed.';
  end if;

  if p_kind = 'year' then
    for r in select * from initiatives where org_id = p_org and not is_default and state = 'open'
               and year = extract(year from p_start)::int loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        insert into initiatives (org_id, theme_id, year, title, description, owner_id, done_means, carried_from, is_example)
        values (r.org_id, r.theme_id, r.year + 1, r.title, r.description, r.owner_id, r.done_means, r.id, r.is_example);
        update initiatives set state = 'carried' where id = r.id;
        carried := carried + 1;
      else
        update initiatives set state = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  if p_kind = 'quarter' then
    for r in select * from items where org_id = p_org and kind = 'rock' and quarter_start = p_start
               and state not in ('done','cancelled','dropped','solved','carried') loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        -- A rock whose initiative was carried into a new year follows it.
        select id into new_ini from initiatives where carried_from = r.initiative_id order by year desc limit 1;
        insert into items (org_id, kind, level, team_id, title, body, owner_id, created_by, requested_by,
                           theme_id, initiative_id, parent_id, quarter_start, due_on, done_means, behavior_ids,
                           source, carried_from, series_id, is_example)
        values (r.org_id, 'rock', r.level, r.team_id, r.title, r.body, r.owner_id, auth.uid(), r.requested_by,
                r.theme_id, coalesce(new_ini, r.initiative_id), r.parent_id, next_start, period_end('quarter', next_start),
                r.done_means, r.behavior_ids, r.source, r.id, coalesce(r.series_id, r.id), r.is_example);
        update items set state = 'carried', outcome = 'carried' where id = r.id;
        carried := carried + 1;
      else
        update items set state = case d when 'done' then 'done' else 'dropped' end,
                         outcome = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  -- Bands carry forward as a starting point, where the next period has none.
  insert into measure_goals (org_id, measure_id, kind, starts_on, threshold, target, stretch)
  select g.org_id, g.measure_id, g.kind, next_start, g.threshold, g.target, g.stretch
    from measure_goals g join measures m on m.id = g.measure_id and m.active
   where g.org_id = p_org and g.kind = p_kind and g.starts_on = p_start
  on conflict (measure_id, kind, starts_on) do nothing;

  insert into period_closures (org_id, kind, starts_on, ends_on, snapshot)
  values (p_org, p_kind, p_start, p_end, p_snapshot);
  return json_build_object('carried', carried, 'closed', closed, 'next_start', next_start);
end $$;

-- Reopening lets an admin correct a closed period. Carried work stays carried.
create or replace function reopen_period(p_org uuid, p_kind text, p_start date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_edit(p_org) then raise exception 'Only admins can reopen a closed period.'; end if;
  delete from period_closures where org_id = p_org and kind = p_kind and starts_on = p_start;
end $$;

-- ---------------------------------------------------------------- policies

alter table period_closures enable row level security;
alter table measure_goals   enable row level security;
alter table measure_values  enable row level security;
alter table item_weeks      enable row level security;

drop policy if exists "members read closures" on period_closures;
create policy "members read closures" on period_closures for select using (is_member(org_id));

drop policy if exists "members read measure goals" on measure_goals;
create policy "members read measure goals" on measure_goals for select using (is_member(org_id));
drop policy if exists "leaders set open bands" on measure_goals;
create policy "leaders set open bands" on measure_goals for all
  using (can_lead(org_id) and not period_closed(org_id, kind, starts_on))
  with check (can_lead(org_id) and not period_closed(org_id, kind, starts_on));

drop policy if exists "members read measure values" on measure_values;
create policy "members read measure values" on measure_values for select using (is_member(org_id));
drop policy if exists "owners and leaders enter values" on measure_values;
create policy "owners and leaders enter values" on measure_values for all
  using ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not period_closed(org_id, 'quarter', week_ending))
  with check ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not period_closed(org_id, 'quarter', week_ending));

drop policy if exists "see rock weeks" on item_weeks;
create policy "see rock weeks" on item_weeks for select
  using (exists (select 1 from items i where i.id = item_id and can_see_item(i)));
drop policy if exists "owners code rock weeks" on item_weeks;
create policy "owners code rock weeks" on item_weeks for all
  using (exists (select 1 from items i where i.id = item_id and can_change_item(i)) and not period_closed(org_id, 'quarter', week_ending))
  with check (exists (select 1 from items i where i.id = item_id and can_change_item(i)) and not period_closed(org_id, 'quarter', week_ending));

grant select on period_closures to authenticated;
grant select, insert, update, delete on measure_goals, measure_values, item_weeks to authenticated;
grant execute on function close_period(uuid, text, date, jsonb, jsonb) to authenticated;
grant execute on function reopen_period(uuid, text, date) to authenticated;
grant execute on function period_closed(uuid, text, date) to authenticated;

-- ================================================================ R8.3
-- Identical to migrations/2026-11-29-r8.3-separate-closes.sql.

-- R8.3 Rocks and measures close separately. A closure now has a scope:
-- 'rocks' (rocks at a quarter, initiatives at a year, themes at 3 years) or
-- 'measures' (bands and weekly values). Closing measures can set each
-- measure's period-end value. Additive, apart from replacing R8.2's functions.

alter table period_closures add column if not exists scope text not null default 'rocks'
  check (scope in ('rocks','measures'));
alter table period_closures drop constraint if exists period_closures_org_id_kind_starts_on_key;
create unique index if not exists period_closures_scope_key on period_closures (org_id, scope, kind, starts_on);

create or replace function period_closed_for(p_org uuid, p_scope text, p_kind text, d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from period_closures c
                  where c.org_id = p_org and c.scope = p_scope and c.kind = p_kind and d between c.starts_on and c.ends_on);
$$;
grant execute on function period_closed_for(uuid, text, text, date) to authenticated;

-- Rocks lock with the rocks close; bands and values with the measures close.
create or replace function can_change_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id)
    and not (i.kind = 'rock' and i.quarter_start is not null and period_closed_for(i.org_id, 'rocks', 'quarter', i.quarter_start))
    and (can_edit(i.org_id)
         or i.owner_id = auth.uid() or i.created_by = auth.uid()
         or (i.kind = 'goal' and can_lead(i.org_id)));
$$;

drop policy if exists "leaders set open bands" on measure_goals;
create policy "leaders set open bands" on measure_goals for all
  using (can_lead(org_id) and not period_closed_for(org_id, 'measures', kind, starts_on))
  with check (can_lead(org_id) and not period_closed_for(org_id, 'measures', kind, starts_on));

drop policy if exists "owners and leaders enter values" on measure_values;
create policy "owners and leaders enter values" on measure_values for all
  using ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not period_closed_for(org_id, 'measures', 'quarter', week_ending))
  with check ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not period_closed_for(org_id, 'measures', 'quarter', week_ending));

drop policy if exists "owners code rock weeks" on item_weeks;
create policy "owners code rock weeks" on item_weeks for all
  using (exists (select 1 from items i where i.id = item_id and can_change_item(i)) and not period_closed_for(org_id, 'rocks', 'quarter', week_ending))
  with check (exists (select 1 from items i where i.id = item_id and can_change_item(i)) and not period_closed_for(org_id, 'rocks', 'quarter', week_ending));

drop function if exists close_period(uuid, text, date, jsonb, jsonb);
drop function if exists reopen_period(uuid, text, date);

-- p_decisions: for rocks, { item or initiative id: carry | done | drop }.
-- p_end_values: for measures, { measure id: number }, written on the
-- period's last Friday as its end value.
create or replace function close_period(p_org uuid, p_scope text, p_kind text, p_start date,
                                        p_decisions jsonb, p_end_values jsonb, p_snapshot jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  p_end date := period_end(p_kind, p_start);
  next_start date := period_end(p_kind, p_start) + 1;
  last_friday date := period_end(p_kind, p_start) - ((extract(isodow from period_end(p_kind, p_start))::int - 5 + 7) % 7);
  r record; d text; kv record; new_ini uuid; carried int := 0; closed int := 0; ends int := 0;
begin
  if not can_lead(p_org) then raise exception 'Only leaders and admins can close a period.'; end if;
  if p_scope not in ('rocks','measures') or p_kind not in ('quarter','year','three_year') then raise exception 'Unknown period.'; end if;
  if exists (select 1 from period_closures where org_id = p_org and scope = p_scope and kind = p_kind and starts_on = p_start) then
    raise exception 'That period is already closed.';
  end if;

  if p_scope = 'rocks' and p_kind = 'year' then
    for r in select * from initiatives where org_id = p_org and not is_default and state = 'open'
               and year = extract(year from p_start)::int loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        insert into initiatives (org_id, theme_id, year, title, description, owner_id, done_means, carried_from, is_example)
        values (r.org_id, r.theme_id, r.year + 1, r.title, r.description, r.owner_id, r.done_means, r.id, r.is_example);
        update initiatives set state = 'carried' where id = r.id;
        carried := carried + 1;
      else
        update initiatives set state = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  if p_scope = 'rocks' and p_kind = 'quarter' then
    for r in select * from items where org_id = p_org and kind = 'rock' and quarter_start = p_start
               and state not in ('done','cancelled','dropped','solved','carried') loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        select id into new_ini from initiatives where carried_from = r.initiative_id order by year desc limit 1;
        insert into items (org_id, kind, level, team_id, title, body, owner_id, created_by, requested_by,
                           theme_id, initiative_id, parent_id, quarter_start, due_on, done_means, behavior_ids,
                           source, carried_from, series_id, is_example)
        values (r.org_id, 'rock', r.level, r.team_id, r.title, r.body, r.owner_id, auth.uid(), r.requested_by,
                r.theme_id, coalesce(new_ini, r.initiative_id), r.parent_id, next_start, period_end('quarter', next_start),
                r.done_means, r.behavior_ids, r.source, r.id, coalesce(r.series_id, r.id), r.is_example);
        update items set state = 'carried', outcome = 'carried' where id = r.id;
        carried := carried + 1;
      else
        update items set state = case d when 'done' then 'done' else 'dropped' end,
                         outcome = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  if p_scope = 'measures' then
    for kv in select key, value from jsonb_each_text(coalesce(p_end_values, '{}'::jsonb)) loop
      if nullif(kv.value, '') is not null and exists (select 1 from measures m where m.id = kv.key::uuid and m.org_id = p_org) then
        insert into measure_values (org_id, measure_id, week_ending, value, note, entered_by)
        values (p_org, kv.key::uuid, last_friday, kv.value::numeric, 'Period end', auth.uid())
        on conflict (measure_id, week_ending) do update set value = excluded.value, note = 'Period end', entered_at = now();
        ends := ends + 1;
      end if;
    end loop;
    insert into measure_goals (org_id, measure_id, kind, starts_on, threshold, target, stretch)
    select g.org_id, g.measure_id, g.kind, next_start, g.threshold, g.target, g.stretch
      from measure_goals g join measures m on m.id = g.measure_id and m.active
     where g.org_id = p_org and g.kind = p_kind and g.starts_on = p_start
    on conflict (measure_id, kind, starts_on) do nothing;
  end if;

  insert into period_closures (org_id, scope, kind, starts_on, ends_on, snapshot)
  values (p_org, p_scope, p_kind, p_start, p_end, p_snapshot);
  return json_build_object('carried', carried, 'closed', closed, 'end_values', ends, 'next_start', next_start);
end $$;

-- Reopening lets an admin correct a closed period. Carried work stays carried.
create or replace function reopen_period(p_org uuid, p_scope text, p_kind text, p_start date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_edit(p_org) then raise exception 'Only admins can reopen a closed period.'; end if;
  delete from period_closures where org_id = p_org and scope = p_scope and kind = p_kind and starts_on = p_start;
end $$;

grant execute on function close_period(uuid, text, text, date, jsonb, jsonb, jsonb) to authenticated;
grant execute on function reopen_period(uuid, text, text, date) to authenticated;

-- A new code on a dropped rock (after its quarter is reopened) brings it back.
create or replace function item_weeks_apply()
returns trigger language plpgsql security definer set search_path = public as $$
declare it uuid := coalesce(new.item_id, old.item_id); latest text;
begin
  select code into latest from item_weeks where item_id = it order by week_ending desc limit 1;
  update items set
    status_code = latest,
    track = case latest when 'G' then 'on' when 'Y' then 'off' when 'R' then 'off' else track end,
    state = case when latest = 'C' and state in ('open','dropped') then 'done'
                 when latest is not null and latest <> 'C' and state in ('done','dropped') then 'open'
                 else state end
  where id = it and state <> 'carried';
  return null;
end $$;

-- A rock carried forward can't be re-coded, even after its quarter reopens.
drop policy if exists "owners code rock weeks" on item_weeks;
create policy "owners code rock weeks" on item_weeks for all
  using (exists (select 1 from items i where i.id = item_id and i.state <> 'carried' and can_change_item(i))
         and not period_closed_for(org_id, 'rocks', 'quarter', week_ending))
  with check (exists (select 1 from items i where i.id = item_id and i.state <> 'carried' and can_change_item(i))
         and not period_closed_for(org_id, 'rocks', 'quarter', week_ending));


-- ================================================================ R8.4
-- R8.4 Period versions. Rocks and measures each run one version at a time
-- per horizon (quarter, year, 3-year): one current, at most one ahead for
-- planning, and the closed ones before them. A version can be closed on any
-- date; the close date sets its end and, by default, the fiscal period it
-- counts as. A closed version is never reopened: its final values and
-- statuses can be revised, nothing else. Replaces R8.3's closures, which are
-- carried over as closed versions.

create table if not exists period_versions (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  scope        text not null check (scope in ('rocks','measures')),
  kind         text not null check (kind in ('quarter','year','three_year')),
  status       text not null check (status in ('closed','current','ahead')),
  name         text,                       -- null shows the fiscal label, such as Q4 2026
  fiscal_start date not null,              -- the fiscal period it counts as
  starts_on    date not null,
  ends_on      date,                       -- the close date
  final        jsonb not null default '{}'::jsonb,
  closed_at    timestamptz,
  closed_by    uuid references auth.users(id) on delete set null,
  revised_at   timestamptz,
  revised_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  created_by   uuid references auth.users(id) on delete set null default auth.uid()
);
create unique index if not exists period_versions_current on period_versions (org_id, scope, kind) where status = 'current';
create unique index if not exists period_versions_ahead on period_versions (org_id, scope, kind) where status = 'ahead';
create index if not exists period_versions_org on period_versions (org_id, scope, kind, starts_on);
alter table period_versions enable row level security;
drop policy if exists "members read versions" on period_versions;
create policy "members read versions" on period_versions for select using (is_member(org_id));
-- Writes go through the functions below.

alter table measure_goals add column if not exists version_id uuid references period_versions(id) on delete cascade;
alter table items         add column if not exists version_id uuid references period_versions(id) on delete set null;
alter table initiatives   add column if not exists version_id uuid references period_versions(id) on delete set null;

-- Issues: H, M, L as 1, 2, 3.
alter table items drop constraint if exists items_priority_check;
alter table items add constraint items_priority_check check (priority is null or priority between 1 and 3);

-- ---------------------------------------------------------------- fiscal periods

create or replace function fiscal_start(p_org uuid, p_kind text, d date)
returns date language plpgsql stable set search_path = public as $$
declare
  fy int := coalesce((select fiscal_year_start from organizations where id = p_org), 1);
  a date; months int; ys date;
begin
  if p_kind = 'quarter' then return quarter_start(p_org, d); end if;
  if p_kind = 'year' then
    ys := make_date(extract(year from d)::int, fy, 1);
    if ys > d then ys := (ys - interval '1 year')::date; end if;
    return ys;
  end if;
  a := coalesce((select three_year_start from organizations where id = p_org), make_date(2026, fy, 1));
  months := (extract(year from d)::int - extract(year from a)::int) * 12 + (extract(month from d)::int - extract(month from a)::int);
  return (a + make_interval(months => (floor(months / 36.0)::int) * 36))::date;
end $$;
grant execute on function fiscal_start(uuid, text, date) to authenticated;

-- The first day of the fiscal year that starts in calendar year y.
create or replace function year_start(p_org uuid, y int)
returns date language sql stable set search_path = public as $$
  select make_date(y, coalesce((select fiscal_year_start from organizations where id = p_org), 1), 1);
$$;

-- The current version of a scope and horizon, made if there isn't one yet.
create or replace function current_version(p_org uuid, p_scope text, p_kind text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid; last_end date; fs date;
begin
  select id into v from period_versions where org_id = p_org and scope = p_scope and kind = p_kind and status = 'current';
  if v is not null then return v; end if;
  select max(ends_on) into last_end from period_versions where org_id = p_org and scope = p_scope and kind = p_kind and status = 'closed';
  fs := fiscal_start(p_org, p_kind, coalesce(last_end + 1, portal_today()));
  insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on)
  values (p_org, p_scope, p_kind, 'current', fs, coalesce(last_end + 1, fs))
  on conflict do nothing
  returning id into v;
  if v is null then
    select id into v from period_versions where org_id = p_org and scope = p_scope and kind = p_kind and status = 'current';
  end if;
  return v;
end $$;

-- Every member's screens call this once: a current version for each scope and horizon.
create or replace function ensure_versions(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s text; k text;
begin
  if not is_member(p_org) then raise exception 'Not a member.'; end if;
  foreach s in array array['rocks','measures'] loop
    foreach k in array array['quarter','year','three_year'] loop
      perform current_version(p_org, s, k);
    end loop;
  end loop;
end $$;
grant execute on function ensure_versions(uuid) to authenticated;

-- The version a fiscal period start belongs to: a closed or ahead one that
-- counts as it, otherwise the current one.
create or replace function version_for(p_org uuid, p_scope text, p_kind text, p_fiscal date)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select id from period_versions where org_id = p_org and scope = p_scope and kind = p_kind
        and status = 'ahead' and fiscal_start = p_fiscal limit 1),
    (select id from period_versions where org_id = p_org and scope = p_scope and kind = p_kind
        and status = 'current' and fiscal_start = p_fiscal limit 1),
    (select id from period_versions where org_id = p_org and scope = p_scope and kind = p_kind
        and status = 'closed' and fiscal_start = p_fiscal order by closed_at desc limit 1),
    current_version(p_org, p_scope, p_kind));
$$;

-- ---------------------------------------------------------------- carrying over R8.3

do $$
declare o record; s text; k text; c record; fs date;
begin
  for o in select id from organizations loop
    -- Closures become closed versions, oldest first.
    for c in select * from period_closures where org_id = o.id order by starts_on loop
      if not exists (select 1 from period_versions where org_id = o.id and scope = c.scope and kind = c.kind and fiscal_start = c.starts_on and status = 'closed') then
        insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on, ends_on, closed_at, final)
        values (o.id, c.scope, c.kind, 'closed', c.starts_on, c.starts_on, c.ends_on, c.closed_at,
          case when c.scope = 'measures' then jsonb_build_object('measures', coalesce((
                 select jsonb_object_agg(m->>'id', jsonb_build_object('value', m->'close', 'zone', m->'zone', 'score', m->'score',
                        'bands', m->'bands', 'name', m->'name', 'unit', m->'unit', 'direction', m->'direction', 'owner_id', m->'owner_id'))
                   from jsonb_array_elements(coalesce(c.snapshot->'measures', '[]'::jsonb)) m), '{}'::jsonb))
               when c.kind = 'quarter' then jsonb_build_object('rocks', coalesce((
                 select jsonb_object_agg(r->>'id', jsonb_build_object('code', r->'code', 'title', r->'title', 'owner_id', r->'owner_id',
                        'disposition', case when r->>'state' = 'carried' then 'carry' when r->>'state' = 'done' then 'done' else 'drop' end))
                   from jsonb_array_elements(coalesce(c.snapshot->'rocks', '[]'::jsonb)) r), '{}'::jsonb))
               else '{}'::jsonb end);
      end if;
    end loop;
    foreach s in array array['rocks','measures'] loop
      foreach k in array array['quarter','year','three_year'] loop
        perform current_version(o.id, s, k);
      end loop;
    end loop;
  end loop;

  -- Bands, rocks and initiatives join their version. Anything in a past
  -- fiscal period with no close becomes a closed version of that period;
  -- anything later than the current one becomes the ahead version.
  for c in
    select distinct g.org_id, 'measures' as scope, g.kind, g.starts_on as fs from measure_goals g where g.version_id is null
    union select distinct i.org_id, 'rocks', 'quarter', i.quarter_start from items i where i.kind = 'rock' and i.version_id is null and i.quarter_start is not null
    union select distinct n.org_id, 'rocks', 'year', year_start(n.org_id, n.year) from initiatives n where not n.is_default and n.version_id is null
  loop
    if not exists (select 1 from period_versions v where v.org_id = c.org_id and v.scope = c.scope and v.kind = c.kind and v.fiscal_start = c.fs) then
      if c.fs > (select fiscal_start from period_versions v where v.org_id = c.org_id and v.scope = c.scope and v.kind = c.kind and v.status = 'current') then
        if not exists (select 1 from period_versions v where v.org_id = c.org_id and v.scope = c.scope and v.kind = c.kind and v.status = 'ahead') then
          insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on)
          values (c.org_id, c.scope, c.kind, 'ahead', c.fs, c.fs);
        end if;
      else
        insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on, ends_on, closed_at)
        values (c.org_id, c.scope, c.kind, 'closed', c.fs, c.fs, period_end(c.kind, c.fs), now());
      end if;
    end if;
  end loop;
end $$;

update measure_goals g set version_id = version_for(g.org_id, 'measures', g.kind, g.starts_on) where version_id is null;
update items i set version_id = version_for(i.org_id, 'rocks', 'quarter', i.quarter_start)
 where kind = 'rock' and version_id is null and quarter_start is not null;
update initiatives n set version_id = version_for(n.org_id, 'rocks', 'year', year_start(n.org_id, n.year))
 where not is_default and version_id is null;

-- Bands are per measure per version now.
alter table measure_goals drop constraint if exists measure_goals_measure_id_kind_starts_on_key;
drop index if exists measure_goals_measure_id_kind_starts_on_key;
create unique index if not exists measure_goals_version_key on measure_goals (measure_id, version_id);

-- ---------------------------------------------------------------- joining a version on write

-- A new rock joins the version its quarter belongs to (the current one by
-- default); its quarter is the version's fiscal quarter.
create or replace function items_a_version()
returns trigger language plpgsql security definer set search_path = public as $$
declare fs date;
begin
  if new.kind <> 'rock' then return new; end if;
  if new.version_id is null then
    new.version_id := case when new.quarter_start is not null
                           then version_for(new.org_id, 'rocks', 'quarter', new.quarter_start)
                           else current_version(new.org_id, 'rocks', 'quarter') end;
  end if;
  if tg_op = 'INSERT' or new.version_id is distinct from old.version_id then
    select fiscal_start into fs from period_versions where id = new.version_id;
    new.quarter_start := fs;
    if tg_op = 'INSERT' and new.due_on is null then new.due_on := period_end('quarter', fs); end if;
  end if;
  return new;
end $$;
drop trigger if exists items_a_version on items;
create trigger items_a_version before insert or update of version_id on items
  for each row execute function items_a_version();

create or replace function initiatives_version()
returns trigger language plpgsql security definer set search_path = public as $$
declare fs date;
begin
  if new.is_default then return new; end if;
  if new.version_id is null then
    new.version_id := case when new.year is not null
                           then version_for(new.org_id, 'rocks', 'year', year_start(new.org_id, new.year))
                           else current_version(new.org_id, 'rocks', 'year') end;
  end if;
  select fiscal_start into fs from period_versions where id = new.version_id;
  new.year := extract(year from fs)::int;
  return new;
end $$;
drop trigger if exists initiatives_version on initiatives;
create trigger initiatives_version before insert or update of version_id on initiatives
  for each row execute function initiatives_version();

create or replace function measure_goals_version()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.version_id is null then
    new.version_id := version_for(new.org_id, 'measures', new.kind, coalesce(new.starts_on, fiscal_start(new.org_id, new.kind, portal_today())));
  end if;
  select kind, fiscal_start into new.kind, new.starts_on from period_versions where id = new.version_id;
  return new;
end $$;
drop trigger if exists measure_goals_version on measure_goals;
create trigger measure_goals_version before insert or update on measure_goals
  for each row execute function measure_goals_version();

-- ---------------------------------------------------------------- what a close locks

create or replace function version_closed(p_version uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from period_versions where id = p_version and status = 'closed');
$$;
grant execute on function version_closed(uuid) to authenticated;

-- A week belongs to a closed quarter of measures when its Friday falls inside it.
create or replace function measure_week_closed(p_org uuid, d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from period_versions where org_id = p_org and scope = 'measures' and kind = 'quarter'
                   and status = 'closed' and d between starts_on and ends_on);
$$;
grant execute on function measure_week_closed(uuid, date) to authenticated;

create or replace function can_change_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id)
    and not (i.kind = 'rock' and version_closed(i.version_id))
    and (can_edit(i.org_id)
         or i.owner_id = auth.uid() or i.created_by = auth.uid()
         or (i.kind = 'goal' and can_lead(i.org_id)));
$$;

drop policy if exists "leaders set open bands" on measure_goals;
create policy "leaders set open bands" on measure_goals for all
  using (can_lead(org_id) and not version_closed(version_id))
  with check (can_lead(org_id) and not version_closed(version_id));

drop policy if exists "owners and leaders enter values" on measure_values;
create policy "owners and leaders enter values" on measure_values for all
  using ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not measure_week_closed(org_id, week_ending))
  with check ((can_lead(org_id) or exists (select 1 from measures m where m.id = measure_id and m.owner_id = auth.uid()))
         and not measure_week_closed(org_id, week_ending));

drop policy if exists "owners code rock weeks" on item_weeks;
create policy "owners code rock weeks" on item_weeks for all
  using (exists (select 1 from items i where i.id = item_id and i.state <> 'carried' and can_change_item(i)))
  with check (exists (select 1 from items i where i.id = item_id and i.state <> 'carried' and can_change_item(i)));

drop policy if exists "leaders write initiatives" on initiatives;
create policy "leaders write initiatives" on initiatives for all
  using (can_lead(org_id) and not version_closed(version_id))
  with check (can_lead(org_id) and not version_closed(version_id));

-- ---------------------------------------------------------------- planning, closing, revising

-- One version ahead, for planning. It starts the fiscal period after the
-- current one, with the current bands copied in as a starting point.
create or replace function plan_ahead(p_org uuid, p_scope text, p_kind text)
returns uuid language plpgsql security definer set search_path = public as $$
declare cur period_versions; v uuid; fs date;
begin
  if not can_lead(p_org) then raise exception 'Only leaders, champions and admins can plan ahead.'; end if;
  select id into v from period_versions where org_id = p_org and scope = p_scope and kind = p_kind and status = 'ahead';
  if v is not null then return v; end if;
  select * into cur from period_versions where id = current_version(p_org, p_scope, p_kind);
  fs := period_end(p_kind, cur.fiscal_start) + 1;
  insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on)
  values (p_org, p_scope, p_kind, 'ahead', fs, fs) returning id into v;
  if p_scope = 'measures' then
    insert into measure_goals (org_id, measure_id, kind, starts_on, version_id, threshold, target, stretch)
    select g.org_id, g.measure_id, p_kind, fs, v, g.threshold, g.target, g.stretch
      from measure_goals g join measures m on m.id = g.measure_id and m.active
     where g.version_id = cur.id
    on conflict (measure_id, version_id) do nothing;
  end if;
  return v;
end $$;

-- Close the current version on a date. p_final holds what it ended as:
--   measures: { measures: { id: { value, zone, score, bands, ... } } }
--   rocks:    { rocks: { id: { code, disposition, ... } } } for a quarter,
--             { initiatives: { id: { status, disposition, ... } } } for a year,
--             { themes: { id: { success_outcome, ... } } } for 3 years.
-- p_decisions: { rock or initiative id: carry | done | drop }. The ahead
-- version goes live; if there is none, a new current one starts the next day.
create or replace function close_version(p_version uuid, p_close date, p_fiscal date, p_name text,
                                         p_final jsonb, p_decisions jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v period_versions; nxt uuid; n_fiscal date; r record; d text; new_ini uuid;
  carried int := 0; closed int := 0;
begin
  select * into v from period_versions where id = p_version for update;
  if v.id is null then raise exception 'No such version.'; end if;
  if not can_lead(v.org_id) then raise exception 'Only leaders, champions and admins can close.'; end if;
  if v.status <> 'current' then raise exception 'Only the current version can be closed.'; end if;
  if p_close is null or p_close < v.starts_on then raise exception 'The close date can''t be before the version started.'; end if;
  p_fiscal := coalesce(p_fiscal, v.fiscal_start);
  n_fiscal := period_end(v.kind, p_fiscal) + 1;

  update period_versions set status = 'closed', ends_on = p_close, fiscal_start = p_fiscal,
         name = nullif(trim(coalesce(p_name, '')), ''), final = coalesce(p_final, '{}'::jsonb),
         closed_at = now(), closed_by = auth.uid()
   where id = v.id;

  select id into nxt from period_versions where org_id = v.org_id and scope = v.scope and kind = v.kind and status = 'ahead';
  if nxt is not null then
    update period_versions set status = 'current', starts_on = p_close + 1, fiscal_start = n_fiscal where id = nxt;
  else
    insert into period_versions (org_id, scope, kind, status, fiscal_start, starts_on)
    values (v.org_id, v.scope, v.kind, 'current', n_fiscal, p_close + 1) returning id into nxt;
  end if;

  if v.scope = 'rocks' and v.kind = 'year' then
    update initiatives set year = extract(year from p_fiscal)::int where version_id = v.id;
    for r in select * from initiatives where version_id = v.id and state = 'open' loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        insert into initiatives (org_id, theme_id, year, version_id, title, description, owner_id, done_means, carried_from, is_example)
        values (r.org_id, r.theme_id, extract(year from n_fiscal)::int, nxt, r.title, r.description, r.owner_id, r.done_means, r.id, r.is_example);
        update initiatives set state = 'carried' where id = r.id;
        carried := carried + 1;
      else
        update initiatives set state = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  if v.scope = 'rocks' and v.kind = 'quarter' then
    update items set quarter_start = p_fiscal where version_id = v.id;
    for r in select * from items where version_id = v.id and kind = 'rock'
               and state not in ('done','cancelled','dropped','solved','carried') loop
      d := coalesce(p_decisions->>(r.id::text), 'carry');
      if d = 'carry' then
        select id into new_ini from initiatives where carried_from = r.initiative_id order by year desc limit 1;
        insert into items (org_id, kind, level, team_id, title, body, owner_id, created_by, requested_by,
                           theme_id, initiative_id, parent_id, version_id, quarter_start, due_on, done_means, behavior_ids,
                           source, carried_from, series_id, is_example)
        values (r.org_id, 'rock', r.level, r.team_id, r.title, r.body, r.owner_id, auth.uid(), r.requested_by,
                r.theme_id, coalesce(new_ini, r.initiative_id), r.parent_id, nxt, n_fiscal, period_end('quarter', n_fiscal),
                r.done_means, r.behavior_ids, r.source, r.id, coalesce(r.series_id, r.id), r.is_example);
        update items set state = 'carried', outcome = 'carried' where id = r.id;
        carried := carried + 1;
      else
        update items set state = case d when 'done' then 'done' else 'dropped' end,
                         outcome = case d when 'done' then 'done' else 'dropped' end where id = r.id;
        closed := closed + 1;
      end if;
    end loop;
  end if;

  if v.scope = 'measures' then
    insert into measure_goals (org_id, measure_id, kind, starts_on, version_id, threshold, target, stretch)
    select g.org_id, g.measure_id, v.kind, n_fiscal, nxt, g.threshold, g.target, g.stretch
      from measure_goals g join measures m on m.id = g.measure_id and m.active
     where g.version_id = v.id
    on conflict (measure_id, version_id) do nothing;
  end if;

  return json_build_object('carried', carried, 'closed', closed, 'next', nxt);
end $$;

-- A closed version is never reopened. Its final values and statuses, and its
-- name, can be revised.
create or replace function revise_version(p_version uuid, p_final jsonb, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare v period_versions;
begin
  select * into v from period_versions where id = p_version;
  if v.id is null or not can_lead(v.org_id) then raise exception 'Only leaders, champions and admins can revise a close.'; end if;
  if v.status <> 'closed' then raise exception 'Only a closed version can be revised.'; end if;
  update period_versions set final = coalesce(p_final, final), name = nullif(trim(coalesce(p_name, '')), ''),
         revised_at = now(), revised_by = auth.uid()
   where id = p_version;
end $$;

create or replace function rename_version(p_version uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare v period_versions;
begin
  select * into v from period_versions where id = p_version;
  if v.id is null or not can_lead(v.org_id) then raise exception 'Only leaders, champions and admins can rename a version.'; end if;
  update period_versions set name = nullif(trim(coalesce(p_name, '')), '') where id = p_version;
end $$;

grant execute on function plan_ahead(uuid, text, text) to authenticated;
grant execute on function close_version(uuid, date, date, text, jsonb, jsonb) to authenticated;
grant execute on function revise_version(uuid, jsonb, text) to authenticated;
grant execute on function rename_version(uuid, text) to authenticated;

drop function if exists close_period(uuid, text, text, date, jsonb, jsonb, jsonb);
drop function if exists reopen_period(uuid, text, text, date);


-- ================================================================ R8.5
-- R8.5 A closed version can be archived: it stays in History, marked
-- archived, but leaves the trailing closes on Year and 3-year views and is
-- not given to Miles. Unarchiving brings it back. Additive.

alter table period_versions add column if not exists archived boolean not null default false;
alter table period_versions add column if not exists archived_at timestamptz;
alter table period_versions add column if not exists archived_by uuid references auth.users(id) on delete set null;

create or replace function set_version_archived(p_version uuid, p_archived boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v period_versions;
begin
  select * into v from period_versions where id = p_version;
  if v.id is null or not can_lead(v.org_id) then raise exception 'Only leaders, champions and admins can archive a version.'; end if;
  if v.status <> 'closed' then raise exception 'Only a closed version can be archived.'; end if;
  update period_versions
     set archived = coalesce(p_archived, false),
         archived_at = case when p_archived then now() end,
         archived_by = case when p_archived then auth.uid() end
   where id = p_version;
end $$;
grant execute on function set_version_archived(uuid, boolean) to authenticated;


-- ================================================================ R8.6
-- R8.6 A per-org switch for Execute and Miles. Off by default; only the
-- super user can turn it on or off. With it off, an org keeps its measures
-- (under Measures in the rail) and sees no themes, rocks, items or Miles.
-- Additive.

alter table organizations add column if not exists execute_enabled boolean not null default false;

create or replace function organizations_guard_switch()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Direct SQL (no signed-in user) is the platform's own; anyone signed in must be the super user.
  if new.execute_enabled is distinct from old.execute_enabled and auth.uid() is not null and not is_platform_admin() then
    new.execute_enabled := old.execute_enabled;
  end if;
  return new;
end $$;
drop trigger if exists organizations_guard_switch on organizations;
create trigger organizations_guard_switch before update on organizations
  for each row execute function organizations_guard_switch();


-- ================================================================ R8.7
-- R8.7 How a measure adds up its weeks for a quarter or a year: the average,
-- the sum, or the latest week. Used on the Year and 3-year views. Additive.
alter table measures add column if not exists rollup text not null default 'last' check (rollup in ('avg','sum','last'));

-- R8.8 A rock can be coded D (dropped) in its weekly reporting. The latest
-- code still sets the rock's status: C completes it, D drops it, anything
-- else reopens it. Additive: the checks widen to allow D.

alter table items drop constraint if exists items_status_code_check;
alter table items add constraint items_status_code_check check (status_code in ('G','Y','R','C','D'));
alter table item_weeks drop constraint if exists item_weeks_code_check;
alter table item_weeks add constraint item_weeks_code_check check (code in ('G','Y','R','C','D'));

create or replace function item_weeks_apply()
returns trigger language plpgsql security definer set search_path = public as $$
declare it uuid := coalesce(new.item_id, old.item_id); latest text;
begin
  select code into latest from item_weeks where item_id = it order by week_ending desc limit 1;
  update items set
    status_code = latest,
    track = case latest when 'G' then 'on' when 'Y' then 'off' when 'R' then 'off' else track end,
    state = case when latest = 'C' and state in ('open','dropped') then 'done'
                 when latest = 'D' and state in ('open','done') then 'dropped'
                 when latest is not null and latest not in ('C','D') and state in ('done','dropped') then 'open'
                 else state end
  where id = it and state <> 'carried';
  return null;
end $$;

-- R8.9 Any item can be archived (kept, out of view) or deleted (gone, and
-- whatever was attached to it is left unattached). Additive.

alter table items add column if not exists archived boolean not null default false;

-- Deleting a theme leaves its initiatives unattached instead of deleting them.
alter table initiatives alter column theme_id drop not null;
alter table initiatives drop constraint if exists initiatives_theme_id_fkey;
alter table initiatives add constraint initiatives_theme_id_fkey foreign key (theme_id) references themes(id) on delete set null;

-- Leaders and champions can delete items too, as they can everything else.
drop policy if exists "creators remove items" on items;
create policy "creators remove items" on items for delete using (can_edit(org_id) or can_lead(org_id) or created_by = auth.uid());

-- R8.10 Only admins and champions delete. Leaders and creators archive instead.
-- Restrictive policies narrow the existing "for all" write policies for delete.

drop policy if exists "creators remove items" on items;
create policy "creators remove items" on items for delete using (can_edit(org_id));

drop policy if exists "only editors delete themes" on themes;
create policy "only editors delete themes" on themes as restrictive for delete using (can_edit(org_id));
drop policy if exists "only editors delete initiatives" on initiatives;
create policy "only editors delete initiatives" on initiatives as restrictive for delete using (can_edit(org_id));
drop policy if exists "only editors delete measures" on measures;
create policy "only editors delete measures" on measures as restrictive for delete using (can_edit(org_id));

-- R8.11 Miles skills: each run records which skills were loaded, so we can see
-- they're used at the right time. Additive.
alter table ai_runs add column if not exists skills text[];

-- R8.12 Item history also records archiving and priority. Same function as
-- before with two more checks. Additive.
create or replace function items_after_write()
returns trigger language plpgsql security definer set search_path = public as $$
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
    insert into item_events (item_id, org_id, kind, via, by) values (new.id, new.org_id, 'body', via, auth.uid());
  end if;
  if new.archived is distinct from old.archived then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'archived', old.archived::text, new.archived::text, via, auth.uid());
  end if;
  if new.priority is distinct from old.priority then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'priority', old.priority::text, new.priority::text, via, auth.uid());
  end if;
  return new;
end $$;
