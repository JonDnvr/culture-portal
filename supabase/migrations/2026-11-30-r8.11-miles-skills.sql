-- R8.11 Miles skills: each run records which skills were loaded, so we can see
-- they're used at the right time. Additive.
alter table ai_runs add column if not exists skills text[];
