-- R9.2 Mountain Vistage: every ritual goes on one system, "Monthly Peer
-- Meeting", in the section its timing calls for. Matched by name, so it does
-- nothing where those rituals don't exist. Safe to run twice.
do $$
declare
  o uuid;
  sys uuid;
  r record;
begin
  select id into o from organizations where name = 'Mountain Vistage' limit 1;
  if o is null then return; end if;

  select id into sys from system_categories where org_id = o and name = 'Monthly Peer Meeting';
  if sys is null then
    insert into system_categories (org_id, name, description, position, created_by)
    values (o, 'Monthly Peer Meeting', 'The monthly group meeting: what happens before, during and after.', 0, null)
    returning id into sys;
  end if;

  for r in
    select * from (values
      ('Hosts share logistics two weeks prior',        'before',  0, -20160, null),
      ('RSVP on MyVistage, five days before',          'before',  1, -7200,  'rsvp'),
      ('Check in on MyVistage, one day before',        'before',  2, -1440,  'rsvp'),
      ('Prepare significant issues to benefit all',    'before',  3, -1440,  null),
      ('Notify all if missing, late or leaving early', 'before',  4, 0,      null),
      ('Arrival and open networking',                  'meeting', 0, null,   null),
      ('Behavior of the week practice',                'meeting', 1, null,   null),
      ('Rotating roles',                               'meeting', 2, null,   null),
      ('Penalty Flag',                                 'meeting', 3, null,   null),
      ('Annual and quarterly goal review',             'meeting', 4, null,   null),
      ('Accountability binder',                        'meeting', 5, null,   'commitments'),
      ('Ask for help, don''t wait until struggling',   'meeting', 6, null,   null),
      ('Full day, protected',                          'meeting', 7, null,   null),
      ('Retreat for team building',                    'meeting', 8, null,   null),
      ('Attendance log ',                              'after',   0, 0,      null),
      ('Complete speaker and feedback surveys',        'after',   1, 0,      null)
    ) as t(name, part, pos, delay, filter)
  loop
    insert into ritual_systems (ritual_id, system_category_id, part, position, delay_minutes)
    select x.id, sys, r.part, r.pos, r.delay from rituals x
     where x.org_id = o and trim(x.name) = trim(r.name)
    on conflict (ritual_id, system_category_id, part) do update set position = excluded.position, delay_minutes = excluded.delay_minutes;
    if r.filter is not null then
      update rituals set filter = r.filter where org_id = o and trim(name) = trim(r.name) and filter = 'discussion';
    end if;
  end loop;

  -- Each was offered in "Meetings"; they now live on Monthly Peer Meeting.
  delete from ritual_systems rs using system_categories s
   where rs.system_category_id = s.id and s.org_id = o and s.name = 'Meetings'
     and rs.ritual_id in (select ritual_id from ritual_systems where system_category_id = sys);
end $$;
