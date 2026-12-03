-- R9.4 Run times. A ritual's minutes are its suggested run time; an agenda
-- slot starts from them and can change them for that system. Each run keeps
-- how long it actually took. Who leads and when (days before or after) belong
-- to a rhythm, so the "Led by · When" line folded into practices in R9.1
-- comes off. The old text is kept in backup_r94_practice.

alter table iterations add column if not exists run_seconds int check (run_seconds is null or run_seconds >= 0);
alter table ritual_systems add column if not exists minutes int check (minutes is null or minutes between 0 and 1440);

create table if not exists backup_r94_practice as
  select id, org_id, name, practice from rituals where practice ~ '^\s*\*\*(Led by|When):\*\*';

update rituals
   set practice = nullif(btrim(regexp_replace(practice, '^\s*\*\*(Led by|When):\*\*[^\n]*(\n\s*)*', ''), E' \n\t'), '')
 where practice ~ '^\s*\*\*(Led by|When):\*\*';
