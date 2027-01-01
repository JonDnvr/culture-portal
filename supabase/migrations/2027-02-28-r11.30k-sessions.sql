-- R11.30: "session", not "meeting", in everything a person reads. Only our own seeded text changes, and only where it is
-- still exactly as seeded: anything a person wrote or edited stays, and so does a system an organization named itself.
-- Runs after r11.30d. Safe to run twice.

create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if position(was in d) = 0 then return; end if;
  execute replace(d, was, now_);
end $$;

create or replace function pg_temp.sessions(t text) returns text language sql immutable as $$
  select replace(replace(regexp_replace(regexp_replace(t, '\yMeeting(s?)\y', 'Session\1', 'g'), '\ymeeting(s?)\y', 'session\1', 'g'),
    'a session you already have', 'a session you already run'), 'session session', 'session');
$$;

select pg_temp.patch('seed_system(uuid, text)', 'Leadership Team Meeting', 'Leadership Team Session');
select pg_temp.patch('seed_system(uuid, text)', 'Same Page Meeting', 'Same Page Session');
select pg_temp.patch(p.oid::regprocedure, 'Leadership Team Meeting', 'Leadership Team Session') from pg_proc p where p.proname = 'ask_feature' and p.pronamespace = 'public'::regnamespace;
select pg_temp.patch(p.oid::regprocedure, 'Same Page Meeting', 'Same Page Session') from pg_proc p where p.proname = 'ask_feature' and p.pronamespace = 'public'::regnamespace;

do $$
declare was_seeding text := coalesce(current_setting('cp.seeding', true), ''); was_rollout text := coalesce(current_setting('cp.rollout', true), '');
        was_via text := coalesce(current_setting('cp.via', true), '');
begin
  perform set_config('cp.seeding', 'on', true);
  perform set_config('cp.rollout', 'on', true);
  perform set_config('cp.via', 'migration', true);

  create temp table was_library on commit drop as select key, practice, settings from ritual_library;
  update ritual_library set practice = pg_temp.sessions(practice), settings = pg_temp.sessions(settings::text)::jsonb
   where practice ~* '\ymeetings?\y' or settings::text ~* '\ymeetings?\y';
  update rituals r set practice = pg_temp.sessions(r.practice) from was_library w
   where r.practice = w.practice and w.practice ~* '\ymeetings?\y';
  update rituals r set settings = pg_temp.sessions(r.settings::text)::jsonb from was_library w
   where r.settings = w.settings and w.settings::text ~* '\ymeetings?\y';
  update ritual_systems s set settings = pg_temp.sessions(s.settings::text)::jsonb from was_library w
   where s.settings = w.settings and w.settings::text ~* '\ymeetings?\y';
  drop table was_library;

  update packages set about = pg_temp.sessions(about) where about ~* '\ymeetings?\y';
  update rhythms h set name = pg_temp.sessions(h.name) from system_categories s
   where s.id = h.system_category_id and s.seeded_from in ('leadership_team', 'same_page') and h.name in ('Leadership Team Meeting', 'Same Page Meeting');
  update system_categories set name = pg_temp.sessions(name)
   where seeded_from in ('leadership_team', 'same_page') and name in ('Leadership Team Meeting', 'Same Page Meeting');

  perform set_config('cp.seeding', was_seeding, true);
  perform set_config('cp.rollout', was_rollout, true);
  perform set_config('cp.via', was_via, true);
end $$;


-- The practice ritual sign-up wrote, where its words are still as written.
do $$
declare was_seeding text := coalesce(current_setting('cp.seeding', true), ''); was_via text := coalesce(current_setting('cp.via', true), '');
begin
  perform set_config('cp.seeding', 'on', true);
  perform set_config('cp.via', 'migration', true);
  update rituals set owner = 'Whoever is leading the session'
   where name = 'Behavior of the week practice' and owner = 'Whoever is leading the meeting';
  update rituals set description = pg_temp.sessions(description)
   where name = 'Behavior of the week practice' and description = 'The short session that puts the week''s behavior in front of the team. It applies to every meeting for the week that has > 3 people.';
  perform set_config('cp.seeding', was_seeding, true);
  perform set_config('cp.via', was_via, true);
end $$;

notify pgrst, 'reload schema';
