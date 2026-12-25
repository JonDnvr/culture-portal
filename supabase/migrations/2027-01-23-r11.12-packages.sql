-- R11.12: Thinking time, and packages that offer the ready-made systems in
-- steps. Safe to run twice. Nothing is deleted: what a package hides is
-- archived (or paused) and marked, and comes back as it was.

alter table system_categories add column if not exists held_by_package boolean not null default false;
alter table rituals add column if not exists held_by_package boolean not null default false;
alter table rhythms add column if not exists held_by_package boolean not null default false;

-- 1. Thinking time ----------------------------------------------------------

insert into ritual_library (key, name, filter, minutes, settings, practice, practice_shows)
values ('thinking_time', 'Thinking time', 'check_in', 120,
  $j${"prompts":["Are we making the progress we need?","Is this still the right thing to work on? What trends matter?","Is everyone on board? What concerns them?"]}$j$::jsonb,
  E'Two hours a week to work on the business, not in it. Be alone, away from your desk, with a notepad and no interruptions. This isn''t time to catch up on tasks.\n\nTake the three questions one at a time and write what comes. Then sort it: an issue to solve, an insight to share, or an idea to try. Pick one to act on this week.',
  'open')
on conflict (key) do update
  set name = excluded.name, filter = excluded.filter, minutes = excluded.minutes,
      settings = excluded.settings, practice = excluded.practice, practice_shows = excluded.practice_shows
  where (ritual_library.name, ritual_library.filter, ritual_library.minutes, ritual_library.settings, ritual_library.practice)
        is distinct from (excluded.name, excluded.filter, excluded.minutes, excluded.settings, excluded.practice);

-- 2. Packages ---------------------------------------------------------------

create table if not exists packages (
  key           text primary key,
  name          text not null,
  kind          text not null check (kind in ('level', 'addon')),
  level         int,
  position      int not null,
  about         text not null,
  systems       text[] not null default '{}',
  needs_execute boolean not null default false
);
alter table packages enable row level security;
revoke all on packages from public, anon;
grant select on packages to authenticated, service_role;
drop policy if exists "read packages" on packages;
create policy "read packages" on packages for select using (true);

insert into packages (key, name, kind, level, position, about, systems, needs_execute) values
  ('start', 'Start here', 'level', 1, 1, '5 minutes a week. Behavior of the week, Highlights and Recognize.', '{}', false),
  ('team_rhythm', 'Team rhythm', 'level', 2, 2, 'Standup, 15 minutes a day.', '{standup}', false),
  ('leadership', 'Leadership team', 'level', 3, 3, 'Leadership Team Meeting weekly, Same Page Meeting monthly.', '{leadership_team,same_page}', true),
  ('strategy', 'Strategy', 'level', 4, 4, 'Quarterly and Annual Strategy Refresh.', '{strategy_refresh,strategy_annual}', true),
  ('one_to_ones', 'One-to-ones', 'addon', null, 5, 'A short check-in, and the PACT one-to-one.', '{light_check_in,pact}', false),
  ('councils', 'Councils', 'addon', null, 6, 'Team and Leadership Councils, monthly.', '{leadership_council,team_council}', true),
  ('thinking_time', 'Thinking time', 'addon', null, 7, 'Weekly, 2 hours, on your own.', '{thinking_time}', false)
on conflict (key) do update
  set name = excluded.name, kind = excluded.kind, level = excluded.level, position = excluded.position,
      about = excluded.about, systems = excluded.systems, needs_execute = excluded.needs_execute;

create table if not exists rollouts (
  org_id        uuid primary key references organizations(id) on delete cascade,
  stage         int not null default 1 check (stage between 1 and 4),
  addons        text[] not null default '{}',
  pace          text not null default 'steady' check (pace in ('faster', 'steady', 'slower', 'hold')),
  stage_since   timestamptz not null default now(),
  snoozed_until timestamptz,
  not_offered   text[] not null default '{}',
  changed_by    uuid,
  changed_at    timestamptz not null default now()
);
alter table rollouts enable row level security;
revoke all on rollouts from public, anon, authenticated;
grant select on rollouts to authenticated;
grant all on rollouts to service_role;
drop policy if exists "read your rollout" on rollouts;
create policy "read your rollout" on rollouts for select using (is_member(org_id) or is_platform_admin());

create table if not exists rollout_events (
  id          bigint generated always as identity primary key,
  org_id      uuid not null references organizations(id) on delete cascade,
  at          timestamptz not null default now(),
  by          uuid,
  from_stage  int,
  to_stage    int,
  from_addons text[],
  to_addons   text[]
);
alter table rollout_events enable row level security;
revoke all on rollout_events from public, anon, authenticated;
grant select on rollout_events to authenticated;
grant all on rollout_events to service_role;
drop policy if exists "leaders read rollout history" on rollout_events;
create policy "leaders read rollout history" on rollout_events for select using (can_lead(org_id) or is_platform_admin());

-- The system keys a stage and its add-ons turn on.
create or replace function package_systems(p_stage int, p_addons text[])
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(s), '{}') from packages p, unnest(p.systems) s
   where (p.kind = 'level' and p.level <= p_stage) or (p.kind = 'addon' and p.key = any (p_addons));
$$;
revoke execute on function package_systems(int, text[]) from public, anon, authenticated;

-- The system keys an org has off. No row: everything is on.
create or replace function systems_off(o uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(s), '{}') from rollouts r, packages p, unnest(p.systems) s
   where r.org_id = o and not (s = any (package_systems(r.stage, r.addons)));
$$;
revoke execute on function systems_off(uuid) from public, anon, authenticated;

-- Ready-made rituals that are there at every stage, whatever they are called.
create or replace function ritual_always(p_filter text, p_seeded text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_filter in ('rsvp', 'invite', 'attendance', 'decide_async', 'highlights', 'awards', 'behavior_week')
    or (p_filter = 'wrap_up' and p_seeded is distinct from 'team_council'), false);
$$;
revoke execute on function ritual_always(text, text) from public, anon, authenticated;

-- Whether a ritual goes when these systems are held: a ready-made one that sits
-- on one of them, and on no system that stays.
create or replace function ritual_goes(p_ritual uuid, p_held uuid[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rituals r where r.id = p_ritual and r.seeded_from is not null and r.applies_to_all is not true
       and not ritual_always(r.filter, r.seeded_from)
       and exists (select 1 from ritual_systems x where x.ritual_id = r.id and x.system_category_id = any (p_held))
       and not exists (select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id
                        where x.ritual_id = r.id and not s.archived and not (s.id = any (p_held))));
$$;
revoke execute on function ritual_goes(uuid, uuid[]) from public, anon, authenticated;

-- Makes an org match its row. Running it again changes nothing.
create or replace function apply_rollout(o uuid)
returns void language plpgsql security definer set search_path = public as $$
declare off text[]; held uuid[];
  seeding text := coalesce(current_setting('cp.seeding', true), '');
  was text := coalesce(current_setting('cp.rollout', true), '');
begin
  if not exists (select 1 from rollouts where org_id = o) then return; end if;
  off := systems_off(o);
  perform set_config('cp.seeding', 'on', true);
  perform set_config('cp.rollout', 'on', true);

  update system_categories set archived = true, held_by_package = true
   where org_id = o and seeded_from = any (off) and not archived;
  update system_categories set archived = false, held_by_package = false
   where org_id = o and held_by_package and not (coalesce(seeded_from, '') = any (off));

  select coalesce(array_agg(id), '{}') into held from system_categories where org_id = o and held_by_package;
  update rituals r set archived = true, held_by_package = true
   where r.org_id = o and not r.archived and ritual_goes(r.id, held);
  update rituals r set archived = false, held_by_package = false
   where r.org_id = o and r.held_by_package
     and (not exists (select 1 from ritual_systems x where x.ritual_id = r.id)
       or exists (select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id
                   where x.ritual_id = r.id and not s.archived));

  update rhythms set paused_at = portal_today(), held_by_package = true
   where org_id = o and system_category_id = any (held) and paused_at is null and not archived;
  update rhythms set pauses = pauses || jsonb_build_array(jsonb_build_object('from', paused_at, 'to', portal_today())),
                     paused_at = null, held_by_package = false
   where org_id = o and held_by_package and not (coalesce(system_category_id = any (held), false));

  perform set_config('cp.seeding', seeding, true);
  perform set_config('cp.rollout', was, true);
end $$;
revoke execute on function apply_rollout(uuid) from public, anon, authenticated;
grant execute on function apply_rollout(uuid) to service_role;

-- A person can't bring back by hand what a package holds.
create or replace function held_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare k text; nm text; back boolean;
begin
  if not old.held_by_package then return new; end if;
  if tg_table_name = 'rhythms' then back := new.paused_at is null;
  else back := not new.archived; end if;
  if not back then return new; end if;
  if auth.uid() is not null and coalesce(current_setting('cp.rollout', true), '') <> 'on' then
    if tg_table_name = 'system_categories' then
      k := new.seeded_from;
    elsif tg_table_name = 'rhythms' then
      select seeded_from into k from system_categories where id = new.system_category_id;
    elsif not exists (select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id
                       where x.ritual_id = new.id and not s.archived) then
      select s.seeded_from into k from ritual_systems x join system_categories s on s.id = x.system_category_id
       where x.ritual_id = new.id and s.seeded_from = any (systems_off(new.org_id)) limit 1;
    end if;
    if k = any (systems_off(new.org_id)) then
      select name into nm from packages where k = any (systems);
      raise exception 'This is in the % package. Turn that on first.', nm;
    end if;
  end if;
  new.held_by_package := false;
  return new;
end $$;
revoke execute on function held_guard() from public, anon, authenticated;
drop trigger if exists held_guard on system_categories;
create trigger held_guard before update on system_categories for each row execute function held_guard();
drop trigger if exists held_guard on rituals;
create trigger held_guard before update on rituals for each row execute function held_guard();
drop trigger if exists held_guard on rhythms;
create trigger held_guard before update on rhythms for each row execute function held_guard();

-- Archiving by hand (R9.3), and marking what a held system also uses, so it
-- comes back with that system's package.
create or replace function archive_system(sys uuid, on_off boolean)
returns int language plpgsql security definer set search_path = public as $$
declare o uuid; mine uuid; n int;
begin
  select org_id, created_by into o, mine from system_categories where id = sys;
  if o is null then raise exception 'That system is gone.'; end if;
  if not (can_edit(o) or (can_lead(o) and mine = auth.uid())) then
    raise exception 'Only admins and champions, or the leader who made it, archive a system.';
  end if;
  update system_categories set archived = on_off where id = sys;
  update rituals r set archived = on_off,
         held_by_package = r.held_by_package or (on_off and not r.archived and exists (
           select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id
            where x.ritual_id = r.id and s.id <> sys and s.held_by_package))
   where r.org_id = o and not r.applies_to_all
     and r.id in (select ritual_id from ritual_systems where system_category_id = sys)
     and not exists (select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id
                      where x.ritual_id = r.id and s.id <> sys and not s.archived);
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function archive_system(uuid, boolean) to authenticated;

-- Practice comes on with a package that needs it, so the switch also lets the
-- rollout functions through.
create or replace function organizations_guard_switch()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Direct SQL (no signed-in user) is the platform's own; anyone signed in must be the super user.
  if auth.uid() is not null and not is_platform_admin() then
    if new.execute_enabled is distinct from old.execute_enabled then new.execute_enabled := old.execute_enabled; end if;
    if new.rhythms_enabled is distinct from old.rhythms_enabled and coalesce(current_setting('cp.rollout', true), '') <> 'on' then
      new.rhythms_enabled := old.rhythms_enabled;
    end if;
    if new.rhythm_emails_enabled is distinct from old.rhythm_emails_enabled then new.rhythm_emails_enabled := old.rhythm_emails_enabled; end if;
  end if;
  return new;
end $$;

-- 3. Changing it, and reading it --------------------------------------------

-- Weeks of practice before the next stage is suggested; null is never.
create or replace function pace_weeks(p text)
returns int language sql immutable set search_path = public as $$
  select case p when 'faster' then 2 when 'steady' then 4 when 'slower' then 8 end;
$$;
revoke execute on function pace_weeks(text) from public, anon, authenticated;

-- Weeks since this stage began with a session in them: any at stage 1, later
-- one from the stage's own systems.
create or replace function rollout_weeks(o uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(distinct date_trunc('week', i.held_at at time zone 'America/Denver'))::int
    from rollouts r
    join iterations i on i.org_id = r.org_id and i.held_at >= r.stage_since and i.held_at <= now() and not i.is_draft and not i.archived
    left join iterations p on p.id = i.parent_id
    left join rhythms h on h.id = coalesce(i.rhythm_id, p.rhythm_id)
    left join system_categories s on s.id = coalesce(i.system_category_id, p.system_category_id, h.system_category_id)
   where r.org_id = o
     and (r.stage = 1 or exists (select 1 from packages k where k.kind = 'level' and k.level = r.stage and s.seeded_from = any (k.systems)));
$$;
revoke execute on function rollout_weeks(uuid) from public, anon, authenticated;

-- A package may be turned on: offered, and Execute on where it needs it.
create or replace function package_check(o uuid, p packages)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p.key = any (coalesce((select not_offered from rollouts where org_id = o), '{}')) then
    raise exception '% isn''t offered to your organization.', p.name;
  end if;
  if p.needs_execute and not (select execute_enabled from organizations where id = o) then
    raise exception '% needs Execute. Ask Horizon Line to turn it on.', p.name;
  end if;
end $$;
revoke execute on function package_check(uuid, packages) from public, anon, authenticated;

create or replace function can_roll_out(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(can_lead(o), false) or is_platform_admin();
$$;
revoke execute on function can_roll_out(uuid) from public, anon, authenticated;

-- An org with no row has everything; it gets one the first time it is changed.
create or replace function rollout_row(o uuid)
returns rollouts language plpgsql security definer set search_path = public as $$
declare r rollouts;
begin
  insert into rollouts (org_id, stage, addons)
  select o, 4, array(select key from packages where kind = 'addon' order by position)
  on conflict (org_id) do nothing;
  select * into r from rollouts where org_id = o for update;
  return r;
end $$;
revoke execute on function rollout_row(uuid) from public, anon, authenticated;

create or replace function set_rollout(o uuid, p_stage int default null, p_addons text[] default null, p_pace text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r rollouts; st int; ad text[]; p packages; k text; added boolean := false; was text;
begin
  if not can_roll_out(o) then raise exception 'Only leaders, champions and admins change packages.'; end if;
  r := rollout_row(o);
  st := coalesce(p_stage, r.stage);
  ad := array(select key from packages where kind = 'addon' and key = any (coalesce(p_addons, r.addons)) order by position);
  if st not between 1 and 4 then raise exception 'There are four stages.'; end if;
  for p in select * from packages
            where (kind = 'level' and level > r.stage and level <= st) or (kind = 'addon' and key = any (ad) and not (key = any (r.addons)))
            order by position
  loop
    perform package_check(o, p);
    added := true;
  end loop;

  update rollouts set stage = st, addons = ad, pace = coalesce(p_pace, pace),
         stage_since = case when st <> r.stage then now() else stage_since end,
         snoozed_until = case when st <> r.stage then null else snoozed_until end,
         changed_by = auth.uid(), changed_at = now()
   where org_id = o;
  if st <> r.stage or not (ad <@ r.addons and r.addons <@ ad) then
    insert into rollout_events (org_id, by, from_stage, to_stage, from_addons, to_addons)
    values (o, auth.uid(), r.stage, st, r.addons, ad);
  end if;

  was := coalesce(current_setting('cp.rollout', true), '');
  if (st > r.stage and st >= 2) or exists (select 1 from unnest(ad) a where not (a = any (r.addons))) then
    perform set_config('cp.rollout', 'on', true);
    update organizations set rhythms_enabled = true where id = o and not rhythms_enabled;
    perform set_config('cp.rollout', was, true);
  end if;
  perform apply_rollout(o);
  -- A system of a newly added package that was never here is made now.
  if added then
    foreach k in array package_systems(st, ad) loop
      continue when k = any (package_systems(r.stage, r.addons));
      continue when exists (select 1 from system_categories where org_id = o and seeded_from = k);
      perform seed_system(o, k);
    end loop;
  end if;
end $$;
revoke execute on function set_rollout(uuid, int, text[], text) from public, anon;
grant execute on function set_rollout(uuid, int, text[], text) to authenticated, service_role;

create or replace function snooze_rollout(o uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_roll_out(o) then raise exception 'Only leaders, champions and admins change packages.'; end if;
  perform rollout_row(o);
  update rollouts set snoozed_until = now() + make_interval(weeks => greatest(coalesce(pace_weeks(pace), 2), 2)),
         changed_by = auth.uid(), changed_at = now()
   where org_id = o;
end $$;
revoke execute on function snooze_rollout(uuid) from public, anon;
grant execute on function snooze_rollout(uuid) to authenticated;

create or replace function set_packages_offered(o uuid, keys text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Only Horizon Line chooses what is offered.'; end if;
  perform rollout_row(o);
  update rollouts set not_offered = array(select key from packages where key <> 'start' and not (key = any (coalesce(keys, '{}'))) order by position),
         changed_by = auth.uid(), changed_at = now()
   where org_id = o;
end $$;
revoke execute on function set_packages_offered(uuid, text[]) from public, anon;
grant execute on function set_packages_offered(uuid, text[]) to authenticated;

-- The packages, where this org is, and whether the next stage is ready.
create or replace function rollout_status(o uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare r rollouts; ex boolean; weeks int; needed int; nxt packages;
begin
  if not (coalesce(is_member(o), false) or is_platform_admin() or auth.role() = 'service_role') then
    raise exception 'Not a member of this organization.';
  end if;
  select * into r from rollouts where org_id = o;
  if r.org_id is null then
    r.stage := 4; r.pace := 'steady'; r.not_offered := '{}';
    r.addons := array(select key from packages where kind = 'addon' order by position);
  end if;
  select execute_enabled into ex from organizations where id = o;
  weeks := rollout_weeks(o);
  needed := pace_weeks(r.pace);
  select * into nxt from packages where kind = 'level' and level = r.stage + 1;
  return json_build_object(
    'stage', r.stage, 'addons', r.addons, 'pace', r.pace, 'weeks', weeks, 'needed', needed,
    'ready', case when nxt.key is not null and needed is not null and weeks >= needed
                    and (r.snoozed_until is null or r.snoozed_until <= now())
                    and not (nxt.key = any (r.not_offered)) and (ex or not nxt.needs_execute)
                  then nxt.level end,
    'packages', (select json_agg(json_build_object(
        'key', p.key, 'name', p.name, 'kind', p.kind, 'level', p.level, 'about', p.about,
        'needs_execute', p.needs_execute and not ex,
        'on', case when p.kind = 'level' then p.level <= r.stage else p.key = any (r.addons) end,
        'offered', not (p.key = any (r.not_offered))) order by p.position) from packages p));
end $$;
revoke execute on function rollout_status(uuid) from public, anon;
grant execute on function rollout_status(uuid) to authenticated, service_role;

-- What a change would add and hide, for the dialog that asks first.
create or replace function rollout_preview(o uuid, p_stage int, p_addons text[])
returns json language plpgsql stable security definer set search_path = public as $$
declare r rollouts; now_on text[]; new_on text[]; adds uuid[]; hides uuid[]; held uuid[];
begin
  if not can_roll_out(o) then raise exception 'Only leaders, champions and admins change packages.'; end if;
  select * into r from rollouts where org_id = o;
  if r.org_id is null then r.stage := 4; r.addons := array(select key from packages where kind = 'addon'); end if;
  now_on := package_systems(r.stage, r.addons);
  new_on := package_systems(coalesce(p_stage, r.stage), coalesce(p_addons, r.addons));
  select coalesce(array_agg(id), '{}') into adds from system_categories
   where org_id = o and held_by_package and seeded_from = any (new_on);
  select coalesce(array_agg(id), '{}') into hides from system_categories
   where org_id = o and not archived and seeded_from = any (now_on) and not (seeded_from = any (new_on));
  select coalesce(array_agg(id), '{}') into held from system_categories where org_id = o and held_by_package;
  return json_build_object(
    'systems', (select coalesce(json_agg(json_build_object('id', s.id, 'name', s.name, 'about', s.description) order by s.position, s.name), '[]')
      from system_categories s where s.id = any (adds)),
    'new', (select coalesce(json_agg(t.name order by t.name), '[]') from rituals t
             where t.org_id = o and t.held_by_package and exists (select 1 from ritual_systems x where x.ritual_id = t.id and x.system_category_id = any (adds))),
    'kept', (select coalesce(json_agg(t.name order by t.name), '[]') from rituals t
             where t.org_id = o and not t.archived and exists (select 1 from ritual_systems x where x.ritual_id = t.id and x.system_category_id = any (adds))),
    'hidden_systems', (select coalesce(json_agg(s.name order by s.position, s.name), '[]') from system_categories s where s.id = any (hides)),
    'hidden_rituals', (select coalesce(json_agg(t.name order by t.name), '[]') from rituals t
             where t.org_id = o and not t.archived and cardinality(hides) > 0 and ritual_goes(t.id, held || hides)),
    'paused', (select coalesce(json_agg(h.name order by h.name), '[]') from rhythms h
             where h.org_id = o and h.system_category_id = any (hides) and h.paused_at is null and not h.archived));
end $$;
revoke execute on function rollout_preview(uuid, int, text[]) from public, anon;
grant execute on function rollout_preview(uuid, int, text[]) to authenticated;

-- 4. Seeding ----------------------------------------------------------------

-- seed_system as R11.11.1 left it, with Thinking time, and packages: a signed-in
-- person can't add what is off, and a held system stays held.
create or replace function seed_system(o uuid, k text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  sys uuid; held boolean;
  nm text; descr text; was text; pkg text;
  r record;
  rid uuid;
begin
  if auth.uid() is not null and not can_roll_out(o) then
    raise exception 'Only leaders, champions and admins add systems.';
  end if;
  if auth.uid() is not null and k = any (systems_off(o)) then
    select name into pkg from packages where k = any (systems);
    raise exception 'This is in the % package. Turn that on first.', pkg;
  end if;
  select id, held_by_package into sys, held from system_categories where org_id = o and seeded_from = k limit 1;
  if sys is not null then
    if not held then
      update system_categories set archived = false where id = sys;
      perform apply_rollout(o);
    end if;
    return sys;
  end if;
  select x.nm, x.d into nm, descr from (values
    ('leadership_team',    'Leadership Team Meeting',   'Weekly, 90 minutes: the scorecard, rocks, to-dos and issues.'),
    ('standup',            'Standup',                   'Weekdays, 15 minutes. Meets, or only checks in.'),
    ('pact',               'PACT one-to-one',           'Weekly, about 55 minutes. The direct report leads.'),
    ('leadership_council', 'Leadership Council',        'Monthly, 60 minutes: headlines, insights and one or two topics.'),
    ('team_council',       'Team Council',              'Monthly, 60 minutes: context, progress and relevance.'),
    ('strategy_refresh',   'Quarterly Strategy Refresh', 'Quarterly, half to a full day: close the quarter and set the next one.'),
    ('strategy_annual',    'Annual Strategy Refresh',   'Yearly, a one or two day offsite: renew the vision, close the year and set the next one.'),
    ('same_page',          'Same Page Meeting',         'Monthly, 2 to 4 hours, for the visionary and the integrator.'),
    ('light_check_in',     'Lightweight check-in',      'Weekly, 15 minutes. A manager and one team member.'),
    ('thinking_time',      'Thinking time',             'Weekly, 2 hours, on your own.')
  ) as x(k, nm, d) where x.k = seed_system.k;
  if nm is null then raise exception 'No seeded system called %', k; end if;
  was := coalesce(current_setting('cp.seeding', true), '');
  perform set_config('cp.seeding', 'on', true);
  -- An org that already has a system of that name keeps it; the agenda goes on it.
  select id into sys from system_categories where org_id = o and lower(trim(name)) = lower(nm) limit 1;
  if sys is null then
    insert into system_categories (org_id, name, description, seeded_from, position, created_by, rules)
    values (o, nm, descr, k, 50, null, seed_rules(k)) returning id into sys;
  else
    update system_categories set seeded_from = k, archived = false, description = coalesce(description, descr), rules = coalesce(rules, seed_rules(k)) where id = sys;
  end if;

  for r in
    select * from (values
      -- system, part, position, delay, ready-made ritual, minutes here
      ('leadership_team', 'before', 0, null::int, 'session_invite', null::int),
      ('leadership_team', 'before', 1, -1440, 'status_request', null),
      ('leadership_team', 'meeting', 0, null, 'behavior_of_the_week', null),
      ('leadership_team', 'meeting', 1, null, 'recognize', null),
      ('leadership_team', 'meeting', 2, null, 'scorecard_review', null),
      ('leadership_team', 'meeting', 3, null, 'rock_standup', null),
      ('leadership_team', 'meeting', 4, null, 'todos', null),
      ('leadership_team', 'meeting', 5, null, 'issue_resolution', null),
      ('leadership_team', 'meeting', 6, null, 'wrap_up', null),
      ('leadership_team', 'after', 0, 0, 'wrap_up', null),
      ('standup', 'before', 0, -30, 'check_in', null),
      ('standup', 'meeting', 0, null, 'check_in', null),
      ('standup', 'meeting', 1, null, 'due_today', null),
      ('standup', 'meeting', 2, null, 'blockers', null),
      ('pact', 'before', 0, null, 'session_invite', null),
      ('pact', 'before', 1, -2880, 'topics', null),
      ('pact', 'meeting', 0, null, 'topics', null),
      ('pact', 'meeting', 1, null, 'people_first', null),
      ('pact', 'meeting', 2, null, 'accountability', null),
      ('pact', 'meeting', 3, null, 'decision_rights', null),
      ('pact', 'meeting', 4, null, 'coaching', null),
      ('pact', 'meeting', 5, null, 'transparent_feedback', null),
      ('pact', 'after', 0, 0, 'wrap_up', null),
      ('leadership_council', 'before', 0, -10080, 'rsvp', null),
      ('leadership_council', 'before', 1, -4320, 'headlines', null),
      ('leadership_council', 'before', 2, -2880, 'insights', null),
      ('leadership_council', 'meeting', 0, null, 'headlines', null),
      ('leadership_council', 'meeting', 1, null, 'insights', null),
      ('leadership_council', 'meeting', 2, null, 'one_two_topics', null),
      ('leadership_council', 'meeting', 3, null, 'wrap_up', 5),
      ('leadership_council', 'after', 0, 0, 'wrap_up', null),
      ('team_council', 'before', 0, null, 'session_invite', null),
      ('team_council', 'before', 1, -2880, 'headlines', null),
      ('team_council', 'meeting', 0, null, 'context', null),
      ('team_council', 'meeting', 1, null, 'progress_relevance_mood', null),
      ('team_council', 'meeting', 2, null, 'closure', null),
      ('team_council', 'after', 0, 0, 'closure', null),
      ('strategy_refresh', 'before', 0, null, 'session_invite', null),
      ('strategy_refresh', 'before', 1, -20160, 'rsvp', null),
      ('strategy_refresh', 'before', 2, -10080, 'pre_work', null),
      ('strategy_refresh', 'meeting', 0, null, 'recognize', 30),
      ('strategy_refresh', 'meeting', 1, null, 'vision_scorecard', null),
      ('strategy_refresh', 'meeting', 2, null, 'quarterly_goal_review', null),
      ('strategy_refresh', 'meeting', 3, null, 'quarterly_rock_review', null),
      ('strategy_refresh', 'meeting', 4, null, 'quarter_focus', null),
      ('strategy_refresh', 'meeting', 5, null, 'solve_top_issues', null),
      ('strategy_refresh', 'meeting', 6, null, 'wrap_up', 15),
      ('strategy_refresh', 'after', 0, 0, 'wrap_up', null),
      ('strategy_annual', 'before', 0, null, 'session_invite', null),
      ('strategy_annual', 'before', 1, -40320, 'rsvp', null),
      ('strategy_annual', 'before', 2, -20160, 'pre_work', null),
      ('strategy_annual', 'meeting', 0, null, 'recognize', 30),
      ('strategy_annual', 'meeting', 1, null, 'three_year_context', null),
      ('strategy_annual', 'meeting', 2, null, 'vision_scorecard', 90),
      ('strategy_annual', 'meeting', 3, null, 'theme_review', null),
      ('strategy_annual', 'meeting', 4, null, 'annual_goal_review', null),
      ('strategy_annual', 'meeting', 5, null, 'annual_rock_review', null),
      ('strategy_annual', 'meeting', 6, null, 'quarter_focus', null),
      ('strategy_annual', 'meeting', 7, null, 'solve_top_issues', 120),
      ('strategy_annual', 'meeting', 8, null, 'wrap_up', 15),
      ('strategy_annual', 'after', 0, 0, 'wrap_up', null),
      -- Same Page Meeting: the same rituals, worded for two people.
      ('same_page', 'before', 0, null, 'session_invite', null),
      ('same_page', 'meeting', 0, null, 'check_in', 20),
      ('same_page', 'meeting', 1, null, 'accountability', null),
      ('same_page', 'meeting', 2, null, 'key_milestones', null),
      ('same_page', 'meeting', 3, null, 'coaching', 40),
      ('same_page', 'meeting', 4, null, 'transparent_feedback', 20),
      ('same_page', 'meeting', 5, null, 'issue_resolution', 60),
      ('same_page', 'meeting', 6, null, 'wrap_up', null),
      ('same_page', 'after', 0, 0, 'wrap_up', null),
      ('light_check_in', 'before', 0, null, 'session_invite', null),
      ('light_check_in', 'meeting', 0, null, 'light_check_in', null),
      ('thinking_time', 'before', 0, null, 'session_invite', null),
      ('thinking_time', 'meeting', 0, null, 'thinking_time', null)
    ) as t(sk, part, pos, delay, lib, mins)
    where t.sk = seed_system.k
  loop
    rid := seed_ritual(o, k, r.lib);
    insert into ritual_systems (ritual_id, system_category_id, part, position, delay_minutes, minutes, settings)
    values (rid, sys, r.part, r.pos, case when r.part = 'meeting' then null else r.delay end,
            (select coalesce(r.mins, l.minutes) from ritual_library l, rituals x
              where r.part = 'meeting' and l.key = r.lib and x.id = rid and x.minutes is distinct from coalesce(r.mins, l.minutes)),
            seed_slot(k, r.lib, r.part))
    on conflict (ritual_id, system_category_id, part) do nothing;
  end loop;
  perform set_config('cp.seeding', was, true);
  perform apply_rollout(o);
  return sys;
end $$;
revoke execute on function seed_system(uuid, text) from public, anon;
grant execute on function seed_system(uuid, text) to authenticated, service_role;

-- A new organization gets all of them, and starts at stage 1.
create or replace function seed_r9_systems(o uuid) returns void language plpgsql security definer set search_path = public as $$
declare k text; was text := coalesce(current_setting('cp.seeding', true), '');
  fresh boolean := not exists (select 1 from system_categories where org_id = o and seeded_from is not null);
begin
  foreach k in array array['leadership_team','standup','pact','leadership_council','team_council','strategy_refresh','strategy_annual','same_page','light_check_in','thinking_time'] loop
    perform seed_system(o, k);
  end loop;
  perform seed_highlights(o);
  perform set_config('cp.seeding', 'on', true);
  perform seed_ritual(o, 'attendance', 'attendance_log');
  perform set_config('cp.seeding', was, true);
  if fresh then insert into rollouts (org_id) values (o) on conflict (org_id) do nothing; end if;
  perform apply_rollout(o);
end $$;
revoke execute on function seed_r9_systems(uuid) from public, anon, authenticated;
grant execute on function seed_r9_systems(uuid) to service_role;

-- 5. Thinking time is private -----------------------------------------------

-- A session is someone's own by its system (or its parent's), or by its ritual
-- when there is none.
create or replace function is_own_time(p_system uuid, p_ritual uuid, p_parent uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select s.seeded_from = 'thinking_time' from system_categories s
      where s.id = coalesce(p_system, (select system_category_id from iterations where id = p_parent))),
    (select r.seeded_from = 'thinking_time' from rituals r where r.id = p_ritual),
    false);
$$;
revoke execute on function is_own_time(uuid, uuid, uuid) from public, anon;
grant execute on function is_own_time(uuid, uuid, uuid) to authenticated, service_role;

create or replace function session_own_time(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_own_time(i.system_category_id, i.ritual_id, i.parent_id) from iterations i where i.id = p_iteration), false);
$$;
revoke execute on function session_own_time(uuid) from public, anon;
grant execute on function session_own_time(uuid) to authenticated, service_role;

-- With a rhythm, the rhythm says who sees it. Without one, only its person and
-- whoever they invite.
drop policy if exists "own time is private" on iterations;
create policy "own time is private" on iterations as restrictive for select using (
  rhythm_id is not null or recorded_by = auth.uid() or run_by = auth.uid()
  or coalesce(auth.uid() = any (live_invites), false)
  or not is_own_time(system_category_id, ritual_id, parent_id));

drop policy if exists "own time history is private" on record_events;
create policy "own time history is private" on record_events as restrictive for select using (
  kind <> 'iteration' or not session_own_time(record_id)
  or exists (select 1 from iterations i where i.id = record_id));

drop policy if exists "own time answers are private" on rhythm_answers;
create policy "own time answers are private" on rhythm_answers as restrictive for select using (
  user_id = auth.uid() or can_see_rhythm(rhythm_id) or not exists (
    select 1 from rhythms h join system_categories s on s.id = h.system_category_id
     where h.id = rhythm_id and s.seeded_from = 'thinking_time'));

-- Its boxes save while it runs live too.
drop policy if exists "answer own time" on session_answers;
create policy "answer own time" on session_answers for all
  using (user_id = auth.uid() and exists (select 1 from iterations i where i.id = iteration_id and i.status = 'live')
         and session_own_time(iteration_id))
  with check (user_id = auth.uid() and exists (select 1 from iterations i where i.id = iteration_id and i.status = 'live' and is_member(i.org_id))
              and session_own_time(iteration_id));

-- What it raises starts as Just me; its owner may share it.
create or replace function items_own_time()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if old.source_iteration_id is not null then return new; end if;
  end if;
  if new.source_iteration_id is null or new.kind = 'notice' or not session_own_time(new.source_iteration_id) then return new; end if;
  new.owner_id := coalesce(new.owner_id, new.created_by, auth.uid());
  new.level := 'private';
  new.team_id := null;
  return new;
end $$;
revoke execute on function items_own_time() from public, anon, authenticated;
drop trigger if exists items_own_time on items;
create trigger items_own_time before insert or update of source_iteration_id on items
  for each row execute function items_own_time();

-- Miles never looks at it ---------------------------------------------------

create or replace function miles_run_open(p_org uuid, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from iterations i join organizations o on o.id = i.org_id
      left join rhythms h on h.id = i.rhythm_id
      left join system_categories s on s.id = i.system_category_id
      left join rituals x on x.id = i.ritual_id
     where i.id = p_id and i.org_id = p_org and not i.is_draft and not i.archived and not i.live_here and i.about_id is null
       and i.status is distinct from 'live' and i.status is distinct from 'open'
       and not coalesce((to_jsonb(i) ->> 'is_example')::boolean, false)
       and weekly_open_team(i.team_id)
       and (i.rhythm_id is null or (o.rhythms_enabled and (h.visibility = 'org' or h.audience = 'org') and weekly_open_team(h.team_id)))
       and not is_own_time(i.system_category_id, i.ritual_id, i.parent_id)
       and not is_one_to_one(s.seeded_from, case when i.system_category_id is null then x.seeded_from end) and not coalesce(s.is_example, false));
$$;
revoke execute on function miles_run_open(uuid, uuid) from public, anon, authenticated;

create or replace function miles_record(p_org uuid, p_kind text, p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'behavior' then (select jsonb_build_object('title', weekly_text(b.title, 120), 'text', weekly_text(b.description, 1200)) from behaviors b
       where b.id = p_id and b.org_id = p_org and not b.is_draft and not coalesce(b.archived, false) and not coalesce(b.is_example, false))
    when 'ritual' then (select jsonb_build_object('title', weekly_text(r.name, 120), 'text', weekly_text(concat_ws(' ', r.description, r.practice), 1200)) from rituals r
       where r.id = p_id and r.org_id = p_org and not r.archived and not coalesce((to_jsonb(r) ->> 'is_example')::boolean, false)
         and r.seeded_from is distinct from 'thinking_time')
    when 'system' then (select jsonb_build_object('title', weekly_text(s.name, 120), 'text', weekly_text(concat_ws(' ', s.description, s.rules), 1200)) from system_categories s
       where s.id = p_id and s.org_id = p_org and not s.archived and not coalesce(s.is_example, false) and not is_one_to_one(s.seeded_from)
         and s.seeded_from is distinct from 'thinking_time')
  end;
$$;
revoke execute on function miles_record(uuid, text, uuid) from public, anon, authenticated;

-- 6. Organizations already here (once) --------------------------------------

-- Vail Daily starts at stage 1; everyone else keeps everything.
do $r1112$
declare o record; vail boolean;
begin
  if exists (select 1 from data_marks where mark = 'r11.12') then return; end if;
  perform set_config('cp.via', 'migration', true);
  for o in select id, name from organizations order by created_at loop
    vail := trim(o.name) = 'Vail Daily';
    if not exists (select 1 from system_categories where org_id = o.id and lower(trim(name)) = 'thinking time') then
      perform seed_system(o.id, 'thinking_time');
    end if;
    insert into rollouts (org_id, stage, addons)
    values (o.id, case when vail then 1 else 4 end,
            case when vail then '{}'::text[] else array(select key from packages where kind = 'addon' order by position) end)
    on conflict (org_id) do nothing;
    perform apply_rollout(o.id);
  end loop;
  insert into data_marks (mark) values ('r11.12');
end $r1112$;
