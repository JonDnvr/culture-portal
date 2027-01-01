-- R11.33: survey results in a very small organization, archiving and deleting survey rounds, and a suggested new name
-- in the Culture review. Safe to apply while R11.32 is live: nothing it calls is removed or renamed, and review_mark
-- still takes its five named arguments.

/* ---------------------------------------------------------------- survey rounds */

alter table pulse_rounds add column if not exists archived_at timestamptz;
-- A deleted round keeps its number here, and nothing else, so the number is never used again.
alter table pulse_rounds add column if not exists deleted_at timestamptz;
-- How many people were asked when an answer came in, so removing people later can't lower the bar for it.
alter table pulse_responses add column if not exists asked integer;

create or replace function pulse_active(p_org uuid) returns integer language sql stable security definer set search_path = public as $$
  select count(*)::int from memberships where org_id = p_org and not inactive;
$$;
revoke execute on function pulse_active(uuid) from public, anon, authenticated;

-- The open round's answers so far. Closed rounds recorded how many people there were.
update pulse_responses p set asked = pulse_active(p.org_id)
 where p.asked is null and not exists (select 1 from pulse_rounds r where r.org_id = p.org_id and r.round = p.round);

create or replace function pulse_note_asked() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.asked := greatest(coalesce(new.asked, 0), pulse_active(new.org_id));
  return new;
end $$;
revoke execute on function pulse_note_asked() from public, anon, authenticated;
drop trigger if exists pulse_note_asked on pulse_responses;
create trigger pulse_note_asked before insert or update of score, created_at on pulse_responses for each row execute function pulse_note_asked();

-- How many people were asked to rate in a round.
create or replace function pulse_asked(p_org uuid, p_round integer) returns integer language sql stable security definer set search_path = public as $$
  select greatest(
    coalesce((select coalesce(r.members, 1000000) from pulse_rounds r where r.org_id = p_org and r.round = p_round), pulse_active(p_org)),
    coalesce((select max(p.asked) from pulse_responses p where p.org_id = p_org and p.round = p_round), 0));
$$;
revoke execute on function pulse_asked(uuid, integer) from public, anon, authenticated;

-- The one rule for what shows (R11.33): of the answers about one behavior in one round, how many count.
--   Fewer than 3 people asked: all of them, once every one of those people has rated it.
--   Otherwise: none below 3; while the round is open, in whole threes.
create or replace function pulse_shown(p_n bigint, p_asked integer, p_open boolean) returns bigint language sql immutable set search_path = public as $$
  select case when p_asked < pulse_min() then case when p_asked > 0 and p_n >= p_asked then p_n else 0 end
              when p_open then p_n - p_n % pulse_min()
              when p_n >= pulse_min() then p_n else 0 end;
$$;
revoke execute on function pulse_shown(bigint, integer, boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pulse_visible(p_org uuid)
 RETURNS TABLE(round integer, behavior_id uuid, user_id uuid, score integer, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with k as (select z.round, pulse_asked(p_org, z.round) as asked, z.round >= pulse_open_round(p_org) as is_open
               from (select distinct p.round from pulse_responses p where p.org_id = p_org) z
              where not exists (select 1 from pulse_rounds h where h.org_id = p_org and h.round = z.round
                                  and (h.archived_at is not null or h.deleted_at is not null)))
  select a.round, a.behavior_id, a.user_id, a.score, a.created_at
    from (select p.round, p.behavior_id, p.user_id, p.score, p.created_at,
                 row_number() over (partition by p.round, p.behavior_id order by p.created_at, p.id) as rn,
                 count(*) over (partition by p.round, p.behavior_id) as n
            from pulse_responses p where p.org_id = p_org) a
    join k on k.round = a.round
   where a.rn <= pulse_shown(a.n, k.asked, k.is_open);
$function$;
CREATE OR REPLACE FUNCTION public.pulse_status(p_org uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r      int;
  c      record;
  pct    int;
  target int;
  mine   int;
  answers int;
  rated  int;
begin
  if not is_member(p_org) then raise exception 'Not a member of that organization'; end if;
  perform pulse_sync(p_org);

  r := pulse_open_round(p_org);
  select * into c from pulse_counts(p_org, r);
  select coalesce(pulse_close_pct, 80) into pct from organizations where id = p_org;
  target := greatest(1, ceil(c.members * pct / 100.0));
  select count(*) into answers from pulse_responses where org_id = p_org and round = r;
  select count(*) into rated
    from pulse_responses p
    join behaviors b on b.id = p.behavior_id and b.archived = false and not b.is_example
    join memberships m on m.user_id = p.user_id and m.org_id = p_org and not m.inactive
   where p.org_id = p_org and p.round = r;

  select count(*) into mine from behaviors b
   where b.org_id = p_org and b.archived = false and not b.is_example
     and not exists (select 1 from pulse_responses p
                      where p.behavior_id = b.id and p.round = r and p.user_id = auth.uid());
  if not exists (select 1 from memberships where org_id = p_org and user_id = auth.uid() and not inactive) then
    mine := 0;
  end if;

  return json_build_object(
    'round', r, 'target', target, 'done', c.finished, 'scored', c.finished,
    'members', c.members, 'total', c.total, 'mine_left', mine,
    'pct', pct, 'answers', answers,
    'participation', case when c.members > 0 then round(100.0 * c.finished / c.members) else 0 end,
    'rated', rated, 'possible', c.members * c.total,
    'complete', case when c.members * c.total > 0 then round(100.0 * rated / (c.members * c.total)) else 0 end,
    'asked', pulse_asked(p_org, r),
    'closed', (select count(*) from pulse_rounds where org_id = p_org and archived_at is null and deleted_at is null));
end $function$;
CREATE OR REPLACE FUNCTION public.pulse_assignment(p_org uuid, p_all boolean DEFAULT false)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  st json;
  r  int;
begin
  st := pulse_status(p_org);
  r := (st->>'round')::int;
  return json_build_object(
    'round', r,
    'target', (st->>'target')::int,
    'mine_left', (st->>'mine_left')::int,
    'asked', (st->>'asked')::int,
    'behaviors', case when (st->>'mine_left')::int = 0 then '[]'::json else coalesce((
      select json_agg(x) from (
        select b.id, b.number, b.title, b.description, b.category
          from behaviors b
         where b.org_id = p_org and b.archived = false and not b.is_example
           and not exists (select 1 from pulse_responses p
                            where p.behavior_id = b.id and p.round = r and p.user_id = auth.uid())
         order by (select count(*) from pulse_responses p where p.behavior_id = b.id and p.round = r), b.number
         limit case when p_all then null
                    else (select coalesce(pulse_per_signin, 2) from organizations where id = p_org) end
      ) x), '[]'::json) end
  );
end $function$;
CREATE OR REPLACE FUNCTION public.pulse_results(p_org uuid, p_round integer DEFAULT NULL::integer)
 RETURNS TABLE(behavior_id uuid, number integer, title text, avg_score numeric, spread numeric, responses bigint, answers bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r int := coalesce(p_round, pulse_open_round(p_org));
begin
  if not coalesce(can_lead(p_org), false) then raise exception 'Only leaders see pulse results'; end if;
  return query
    with v as (select x.behavior_id as bid, avg(x.score) as a, stddev_samp(x.score) as sd, count(*) as n
                 from pulse_visible(p_org) x where x.round = r group by x.behavior_id),
         t as (select p.behavior_id as bid, count(*) as n
                 from pulse_responses p where p.org_id = p_org and p.round = r
                  and not exists (select 1 from pulse_rounds h where h.org_id = p_org and h.round = r
                                    and (h.archived_at is not null or h.deleted_at is not null))
                group by p.behavior_id)
    select b.id, b.number, b.title, round(v.a, 2), round(v.sd::numeric, 2), coalesce(v.n, 0), coalesce(t.n, 0)
      from behaviors b
      left join v on v.bid = b.id
      left join t on t.bid = b.id
     where b.org_id = p_org and not b.is_example
       and (b.archived = false or t.n is not null)
     order by b.number;
end $function$;
CREATE OR REPLACE FUNCTION public.pulse_answer_sheets(p_org uuid, p_round integer)
 RETURNS TABLE(sheet integer, behavior_id uuid, score integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not coalesce(can_lead(p_org), false) then raise exception 'Only leaders see pulse results'; end if;
  if not exists (select 1 from pulse_rounds pr where pr.org_id = p_org and pr.round = p_round and pr.archived_at is null and pr.deleted_at is null) then
    raise exception 'Individual answers show once the round closes';
  end if;
  return query
    with v as (select x.user_id as uid, x.behavior_id as bid, x.score as s
                 from pulse_visible(p_org) x where x.round = p_round),
         o as (select v.uid, row_number() over (order by avg(v.s), count(*), string_agg(v.bid::text || v.s, ',' order by v.bid))::int as n
                 from v group by v.uid)
    select o.n, v.bid, v.s from v join o on o.uid = v.uid
     order by o.n, v.bid;
end $function$;

-- Two more columns, so it has to be made again.
drop function if exists pulse_round_history(uuid);
CREATE OR REPLACE FUNCTION public.pulse_round_history(p_org uuid)
 RETURNS TABLE(round integer, is_open boolean, closed_at timestamp with time zone, reason text, closed_by_name text, finished integer, members integer, close_pct integer, raters bigint, responses bigint, avg_score numeric, spread numeric, asked integer, archived boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
             pr.finished, pr.members, pr.close_pct, pr.archived_at is not null as archived
        from pulse_rounds pr where pr.org_id = p_org and pr.deleted_at is null
         -- Archived rounds are for those who can restore them.
         and (pr.archived_at is null or coalesce(can_edit(p_org), false))
      union all
      select r, true, null::timestamptz, null::text, null::text, c.finished, c.members, pct, false
    ), v as (
      select x.round as rn, round(avg(x.score), 2) as a, round(stddev_samp(x.score)::numeric, 2) as sd
        from pulse_visible(p_org) x group by x.round
    )
    select x.round, x.is_open, x.closed_at, x.reason, x.closed_by_name,
           x.finished, x.members, x.close_pct,
           (select count(distinct p.user_id) from pulse_responses p where p.org_id = p_org and p.round = x.round),
           (select count(*) from pulse_responses p where p.org_id = p_org and p.round = x.round),
           v.a, v.sd, pulse_asked(p_org, x.round), x.archived
      from rounds x left join v on v.rn = x.round
     order by x.round desc;
end $function$;
revoke execute on function pulse_round_history(uuid) from public, anon;
grant execute on function pulse_round_history(uuid) to authenticated;
CREATE OR REPLACE FUNCTION public.miles_cite(p_org uuid, c jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k text := c ->> 'kind'; rid uuid := (c ->> 'id')::uuid; i items; t text; n int; run iterations; rname text; sname text;
begin
  if k in ('issue', 'decision', 'reopened') then
    select * into i from items where id = rid and org_id = p_org;
    if i.id is null or i.level <> 'org' or i.is_draft or i.archived or i.is_example or not weekly_open_team(i.team_id)
       or not (select execute_enabled from organizations where id = p_org)
       or (i.source_iteration_id is not null and not miles_run_open(p_org, i.source_iteration_id))
       or miles_names(p_org, i.title) then return null; end if;
    if k = 'decision' and i.check_result is distinct from 'adjust' and i.check_result is distinct from 'undo' then return null; end if;
    t := weekly_text(i.title, 160);
    if k = 'decision' then t := t || ' (looked back: ' || i.check_result || ' it)';
    elsif k = 'reopened' then t := 'Opened again: ' || t; end if;
    return jsonb_build_object('text', t, 'link', 'item:' || i.id);
  elsif k = 'run' then
    if not miles_run_open(p_org, rid) then return null; end if;
    select * into run from iterations where id = rid;
    select name into sname from system_categories where id = run.system_category_id;
    sname := coalesce(sname, (select name from rituals where id = run.ritual_id), 'A session');
    if c ? 'block' then
      rname := miles_record(p_org, 'ritual', (c ->> 'block')::uuid) ->> 'title';
      if rname is null then return null; end if;
    end if;
    t := case c ->> 'what'
      when 'skipped' then rname || ' was skipped in ' || sname
      when 'over' then rname || ' ran ' || (c ->> 'ran') || ' minutes in ' || sname || '; ' || (c ->> 'planned') || ' were planned'
      else 'Came up in ' || sname end;
    return jsonb_build_object('text', weekly_text(t, 200), 'link', 'iteration:' || rid);
  elsif k = 'survey' then
    if miles_record(p_org, 'behavior', rid) is null then return null; end if;
    n := (c ->> 'round')::int;
    if not exists (select 1 from pulse_rounds where org_id = p_org and round = n and archived_at is null and deleted_at is null)
       or (select count(*) from pulse_visible(p_org) v where v.behavior_id = rid and v.round = n) = 0 then return null; end if;
    -- Never a number: scores are the leaders' to see.
    return jsonb_build_object('text', 'Team survey, round ' || n || ': the combined score ' || case when c ->> 'what' = 'fell' then 'fell' else 'was low' end,
                              'link', 'behavior:' || rid);
  end if;
  return null;
end $function$;
CREATE OR REPLACE FUNCTION public.miles_signals(p_org uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with o as (select * from organizations where id = p_org),
since as (select now() - interval '90 days' as t),
runs as materialized (
  select i.* from iterations i, since where i.org_id = p_org and i.held_at > since.t and miles_run_open(p_org, i.id)),
-- Issues and looked-back decisions, with what each is tied to.
tied as materialized (
  select x.item, x.kind, x.created, x.checked, x.check_result, t.rk, t.rid
    from (select i.id item, i.kind, i.created_at created, i.checked_at checked, i.check_result, i.behavior_ids, i.source_ritual_id, i.source_iteration_id
            from items i, o where i.org_id = p_org and o.execute_enabled and i.kind in ('issue', 'decision')
             and miles_cite(p_org, jsonb_build_object('kind', 'issue', 'id', i.id)) is not null) x
   cross join lateral (
     select 'behavior' rk, b rid from unnest(x.behavior_ids) b
     union
     select 'ritual', coalesce(x.source_ritual_id, (select r.ritual_id from runs r where r.id = x.source_iteration_id and r.parent_id is not null))
     union
     select 'system', (select coalesce(r.system_category_id, p.system_category_id) from runs r left join runs p on p.id = r.parent_id where r.id = x.source_iteration_id)
   ) t
   where t.rid is not null),
-- Each ritual block of each finished live session.
blocks as materialized (
  select r.id run, r.held_at, (b ->> 'ritual_id')::uuid ritual,
         (b ->> 'min')::numeric mins, (b ->> 'seconds')::numeric secs,
         not coalesce((b ->> 'skipped')::boolean, false) and (b ->> 'seconds' is not null or b ->> 'ritual_id' = r.current_block::text) ran
    from runs r, jsonb_array_elements(r.live_blocks) b
   where r.status = 'closed' and b ->> 'ritual_id' is not null),
ev as (
  -- 1. Issues that recur: three or more about the same thing.
  select 'issues' signal, 1 pri, t.rk, t.rid, jsonb_build_object('kind', 'issue', 'id', t.item, 'date', miles_day(t.created)) c,
         count(*) over (partition by t.rk, t.rid) n, 3 need
    from tied t, since where t.kind = 'issue' and t.created > since.t
  union all
  -- ...one that was opened again,
  select 'reopened', 1, t.rk, t.rid, c.c, 1, 1
    from tied t
    join lateral (select e.at from item_events e, since where e.item_id = t.item and e.kind = 'state' and e.to_val = 'open'
                   and e.from_val in ('solved', 'dropped') and e.at > since.t order by e.at desc limit 1) re on true
    cross join lateral (values (jsonb_build_object('kind', 'issue', 'id', t.item, 'date', miles_day(t.created))),
                               (jsonb_build_object('kind', 'reopened', 'id', t.item, 'date', miles_day(re.at)))) c(c)
   where t.kind = 'issue'
  union all
  -- ...or one still open that came up in three sessions.
  select 'sessions', 1, t.rk, t.rid, c.c, 1, 1
    from tied t join items i on i.id = t.item and i.state in ('open', 'working')
    cross join lateral (
      select jsonb_build_object('kind', 'issue', 'id', i.id, 'date', miles_day(i.created_at)) c
      union all
      select jsonb_build_object('kind', 'run', 'id', r.id, 'what', 'raised', 'date', miles_day(r.held_at))
        from runs r where r.parent_id is null and (i.id = any (r.picks) or r.id = i.source_iteration_id)) c
   where t.kind = 'issue'
     and (select count(*) from runs r where r.parent_id is null and (i.id = any (r.picks) or r.id = i.source_iteration_id)) >= 3
  union all
  -- 2. A ritual skipped three of the last six times it was due,
  select 'skipped', 2, 'ritual', z.ritual, jsonb_build_object('kind', 'run', 'id', z.run, 'what', 'skipped', 'block', z.ritual, 'date', miles_day(z.held_at)),
         count(*) over (partition by z.ritual), 3
    from (select b.*, row_number() over (partition by b.ritual order by b.held_at desc) rn from blocks b) z
   where z.rn <= 6 and not z.ran
  union all
  -- or running a quarter or more over in three of the last five.
  select 'over', 2, 'ritual', z.ritual, jsonb_build_object('kind', 'run', 'id', z.run, 'what', 'over', 'block', z.ritual,
           'ran', round(z.secs / 60), 'planned', z.mins, 'date', miles_day(z.held_at)),
         count(*) over (partition by z.ritual), 3
    from (select b.*, row_number() over (partition by b.ritual order by b.held_at desc) rn from blocks b where b.ran and b.mins > 0 and b.secs > 0) z
   where z.rn <= 5 and z.secs >= z.mins * 75
  union all
  -- 3. Decisions looked back on as adjust or undo.
  select 'decisions', 3, t.rk, t.rid, jsonb_build_object('kind', 'decision', 'id', t.item, 'date', miles_day(t.checked)),
         count(*) over (partition by t.rk, t.rid), 2
    from tied t, since where t.kind = 'decision' and t.check_result in ('adjust', 'undo') and t.checked > since.t
  union all
  -- 4. A survey score that is low (under 3 of 5) or fell by half a point, over the two latest closed rounds.
  select 'survey', 4, 'behavior', s.behavior_id, jsonb_build_object('kind', 'survey', 'id', s.behavior_id, 'round', c.round,
           'what', case when s.was - s.now_ >= 0.5 then 'fell' else 'low' end, 'date', miles_day(c.closed_at)), 2, 2
    from (select v.behavior_id, avg(v.score) filter (where v.round = r.a) now_, avg(v.score) filter (where v.round = r.b) was, r.a, r.b
            from (select max(round) a, (select max(round) from pulse_rounds q where q.org_id = p_org and q.archived_at is null and q.deleted_at is null
                                   and q.round < (select max(round) from pulse_rounds where org_id = p_org and archived_at is null and deleted_at is null)) b
                    from pulse_rounds where org_id = p_org and archived_at is null and deleted_at is null) r
            join pulse_visible(p_org) v on v.round in (r.a, r.b)
           group by v.behavior_id, r.a, r.b) s
    join pulse_rounds c on c.org_id = p_org and c.round in (s.a, s.b)
   where s.now_ is not null and s.was is not null and (s.now_ < 3 or s.was - s.now_ >= 0.5)
     and exists (select 1 from pulse_rounds l, since where l.org_id = p_org and l.round = s.a and l.closed_at > since.t)
  union all
  -- 5. A behavior nobody has recognized or told a story about, while issues tied to it keep coming.
  select 'quiet', 5, 'behavior', t.rid, jsonb_build_object('kind', 'issue', 'id', t.item, 'date', miles_day(t.created)),
         count(*) over (partition by t.rid), 2
    from tied t join behaviors b on b.id = t.rid, since
   where t.rk = 'behavior' and t.kind = 'issue' and t.created > since.t and b.created_at < since.t
     and not exists (select 1 from recognitions g where g.org_id = p_org and g.behavior_id = b.id and not g.is_draft and not g.archived and g.created_at > since.t)
     and not exists (select 1 from stories s where s.org_id = p_org and s.behavior_id = b.id and not s.is_draft and not s.archived and s.created_at > since.t)
),
groups as (
  select e.signal, min(e.pri) pri, e.rk, e.rid, e.signal || ':' || e.rk || ':' || e.rid key,
         jsonb_agg(distinct e.c) cites
    from ev e where e.n >= e.need group by e.signal, e.rk, e.rid),
-- Each cite in words, newest first.
shown as (
  select g.signal, g.pri, g.rk, g.rid, g.key, miles_record(p_org, g.rk, g.rid) rec,
         (select jsonb_agg(c || jsonb_build_object('text', miles_cite(p_org, c) ->> 'text') order by c ->> 'date' desc, c ->> 'id')
            from jsonb_array_elements(g.cites) c where miles_cite(p_org, c) is not null) evidence
    from groups g),
-- When the key was last turned down, or taken up.
past as (
  select e.signal_key key, max(p.declined_at) refused, max(p.chosen_at) filter (where p.state = 'chosen') adopted,
         bool_or(p.state = 'open') open
    from proposal_evidence e join proposals p on p.id = e.proposal_id where e.org_id = p_org group by e.signal_key),
ok as (
  select s.* from shown s left join past h on h.key = s.key
   where s.rec is not null
     and (select count(distinct c ->> 'date') from jsonb_array_elements(s.evidence) c) >= 2
     and not coalesce(h.open, false)
     -- Turned down means dropped, for 60 days and until there is plenty that is new.
     and (h.refused is null or (h.refused < now() - interval '60 days'
          and (select count(*) from jsonb_array_elements(s.evidence) c where (c ->> 'date')::date > miles_day(h.refused)) >= 3))
     and (h.adopted is null or (select count(*) from jsonb_array_elements(s.evidence) c where (c ->> 'date')::date > miles_day(h.adopted)) >= 3))
select coalesce(jsonb_agg(jsonb_build_object(
    'signal', k.signal, 'key', k.key, 'kind', k.rk, 'id', k.rid, 'title', k.rec ->> 'title', 'text', k.rec ->> 'text',
    'summary', jsonb_array_length(k.evidence) || ' ' || case k.signal
       when 'issues' then 'issues about this in the last 90 days'
       when 'reopened' then 'records of an issue that was opened again'
       when 'sessions' then 'records of one open issue coming up again and again'
       when 'skipped' then 'recent times it was skipped'
       when 'over' then 'recent times it ran well over its planned minutes'
       when 'decisions' then 'decisions about this looked back on as adjust or undo'
       when 'survey' then 'survey rounds where the combined score was low or fell'
       else 'issues about this, and no recognition or story in 90 days' end,
    'evidence', (select jsonb_agg(c) from (select c from jsonb_array_elements(k.evidence) c limit 6) z),
    'open', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'short', weekly_text(p.short, 120), 'body', weekly_text(p.body, 600), 'miles', p.from_miles) order by p.created_at desc)
                        from proposals p where p.org_id = p_org and p.kind = k.rk and p.record_id = k.rid and p.state = 'open'), '[]'),
    'refused_because', (select weekly_text(p.decline_reason, 300) from proposals p
        where p.org_id = p_org and p.kind = k.rk and p.record_id = k.rid and p.from_miles and p.declined_at is not null and p.decline_reason is not null
        order by p.declined_at desc limit 1)
  ) order by k.pri, jsonb_array_length(k.evidence) desc, k.key), '[]')
from ok k
$function$;

drop policy if exists "members read pulse rounds" on pulse_rounds;
create policy "members read pulse rounds" on pulse_rounds for select using (is_member(org_id) and archived_at is null and deleted_at is null);

create or replace function archive_pulse_round(p_org uuid, p_round integer, p_archived boolean default true)
 returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(can_edit(p_org), false) then raise exception 'Only an admin or the champion can archive a survey round'; end if;
  update pulse_rounds set archived_at = case when p_archived then coalesce(archived_at, now()) end
   where org_id = p_org and round = p_round and deleted_at is null;
  if not found then raise exception 'Only a closed round can be archived. Close it first.'; end if;
end $$;
revoke execute on function archive_pulse_round(uuid, integer, boolean) from public, anon;
grant execute on function archive_pulse_round(uuid, integer, boolean) to authenticated;

create or replace function delete_pulse_round(p_org uuid, p_round integer)
 returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(can_edit(p_org), false) then raise exception 'Only an admin or the champion can delete a survey round'; end if;
  perform 1 from organizations where id = p_org for update;
  update pulse_rounds set deleted_at = now(), archived_at = null, closed_by = null, closed_by_name = null, finished = null, members = null, close_pct = null
   where org_id = p_org and round = p_round and deleted_at is null;
  if not found then raise exception 'Only a closed round can be deleted. Close it first.'; end if;
  delete from pulse_responses where org_id = p_org and round = p_round;
end $$;
revoke execute on function delete_pulse_round(uuid, integer) from public, anon;
grant execute on function delete_pulse_round(uuid, integer) to authenticated;

/* ---------------------------------------------------------------- a new name, apart from the wording */

alter table review_marks add column if not exists name text;

-- One function with an optional sixth argument: a second one beside it would make the five-argument call ambiguous.
drop function if exists review_mark(uuid, uuid, text, text, text);
CREATE OR REPLACE FUNCTION public.review_mark(p_iteration uuid, p_target uuid, p_mark text, p_words text DEFAULT NULL::text, p_comment text DEFAULT NULL::text, p_name text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r culture_reviews; k text; nn text;
begin
  r := review_writable(p_iteration);
  k := case when r.what <> 'behaviors' and exists (select 1 from jsonb_array_elements(r.content -> 'values') e where e ->> 'id' = p_target::text) then 'value'
            when r.what <> 'values' and exists (select 1 from jsonb_array_elements(r.content -> 'items') e where e ->> 'id' = p_target::text) then 'behavior' end;
  if k is null then raise exception 'That isn''t up for review.'; end if;
  if p_mark is null then
    delete from review_marks where iteration_id = p_iteration and user_id = auth.uid() and target = p_target;
    return;
  end if;
  -- A suggested name is kept only when it differs from the one up for review.
  nn := case when p_mark = 'reword' then nullif(btrim(left(coalesce(p_name, ''), case when k = 'value' then 80 else 200 end)), '') end;
  if nn = (select btrim(coalesce(e ->> 'name', e ->> 'title')) from jsonb_array_elements(r.content -> case when k = 'value' then 'values' else 'items' end) e
            where e ->> 'id' = p_target::text) then nn := null; end if;
  insert into review_marks (iteration_id, user_id, target, kind, mark, words, comment, name)
  values (p_iteration, auth.uid(), p_target, k, p_mark,
    case when p_mark = 'reword' then nullif(btrim(left(coalesce(p_words, ''), 2000)), '') end,
    case when p_mark in ('reword', 'retire') then nullif(btrim(left(coalesce(p_comment, ''), 1000)), '') end, nn)
  on conflict (iteration_id, user_id, target) do update set mark = excluded.mark, words = excluded.words, comment = excluded.comment, name = excluded.name;
end $function$;
revoke execute on function review_mark(uuid, uuid, text, text, text, text) from public, anon;
grant execute on function review_mark(uuid, uuid, text, text, text, text) to authenticated;
CREATE OR REPLACE FUNCTION public.review_from_room()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x sg_runs; e jsonb; m sg_marks; r culture_reviews;
begin
  m := case when tg_op = 'DELETE' then old else new end;
  select * into x from sg_runs where id = m.run_id;
  if x.step is distinct from 'still_true' then return null; end if;
  select * into r from culture_reviews where iteration_id = x.iteration_id;
  e := x.content -> 'items' -> m.round;
  if r.iteration_id is null or e is null then return null; end if;
  if tg_op = 'DELETE' then
    delete from review_marks where iteration_id = x.iteration_id and user_id = m.user_id and target = (e ->> 'key')::uuid;
  else
    insert into review_marks (iteration_id, user_id, target, kind, mark)
    values (x.iteration_id, m.user_id, (e ->> 'key')::uuid, coalesce(e ->> 'kind', 'behavior'), m.key)
    on conflict (iteration_id, user_id, target) do update set mark = excluded.mark,
      words = case when excluded.mark = 'reword' then review_marks.words end,
      name = case when excluded.mark = 'reword' then review_marks.name end,
      comment = case when excluded.mark in ('reword', 'retire') then review_marks.comment end;
  end if;
  return null;
end $function$;
CREATE OR REPLACE FUNCTION public.review_view(p_iteration uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r culture_reviews; i iterations;
begin
  if not coalesce(review_may(p_iteration), false) then raise exception 'That review isn''t one you were asked to answer.'; end if;
  select * into r from culture_reviews where iteration_id = p_iteration;
  select * into i from iterations where id = p_iteration;
  return jsonb_build_object('id', i.id, 'what', r.what, 'status', i.status, 'until', i.async_until, 'note', i.async_note,
    'open', review_open_now(i), 'finished', r.finished_at is not null, 'content', r.content,
    'marks', (select coalesce(jsonb_object_agg(target, jsonb_build_object('mark', mark, 'words', words, 'comment', comment, 'name', name)), '{}')
                from review_marks where iteration_id = p_iteration and user_id = auth.uid()),
    'ideas', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'value_id', value_id, 'name', name, 'body', body) order by md5(body)), '[]')
                from review_ideas where iteration_id = p_iteration and user_id = auth.uid()),
    'responded', (select count(*) from session_people where iteration_id = p_iteration and status in ('present', 'late', 'early')),
    'invited', coalesce(i.async_invited, cardinality(i.live_invites), 0),
    'done', exists (select 1 from session_people where iteration_id = p_iteration and user_id = auth.uid() and status in ('present', 'late', 'early')));
end $function$;
CREATE OR REPLACE FUNCTION public.review_settle_view(p_iteration uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r culture_reviews; i iterations; rows_ jsonb; fresh jsonb; vals jsonb; ch jsonb; made_ jsonb := '{}'; again boolean;
begin
  r := review_for_settle(p_iteration);
  again := r.finished_at is not null and r.redo is not null and review_reopenable(p_iteration);
  ch := case when again then r.redo else r.choices end;
  if again then made_ := review_made(r); end if;
  select * into i from iterations where id = p_iteration;
  with targets as (
    select (e ->> 'id')::uuid id, 'value' kind, n g from jsonb_array_elements(r.content -> 'values') with ordinality t(e, n) where r.what <> 'behaviors'
    union all
    select (e ->> 'id')::uuid, 'behavior', 1000 + n from jsonb_array_elements(r.content -> 'items') with ordinality t(e, n) where r.what <> 'values'
  ), live_ as (
    select t.id, t.kind, t.g, b.number, b.title name, b.description text from targets t join behaviors b on b.id = t.id and b.org_id = r.org_id
      where t.kind = 'behavior' and (not coalesce(b.archived, false) or r.finished_at is not null)
    union all
    select t.id, t.kind, t.g, null, v.name, v.description from targets t join values_ v on v.id = t.id and v.org_id = r.org_id
      where t.kind = 'value' and (not v.archived or r.finished_at is not null)
  ), now_ as (
    select l.id, l.kind, l.g, l.number, e.edited,
        case when again and not e.edited then coalesce(s.e ->> 'name', s.e ->> 'title') else l.name end as name,
        case when again and not e.edited then s.e ->> 'text' else l.text end as text,
        coalesce((review_row(r.org_id, l.kind, l.id) ->> 'archived')::boolean, false) as archived
      from live_ l
      left join lateral (select x.e from jsonb_array_elements(r.content -> case l.kind when 'value' then 'values' else 'items' end) x(e) where x.e ->> 'id' = l.id::text) s on true
      cross join lateral (select again and made_ -> l.id::text -> 'left' is distinct from review_row(r.org_id, l.kind, l.id) as edited) e
  )
  select coalesce(jsonb_agg(jsonb_build_object('key', n.id, 'kind', n.kind, 'number', n.number, 'name', n.name, 'text', n.text,
      'counts', review_counts(p_iteration, n.id),
      'words', (select coalesce(jsonb_agg(said order by md5(said.w)), '[]') from (
          select m.words w, null::uuid proposal from review_marks m where m.iteration_id = p_iteration and m.target = n.id and m.words is not null
             and m.words is distinct from n.text
          union all
          select p.body, p.id from proposals p where p.org_id = r.org_id and p.type = 'change' and p.record_id = n.id
             and p.kind = n.kind and (p.state = 'open' and (not again or p.created_at <= r.finished_at)
               or again and (p.chosen_at = r.finished_at or p.id::text in (r.choices -> (n.id::text) ->> 'from', ch -> (n.id::text) ->> 'from')))) said),
      -- Suggested names stand on their own, shuffled apart from the wordings, so none is paired with anything.
      'names', (select coalesce(jsonb_agg(z.nm order by md5(z.nm)), '[]') from (select distinct m.name nm from review_marks m
          where m.iteration_id = p_iteration and m.target = n.id and m.name is not null and m.name is distinct from n.name) z),
      'comments', (select coalesce(jsonb_agg(m.comment order by md5(m.comment)), '[]') from review_marks m
          where m.iteration_id = p_iteration and m.target = n.id and m.comment is not null),
      'reworded', exists (select 1 from review_marks m where m.iteration_id = p_iteration and m.target = n.id and m.mark = 'reword'),
      'retired', exists (select 1 from review_marks m where m.iteration_id = p_iteration and m.target = n.id and m.mark = 'retire'),
      'room', (select x.settled ->> (n.id::text) from sg_runs x where x.iteration_id = p_iteration and x.step = 'still_true' limit 1),
      'edited', n.edited, 'archived', n.edited and n.archived,
      'choice', ch -> (n.id::text)) order by n.g), '[]') into rows_ from now_ n;
  -- New ones: suggestions in this review, the same words together, then open proposals.
  with ideas as (
    select 'i:' || min(id::text) k, kind, value_id, max(name) name, min(body) body, count(*) n, 0 src
      from review_ideas where iteration_id = p_iteration group by kind, value_id, lower(btrim(body)), lower(btrim(coalesce(name, '')))
    union all
    select 'p:' || p.id, case when p.kind = 'value' then 'value' else 'behavior' end,
        case when p.kind = 'behavior' then (select bv.value_id from behavior_values bv where bv.behavior_id = p.record_id limit 1) end,
        null, p.body, 1, 1
      from proposals p where p.org_id = r.org_id and ((p.kind = 'behavior' and p.type = 'new_behavior') or (p.kind = 'value' and p.type = 'new_value'))
        and (not again and p.state = 'open' or again and (ch ? ('p:' || p.id) or p.chosen_at = r.finished_at or p.state = 'open' and p.created_at <= r.finished_at))
  )
  select coalesce(jsonb_agg(jsonb_build_object('key', k, 'kind', kind, 'value_id', value_id, 'name', name, 'text', body, 'n', n, 'choice', ch -> k,
        -- Added before this release and not findable by name: it is changed on its own page.
        'own_page', again and r.made is null and r.choices -> k ->> 'action' = 'add' and made_ -> k is null,
        'edited', again and made_ -> k ->> 'row' is not null and made_ -> k -> 'left' is distinct from review_row(r.org_id, kind, (made_ -> k ->> 'row')::uuid),
        'now', case when again and made_ -> k ->> 'row' is not null then review_row(r.org_id, kind, (made_ -> k ->> 'row')::uuid) end)
      order by kind, src, md5(body)), '[]') into fresh from ideas;
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name) order by v.position, v.name), '[]') into vals from values_ v where v.org_id = r.org_id and not v.archived;
  return jsonb_build_object('id', p_iteration, 'what', r.what, 'finished', r.finished_at is not null and not again, 'reopened', again,
    'closed_at', i.ended_at, 'status', i.status,
    'responded', (select count(*) from session_people where iteration_id = p_iteration and status in ('present', 'late', 'early')),
    'invited', coalesce(i.async_invited, cardinality(i.live_invites), 0),
    'items', rows_, 'new', fresh, 'values', vals);
end $function$;
CREATE OR REPLACE FUNCTION public.review_finish(p_iteration uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r culture_reviews; i iterations; o uuid; c record; ch jsonb; a text; nm text; tx text; pid uuid; vid uuid; nid uuid; n int;
  b behaviors; v values_; p proposals; kb int := 0; kv int := 0; changed jsonb := '[]'; added jsonb := '[]'; gone jsonb := '[]';
  newvals jsonb := '[]'; other jsonb := '[]'; refine jsonb := '[]'; cards jsonb := '[]'; turned jsonb := '[]'; made_ jsonb := '{}'; ideas jsonb; lines jsonb; wording text; made int; sys uuid; board uuid; card uuid; e jsonb;
begin
  r := review_for_settle(p_iteration);
  select * into r from culture_reviews where iteration_id = p_iteration for update;
  if r.finished_at is not null then raise exception 'This review is finished.'; end if;
  o := r.org_id;
  select * into i from iterations where id = p_iteration;
  perform pg_advisory_xact_lock(hashtext('behaviors-' || o));
  -- The totals this review is settled with, kept as they are from here on.
  update culture_reviews set tallies = (select coalesce(jsonb_object_agg(x.id, review_tallied(p_iteration, x.id::uuid, true)), '{}')
      from (select t.j ->> 'id' id from jsonb_array_elements(r.content -> 'values') t(j)
            union select t.j ->> 'id' from jsonb_array_elements(r.content -> 'items') t(j)) x)
   where iteration_id = p_iteration;

  -- Values first, so new behaviors can sit under a new name.
  for c in select t.e, t.n from jsonb_array_elements(r.content -> 'values') with ordinality t(e, n) where r.what <> 'behaviors' order by t.n loop
    select * into v from values_ where id = (c.e ->> 'id')::uuid and org_id = o;
    continue when v.id is null or v.archived;
    ch := r.choices -> v.id::text; a := ch ->> 'action'; pid := nullif(ch ->> 'from', '')::uuid;
    if a = 'keep' then update values_ set is_example = false where id = v.id; kv := kv + 1;
    elsif a = 'accept' then
      nm := coalesce(nullif(btrim(ch ->> 'name'), ''), v.name); tx := coalesce(nullif(btrim(ch ->> 'text'), ''), v.description);
      if exists (select 1 from values_ x where x.org_id = o and x.id <> v.id and lower(btrim(x.name)) = lower(nm)) then raise exception 'There is already a value called %.', nm; end if;
      update values_ set name = nm, description = tx, is_example = false where id = v.id;
      changed := changed || jsonb_build_object('title', nm, 'was', case when nm <> v.name then v.name end, 'value', true, 'text', tx, 'note', review_tally(review_counts(p_iteration, v.id)));
    elsif a = 'archive' then
      update values_ set archived = true where id = v.id;
      gone := gone || jsonb_build_object('title', v.name, 'value', true, 'note', review_tally(review_counts(p_iteration, v.id)));
    elsif a = 'refine' then refine := refine || to_jsonb(v.name); cards := cards || jsonb_build_object('title', v.name, 'key', v.id);
    end if;
    if a in ('keep', 'accept', 'archive') then
      for p in select * from proposals where org_id = o and kind = 'value' and record_id = v.id and type = 'change' and state = 'open' loop
        perform review_close_proposal(p.id, a = 'accept' and p.id = pid);
      end loop;
    end if;
    -- Wording for a value shows in the recap only.
    select coalesce(jsonb_agg(w order by md5(w)), '[]') into lines from (select distinct btrim(words) w from review_marks
      where iteration_id = p_iteration and target = v.id and words is not null
        and btrim(words) is distinct from btrim(coalesce(case when a = 'accept' then ch ->> 'text' else v.description end, v.description, ''))
        and btrim(words) is distinct from btrim(coalesce(v.description, ''))
        and btrim(words) is distinct from btrim(coalesce(ch ->> 'from_text', ''))) x;
    select lines || coalesce(jsonb_agg('Name: ' || z.nm order by md5(z.nm)), '[]') into lines from (select distinct name nm from review_marks
      where iteration_id = p_iteration and target = v.id and name is not null and name is distinct from case when a = 'accept' then nm else v.name end) z;
    if jsonb_array_length(lines) > 0 then other := other || jsonb_build_object('title', v.name, 'value', true, 'lines', lines); end if;
  end loop;

  for c in select t.e, t.n from jsonb_array_elements(r.content -> 'items') with ordinality t(e, n) where r.what <> 'values' order by t.n loop
    select * into b from behaviors where id = (c.e ->> 'id')::uuid and org_id = o;
    continue when b.id is null or coalesce(b.archived, false);
    ch := r.choices -> b.id::text; a := ch ->> 'action'; pid := nullif(ch ->> 'from', '')::uuid;
    nm := coalesce(nullif(btrim(ch ->> 'name'), ''), b.title); tx := coalesce(nullif(btrim(ch ->> 'text'), ''), b.description);
    if a = 'keep' then update behaviors set is_example = false, is_draft = false where id = b.id; kb := kb + 1;
    elsif a = 'accept' then
      update behaviors set title = nm, description = tx, is_example = false, is_draft = false where id = b.id;
      changed := changed || jsonb_build_object('title', b.number || '. ' || nm, 'was', case when nm <> b.title then b.title end, 'text', tx, 'note', review_tally(review_counts(p_iteration, b.id)));
    elsif a = 'archive' then
      update behaviors set archived = true where id = b.id;
      gone := gone || jsonb_build_object('title', b.number || '. ' || b.title, 'note', review_tally(review_counts(p_iteration, b.id)));
    elsif a = 'refine' then refine := refine || to_jsonb(b.title); cards := cards || jsonb_build_object('title', b.title, 'behavior', b.id, 'key', b.id);
    end if;
    if a in ('keep', 'accept', 'archive') then
      for p in select * from proposals where org_id = o and kind = 'behavior' and record_id = b.id and type = 'change' and state = 'open' loop
        perform review_close_proposal(p.id, a = 'accept' and p.id = pid);
      end loop;
    end if;
    -- Wording for a behavior that wasn't used shows in the recap only, like a value's. A review makes no proposals.
    select coalesce(jsonb_agg(w order by md5(w)), '[]') into lines from (select distinct btrim(words) w from review_marks
      where iteration_id = p_iteration and target = b.id and words is not null
        and btrim(words) is distinct from btrim(case when a = 'accept' then tx else b.description end)
        and btrim(words) is distinct from btrim(b.description)
        and btrim(words) is distinct from btrim(coalesce(ch ->> 'from_text', ''))) x;
    select lines || coalesce(jsonb_agg('Name: ' || z.nm order by md5(z.nm)), '[]') into lines from (select distinct name nm from review_marks
      where iteration_id = p_iteration and target = b.id and name is not null and name is distinct from case when a = 'accept' then nm else b.title end) z;
    if jsonb_array_length(lines) > 0 then other := other || jsonb_build_object('title', b.number || '. ' || case when a = 'accept' then nm else b.title end, 'lines', lines); end if;
  end loop;

  -- New values and behaviors.
  for c in select key k, value v from jsonb_each(r.choices) where key like 'i:%' or key like 'p:%' order by key loop
    ch := c.v; a := ch ->> 'action'; pid := null; nid := null;
    if c.k like 'p:%' then
      select * into p from proposals where id = substr(c.k, 3)::uuid and org_id = o and state = 'open';
      continue when p.id is null;
      pid := p.id; tx := p.body; vid := case when p.kind = 'behavior' then (select value_id from behavior_values where behavior_id = p.record_id limit 1) end;
      nm := case when p.kind = 'value' then 'value' else 'behavior' end;
    else
      select kind, value_id, body into nm, vid, tx from review_ideas where id = substr(c.k, 3)::uuid and iteration_id = p_iteration;
      continue when nm is null;
    end if;
    tx := coalesce(nullif(btrim(ch ->> 'text'), ''), tx);
    vid := coalesce(nullif(ch ->> 'value_id', '')::uuid, vid);
    if a = 'add' then
      if nm = 'value' then
        nm := nullif(btrim(ch ->> 'name'), '');
        if nm is null then raise exception 'Give the new value a name.'; end if;
        if exists (select 1 from values_ x where x.org_id = o and lower(btrim(x.name)) = lower(nm)) then raise exception 'There is already a value called %.', nm; end if;
        insert into values_ (org_id, name, description, position, is_example)
          values (o, nm, tx, (select coalesce(max(position), 0) + 1 from values_ where org_id = o), false) returning id into nid;
        newvals := newvals || jsonb_build_object('title', nm, 'text', tx, 'note', 'Added');
      else
        nm := nullif(btrim(ch ->> 'name'), '');
        if nm is null then raise exception 'Give the new behavior a name.'; end if;
        select coalesce(max(number), 0) + 1 into n from behaviors where org_id = o;
        insert into behaviors (org_id, number, title, description, is_draft, is_example) values (o, n, nm, tx, false, false) returning id into nid;
        if vid is not null and exists (select 1 from values_ where id = vid and org_id = o) then insert into behavior_values (behavior_id, value_id) values (nid, vid); end if;
        added := added || jsonb_build_object('title', n || '. ' || nm, 'text', tx, 'note', (select name from values_ where id = vid and org_id = o));
      end if;
      made_ := made_ || jsonb_build_object(c.k, jsonb_build_object('row', nid));
      if pid is not null then perform review_close_proposal(pid, true); end if;
    elsif a = 'refine' then
      refine := refine || to_jsonb(coalesce(nullif(btrim(ch ->> 'name'), ''), tx)); cards := cards || jsonb_build_object('title', coalesce(nullif(btrim(ch ->> 'name'), ''), tx), 'key', c.k);
    elsif a = 'not_now' and pid is not null then
      perform review_close_proposal(pid, false);
      if nm = 'behavior' then turned := turned || jsonb_build_object('title', tx, 'value', (select name from values_ where id = vid and org_id = o)); end if;
    end if;
  end loop;
  -- Suggested behaviors neither added nor sent to Refine are listed, so none disappear.
  select coalesce(jsonb_agg(jsonb_build_object('title', x.body, 'value', (select name from values_ where id = x.value_id and org_id = o)) order by md5(x.body)), '[]') into ideas
    from (select min(id::text) k, value_id, min(body) body from review_ideas where iteration_id = p_iteration and kind = 'behavior'
           group by value_id, lower(btrim(body)), lower(btrim(coalesce(name, '')))) x
   where coalesce(r.choices -> ('i:' || x.k) ->> 'action', '') not in ('add', 'refine');
  -- Suggested values not added show in the recap.
  for c in select name, body from review_ideas where iteration_id = p_iteration and kind = 'value' order by md5(body) loop
    continue when exists (select 1 from jsonb_array_elements(newvals) x where lower(x ->> 'title') = lower(coalesce(c.name, '')) or x ->> 'text' = c.body);
    newvals := newvals || jsonb_build_object('title', coalesce(c.name, c.body), 'text', case when c.name is not null and c.name <> c.body then c.body end, 'note', 'Not now');
  end loop;

  -- Taken to Refine: cards on a new board.
  select id into sys from system_categories where org_id = o and seeded_from = 'culture_refine' and not archived limit 1;
  if jsonb_array_length(cards) > 0 and sys is not null then
    perform pg_advisory_xact_lock(hashtext('board:' || o::text));
    update boards set status = 'closed', closed_at = now(), seq = seq + 1, vote = case when vote in ('open', 'paused') then 'closed' else vote end
     where org_id = o and scope = 'culture' and status = 'open';
    board := board_make(o, 'culture', sys);
    for e in select x from jsonb_array_elements(cards) x loop
      insert into board_cards (board_id, state, behavior_id, title) values (board, 'in', (e ->> 'behavior')::uuid, left(e ->> 'title', 300)) returning id into card;
      insert into board_notes (board_id, card_id, named, body, by_user) values (board, card, false, left(e ->> 'title', 500), null);
      made_ := made_ || jsonb_build_object(e ->> 'key', coalesce(made_ -> (e ->> 'key'), '{}') || jsonb_build_object('card', card));
    end loop;
  end if;

  update culture_reviews set made = review_left(r, made_) where iteration_id = p_iteration;
  update organizations set has_example_content = false where id = o and has_example_content;

  update culture_reviews set finished_at = now(), finished_by = auth.uid(), recap = jsonb_build_object(
    'date', now(), 'responded', (select count(*) from session_people where iteration_id = p_iteration and status in ('present', 'late', 'early')),
    'invited', coalesce(i.async_invited, cardinality(i.live_invites), 0),
    'changed', changed, 'added', added, 'archived', gone, 'kept', jsonb_build_object('behaviors', kb, 'values', kv),
    'values', newvals, 'ideas', ideas || turned, 'other', other, 'refine', refine)
   where iteration_id = p_iteration;
  -- One recap for everyone who answered. The email goes from the portal, so the digest leaves it alone.
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text, digested_at)
  select o, u, 'review_recap', 'review', p_iteration, auth.uid(), 'Culture review: what was decided', now() from review_answered(p_iteration) u;
end $function$;

/* ------------------------------------------------- unmarked counts as Keep */

-- Someone who said they're done and left something unmarked counts as one Keep. It is worked out when counting, so
-- review_marks holds only what people really marked. Finish keeps the totals it was settled with.
alter table culture_reviews add column if not exists tallies jsonb;

-- The Keeps assumed for one value or behavior. In a live review joining the room marks a person present, so nothing is
-- assumed until marking is over: the room is shown, the session has ended, or it is being finished.
create or replace function review_assumed(p_iteration uuid, p_target uuid, p_closing boolean default false)
returns bigint language sql stable security definer set search_path = public as $$
  select count(distinct p.user_id) from culture_reviews r
    join iterations i on i.id = r.iteration_id
    join session_people p on p.iteration_id = r.iteration_id and p.status in ('present', 'late', 'early')
   where r.iteration_id = p_iteration
     and ((r.what <> 'behaviors' and exists (select 1 from jsonb_array_elements(r.content -> 'values') e where e ->> 'id' = p_target::text))
       or (r.what <> 'values' and exists (select 1 from jsonb_array_elements(r.content -> 'items') e where e ->> 'id' = p_target::text)))
     -- A review finished before this release keeps what was marked.
     and r.finished_at is null
     and (p_closing or i.async_until is not null or i.status is distinct from 'live' or i.started_at <= now() - interval '12 hours'
       or exists (select 1 from sg_runs x where x.iteration_id = p_iteration and x.step = 'still_true' and 0 = any (x.shown)))
     and not exists (select 1 from review_marks m where m.iteration_id = p_iteration and m.user_id = p.user_id and m.target = p_target);
$$;
revoke execute on function review_assumed(uuid, uuid, boolean) from public, anon, authenticated;

create or replace function review_tallied(p_iteration uuid, p_target uuid, p_closing boolean default false)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when m.n + a.n >= 3 then jsonb_build_object('keep', m.keep + a.n, 'reword', m.reword, 'retire', m.retire) end
    from (select count(*) n, count(*) filter (where mark = 'keep') keep, count(*) filter (where mark = 'reword') reword,
            count(*) filter (where mark = 'retire') retire
            from review_marks where iteration_id = p_iteration and target = p_target) m,
         (select review_assumed(p_iteration, p_target, p_closing) n) a;
$$;
revoke execute on function review_tallied(uuid, uuid, boolean) from public, anon, authenticated;

create or replace function review_counts(p_iteration uuid, p_target uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when r.tallies is null then review_tallied(p_iteration, p_target)
              else nullif(r.tallies -> p_target::text, 'null'::jsonb) end
    from culture_reviews r where r.iteration_id = p_iteration;
$$;
revoke execute on function review_counts(uuid, uuid) from public, anon, authenticated;

-- The live room shows the review's totals, assumed Keeps included.
do $$
declare d text := replace(pg_get_functiondef('sg_view(uuid)'::regprocedure), E'\r', '');
  was text := $a$results := results || jsonb_build_object(c -> 'items' -> i ->> 'key', sg_counts(p_run, i, 0));$a$;
  now_ text := $a$results := results || jsonb_build_object(c -> 'items' -> i ->> 'key',
          case when exists (select 1 from culture_reviews where iteration_id = x.iteration_id)
            then review_counts(x.iteration_id, (c -> 'items' -> i ->> 'key')::uuid) else sg_counts(p_run, i, 0) end);$a$;
begin
  if position('review_counts' in d) > 0 then return; end if;
  if position(was in d) = 0 then raise exception 'Nothing to change in sg_view'; end if;
  execute replace(d, was, now_);
end $$;

/* ------------------------------------------- change what was decided */

-- `made` records what each choice created or changed, so a later change finds the same row and card. Null for a review
-- finished before this release. `redo` holds changes not saved yet; null when nobody has reopened it.
alter table culture_reviews add column if not exists made jsonb;
alter table culture_reviews add column if not exists redo jsonb;
alter table culture_reviews add column if not exists updated_by uuid;

-- One value or behavior as it stands.
create or replace function review_row(o uuid, p_kind text, p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', name, 'text', description, 'archived', archived) from values_ where p_kind = 'value' and id = p_id and org_id = o
  union all
  select jsonb_build_object('name', title, 'text', description, 'archived', coalesce(archived, false)) from behaviors where p_kind = 'behavior' and id = p_id and org_id = o;
$$;
revoke execute on function review_row(uuid, text, uuid) from public, anon, authenticated;

-- What a choice asks for, leaving out what only says where the words came from.
create or replace function review_asks(c jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select case when c is null then null
    when c ->> 'action' in ('accept', 'add') then jsonb_build_object('a', c ->> 'action', 'n', btrim(coalesce(c ->> 'name', '')), 't', btrim(coalesce(c ->> 'text', '')),
      'v', case when c ->> 'action' = 'add' then nullif(c ->> 'value_id', '') end)
    else jsonb_build_object('a', c ->> 'action') end;
$$;
revoke execute on function review_asks(jsonb) from public, anon, authenticated;

-- The records for a review, made up where it has none: the row a choice added is found by its name only when exactly one
-- matches, and what each row was left as is worked out from what was chosen.
create or replace function review_made(r culture_reviews)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m jsonb := '{}'; c record; ch jsonb; a text; kind text; nm text; ids uuid[];
begin
  if r.made is not null then return r.made; end if;
  for c in select 'value' k, e from jsonb_array_elements(r.content -> 'values') t(e)
           union all select 'behavior', e from jsonb_array_elements(r.content -> 'items') t(e) loop
    ch := r.choices -> (c.e ->> 'id'); a := ch ->> 'action';
    nm := coalesce(c.e ->> 'name', c.e ->> 'title');
    m := m || jsonb_build_object(c.e ->> 'id', jsonb_build_object('left', jsonb_build_object(
      'name', case when a = 'accept' then coalesce(nullif(btrim(ch ->> 'name'), ''), nm) else nm end,
      'text', case when a = 'accept' then coalesce(nullif(btrim(ch ->> 'text'), ''), c.e ->> 'text') else c.e ->> 'text' end,
      'archived', coalesce(a = 'archive', false))));
  end loop;
  for c in select key k, value v from jsonb_each(r.choices) where (key like 'i:%' or key like 'p:%') and value ->> 'action' = 'add' loop
    kind := case when c.k like 'p:%' then (select p.kind from proposals p where p.id = substr(c.k, 3)::uuid)
                 else (select x.kind from review_ideas x where x.id = substr(c.k, 3)::uuid) end;
    nm := lower(btrim(c.v ->> 'name'));
    if kind = 'value' then ids := array(select id from values_ where org_id = r.org_id and lower(btrim(name)) = nm);
    else ids := array(select id from behaviors where org_id = r.org_id and lower(btrim(title)) = nm); end if;
    if cardinality(ids) = 1 then
      m := m || jsonb_build_object(c.k, jsonb_build_object('row', ids[1], 'left', jsonb_build_object(
        'name', btrim(c.v ->> 'name'), 'text', coalesce(nullif(btrim(c.v ->> 'text'), ''), review_row(r.org_id, kind, ids[1]) ->> 'text'), 'archived', false)));
    end if;
  end loop;
  return m;
end $$;
revoke execute on function review_made(culture_reviews) from public, anon, authenticated;

-- What each row was left as, written down when a review is finished or saved.
create or replace function review_left(r culture_reviews, p_made jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m jsonb := coalesce(p_made, '{}'); c record; now_ jsonb;
begin
  for c in select e ->> 'id' k, 'value' kind, (e ->> 'id')::uuid id from jsonb_array_elements(r.content -> 'values') t(e)
           union all select e ->> 'id', 'behavior', (e ->> 'id')::uuid from jsonb_array_elements(r.content -> 'items') t(e)
           union all select key, coalesce((select 'value' from values_ v where v.id = (value ->> 'row')::uuid), 'behavior'), (value ->> 'row')::uuid
             from jsonb_each(m) where value ->> 'row' is not null loop
    now_ := review_row(r.org_id, c.kind, c.id);
    if now_ is not null then m := m || jsonb_build_object(c.k, coalesce(m -> c.k, '{}') || jsonb_build_object('left', now_)); end if;
  end loop;
  return m;
end $$;
revoke execute on function review_left(culture_reviews, jsonb) from public, anon, authenticated;

-- Only the latest finished review, and not while another is open or waiting to be settled.
create or replace function review_reopenable(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from culture_reviews r where r.iteration_id = p_iteration and r.finished_at is not null
    and not exists (select 1 from culture_reviews d where d.org_id = r.org_id and d.finished_at > r.finished_at)
    and not exists (select 1 from culture_reviews x join iterations i on i.id = x.iteration_id
      where x.org_id = r.org_id and x.finished_at is null and not coalesce(i.live_here, false) and not i.is_draft
        and not exists (select 1 from culture_reviews d where d.org_id = x.org_id and d.finished_at > x.created_at)
        and ((i.status = 'open' and i.async_until > now()) or (i.status = 'live' and i.started_at > now() - interval '12 hours')
          or exists (select 1 from review_answered(x.iteration_id)))));
$$;
revoke execute on function review_reopenable(uuid) from public, anon, authenticated;

-- The review, held, for someone who may change what it decided.
create or replace function review_to_change(p_iteration uuid)
returns culture_reviews language plpgsql security definer set search_path = public as $$
declare r culture_reviews;
begin
  select * into r from culture_reviews where iteration_id = p_iteration for update;
  if r.iteration_id is null or not coalesce(can_edit(r.org_id), false) then raise exception 'A champion or admin changes what was decided.'; end if;
  if not review_reopenable(p_iteration) then raise exception 'Only the latest finished review can be changed, and not while another is open.'; end if;
  return r;
end $$;
revoke execute on function review_to_change(uuid) from public, anon, authenticated;

create or replace function review_change(p_iteration uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform review_to_change(p_iteration);
  update culture_reviews set redo = coalesce(redo, choices) where iteration_id = p_iteration;
end $$;
revoke execute on function review_change(uuid) from public, anon;
grant execute on function review_change(uuid) to authenticated;

create or replace function review_change_cancel(p_iteration uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r culture_reviews;
begin
  select * into r from culture_reviews where iteration_id = p_iteration;
  if r.iteration_id is null or not coalesce(can_edit(r.org_id), false) then raise exception 'A champion or admin changes what was decided.'; end if;
  update culture_reviews set redo = null where iteration_id = p_iteration;
end $$;
revoke execute on function review_change_cancel(uuid) from public, anon;
grant execute on function review_change_cancel(uuid) to authenticated;

create or replace function review_choose(p_iteration uuid, p_key text, p_choice jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare r culture_reviews;
begin
  r := review_for_settle(p_iteration);
  if r.finished_at is not null then
    r := review_to_change(p_iteration);
    if r.redo is null then raise exception 'This review is finished.'; end if;
  end if;
  if p_choice is not null and coalesce(p_choice ->> 'action', '') not in ('keep', 'accept', 'add', 'refine', 'archive', 'not_now') then
    raise exception 'Pick what to do with it.';
  end if;
  if r.finished_at is null then
    update culture_reviews set choices = case when p_choice is null then choices - p_key else choices || jsonb_build_object(p_key, p_choice) end
     where iteration_id = p_iteration;
  else
    update culture_reviews set redo = case when p_choice is null then redo - p_key else redo || jsonb_build_object(p_key, p_choice) end
     where iteration_id = p_iteration;
  end if;
end $$;
revoke execute on function review_choose(uuid, text, jsonb) from public, anon;
grant execute on function review_choose(uuid, text, jsonb) to authenticated;

-- A card for something now taken to Refine, on the open culture board, or a new one. Never closes a board.
create or replace function review_card_add(o uuid, p_title text, p_behavior uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare sys uuid; board uuid; card uuid;
begin
  select id into sys from system_categories where org_id = o and seeded_from = 'culture_refine' and not archived limit 1;
  if sys is null or board_off(o, sys) is not null then return null; end if;
  perform pg_advisory_xact_lock(hashtext('board:' || o::text));
  select id into board from boards where org_id = o and scope = 'culture' and status = 'open' order by created_at desc limit 1;
  if board is null then board := board_make(o, 'culture', sys); end if;
  insert into board_cards (board_id, state, behavior_id, title) values (board, 'in', p_behavior, left(p_title, 300)) returning id into card;
  insert into board_notes (board_id, card_id, named, body, by_user) values (board, card, false, left(p_title, 500), null);
  update boards set seq = seq + 1 where id = board;
  return card;
end $$;
revoke execute on function review_card_add(uuid, text, uuid) from public, anon, authenticated;

-- Takes a review's card off its board if nobody has worked on it. False when it was left there.
create or replace function review_card_off(p_card uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare c board_cards;
begin
  select * into c from board_cards where id = p_card for update;
  if c.id is null then return true; end if;
  if c.state is distinct from 'in' or cardinality(c.checks) > 0 or c.became is not null or c.moved_by is not null or c.saved_value is not null
     or (select count(*) from board_notes n where n.card_id = c.id) <> 1
     or exists (select 1 from board_notes n where n.card_id = c.id and (n.moved_by is not null or n.by_user is not null or n.body <> left(c.title, 500)))
     or exists (select 1 from board_votes v join board_notes n on n.id = v.note_id where n.card_id = c.id)
     or exists (select 1 from proposals p where p.board_card_id = c.id) then return false; end if;
  delete from board_cards where id = c.id;
  update boards set seq = seq + 1 where id = c.board_id;
  return true;
end $$;
revoke execute on function review_card_off(uuid) from public, anon, authenticated;

-- A proposal the new choice takes up, whether or not the first finish closed it.
create or replace function review_take_proposal(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p proposals;
begin
  select * into p from proposals where id = p_id for update;
  if p.id is null or p.state = 'chosen' then return; end if;
  if p.state = 'open' then perform review_close_proposal(p_id, true); return; end if;
  update proposals set state = 'chosen', chosen_by = auth.uid(), chosen_at = now(), declined_at = null where id = p_id;
  insert into record_comments (org_id, kind, record_id, user_id, body) values (p.org_id, p.kind, p.record_id, auth.uid(), 'Adopted "' || p.short || '" in the Culture review.');
  insert into record_events (org_id, kind, record_id, field, to_val, via, by) values (p.org_id, p.kind, p.record_id, 'adopted', p.short, 'portal', auth.uid());
end $$;
revoke execute on function review_take_proposal(uuid) from public, anon, authenticated;

-- The recap for what stands now, written the way Finish writes it.
create or replace function review_recap_build(r culture_reviews)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o uuid := r.org_id; c record; ch jsonb; a text; nm text; tx text; vid uuid; kind text; b behaviors; v values_; lines jsonb; ideas jsonb;
  kb int := 0; kv int := 0; changed jsonb := '[]'; added jsonb := '[]'; gone jsonb := '[]'; newvals jsonb := '[]'; other jsonb := '[]';
  refine jsonb := '[]'; turned jsonb := '[]';
begin
  for c in select t.e, t.n from jsonb_array_elements(r.content -> 'values') with ordinality t(e, n) where r.what <> 'behaviors' order by t.n loop
    select * into v from values_ where id = (c.e ->> 'id')::uuid and org_id = o;
    continue when v.id is null;
    ch := r.choices -> v.id::text; a := ch ->> 'action';
    nm := coalesce(nullif(btrim(ch ->> 'name'), ''), c.e ->> 'name'); tx := coalesce(nullif(btrim(ch ->> 'text'), ''), c.e ->> 'text');
    if a = 'keep' then kv := kv + 1;
    elsif a = 'accept' then changed := changed || jsonb_build_object('title', nm, 'was', case when nm <> c.e ->> 'name' then c.e ->> 'name' end,
      'value', true, 'text', tx, 'note', review_tally(review_counts(r.iteration_id, v.id)));
    elsif a = 'archive' then gone := gone || jsonb_build_object('title', c.e ->> 'name', 'value', true, 'note', review_tally(review_counts(r.iteration_id, v.id)));
    elsif a = 'refine' then refine := refine || to_jsonb(c.e ->> 'name');
    end if;
    select coalesce(jsonb_agg(w order by md5(w)), '[]') into lines from (select distinct btrim(words) w from review_marks
      where iteration_id = r.iteration_id and target = v.id and words is not null
        and btrim(words) is distinct from btrim(coalesce(case when a = 'accept' then tx else c.e ->> 'text' end, ''))
        and btrim(words) is distinct from btrim(coalesce(c.e ->> 'text', ''))
        and btrim(words) is distinct from btrim(coalesce(ch ->> 'from_text', ''))) x;
    select lines || coalesce(jsonb_agg('Name: ' || z.nm order by md5(z.nm)), '[]') into lines from (select distinct name nm from review_marks
      where iteration_id = r.iteration_id and target = v.id and name is not null and name is distinct from case when a = 'accept' then nm else c.e ->> 'name' end) z;
    if jsonb_array_length(lines) > 0 then other := other || jsonb_build_object('title', c.e ->> 'name', 'value', true, 'lines', lines); end if;
  end loop;

  for c in select t.e, t.n from jsonb_array_elements(r.content -> 'items') with ordinality t(e, n) where r.what <> 'values' order by t.n loop
    select * into b from behaviors where id = (c.e ->> 'id')::uuid and org_id = o;
    continue when b.id is null;
    ch := r.choices -> b.id::text; a := ch ->> 'action';
    nm := coalesce(nullif(btrim(ch ->> 'name'), ''), c.e ->> 'title'); tx := coalesce(nullif(btrim(ch ->> 'text'), ''), c.e ->> 'text');
    if a = 'keep' then kb := kb + 1;
    elsif a = 'accept' then changed := changed || jsonb_build_object('title', b.number || '. ' || nm, 'was', case when nm <> c.e ->> 'title' then c.e ->> 'title' end,
      'text', tx, 'note', review_tally(review_counts(r.iteration_id, b.id)));
    elsif a = 'archive' then gone := gone || jsonb_build_object('title', b.number || '. ' || (c.e ->> 'title'), 'note', review_tally(review_counts(r.iteration_id, b.id)));
    elsif a = 'refine' then refine := refine || to_jsonb(c.e ->> 'title');
    end if;
    select coalesce(jsonb_agg(w order by md5(w)), '[]') into lines from (select distinct btrim(words) w from review_marks
      where iteration_id = r.iteration_id and target = b.id and words is not null
        and btrim(words) is distinct from btrim(case when a = 'accept' then tx else c.e ->> 'text' end)
        and btrim(words) is distinct from btrim(c.e ->> 'text')
        and btrim(words) is distinct from btrim(coalesce(ch ->> 'from_text', ''))) x;
    select lines || coalesce(jsonb_agg('Name: ' || z.nm order by md5(z.nm)), '[]') into lines from (select distinct name nm from review_marks
      where iteration_id = r.iteration_id and target = b.id and name is not null and name is distinct from case when a = 'accept' then nm else c.e ->> 'title' end) z;
    if jsonb_array_length(lines) > 0 then other := other || jsonb_build_object('title', b.number || '. ' || case when a = 'accept' then nm else c.e ->> 'title' end, 'lines', lines); end if;
  end loop;

  for c in select key k, value v from jsonb_each(r.choices) where key like 'i:%' or key like 'p:%' order by key loop
    ch := c.v; a := ch ->> 'action'; kind := null; vid := null; tx := null;
    if c.k like 'p:%' then
      select p.kind, p.body, case when p.kind = 'behavior' then (select value_id from behavior_values where behavior_id = p.record_id limit 1) end
        into kind, tx, vid from proposals p where p.id = substr(c.k, 3)::uuid and p.org_id = o;
    else
      select i.kind, i.value_id, i.body into kind, vid, tx from review_ideas i where i.id = substr(c.k, 3)::uuid and i.iteration_id = r.iteration_id;
    end if;
    continue when kind is null;
    tx := coalesce(nullif(btrim(ch ->> 'text'), ''), tx); vid := coalesce(nullif(ch ->> 'value_id', '')::uuid, vid);
    nm := nullif(btrim(ch ->> 'name'), '');
    if a = 'add' and kind = 'value' then newvals := newvals || jsonb_build_object('title', nm, 'text', tx, 'note', 'Added');
    elsif a = 'add' then
      added := added || jsonb_build_object('title', coalesce((select x.number || '. ' from behaviors x where x.id = (r.made -> c.k ->> 'row')::uuid), '') || nm,
        'text', tx, 'note', (select name from values_ where id = vid and org_id = o));
    elsif a = 'refine' then refine := refine || to_jsonb(coalesce(nm, tx));
    elsif a = 'not_now' and c.k like 'p:%' and kind = 'behavior' then
      turned := turned || jsonb_build_object('title', tx, 'value', (select name from values_ where id = vid and org_id = o));
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('title', x.body, 'value', (select name from values_ where id = x.value_id and org_id = o)) order by md5(x.body)), '[]') into ideas
    from (select min(id::text) k, value_id, min(body) body from review_ideas where iteration_id = r.iteration_id and review_ideas.kind = 'behavior'
           group by value_id, lower(btrim(body)), lower(btrim(coalesce(name, '')))) x
   where coalesce(r.choices -> ('i:' || x.k) ->> 'action', '') not in ('add', 'refine');
  for c in select name, body from review_ideas where iteration_id = r.iteration_id and review_ideas.kind = 'value' order by md5(body) loop
    continue when exists (select 1 from jsonb_array_elements(newvals) x where lower(x ->> 'title') = lower(coalesce(c.name, '')) or x ->> 'text' = c.body);
    newvals := newvals || jsonb_build_object('title', coalesce(c.name, c.body), 'text', case when c.name is not null and c.name <> c.body then c.body end, 'note', 'Not now');
  end loop;

  return coalesce(r.recap, '{}') || jsonb_build_object('updated', now(), 'changed', changed, 'added', added, 'archived', gone,
    'kept', jsonb_build_object('behaviors', kb, 'values', kv), 'values', newvals, 'ideas', ideas || turned, 'other', other, 'refine', refine);
end $$;
revoke execute on function review_recap_build(culture_reviews) from public, anon, authenticated;

-- Save: only the choices that changed are applied, old against new, in one go.
create or replace function review_save(p_iteration uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r culture_reviews; o uuid; m jsonb; c record; oc jsonb; nc jsonb; oa text; na text; knd text; rid uuid; row_ jsonb; left_ jsonb; edited boolean;
  nm text; tx text; vid uuid; oname text; otext text; pid uuid; card uuid; p proposals; n int; any_ boolean := false; stayed text[] := '{}'; no_board boolean := false; title text; touched jsonb := '{}';
begin
  select * into r from culture_reviews where iteration_id = p_iteration;
  if r.iteration_id is null or not coalesce(can_edit(r.org_id), false) then raise exception 'A champion or admin changes what was decided.'; end if;
  if r.redo is null then return jsonb_build_object('changed', false); end if;
  r := review_to_change(p_iteration);
  if r.redo is null then return jsonb_build_object('changed', false); end if;
  o := r.org_id;
  perform pg_advisory_xact_lock(hashtext('behaviors-' || o));
  m := review_made(r);

  -- Values first, then behaviors, then what was added.
  for c in select 1 g, t.n, t.e ->> 'id' k, 'value' kind, t.e from jsonb_array_elements(r.content -> 'values') with ordinality t(e, n)
           union all select 2, t.n, t.e ->> 'id', 'behavior', t.e from jsonb_array_elements(r.content -> 'items') with ordinality t(e, n)
           union all select 3, row_number() over (order by k.key), k.key, null, null from jsonb_object_keys(r.redo) k(key) where k.key like 'i:%' or k.key like 'p:%'
           order by 1, 2 loop
    oc := r.choices -> c.k; nc := r.redo -> c.k; oa := oc ->> 'action'; na := nc ->> 'action';
    continue when na is null or review_asks(oc) is not distinct from review_asks(nc);
    pid := null; card := (m -> c.k ->> 'card')::uuid;
    -- A review with no record of its cards: they are on the board that finish made.
    if card is null and oa = 'refine' and r.made is null then
      select k.id into card from board_cards k join boards bd on bd.id = k.board_id
       where bd.org_id = o and bd.scope = 'culture' and bd.created_at = r.finished_at
         and (k.behavior_id::text = c.k or k.title = left(coalesce(c.e ->> 'name', c.e ->> 'title', nullif(btrim(oc ->> 'name'), ''), oc ->> 'text'), 300)) limit 1;
    end if;

    if c.kind is not null then
      rid := c.k::uuid; knd := c.kind; row_ := review_row(o, knd, rid);
      continue when row_ is null;
      any_ := true;
      left_ := m -> c.k -> 'left'; edited := left_ is not null and left_ is distinct from row_;
      oname := coalesce(c.e ->> 'name', c.e ->> 'title'); otext := c.e ->> 'text';
      -- The words: the new ones, or back to what the review started with, or left as they are.
      if na = 'accept' then nm := coalesce(nullif(btrim(nc ->> 'name'), ''), oname); tx := coalesce(nullif(btrim(nc ->> 'text'), ''), otext);
      elsif oa = 'accept' and not edited then nm := oname; tx := otext;
      else nm := row_ ->> 'name'; tx := row_ ->> 'text'; end if;
      if knd = 'value' then
        if nm <> row_ ->> 'name' and exists (select 1 from values_ x where x.org_id = o and x.id <> rid and lower(btrim(x.name)) = lower(nm)) then
          raise exception 'There is already a value called %.', nm; end if;
        update values_ x set name = nm, description = tx, archived = (na = 'archive'), is_example = case when na in ('keep', 'accept') then false else x.is_example end where x.id = c.k::uuid;
      else
        update behaviors x set title = nm, description = tx, archived = (na = 'archive'),
          is_example = case when na in ('keep', 'accept') then false else x.is_example end,
          is_draft = case when na in ('keep', 'accept') then false else x.is_draft end where x.id = c.k::uuid;
      end if;
      if na in ('keep', 'accept', 'archive') then
        for p in select * from proposals x where x.org_id = o and x.kind = c.kind and x.record_id = c.k::uuid and x.type = 'change' and x.state = 'open' and x.created_at <= r.finished_at loop
          perform review_close_proposal(p.id, na = 'accept' and p.id = nullif(nc ->> 'from', '')::uuid);
        end loop;
        if na = 'accept' and nullif(nc ->> 'from', '') is not null then perform review_take_proposal((nc ->> 'from')::uuid); end if;
      end if;
      title := oname;
    else
      knd := null; vid := null; tx := null;
      if c.k like 'p:%' then
        pid := substr(c.k, 3)::uuid;
        select x.kind, x.body, case when x.kind = 'behavior' then (select value_id from behavior_values where behavior_id = x.record_id limit 1) end
          into knd, tx, vid from proposals x where x.id = pid and x.org_id = o;
      else
        select x.kind, x.value_id, x.body into knd, vid, tx from review_ideas x where x.id = substr(c.k, 3)::uuid and x.iteration_id = p_iteration;
      end if;
      continue when knd is null;
      rid := (m -> c.k ->> 'row')::uuid; row_ := case when rid is not null then review_row(o, knd, rid) end;
      -- Added before this release, and not findable now: it is changed on its own page.
      continue when oa = 'add' and row_ is null and r.made is null;
      any_ := true;
      tx := coalesce(nullif(btrim(nc ->> 'text'), ''), tx); vid := coalesce(nullif(nc ->> 'value_id', '')::uuid, vid);
      nm := nullif(btrim(nc ->> 'name'), '');
      title := coalesce(nm, tx);
      if na = 'add' then
        if nm is null then raise exception 'Give the new % a name.', knd; end if;
        if knd = 'value' then
          if exists (select 1 from values_ x where x.org_id = o and x.id is distinct from rid and lower(btrim(x.name)) = lower(nm)) then raise exception 'There is already a value called %.', nm; end if;
          if row_ is null then
            insert into values_ (org_id, name, description, position, is_example)
              values (o, nm, tx, (select coalesce(max(position), 0) + 1 from values_ where org_id = o), false) returning values_.id into rid;
          else update values_ x set name = nm, description = tx, archived = false where x.id = (m -> c.k ->> 'row')::uuid;
          end if;
        else
          if row_ is null then
            select coalesce(max(number), 0) + 1 into n from behaviors where org_id = o;
            insert into behaviors (org_id, number, title, description, is_draft, is_example) values (o, n, nm, tx, false, false) returning behaviors.id into rid;
          else update behaviors x set title = nm, description = tx, archived = false where x.id = (m -> c.k ->> 'row')::uuid;
          end if;
          if (row_ is null or review_asks(oc) ->> 'v' is distinct from review_asks(nc) ->> 'v') and vid is not null
             and exists (select 1 from values_ x where x.id = vid and x.org_id = o) then
            delete from behavior_values where behavior_id = rid;
            insert into behavior_values (behavior_id, value_id) values (rid, vid);
          end if;
        end if;
        m := m || jsonb_build_object(c.k, coalesce(m -> c.k, '{}') || jsonb_build_object('row', rid));
        if pid is not null then perform review_take_proposal(pid); end if;
      else
        if oa = 'add' and row_ is not null then
          if knd = 'value' then update values_ x set archived = true where x.id = (m -> c.k ->> 'row')::uuid;
          else update behaviors x set archived = true where x.id = (m -> c.k ->> 'row')::uuid; end if;
        end if;
        if na = 'not_now' and pid is not null then perform review_close_proposal(pid, false); end if;
      end if;
    end if;

    touched := touched || jsonb_build_object(c.k, jsonb_build_array(coalesce(c.kind, knd), rid));
    if oa = 'refine' and na <> 'refine' and card is not null then
      if review_card_off(card) then m := jsonb_set(m, array[c.k], coalesce(m -> c.k, '{}') - 'card'); else stayed := stayed || title; end if;
    elsif na = 'refine' and oa is distinct from 'refine' and not exists (select 1 from board_cards k where k.id = card) then
      card := review_card_add(o, title, case when c.kind = 'behavior' then c.k::uuid end);
      if card is null then no_board := true;
      else m := m || jsonb_build_object(c.k, coalesce(m -> c.k, '{}') || jsonb_build_object('card', card)); end if;
    end if;
  end loop;

  if not any_ then
    update culture_reviews set redo = null where iteration_id = p_iteration;
    return jsonb_build_object('changed', false);
  end if;
  -- What was changed here is noted as it now stands; anything edited on its own page stays marked.
  for c in select key k, value v from jsonb_each(touched) loop
    row_ := review_row(o, c.v ->> 0, (c.v ->> 1)::uuid);
    if row_ is not null then m := m || jsonb_build_object(c.k, coalesce(m -> c.k, '{}') || jsonb_build_object('left', row_)); end if;
  end loop;
  r.made := m; r.choices := r.redo;
  update culture_reviews set choices = r.choices, made = r.made, redo = null, updated_by = auth.uid() where iteration_id = p_iteration;
  update culture_reviews set recap = review_recap_build(r) where iteration_id = p_iteration;
  update notifications set text = 'Culture review: what was decided (updated)', read_at = null, created_at = now(), actor_id = auth.uid()
   where kind = 'review_recap' and record_id = p_iteration;
  return jsonb_build_object('changed', true, 'cards_left', to_jsonb(stayed), 'no_board', no_board);
end $$;
revoke execute on function review_save(uuid) from public, anon;
grant execute on function review_save(uuid) to authenticated;

create or replace function review_recap(p_iteration uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r culture_reviews;
begin
  select * into r from culture_reviews where iteration_id = p_iteration;
  if r.iteration_id is null or not coalesce(is_member(r.org_id), false) then raise exception 'That review isn''t one you can see.'; end if;
  if r.recap is null then return null; end if;
  return r.recap || jsonb_build_object('can_change', coalesce(can_edit(r.org_id), false) and review_reopenable(p_iteration));
end $$;
revoke execute on function review_recap(uuid) from public, anon;
grant execute on function review_recap(uuid) to authenticated;

/* ---------------------------------------------------------------- speed */

-- Miles spending for every organization in one request, for the super user's Admin (one call each before).
create or replace function ai_usage_all() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(is_platform_admin(), false) then raise exception 'Only a super user sees every organization'; end if;
  return (select coalesce(jsonb_object_agg(o.id, ai_usage(o.id)), '{}') from organizations o);
end $$;
revoke execute on function ai_usage_all() from public, anon;
grant execute on function ai_usage_all() to authenticated;

/* ------------------------------------- drafts: leaders see them and pre-write how to practice */

-- The organizations where this person may see a behavior that isn't published, as a set, for the read policy.
create or replace function my_leader_org_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select o.id from organizations o where is_platform_admin()
  union
  select m.org_id from memberships m
   where m.user_id = (select auth.uid()) and m.role in ('leader', 'admin', 'champion', 'owner') and (m.role = 'champion' or (access_full(m.org_id) and not m.inactive))
$$;
revoke execute on function my_leader_org_ids() from public, anon;
grant execute on function my_leader_org_ids() to authenticated, service_role;

drop policy if exists "members read behaviors" on behaviors;
create policy "members read behaviors" on behaviors for select
  using (org_id in (select my_org_ids()) and (not is_draft or org_id in (select my_leader_org_ids())));

-- The wording that was there when something was written ahead, to say when it has changed since.
alter table practice_drafts add column if not exists wording text;

-- Final wording: the owner, champions, and admins, as before. A draft or an example: any leader and above.
create or replace function can_write_practice(p_behavior uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select not coalesce(b.archived, false) and case when coalesce(b.is_draft, false) or coalesce(b.is_example, false)
      then can_lead(b.org_id) else can_edit(b.org_id) or (b.owner_id = auth.uid() and is_member(b.org_id)) end
    from behaviors b where b.id = p_behavior), false);
$$;
revoke execute on function can_write_practice(uuid) from public, anon;
grant execute on function can_write_practice(uuid) to authenticated, service_role;

-- An unpublished one isn't listed for someone who can't see it: not its id, and so no count.
create or replace function practice_state(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(is_member(o), false) or is_platform_admin()) then raise exception 'Not a member of this organization.'; end if;
  return (select coalesce(jsonb_object_agg(b.id, jsonb_build_object(
      'approved_at', b.practice_approved_at,
      'approved_by', (select coalesce(m.display_name, m.email) from memberships m where m.org_id = o and m.user_id = b.practice_approved_by),
      'can', w.can,
      'draft', case when w.can then d.parts end,
      'at', case when w.can then d.at end,
      'mine', w.can and d.by = auth.uid(),
      'by', case when w.can then (select coalesce(m.display_name, m.email) from memberships m where m.org_id = o and m.user_id = d."by") end,
      'changed', w.can and d.wording is not null and d.wording is distinct from b.title || E'\n' || coalesce(b.description, ''))), '{}')
    from behaviors b
    cross join lateral (select can_write_practice(b.id) can) w
    left join practice_drafts d on d.behavior_id = b.id
   where b.org_id = o and not coalesce(b.archived, false) and (not coalesce(b.is_draft, false) or can_lead(o)));
end $$;
revoke execute on function practice_state(uuid) from public, anon;
grant execute on function practice_state(uuid) to authenticated;

-- p_seen is the time of the writing this was typed over ('none' when there was none). Someone else's newer writing is
-- sent back, not replaced. R11.32 sends no p_seen and saves as it did.
drop function if exists save_practice_draft(uuid, jsonb);
create or replace function save_practice_draft(p_behavior uuid, p_parts jsonb, p_seen text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b behaviors; d practice_drafts;
begin
  if not can_write_practice(p_behavior) then raise exception 'You can’t write how to practice this one.'; end if;
  select * into b from behaviors where id = p_behavior for update;
  if p_parts is null then delete from practice_drafts where behavior_id = p_behavior; return jsonb_build_object('saved', true); end if;
  if length(p_parts::text) > 20000 then raise exception 'That is too long to keep.'; end if;
  select * into d from practice_drafts where behavior_id = p_behavior;
  if p_seen is not null and d.behavior_id is not null and d."by" is distinct from auth.uid()
     and (p_seen = 'none' or d.at <> p_seen::timestamptz) then
    return jsonb_build_object('saved', false, 'at', d.at, 'parts', d.parts,
      'by', (select coalesce(m.display_name, m.email) from memberships m where m.org_id = b.org_id and m.user_id = d."by"));
  end if;
  insert into practice_drafts (behavior_id, org_id, parts, by, wording)
  values (p_behavior, b.org_id, p_parts, auth.uid(), b.title || E'\n' || coalesce(b.description, ''))
  on conflict (behavior_id) do update set parts = excluded.parts, by = excluded.by, wording = excluded.wording, at = now()
  returning * into d;
  return jsonb_build_object('saved', true, 'at', d.at);
end $$;
revoke execute on function save_practice_draft(uuid, jsonb, text) from public, anon;
grant execute on function save_practice_draft(uuid, jsonb, text) to authenticated;

-- A leader may claim a draft or an example too. An archived one still can't be owned.
create or replace function claim_behavior(p_behavior uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b behaviors;
begin
  select * into b from behaviors where id = p_behavior for update;
  if b.id is null or not coalesce(is_member(b.org_id), false) or (coalesce(b.is_draft, false) and not can_lead(b.org_id)) then raise exception 'That is no longer there.'; end if;
  if not can_lead(b.org_id) then raise exception 'Only a leader can own one.'; end if;
  if coalesce(b.archived, false) then raise exception 'That one can’t be owned.'; end if;
  if b.owner_id = auth.uid() then return; end if;
  if b.owner_id is not null then
    raise exception '% already owns this.', coalesce((select coalesce(display_name, email) from memberships where org_id = b.org_id and user_id = b.owner_id), 'Someone');
  end if;
  update behaviors set owner_id = auth.uid() where id = p_behavior;
end $$;
revoke execute on function claim_behavior(uuid) from public, anon;
grant execute on function claim_behavior(uuid) to authenticated;

-- No notice about an unpublished behavior reaches someone who can't see it (a mention, a reply, being made its owner):
-- the notice would carry its title.
create or replace function guard_draft_notice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.record_kind = 'behavior'
     and exists (select 1 from behaviors b where b.id = new.record_id and b.is_draft)
     and exists (select 1 from memberships m where m.org_id = new.org_id and m.user_id = new.user_id and m.role = 'member') then
    return null;
  end if;
  return new;
end $$;
revoke execute on function guard_draft_notice() from public, anon, authenticated;
drop trigger if exists guard_draft_notice on notifications;
create trigger guard_draft_notice before insert on notifications for each row execute function guard_draft_notice();

-- Counts that reach everyone leave unpublished behaviors out for members.
do $$
declare x record; d text;
begin
  for x in select * from (values
    ('record_counts(uuid)',
     $a$where not exists (select 1 from items it where it.id = ids.id and not can_see_item(it))$a$,
     $a$where not exists (select 1 from behaviors bd where bd.id = ids.id and bd.is_draft and not can_lead(p_org))
      and not exists (select 1 from items it where it.id = ids.id and not can_see_item(it))$a$),
    ('culture_program(uuid)',
     $a$and (is_draft or is_example)),$a$,
     $a$and ((is_draft and can_lead(o)) or (is_example and not is_draft))),$a$),
    ('trial_state(uuid)',
     $a$where org_id = o and is_draft and not coalesce(archived, false);$a$,
     $a$where org_id = o and is_draft and can_lead(o) and not coalesce(archived, false);$a$),
    ('maybe_advance_weekly(uuid)',
     $a$where org_id = p_org and archived = false;$a$,
     $a$where org_id = p_org and archived = false and not coalesce(is_draft, false);$a$)
  ) v(fn, was, now_) loop
    d := replace(pg_get_functiondef(x.fn::regprocedure), E'\r', '');
    continue when position(x.now_ in d) > 0;
    if position(x.was in d) = 0 then raise exception 'Nothing to change in %: %', x.fn, x.was; end if;
    execute replace(d, x.was, x.now_);
  end loop;
end $$;

/* ------------------------------------- a behavior's number is changed on Admin's Rotation tab */

-- The next number is given out under a lock, so two people adding at once can't get the same one. R11.32 sends the
-- number it worked out itself; one already taken is replaced rather than refused.
create or replace function number_new_behavior() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.number is not null and auth.uid() is null then return new; end if;
  perform pg_advisory_xact_lock(hashtext('behaviors-' || new.org_id));
  if new.number is null or exists (select 1 from behaviors b where b.org_id = new.org_id and b.number = new.number) then
    new.number := (select coalesce(max(b.number), 0) + 1 from behaviors b where b.org_id = new.org_id);
  end if;
  return new;
end $$;
revoke execute on function number_new_behavior() from public, anon, authenticated;
drop trigger if exists number_new_behavior on behaviors;
create trigger number_new_behavior before insert on behaviors for each row execute function number_new_behavior();

-- A number never changes along with anything else. A change of the number alone is Rotation's (R11.32's saves it that
-- way, row by row), and only champions and admins can update a behavior at all.
create or replace function guard_behavior_number() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.number is distinct from old.number and auth.uid() is not null
     and (to_jsonb(new) - 'number' - 'updated_at') is distinct from (to_jsonb(old) - 'number' - 'updated_at') then
    raise exception 'A behavior’s number is changed on Admin’s Rotation tab.';
  end if;
  return new;
end $$;
revoke execute on function guard_behavior_number() from public, anon, authenticated;
drop trigger if exists guard_behavior_number on behaviors;
create trigger guard_behavior_number before update on behaviors for each row execute function guard_behavior_number();

-- A new order, all of it or none. Those not in the list (unpublished and archived ones) keep their numbers, and the
-- listed ones take the lowest numbers left, in order.
create or replace function reorder_behaviors(o uuid, p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare n int := 0; i uuid;
begin
  if not (coalesce(can_edit(o), false) or is_platform_admin()) then raise exception 'Only a champion or admin can change the order.'; end if;
  perform pg_advisory_xact_lock(hashtext('behaviors-' || o));
  if (select count(*) from behaviors where org_id = o and id = any (p_ids)) <> coalesce(array_length(p_ids, 1), 0) then
    raise exception 'The list has changed. Open it again.';
  end if;
  update behaviors b set number = -x.at from unnest(p_ids) with ordinality x(id, at) where b.id = x.id and b.org_id = o;
  foreach i in array p_ids loop
    n := n + 1;
    while exists (select 1 from behaviors where org_id = o and number = n and not (id = any (p_ids))) loop n := n + 1; end loop;
    update behaviors set number = n where id = i;
  end loop;
end $$;
revoke execute on function reorder_behaviors(uuid, uuid[]) from public, anon;
grant execute on function reorder_behaviors(uuid, uuid[]) to authenticated;

notify pgrst, 'reload schema';
