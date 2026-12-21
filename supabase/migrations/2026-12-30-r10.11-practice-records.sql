-- R10.11: systems and rhythms are records with the same social parts as a
-- ritual (comments, reactions, follows), so their pages share the item
-- layout. A withdrawn proposal goes back into the thread as its author's comment.

do $$
declare t text; c text;
begin
  foreach t in array array['record_comments', 'record_reactions', 'record_follows'] loop
    c := t || '_kind_check';
    execute format('alter table %I drop constraint if exists %I', t, c);
    execute format('alter table %I add constraint %I check (kind in (''item'', ''iteration'', ''story'', ''recognition'', ''award'', ''behavior'', ''ritual'', ''theme'', ''measure'', ''system'', ''rhythm''))', t, c);
  end loop;
end $$;

CREATE OR REPLACE FUNCTION public.record_org(p_kind text, p_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select case p_kind
    when 'item' then (select org_id from items where id = p_id)
    when 'iteration' then (select org_id from iterations where id = p_id)
    when 'story' then (select org_id from stories where id = p_id)
    when 'recognition' then (select org_id from recognitions where id = p_id)
    when 'award' then (select org_id from award_grants where id = p_id)
    when 'behavior' then (select org_id from behaviors where id = p_id)
    when 'ritual' then (select org_id from rituals where id = p_id)
    when 'theme' then (select org_id from themes where id = p_id)
    when 'measure' then (select org_id from measures where id = p_id)
    when 'system' then (select org_id from system_categories where id = p_id)
    when 'rhythm' then (select org_id from rhythms where id = p_id)
  end $function$;

-- record_label and get_record: the two new kinds, patched into the live definitions.
do $$
declare d text;
begin
  d := replace(pg_get_functiondef('record_label(text,uuid)'::regprocedure), E'\r', '');
  if position('''system''' in d) = 0 then
    d := replace(d, $x$  elsif p_kind = 'measure' then
    select jsonb_build_object('kind', 'measure'$x$, $x$  elsif p_kind = 'system' then
    select jsonb_build_object('kind', 'system', 'id', s.id, 'title', s.name, 'archived', s.archived, 'by', s.created_by) into o from system_categories s where s.id = p_id;
  elsif p_kind = 'rhythm' then
    select jsonb_build_object('kind', 'rhythm', 'id', r.id, 'title', r.name, 'date', r.created_at, 'archived', r.archived, 'by', coalesce(r.facilitator_id, r.created_by)) into o from rhythms r where r.id = p_id;
  elsif p_kind = 'measure' then
    select jsonb_build_object('kind', 'measure'$x$);
    if position('''system''' in d) = 0 then raise exception 'record_label patch did not apply'; end if;
    execute d;
  end if;

  d := replace(pg_get_functiondef('get_record(text,uuid)'::regprocedure), E'\r', '');
  if position('from system_categories x' in d) = 0 then
    d := replace(d, $x$  elsif p_kind = 'measure' then select to_jsonb(x) into r from measures x where x.id = p_id;$x$,
      $x$  elsif p_kind = 'measure' then select to_jsonb(x) into r from measures x where x.id = p_id;
  elsif p_kind = 'system' then select to_jsonb(x) into r from system_categories x where x.id = p_id;
  elsif p_kind = 'rhythm' then select to_jsonb(x) into r from rhythms x where x.id = p_id;$x$);
    d := replace(d, $x$  end if;

  -- Ties shared by every kind$x$, $x$  elsif p_kind = 'system' then
    title := r ->> 'name'; body := r ->> 'description';
    status := case when (r ->> 'archived')::boolean then 'archived' end;
    if r ->> 'created_by' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'created_by', 'name', member_name(org, (r ->> 'created_by')::uuid), 'role', 'added'); end if;
    bids := array(select distinct br.behavior_id from ritual_systems rs join behavior_rituals br on br.ritual_id = rs.ritual_id where rs.system_category_id = p_id);
    select coalesce(jsonb_agg(l order by l ->> 'title'), '[]') into to_ from (select record_label('rhythm', y.id) l from rhythms y where y.system_category_id = p_id and not y.archived) z where l is not null;
  elsif p_kind = 'rhythm' then
    title := r ->> 'name'; at := (r ->> 'created_at')::timestamptz;
    status := case when (r ->> 'archived')::boolean then 'archived' when r ->> 'paused_at' is not null then 'paused' end;
    if r ->> 'facilitator_id' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'facilitator_id', 'name', member_name(org, (r ->> 'facilitator_id')::uuid), 'role', 'owner'); end if;
    if r ->> 'system_category_id' is not null then from_ := coalesce((select jsonb_agg(l) from (select record_label('system', (r ->> 'system_category_id')::uuid) l) z where l is not null), '[]'); end if;
  end if;

  -- Ties shared by every kind$x$);
    if position('from system_categories x' in d) = 0 or position('''paused''' in d) = 0 then raise exception 'get_record patch did not apply'; end if;
    execute d;
  end if;
end $$;

-- Withdrawing a proposal puts its words back in the thread as its author's comment.
CREATE OR REPLACE FUNCTION public.withdraw_proposal(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p proposals;
begin
  update proposals set state = 'withdrawn' where id = p_id and user_id = auth.uid() and state = 'open' returning * into p;
  if p.id is null then return; end if;
  insert into record_comments (org_id, kind, record_id, user_id, body, via)
  values (p.org_id, p.kind, p.record_id, p.user_id, left(p.body, 8000), 'portal');
end $function$;
