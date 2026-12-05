-- R9.14 Monthly on the nth weekday: the 2nd Tuesday, the last Friday. With
-- on_week set, on_day is the weekday (Sunday 0); without it, on_day is the
-- day of the month, as before.

alter table rhythms add column if not exists on_week int;
alter table rhythms drop constraint if exists rhythms_on_week_check;
alter table rhythms add constraint rhythms_on_week_check check (on_week is null or on_week in (-1, 1, 2, 3, 4));
