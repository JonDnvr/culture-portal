-- R12.0 reviews: final values typed in a goal review before the period closes,
-- and how a theme was closed. Additive and safe to run twice.
--
-- Closing and planning are unchanged: close_version copies the closed period's
-- bands to the next one only where the next has none for a measure ("on
-- conflict do nothing"), so bands typed for a planned period are kept.

-- 1. Finals typed before the close ------------------------------------------

-- { measure id: number } on a measures period. Kept apart from the weekly
-- values, so sums are never distorted. The close itself writes "final".
alter table period_versions add column if not exists draft_final jsonb not null default '{}'::jsonb;

-- Leaders, champions and admins set any; a measure's owner sets their own; only
-- while the period is current. A null takes the typed number off again. One key
-- at a time, so two people typing different measures don't erase each other.
create or replace function set_draft_final(p_version uuid, p_measure uuid, p_value numeric)
returns void language plpgsql security definer set search_path = public as $$
declare v period_versions; m measures;
begin
  select * into v from period_versions where id = p_version for update;
  if v.id is null or not coalesce(is_member(v.org_id), false) then raise exception 'No such period.'; end if;
  select * into m from measures where id = p_measure and org_id = v.org_id;
  if m.id is null or v.scope <> 'measures' then raise exception 'No such measure in this period.'; end if;
  if not (can_lead(v.org_id) or coalesce(m.owner_id = auth.uid(), false)) then
    raise exception 'Only leaders, champions, admins and the measure''s owner can set its final.';
  end if;
  if v.status <> 'current' then raise exception 'Finals are typed only in the current period.'; end if;
  if p_value in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) then raise exception 'The final must be a number.'; end if;
  update period_versions
     set draft_final = case when p_value is null then draft_final - p_measure::text
                            else draft_final || jsonb_build_object(p_measure::text, p_value) end
   where id = v.id;
end $$;
revoke all on function set_draft_final(uuid, uuid, numeric) from public, anon;
grant execute on function set_draft_final(uuid, uuid, numeric) to authenticated;

-- 2. How a theme was closed --------------------------------------------------

-- Closing a theme archives it (active = false) and records how it went. The
-- "leaders write themes" row rule already covers these columns.
alter table themes add column if not exists closed_as text check (closed_as in ('achieved','partly','not_achieved'));
alter table themes add column if not exists closed_note text;
alter table themes add column if not exists closed_at timestamptz;
