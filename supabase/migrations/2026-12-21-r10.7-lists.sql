-- R10.7 Threads, phase 5 and 6: the numbers on the lists, and proposals on goals and rocks.

-- Counts for every record a list shows, in one call: reactions, comments, open
-- proposals, the input round (in of asked), the latest thing someone else did,
-- and for behaviors, times seen in action in the last 30 days.
create or replace function record_counts(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_org) then return '{}'::jsonb; end if;
  return coalesce((
    with c as (select record_id id, count(*) n, max(created_at) filter (where user_id <> auth.uid()) last from record_comments where org_id = p_org and kind in ('item','behavior') group by record_id),
         r as (select record_id id, count(*) n, max(created_at) filter (where user_id <> auth.uid()) last from record_reactions where org_id = p_org and kind in ('item','behavior') group by record_id),
         p as (select record_id id, count(*) filter (where state = 'open') n, max(created_at) filter (where user_id <> auth.uid()) last from proposals where org_id = p_org group by record_id),
         s as (select b id, count(*) n from record_comments cc, unnest(cc.behavior_ids) b where cc.org_id = p_org and cc.created_at > now() - interval '30 days' group by b),
         f as (select record_id id from record_follows where org_id = p_org and user_id = auth.uid()),
         ids as (select id from c union select id from r union select id from p union select id from s),
         rd as (select i.about_item_id id, coalesce(array_length(i.live_invites, 1), 0) m,
                  (select count(*) from unnest(i.live_invites) u where
                      exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = u)
                   or exists (select 1 from record_comments cm where cm.kind = 'item' and cm.record_id = i.about_item_id and cm.user_id = u and cm.created_at >= i.started_at)
                   or exists (select 1 from proposals q where q.kind = 'item' and q.record_id = i.about_item_id and q.user_id = u and q.created_at >= i.started_at)
                   or exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.record_id = i.about_item_id and v.user_id = u and v.created_at >= i.started_at)) n,
                  (auth.uid() = any(i.live_invites)) asked,
                  (select count(*) from (select auth.uid() u) me where
                      exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = me.u)
                   or exists (select 1 from record_comments cm where cm.kind = 'item' and cm.record_id = i.about_item_id and cm.user_id = me.u and cm.created_at >= i.started_at)
                   or exists (select 1 from proposals q where q.kind = 'item' and q.record_id = i.about_item_id and q.user_id = me.u and q.created_at >= i.started_at)
                   or exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.record_id = i.about_item_id and v.user_id = me.u and v.created_at >= i.started_at)) = 1 mine
                from iterations i where i.org_id = p_org and i.about_item_id is not null and i.status = 'open')
    select jsonb_object_agg(ids.id, jsonb_build_object(
      'comments', coalesce(c.n, 0), 'reactions', coalesce(r.n, 0), 'proposals', coalesce(p.n, 0), 'seen30', coalesce(s.n, 0),
      'last', greatest(c.last, r.last, p.last), 'following', exists (select 1 from f where f.id = ids.id),
      'round', case when rd.id is not null then jsonb_build_object('in', rd.n, 'of', rd.m, 'asked', rd.asked, 'mine', rd.mine) end,
      'latest', (select jsonb_build_object('name', member_name(p_org, cm.user_id), 'body', left(cm.body, 160)) from record_comments cm where cm.record_id = ids.id and cm.kind in ('item','behavior') and cm.parent_id is null order by cm.created_at desc limit 1),
      'newest_proposal', (select q.short from proposals q where q.record_id = ids.id and q.state = 'open' order by q.created_at desc limit 1)))
    from (select id from ids union select id from rd) ids
    left join c on c.id = ids.id left join r on r.id = ids.id left join p on p.id = ids.id left join s on s.id = ids.id left join rd on rd.id = ids.id
  ), '{}'::jsonb);
end $$;
grant execute on function record_counts(uuid) to authenticated;

-- Goals and rocks take proposals too. Choosing one makes a commitment under it.
CREATE OR REPLACE FUNCTION public.choose_proposal(p_id uuid, p_comment text DEFAULT NULL::text, p_commit_title text DEFAULT NULL::text, p_commit_owner uuid DEFAULT NULL::uuid, p_commit_due date DEFAULT NULL::date)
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
  values (i.org_id, 'decision', p.short, p.body, auth.uid(), i.level, i.team_id, i.id, i.behavior_ids, 'open', i.theme_id, i.initiative_id, 'person')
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
grant execute on function choose_proposal(uuid, text, text, uuid, date) to authenticated;
