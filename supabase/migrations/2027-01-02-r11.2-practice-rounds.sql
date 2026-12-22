-- R11.2: ask for input on behaviors, rituals, systems and rhythms.
-- A round (an open iteration with people and a date) could only be about an
-- item, a theme or a measure. It can now be about a practice record too, and
-- every function reads what it is about from two computed columns, about_kind
-- and about_id. Systems and rhythms also take proposals. Also fixed here:
-- adding people or moving the date on a theme's or measure's round, and votes
-- on themes and measures counting as input.

-- 1. What a round is about -------------------------------------------------
alter table iterations add column if not exists about_behavior_id uuid references behaviors(id) on delete set null;
alter table iterations add column if not exists about_ritual_id uuid references rituals(id) on delete set null;
alter table iterations add column if not exists about_system_id uuid references system_categories(id) on delete set null;
alter table iterations add column if not exists about_rhythm_id uuid references rhythms(id) on delete set null;
alter table iterations add column if not exists about_id uuid generated always as
  (coalesce(about_item_id, about_theme_id, about_measure_id, about_behavior_id, about_ritual_id, about_system_id, about_rhythm_id)) stored;
alter table iterations add column if not exists about_kind text generated always as
  (case when about_item_id is not null then 'item' when about_theme_id is not null then 'theme' when about_measure_id is not null then 'measure'
        when about_behavior_id is not null then 'behavior' when about_ritual_id is not null then 'ritual'
        when about_system_id is not null then 'system' when about_rhythm_id is not null then 'rhythm' end) stored;
create unique index if not exists iterations_one_open_round on iterations (about_id) where (status = 'open' and about_id is not null);

-- 2. Systems and rhythms take proposals ------------------------------------
alter table proposals drop constraint if exists proposals_kind_check;
alter table proposals add constraint proposals_kind_check check (kind in ('item', 'behavior', 'ritual', 'theme', 'measure', 'system', 'rhythm'));

-- An adopted change to a system or rhythm, waiting for someone to make it with Edit.
create table if not exists practice_changes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null check (kind in ('system', 'rhythm')),
  record_id uuid not null,
  body text not null,
  proposal_id uuid references proposals(id) on delete set null,
  proposed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists practice_changes_on on practice_changes (record_id);
alter table practice_changes enable row level security;
revoke all on practice_changes from anon, authenticated;
grant select on practice_changes to authenticated;

-- 3. Who chooses -----------------------------------------------------------

CREATE OR REPLACE FUNCTION public.can_choose(p_kind text, p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    (p_kind = 'item' and exists (select 1 from items i where i.id = p_id and (i.owner_id = auth.uid() or can_edit(i.org_id))))
    or (p_kind = 'measure' and exists (select 1 from measures m where m.id = p_id and (m.owner_id = auth.uid() or can_edit(m.org_id))))
    or (p_kind = 'theme' and exists (select 1 from themes t where t.id = p_id and (t.owner_id = auth.uid() or can_edit(t.org_id))))
    or (p_kind = 'rhythm' and can_run_rhythm(p_id) and can_see_rhythm(p_id))
    or (p_kind not in ('item', 'measure', 'theme', 'rhythm') and can_edit(record_org(p_kind, p_id))), false) $function$;

drop policy if exists "choosers see practice changes" on practice_changes;
create policy "choosers see practice changes" on practice_changes for select using (is_member(org_id) and can_choose(kind, record_id));

-- The person a round reports to: the owner, or whoever runs the rhythm. Null means an admin or champion.
create or replace function round_owner(p_kind text, p_id uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'item' then (select owner_id from items where id = p_id)
    when 'theme' then (select owner_id from themes where id = p_id)
    when 'measure' then (select owner_id from measures where id = p_id)
    when 'rhythm' then (select m.user_id from rhythms r join memberships m on m.org_id = r.org_id and m.user_id in (r.facilitator_id, r.created_by)
                         where r.id = p_id and m.role in ('leader', 'admin', 'champion', 'owner') and not coalesce(m.inactive, false)
                         order by (m.user_id = r.facilitator_id) desc limit 1) end $$;
revoke all on function round_owner(text, uuid) from public, anon, authenticated;
grant execute on function round_owner(text, uuid) to service_role;

-- 4. Private rhythms stay private ------------------------------------------
create or replace function round_cannot_see(p_rhythm uuid, p_users uuid[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rhythms x, unnest(coalesce(p_users, '{}')) u
     where x.id = p_rhythm and x.visibility <> 'org' and x.audience <> 'org' and x.created_by is distinct from u
       and not (x.audience = 'team' and exists (select 1 from team_members t where t.team_id = x.team_id and t.user_id = u and t.left_on is null))
       and not exists (select 1 from rhythm_people p where p.rhythm_id = x.id and p.user_id = u)
       and not (x.visibility = 'private' and exists (select 1 from memberships m where m.org_id = x.org_id and m.user_id = u and m.role in ('admin', 'champion', 'owner')))) $$;
revoke all on function round_cannot_see(uuid, uuid[]) from public, anon, authenticated;

create or replace function round_about_ok() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text; rid uuid;
begin
  k := case when new.about_behavior_id is not null then 'behavior' when new.about_ritual_id is not null then 'ritual'
            when new.about_system_id is not null then 'system' when new.about_rhythm_id is not null then 'rhythm' end;
  if k is null then return new; end if;
  rid := coalesce(new.about_behavior_id, new.about_ritual_id, new.about_system_id, new.about_rhythm_id);
  if record_org(k, rid) is distinct from new.org_id then raise exception 'That record is not in this organization.'; end if;
  if tg_op = 'INSERT' and auth.uid() is not null and k = 'rhythm' and not can_see_rhythm(rid) then raise exception 'You cannot ask about that rhythm.'; end if;
  if k = 'rhythm' and new.status = 'open' and round_cannot_see(rid, new.live_invites) then
    raise exception 'Someone you picked cannot see this rhythm. Ask only the people who can.';
  end if;
  return new;
end $$;
drop trigger if exists round_about_ok on iterations;
create trigger round_about_ok before insert or update of live_invites, status, about_behavior_id, about_ritual_id, about_system_id, about_rhythm_id
  on iterations for each row execute function round_about_ok();

drop policy if exists "members read iterations" on iterations;
create policy "members read iterations" on iterations for select using (
  is_member(org_id) and ((not is_draft) or recorded_by = auth.uid())
  and (rhythm_id is null or can_see_rhythm(rhythm_id) or recorded_by = auth.uid())
  and (about_rhythm_id is null or can_see_rhythm(about_rhythm_id)));

-- 5. The round functions, for any kind -------------------------------------

CREATE OR REPLACE FUNCTION public.can_lead_session(p_iteration uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from iterations i where i.id = p_iteration and (
    i.recorded_by = auth.uid() or i.run_by = auth.uid() or can_edit(i.org_id)
    or (i.rhythm_id is not null and can_run_rhythm(i.rhythm_id))
    or (i.about_rhythm_id is not null and can_run_rhythm(i.about_rhythm_id))));
$function$;

CREATE OR REPLACE FUNCTION public.decide_async_all_in()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i iterations; owner uuid;
begin
  select * into i from iterations where id = new.iteration_id;
  if i.about_id is null or i.status is distinct from 'open' or i.async_all_in_at is not null then return new; end if;
  owner := round_owner(i.about_kind, i.about_id);
  if exists (select 1 from unnest(i.live_invites) u where u is distinct from owner)
     and not exists (select 1 from unnest(i.live_invites) u where u is distinct from owner
                       and not exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = u)) then
    perform call_rhythm_emails(jsonb_build_object('allIn', i.id));
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.decide_async_reopen(p_iteration uuid, p_until timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not can_lead_session(p_iteration) then raise exception 'Only its owner, or whoever started it, can keep it open.'; end if;
  if p_until <= now() then raise exception 'Pick a date still to come.'; end if;
  update iterations set async_until = p_until, async_all_in_at = null, async_reminded_at = null,
         status = 'open', ended_at = null, ended_by = null
   where id = p_iteration and about_id is not null;
end $function$;

CREATE OR REPLACE FUNCTION public.round_edit(p_iteration uuid, p_add uuid[] DEFAULT '{}'::uuid[], p_until timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i iterations; owner uuid;
begin
  select * into i from iterations where id = p_iteration;
  if i.id is null or i.about_id is null or i.status is distinct from 'open' then raise exception 'There is no open round to change.'; end if;
  if not can_lead_session(p_iteration) then raise exception 'Only its owner, or whoever started it, can change it.'; end if;
  if p_until is not null and p_until <= now() then raise exception 'Pick a date still to come.'; end if;
  owner := round_owner(i.about_kind, i.about_id);
  update iterations set
    live_invites = (select coalesce(array_agg(distinct u), '{}') from unnest(live_invites || coalesce(p_add, '{}')) u where u is distinct from owner and is_member(i.org_id)),
    async_until = coalesce(p_until, async_until), async_all_in_at = null,
    async_reminded_at = case when p_until is not null then null else async_reminded_at end
   where id = p_iteration;
  update iterations set async_invited = coalesce(array_length(live_invites, 1), 0) where id = p_iteration;
end $function$;

CREATE OR REPLACE FUNCTION public.round_asked()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k text := new.about_kind; rid uuid := new.about_id;
begin
  if rid is null or new.status <> 'open' then return new; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.round_from_comment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform round_input(new.org_id, new.record_id, new.user_id, new.body);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.round_from_proposal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform round_input(new.org_id, new.record_id, new.user_id, 'Proposed: ' || new.body);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.round_input(p_org uuid, p_item uuid, p_user uuid, p_text text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into session_answers (iteration_id, ritual_id, user_id, answer, via)
  select i.id, i.ritual_id, p_user, left(p_text, 4000), coalesce(nullif(current_setting('cp.via', true), ''), 'portal')
    from iterations i where i.about_id = p_item
     and i.org_id = p_org and i.status = 'open' and p_user = any(i.live_invites)
  on conflict do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.vote_proposal(p_id uuid, p_vote text, p_change_mind text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  perform round_input(p.org_id, p.record_id, auth.uid(), '(voted on a proposal)');
end $function$;

CREATE OR REPLACE FUNCTION public.round_of(p_id uuid)
 RETURNS iterations
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select * from iterations where status = 'open' and about_id = p_id
   order by held_at desc limit 1 $function$;

CREATE OR REPLACE FUNCTION public.round_state(p_item uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i iterations; org uuid; chooser uuid;
begin
  select * into i from round_of(p_item);
  if i.id is null or not is_member(i.org_id) then return null; end if;
  if i.about_rhythm_id is not null and not can_see_rhythm(i.about_rhythm_id) then return null; end if;
  org := i.org_id;
  chooser := round_owner(i.about_kind, i.about_id);
  return jsonb_build_object('id', i.id, 'until', i.async_until, 'started', i.started_at, 'note', i.async_note,
    'by', i.recorded_by, 'by_name', member_name(org, i.recorded_by),
    'chooser', chooser, 'chooser_name', coalesce(member_name(org, chooser), case when i.about_kind <> 'item' then 'An admin or champion' end),
    'can_lead', can_lead_session(i.id),
    'invited', coalesce((select jsonb_agg(jsonb_build_object('user_id', u, 'name', member_name(org, u), 'in',
        exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = u)
        or exists (select 1 from record_comments c where c.record_id = p_item and c.user_id = u and c.created_at >= i.started_at)
        or exists (select 1 from proposals q where q.record_id = p_item and q.user_id = u and q.created_at >= i.started_at)
        or exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.record_id = p_item and v.user_id = u and v.created_at >= i.started_at)))
      from unnest(i.live_invites) u), '[]'));
end $function$;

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
         rd as (select i.about_id id, coalesce(array_length(i.live_invites, 1), 0) m,
                  (select count(*) from unnest(i.live_invites) u where
                      exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = u)
                   or exists (select 1 from record_comments cm where cm.record_id = i.about_id and cm.user_id = u and cm.created_at >= i.started_at)
                   or exists (select 1 from proposals q where q.record_id = i.about_id and q.user_id = u and q.created_at >= i.started_at)
                   or exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.record_id = i.about_id and v.user_id = u and v.created_at >= i.started_at)) n,
                  (auth.uid() = any(i.live_invites)) asked, i.async_until until_at,
                  (select count(*) from (select auth.uid() u) me where
                      exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = me.u)
                   or exists (select 1 from record_comments cm where cm.record_id = i.about_id and cm.user_id = me.u and cm.created_at >= i.started_at)
                   or exists (select 1 from proposals q where q.record_id = i.about_id and q.user_id = me.u and q.created_at >= i.started_at)
                   or exists (select 1 from proposal_votes v join proposals q on q.id = v.proposal_id where q.record_id = i.about_id and v.user_id = me.u and v.created_at >= i.started_at)) = 1 mine
                from iterations i where i.org_id = p_org and i.about_id is not null and i.status = 'open')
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
      and not exists (select 1 from rhythms rh where rh.id = ids.id and not can_see_rhythm(rh.id))
  ), '{}'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.proposals_type_ok()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if (new.kind in ('item', 'theme', 'measure') and new.type <> 'solution') or (new.kind = 'behavior' and new.type not in ('new_behavior', 'change'))
     or (new.kind in ('ritual', 'system', 'rhythm') and new.type <> 'change') then
    raise exception 'That kind of proposal does not fit here.';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.promote_comment(p_comment uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c record_comments; pid uuid;
begin
  select * into c from record_comments where id = p_comment;
  if c.id is null or not is_member(c.org_id) then raise exception 'You cannot do that.'; end if;
  if c.user_id is distinct from auth.uid() and not can_choose(c.kind, c.record_id) then raise exception 'Only its author or the owner can make it a proposal.'; end if;
  if c.kind not in ('item', 'theme', 'measure', 'behavior', 'ritual', 'system', 'rhythm') then raise exception 'Proposals do not fit here.'; end if;
  insert into proposals (org_id, kind, record_id, user_id, body, type, via)
  values (c.org_id, c.kind, c.record_id, c.user_id, regexp_replace(c.body, '<[^>]+>', ' ', 'g'), case when c.kind in ('item', 'theme', 'measure') then 'solution' else 'change' end, coalesce(c.via, 'portal'))
  returning id into pid;
  -- The comment becomes the proposal; one with replies stays, so the replies keep their place.
  if not exists (select 1 from record_comments r where r.parent_id = c.id) then delete from record_comments where id = c.id; end if;
  return pid;
end $function$;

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
  elsif p_kind = 'ritual' then select to_jsonb(x) into r from rituals x where x.id = p_id;
  elsif p_kind = 'theme' then select to_jsonb(x) into r from themes x where x.id = p_id;
  elsif p_kind = 'measure' then select to_jsonb(x) into r from measures x where x.id = p_id;
  elsif p_kind = 'system' then select to_jsonb(x) into r from system_categories x where x.id = p_id;
  elsif p_kind = 'rhythm' then select to_jsonb(x) into r from rhythms x where x.id = p_id;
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
  elsif p_kind = 'ritual' then
    title := r ->> 'name'; at := (r ->> 'created_at')::timestamptz; body := coalesce(nullif(r ->> 'practice', ''), r ->> 'description');
    status := case when (r ->> 'archived')::boolean then 'archived' end;
    bids := array(select behavior_id from behavior_rituals where ritual_id = p_id);
  elsif p_kind = 'award' then
    title := coalesce((select name from award_types where id = (r ->> 'award_type_id')::uuid), 'Award'); at := (r ->> 'granted_at')::timestamptz; body := r ->> 'citation';
    status := case when (r ->> 'is_draft')::boolean then 'draft' end;
    by_ := by_ || jsonb_build_object('id', r ->> 'granted_by', 'name', coalesce(member_name(org, (r ->> 'granted_by')::uuid), r ->> 'granted_by_name'), 'role', 'gave');
    if r ->> 'recipient_user_id' is not null or r ->> 'recipient_name' is not null then
      for_ := for_ || jsonb_build_object('kind', 'person', 'id', r ->> 'recipient_user_id', 'name', coalesce(member_name(org, (r ->> 'recipient_user_id')::uuid), r ->> 'recipient_name'), 'role', 'awarded'); end if;
    vids := array(select value_id from award_type_values where award_type_id = (r ->> 'award_type_id')::uuid);
    if r ->> 'from_id' is not null then from_ := coalesce((select jsonb_agg(l) from (select record_label(r ->> 'from_kind', (r ->> 'from_id')::uuid) l) z where l is not null), '[]'); end if;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (select record_label('story', s.id) l from stories s where s.from_id = p_id) z where l is not null;
  elsif p_kind = 'theme' then
    title := r ->> 'title'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'description';
    status := case when not coalesce((r ->> 'active')::boolean, true) then 'archived' end;
    if r ->> 'owner_id' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'owner_id', 'name', member_name(org, (r ->> 'owner_id')::uuid), 'role', 'owner'); end if;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (
      select record_label('item', i.id) l from items i where i.theme_id = p_id and i.kind in ('rock', 'goal', 'issue')
      union all select record_label('measure', m.id) from measures m where m.theme_id = p_id) z where l is not null;
    r := r - 'theme_id';
  elsif p_kind = 'measure' then
    title := r ->> 'name'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'note';
    status := case when not coalesce((r ->> 'active')::boolean, true) then 'archived' end;
    if r ->> 'owner_id' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'owner_id', 'name', member_name(org, (r ->> 'owner_id')::uuid), 'role', 'owner'); end if;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (
      select record_label('item', i.id) l from items i where i.measure_id = p_id) z where l is not null;
  elsif p_kind = 'system' then
    title := r ->> 'name'; body := r ->> 'description';
    status := case when (r ->> 'archived')::boolean then 'archived' end;
    if r ->> 'created_by' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'created_by', 'name', member_name(org, (r ->> 'created_by')::uuid), 'role', 'added'); end if;
    bids := array(select distinct br.behavior_id from ritual_systems rs join behavior_rituals br on br.ritual_id = rs.ritual_id where rs.system_category_id = p_id);
    select coalesce(jsonb_agg(l order by l ->> 'title'), '[]') into to_ from (select record_label('rhythm', y.id) l from rhythms y where y.system_category_id = p_id and not y.archived) z where l is not null;
  elsif p_kind = 'rhythm' then
    title := r ->> 'name'; at := (r ->> 'created_at')::timestamptz;
    status := case when (r ->> 'archived')::boolean then 'archived' when r ->> 'paused_at' is not null then 'paused' end;
    if r ->> 'facilitator_id' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'facilitator_id', 'name', member_name(org, (r ->> 'facilitator_id')::uuid), 'role', 'owner'); end if;
    if r ->> 'system_category_id' is not null then from_ := coalesce((select jsonb_agg(l) from (select record_label('system', (r ->> 'system_category_id')::uuid) l) z where l is not null), '[]'); end if;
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
    'round', round_state(p_id),
    'seen', case when p_kind = 'behavior' then coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'user_id', c.user_id, 'name', member_name(org, c.user_id), 'body', c.body, 'at', c.created_at,
        'kind', c.kind, 'record_id', c.record_id, 'title', (record_label(c.kind, c.record_id) ->> 'title')) order by c.created_at desc)
      from record_comments c where p_id = any(c.behavior_ids) and c.org_id = org), '[]') end,
    'changes', case when p_kind = 'ritual' and can_edit(org) then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', coalesce(x.cadence, 'Same cadence'), 'description', x.practice, 'cadence', x.cadence,
        'practice', x.practice, 'ritual_description', x.description, 'name', member_name(org, x.proposed_by), 'at', x.created_at)) from ritual_changes x where x.ritual_id = p_id), '[]')
      when p_kind = 'behavior' and can_edit(org) then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'description', x.description,
        'name', member_name(org, x.proposed_by), 'at', x.created_at)) from behavior_changes x where x.behavior_id = p_id), '[]')
      when p_kind in ('system', 'rhythm') and can_choose(p_kind, p_id) then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'description', x.body,
        'name', member_name(org, x.proposed_by), 'at', x.created_at)) from practice_changes x where x.kind = p_kind and x.record_id = p_id), '[]') end,
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'field', h.field, 'from_val', h.from_val, 'to_val', h.to_val, 'via', h.via, 'by', h.by, 'name', member_name(org, h.by), 'at', h.at, 'change_id', h.change_id) order by h.at desc)
      from (select * from record_history where kind = p_kind and record_id = p_id order by at desc limit 100) h), '[]'));
end $function$;

CREATE OR REPLACE FUNCTION public.choose_proposal(p_id uuid, p_comment text DEFAULT NULL::text, p_commit_title text DEFAULT NULL::text, p_commit_owner uuid DEFAULT NULL::uuid, p_commit_due date DEFAULT NULL::date, p_decision_title text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
   where about_id = p.record_id and status = 'open' returning id into rid;
  if p.kind = 'item' then
    insert into item_events (item_id, org_id, kind, to_val, note, via, by) values (i.id, org, 'proposal_chosen', p.short, c, 'portal', auth.uid());
  else
    insert into record_events (org_id, kind, record_id, field, to_val, via, by) values (org, p.kind, p.record_id, 'proposal_chosen', p.short, 'portal', auth.uid());
  end if;
  insert into record_follows (org_id, kind, record_id, user_id) values (org, p.kind, p.record_id, auth.uid()) on conflict do nothing;
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (org, p.kind, p.record_id, auth.uid(), case when p.kind = 'item' and i.kind = 'issue' then 'Chose "' else 'Took on "' end || p.short || '".' || coalesce(' ' || c, ''));
  return jsonb_build_object('decision_id', did, 'commitment_id', cid, 'run_id', rid);
end $function$;


-- 6. Adopting closes the round ---------------------------------------------
create or replace function close_round(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  update iterations set status = 'closed', ended_at = now(), ended_by = auth.uid(),
         async_responded = (select count(distinct a.user_id) from session_answers a where a.iteration_id = iterations.id)
   where about_id = p_id and status = 'open' returning id into rid;
  return rid;
end $$;
revoke all on function close_round(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.adopt_proposal(p_id uuid, p_title text, p_body text, p_comment text DEFAULT NULL::text, p_award boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p proposals; b behaviors; nid uuid; cid uuid; aid uuid; tid uuid; c text := nullif(btrim(coalesce(p_comment, '')), '');
  title text := nullif(btrim(coalesce(p_title, '')), ''); body text := nullif(btrim(coalesce(p_body, '')), ''); granted boolean := false;
begin
  select * into p from proposals where id = p_id;
  if p.id is null or p.kind <> 'behavior' or not is_member(p.org_id) then raise exception 'You cannot adopt that.'; end if;
  if not can_edit(p.org_id) then raise exception 'Only an admin or champion can adopt a proposal.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is already closed.'; end if;
  select * into b from behaviors where id = p.record_id;

  if p.type = 'new_behavior' then
    if title is null then raise exception 'Give the new behavior a title.'; end if;
    insert into behaviors (org_id, number, title, description, category, is_draft, proposal_id)
    values (b.org_id, (select coalesce(max(number), 0) + 1 from behaviors where org_id = b.org_id), title, coalesce(body, p.body), b.category, true, p.id)
    returning id into nid;
    insert into behavior_values (behavior_id, value_id) select nid, value_id from behavior_values where behavior_id = b.id;
    update proposals set result_kind = 'behavior', result_id = nid where id = p.id;
  else
    insert into behavior_changes (org_id, behavior_id, title, description, proposal_id, proposed_by)
    values (b.org_id, b.id, coalesce(title, b.title), coalesce(body, p.body), p.id, p.user_id) returning id into cid;
    update proposals set result_kind = 'behavior_change', result_id = cid where id = p.id;
  end if;
  update proposals set state = 'chosen', chosen_by = auth.uid(), chosen_at = now(), chosen_comment = c where id = p.id;
  insert into record_events (org_id, kind, record_id, field, to_val, via, by) values (b.org_id, 'behavior', b.id, 'adopted', p.short, 'portal', auth.uid());
  insert into record_follows (org_id, kind, record_id, user_id) values (b.org_id, 'behavior', b.id, auth.uid()) on conflict do nothing;
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (b.org_id, 'behavior', b.id, auth.uid(), 'Adopted "' || p.short || '" as ' || case when p.type = 'new_behavior' then 'a new behavior, waiting to be published.' else 'a change, waiting to be published.' end || coalesce(' ' || c, ''));

  if p_award and p.user_id <> auth.uid() then
    select id into tid from award_types where org_id = b.org_id and name = 'Proposal Adopted' limit 1;
    if tid is null then
      insert into award_types (org_id, name, description, grantable_to) values (b.org_id, 'Proposal Adopted', 'Someone proposed it, and it was adopted.', 'member') returning id into tid;
    end if;
    insert into award_grants (org_id, award_type_id, recipient_user_id, recipient_name, granted_by, granted_by_name, citation, from_kind, from_id)
    values (b.org_id, tid, p.user_id, coalesce(member_name(b.org_id, p.user_id), 'Someone'), auth.uid(), member_name(b.org_id, auth.uid()),
            coalesce(c, 'Their proposal, "' || p.short || '", was adopted.'), 'proposal', p.id) returning id into aid;
    granted := true;
  end if;
  return jsonb_build_object('behavior_id', nid, 'change_id', cid, 'award_id', aid, 'run_id', close_round(b.id), 'awarded', granted);
end $function$;

CREATE OR REPLACE FUNCTION public.adopt_ritual_proposal(p_id uuid, p_cadence text, p_practice text, p_description text, p_comment text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p proposals; r rituals; cid uuid; c text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  select * into p from proposals where id = p_id;
  if p.id is null or p.kind <> 'ritual' or not is_member(p.org_id) then raise exception 'You cannot adopt that.'; end if;
  if not can_edit(p.org_id) then raise exception 'Only an admin or champion can adopt a proposal.'; end if;
  if p.state <> 'open' then raise exception 'This proposal is already closed.'; end if;
  select * into r from rituals where id = p.record_id;
  insert into ritual_changes (org_id, ritual_id, cadence, practice, description, proposal_id, proposed_by)
  values (r.org_id, r.id, nullif(btrim(coalesce(p_cadence, '')), ''), nullif(btrim(coalesce(p_practice, '')), ''), nullif(btrim(coalesce(p_description, '')), ''), p.id, p.user_id) returning id into cid;
  update proposals set state = 'chosen', chosen_by = auth.uid(), chosen_at = now(), chosen_comment = c, result_kind = 'ritual_change', result_id = cid where id = p.id;
  insert into record_follows (org_id, kind, record_id, user_id) values (r.org_id, 'ritual', r.id, auth.uid()) on conflict do nothing;
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (r.org_id, 'ritual', r.id, auth.uid(), 'Adopted "' || p.short || '" as a change, waiting to be published.' || coalesce(' ' || c, ''));
  return jsonb_build_object('change_id', cid, 'run_id', close_round(r.id));
end $function$;


-- A system's or rhythm's change: saved in words, for whoever runs it to make with Edit.
create or replace function adopt_practice_proposal(p_id uuid, p_body text, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p proposals; cid uuid; c text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  select * into p from proposals where id = p_id;
  if p.id is null or p.kind not in ('system', 'rhythm') or not is_member(p.org_id) then raise exception 'You cannot adopt that.'; end if;
  if not can_choose(p.kind, p.record_id) then
    raise exception '%', case when p.kind = 'rhythm' then 'Only whoever runs the rhythm, an admin or a champion can adopt this.' else 'Only an admin or champion can adopt a proposal.' end;
  end if;
  if p.state <> 'open' then raise exception 'This proposal is already closed.'; end if;
  insert into practice_changes (org_id, kind, record_id, body, proposal_id, proposed_by)
  values (p.org_id, p.kind, p.record_id, coalesce(nullif(btrim(coalesce(p_body, '')), ''), p.body), p.id, p.user_id) returning id into cid;
  update proposals set state = 'chosen', chosen_by = auth.uid(), chosen_at = now(), chosen_comment = c, result_kind = 'practice_change', result_id = cid where id = p.id;
  insert into record_follows (org_id, kind, record_id, user_id) values (p.org_id, p.kind, p.record_id, auth.uid()) on conflict do nothing;
  insert into record_comments (org_id, kind, record_id, user_id, body)
  values (p.org_id, p.kind, p.record_id, auth.uid(), 'Adopted "' || p.short || '" as a change, waiting to be made.' || coalesce(' ' || c, ''));
  return jsonb_build_object('change_id', cid, 'run_id', close_round(p.record_id));
end $$;
revoke all on function adopt_practice_proposal(uuid, text, text) from public, anon;
grant execute on function adopt_practice_proposal(uuid, text, text) to authenticated;

create or replace function finish_practice_change(p_change uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c practice_changes;
begin
  select * into c from practice_changes where id = p_change;
  if c.id is null or not can_choose(c.kind, c.record_id) then raise exception 'You cannot change that.'; end if;
  delete from practice_changes where id = c.id;
end $$;
revoke all on function finish_practice_change(uuid) from public, anon;
grant execute on function finish_practice_change(uuid) to authenticated;

notify pgrst, 'reload schema';
