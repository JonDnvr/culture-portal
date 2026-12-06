-- R9.23 One session screen. Run It Here runs on the same screen as Live and
-- Async, private: only whoever runs it and whoever they invite see it, and the
-- org's Live now banner leaves it out. Additive.

alter table iterations add column if not exists live_here boolean not null default false;
