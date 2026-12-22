-- R11.0: survey answers stay private.
--   * Leaders, champions and admins can no longer read individual answer rows
--     with the person's id on them. Each person still reads their own.
--   * A score needs answers from at least 3 people, everywhere one is shown.
--   * While a round is open, scores move only when 3 more people have answered,
--     so nobody can work out one person's answer by watching a number change.
--   * Once a round closes, leaders can read each person's set of answers with
--     no name, id or time on it, and no way to follow a person between rounds.

drop policy if exists "leaders read pulse" on pulse_responses;
-- Not used by the portal, and it had no minimum.
drop view if exists behavior_pulse;

-- Row rules are the only way in; nothing needs these.
revoke all on pulse_responses, pulse_rounds from anon;
revoke insert, update, delete, truncate, references, trigger on pulse_responses, pulse_rounds from authenticated;

create or replace function pulse_min() returns int
language sql immutable set search_path = public as $$ select 3 $$;

-- The answers a score may be made from. One row per person, behavior and
-- round. Internal: only the functions below call it.
create or replace function pulse_visible(p_org uuid)
returns table(round int, behavior_id uuid, user_id uuid, score int, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.round, a.behavior_id, a.user_id, a.score, a.created_at
    from (select p.round, p.behavior_id, p.user_id, p.score, p.created_at,
                 row_number() over (partition by p.round, p.behavior_id order by p.created_at, p.id) as rn,
                 count(*) over (partition by p.round, p.behavior_id) as n
            from pulse_responses p where p.org_id = p_org) a
   where case when a.round >= pulse_open_round(p_org)
              then a.rn <= a.n - a.n % pulse_min()
              else a.n >= pulse_min() end;
$$;
revoke execute on function pulse_visible(uuid) from public, anon, authenticated;

-- responses: the answers in the score, 0 when there are too few to show one.
-- answers: everyone who has answered so far.
drop function if exists pulse_results(uuid, int);
create function pulse_results(p_org uuid, p_round int default null)
returns table(behavior_id uuid, number int, title text, avg_score numeric, spread numeric, responses bigint, answers bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  r int := coalesce(p_round, pulse_open_round(p_org));
begin
  if not coalesce(can_lead(p_org), false) then raise exception 'Only leaders see pulse results'; end if;
  return query
    with v as (select x.behavior_id as bid, avg(x.score) as a, stddev_samp(x.score) as sd, count(*) as n
                 from pulse_visible(p_org) x where x.round = r group by x.behavior_id),
         t as (select p.behavior_id as bid, count(*) as n
                 from pulse_responses p where p.org_id = p_org and p.round = r group by p.behavior_id)
    select b.id, b.number, b.title, round(v.a, 2), round(v.sd::numeric, 2), coalesce(v.n, 0), coalesce(t.n, 0)
      from behaviors b
      left join v on v.bid = b.id
      left join t on t.bid = b.id
     where b.org_id = p_org and not b.is_example
       and (b.archived = false or t.n is not null)
     order by b.number;
end $$;

-- A round's average and spread come only from scores that can be shown, so a
-- hidden one can't be worked out by subtraction.
create or replace function pulse_round_history(p_org uuid)
returns table(round int, is_open boolean, closed_at timestamptz, reason text, closed_by_name text, finished int,
              members int, close_pct int, raters bigint, responses bigint, avg_score numeric, spread numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  r   int := pulse_open_round(p_org);
  c   record;
  pct int;
begin
  if not coalesce(can_lead(p_org), false) then raise exception 'Only leaders see pulse results'; end if;
  select * into c from pulse_counts(p_org, r);
  select coalesce(pulse_close_pct, 80) into pct from organizations where id = p_org;
  return query
    with rounds as (
      select pr.round, false as is_open, pr.closed_at, pr.reason, pr.closed_by_name,
             pr.finished, pr.members, pr.close_pct
        from pulse_rounds pr where pr.org_id = p_org
      union all
      select r, true, null::timestamptz, null::text, null::text, c.finished, c.members, pct
    ), v as (
      select x.round as rn, round(avg(x.score), 2) as a, round(stddev_samp(x.score)::numeric, 2) as sd
        from pulse_visible(p_org) x group by x.round
    )
    select x.round, x.is_open, x.closed_at, x.reason, x.closed_by_name,
           x.finished, x.members, x.close_pct,
           (select count(distinct p.user_id) from pulse_responses p where p.org_id = p_org and p.round = x.round),
           (select count(*) from pulse_responses p where p.org_id = p_org and p.round = x.round),
           v.a, v.sd
      from rounds x left join v on v.rn = x.round
     order by x.round desc;
end $$;

create or replace function pulse_spread_by_round(p_org uuid)
returns table(round int, spread numeric, responses bigint)
language sql stable security definer set search_path = public as $$
  select x.round, round(avg(x.sd)::numeric, 3), sum(x.n)::bigint
    from (select v.round, v.behavior_id, coalesce(stddev_samp(v.score), 0) as sd, count(*) as n
            from pulse_visible(p_org) v group by v.round, v.behavior_id) x
   where is_member(p_org)
   group by x.round
   order by x.round;
$$;

-- What Miles reads. It counted answers, so one person's three rounds passed
-- for three people; now each round needs its own 3 people.
create or replace function ai_pulse_by_behavior(p_org uuid)
returns table(behavior_id uuid, avg_score numeric, responses bigint, last_round int)
language sql stable security definer set search_path = public as $$
  with v as (select * from pulse_visible(p_org)),
       recent as (select v.round from v group by v.round having max(v.created_at) >= now() - interval '180 days')
  select v.behavior_id, round(avg(v.score), 2), count(*), max(v.round)
    from v join recent using (round)
   where is_member(p_org) or is_platform_admin()
   group by v.behavior_id;
$$;

-- One closed round, one set of answers per person, without saying whose.
-- Numbered from the lowest average up: the number comes from the answers
-- alone, so it says nothing about who, or when, or which one they were in
-- another round. A behavior fewer than 3 people rated is left out.
create or replace function pulse_answer_sheets(p_org uuid, p_round int)
returns table(sheet int, behavior_id uuid, score int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(can_lead(p_org), false) then raise exception 'Only leaders see pulse results'; end if;
  if not exists (select 1 from pulse_rounds pr where pr.org_id = p_org and pr.round = p_round) then
    raise exception 'Individual answers show once the round closes';
  end if;
  return query
    with v as (select x.user_id as uid, x.behavior_id as bid, x.score as s
                 from pulse_visible(p_org) x where x.round = p_round),
         o as (select v.uid, row_number() over (order by avg(v.s), count(*), string_agg(v.bid::text || v.s, ',' order by v.bid))::int as n
                 from v group by v.uid)
    select o.n, v.bid, v.s from v join o on o.uid = v.uid
     order by o.n, v.bid;
end $$;

revoke execute on function pulse_results(uuid, int), pulse_round_history(uuid), pulse_spread_by_round(uuid),
  ai_pulse_by_behavior(uuid), pulse_answer_sheets(uuid, int) from public, anon;
grant execute on function pulse_results(uuid, int), pulse_round_history(uuid), pulse_spread_by_round(uuid),
  ai_pulse_by_behavior(uuid), pulse_answer_sheets(uuid, int) to authenticated, service_role;

notify pgrst, 'reload schema';
