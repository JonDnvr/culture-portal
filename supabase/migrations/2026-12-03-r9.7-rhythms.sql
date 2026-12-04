-- R9.7 Rhythms: a system run on a schedule for a set of attendees, behind a
-- per-org Rhythm switch only the super user turns on. A rhythm says who
-- facilitates and scribes, who can see it, and for each ritual who leads it
-- and how many days before or after it goes out. A session run from a rhythm
-- records who was invited and who was in the room. Additive.

alter table organizations add column if not exists rhythms_enabled boolean not null default false;

create or replace function organizations_guard_switch()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Direct SQL (no signed-in user) is the platform's own; anyone signed in must be the super user.
  if auth.uid() is not null and not is_platform_admin() then
    if new.execute_enabled is distinct from old.execute_enabled then new.execute_enabled := old.execute_enabled; end if;
    if new.rhythms_enabled is distinct from old.rhythms_enabled then new.rhythms_enabled := old.rhythms_enabled; end if;
  end if;
  return new;
end $$;

create table if not exists rhythms (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references organizations(id) on delete cascade,
  system_category_id uuid not null references system_categories(id) on delete cascade,
  name               text not null,
  repeats            text not null default 'weekly'
                     check (repeats in ('daily','weekdays','weekly','biweekly','monthly','quarterly','yearly','none')),
  on_day             int,            -- weekday 0-6 (Sunday 0) for weekly and every 2 weeks; day of month otherwise
  starts_on          date not null default current_date,
  starts_at          time,
  ends_at            time,
  facilitator_id     uuid references auth.users(id) on delete set null,
  scribe             text not null default 'facilitator' check (scribe in ('fixed','facilitator','rotate')),
  scribe_id          uuid references auth.users(id) on delete set null,
  visibility         text not null default 'org' check (visibility in ('org','private','attendees_only')),
  paused_at          date,
  pauses             jsonb not null default '[]'::jsonb,   -- [{from, to}] so a pause never breaks the Held streak
  archived           boolean not null default false,
  created_by         uuid references auth.users(id) on delete set null default auth.uid(),
  created_at         timestamptz not null default now()
);
create index if not exists rhythms_org on rhythms (org_id);

create table if not exists rhythm_people (
  rhythm_id uuid not null references rhythms(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  position  int not null default 0,      -- scribe rotation order
  primary key (rhythm_id, user_id)
);

create table if not exists rhythm_rituals (
  rhythm_id     uuid not null references rhythms(id) on delete cascade,
  ritual_id     uuid not null references rituals(id) on delete cascade,
  part          text not null check (part in ('before','meeting','after')),
  lead_user_id  uuid references auth.users(id) on delete set null,
  delay_minutes int,                     -- before and after: from the scheduled start; negative is before
  primary key (rhythm_id, ritual_id, part)
);

alter table iterations add column if not exists rhythm_id uuid references rhythms(id) on delete set null;
alter table iterations add column if not exists scheduled_for date;
create index if not exists iterations_rhythm on iterations (rhythm_id);

-- Who was invited to a session, and whether they were in the room.
create table if not exists session_people (
  iteration_id uuid not null references iterations(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  status       text not null default 'invited' check (status in ('invited','present','late','absent_notice','absent')),
  primary key (iteration_id, user_id)
);

-- Who can see a rhythm: everyone in the org; or its attendees with admins and
-- the champion; or its attendees alone. Whoever made it always can.
create or replace function can_see_rhythm(r uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rhythms x where x.id = r and is_member(x.org_id) and (
      x.visibility = 'org'
      or x.created_by = auth.uid()
      or exists (select 1 from rhythm_people p where p.rhythm_id = x.id and p.user_id = auth.uid())
      or (x.visibility = 'private' and can_edit(x.org_id))
    ));
$$;
create or replace function can_run_rhythm(r uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rhythms x where x.id = r and (can_edit(x.org_id)
      or (can_lead(x.org_id) and (x.created_by = auth.uid() or x.facilitator_id = auth.uid()))));
$$;

alter table rhythms enable row level security;
drop policy if exists "see rhythms" on rhythms;
-- Checked on the row's own columns, so a rhythm just added can be read back.
create policy "see rhythms" on rhythms for select using (is_member(org_id) and (
  visibility = 'org' or created_by = auth.uid()
  or exists (select 1 from rhythm_people p where p.rhythm_id = id and p.user_id = auth.uid())
  or (visibility = 'private' and can_edit(org_id))));
drop policy if exists "leaders add rhythms" on rhythms;
create policy "leaders add rhythms" on rhythms for insert with check (can_lead(org_id) and created_by = auth.uid());
drop policy if exists "editors and makers change rhythms" on rhythms;
create policy "editors and makers change rhythms" on rhythms for update
  using (can_run_rhythm(id)) with check (can_lead(org_id));
drop policy if exists "editors and makers delete rhythms" on rhythms;
create policy "editors and makers delete rhythms" on rhythms for delete using (can_run_rhythm(id));

alter table rhythm_people enable row level security;
drop policy if exists "see rhythm people" on rhythm_people;
create policy "see rhythm people" on rhythm_people for select using (can_see_rhythm(rhythm_id));
drop policy if exists "change rhythm people" on rhythm_people;
create policy "change rhythm people" on rhythm_people for all using (can_run_rhythm(rhythm_id)) with check (can_run_rhythm(rhythm_id));

alter table rhythm_rituals enable row level security;
drop policy if exists "see rhythm rituals" on rhythm_rituals;
create policy "see rhythm rituals" on rhythm_rituals for select using (can_see_rhythm(rhythm_id));
drop policy if exists "change rhythm rituals" on rhythm_rituals;
create policy "change rhythm rituals" on rhythm_rituals for all using (can_run_rhythm(rhythm_id)) with check (can_run_rhythm(rhythm_id));

alter table session_people enable row level security;
drop policy if exists "see session people" on session_people;
create policy "see session people" on session_people for select
  using (exists (select 1 from iterations i where i.id = iteration_id and is_member(i.org_id)
                 and (i.rhythm_id is null or can_see_rhythm(i.rhythm_id))));
drop policy if exists "recorder sets session people" on session_people;
create policy "recorder sets session people" on session_people for all
  using (exists (select 1 from iterations i where i.id = iteration_id and (i.recorded_by = auth.uid() or can_edit(i.org_id))))
  with check (exists (select 1 from iterations i where i.id = iteration_id and (i.recorded_by = auth.uid() or can_edit(i.org_id))));

-- A private rhythm's sessions are seen by whoever can see the rhythm.
drop policy if exists "members read iterations" on iterations;
create policy "members read iterations" on iterations for select
  using (is_member(org_id) and (not is_draft or recorded_by = auth.uid())
         and (rhythm_id is null or can_see_rhythm(rhythm_id)
              or recorded_by = auth.uid()));

grant execute on function can_see_rhythm(uuid) to authenticated;
grant execute on function can_run_rhythm(uuid) to authenticated;
