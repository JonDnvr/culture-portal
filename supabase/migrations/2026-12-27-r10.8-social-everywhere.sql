-- R10.8: the same social parts on every record. Themes and measures take
-- comments, reactions and follows; record_counts covers every kind and adds
-- followers, a behavior's stories and recognitions (seen in action), and the
-- issues a session raised. Session attendees follow the session.

do $$
declare t text; c text;
begin
  foreach t in array array['record_comments', 'record_reactions', 'record_follows'] loop
    c := t || '_kind_check';
    execute format('alter table %I drop constraint if exists %I', t, c);
    execute format('alter table %I add constraint %I check (kind in (''item'', ''iteration'', ''story'', ''recognition'', ''award'', ''behavior'', ''ritual'', ''theme'', ''measure''))', t, c);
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
  end $function$;

CREATE OR REPLACE FUNCTION public.record_label(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare o jsonb;
begin
  if p_kind = 'item' then
    select jsonb_build_object('kind', 'item', 'id', i.id, 'sub', i.kind, 'title', i.title, 'state', i.state, 'date', i.created_at, 'archived', i.archived, 'by', i.owner_id, 'draft', i.is_draft)
      into o from items i where i.id = p_id;
  elsif p_kind = 'iteration' then
    select jsonb_build_object('kind', 'iteration', 'id', t.id, 'title', coalesce(sc.name, ru.name, 'Session'), 'state', t.status, 'date', t.held_at, 'archived', t.archived, 'by', coalesce(t.run_by, t.recorded_by), 'draft', t.is_draft)
      into o from iterations t left join system_categories sc on sc.id = t.system_category_id left join rituals ru on ru.id = t.ritual_id where t.id = p_id;
  elsif p_kind = 'story' then
    select jsonb_build_object('kind', 'story', 'id', s.id, 'title', left(btrim(regexp_replace(regexp_replace(coalesce(s.body, ''), '<[^>]+>', ' ', 'g'), '\s+', ' ', 'g')), 90), 'date', s.created_at, 'archived', s.archived, 'by', s.author_id, 'draft', s.is_draft)
      into o from stories s where s.id = p_id;
  elsif p_kind = 'recognition' then
    select jsonb_build_object('kind', 'recognition', 'id', x.id, 'title', coalesce(nullif(x.title, ''), x.recipient), 'for', x.recipient, 'date', x.created_at, 'archived', x.archived, 'by', x.author_id, 'draft', x.is_draft)
      into o from recognitions x where x.id = p_id;
  elsif p_kind = 'award' then
    select jsonb_build_object('kind', 'award', 'id', g.id, 'title', aw.name, 'for', coalesce(g.recipient_name, tm.name), 'date', g.granted_at, 'archived', g.archived, 'by', g.granted_by, 'draft', g.is_draft)
      into o from award_grants g left join award_types aw on aw.id = g.award_type_id left join teams tm on tm.id = g.team_id where g.id = p_id;
  elsif p_kind = 'behavior' then
    select jsonb_build_object('kind', 'behavior', 'id', b.id, 'title', b.title, 'date', b.created_at, 'archived', b.archived, 'draft', b.is_draft) into o from behaviors b where b.id = p_id;
  elsif p_kind = 'ritual' then
    select jsonb_build_object('kind', 'ritual', 'id', r.id, 'title', r.name, 'date', r.created_at, 'archived', r.archived) into o from rituals r where r.id = p_id;
  elsif p_kind = 'theme' then
    select jsonb_build_object('kind', 'theme', 'id', t.id, 'title', t.title, 'date', t.created_at, 'archived', not t.active, 'by', t.owner_id) into o from themes t where t.id = p_id;
  elsif p_kind = 'measure' then
    select jsonb_build_object('kind', 'measure', 'id', m.id, 'title', m.name, 'date', m.created_at, 'archived', not m.active, 'by', m.owner_id) into o from measures m where m.id = p_id;
  end if;
  return o;
end $function$;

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
    'round', case when p_kind = 'item' then round_state(p_id) end,
    'seen', case when p_kind = 'behavior' then coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'user_id', c.user_id, 'name', member_name(org, c.user_id), 'body', c.body, 'at', c.created_at,
        'kind', c.kind, 'record_id', c.record_id, 'title', (record_label(c.kind, c.record_id) ->> 'title')) order by c.created_at desc)
      from record_comments c where p_id = any(c.behavior_ids) and c.org_id = org), '[]') end,
    'changes', case when p_kind = 'ritual' and can_edit(org) then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', coalesce(x.cadence, 'Same cadence'), 'description', x.practice, 'cadence', x.cadence,
        'practice', x.practice, 'ritual_description', x.description, 'name', member_name(org, x.proposed_by), 'at', x.created_at)) from ritual_changes x where x.ritual_id = p_id), '[]')
      when p_kind = 'behavior' and can_edit(org) then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'description', x.description,
        'name', member_name(org, x.proposed_by), 'at', x.created_at)) from behavior_changes x where x.behavior_id = p_id), '[]') end,
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'field', h.field, 'from_val', h.from_val, 'to_val', h.to_val, 'via', h.via, 'by', h.by, 'name', member_name(org, h.by), 'at', h.at, 'change_id', h.change_id) order by h.at desc)
      from (select * from record_history where kind = p_kind and record_id = p_id order by at desc limit 100) h), '[]'));
end $function$;

CREATE OR REPLACE FUNCTION public.record_counts(p_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_member(p_org) then return '{}'::jsonb; end if;
  return coalesce((
    with c as (select record_id id, count(*) n, max(created_at) filter (where user_id <> auth.uid()) last from record_comments where org_id = p_org group by record_id),
         r as (select record_id id, count(*) n, max(created_at) filter (where user_id <> auth.uid()) last from record_reactions where org_id = p_org group by record_id),
         p as (select record_id id, count(*) filter (where state = 'open') n, max(created_at) filter (where user_id <> auth.uid()) last from proposals where org_id = p_org group by record_id),
         s as (select b id, count(*) n from record_comments cc, unnest(cc.behavior_ids) b where cc.org_id = p_org and cc.created_at > now() - interval '30 days' group by b),
         f as (select record_id id from record_follows where org_id = p_org and user_id = auth.uid()),
         fc as (select record_id id, count(*) n from record_follows where org_id = p_org group by record_id),
         st as (select behavior_id id, count(*) n from stories where org_id = p_org and behavior_id is not null and not coalesce(is_draft, false) and not coalesce(archived, false) group by behavior_id),
         rg as (select behavior_id id, count(*) n from recognitions where org_id = p_org and behavior_id is not null and not coalesce(is_draft, false) and not coalesce(archived, false) group by behavior_id),
         ri as (select source_iteration_id id, count(*) n from items where org_id = p_org and source_iteration_id is not null and kind = 'issue' group by source_iteration_id),
         ids as (select id from c union select id from r union select id from p union select id from s union select id from fc union select id from st union select id from rg union select id from ri),
         rd as (select i.about_item_id id, coalesce(array_length(i.live_invites, 1), 0) m,
                  (select count(*) from unnest(i.live_invites) u where
                      exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = u)
                   or exists (select 1 from record_comments cm where cm.kind = 'item' and cm.record_id = i.about_item_id and cm.user_id = u and cm.created_at >= i.started_at)
                   or exists (select 1 from proposals q where q.kind = 'item' and q.record_id = i.about_item_id and q.user_id = u and q.created_at >= i.started_at)
                   or exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.record_id = i.about_item_id and v.user_id = u and v.created_at >= i.started_at)) n,
                  (auth.uid() = any(i.live_invites)) asked, i.async_until until_at,
                  (select count(*) from (select auth.uid() u) me where
                      exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = me.u)
                   or exists (select 1 from record_comments cm where cm.kind = 'item' and cm.record_id = i.about_item_id and cm.user_id = me.u and cm.created_at >= i.started_at)
                   or exists (select 1 from proposals q where q.kind = 'item' and q.record_id = i.about_item_id and q.user_id = me.u and q.created_at >= i.started_at)
                   or exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.record_id = i.about_item_id and v.user_id = me.u and v.created_at >= i.started_at)) = 1 mine
                from iterations i where i.org_id = p_org and i.about_item_id is not null and i.status = 'open')
    select jsonb_object_agg(ids.id, jsonb_build_object(
      'comments', coalesce(c.n, 0), 'reactions', coalesce(r.n, 0), 'proposals', coalesce(p.n, 0), 'seen30', coalesce(s.n, 0),
      'followers', coalesce(fc.n, 0), 'stories', coalesce(st.n, 0), 'recognitions', coalesce(rg.n, 0), 'issues', coalesce(ri.n, 0),
      'last', greatest(c.last, r.last, p.last), 'following', exists (select 1 from f where f.id = ids.id),
      'round', case when rd.id is not null then jsonb_build_object('in', rd.n, 'of', rd.m, 'asked', rd.asked, 'mine', rd.mine, 'until', rd.until_at) end,
      'latest', (select jsonb_build_object('name', member_name(p_org, cm.user_id), 'body', left(cm.body, 160)) from record_comments cm where cm.record_id = ids.id and cm.parent_id is null order by cm.created_at desc limit 1),
      'newest_proposal', (select q.short from proposals q where q.record_id = ids.id and q.state = 'open' order by q.created_at desc limit 1),
      -- The proposal ahead on support, only where the caller may see the counts (the owner, or someone who has voted on it).
      'lead', (select q.short from proposals q
                 where q.record_id = ids.id and q.state = 'open'
                   and (can_choose(q.kind, q.record_id) or exists (select 1 from proposal_votes v2 where v2.proposal_id = q.id and v2.user_id = auth.uid()))
                 order by (select count(*) from proposal_votes v where v.proposal_id = q.id and v.vote = 'support') desc, q.created_at desc limit 1),
      'decided', (select q.short from proposals q where q.record_id = ids.id and q.state = 'chosen' limit 1)))
    from (select id from ids union select id from rd) ids
    left join c on c.id = ids.id left join r on r.id = ids.id left join p on p.id = ids.id left join s on s.id = ids.id left join rd on rd.id = ids.id
    left join fc on fc.id = ids.id left join st on st.id = ids.id left join rg on rg.id = ids.id left join ri on ri.id = ids.id
  ), '{}'::jsonb);
end $function$;

grant execute on function get_record(text, uuid) to authenticated;
grant execute on function record_counts(uuid) to authenticated;

-- Everyone at a session follows it, so comments after the meeting reach them.
create or replace function follow_session_attendees() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into record_follows (org_id, kind, record_id, user_id)
  select new.org_id, 'iteration', new.id, u from unnest(coalesce(new.practiced_user_ids, '{}') || array_remove(array[coalesce(new.run_by, new.recorded_by)], null)) u
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists follow_session_attendees on iterations;
create trigger follow_session_attendees after insert or update of practiced_user_ids on iterations
  for each row execute function follow_session_attendees();
