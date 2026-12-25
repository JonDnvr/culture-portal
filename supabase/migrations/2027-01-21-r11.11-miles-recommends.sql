-- R11.11: Miles's recommendations. Once a week Miles looks for patterns that a
-- change to a behavior, ritual or system could fix, adds what he saw to an open
-- proposal or raises one of his own, and the champion decides. He never changes
-- a behavior, ritual or system himself.
-- Additive, safe to run twice, and the old front end keeps working.

/* ------------------------------------------------------------ proposals */

-- Miles's own proposals have no human author. Only the service role can make
-- one: a member's insert must name the member (the row rule) and a proposal
-- with an author cannot claim to be Miles (the check).
alter table proposals add column if not exists from_miles boolean not null default false;
alter table proposals alter column user_id drop not null;
alter table proposals add column if not exists declined_at timestamptz;
alter table proposals add column if not exists decline_reason text;
alter table proposals drop constraint if exists proposals_author_check;
alter table proposals add constraint proposals_author_check check (
  (from_miles and user_id is null and kind in ('behavior', 'ritual', 'system')) or (not from_miles and user_id is not null));

drop policy if exists "propose" on proposals;
create policy "propose" on proposals for insert with check (
  user_id = auth.uid() and not from_miles and declined_at is null and state = 'open'
  and is_member(org_id) and record_org(kind, record_id) = org_id);

create or replace function proposals_before() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.short is null or btrim(new.short) = '' then
    new.short := left(btrim(split_part(btrim(new.body), E'\n', 1)), 90);
  end if;
  if auth.uid() is not null and nullif(current_setting('cp.via', true), '') is not null then new.via := current_setting('cp.via', true); end if;
  -- "miles" says Miles wrote it; nobody else may say so.
  if new.via = 'miles' and not new.from_miles then new.via := 'portal'; end if;
  return new;
end $$;

-- As R10.7's; Miles follows nothing.
create or replace function proposals_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is not null then
    insert into record_follows (org_id, kind, record_id, user_id) values (new.org_id, new.kind, new.record_id, new.user_id) on conflict do nothing;
  end if;
  if new.kind = 'item' then
    insert into item_events (item_id, org_id, kind, to_val, via, by) values (new.record_id, new.org_id, 'proposal', new.short, new.via, new.user_id);
  else
    insert into record_events (org_id, kind, record_id, field, to_val, via, by) values (new.org_id, new.kind, new.record_id, 'proposal', new.short, new.via, new.user_id);
  end if;
  return new;
end $$;
revoke execute on function proposals_after() from public, anon, authenticated;
-- notify_proposal needs no change: "f.user_id <> new.user_id" matches nobody
-- for a proposal with no author, so only the run's one notice goes out.

-- Credit goes to people; Miles earns none.
create or replace function adopted_proposals(p_org uuid) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', x.user_id, 'behavior_id', x.behavior_id, 'proposal_id', x.id)), '[]')
  from (
    select q.id, q.user_id, q.record_id as behavior_id from proposals q
     where q.org_id = p_org and q.kind = 'behavior' and q.state = 'chosen' and q.type = 'change' and q.user_id is not null and is_member(p_org)
    union all
    select q.id, q.user_id, q.result_id from proposals q join behaviors nb on nb.id = q.result_id and not nb.is_draft
     where q.org_id = p_org and q.kind = 'behavior' and q.state = 'chosen' and q.type = 'new_behavior' and q.result_kind = 'behavior' and q.user_id is not null and is_member(p_org)
  ) x $$;
revoke execute on function adopted_proposals(uuid) from public, anon;
grant execute on function adopted_proposals(uuid) to authenticated, service_role;

-- What Miles saw, one row per time he said something about a proposal. Only the
-- ids of records are kept: their words are read fresh, through miles_cite, so
-- what is later hidden disappears for everyone.
create table if not exists proposal_evidence (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  proposal_id uuid not null references proposals (id) on delete cascade,
  signal_key text not null,
  words text not null check (char_length(words) <= 600),
  records jsonb not null check (jsonb_typeof(records) = 'array'),
  created_at timestamptz not null default now()
);
create index if not exists proposal_evidence_on on proposal_evidence (proposal_id);
create index if not exists proposal_evidence_key on proposal_evidence (org_id, signal_key);
alter table proposal_evidence enable row level security;
revoke all on proposal_evidence from anon, authenticated;
grant all on proposal_evidence to service_role;

/* ------------------------------------------------------------ settings */

alter table organizations add column if not exists recommend_enabled boolean not null default false;
alter table organizations add column if not exists recommend_last_at timestamptz;  -- when he last looked
alter table organizations add column if not exists recommend_last_result text;     -- and what came of it
alter table organizations add column if not exists recommend_looked_on date;       -- "Look now", once a day

-- What the runner keeps is the runner's to write.
create or replace function organizations_recommend_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') and (new.recommend_last_at is distinct from old.recommend_last_at
       or new.recommend_last_result is distinct from old.recommend_last_result or new.recommend_looked_on is distinct from old.recommend_looked_on) then
    raise exception 'Only Miles writes that.';
  end if;
  return new;
end $$;
drop trigger if exists organizations_recommend_guard on organizations;
create trigger organizations_recommend_guard before update on organizations for each row execute function organizations_recommend_guard();

-- One job per organization, early on the weekly email's drafting day (the
-- weekday before its send day), so the champion's "top three" can name it.
create or replace function schedule_recommend(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o organizations; d int; v_job text := 'miles-recommend-' || p_org;
begin
  perform cron.unschedule(j.jobname) from cron.job j where j.jobname = v_job;
  select * into o from organizations where id = p_org;
  if o.id is null or not o.recommend_enabled then return; end if;
  d := case when o.weekly_day in (0, 1, 6) then 5 else o.weekly_day - 1 end;
  -- 5 or 6 in the morning, Mountain; the function looks once a week.
  perform cron.schedule(v_job, format('0 11,12 * * %s', d), format('select call_rhythm_emails(%L::jsonb)', jsonb_build_object('recommend', true, 'orgId', p_org)::text));
end $$;
revoke execute on function schedule_recommend(uuid) from public, anon, authenticated;

create or replace function organizations_recommend_job()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform cron.unschedule(j.jobname) from cron.job j where j.jobname = 'miles-recommend-' || old.id;
    return old;
  end if;
  if new.recommend_enabled is distinct from old.recommend_enabled or new.weekly_day is distinct from old.weekly_day then
    perform schedule_recommend(new.id);
  end if;
  return new;
end $$;
revoke execute on function organizations_recommend_job() from public, anon, authenticated;
drop trigger if exists organizations_recommend_job on organizations;
create trigger organizations_recommend_job after update or delete on organizations for each row execute function organizations_recommend_job();

select schedule_recommend(id) from organizations where recommend_enabled;

/* ------------------------------------------------------------ what Miles may look at */

-- A text that names a member. Miles writes about patterns, never about people,
-- so a record that singles someone out is not evidence.
create or replace function miles_names(p_org uuid, p_text text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships m, regexp_split_to_table(coalesce(m.display_name, ''), '[^[:alnum:]]+') part
     where m.org_id = p_org and char_length(part) >= 3 and coalesce(p_text, '') ~ ('\m' || part || '\M'));
$$;
revoke execute on function miles_names(uuid, text) from public, anon, authenticated;

-- A session every member can open: published, organization-wide or an open
-- team's, never a one-to-one, a private rhythm or a round of proposals.
create or replace function miles_run_open(p_org uuid, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from iterations i join organizations o on o.id = i.org_id
      left join rhythms h on h.id = i.rhythm_id
      left join system_categories s on s.id = i.system_category_id
     where i.id = p_id and i.org_id = p_org and not i.is_draft and not i.archived and not i.live_here and i.about_id is null
       and i.status is distinct from 'live' and i.status is distinct from 'open'
       and not coalesce((to_jsonb(i) ->> 'is_example')::boolean, false)
       and weekly_open_team(i.team_id)
       and (i.rhythm_id is null or (o.rhythms_enabled and (h.visibility = 'org' or h.audience = 'org') and weekly_open_team(h.team_id)))
       and coalesce(s.seeded_from, '') not in ('pact', 'same_page') and not coalesce(s.is_example, false));
$$;
revoke execute on function miles_run_open(uuid, uuid) from public, anon, authenticated;

/** A behavior, ritual or system Miles may talk about: its name and current words, or null. */
create or replace function miles_record(p_org uuid, p_kind text, p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'behavior' then (select jsonb_build_object('title', weekly_text(b.title, 120), 'text', weekly_text(b.description, 1200)) from behaviors b
       where b.id = p_id and b.org_id = p_org and not b.is_draft and not coalesce(b.archived, false) and not coalesce(b.is_example, false))
    when 'ritual' then (select jsonb_build_object('title', weekly_text(r.name, 120), 'text', weekly_text(concat_ws(' ', r.description, r.practice), 1200)) from rituals r
       where r.id = p_id and r.org_id = p_org and not r.archived and not coalesce((to_jsonb(r) ->> 'is_example')::boolean, false))
    when 'system' then (select jsonb_build_object('title', weekly_text(s.name, 120), 'text', weekly_text(concat_ws(' ', s.description, s.rules), 1200)) from system_categories s
       where s.id = p_id and s.org_id = p_org and not s.archived and not coalesce(s.is_example, false) and coalesce(s.seeded_from, '') not in ('pact', 'same_page'))
  end;
$$;
revoke execute on function miles_record(uuid, text, uuid) from public, anon, authenticated;

/**
 * One cited record as it may be shown right now: {text, link}, or null when it
 * has been removed, hidden, made private or now names somebody.
 */
create or replace function miles_cite(p_org uuid, c jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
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
    if not exists (select 1 from pulse_rounds where org_id = p_org and round = n)
       or (select count(*) from pulse_visible(p_org) v where v.behavior_id = rid and v.round = n) < pulse_min() then return null; end if;
    -- Never a number: scores are the leaders' to see.
    return jsonb_build_object('text', 'Team survey, round ' || n || ': the combined score ' || case when c ->> 'what' = 'fell' then 'fell' else 'was low' end,
                              'link', 'behavior:' || rid);
  end if;
  return null;
end $$;
revoke execute on function miles_cite(uuid, jsonb) from public, anon, authenticated;

/** Mountain date of a moment. */
create or replace function miles_day(t timestamptz) returns date
language sql stable set search_path = public as $$ select (t at time zone 'America/Denver')::date $$;
revoke execute on function miles_day(timestamptz) from public, anon, authenticated;

/**
 * The patterns worth a look, from the last 90 days. SQL only. Each candidate is
 * a behavior, ritual or system, a stable key, the evidence (on at least two
 * dates), the record's words, its open proposals and why the last one was turned
 * down. Keys already on an open proposal, and refused ones too soon, are left out.
 */
create or replace function miles_signals(p_org uuid)
returns jsonb language sql stable security definer set search_path = public as $$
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
            from (select max(round) a, (select max(round) from pulse_rounds q where q.org_id = p_org and q.round < (select max(round) from pulse_rounds where org_id = p_org)) b
                    from pulse_rounds where org_id = p_org) r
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
$$;
revoke execute on function miles_signals(uuid) from public, anon, authenticated;
grant execute on function miles_signals(uuid) to service_role;

/* ------------------------------------------------------------ saving */

/** Miles's own proposals still waiting. At 5 he stops looking. */
create or replace function miles_undecided(p_org uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from proposals where org_id = p_org and from_miles and state = 'open';
$$;
revoke execute on function miles_undecided(uuid) from public, anon, authenticated;
grant execute on function miles_undecided(uuid) to service_role;

/** Who hears from Miles: the champion, or the admins and owners when there is none. */
create or replace function miles_champions(p_org uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.user_id from memberships m where m.org_id = p_org and m.user_id is not null and not coalesce(m.inactive, false)
     and (m.role = 'champion' or (m.role in ('admin', 'owner') and not exists (
       select 1 from memberships c where c.org_id = p_org and c.role = 'champion' and c.user_id is not null and not coalesce(c.inactive, false))));
$$;
revoke execute on function miles_champions(uuid) from public, anon, authenticated;
grant execute on function miles_champions(uuid) to service_role;

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check
  check (kind in ('mention', 'reply', 'activity', 'asked', 'idea_added', 'invite', 'final', 'dri', 'weekly', 'weekly_preview', 'recommend', 'miles_added', 'declined'));

/**
 * Keeps what passed Miles's own checks, inside the limits: 3 a week, none while
 * 5 of his are undecided, never two of his open on one record, never the same
 * key twice while open. Each item: {key, kind, id, do: 'add'|'new', proposal,
 * title, wording, words, cites}. Returns {new, added}.
 */
create or replace function miles_save(p_org uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb; p proposals; pid uuid; k text; rk text; rid uuid; cites jsonb; made int := 0; added int := 0; left_ int; u uuid; leads boolean;
begin
  perform pg_advisory_xact_lock(hashtext('miles:' || p_org));
  if miles_undecided(p_org) >= 5 then return jsonb_build_object('new', 0, 'added', 0); end if;
  select 3 - count(*) into left_ from proposal_evidence where org_id = p_org and created_at > now() - interval '6 days';
  for x in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    exit when made + added >= left_;
    k := x ->> 'key'; rk := x ->> 'kind'; rid := (x ->> 'id')::uuid;
    continue when rk not in ('behavior', 'ritual', 'system') or miles_record(p_org, rk, rid) is null or coalesce(k, '') = '' or btrim(coalesce(x ->> 'words', '')) = '';
    continue when exists (select 1 from proposal_evidence e join proposals q on q.id = e.proposal_id where e.org_id = p_org and e.signal_key = k and q.state = 'open');
    continue when exists (select 1 from proposal_evidence e join proposals q on q.id = e.proposal_id where e.org_id = p_org and e.signal_key = k and q.declined_at > now() - interval '60 days');
    select coalesce(jsonb_agg(c - 'text'), '[]') into cites from jsonb_array_elements(x -> 'cites') c where miles_cite(p_org, c) is not null;
    continue when (select count(distinct c ->> 'date') from jsonb_array_elements(cites) c) < 2;
    if x ->> 'do' = 'add' then
      select * into p from proposals where id = (x ->> 'proposal')::uuid and org_id = p_org and kind = rk and record_id = rid and state = 'open';
      continue when p.id is null;
      -- A person's proposal keeps its words and votes; they are told the first
      -- time. Survey evidence is the leaders' to see, so someone else gets no
      -- note about it.
      select exists (select 1 from memberships m where m.org_id = p_org and m.user_id = p.user_id and m.role in ('leader', 'admin', 'champion', 'owner')) into leads;
      if p.user_id is not null and (leads or not cites @> '[{"kind":"survey"}]')
         and not exists (select 1 from proposal_evidence v where v.proposal_id = p.id and (leads or not v.records @> '[{"kind":"survey"}]')) then
        insert into notifications (org_id, user_id, kind, record_kind, record_id, text, digested_at)
        values (p_org, p.user_id, 'miles_added', rk, rid, 'Miles added what he saw to your proposal', now());
      end if;
      pid := p.id; added := added + 1;
    elsif x ->> 'do' = 'new' then
      continue when exists (select 1 from proposals where org_id = p_org and kind = rk and record_id = rid and from_miles and state = 'open')
        or btrim(coalesce(x ->> 'wording', '')) = '';
      insert into proposals (org_id, kind, record_id, user_id, from_miles, body, short, type, via)
      values (p_org, rk, rid, null, true, left(btrim(x ->> 'wording'), 8000), left(btrim(coalesce(x ->> 'title', '')), 90), 'change', 'miles')
      returning id into pid;
      made := made + 1;
    else continue;
    end if;
    insert into proposal_evidence (org_id, proposal_id, signal_key, words, records) values (p_org, pid, k, left(btrim(x ->> 'words'), 600), cites);
  end loop;
  if made + added > 0 then
    for u in select miles_champions(p_org) loop
      insert into notifications (org_id, user_id, kind, record_kind, record_id, text, digested_at)
      values (p_org, u, 'recommend', 'recommend', p_org,
              'Miles has ' || (made + added) || case when made + added = 1 then ' recommendation' else ' recommendations' end || ' to look over', now());
    end loop;
  end if;
  return jsonb_build_object('new', made, 'added', added);
end $$;
revoke execute on function miles_save(uuid, jsonb) from public, anon, authenticated;
grant execute on function miles_save(uuid, jsonb) to service_role;

/* ------------------------------------------------------------ what people see */

/**
 * "What Miles saw" on one proposal. A cited record that is no longer open to all
 * is gone; Miles's words go with it, in case they spoke of it. Survey evidence
 * is for leaders, as pulse_results is: to anyone else it is gone the same way.
 */
create or replace function miles_seen(p_org uuid, p_proposal uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', z.at, 'words', case when z.shown = z.cited then z.words end, 'cites', z.cites) order by z.at), '[]')
    from (select e.created_at at, e.words, jsonb_array_length(e.records) cited, count(m.x) shown,
                 jsonb_agg(m.x || jsonb_build_object('date', c ->> 'date') order by c ->> 'date' desc) filter (where m.x is not null) cites
            from proposal_evidence e, jsonb_array_elements(e.records) c
            cross join lateral (select case when c ->> 'kind' <> 'survey' or coalesce(can_lead(e.org_id), false) then miles_cite(e.org_id, c) end x) m
           where e.proposal_id = p_proposal and e.org_id = p_org group by e.id) z
   where z.shown > 0;
$$;
revoke execute on function miles_seen(uuid, uuid) from public, anon, authenticated;

/** For a record's page: per proposal, what Miles saw and, when turned down, why. */
create or replace function record_miles(p_kind text, p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  -- A proposal with nothing to show this person has no entry at all.
  select coalesce(jsonb_object_agg(p.id, jsonb_build_object('seen', s.seen, 'declined', p.declined_at, 'reason', p.decline_reason)), '{}')
    from proposals p cross join lateral (select miles_seen(p.org_id, p.id) seen) s
   where p.kind = p_kind and p.record_id = p_id and is_member(p.org_id)
     and (p.declined_at is not null or s.seen <> '[]');
$$;
revoke execute on function record_miles(text, uuid) from public, anon;
grant execute on function record_miles(text, uuid) to authenticated, service_role;

/** The recommendations page: what Miles raised or added to, open first, then what was decided in the last 30 days. */
create or replace function miles_list(p_org uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.j order by x.open desc, x.at desc), '[]') from (
    select p.state = 'open' open, max(e.created_at) at, jsonb_build_object(
             'id', p.id, 'kind', p.kind, 'record_id', p.record_id, 'record', miles_record(p.org_id, p.kind, p.record_id) ->> 'title',
             'short', p.short, 'body', p.body, 'miles', p.from_miles, 'by', member_name(p.org_id, p.user_id), 'state', p.state,
             'declined', p.declined_at, 'seen', miles_seen(p.org_id, p.id)) j
      from proposals p join proposal_evidence e on e.proposal_id = p.id
     where p.org_id = p_org and is_member(p_org) and (p.state = 'open' or p.chosen_at > now() - interval '30 days')
     group by p.id) x
   where x.j ->> 'record' is not null
     -- One Miles only added to, with nothing this person may see, isn't theirs to find here.
     and ((x.j ->> 'miles')::boolean or x.j -> 'seen' <> '[]' or can_lead(p_org));
$$;
revoke execute on function miles_list(uuid) from public, anon;
grant execute on function miles_list(uuid) to authenticated, service_role;

/** Turning one proposal down without choosing another, with an optional reason. */
create or replace function decline_proposal(p_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare p proposals; why text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
begin
  select * into p from proposals where id = p_id for update;
  if p.id is null or not is_member(p.org_id) or p.kind not in ('behavior', 'value', 'ritual', 'system', 'rhythm') then raise exception 'You cannot turn that down.'; end if;
  if not can_edit(p.org_id) then raise exception 'Only an admin or champion can turn a proposal down.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is already closed.'; end if;
  update proposals set state = 'not_chosen', chosen_by = auth.uid(), chosen_at = now(), declined_at = now(), decline_reason = why where id = p.id;
  insert into record_events (org_id, kind, record_id, field, to_val, via, by) values (p.org_id, p.kind, p.record_id, 'declined', p.short, 'portal', auth.uid());
  if p.user_id is not null and p.user_id <> auth.uid() then
    insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text, digested_at)
    values (p.org_id, p.user_id, 'declined', p.kind, p.record_id, auth.uid(),
            'Thank you for your proposal. It isn''t being taken up this time.' || coalesce(' ' || why, ''), now());
  end if;
end $$;
revoke execute on function decline_proposal(uuid, text) from public, anon;
grant execute on function decline_proposal(uuid, text) to authenticated, service_role;

/* ------------------------------------------------------------ the Inbox */

-- As R11.10's, with Miles's notices: they say what they mean in their own text.
create or replace function inbox(p_org uuid, p_limit int default 60) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_org) then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  return jsonb_build_object(
    'unread', (select count(*) from notifications where user_id = auth.uid() and org_id = p_org and read_at is null and kind <> 'activity'),
    'items', coalesce((select jsonb_agg(q.x order by q.at desc) from (
      select jsonb_build_object('id', n.id, 'comment_id', n.comment_id, 'mine', n.actor_id = auth.uid(), 'kind', n.kind, 'record_kind', n.record_kind, 'record_id', n.record_id,
             'text', case when n.kind in ('weekly', 'weekly_preview', 'recommend', 'miles_added') then null else n.text end, 'at', n.created_at,
             'part', c.part, 'read', n.read_at is not null, 'name', member_name(p_org, n.actor_id),
             'title', case when n.kind in ('weekly', 'weekly_preview', 'recommend', 'miles_added') then n.text
                      else coalesce(record_label(n.record_kind, n.record_id) ->> 'title', miles_record(p_org, n.record_kind, n.record_id) ->> 'title') end) x, n.created_at at
        from notifications n left join record_comments c on c.id = n.comment_id
       where n.user_id = auth.uid() and n.org_id = p_org order by n.created_at desc limit greatest(1, least(p_limit, 200))) q), '[]'::jsonb));
end $$;
revoke execute on function inbox(uuid, int) from public, anon;
grant execute on function inbox(uuid, int) to authenticated, service_role;

-- Miles recommends with the same model as the other jobs.
insert into ai_models (job, provider, model)
select 'recommend', provider, model from ai_models where job = 'brief'
on conflict (job) do nothing;

notify pgrst, 'reload schema';
