-- R9.15: past sessions can be archived, and Rating and recap is a ritual on
-- the agenda, run in the session like any other.

alter table iterations add column if not exists archived boolean not null default false;

-- A system with a session agenda but no Rating and recap (wrap_up) ritual in
-- it gets one, last in the session: one "Rating and recap" ritual per org.
with need as (
  select distinct s.org_id from system_categories s
   where not s.archived
     and exists (select 1 from ritual_systems rs where rs.system_category_id = s.id and rs.part = 'meeting')
     and not exists (select 1 from ritual_systems rs join rituals r on r.id = rs.ritual_id
                      where rs.system_category_id = s.id and rs.part = 'meeting' and r.filter = 'wrap_up' and not r.archived)
)
insert into rituals (org_id, name, practice, filter, minutes, practice_shows, created_by, seeded_from)
select n.org_id, 'Rating and recap',
       'Read back what came out of the session: what was raised, what was decided and who owns what. Ask who else needs to hear. Then everyone rates the session from 1 to 10, and anyone under 8 says what would make it a 10.',
       'wrap_up', 5, 'collapsed', null, 'rating_recap'
  from need n
 where not exists (select 1 from rituals r where r.org_id = n.org_id and r.seeded_from = 'rating_recap');

insert into ritual_systems (ritual_id, system_category_id, part, position)
select r.id, s.id, 'meeting',
       coalesce((select max(x.position) + 1 from ritual_systems x where x.system_category_id = s.id and x.part = 'meeting'), 0)
  from system_categories s
  join rituals r on r.org_id = s.org_id and r.seeded_from = 'rating_recap' and not r.archived
 where not s.archived
   and exists (select 1 from ritual_systems rs where rs.system_category_id = s.id and rs.part = 'meeting')
   and not exists (select 1 from ritual_systems rs join rituals w on w.id = rs.ritual_id
                    where rs.system_category_id = s.id and rs.part = 'meeting' and w.filter = 'wrap_up' and not w.archived)
on conflict do nothing;
