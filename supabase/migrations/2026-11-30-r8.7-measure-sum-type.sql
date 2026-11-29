-- R8.7 How a measure adds up its weeks for a quarter or a year: the average,
-- the sum, or the latest week. Used on the Year and 3-year views. Additive.
alter table measures add column if not exists rollup text not null default 'last' check (rollup in ('avg','sum','last'));
