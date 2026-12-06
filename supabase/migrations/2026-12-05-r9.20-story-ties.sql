-- R9.20 A story can be about a behavior (as before), or about the organization's
-- Purpose, its Vision, one of its Values, or one of its Themes. behavior_id
-- becomes optional; tie says which of the others it is about. Additive.

alter table stories alter column behavior_id drop not null;
alter table stories add column if not exists tie text;
alter table stories drop constraint if exists stories_tie_check;
alter table stories add constraint stories_tie_check check (tie is null or tie in ('purpose', 'vision', 'value', 'theme'));
alter table stories add column if not exists value_id uuid references values_(id) on delete set null;
alter table stories add column if not exists theme_id uuid references themes(id) on delete set null;
create index if not exists stories_value on stories (value_id) where value_id is not null;
create index if not exists stories_theme on stories (theme_id) where theme_id is not null;
