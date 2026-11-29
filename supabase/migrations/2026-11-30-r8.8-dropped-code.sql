-- R8.8 A rock can be coded D (dropped) in its weekly reporting. The latest
-- code still sets the rock's status: C completes it, D drops it, anything
-- else reopens it. Additive: the checks widen to allow D.

alter table items drop constraint if exists items_status_code_check;
alter table items add constraint items_status_code_check check (status_code in ('G','Y','R','C','D'));
alter table item_weeks drop constraint if exists item_weeks_code_check;
alter table item_weeks add constraint item_weeks_code_check check (code in ('G','Y','R','C','D'));

create or replace function item_weeks_apply()
returns trigger language plpgsql security definer set search_path = public as $$
declare it uuid := coalesce(new.item_id, old.item_id); latest text;
begin
  select code into latest from item_weeks where item_id = it order by week_ending desc limit 1;
  update items set
    status_code = latest,
    track = case latest when 'G' then 'on' when 'Y' then 'off' when 'R' then 'off' else track end,
    state = case when latest = 'C' and state in ('open','dropped') then 'done'
                 when latest = 'D' and state in ('open','done') then 'dropped'
                 when latest is not null and latest not in ('C','D') and state in ('done','dropped') then 'open'
                 else state end
  where id = it and state <> 'carried';
  return null;
end $$;
