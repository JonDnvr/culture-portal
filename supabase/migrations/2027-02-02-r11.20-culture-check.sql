-- R11.20: the Team Culture Check that joins the six Cs with how a team lives them (kind 'culture'). It is run, shared,
-- carried and read like a team survey. The earlier team survey is unchanged. New organizations show the 6C tags again;
-- existing ones are not changed. Safe to run twice. Run it before the functions, and the functions before the site.
--
-- Questions, in the order answers are saved: 1-4 Character, 5-8 Connection, 9-12 Cheer (Heart); 13-16 Cause,
-- 17-20 Craft, 21-24 Change (Head). The same order is in src/checks/cultureQuestions.js.
--
-- The culture board's six questions are also put in the words of src/checks/six.js, here and in the copies that
-- organizations still hold unedited (the last section).

/* ------------------------------------------------------------------ kinds */

alter table check_results drop constraint if exists check_results_kind_check;
alter table check_results add constraint check_results_kind_check check (kind in ('team', 'culture', 'inspire', 'maturity'));
alter table check_surveys drop constraint if exists check_surveys_kind_check;
alter table check_surveys add constraint check_surveys_kind_check check (kind in ('team', 'culture', 'inspire', 'maturity'));
alter table check_surveys drop constraint if exists check_surveys_leader_private;
alter table check_surveys add constraint check_surveys_leader_private check (kind in ('team', 'culture') or (org_id is null and team_id is null and base is not null));
alter table check_held drop constraint if exists check_held_kind_check;
alter table check_held add constraint check_held_kind_check check (kind in ('team', 'culture', 'inspire', 'maturity'));
alter table marketing_optins drop constraint if exists marketing_optins_check_kind_check;
alter table marketing_optins add constraint marketing_optins_check_kind_check check (check_kind in ('team', 'culture', 'inspire', 'maturity'));

alter table organizations alter column show_categories set default true;

/* -------------------------------------------- functions that name a kind */
-- Each is its latest definition with 'culture' added. Signatures are unchanged, so who may call them is too.


create or replace function check_fits(p_kind text, p smallint[]) returns boolean language sql immutable as $$
  select coalesce(array_ndims(p) = 1 and array_length(p, 1) = case p_kind when 'team' then 24 when 'culture' then 24 when 'inspire' then 18 when 'maturity' then 10 end
    and 1 <= all (p) and 5 >= all (p), false);
$$;

create or replace function check_combined(p_survey uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with v as (select a.id, q.n, q.v from check_shown(p_survey) a, unnest(a.answers) with ordinality q(v, n)),
  i as (select n, avg(v) a, stddev_pop(v) sd from v group by n)
  select case when (select count(*) from check_shown(p_survey)) >= 3 then
    case when (select kind from check_surveys where id = p_survey) = 'culture' then jsonb_build_object(
    'kind', 'culture', 'n', (select count(*) from check_shown(p_survey)),
    'p', (select round(avg(v), 1) from v where n in (1, 2, 3, 5, 6, 7, 9, 10, 11)), 'c', (select round(avg(v), 1) from v where n in (4, 8, 12, 17, 20, 24)),
    'a', (select round(avg(v), 1) from v where n in (13, 14, 15, 21)), 't', (select round(avg(v), 1) from v where n in (16, 18, 19, 22, 23)),
    'heart', (select round(avg(v), 1) from v where n <= 12), 'head', (select round(avg(v), 1) from v where n > 12),
    'character', (select round(avg(v), 1) from v where n between 1 and 4), 'connection', (select round(avg(v), 1) from v where n between 5 and 8),
    'cheer', (select round(avg(v), 1) from v where n between 9 and 12), 'cause', (select round(avg(v), 1) from v where n between 13 and 16),
    'craft', (select round(avg(v), 1) from v where n between 17 and 20), 'change', (select round(avg(v), 1) from v where n >= 21),
    'items', (select jsonb_agg(jsonb_build_array(round(a, 1), round(sd, 1)) order by n) from i))
    else jsonb_build_object(
    'n', (select count(*) from check_shown(p_survey)),
    'p', (select round(avg(v), 1) from v where n <= 8), 'c', (select round(avg(v), 1) from v where n between 9 and 16),
    'a', (select round(avg(v), 1) from v where n between 17 and 20), 't', (select round(avg(v), 1) from v where n >= 21),
    'heart', (select round(avg(v), 1) from v where n <= 12), 'head', (select round(avg(v), 1) from v where n > 12),
    'items', (select jsonb_agg(jsonb_build_array(round(a, 1), round(sd, 1)) order by n) from i)) end end;
$$;

create or replace function check_create(p_label text, p_code text, p_base smallint[] default null, p_team uuid default null, p_kind text default 'team') returns jsonb
language plpgsql security definer set search_path = public as $$
declare s check_surveys; c text := trim(both '-' from regexp_replace(lower(trim(coalesce(p_code, ''))), '[^a-z0-9_]+', '-', 'g')); o uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to run a survey.'; end if;
  if coalesce(p_kind, '') not in ('team', 'culture', 'inspire', 'maturity') then raise exception 'That survey doesn''t exist.'; end if;
  if length(c) < 4 or length(c) > 60 then raise exception 'Use a code of 4 to 60 letters, numbers or dashes.'; end if;
  if p_kind not in ('team', 'culture') and p_base is null then raise exception 'Take the check first. Others'' answers are compared with yours.'; end if;
  if p_base is not null and not check_fits(p_kind, p_base) then raise exception 'That saved result can''t be used.'; end if;
  if p_kind not in ('team', 'culture') and p_team is not null then raise exception 'A leader check stays private. It can''t be shared with a team.'; end if;
  if (select count(*) from check_surveys where owner_id = auth.uid()) >= 100 then raise exception 'You have 100 surveys. Remove one first.'; end if;
  o := check_team_org(p_team);
  begin
    insert into check_surveys (code, kind, owner_id, label, base, org_id, team_id)
    values (c, p_kind, auth.uid(), coalesce(nullif(left(trim(p_label), 80), ''), c), p_base, o, p_team) returning * into s;
  exception when unique_violation then raise exception 'That survey code is already in use. Choose a different one.';
  end;
  return check_state(s);
end $$;

create or replace function check_share(p_code text, p_team uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code); o uuid := check_team_org(p_team);
begin
  if s.kind not in ('team', 'culture') then raise exception 'A leader check stays private. It can''t be shared with a team.'; end if;
  update check_surveys set org_id = o, team_id = p_team, carry_at = null where id = s.id returning * into s;
  return check_state(s);
end $$;

create or replace function check_carry(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin
  if s.kind not in ('team', 'culture') then raise exception 'A leader check stays private. It can''t be shared with a team.'; end if;
  if s.org_id is null then update check_surveys set carry_at = now() where id = s.id; end if;
end $$;

create or replace function check_claim(p_org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare made timestamptz; t uuid; n int;
begin
  select o.created_at into made from organizations o join memberships m on m.org_id = o.id
   where o.id = p_org and m.user_id = auth.uid() and m.role = 'champion';
  if made is null or not exists (select 1 from check_surveys
     where owner_id = auth.uid() and kind in ('team', 'culture') and org_id is null and carry_at <= made) then return 0; end if;
  insert into teams (org_id, name, created_by) values (p_org, 'Our team', auth.uid()) on conflict do nothing;
  select id into t from teams where org_id = p_org and lower(name) = 'our team';
  update check_surveys set org_id = p_org, team_id = t, carry_at = null
   where owner_id = auth.uid() and kind in ('team', 'culture') and org_id is null and carry_at <= made;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function check_full(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin
  return jsonb_build_object('state', check_state(s), 'base', to_jsonb(s.base), 'leader', to_jsonb(s.leader),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('answers', a.answers, 'comment', a.comment, 'checkin', a.checkin, 'notes', a.notes) order by md5(a.id::text)) from check_shown(s.id) a), '[]'),
    'earlier', case when s.kind in ('team', 'culture') then coalesce((select jsonb_agg(jsonb_build_object('label', e.label, 'heart', c.j -> 'heart', 'head', c.j -> 'head') order by e.created_at)
      from check_surveys e, lateral (select check_combined(e.id) j) c where e.owner_id = s.owner_id and e.kind = s.kind and e.created_at < s.created_at and c.j is not null), '[]') else '[]' end);
end $$;

create or replace function check_lead_answers(p_code text, p_answers smallint[]) returns void
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin
  if s.kind not in ('team', 'culture') or not check_fits(s.kind, p_answers) then raise exception 'Please answer every question.'; end if;
  update check_surveys set leader = p_answers where id = s.id;
end $$;

create or replace function check_submit(p_code text, p_answers smallint[], p_comment text default '', p_checkin text default '', p_token text default null, p_notes jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare s check_surveys; n int; i check_invites; ip text; k jsonb := '{}';
begin
  select * into s from check_surveys where code = lower(trim(p_code)) for update;
  if s.id is null then raise exception 'That survey code was not found. Check it with the person who invited you.'; end if;
  if s.closed then raise exception 'This survey is closed.'; end if;
  if s.kind not in ('team', 'culture') and s.owner_id = auth.uid() then raise exception 'This survey asks other people about you. Take the check yourself instead.'; end if;
  if not check_fits(s.kind, p_answers) then raise exception 'Please answer every question.'; end if;
  if nullif(p_token, '') is not null then
    select * into i from check_invites where survey_id = s.id and token = p_token;
    if i.responded then raise exception 'You have already answered this survey.'; end if;
  end if;
  ip := split_part(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1);
  if not within_limit('answer:' || md5(ip || s.id::text), 60, interval '1 hour') then raise exception 'Too many answers from this network. Try again in an hour.'; end if;
  select count(*) into n from check_answers where survey_id = s.id;
  if n >= 1000 then raise exception 'This survey is full.'; end if;
  if jsonb_typeof(p_notes) = 'object' then
    select coalesce(jsonb_object_agg(e.key, left(trim(e.value), 300)), '{}') into k from jsonb_each_text(p_notes) e
    where e.key ~ '^[0-9]{1,2}$' and e.key::int < array_length(p_answers, 1) and trim(coalesce(e.value, '')) <> '';
  end if;
  insert into check_answers (survey_id, batch, answers, comment, checkin, notes)
  values (s.id, n / 3, p_answers, left(trim(coalesce(p_comment, '')), 500), case when p_checkin in ('none', '1', '2-3', '4+') then p_checkin else '' end, k);
  if i.id is not null then update check_invites set responded = true where id = i.id; end if;
end $$;

create or replace function team_checks(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when can_lead(p_org) then coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'code', case when s.owner_id = auth.uid() then s.code end, 'label', s.label, 'team', s.team_id, 'teamName', t.name,
        'closed', s.closed, 'on', coalesce(s.closed_at, s.created_at)::date, 'by', account_name(s.owner_id),
        'responses', (select count(*) from check_answers a where a.survey_id = s.id),
        'asked', (select count(*) from check_invites i where i.survey_id = s.id), 'result', check_combined(s.id)) order by s.created_at desc)
    from check_surveys s join teams t on t.id = s.team_id where s.org_id = p_org and s.kind in ('team', 'culture') and can_see_team(s.team_id)), '[]') end;
$$;

create or replace function campaign_optin(p_email text, p_again text, p_wording text, p_check text, p_source jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if length(e) > 200 or e !~ '^[^@[:space:]<>"'',;]+@[^@[:space:]<>"'',;]+\.[^@[:space:]<>"'',;]+$' then raise exception 'Enter a valid email.'; end if;
  if lower(trim(coalesce(p_again, ''))) <> e then raise exception 'The two email addresses don''t match.'; end if;
  if p_wording is distinct from 'Email me occasional tips on building team culture from Horizon Line Group. I can unsubscribe at any time.'
    then raise exception 'Reload the page, then try again.'; end if;
  if coalesce(p_check, '') not in ('team', 'culture', 'inspire', 'maturity') then raise exception 'That check doesn''t exist.'; end if;
  if not within_limit('optinip:' || campaign_caller(), 20, interval '1 hour') or not within_limit('optin:' || md5(e), 3, interval '1 hour')
    or not within_limit('optinday:' || md5(e), 6, interval '1 day')
    then raise exception 'Too many tries. Wait a while, then ask again.'; end if;
  insert into marketing_optins (email, wording, check_kind, utm_source, utm_medium, utm_campaign, ref)
  values (e, p_wording, p_check, campaign_clean(p_source, 'utm_source', 60), campaign_clean(p_source, 'utm_medium', 60),
    campaign_clean(p_source, 'utm_campaign', 60), campaign_clean(p_source, 'ref', 40))
  on conflict (email) do update set consented_at = now(), wording = excluded.wording, check_kind = excluded.check_kind, unsubscribed_at = null;
end $$;

create or replace function campaign_completed(p_check text, p_source jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_check, '') not in ('team', 'culture', 'inspire', 'maturity') then return; end if;
  if not within_limit('done:' || campaign_caller(), 60, interval '1 hour') then return; end if;
  insert into campaign_events (kind, check_kind, utm_source, utm_medium, utm_campaign, ref)
  values ('completion', p_check, campaign_clean(p_source, 'utm_source', 60), campaign_clean(p_source, 'utm_medium', 60),
    campaign_clean(p_source, 'utm_campaign', 60), campaign_clean(p_source, 'ref', 40));
end $$;

create or replace function trial_state(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g organizations; d int; done jsonb; drafts int;
begin
  if not (coalesce(is_member(o), false) or is_platform_admin()) then
    raise exception 'Not a member of this organization.';
  end if;
  select * into g from organizations where id = o;
  if not exists (select 1 from rollouts where org_id = o and trial_path)
     or access_status(o) is distinct from 'trial'
     or not exists (select 1 from memberships where org_id = o and user_id = auth.uid() and role = 'champion')
     or exists (select 1 from notice_dismissals where user_id = auth.uid() and key = 'trialguide:' || o) then
    return jsonb_build_object('launch_held', launch_held(o), 'guide', null);
  end if;
  d := greatest(1, least(30, 30 - (g.trial_ends_at - portal_today())));
  -- Sessions that happened: not an example, a draft, or still running.
  with ran as (
    select i.ritual_id, s.seeded_from
      from iterations i left join system_categories s on s.id = i.system_category_id
     where i.org_id = o and not i.is_draft and not i.archived and not coalesce(i.is_example, false)
       and coalesce(i.status, '') not in ('live', 'open') and i.held_at <= now())
  select jsonb_build_object(
    'check', exists (select 1 from check_surveys where org_id = o and kind in ('team', 'culture'))
          or exists (select 1 from check_results where user_id = auth.uid() and kind in ('team', 'culture')),
    'gather', exists (select 1 from ran where seeded_from = 'culture_gather'),
    'refine', exists (select 1 from behaviors where org_id = o and not coalesce(is_example, false) and not is_draft and not coalesce(archived, false)),
    'practice', exists (select 1 from ran join rituals r on r.id = ran.ritual_id where r.applies_to_all),
    'plan', g.billing_cycle is not null)
    into done;
  select count(*)::int into drafts from behaviors where org_id = o and is_draft and not coalesce(archived, false);
  return jsonb_build_object('launch_held', launch_held(o), 'guide', done || jsonb_build_object(
    'day', d, 'week', least(4, (d - 1) / 7 + 1), 'ends', g.trial_ends_at, 'drafts', drafts,
    'behavior', (select id from behaviors where org_id = o and not coalesce(is_example, false) and not is_draft and not coalesce(archived, false) order by number limit 1)));
end $$;

/* ------------------------------------------------------- the culture board */

-- board_slot as R11.14 left it, with the six questions worded as in six.js. What a new system is given.
create or replace function board_slot(sk text, lib text)
returns jsonb language sql immutable set search_path = public as $$
  select case
    when sk = 'culture_launch' and lib = 'session_invite' then jsonb_build_object('link', 'behaviors')
    when sk = 'culture_gather' and lib = 'bs_prework' then jsonb_build_object(
      'gap', 'Where is the biggest gap between what we say we value and how we work day to day?',
      'practice', 'About 20 minutes, on your own time. Write one thing you could see someone do on each line.')
    when sk = 'culture_refine' and lib = 'bs_gaps' then jsonb_build_object('areas', $j$[
      {"name":"Character","question":"Who are we when it costs us?"},{"name":"Connection","question":"How do we treat people?"},
      {"name":"Craft","question":"How do we create clarity and build capability?"},{"name":"Cause","question":"Who is this for and why does it matter?"},
      {"name":"Change","question":"How do we stay significant?"},{"name":"Cheer","question":"What brings us joy?"}]$j$::jsonb)
    when sk = 'culture_refine' and lib = 'bs_vote' then jsonb_build_object('practice', 'Which of these would change the most here? Vote quietly, on your own. Counts stay hidden until everyone is done.')
  end;
$$;

-- Copies already held: an agenda's settings, a ritual's own, and open boards. Only a list that is still exactly the
-- old default changes, so a list with any question, name or order edited is left alone, as are closed boards and notes.
do $do$
declare
  was jsonb := $j$[
      {"name":"Character","question":"Who are we when it costs us?"},{"name":"Connection","question":"How do we treat people?"},
      {"name":"Craft","question":"How do we make decisions and do our work?"},{"name":"Cause","question":"Who is this for? What impact will we make?"},
      {"name":"Change","question":"How do we adapt, grow, and accept to stay significant?"},{"name":"Cheer","question":"What brings joy? How do we recognize progress and stay sharp?"}]$j$;
  now_ jsonb := board_slot('culture_refine', 'bs_gaps') -> 'areas';
begin
  update ritual_systems set settings = jsonb_set(settings, '{areas}', now_) where settings -> 'areas' = was;
  update rituals set settings = jsonb_set(settings, '{areas}', now_) where settings -> 'areas' = was;
  update boards set areas = now_, seq = seq + 1 where status = 'open' and areas = was;
end $do$;

notify pgrst, 'reload schema';
