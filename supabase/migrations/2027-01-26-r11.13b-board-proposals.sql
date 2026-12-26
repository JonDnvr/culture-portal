-- R11.13b: ideas move between Idea boards and proposals, both ways, and the
-- first-time confirm for an add-on lists what it will make. Runs after r11.13a.
-- Safe to run twice.

-- 1. The confirm before turning something on -------------------------------

-- As r11.13a's, plus: a system this organization has never had is made inside a
-- block that is always undone, so its name and new rituals can be listed exactly
-- as turning on would make them. Not stable, as it writes and takes it back.
create or replace function rollout_preview(o uuid, p_stage int, p_addons text[])
returns json language plpgsql volatile security definer set search_path = public as $$
declare r rollouts; want text[]; now_on text[]; new_on text[]; adds uuid[]; hides uuid[]; held uuid[];
  missing text[]; had uuid[]; k text;
  made json := '[]'; made_new jsonb := '[]'; made_kept jsonb := '[]';
begin
  if not can_roll_out(o) then raise exception 'Only leaders, champions and admins change packages.'; end if;
  select * into r from rollouts where org_id = o;
  if r.org_id is null then r.stage := 4; r.addons := array(select key from packages where kind = 'addon' and not starts_off); end if;
  now_on := package_systems(r.stage, r.addons);
  want := addons_fit(r.addons, coalesce(p_addons, r.addons));
  new_on := package_systems(coalesce(p_stage, r.stage), want);
  select coalesce(array_agg(id), '{}') into adds from system_categories
   where org_id = o and held_by_package and seeded_from = any (new_on);
  select coalesce(array_agg(id), '{}') into hides from system_categories
   where org_id = o and not archived and seeded_from = any (now_on) and not (seeded_from = any (new_on));
  select coalesce(array_agg(id), '{}') into held from system_categories where org_id = o and held_by_package;

  missing := array(select x from unnest(new_on) x where not (x = any (now_on))
                    and not exists (select 1 from system_categories s where s.org_id = o and s.seeded_from = x));
  if cardinality(missing) > 0 then
    begin
      had := array(select id from rituals where org_id = o);
      perform rollout_row(o);
      update rollouts set stage = coalesce(p_stage, stage), addons = want where org_id = o;
      foreach k in array missing loop
        perform seed_system(o, k);
      end loop;
      select coalesce(json_agg(json_build_object('id', null, 'key', s.seeded_from, 'name', s.name, 'about', s.description) order by s.position, s.name), '[]')
        into made from system_categories s where s.org_id = o and s.seeded_from = any (missing);
      select coalesce(jsonb_agg(t.name), '[]') into made_new from rituals t where t.org_id = o and not (t.id = any (had));
      select coalesce(jsonb_agg(t.name), '[]') into made_kept from rituals t
       where t.org_id = o and not t.archived and t.id = any (had) and exists (select 1 from ritual_systems x
             join system_categories s on s.id = x.system_category_id where x.ritual_id = t.id and s.seeded_from = any (missing));
      raise exception using errcode = 'CP001', message = 'undo the preview';
    exception when sqlstate 'CP001' then null;
    end;
  end if;

  return json_build_object(
    'systems', (select coalesce(json_agg(q.x), '[]') from (
        select x from (
          select json_build_object('id', s.id, 'key', s.seeded_from, 'name', s.name, 'about', s.description) x
            from system_categories s where s.id = any (adds) order by s.position, s.name) a
        union all select value from json_array_elements(made)) q),
    'new', (select coalesce(json_agg(n.name order by n.name), '[]') from (
        select t.name from rituals t
         where t.org_id = o and t.held_by_package and (exists (select 1 from ritual_systems x where x.ritual_id = t.id and x.system_category_id = any (adds))
           or (t.seeded_from = 'brainstorm' and t.filter = 'workshop_board' and 'brainstorm' = any (want) and not ('brainstorm' = any (r.addons))))
        union select jsonb_array_elements_text(made_new)) n),
    'kept', (select coalesce(json_agg(n.name order by n.name), '[]') from (
        select t.name from rituals t
         where t.org_id = o and not t.archived and exists (select 1 from ritual_systems x where x.ritual_id = t.id and x.system_category_id = any (adds))
        union select jsonb_array_elements_text(made_kept)) n),
    'hidden_systems', (select coalesce(json_agg(s.name order by s.position, s.name), '[]') from system_categories s where s.id = any (hides)),
    'hidden_rituals', (select coalesce(json_agg(t.name order by t.name), '[]') from rituals t
             where t.org_id = o and not t.archived and ((cardinality(hides) > 0 and ritual_goes(t.id, held || hides))
               or (t.seeded_from = 'brainstorm' and t.filter = 'workshop_board' and 'brainstorm' = any (r.addons) and not ('brainstorm' = any (want))))),
    'paused', (select coalesce(json_agg(h.name order by h.name), '[]') from rhythms h
             where h.org_id = o and h.system_category_id = any (hides) and h.paused_at is null and not h.archived));
end $$;
revoke execute on function rollout_preview(uuid, int, text[]) from public, anon;
grant execute on function rollout_preview(uuid, int, text[]) to authenticated;
