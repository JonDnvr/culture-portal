-- R11.8.1: an edited example is no longer an example, drafts can be finished together, and values are records of
-- their own, with the same thread as everything else and proposals to change them.
-- Additive. No new foreign keys.

-- ------------------------------------------------------------ an edit makes it yours

-- Changing the wording of an example behavior or value clears its tag, however the change is made. While an
-- organization still has example content, any wording field counts, so Clear example content never deletes
-- someone's work. After that the tag means Draft, and only the title and description make a behavior final.
-- Archiving, restoring, numbering and tagging with values or Cs are not changes of wording.
create or replace function edited_is_not_example() returns trigger
language plpgsql set search_path = public as $$
declare o jsonb := to_jsonb(old); n jsonb := to_jsonb(new); f text;
begin
  if not (old.is_example and new.is_example) then return new; end if;
  foreach f in array tg_argv loop
    continue when tg_table_name = 'behaviors' and f not in ('title', 'description')
      and not coalesce((select has_example_content from organizations where id = (n ->> 'org_id')::uuid), false);
    if coalesce(nullif(o -> f, 'null'::jsonb), '""'::jsonb) is distinct from coalesce(nullif(n -> f, 'null'::jsonb), '""'::jsonb)
       and not (coalesce(o ->> f, '') in ('', '[]', '{}') and coalesce(n ->> f, '') in ('', '[]', '{}')) then
      new.is_example := false;
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists edited_is_not_example on behaviors;
create trigger edited_is_not_example before update on behaviors for each row execute function
  edited_is_not_example('title', 'description', 'quick_tip', 'coaching_tips', 'teaching_points', 'questions', 'failure_state', 'hard_rule');
drop trigger if exists edited_is_not_example on values_;
create trigger edited_is_not_example before update on values_ for each row execute function edited_is_not_example('name', 'description');

-- Examples people had already rewritten, only where an organization still has example content.
-- Behaviors: history shows a person changed the title or description.
update behaviors b set is_example = false
  from organizations o
 where o.id = b.org_id and o.has_example_content and b.is_example
   and exists (select 1 from record_events e where e.kind = 'behavior' and e.record_id = b.id and e.field in ('title', 'description') and e.by is not null);
-- Values keep no history, so they are compared with what signup seeds, now or before ("Trust" was the first of them).
update values_ v set is_example = false
  from organizations o
 where o.id = v.org_id and o.has_example_content and v.is_example
   and (v.name, coalesce(v.description, '')) not in (
     ('Challenge', 'Hold a high bar, and push each other to reach it.'),
     ('Candor', 'Say the hard thing early, to the person who can act on it.'),
     ('Care', 'Full attention, real regard, and a team that is good to be on.'),
     ('Trust', 'What is said here is safe here, and what is promised here happens.'));

-- ------------------------------------------------------------ finishing drafts

-- Every remaining Draft tag at once. Not while the organization still has example content.
create or replace function finish_drafts(p_org uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b int; v int;
begin
  if not can_edit(p_org) then raise exception 'Only an admin or champion can finish drafts.'; end if;
  if (select has_example_content from organizations where id = p_org) then raise exception 'Clear the example content first.'; end if;
  update behaviors set is_example = false where org_id = p_org and is_example;
  get diagnostics b = row_count;
  update values_ set is_example = false where org_id = p_org and is_example;
  get diagnostics v = row_count;
  return jsonb_build_object('behaviors', b, 'values', v);
end $$;

create or replace function make_final(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  o := record_org(p_kind, p_id);
  if p_kind not in ('behavior', 'value') or o is null or not can_edit(o) then raise exception 'You cannot do that.'; end if;
  if (select has_example_content from organizations where id = o) then raise exception 'Clear the example content first.'; end if;
  if p_kind = 'behavior' then update behaviors set is_example = false where id = p_id;
  else update values_ set is_example = false where id = p_id; end if;
end $$;

revoke all on function finish_drafts(uuid), make_final(text, uuid) from public, anon;
grant execute on function finish_drafts(uuid), make_final(text, uuid) to authenticated;

-- ------------------------------------------------------------ values as records

do $$
declare t text;
begin
  foreach t in array array['record_comments', 'record_reactions', 'record_follows'] loop
    execute format('alter table %I drop constraint if exists %I', t, t || '_kind_check');
    execute format('alter table %I add constraint %I check (kind in (''item'', ''iteration'', ''story'', ''recognition'', ''award'', ''behavior'', ''ritual'', ''theme'', ''measure'', ''system'', ''rhythm'', ''team'', ''value''))', t, t || '_kind_check');
  end loop;
end $$;
alter table proposals drop constraint if exists proposals_kind_check;
alter table proposals add constraint proposals_kind_check check (kind in ('item', 'behavior', 'ritual', 'theme', 'measure', 'system', 'rhythm', 'value'));

-- Old wording stays in History.
drop trigger if exists log_value on values_;
create trigger log_value after insert or update on values_ for each row execute function log_record_event('value', 'name', 'description');

-- A round can be about a value. No foreign key: the column only has to name it.
alter table iterations add column if not exists about_value_id uuid;
do $$
begin
  if (select generation_expression from information_schema.columns where table_schema = 'public' and table_name = 'iterations' and column_name = 'about_id') not like '%about_value_id%' then
    -- The two computed columns learn the new one where they are: nothing is dropped.
    alter table iterations alter column about_id set expression as
      (coalesce(about_item_id, about_theme_id, about_measure_id, about_behavior_id, about_ritual_id, about_system_id, about_rhythm_id, about_value_id));
    alter table iterations alter column about_kind set expression as
      (case when about_item_id is not null then 'item' when about_theme_id is not null then 'theme' when about_measure_id is not null then 'measure'
            when about_behavior_id is not null then 'behavior' when about_ritual_id is not null then 'ritual'
            when about_system_id is not null then 'system' when about_rhythm_id is not null then 'rhythm'
            when about_value_id is not null then 'value' end);
  end if;
end $$;

do $$
declare d text;
  function_ text;
begin
  d := replace(pg_get_functiondef('record_org(text,uuid)'::regprocedure), E'\r', '');
  if position('''value''' in d) = 0 then
    d := replace(d, $x$    when 'team' then (select org_id from teams where id = p_id)$x$,
      $x$    when 'team' then (select org_id from teams where id = p_id)
    when 'value' then (select org_id from values_ where id = p_id)$x$);
    if position('''value''' in d) = 0 then raise exception 'record_org patch did not apply'; end if;
    execute d;
  end if;

  d := replace(pg_get_functiondef('record_label(text,uuid)'::regprocedure), E'\r', '');
  if position('from values_ va' in d) = 0 then
    d := replace(d, $x$  elsif p_kind = 'measure' then
    select jsonb_build_object('kind', 'measure'$x$, $x$  elsif p_kind = 'value' then
    select jsonb_build_object('kind', 'value', 'id', va.id, 'title', va.name) into o from values_ va where va.id = p_id;
  elsif p_kind = 'measure' then
    select jsonb_build_object('kind', 'measure'$x$);
    if position('from values_ va' in d) = 0 then raise exception 'record_label patch did not apply'; end if;
    execute d;
  end if;

  d := replace(pg_get_functiondef('get_record(text,uuid)'::regprocedure), E'\r', '');
  if position('from values_ x' in d) = 0 then
    d := replace(d, $x$  elsif p_kind = 'team' then select to_jsonb(x) into r from teams x where x.id = p_id;$x$,
      $x$  elsif p_kind = 'team' then select to_jsonb(x) into r from teams x where x.id = p_id;
  elsif p_kind = 'value' then select to_jsonb(x) into r from values_ x where x.id = p_id;$x$);
    d := replace(d, $x$  -- Ties shared by every kind$x$, $x$  if p_kind = 'value' then
    title := r ->> 'name'; body := r ->> 'description';
  end if;

  -- Ties shared by every kind$x$);
    if position('from values_ x' in d) = 0 or position('p_kind = ''value'' then' in d) = 0 then raise exception 'get_record patch did not apply'; end if;
    execute d;
  end if;

  d := replace(pg_get_functiondef('promote_comment(uuid)'::regprocedure), E'\r', '');
  if position('''value''' in d) = 0 then
    d := replace(d, $x$'system', 'rhythm') then raise exception 'Proposals do not fit here.'$x$, $x$'system', 'rhythm', 'value') then raise exception 'Proposals do not fit here.'$x$);
    if position('''value''' in d) = 0 then raise exception 'promote_comment patch did not apply'; end if;
    execute d;
  end if;

  d := replace(pg_get_functiondef('round_about_ok()'::regprocedure), E'\r', '');
  if position('about_value_id' in d) = 0 then
    d := replace(d, $x$when new.about_rhythm_id is not null then 'rhythm' end;$x$, $x$when new.about_rhythm_id is not null then 'rhythm'
            when new.about_value_id is not null then 'value' end;$x$);
    d := replace(d, $x$new.about_system_id, new.about_rhythm_id);$x$, $x$new.about_system_id, new.about_rhythm_id, new.about_value_id);$x$);
    if (length(d) - length(replace(d, 'about_value_id', ''))) / length('about_value_id') <> 2 then raise exception 'round_about_ok patch did not apply'; end if;
    execute d;
  end if;
end $$;

drop trigger if exists round_about_ok on iterations;
create trigger round_about_ok before insert or update of live_invites, status, about_behavior_id, about_ritual_id, about_system_id, about_rhythm_id, about_value_id
  on iterations for each row execute function round_about_ok();

-- ------------------------------------------------------------ proposals on values

-- A change to the value, or a new value proposed from its page or from Home.
alter table proposals drop constraint if exists proposals_type_check;
alter table proposals add constraint proposals_type_check check (type in ('solution', 'new_behavior', 'change', 'new_value'));

create or replace function proposals_type_ok() returns trigger
language plpgsql set search_path = public as $$
begin
  if (new.kind in ('item', 'theme', 'measure') and new.type <> 'solution') or (new.kind = 'behavior' and new.type not in ('new_behavior', 'change'))
     or (new.kind in ('ritual', 'system', 'rhythm') and new.type <> 'change') or (new.kind = 'value' and new.type not in ('new_value', 'change')) then
    raise exception 'That kind of proposal does not fit here.';
  end if;
  return new;
end $$;

create or replace function notify_proposal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text)
  select new.org_id, f.user_id, 'activity', new.kind, new.record_id, new.user_id,
         case when new.type = 'new_value' then 'Proposed a new value: ' else 'Proposed: ' end || coalesce(new.short, '')
    from record_follows f
   where f.org_id = new.org_id and f.kind = new.kind and f.record_id = new.record_id and f.user_id <> new.user_id;
  return new;
end $$;

-- Adopting applies at once, in the words the admin settles on: a change rewrites the value, a new value is
-- added last and leaves the one it was proposed on alone.
create or replace function adopt_value_proposal(p_id uuid, p_name text, p_description text, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p proposals; v values_; c text := nullif(btrim(coalesce(p_comment, '')), '');
  nm text := nullif(btrim(coalesce(p_name, '')), ''); ds text := nullif(btrim(coalesce(p_description, '')), ''); nid uuid;
begin
  select * into p from proposals where id = p_id;
  if p.id is null or p.kind <> 'value' or not is_member(p.org_id) then raise exception 'You cannot adopt that.'; end if;
  if not can_edit(p.org_id) then raise exception 'Only an admin or champion can adopt a proposal.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is already closed.'; end if;
  if nm is null then raise exception 'Give the value a name.'; end if;
  select * into v from values_ where id = p.record_id;
  if v.id is null then raise exception 'That value is no longer here.'; end if;
  if exists (select 1 from values_ x where x.org_id = v.org_id and lower(btrim(x.name)) = lower(nm)
              and (p.type = 'new_value' or x.id <> v.id)) then
    raise exception 'There is already a value called %.', nm;
  end if;
  if p.type = 'new_value' then
    -- A draft, so the group can keep refining it. With example content still there, untagged: it would read
    -- "Example", and clearing the examples would delete it.
    insert into values_ (org_id, name, description, position, is_example)
    values (v.org_id, nm, ds, (select coalesce(max(position), 0) + 1 from values_ where org_id = v.org_id),
            not coalesce((select has_example_content from organizations where id = v.org_id), false))
    returning id into nid;
    update proposals set result_kind = 'value', result_id = nid where id = p.id;
    insert into record_follows (org_id, kind, record_id, user_id) values (v.org_id, 'value', nid, p.user_id) on conflict do nothing;
  else
    update values_ set name = nm, description = ds where id = v.id;
  end if;
  update proposals set state = 'chosen', chosen_by = auth.uid(), chosen_at = now(), chosen_comment = c where id = p.id;
  insert into record_events (org_id, kind, record_id, field, to_val, via, by) values (v.org_id, 'value', v.id, 'adopted', p.short, 'portal', auth.uid());
  insert into record_follows (org_id, kind, record_id, user_id) values (v.org_id, 'value', v.id, auth.uid()) on conflict do nothing;
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (v.org_id, 'value', v.id, auth.uid(), 'Adopted "' || p.short || '"' || case when p.type = 'new_value' then ' as a new value, ' || nm else '' end || '.' || coalesce(' ' || c, ''));
  return jsonb_build_object('value_id', nid, 'run_id', close_round(v.id));
end $$;
revoke all on function adopt_value_proposal(uuid, text, text, text) from public, anon;
grant execute on function adopt_value_proposal(uuid, text, text, text) to authenticated;

notify pgrst, 'reload schema';
