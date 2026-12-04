-- R9.5 Who ran it. A run is recorded by whoever saves it, and run by whoever
-- led it, picked when it's published. Additive.
alter table iterations add column if not exists run_by uuid references auth.users(id) on delete set null;
alter table iterations add column if not exists run_by_name text;
