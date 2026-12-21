-- R10.7: the owner can retitle the Decision when choosing a proposal.
drop function if exists choose_proposal(uuid, text, text, uuid, date);
CREATE OR REPLACE FUNCTION public.choose_proposal(p_id uuid, p_comment text DEFAULT NULL::text, p_commit_title text DEFAULT NULL::text, p_commit_owner uuid DEFAULT NULL::uuid, p_commit_due date DEFAULT NULL::date, p_decision_title text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p proposals; i items; top boolean; did uuid; cid uuid; rid uuid; c text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  select * into p from proposals where id = p_id;
  if p.id is null or not is_member(p.org_id) then raise exception 'You cannot choose that.'; end if;
  if p.kind <> 'item' or not can_choose(p.kind, p.record_id) then raise exception 'Only the owner can choose.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is already closed.'; end if;
  select * into i from items where id = p.record_id;
  if i.kind not in ('issue', 'goal', 'rock') then raise exception 'Only an issue, goal or rock takes a proposal.'; end if;
  if i.kind <> 'issue' and (p_commit_due is null) then raise exception 'Give the commitment a date.'; end if;
  top := (select count(*) from proposal_votes where proposal_id = p.id and vote = 'support')
      >= coalesce((select max(n) from (select count(*) n from proposals q join proposal_votes v on v.proposal_id = q.id and v.vote = 'support'
                                       where q.kind = p.kind and q.record_id = p.record_id and q.state = 'open' group by q.id) z), 0);
  if not top and c is null then raise exception 'Say why you chose this one: it is not the most supported.'; end if;

  if i.kind = 'issue' then
  insert into items (org_id, kind, title, body, owner_id, level, team_id, parent_id, behavior_ids, state, theme_id, initiative_id, source)
  values (i.org_id, 'decision', coalesce(nullif(btrim(coalesce(p_decision_title, '')), ''), p.short), p.body, auth.uid(), i.level, i.team_id, i.id, i.behavior_ids, 'open', i.theme_id, i.initiative_id, 'person')
  returning id into did;
  end if;
  p_commit_title := coalesce(nullif(btrim(coalesce(p_commit_title, '')), ''), case when i.kind <> 'issue' then p.short end);
  if nullif(btrim(coalesce(p_commit_title, '')), '') is not null and p_commit_due is not null then
    insert into items (org_id, kind, title, owner_id, level, team_id, parent_id, behavior_ids, state, due_on, theme_id, initiative_id, source)
    values (i.org_id, 'commitment', btrim(p_commit_title), coalesce(p_commit_owner, p.user_id), i.level, i.team_id, i.id, '{}', 'open', p_commit_due, i.theme_id, i.initiative_id, 'person')
    returning id into cid;
  end if;

  update proposals set state = 'chosen', chosen_by = auth.uid(), chosen_at = now(), chosen_comment = c, result_kind = 'item', result_id = coalesce(did, cid) where id = p.id;
  update proposals set state = 'not_chosen', chosen_by = auth.uid(), chosen_at = now() where kind = p.kind and record_id = p.record_id and state = 'open' and id <> p.id;
  if i.kind = 'issue' then update items set state = 'solved' where id = i.id and state = 'open'; end if;
  update iterations set status = 'closed', ended_at = now(), ended_by = auth.uid(),
         async_responded = (select count(distinct a.user_id) from session_answers a where a.iteration_id = iterations.id)
   where about_item_id = i.id and status = 'open' returning id into rid;
  insert into item_events (item_id, org_id, kind, to_val, note, via, by) values (i.id, i.org_id, 'proposal_chosen', p.short, c, 'portal', auth.uid());
  insert into record_follows (org_id, kind, record_id, user_id) values (i.org_id, 'item', i.id, auth.uid()) on conflict do nothing;
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (i.org_id, 'item', i.id, auth.uid(), case when i.kind = 'issue' then 'Chose "' else 'Took on "' end || p.short || '".' || coalesce(' ' || c, ''));
  return jsonb_build_object('decision_id', did, 'commitment_id', cid, 'run_id', rid);
end $function$;
grant execute on function choose_proposal(uuid, text, text, uuid, date, text) to authenticated;
