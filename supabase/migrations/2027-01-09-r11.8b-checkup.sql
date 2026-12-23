-- R11.8b Rhythm check-up: two more patterns in Your week.
-- Additive: week_for gains a 'more' list. 'pattern' is unchanged, so an open
-- page from before keeps working.

/**
 * What is waiting on one person: rounds to weigh in on, proposals to choose,
 * decisions to check, what is due by Sunday, someone to thank, and one pattern
 * worth raising. Home and the Monday email both read this, so they agree.
 */
create or replace function week_for(p_org uuid, p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t date := portal_today(); sunday date; w jsonb; c jsonb; k jsonb; d jsonb; th jsonb; pat jsonb; more jsonb := '[]'; rec record; since timestamptz := now() - interval '42 days';
begin
  sunday := t + ((7 - extract(dow from t)::int) % 7);

  select coalesce(jsonb_agg(jsonb_build_object('kind', x.about_kind, 'id', x.about_id, 'title', x.l ->> 'title', 'until', x.async_until) order by x.async_until), '[]') into w
  from (select i.*, record_label(i.about_kind, i.about_id) l from iterations i
         where i.org_id = p_org and i.about_id is not null and i.status = 'open' and p_user = any (i.live_invites)
           and not exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = p_user)
           and not exists (select 1 from record_comments cm where cm.record_id = i.about_id and cm.user_id = p_user and cm.created_at >= i.started_at)
           and not exists (select 1 from proposals q where q.record_id = i.about_id and q.user_id = p_user and q.created_at >= i.started_at)
           and not exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.record_id = i.about_id and v.user_id = p_user and v.created_at >= i.started_at)) x
  where x.l is not null;

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'n', x.n) order by x.created_at), '[]') into c
  from (select i.id, i.title, i.created_at, (select count(*) from proposals q where q.kind = 'item' and q.record_id = i.id and q.state = 'open') n
          from items i where i.org_id = p_org and i.owner_id = p_user and i.state = 'open' and i.kind in ('issue', 'goal', 'rock') and not i.archived and not i.is_draft
           and not exists (select 1 from iterations r where r.about_id = i.id and r.status = 'open' and r.async_until > now())) x
  where x.n > 0;

  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'on', i.check_on) order by i.check_on), '[]') into k
  from items i where i.org_id = p_org and i.owner_id = p_user and check_due(i);

  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', i.title, 'due', i.due_on, 'late', i.due_on < t) order by i.due_on, i.title), '[]') into d
  from items i where i.org_id = p_org and i.owner_id = p_user and i.kind in ('commitment', 'rock', 'issue') and not i.archived and not i.is_draft
    and i.state in ('open', 'working') and i.due_on is not null and i.due_on <= sunday;

  -- Someone else solved an issue you raised, or finished what you asked for, in the last two weeks, and you haven't recognized them since.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'title', x.title, 'who', x.owner_id, 'name', x.name, 'behavior', x.behavior_ids[1]) order by x.closed_at desc), '[]') into th
  from (select i.id, i.kind, i.title, i.owner_id, i.closed_at, i.behavior_ids, coalesce(m.display_name, m.email) as name
          from items i join memberships m on m.org_id = i.org_id and m.user_id = i.owner_id and not coalesce(m.inactive, false)
         where i.org_id = p_org and i.owner_id <> p_user and not i.archived and not i.is_draft and i.closed_at > now() - interval '14 days'
           and ((i.kind = 'issue' and i.state = 'solved' and i.created_by = p_user) or (i.kind = 'commitment' and i.state = 'done' and i.requested_by = p_user))
           and not exists (select 1 from recognitions r where r.org_id = p_org and r.author_id = p_user and r.recipient_user_id = i.owner_id and r.created_at >= i.closed_at)
           and not exists (select 1 from notice_dismissals n where n.user_id = p_user and n.key = 'thank:item:' || i.id)
         order by i.closed_at desc limit 3) x;

  -- One pattern: a rock of yours at risk two weeks running or more, else an action item whose date keeps moving.
  select jsonb_build_object('id', x.id, 'kind', 'rock', 'title', x.title, 'n', x.n) into pat
  from (select i.id, i.title, (select count(*) from item_weeks w1 where w1.item_id = i.id and w1.code in ('Y', 'R')
                 and w1.week_ending > coalesce((select max(w2.week_ending) from item_weeks w2 where w2.item_id = i.id and w2.code not in ('Y', 'R')), '2000-01-01')) n
          from items i where i.org_id = p_org and i.owner_id = p_user and i.kind = 'rock' and i.state = 'open' and not i.archived and not i.is_draft
           and exists (select 1 from item_weeks w3 where w3.item_id = i.id and w3.week_ending >= t - 14)
           and not exists (select 1 from items s where s.parent_id = i.id and s.kind = 'issue' and s.state in ('open', 'working') and not s.archived)
           and not exists (select 1 from notice_dismissals n where n.user_id = p_user and n.key = 'pattern:' || i.id)) x
  where x.n >= 2 order by x.n desc limit 1;
  if pat is null then
    select jsonb_build_object('id', x.id, 'kind', 'commitment', 'title', x.title, 'n', x.n) into pat
    from (select i.id, i.title, (select count(*) from item_events e where e.item_id = i.id and e.kind = 'due' and e.from_val is not null) n
            from items i where i.org_id = p_org and i.owner_id = p_user and i.kind = 'commitment' and i.state in ('open', 'working') and not i.archived and not i.is_draft
             and not exists (select 1 from items s where s.parent_id = i.id and s.kind = 'issue' and s.state in ('open', 'working') and not s.archived)
             and not exists (select 1 from notice_dismissals n where n.user_id = p_user and n.key = 'pattern:' || i.id)) x
    where x.n >= 2 order by x.n desc limit 1;
  end if;

  -- The same open issue in three sessions you were in, over the last three months.
  select i.id, i.title, count(distinct s.id)::int as n into rec
    from items i
    join iterations s on s.org_id = i.org_id and not s.is_draft and not coalesce(s.archived, false)
     and s.status is distinct from 'live' and s.status is distinct from 'open' and s.held_at > now() - interval '90 days'
     and (i.id = any (s.picks) or i.source_iteration_id = s.id
          or exists (select 1 from items ch where ch.parent_id = i.id and ch.source_iteration_id = s.id))
   where i.org_id = p_org and i.kind = 'issue' and i.state in ('open', 'working') and not i.archived and not i.is_draft
     and (s.recorded_by = p_user or s.run_by = p_user or p_user = any (s.practiced_user_ids)
          or exists (select 1 from session_people p where p.iteration_id = s.id and p.user_id = p_user and p.status in ('present', 'late', 'early')))
     and (i.owner_id = p_user or i.created_by = p_user or i.level = 'org'
          or (i.level = 'team' and exists (select 1 from team_members tm where tm.team_id = i.team_id and tm.user_id = p_user and tm.left_on is null)))
     and not exists (select 1 from notice_dismissals n where n.user_id = p_user and n.key = 'pattern:' || i.id)
   group by i.id, i.title having count(distinct s.id) >= 3
   order by count(distinct s.id) desc, i.title limit 1;
  if found then more := more || jsonb_build_object('kind', 'issue', 'id', rec.id, 'title', rec.title, 'n', rec.n, 'key', 'pattern:' || rec.id); end if;

  -- A behavior nobody has practiced in six weeks. Said only where enough sessions run to tell.
  if (select count(*) from iterations s where s.org_id = p_org and not s.is_draft and not coalesce(s.is_example, false)
        and s.status is distinct from 'live' and s.held_at > since and cardinality(s.behavior_ids) > 0) >= 3 then
    select b.id, b.title, floor(extract(epoch from now() - coalesce(l.at, b.created_at)) / 604800)::int as n,
           'quiet:' || b.id || ':' || to_char(t, 'YYYY-MM') as key into rec
      from behaviors b
      left join lateral (select max(s.held_at) as at from iterations s where s.org_id = p_org and not s.is_draft
                          and s.status is distinct from 'live' and s.behavior_ids @> array[b.id]) l on true
     where b.org_id = p_org and not b.archived and not b.is_draft and not coalesce(b.is_example, false) and b.created_at < since
       and coalesce(l.at, b.created_at) < since
       and not exists (select 1 from notice_dismissals n where n.user_id = p_user and n.key = 'quiet:' || b.id || ':' || to_char(t, 'YYYY-MM'))
     order by l.at asc nulls first, b.number limit 1;
    if found then more := more || jsonb_build_object('kind', 'behavior', 'id', rec.id, 'title', rec.title, 'n', rec.n, 'key', rec.key); end if;
  end if;

  return jsonb_build_object('weigh', w, 'choose', c, 'check', k, 'due', d, 'thank', th, 'pattern', pat, 'more', more);
end $$;

revoke execute on function week_for(uuid, uuid) from public, anon, authenticated;
grant execute on function week_for(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
