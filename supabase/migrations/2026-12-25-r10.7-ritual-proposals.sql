-- R10.7: ritual proposals. A ritual takes comments, reactions, follows and
-- proposals like any record. A proposal is a change to its cadence or practice;
-- an admin adopts it into a draft change and publishes it.

do $$
declare t text; c text;
begin
  foreach t in array array['record_comments', 'record_reactions', 'record_follows'] loop
    c := t || '_kind_check';
    execute format('alter table %I drop constraint if exists %I', t, c);
    execute format('alter table %I add constraint %I check (kind in (''item'', ''iteration'', ''story'', ''recognition'', ''award'', ''behavior'', ''ritual''))', t, c);
  end loop;
  alter table proposals drop constraint if exists proposals_kind_check;
  alter table proposals add constraint proposals_kind_check check (kind in ('item', 'behavior', 'ritual'));
end $$;

create table if not exists ritual_changes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  ritual_id uuid not null references rituals (id) on delete cascade,
  cadence text,
  practice text,
  description text,
  proposal_id uuid references proposals (id) on delete set null,
  proposed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ritual_changes_on on ritual_changes (ritual_id);
alter table ritual_changes enable row level security;
drop policy if exists "editors see ritual changes" on ritual_changes;
create policy "editors see ritual changes" on ritual_changes for select using (can_edit(org_id));

create or replace function proposals_type_ok() returns trigger
language plpgsql set search_path = public as $$
begin
  if (new.kind = 'item' and new.type <> 'solution') or (new.kind = 'behavior' and new.type not in ('new_behavior', 'change'))
     or (new.kind = 'ritual' and new.type <> 'change') then
    raise exception 'That kind of proposal does not fit here.';
  end if;
  return new;
end $$;

-- Adopt a ritual proposal: a draft change (cadence, practice, description) that an admin publishes.
create or replace function adopt_ritual_proposal(p_id uuid, p_cadence text, p_practice text, p_description text, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p proposals; r rituals; cid uuid; c text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  select * into p from proposals where id = p_id;
  if p.id is null or p.kind <> 'ritual' or not is_member(p.org_id) then raise exception 'You cannot adopt that.'; end if;
  if not can_edit(p.org_id) then raise exception 'Only an admin or champion can adopt a proposal.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is already closed.'; end if;
  select * into r from rituals where id = p.record_id;
  insert into ritual_changes (org_id, ritual_id, cadence, practice, description, proposal_id, proposed_by)
  values (r.org_id, r.id, nullif(btrim(coalesce(p_cadence, '')), ''), nullif(btrim(coalesce(p_practice, '')), ''), nullif(btrim(coalesce(p_description, '')), ''), p.id, p.user_id) returning id into cid;
  update proposals set state = 'chosen', chosen_by = auth.uid(), chosen_at = now(), chosen_comment = c, result_kind = 'ritual_change', result_id = cid where id = p.id;
  insert into record_follows (org_id, kind, record_id, user_id) values (r.org_id, 'ritual', r.id, auth.uid()) on conflict do nothing;
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (r.org_id, 'ritual', r.id, auth.uid(), 'Adopted "' || p.short || '" as a change, waiting to be published.' || coalesce(' ' || c, ''));
  return jsonb_build_object('change_id', cid);
end $$;
grant execute on function adopt_ritual_proposal(uuid, text, text, text, text) to authenticated;

create or replace function publish_ritual_change(p_change uuid, p_discard boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare c ritual_changes;
begin
  select * into c from ritual_changes where id = p_change;
  if c.id is null or not can_edit(c.org_id) then raise exception 'You cannot publish that.'; end if;
  if not p_discard then
    update rituals set cadence = coalesce(c.cadence, cadence), practice = coalesce(c.practice, practice), description = coalesce(c.description, description) where id = c.ritual_id;
  end if;
  delete from ritual_changes where id = c.id;
end $$;
grant execute on function publish_ritual_change(uuid, boolean) to authenticated;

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
grant execute on function get_record(text, uuid) to authenticated;
