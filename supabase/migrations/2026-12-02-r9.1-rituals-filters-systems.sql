-- R9.1 Rituals carry a filter, its settings and minutes; the practice replaces
-- owner, cadence and "what it is". Systems hold rituals in three sections:
-- before, in and after the session. Admins, champions and leaders create
-- rituals and systems; leaders edit the ones they created. Additive: the old
-- columns stay, unused, and their text is copied into the practice once.

alter table rituals add column if not exists filter text not null default 'discussion';
alter table rituals add column if not exists settings jsonb not null default '{}'::jsonb;
alter table rituals add column if not exists minutes int check (minutes is null or minutes between 0 and 1440);
alter table rituals add column if not exists practice_shows text not null default 'collapsed';
alter table rituals add column if not exists created_by uuid references auth.users(id) on delete set null default auth.uid();
alter table rituals add column if not exists folded boolean not null default false;
alter table rituals alter column cadence drop not null;
alter table rituals alter column owner drop not null;
do $$ begin
  alter table rituals add constraint rituals_practice_shows check (practice_shows in ('open','collapsed','hidden'));
exception when duplicate_object then null; end $$;

-- Owner, cadence and description move to the top of the practice, once.
update rituals set
  practice = concat_ws(E'\n\n',
    nullif(concat_ws(' · ',
      case when nullif(trim(owner), '') is not null then '**Led by:** ' || trim(owner) end,
      case when nullif(trim(cadence), '') is not null then '**When:** ' || trim(cadence) end), ''),
    nullif(trim(description), ''),
    nullif(trim(practice), '')),
  folded = true
where not folded;

-- The practice ritual shows the behavior of the week.
update rituals set filter = 'behavior_week' where applies_to_all and filter = 'discussion';

-- Systems: a description, where a seeded one came from, who made it.
alter table system_categories add column if not exists description text;
alter table system_categories add column if not exists seeded_from text;
alter table system_categories add column if not exists created_by uuid references auth.users(id) on delete set null default auth.uid();

-- A system's agenda: each ritual's section, its order, and for before and
-- after, how long from the session (minutes; negative is before).
alter table ritual_systems add column if not exists part text not null default 'meeting';
alter table ritual_systems add column if not exists position int not null default 0;
alter table ritual_systems add column if not exists delay_minutes int;
do $$ begin
  alter table ritual_systems add constraint ritual_systems_part check (part in ('before','meeting','after'));
exception when duplicate_object then null; end $$;
-- A ritual can sit in Before and in the session of the same system.
alter table ritual_systems drop constraint if exists ritual_systems_pkey;
alter table ritual_systems add column if not exists id uuid not null default gen_random_uuid();
do $$ begin
  alter table ritual_systems add primary key (id);
exception when invalid_table_definition then null; end $$;
create unique index if not exists ritual_systems_once on ritual_systems (ritual_id, system_category_id, part);

-- Leaders create rituals and systems, and edit the ones they made. Deleting
-- stays with admins and champions.
drop policy if exists "leaders add rituals" on rituals;
create policy "leaders add rituals" on rituals for insert with check (can_lead(org_id) and created_by = auth.uid());
drop policy if exists "leaders edit own rituals" on rituals;
create policy "leaders edit own rituals" on rituals for update
  using (can_lead(org_id) and created_by = auth.uid()) with check (can_lead(org_id) and created_by = auth.uid());

drop policy if exists "leaders add systems" on system_categories;
create policy "leaders add systems" on system_categories for insert with check (can_lead(org_id) and created_by = auth.uid());
drop policy if exists "leaders edit own systems" on system_categories;
create policy "leaders edit own systems" on system_categories for update
  using (can_lead(org_id) and created_by = auth.uid()) with check (can_lead(org_id) and created_by = auth.uid());

drop policy if exists "leaders write own ritual behaviors" on behavior_rituals;
create policy "leaders write own ritual behaviors" on behavior_rituals for all
  using (exists (select 1 from rituals r where r.id = ritual_id and can_lead(r.org_id) and r.created_by = auth.uid()))
  with check (exists (select 1 from rituals r join behaviors b on b.id = behavior_id
                      where r.id = ritual_id and b.org_id = r.org_id and can_lead(r.org_id) and r.created_by = auth.uid()));

drop policy if exists "leaders write own system agendas" on ritual_systems;
create policy "leaders write own system agendas" on ritual_systems for all
  using (exists (select 1 from system_categories s where s.id = system_category_id and can_lead(s.org_id) and s.created_by = auth.uid()))
  with check (exists (select 1 from system_categories s join rituals r on r.id = ritual_id
                      where s.id = system_category_id and r.org_id = s.org_id and can_lead(s.org_id) and s.created_by = auth.uid()));
