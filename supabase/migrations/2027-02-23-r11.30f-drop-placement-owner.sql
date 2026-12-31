-- R11.30, second step: run ONLY after the R11.30 site is live, since the earlier site reads this column.
-- The typed "Owner" on a behavior's placements is retired; behaviors.owner_id replaces it. Safe to run twice.
alter table placements drop column if exists owner;
notify pgrst, 'reload schema';
