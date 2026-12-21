-- R10.8: record_counts says nothing about items the caller cannot see.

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
    -- Counts follow visibility (R10.8): nothing about an item you cannot see.
    where not exists (select 1 from items it where it.id = ids.id and not can_see_item(it))
  ), '{}'::jsonb);
end $function$;

grant execute on function record_counts(uuid) to authenticated;
