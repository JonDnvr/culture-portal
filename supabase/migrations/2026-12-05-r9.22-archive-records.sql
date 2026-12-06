-- R9.22 Archive everything people make: stories, recognition and Value awards
-- join sessions, systems, rituals, rhythms, teams and items. Archived records
-- leave the lists until Archived is ticked; they still count where they did
-- (badges, walls, streaks). Additive.

alter table stories      add column if not exists archived boolean not null default false;
alter table recognitions add column if not exists archived boolean not null default false;
alter table award_grants add column if not exists archived boolean not null default false;
