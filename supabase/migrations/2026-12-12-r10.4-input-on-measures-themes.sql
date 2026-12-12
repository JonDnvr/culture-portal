-- R10.4: Ask for input on a measure or a theme, as on any item.
alter table iterations add column if not exists about_measure_id uuid references measures(id) on delete set null;
alter table iterations add column if not exists about_theme_id uuid references themes(id) on delete set null;
create unique index if not exists iterations_one_open_about_measure
  on iterations (about_measure_id) where status = 'open' and about_measure_id is not null;
create unique index if not exists iterations_one_open_about_theme
  on iterations (about_theme_id) where status = 'open' and about_theme_id is not null;

-- Keep it open works for any of the three.
create or replace function decide_async_reopen(p_iteration uuid, p_until timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_lead_session(p_iteration) then raise exception 'Only its owner, or whoever started it, can keep it open.'; end if;
  if p_until <= now() then raise exception 'Pick a date still to come.'; end if;
  update iterations set async_until = p_until, async_all_in_at = null, async_reminded_at = null,
         status = 'open', ended_at = null, ended_by = null
   where id = p_iteration and coalesce(about_item_id, about_measure_id, about_theme_id) is not null;
end $$;
grant execute on function decide_async_reopen(uuid, timestamptz) to authenticated;

-- The owner hears when the last comment is in, whatever the run is about.
create or replace function decide_async_all_in() returns trigger
language plpgsql security definer set search_path = public as $$
declare i iterations; owner uuid;
begin
  select * into i from iterations where id = new.iteration_id;
  if coalesce(i.about_item_id, i.about_measure_id, i.about_theme_id) is null or i.status is distinct from 'open' or i.async_all_in_at is not null then return new; end if;
  if i.about_item_id is not null then select owner_id into owner from items where id = i.about_item_id;
  elsif i.about_measure_id is not null then select owner_id into owner from measures where id = i.about_measure_id;
  else select owner_id into owner from themes where id = i.about_theme_id; end if;
  if exists (select 1 from unnest(i.live_invites) u where u is distinct from owner)
     and not exists (select 1 from unnest(i.live_invites) u where u is distinct from owner
                       and not exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = u)) then
    perform call_rhythm_emails(jsonb_build_object('allIn', i.id));
  end if;
  return new;
end $$;
