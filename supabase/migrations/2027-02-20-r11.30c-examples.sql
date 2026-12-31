-- R11.30: example behaviors and values go into the review like drafts, can be removed in one click, and after Finish
-- nothing about them says Example. The other examples are counted and removed only when asked. Organizations whose
-- review already finished are not changed. Runs after r11.30b. Safe to run twice.

create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if position(now_ in d) > 0 then return; end if;
  if position(was in d) = 0 then raise exception 'Nothing to change in %: %', fn, was; end if;
  execute replace(d, was, now_);
end $$;

-- A review holds everything that isn't archived, examples included.
select pg_temp.patch('review_content(uuid)', $a$ex := coalesce((select has_example_content from organizations where id = o), false)
    and exists (select 1 from behaviors where org_id = o and not coalesce(archived, false) and not coalesce(is_example, false));$a$,
  $a$ex := false;$a$);

-- From Finish on, a value or behavior still marked is a Draft: the organization no longer has example content.
select pg_temp.patch('review_finish(uuid)', $a$  update culture_reviews set finished_at = now(), finished_by = auth.uid(),$a$,
  $a$  update organizations set has_example_content = false where id = o and has_example_content;

  update culture_reviews set finished_at = now(), finished_by = auth.uid(),$a$);

-- Every example other than a behavior or value that can go without taking anything real with it. What is counted is
-- exactly what remove_other_examples deletes.
create or replace function examples_removable(o uuid)
returns table (kind text, id uuid) language sql stable security definer set search_path = public as $$
  select 'sessions', i.id from iterations i where i.org_id = o and i.is_example
     and not exists (select 1 from iterations c where c.parent_id = i.id and not coalesce(c.is_example, false))
  union all select 'recognition', x.id from recognitions x where x.org_id = o and x.is_example
  union all select 'stories', x.id from stories x where x.org_id = o and x.is_example
  union all select 'awards', x.id from award_grants x where x.org_id = o and x.is_example
  union all select 'items', x.id from items x where x.org_id = o and x.is_example
  union all select 'themes', t.id from themes t where t.org_id = o and t.is_example
     and not exists (select 1 from outcomes c where c.theme_id = t.id and not c.is_example)
  union all select 'award types', t.id from award_types t where t.org_id = o and t.is_example
     and not exists (select 1 from award_grants g where g.award_type_id = t.id and not g.is_example)
  union all select 'teams', t.id from teams t where t.org_id = o and t.is_example
     and not exists (select 1 from team_members m where m.team_id = t.id)
     and not exists (select 1 from award_grants g where g.team_id = t.id and not g.is_example)
  union all select 'rituals', r.id from rituals r where r.org_id = o and r.is_example
     and not exists (select 1 from iterations i where i.ritual_id = r.id and not coalesce(i.is_example, false))
  union all select 'systems', s.id from system_categories s where s.org_id = o and s.is_example
     and not exists (select 1 from iterations i where i.system_category_id = s.id and not coalesce(i.is_example, false))
     and not exists (select 1 from rhythms h where h.system_category_id = s.id);
$$;
revoke execute on function examples_removable(uuid) from public, anon, authenticated;

create or replace function example_leftovers(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(can_edit(o), false) or is_platform_admin()) then raise exception 'Only a champion or admin removes examples.'; end if;
  return (select coalesce(jsonb_object_agg(k, n), '{}') from (select r.kind k, count(*) n from examples_removable(o) r group by r.kind) x);
end $$;
revoke execute on function example_leftovers(uuid) from public, anon;
grant execute on function example_leftovers(uuid) to authenticated;

create or replace function remove_other_examples(o uuid)
returns int language plpgsql security definer set search_path = public as $$
declare k text; t text; ids uuid[]; n int := 0; m int;
begin
  if not (coalesce(can_edit(o), false) or is_platform_admin()) then raise exception 'Only a champion or admin removes examples.'; end if;
  -- History first, then what it hangs from.
  foreach k in array array['sessions', 'recognition', 'stories', 'awards', 'items', 'themes', 'award types', 'teams', 'rituals', 'systems'] loop
    t := case k when 'sessions' then 'iterations' when 'recognition' then 'recognitions' when 'awards' then 'award_grants'
      when 'award types' then 'award_types' when 'systems' then 'system_categories' else k end;
    ids := array(select r.id from examples_removable(o) r where r.kind = k);
    execute format('delete from %I where id = any ($1)', t) using ids;
    get diagnostics m = row_count;
    n := n + m;
  end loop;
  return n;
end $$;
revoke execute on function remove_other_examples(uuid) from public, anon;
grant execute on function remove_other_examples(uuid) to authenticated;

-- One click on one example behavior or value. With something real on it (a story, recognition, or a comment), it is
-- archived, so that stays; otherwise it is deleted.
create or replace function remove_example(p_kind text, p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare o uuid; ex boolean; kept boolean;
begin
  if p_kind = 'behavior' then select org_id, is_example into o, ex from behaviors where id = p_id;
  elsif p_kind = 'value' then select org_id, is_example into o, ex from values_ where id = p_id;
  end if;
  if o is null or not (coalesce(can_edit(o), false) or is_platform_admin()) then raise exception 'Only a champion or admin removes examples.'; end if;
  if not coalesce(ex, false) or not coalesce((select has_example_content from organizations where id = o), false) then
    raise exception 'That isn''t an example.';
  end if;
  kept := exists (select 1 from record_comments c where c.kind = p_kind and c.record_id = p_id)
    or (p_kind = 'behavior' and (exists (select 1 from stories s where s.behavior_id = p_id and not coalesce(s.is_example, false))
      or exists (select 1 from recognitions r where r.behavior_id = p_id and not coalesce(r.is_example, false))));
  if p_kind = 'behavior' then
    if kept then update behaviors set archived = true where id = p_id; else delete from behaviors where id = p_id; end if;
  else
    if kept then update values_ set archived = true where id = p_id; else delete from values_ where id = p_id; end if;
  end if;
  -- The last one gone: nothing left to call an example.
  update organizations g set has_example_content = false where g.id = o
    and not exists (select 1 from behaviors b where b.org_id = o and b.is_example and not coalesce(b.archived, false))
    and not exists (select 1 from values_ v where v.org_id = o and v.is_example and not v.archived)
    and not exists (select 1 from examples_removable(o));
  return case when kept then 'archived' else 'removed' end;
end $$;
revoke execute on function remove_example(text, uuid) from public, anon;
grant execute on function remove_example(text, uuid) to authenticated;

notify pgrst, 'reload schema';
