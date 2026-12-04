-- R9.9 Who practiced: a ritual run records who practiced it, the whole org,
-- any teams and any people, several at once. team_id stays the one team when
-- exactly one is picked, so team credit works as before. Additive.
alter table iterations add column if not exists practiced_org boolean not null default false;
alter table iterations add column if not exists practiced_team_ids uuid[] not null default '{}';
alter table iterations add column if not exists practiced_user_ids uuid[] not null default '{}';
