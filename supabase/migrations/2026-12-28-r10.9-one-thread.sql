-- R10.9: one thread for solutions. Propose works on themes and measures too;
-- "Ask for proposals" (was Decide Async) is a round on any record's thread
-- (item, theme or measure); a comment can be made into a proposal; email
-- replies Miles sorts into proposals and support can be undone.

-- Proposals on themes and measures: a solution, like an item's.
alter table proposals drop constraint if exists proposals_kind_check;
alter table proposals add constraint proposals_kind_check check (kind in ('item', 'behavior', 'ritual', 'theme', 'measure'));

create or replace function proposals_type_ok() returns trigger
language plpgsql set search_path = public as $$
begin
  if (new.kind in ('item', 'theme', 'measure') and new.type <> 'solution') or (new.kind = 'behavior' and new.type not in ('new_behavior', 'change'))
     or (new.kind = 'ritual' and new.type <> 'change') then
    raise exception 'That kind of proposal does not fit here.';
  end if;
  return new;
end $$;

-- Who chooses: an item's, theme's or measure's owner, or an admin or champion.
create or replace function can_choose(p_kind text, p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (p_kind = 'item' and exists (select 1 from items i where i.id = p_id and (i.owner_id = auth.uid() or can_edit(i.org_id))))
    or (p_kind = 'measure' and exists (select 1 from measures m where m.id = p_id and (m.owner_id = auth.uid() or can_edit(m.org_id))))
    or (p_kind = 'theme' and exists (select 1 from themes t where t.id = p_id and (t.owner_id = auth.uid() or can_edit(t.org_id))))
    or (p_kind not in ('item', 'measure', 'theme') and can_edit(record_org(p_kind, p_id))), false) $$;
grant execute on function can_choose(text, uuid) to authenticated;

-- The open round on a record, whatever it is about.
create or replace function round_of(p_id uuid) returns iterations
language sql stable security definer set search_path = public as $$
  select * from iterations where status = 'open' and (about_item_id = p_id or about_theme_id = p_id or about_measure_id = p_id)
   order by held_at desc limit 1 $$;

create or replace function round_input(p_org uuid, p_item uuid, p_user uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into session_answers (iteration_id, ritual_id, user_id, answer, via)
  select i.id, i.ritual_id, p_user, left(p_text, 4000), coalesce(nullif(current_setting('cp.via', true), ''), 'portal')
    from iterations i where (i.about_item_id = p_item or i.about_theme_id = p_item or i.about_measure_id = p_item)
     and i.org_id = p_org and i.status = 'open' and p_user = any(i.live_invites)
  on conflict do nothing;
end $$;

create or replace function round_from_comment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind in ('item', 'theme', 'measure') then perform round_input(new.org_id, new.record_id, new.user_id, new.body); end if;
  return new;
end $$;

create or replace function round_from_proposal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind in ('item', 'theme', 'measure') then perform round_input(new.org_id, new.record_id, new.user_id, 'Proposed: ' || new.body); end if;
  return new;
end $$;

-- The open round on an item, theme or measure: who is asked, who has weighed in, by when, who chooses.
create or replace function round_state(p_item uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i iterations; org uuid; chooser uuid;
begin
  select * into i from round_of(p_item);
  if i.id is null or not is_member(i.org_id) then return null; end if;
  org := i.org_id;
  chooser := coalesce((select owner_id from items where id = i.about_item_id), (select owner_id from measures where id = i.about_measure_id), (select owner_id from themes where id = i.about_theme_id));
  return jsonb_build_object('id', i.id, 'until', i.async_until, 'started', i.started_at, 'note', i.async_note,
    'by', i.recorded_by, 'by_name', member_name(org, i.recorded_by),
    'chooser', chooser, 'chooser_name', coalesce(member_name(org, chooser), case when i.about_theme_id is not null then 'An admin or champion' end),
    'can_lead', can_lead_session(i.id),
    'invited', coalesce((select jsonb_agg(jsonb_build_object('user_id', u, 'name', member_name(org, u), 'in',
        exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = u)
        or exists (select 1 from record_comments c where c.record_id = p_item and c.user_id = u and c.created_at >= i.started_at)
        or exists (select 1 from proposals q where q.record_id = p_item and q.user_id = u and q.created_at >= i.started_at)
        or exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.record_id = p_item and v.user_id = u and v.created_at >= i.started_at)))
      from unnest(i.live_invites) u), '[]'));
end $$;
grant execute on function round_state(uuid) to authenticated;

-- get_record and record_counts: rounds on themes and measures too (patched in place).
do $$
declare d text;
begin
  d := pg_get_functiondef('public.get_record(text, uuid)'::regprocedure);
  d := replace(d, $x$'round', case when p_kind = 'item' then round_state(p_id) end$x$, $x$'round', case when p_kind in ('item', 'theme', 'measure') then round_state(p_id) end$x$);
  execute d;
  d := pg_get_functiondef('public.record_counts(uuid)'::regprocedure);
  d := replace(d, 'i.about_item_id', 'coalesce(i.about_item_id, i.about_theme_id, i.about_measure_id)');
  d := replace(d, $x$cm.kind = 'item' and $x$, '');
  d := replace(d, $x$q.kind = 'item' and $x$, '');
  execute d;
end $$;

-- Choosing on a theme or measure takes it on: an action item tied to it, and any round closes.
create or replace function choose_proposal(p_id uuid, p_comment text default null, p_commit_title text default null, p_commit_owner uuid default null, p_commit_due date default null, p_decision_title text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p proposals; i items; th themes; ms measures; top boolean; did uuid; cid uuid; rid uuid; org uuid;
  c text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  select * into p from proposals where id = p_id;
  if p.id is null or not is_member(p.org_id) then raise exception 'You cannot choose that.'; end if;
  if p.kind not in ('item', 'theme', 'measure') or not can_choose(p.kind, p.record_id) then raise exception 'Only the owner can choose.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is already closed.'; end if;
  org := p.org_id;
  if p.kind = 'item' then
    select * into i from items where id = p.record_id;
    if i.kind not in ('issue', 'goal', 'rock') then raise exception 'Only an issue, goal or rock takes a proposal.'; end if;
    if i.kind <> 'issue' and p_commit_due is null then raise exception 'Give the commitment a date.'; end if;
  else
    if p_commit_due is null then raise exception 'Give the action item a date.'; end if;
    if p.kind = 'theme' then select * into th from themes where id = p.record_id; else select * into ms from measures where id = p.record_id; end if;
  end if;
  top := (select count(*) from proposal_votes where proposal_id = p.id and vote = 'support')
      >= coalesce((select max(n) from (select count(*) n from proposals q join proposal_votes v on v.proposal_id = q.id and v.vote = 'support'
                                       where q.kind = p.kind and q.record_id = p.record_id and q.state = 'open' group by q.id) z), 0);
  if not top and c is null then raise exception 'Say why you chose this one: it is not the most supported.'; end if;

  if p.kind = 'item' and i.kind = 'issue' then
    insert into items (org_id, kind, title, body, owner_id, level, team_id, parent_id, behavior_ids, state, theme_id, initiative_id, source)
    values (i.org_id, 'decision', coalesce(nullif(btrim(coalesce(p_decision_title, '')), ''), p.short), p.body, auth.uid(), i.level, i.team_id, i.id, i.behavior_ids, 'open', i.theme_id, i.initiative_id, 'person')
    returning id into did;
  end if;
  p_commit_title := coalesce(nullif(btrim(coalesce(p_commit_title, '')), ''), case when p.kind <> 'item' or i.kind <> 'issue' then p.short end);
  if nullif(btrim(coalesce(p_commit_title, '')), '') is not null and p_commit_due is not null then
    if p.kind = 'item' then
      insert into items (org_id, kind, title, owner_id, level, team_id, parent_id, behavior_ids, state, due_on, theme_id, initiative_id, source)
      values (i.org_id, 'commitment', btrim(p_commit_title), coalesce(p_commit_owner, p.user_id), i.level, i.team_id, i.id, '{}', 'open', p_commit_due, i.theme_id, i.initiative_id, 'person')
      returning id into cid;
    else
      insert into items (org_id, kind, title, owner_id, level, behavior_ids, state, due_on, theme_id, measure_id, source)
      values (org, 'commitment', btrim(p_commit_title), coalesce(p_commit_owner, p.user_id), 'org', '{}', 'open', p_commit_due,
              case when p.kind = 'theme' then p.record_id else ms.theme_id end, case when p.kind = 'measure' then p.record_id end, 'person')
      returning id into cid;
    end if;
  end if;

  update proposals set state = 'chosen', chosen_by = auth.uid(), chosen_at = now(), chosen_comment = c, result_kind = 'item', result_id = coalesce(did, cid) where id = p.id;
  update proposals set state = 'not_chosen', chosen_by = auth.uid(), chosen_at = now() where kind = p.kind and record_id = p.record_id and state = 'open' and id <> p.id;
  if p.kind = 'item' and i.kind = 'issue' then update items set state = 'solved' where id = i.id and state = 'open'; end if;
  update iterations set status = 'closed', ended_at = now(), ended_by = auth.uid(),
         async_responded = (select count(distinct a.user_id) from session_answers a where a.iteration_id = iterations.id)
   where (about_item_id = p.record_id or about_theme_id = p.record_id or about_measure_id = p.record_id) and status = 'open' returning id into rid;
  if p.kind = 'item' then
    insert into item_events (item_id, org_id, kind, to_val, note, via, by) values (i.id, org, 'proposal_chosen', p.short, c, 'portal', auth.uid());
  else
    insert into record_events (org_id, kind, record_id, field, to_val, via, by) values (org, p.kind, p.record_id, 'proposal_chosen', p.short, 'portal', auth.uid());
  end if;
  insert into record_follows (org_id, kind, record_id, user_id) values (org, p.kind, p.record_id, auth.uid()) on conflict do nothing;
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (org, p.kind, p.record_id, auth.uid(), case when p.kind = 'item' and i.kind = 'issue' then 'Chose "' else 'Took on "' end || p.short || '".' || coalesce(' ' || c, ''));
  return jsonb_build_object('decision_id', did, 'commitment_id', cid, 'run_id', rid);
end $$;
grant execute on function choose_proposal(uuid, text, text, uuid, date, text) to authenticated;

-- Everyone asked in a round gets an Inbox item and follows the record, whatever it is.
create or replace function round_asked() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text; rid uuid;
begin
  rid := coalesce(new.about_item_id, new.about_theme_id, new.about_measure_id);
  if rid is null or new.status <> 'open' then return new; end if;
  k := case when new.about_item_id is not null then 'item' when new.about_theme_id is not null then 'theme' else 'measure' end;
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text)
  select new.org_id, u, 'asked', k, rid, coalesce(new.run_by, new.recorded_by),
         'asked for proposals' || coalesce(' by ' || to_char(new.async_until at time zone 'UTC', 'Mon DD'), '')
    from unnest(coalesce(new.live_invites, '{}')) u
   where u <> coalesce(new.run_by, new.recorded_by, '00000000-0000-0000-0000-000000000000'::uuid)
     and not exists (select 1 from notifications n where n.user_id = u and n.kind = 'asked' and n.record_id = rid and n.created_at >= coalesce(new.started_at, new.held_at, now() - interval '1 day'));
  insert into record_follows (org_id, kind, record_id, user_id)
  select new.org_id, k, rid, u from unnest(coalesce(new.live_invites, '{}')) u
  on conflict do nothing;
  return new;
end $$;

-- Make a comment a proposal: its author, or whoever can choose. It keeps the author's name.
create or replace function promote_comment(p_comment uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare c record_comments; pid uuid;
begin
  select * into c from record_comments where id = p_comment;
  if c.id is null or not is_member(c.org_id) then raise exception 'You cannot do that.'; end if;
  if c.user_id is distinct from auth.uid() and not can_choose(c.kind, c.record_id) then raise exception 'Only its author or the owner can make it a proposal.'; end if;
  if c.kind not in ('item', 'theme', 'measure', 'behavior', 'ritual') then raise exception 'Proposals do not fit here.'; end if;
  insert into proposals (org_id, kind, record_id, user_id, body, type, via)
  values (c.org_id, c.kind, c.record_id, c.user_id, regexp_replace(c.body, '<[^>]+>', ' ', 'g'), case when c.kind in ('item', 'theme', 'measure') then 'solution' else 'change' end, coalesce(c.via, 'portal'))
  returning id into pid;
  -- The comment becomes the proposal; one with replies stays, so the replies keep their place.
  if not exists (select 1 from record_comments r where r.parent_id = c.id) then delete from record_comments where id = c.id; end if;
  return pid;
end $$;
grant execute on function promote_comment(uuid) to authenticated;

-- Email replies Miles sorts into a proposal, support or a comment can be undone.
alter table email_changes drop constraint if exists email_changes_kind_check;
alter table email_changes add constraint email_changes_kind_check
  check (kind in ('answer', 'done', 'rating', 'item', 'item_new', 'rsvp', 'code', 'measure', 'before', 'proposal', 'vote', 'comment'));
