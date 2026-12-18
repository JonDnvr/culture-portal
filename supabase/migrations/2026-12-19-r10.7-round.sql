-- R10.7 Threads, phase 3: Decide Async on the thread.
-- The round lives on the item: comments, proposals and votes by the people asked
-- count as their input, and close the round's all-in check as an answer did.

-- Whatever an invited person writes on the item during a round is also their
-- answer on the run, so the existing all-in notice, summary and decided email
-- keep working. A vote stores a neutral line: which way it went stays private.
create or replace function round_input(p_org uuid, p_item uuid, p_user uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into session_answers (iteration_id, ritual_id, user_id, answer, via)
  select i.id, i.ritual_id, p_user, left(p_text, 4000), coalesce(nullif(current_setting('cp.via', true), ''), 'portal')
    from iterations i where i.about_item_id = p_item and i.org_id = p_org and i.status = 'open' and p_user = any(i.live_invites)
  on conflict do nothing;
end $$;

create or replace function round_from_comment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'item' then perform round_input(new.org_id, new.record_id, new.user_id, new.body); end if;
  return new;
end $$;
drop trigger if exists round_from_comment on record_comments;
create trigger round_from_comment after insert on record_comments for each row execute function round_from_comment();

create or replace function round_from_proposal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'item' then perform round_input(new.org_id, new.record_id, new.user_id, 'Proposed: ' || new.body); end if;
  return new;
end $$;
drop trigger if exists round_from_proposal on proposals;
create trigger round_from_proposal after insert on proposals for each row execute function round_from_proposal();

-- The open round on an item: who is asked, who has weighed in (answered,
-- commented, proposed or voted since it started), and by when.
create or replace function round_state(p_item uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i iterations; it items;
begin
  select * into it from items where id = p_item;
  if it.id is null or not is_member(it.org_id) then return null; end if;
  select * into i from iterations where about_item_id = p_item and status = 'open' order by held_at desc limit 1;
  if i.id is null then return null; end if;
  return jsonb_build_object('id', i.id, 'until', i.async_until, 'started', i.started_at, 'note', i.async_note,
    'by', i.recorded_by, 'by_name', member_name(it.org_id, i.recorded_by),
    'chooser', it.owner_id, 'chooser_name', member_name(it.org_id, it.owner_id),
    'can_lead', can_lead_session(i.id),
    'invited', coalesce((select jsonb_agg(jsonb_build_object('user_id', u, 'name', member_name(it.org_id, u), 'in',
        exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = u)
        or exists (select 1 from record_comments c where c.kind = 'item' and c.record_id = p_item and c.user_id = u and c.created_at >= i.started_at)
        or exists (select 1 from proposals q where q.kind = 'item' and q.record_id = p_item and q.user_id = u and q.created_at >= i.started_at)
        or exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.kind = 'item' and q.record_id = p_item and v.user_id = u and v.created_at >= i.started_at)))
      from unnest(i.live_invites) u), '[]'));
end $$;
grant execute on function round_state(uuid) to authenticated;

-- Ask more people, or move the date, on an open round.
create or replace function round_edit(p_iteration uuid, p_add uuid[] default '{}', p_until timestamptz default null) returns void
language plpgsql security definer set search_path = public as $$
declare i iterations; owner uuid;
begin
  select * into i from iterations where id = p_iteration;
  if i.id is null or i.about_item_id is null or i.status is distinct from 'open' then raise exception 'There is no open round to change.'; end if;
  if not can_lead_session(p_iteration) then raise exception 'Only its owner, or whoever started it, can change it.'; end if;
  if p_until is not null and p_until <= now() then raise exception 'Pick a date still to come.'; end if;
  select owner_id into owner from items where id = i.about_item_id;
  update iterations set
    live_invites = (select coalesce(array_agg(distinct u), '{}') from unnest(live_invites || coalesce(p_add, '{}')) u where u is distinct from owner and is_member(i.org_id)),
    async_until = coalesce(p_until, async_until), async_all_in_at = null,
    async_reminded_at = case when p_until is not null then null else async_reminded_at end
   where id = p_iteration;
  update iterations set async_invited = coalesce(array_length(live_invites, 1), 0) where id = p_iteration;
end $$;
grant execute on function round_edit(uuid, uuid[], timestamptz) to authenticated;

create or replace function vote_proposal(p_id uuid, p_vote text, p_change_mind text default null) returns void
language plpgsql security definer set search_path = public as $$
declare p proposals;
begin
  select * into p from proposals where id = p_id;
  if p.id is null or not is_member(p.org_id) then raise exception 'You cannot vote on that.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is closed.'; end if;
  if p_vote is null then
    delete from proposal_votes where proposal_id = p_id and user_id = auth.uid();
    return;
  end if;
  insert into proposal_votes (proposal_id, user_id, vote, change_mind)
  values (p_id, auth.uid(), p_vote, case when p_vote = 'concern' then nullif(btrim(p_change_mind), '') end)
  on conflict (proposal_id, user_id) do update set vote = excluded.vote, change_mind = excluded.change_mind;
  insert into record_follows (org_id, kind, record_id, user_id) values (p.org_id, p.kind, p.record_id, auth.uid()) on conflict do nothing;
  if p.kind = 'item' then perform round_input(p.org_id, p.record_id, auth.uid(), '(voted on a proposal)'); end if;
end $$;
create or replace function choose_proposal(p_id uuid, p_comment text default null, p_commit_title text default null, p_commit_owner uuid default null, p_commit_due date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p proposals; i items; top boolean; did uuid; cid uuid; rid uuid; c text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  select * into p from proposals where id = p_id;
  if p.id is null or not is_member(p.org_id) then raise exception 'You cannot choose that.'; end if;
  if p.kind <> 'item' or not can_choose(p.kind, p.record_id) then raise exception 'Only the owner can choose.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is already closed.'; end if;
  select * into i from items where id = p.record_id;
  if i.kind <> 'issue' then raise exception 'Only an issue can be solved by a proposal.'; end if;
  top := (select count(*) from proposal_votes where proposal_id = p.id and vote = 'support')
      >= coalesce((select max(n) from (select count(*) n from proposals q join proposal_votes v on v.proposal_id = q.id and v.vote = 'support'
                                       where q.kind = p.kind and q.record_id = p.record_id and q.state = 'open' group by q.id) z), 0);
  if not top and c is null then raise exception 'Say why you chose this one: it is not the most supported.'; end if;

  insert into items (org_id, kind, title, body, owner_id, level, team_id, parent_id, behavior_ids, state, theme_id, initiative_id, source)
  values (i.org_id, 'decision', p.short, p.body, auth.uid(), i.level, i.team_id, i.id, i.behavior_ids, 'open', i.theme_id, i.initiative_id, 'person')
  returning id into did;
  if nullif(btrim(coalesce(p_commit_title, '')), '') is not null and p_commit_due is not null then
    insert into items (org_id, kind, title, owner_id, level, team_id, parent_id, behavior_ids, state, due_on, theme_id, initiative_id, source)
    values (i.org_id, 'commitment', btrim(p_commit_title), coalesce(p_commit_owner, p.user_id), i.level, i.team_id, i.id, '{}', 'open', p_commit_due, i.theme_id, i.initiative_id, 'person')
    returning id into cid;
  end if;

  update proposals set state = 'chosen', chosen_by = auth.uid(), chosen_at = now(), chosen_comment = c, result_kind = 'item', result_id = did where id = p.id;
  update proposals set state = 'not_chosen', chosen_by = auth.uid(), chosen_at = now() where kind = p.kind and record_id = p.record_id and state = 'open' and id <> p.id;
  update items set state = 'solved' where id = i.id and state = 'open';
  update iterations set status = 'closed', ended_at = now(), ended_by = auth.uid(),
         async_responded = (select count(distinct a.user_id) from session_answers a where a.iteration_id = iterations.id)
   where about_item_id = i.id and status = 'open' returning id into rid;
  insert into item_events (item_id, org_id, kind, to_val, note, via, by) values (i.id, i.org_id, 'proposal_chosen', p.short, c, 'portal', auth.uid());
  insert into record_follows (org_id, kind, record_id, user_id) values (i.org_id, 'item', i.id, auth.uid()) on conflict do nothing;
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (i.org_id, 'item', i.id, auth.uid(), 'Chose "' || p.short || '".' || coalesce(' ' || c, ''));
  return jsonb_build_object('decision_id', did, 'commitment_id', cid, 'run_id', rid);
end $$;

-- One record, one shape: now with the open round.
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
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'field', h.field, 'from_val', h.from_val, 'to_val', h.to_val, 'via', h.via, 'by', h.by, 'name', member_name(org, h.by), 'at', h.at, 'change_id', h.change_id) order by h.at desc)
      from (select * from record_history where kind = p_kind and record_id = p_id order by at desc limit 100) h), '[]'));
end $function$;
grant execute on function get_record(text, uuid) to authenticated;
