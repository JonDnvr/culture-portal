-- R10.7 Threads, phase 2: proposals on issues.
-- Anyone can propose a solution. Votes are Support or Concern; the totals show
-- only to someone who voted, the owner, or once the proposal is closed. Who
-- voted which way is never shown. Choosing makes the Decision (and, if asked, a
-- commitment), solves the issue and closes the other proposals.

create table if not exists proposals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  kind text not null check (kind in ('item', 'behavior')),
  record_id uuid not null,
  type text not null default 'solution' check (type in ('solution', 'new_behavior', 'change')),
  body text not null check (length(btrim(body)) between 1 and 8000),
  short text,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  via text not null default 'portal',
  state text not null default 'open' check (state in ('open', 'chosen', 'not_chosen', 'withdrawn')),
  chosen_by uuid references auth.users (id) on delete set null,
  chosen_at timestamptz,
  chosen_comment text,
  result_kind text,
  result_id uuid,
  from_comment_id uuid references record_comments (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists proposals_on on proposals (kind, record_id, created_at desc);

create table if not exists proposal_votes (
  proposal_id uuid not null references proposals (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  vote text not null check (vote in ('support', 'concern')),
  change_mind text,
  created_at timestamptz not null default now(),
  primary key (proposal_id, user_id)
);

alter table proposals enable row level security;
drop policy if exists "see proposals" on proposals;
create policy "see proposals" on proposals for select using (is_member(org_id) and record_org(kind, record_id) = org_id);
drop policy if exists "propose" on proposals;
create policy "propose" on proposals for insert with check (
  user_id = auth.uid() and state = 'open' and is_member(org_id) and record_org(kind, record_id) = org_id);

alter table proposal_votes enable row level security;
drop policy if exists "see my votes" on proposal_votes;
create policy "see my votes" on proposal_votes for select using (user_id = auth.uid());

create or replace function proposals_before() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.short is null or btrim(new.short) = '' then
    new.short := left(btrim(split_part(btrim(new.body), E'\n', 1)), 90);
  end if;
  if auth.uid() is not null and nullif(current_setting('cp.via', true), '') is not null then new.via := current_setting('cp.via', true); end if;
  return new;
end $$;
drop trigger if exists proposals_before on proposals;
create trigger proposals_before before insert on proposals for each row execute function proposals_before();

-- Proposing follows you; an item's history says who proposed what.
create or replace function proposals_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into record_follows (org_id, kind, record_id, user_id) values (new.org_id, new.kind, new.record_id, new.user_id) on conflict do nothing;
  if new.kind = 'item' then
    insert into item_events (item_id, org_id, kind, to_val, via, by) values (new.record_id, new.org_id, 'proposal', new.short, new.via, new.user_id);
  else
    insert into record_events (org_id, kind, record_id, field, to_val, via, by) values (new.org_id, new.kind, new.record_id, 'proposal', new.short, new.via, new.user_id);
  end if;
  return new;
end $$;
drop trigger if exists proposals_after on proposals;
create trigger proposals_after after insert on proposals for each row execute function proposals_after();

-- Who ends a round: the item's owner, or an admin or champion.
create or replace function can_choose(p_kind text, p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (p_kind = 'item' and exists (select 1 from items i where i.id = p_id and (i.owner_id = auth.uid() or can_edit(i.org_id))))
    or (p_kind <> 'item' and can_edit(record_org(p_kind, p_id))), false) $$;
grant execute on function can_choose(text, uuid) to authenticated;

-- Totals only to someone who voted, someone who can choose, or once it is closed.
create or replace function proposal_totals(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p proposals;
begin
  select * into p from proposals where id = p_id;
  if p.id is null or not is_member(p.org_id) then return null; end if;
  if p.state = 'open' and not exists (select 1 from proposal_votes v where v.proposal_id = p.id and v.user_id = auth.uid()) and not can_choose(p.kind, p.record_id) then
    return null;
  end if;
  return (select jsonb_build_object(
    'support', count(*) filter (where v.vote = 'support'),
    'concern', count(*) filter (where v.vote = 'concern'),
    'teams', (select count(distinct tm.team_id) from proposal_votes s join team_members tm on tm.user_id = s.user_id and tm.left_on is null
              where s.proposal_id = p.id and s.vote = 'support'))
    from proposal_votes v where v.proposal_id = p.id);
end $$;
grant execute on function proposal_totals(uuid) to authenticated;

-- Support, Concern (with what would change your mind), or null to take it back.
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
end $$;
grant execute on function vote_proposal(uuid, text, text) to authenticated;

create or replace function withdraw_proposal(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update proposals set state = 'withdrawn' where id = p_id and user_id = auth.uid() and state = 'open';
end $$;
grant execute on function withdraw_proposal(uuid) to authenticated;

-- Choose a proposal on an issue: the Decision, an optional commitment for the
-- proposer, the issue Solved, the others Not chosen, and a comment everyone
-- following hears. The comment is optional for the most supported proposal.
create or replace function choose_proposal(p_id uuid, p_comment text default null, p_commit_title text default null, p_commit_owner uuid default null, p_commit_due date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p proposals; i items; top boolean; did uuid; cid uuid; c text := nullif(btrim(coalesce(p_comment, '')), '');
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
  insert into item_events (item_id, org_id, kind, to_val, note, via, by) values (i.id, i.org_id, 'proposal_chosen', p.short, c, 'portal', auth.uid());
  insert into record_follows (org_id, kind, record_id, user_id) values (i.org_id, 'item', i.id, auth.uid()) on conflict do nothing;
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (i.org_id, 'item', i.id, auth.uid(), 'Chose "' || p.short || '".' || coalesce(' ' || c, ''));
  return jsonb_build_object('decision_id', did, 'commitment_id', cid);
end $$;
grant execute on function choose_proposal(uuid, text, text, uuid, date) to authenticated;

-- One record, one shape: now with its proposals.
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
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'field', h.field, 'from_val', h.from_val, 'to_val', h.to_val, 'via', h.via, 'by', h.by, 'name', member_name(org, h.by), 'at', h.at, 'change_id', h.change_id) order by h.at desc)
      from (select * from record_history where kind = p_kind and record_id = p_id order by at desc limit 100) h), '[]'));
end $function$;
grant execute on function get_record(text, uuid) to authenticated;
