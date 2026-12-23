-- R11.2 Start from a document or your own AI, and R11.4 Values where you work.
--
-- A decision carries the values that guided it. Behaviors taken from a document
-- (or from the org's own AI) are saved as drafts with the words they came from;
-- changes to behaviors you already have wait to be published, like an adopted
-- proposal, and can carry any of the behavior's fields.

alter table items add column if not exists value_ids uuid[] not null default '{}';
alter table behaviors add column if not exists draft_source text;
alter table behavior_changes add column if not exists fields jsonb;
alter table behavior_changes add column if not exists source text;

insert into ai_models (job, provider, model)
select 'import', provider, model from ai_models where job = 'coach'
on conflict (job) do nothing;

-- Save what a person kept on the review screen. New ones are drafts; changes
-- wait on the behavior. Nobody but admins and champions sees either.
create or replace function save_imported_behaviors(p_org uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; f jsonb; bid uuid; n int; b behaviors; made int := 0; changed int := 0;
begin
  if not can_edit(p_org) then raise exception 'Only a champion or admin can add behaviors.'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 200 then raise exception 'Save up to 200 at a time.'; end if;
  perform pg_advisory_xact_lock(hashtext('behaviors-' || p_org));
  select coalesce(max(number), 0) into n from behaviors where org_id = p_org;
  for x in select * from jsonb_array_elements(p_rows) loop
    f := coalesce(x -> 'fields', '{}');
    if x ->> 'behavior_id' is null then
      if nullif(trim(f ->> 'title'), '') is null or nullif(trim(f ->> 'description'), '') is null then
        raise exception 'Each new one needs a title and a description.';
      end if;
      n := n + 1;
      insert into behaviors (org_id, number, title, description, quick_tip, coaching_tips, teaching_points, questions, failure_state, hard_rule, is_draft, draft_source)
      values (p_org, n, trim(f ->> 'title'), trim(f ->> 'description'), nullif(f ->> 'quick_tip', ''),
        array(select jsonb_array_elements_text(coalesce(f -> 'coaching_tips', '[]'))),
        array(select jsonb_array_elements_text(coalesce(f -> 'teaching_points', '[]'))),
        array(select jsonb_array_elements_text(coalesce(f -> 'questions', '[]'))),
        nullif(f ->> 'failure_state', ''), nullif(f ->> 'hard_rule', ''), true, left(nullif(x ->> 'source', ''), 600))
      returning id into bid;
      insert into behavior_values (behavior_id, value_id)
        select distinct bid, v.id from values_ v where v.org_id = p_org and v.id::text in (select jsonb_array_elements_text(coalesce(f -> 'value_ids', '[]')));
      insert into behavior_categories (behavior_id, category)
        select distinct bid, c.name from categories c where c.name in (select jsonb_array_elements_text(coalesce(f -> 'categories', '[]')));
      made := made + 1;
    else
      select * into b from behaviors where id = (x ->> 'behavior_id')::uuid and org_id = p_org;
      if b.id is null then raise exception 'One of those is not a behavior here.'; end if;
      insert into behavior_changes (org_id, behavior_id, title, description, proposed_by, fields, source)
      values (p_org, b.id, coalesce(nullif(trim(f ->> 'title'), ''), b.title), coalesce(nullif(trim(f ->> 'description'), ''), b.description),
        auth.uid(), f, left(nullif(x ->> 'source', ''), 600));
      changed := changed + 1;
    end if;
  end loop;
  return jsonb_build_object('added', made, 'changed', changed);
end $$;
revoke all on function save_imported_behaviors(uuid, jsonb) from public, anon;
grant execute on function save_imported_behaviors(uuid, jsonb) to authenticated;

-- Publishing a change applies every field it carries; one from a proposal is
-- still just its title and description.
create or replace function publish_behavior_change(p_change uuid, p_discard boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare c behavior_changes; f jsonb;
begin
  select * into c from behavior_changes where id = p_change;
  if c.id is null or not can_edit(c.org_id) then raise exception 'You cannot publish that.'; end if;
  if not p_discard then
    f := c.fields;
    if f is null then
      update behaviors set title = c.title, description = c.description where id = c.behavior_id;
    else
      update behaviors set
        title = coalesce(nullif(trim(f ->> 'title'), ''), title),
        description = coalesce(nullif(trim(f ->> 'description'), ''), description),
        quick_tip = case when f ? 'quick_tip' then nullif(f ->> 'quick_tip', '') else quick_tip end,
        failure_state = case when f ? 'failure_state' then nullif(f ->> 'failure_state', '') else failure_state end,
        hard_rule = case when f ? 'hard_rule' then nullif(f ->> 'hard_rule', '') else hard_rule end,
        coaching_tips = case when f ? 'coaching_tips' then array(select jsonb_array_elements_text(f -> 'coaching_tips')) else coaching_tips end,
        teaching_points = case when f ? 'teaching_points' then array(select jsonb_array_elements_text(f -> 'teaching_points')) else teaching_points end,
        questions = case when f ? 'questions' then array(select jsonb_array_elements_text(f -> 'questions')) else questions end
      where id = c.behavior_id;
      if f ? 'value_ids' then
        delete from behavior_values where behavior_id = c.behavior_id;
        insert into behavior_values (behavior_id, value_id)
          select distinct c.behavior_id, v.id from values_ v where v.org_id = c.org_id and v.id::text in (select jsonb_array_elements_text(f -> 'value_ids'));
      end if;
      if f ? 'categories' then
        delete from behavior_categories where behavior_id = c.behavior_id;
        insert into behavior_categories (behavior_id, category)
          select distinct c.behavior_id, k.name from categories k where k.name in (select jsonb_array_elements_text(f -> 'categories'));
      end if;
    end if;
  end if;
  delete from behavior_changes where id = c.id;
end $$;

-- One record, one shape: a decision's values, and what an imported change carries.
CREATE OR REPLACE FUNCTION public.get_record(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  r jsonb; org uuid; title text; status text; at timestamptz; body text;
  by_ jsonb := '[]'; for_ jsonb := '[]'; ties jsonb := '[]'; bids uuid[] := '{}'; vids uuid[] := '{}';
  from_ jsonb := '[]'; to_ jsonb := '[]'; tid uuid;
begin
  if p_kind = 'item' then select to_jsonb(x) into r from items x where x.id = p_id;
  elsif p_kind = 'iteration' then select to_jsonb(x) into r from iterations x where x.id = p_id;
  elsif p_kind = 'story' then select to_jsonb(x) into r from stories x where x.id = p_id;
  elsif p_kind = 'recognition' then select to_jsonb(x) into r from recognitions x where x.id = p_id;
  elsif p_kind = 'award' then select to_jsonb(x) into r from award_grants x where x.id = p_id;
  elsif p_kind = 'behavior' then select to_jsonb(x) into r from behaviors x where x.id = p_id;
  elsif p_kind = 'ritual' then select to_jsonb(x) into r from rituals x where x.id = p_id;
  elsif p_kind = 'theme' then select to_jsonb(x) into r from themes x where x.id = p_id;
  elsif p_kind = 'measure' then select to_jsonb(x) into r from measures x where x.id = p_id;
  elsif p_kind = 'system' then select to_jsonb(x) into r from system_categories x where x.id = p_id;
  elsif p_kind = 'rhythm' then select to_jsonb(x) into r from rhythms x where x.id = p_id;
  end if;
  if r is null then return null; end if;
  org := (r ->> 'org_id')::uuid;

  if p_kind = 'item' then
    title := r ->> 'title'; status := r ->> 'state'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'body';
    if r ->> 'owner_id' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'owner_id', 'name', member_name(org, (r ->> 'owner_id')::uuid), 'role', 'owner'); end if;
    if r ->> 'created_by' is not null and r ->> 'created_by' is distinct from r ->> 'owner_id' then
      by_ := by_ || jsonb_build_object('id', r ->> 'created_by', 'name', member_name(org, (r ->> 'created_by')::uuid), 'role', 'added'); end if;
    if r ->> 'requested_by' is not null then for_ := for_ || jsonb_build_object('kind', 'person', 'id', r ->> 'requested_by', 'name', member_name(org, (r ->> 'requested_by')::uuid), 'role', 'asked'); end if;
    bids := array(select jsonb_array_elements_text(coalesce(r -> 'behavior_ids', '[]'))::uuid);
    vids := array(select jsonb_array_elements_text(coalesce(r -> 'value_ids', '[]'))::uuid);
    select coalesce(jsonb_agg(l), '[]') into from_ from (
      select record_label('item', (r ->> 'parent_id')::uuid) l where r ->> 'parent_id' is not null
      union all select record_label('iteration', (r ->> 'source_iteration_id')::uuid) where r ->> 'source_iteration_id' is not null) z where l is not null;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (
      select record_label('item', i.id) l from items i where i.parent_id = p_id
      union all select record_label('iteration', t.id) from iterations t where t.about_item_id = p_id) z where l is not null;
    if r ->> 'parent_id' is not null then
      ties := ties || coalesce((select jsonb_build_object('kind', 'rock', 'id', i.id, 'name', i.title) from items i where i.id = (r ->> 'parent_id')::uuid and i.kind = 'rock'), '[]');
    end if;
    if r ->> 'measure_id' is not null then ties := ties || coalesce((select jsonb_build_object('kind', 'measure', 'id', m.id, 'name', m.name) from measures m where m.id = (r ->> 'measure_id')::uuid), '[]'); end if;
  elsif p_kind = 'iteration' then
    title := coalesce((select name from system_categories where id = (r ->> 'system_category_id')::uuid), (select name from rituals where id = (r ->> 'ritual_id')::uuid), 'Session');
    status := r ->> 'status'; at := (r ->> 'held_at')::timestamptz; body := r ->> 'notes';
    by_ := by_ || jsonb_build_object('id', coalesce(r ->> 'run_by', r ->> 'recorded_by'), 'name', member_name(org, coalesce(r ->> 'run_by', r ->> 'recorded_by')::uuid), 'role', 'ran');
    if (r ->> 'practiced_org')::boolean then for_ := for_ || jsonb_build_object('kind', 'org', 'id', org, 'name', (select name from organizations where id = org)); end if;
    for_ := for_ || coalesce((select jsonb_agg(jsonb_build_object('kind', 'team', 'id', tm.id, 'name', tm.name)) from teams tm where tm.id::text in (select jsonb_array_elements_text(coalesce(r -> 'practiced_team_ids', '[]')))), '[]');
    for_ := for_ || coalesce((select jsonb_agg(jsonb_build_object('kind', 'person', 'id', u, 'name', member_name(org, u::uuid), 'role', 'there')) from jsonb_array_elements_text(coalesce(r -> 'practiced_user_ids', '[]')) u), '[]');
    bids := array(select jsonb_array_elements_text(coalesce(r -> 'behavior_ids', '[]'))::uuid);
    select coalesce(jsonb_agg(l), '[]') into from_ from (
      select record_label('iteration', (r ->> 'parent_id')::uuid) l where r ->> 'parent_id' is not null
      union all select record_label('item', (r ->> 'about_item_id')::uuid) where r ->> 'about_item_id' is not null) z where l is not null;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (
      select record_label('item', i.id) l from items i where i.source_iteration_id = p_id
      union all select record_label('recognition', x.id) from recognitions x where x.from_id = p_id
      union all select record_label('story', s.id) from stories s where s.from_id = p_id
      union all select record_label('award', g.id) from award_grants g where g.from_id = p_id) z where l is not null;
    if r ->> 'about_measure_id' is not null then ties := ties || coalesce((select jsonb_build_object('kind', 'measure', 'id', m.id, 'name', m.name) from measures m where m.id = (r ->> 'about_measure_id')::uuid), '[]'); end if;
    if r ->> 'about_theme_id' is not null then ties := ties || coalesce((select jsonb_build_object('kind', 'theme', 'id', t.id, 'name', t.title) from themes t where t.id = (r ->> 'about_theme_id')::uuid), '[]'); end if;
  elsif p_kind = 'story' then
    title := 'Story'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'body';
    status := case when (r ->> 'is_draft')::boolean then 'draft' end;
    by_ := by_ || jsonb_build_object('id', r ->> 'author_id', 'name', coalesce(member_name(org, (r ->> 'author_id')::uuid), r ->> 'author_name'), 'role', 'wrote');
    if r ->> 'behavior_id' is not null then bids := array[(r ->> 'behavior_id')::uuid]; end if;
    if r ->> 'value_id' is not null then vids := array[(r ->> 'value_id')::uuid]; end if;
    if r ->> 'tie' in ('purpose', 'vision') then ties := ties || jsonb_build_object('kind', r ->> 'tie', 'id', org, 'name', initcap(r ->> 'tie')); end if;
    if r ->> 'from_id' is not null then from_ := coalesce((select jsonb_agg(l) from (select record_label(r ->> 'from_kind', (r ->> 'from_id')::uuid) l) z where l is not null), '[]'); end if;
  elsif p_kind = 'recognition' then
    title := coalesce(nullif(r ->> 'title', ''), 'Recognition'); at := (r ->> 'created_at')::timestamptz; body := r ->> 'body';
    status := case when (r ->> 'is_draft')::boolean then 'draft' end;
    by_ := by_ || jsonb_build_object('id', r ->> 'author_id', 'name', coalesce(member_name(org, (r ->> 'author_id')::uuid), r ->> 'author_name'), 'role', 'recognized');
    for_ := for_ || jsonb_build_object('kind', 'person', 'id', r ->> 'recipient_user_id', 'name', coalesce(member_name(org, (r ->> 'recipient_user_id')::uuid), r ->> 'recipient'), 'role', 'recognized');
    if r ->> 'behavior_id' is not null then bids := array[(r ->> 'behavior_id')::uuid]; end if;
    if r ->> 'from_id' is not null then from_ := coalesce((select jsonb_agg(l) from (select record_label(r ->> 'from_kind', (r ->> 'from_id')::uuid) l) z where l is not null), '[]'); end if;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (
      select record_label('award', g.id) l from award_grants g where g.from_id = p_id
      union all select record_label('story', s.id) from stories s where s.from_id = p_id) z where l is not null;
  elsif p_kind = 'behavior' then
    title := r ->> 'title'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'description';
    status := case when (r ->> 'archived')::boolean then 'archived' end;
    vids := array(select value_id from behavior_values where behavior_id = p_id);
  elsif p_kind = 'ritual' then
    title := r ->> 'name'; at := (r ->> 'created_at')::timestamptz; body := coalesce(nullif(r ->> 'practice', ''), r ->> 'description');
    status := case when (r ->> 'archived')::boolean then 'archived' end;
    bids := array(select behavior_id from behavior_rituals where ritual_id = p_id);
  elsif p_kind = 'award' then
    title := coalesce((select name from award_types where id = (r ->> 'award_type_id')::uuid), 'Award'); at := (r ->> 'granted_at')::timestamptz; body := r ->> 'citation';
    status := case when (r ->> 'is_draft')::boolean then 'draft' end;
    by_ := by_ || jsonb_build_object('id', r ->> 'granted_by', 'name', coalesce(member_name(org, (r ->> 'granted_by')::uuid), r ->> 'granted_by_name'), 'role', 'gave');
    if r ->> 'recipient_user_id' is not null or r ->> 'recipient_name' is not null then
      for_ := for_ || jsonb_build_object('kind', 'person', 'id', r ->> 'recipient_user_id', 'name', coalesce(member_name(org, (r ->> 'recipient_user_id')::uuid), r ->> 'recipient_name'), 'role', 'awarded'); end if;
    vids := array(select value_id from award_type_values where award_type_id = (r ->> 'award_type_id')::uuid);
    if r ->> 'from_id' is not null then from_ := coalesce((select jsonb_agg(l) from (select record_label(r ->> 'from_kind', (r ->> 'from_id')::uuid) l) z where l is not null), '[]'); end if;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (select record_label('story', s.id) l from stories s where s.from_id = p_id) z where l is not null;
  elsif p_kind = 'theme' then
    title := r ->> 'title'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'description';
    status := case when not coalesce((r ->> 'active')::boolean, true) then 'archived' end;
    if r ->> 'owner_id' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'owner_id', 'name', member_name(org, (r ->> 'owner_id')::uuid), 'role', 'owner'); end if;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (
      select record_label('item', i.id) l from items i where i.theme_id = p_id and i.kind in ('rock', 'goal', 'issue')
      union all select record_label('measure', m.id) from measures m where m.theme_id = p_id) z where l is not null;
    r := r - 'theme_id';
  elsif p_kind = 'measure' then
    title := r ->> 'name'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'note';
    status := case when not coalesce((r ->> 'active')::boolean, true) then 'archived' end;
    if r ->> 'owner_id' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'owner_id', 'name', member_name(org, (r ->> 'owner_id')::uuid), 'role', 'owner'); end if;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (
      select record_label('item', i.id) l from items i where i.measure_id = p_id) z where l is not null;
  elsif p_kind = 'system' then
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

  -- Ties shared by every kind: behaviors and their values, a theme, a team.
  vids := vids || array(select value_id from behavior_values where behavior_id = any(bids));
  ties := ties
    || coalesce((select jsonb_agg(jsonb_build_object('kind', 'value', 'id', v.id, 'name', v.name) order by v.position) from values_ v where v.id = any(vids)), '[]')
    || coalesce((select jsonb_agg(jsonb_build_object('kind', 'behavior', 'id', b.id, 'name', b.title, 'number', b.number) order by b.number) from behaviors b where b.id = any(bids)), '[]');
  if r ->> 'theme_id' is not null then ties := ties || coalesce((select jsonb_build_object('kind', 'theme', 'id', t.id, 'name', t.title) from themes t where t.id = (r ->> 'theme_id')::uuid), '[]'); end if;
  tid := (r ->> 'team_id')::uuid;
  if tid is not null then ties := ties || coalesce((select jsonb_build_object('kind', 'team', 'id', tm.id, 'name', tm.name) from teams tm where tm.id = tid), '[]'); end if;

  return jsonb_build_object(
    'kind', p_kind, 'id', p_id, 'org_id', org, 'title', title, 'status', status, 'date', at, 'body', body,
    'draft', coalesce((r ->> 'is_draft')::boolean, false), 'archived', coalesce((r ->> 'archived')::boolean, false),
    'by', by_, 'for', for_, 'ties', ties, 'led_from', from_, 'led_to', to_,
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'user_id', c.user_id, 'name', member_name(org, c.user_id), 'body', c.body, 'via', c.via, 'at', c.created_at, 'edited_at', c.edited_at,
        'parent_id', c.parent_id, 'behavior_ids', to_jsonb(c.behavior_ids), 'rx', reaction_summary(p_kind, p_id, c.id)) order by c.created_at)
      from record_comments c where c.kind = p_kind and c.record_id = p_id), '[]'),
    'rx', reaction_summary(p_kind, p_id, null),
    'followers', coalesce((select jsonb_agg(jsonb_build_object('user_id', f.user_id, 'name', member_name(org, f.user_id)) order by f.created_at) from record_follows f where f.kind = p_kind and f.record_id = p_id), '[]'),
    'following', exists (select 1 from record_follows f where f.kind = p_kind and f.record_id = p_id and f.user_id = auth.uid()),
    'proposals', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'type', x.type, 'body', x.body, 'short', x.short, 'user_id', x.user_id,
        'name', member_name(org, x.user_id), 'via', x.via, 'state', x.state, 'at', x.created_at, 'chosen_at', x.chosen_at, 'chosen_comment', x.chosen_comment,
        'result_kind', x.result_kind, 'result_id', x.result_id,
        'mine', (select v.vote from proposal_votes v where v.proposal_id = x.id and v.user_id = auth.uid()),
        'change_mind', (select v.change_mind from proposal_votes v where v.proposal_id = x.id and v.user_id = auth.uid()),
        'totals', proposal_totals(x.id)) order by (x.state = 'chosen') desc, x.created_at desc)
      from proposals x where x.kind = p_kind and x.record_id = p_id), '[]'),
    'can_choose', can_choose(p_kind, p_id),
    'round', round_state(p_id),
    'seen', case when p_kind = 'behavior' then coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'user_id', c.user_id, 'name', member_name(org, c.user_id), 'body', c.body, 'at', c.created_at,
        'kind', c.kind, 'record_id', c.record_id, 'title', (record_label(c.kind, c.record_id) ->> 'title')) order by c.created_at desc)
      from record_comments c where p_id = any(c.behavior_ids) and c.org_id = org), '[]') end,
    'changes', case when p_kind = 'ritual' and can_edit(org) then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', coalesce(x.cadence, 'Same cadence'), 'description', x.practice, 'cadence', x.cadence,
        'practice', x.practice, 'ritual_description', x.description, 'name', member_name(org, x.proposed_by), 'at', x.created_at)) from ritual_changes x where x.ritual_id = p_id), '[]')
      when p_kind = 'behavior' and can_edit(org) then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'description', x.description,
        'fields', x.fields, 'source', x.source, 'name', member_name(org, x.proposed_by), 'at', x.created_at)) from behavior_changes x where x.behavior_id = p_id), '[]')
      when p_kind in ('system', 'rhythm') and can_choose(p_kind, p_id) then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'description', x.body,
        'name', member_name(org, x.proposed_by), 'at', x.created_at)) from practice_changes x where x.kind = p_kind and x.record_id = p_id), '[]') end,
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'field', h.field, 'from_val', h.from_val, 'to_val', h.to_val, 'via', h.via, 'by', h.by, 'name', member_name(org, h.by), 'at', h.at, 'change_id', h.change_id) order by h.at desc)
      from (select * from record_history where kind = p_kind and record_id = p_id order by at desc limit 100) h), '[]'));
end $function$;

-- What is tied to a value includes the decisions it guided.
CREATE OR REPLACE FUNCTION public.records_tied(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with b as (
    select p_id as id where p_kind = 'behavior'
    union select behavior_id from behavior_values where p_kind = 'value' and value_id = p_id
  ), bs as (select coalesce(array_agg(id), '{}') ids from b),
  hits (kind, id) as (
    select 'story', s.id from stories s, bs where s.behavior_id = any(bs.ids) or (p_kind = 'value' and s.value_id = p_id) or (p_kind = 'theme' and s.theme_id = p_id)
    union all select 'recognition', x.id from recognitions x, bs where x.behavior_id = any(bs.ids)
    union all select 'item', i.id from items i, bs where i.behavior_ids && bs.ids or (p_kind = 'value' and p_id = any(i.value_ids)) or (p_kind = 'team' and i.team_id = p_id) or (p_kind = 'theme' and i.theme_id = p_id)
      or (p_kind = 'measure' and i.measure_id = p_id) or (p_kind = 'rock' and i.parent_id = p_id)
    union all select 'iteration', t.id from iterations t, bs where t.parent_id is null and t.status is distinct from 'live'
      and (t.behavior_ids && bs.ids or (p_kind = 'team' and (t.team_id = p_id or p_id = any(t.practiced_team_ids)))
        or (p_kind = 'theme' and t.about_theme_id = p_id) or (p_kind = 'measure' and t.about_measure_id = p_id) or (p_kind = 'rock' and t.about_item_id = p_id))
    union all select 'award', g.id from award_grants g where (p_kind = 'team' and g.team_id = p_id)
      or (p_kind = 'value' and g.award_type_id in (select award_type_id from award_type_values where value_id = p_id))
  )
  select coalesce(jsonb_agg(l order by l ->> 'date' desc), '[]') from (
    select record_label(kind, id) l from hits
  ) z where l is not null and not coalesce((l ->> 'archived')::boolean, false) and not coalesce((l ->> 'draft')::boolean, false)
$function$;
