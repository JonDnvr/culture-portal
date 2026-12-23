-- R11.5: the surveys app at /checks. One account for it and the portal, and the Team Culture Check.
-- Answers are readable only through functions: nobody sees any until 3 people have answered, new ones show 3 at a
-- time while a survey is open, and no time or name is kept beside an answer.

/* ------------------------------------------------------------------ tables */

/** Someone's own results. Only they can read them. */
create table if not exists check_results (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null default 'team' check (kind in ('team')),
  answers smallint[] not null,
  comment text not null default '' check (length(comment) <= 500),
  taken_at timestamptz not null default now()
);
create index if not exists check_results_user on check_results (user_id, taken_at desc);
alter table check_results enable row level security;
drop policy if exists "own results" on check_results;
create policy "own results" on check_results for all using (user_id = auth.uid()) with check (user_id = auth.uid());

/** A team survey. org_id and team_id are set only when its owner shares the combined result with a portal. */
create table if not exists check_surveys (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  kind text not null default 'team' check (kind in ('team')),
  owner_id uuid not null references auth.users on delete cascade,
  label text not null,
  org_id uuid references organizations on delete set null,
  team_id uuid references teams on delete set null,
  base smallint[],
  leader smallint[],
  closed boolean not null default false,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists check_surveys_owner on check_surveys (owner_id, created_at desc);
create index if not exists check_surveys_org on check_surveys (org_id) where org_id is not null;
alter table check_surveys enable row level security;

/** Who was asked. It says whether they answered, never what or when. */
create table if not exists check_invites (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references check_surveys on delete cascade,
  email text not null,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  sent_at timestamptz not null default now(),
  reminded_at timestamptz,
  responded boolean not null default false,
  unique (survey_id, email)
);
alter table check_invites enable row level security;

/** The answers, with no link to a person and no time. batch groups them in threes, in the order they came. */
create table if not exists check_answers (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references check_surveys on delete cascade,
  batch int not null,
  answers smallint[] not null,
  comment text not null default '',
  checkin text not null default ''
);
create index if not exists check_answers_survey on check_answers (survey_id, batch);
alter table check_answers enable row level security;

/** An invitation to join an organization, for someone who already has an account. */
create table if not exists org_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations on delete cascade,
  email text not null,
  name text not null default '',
  role member_role not null default 'member',
  team_id uuid,
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  unique (org_id, email)
);
alter table org_invites enable row level security;

create table if not exists rate_hits (key text not null, at timestamptz not null default now());
create index if not exists rate_hits_key on rate_hits (key, at);
alter table rate_hits enable row level security;

revoke all on check_surveys, check_invites, check_answers, org_invites, rate_hits from anon, authenticated;
revoke all on check_results from anon;

/* ----------------------------------------------------------------- helpers */

/** Counts one try and says whether it is still within the limit. */
create or replace function within_limit(p_key text, p_max int, p_window interval) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from rate_hits where at < now() - interval '1 day';
  perform pg_advisory_xact_lock(hashtext('rate:' || p_key));
  select count(*) into n from rate_hits where key = p_key and at > now() - p_window;
  if n >= p_max then return false; end if;
  insert into rate_hits (key) values (p_key);
  return true;
end $$;

create or replace function check_ok(p smallint[]) returns boolean language sql immutable as $$
  select coalesce(array_ndims(p) = 1 and array_length(p, 1) = 24 and 1 <= all (p) and 5 >= all (p), false);
$$;
alter table check_results drop constraint if exists check_results_answers;
alter table check_results add constraint check_results_answers check (check_ok(answers));

create or replace function account_name(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(trim(m.display_name), '') from memberships m where m.user_id = p_user limit 1),
    nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''), split_part(u.email, '@', 1))
  from auth.users u where u.id = p_user;
$$;

/** The answers a survey's owner may see now: none under 3, whole threes while it is open, all once closed. */
create or replace function check_shown(p_survey uuid) returns setof check_answers
language sql stable security definer set search_path = public as $$
  select a.* from check_answers a join check_surveys s on s.id = a.survey_id,
    lateral (select count(*) n from check_answers x where x.survey_id = p_survey) c
  where a.survey_id = p_survey and c.n >= 3 and (s.closed or a.batch < c.n / 3)
  order by md5(a.id::text);
$$;

/** Combined scores for one survey, or null under 3 people. The questions run P1-8, C1-8, A1-4, T1-4. */
create or replace function check_combined(p_survey uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with v as (select a.id, q.n, q.v from check_shown(p_survey) a, unnest(a.answers) with ordinality q(v, n)),
  i as (select n, avg(v) a, stddev_pop(v) sd from v group by n)
  select case when (select count(*) from check_shown(p_survey)) >= 3 then jsonb_build_object(
    'n', (select count(*) from check_shown(p_survey)),
    'p', (select round(avg(v), 1) from v where n <= 8), 'c', (select round(avg(v), 1) from v where n between 9 and 16),
    'a', (select round(avg(v), 1) from v where n between 17 and 20), 't', (select round(avg(v), 1) from v where n >= 21),
    'heart', (select round(avg(v), 1) from v where n <= 12), 'head', (select round(avg(v), 1) from v where n > 12),
    'items', (select jsonb_agg(jsonb_build_array(round(a, 1), round(sd, 1)) order by n) from i)) end;
$$;

create or replace function my_check(p_code text) returns check_surveys
language plpgsql stable security definer set search_path = public as $$
declare s check_surveys;
begin
  select * into s from check_surveys where code = p_code and owner_id = auth.uid();
  if s.id is null then raise exception 'That survey was not found in your account.'; end if;
  return s;
end $$;

create or replace function check_state(s check_surveys) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', s.code, 'label', s.label, 'closed', s.closed, 'created', s.created_at,
    'responses', (select count(*) from check_answers a where a.survey_id = s.id),
    'shown', (select count(*) from check_shown(s.id)),
    'responded', (select count(*) from check_invites i where i.survey_id = s.id and i.responded),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('email', i.email, 'sent', i.sent_at::date) order by i.email) from check_invites i where i.survey_id = s.id), '[]'),
    'reminded', (select max(i.reminded_at) from check_invites i where i.survey_id = s.id),
    'team', s.team_id, 'teamName', (select t.name from teams t where t.id = s.team_id),
    'orgName', (select o.name from organizations o where o.id = s.org_id));
$$;

/** The same, by id, for the checks function once it has checked the owner. */
create or replace function check_state_by_id(p_survey uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select check_state(s) from check_surveys s where s.id = p_survey;
$$;

/* -------------------------------------------------- running a team survey */

/** Sharing with a portal: a leader or admin there, for a team they can see. */
create or replace function check_team_org(p_team uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare o uuid;
begin
  if p_team is null then return null; end if;
  select org_id into o from teams where id = p_team and not archived;
  if o is null or not can_lead(o) or not can_see_team(p_team) then raise exception 'Only a leader or admin can share a survey with that team.'; end if;
  return o;
end $$;

create or replace function my_checks() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(check_state(s) order by s.created_at desc), '[]') from check_surveys s where s.owner_id = auth.uid();
$$;

create or replace function check_get(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$ select check_state(my_check(p_code)); $$;

create or replace function check_create(p_label text, p_code text, p_base smallint[] default null, p_team uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s check_surveys; c text := trim(both '-' from regexp_replace(lower(trim(coalesce(p_code, ''))), '[^a-z0-9_]+', '-', 'g')); o uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to run a team survey.'; end if;
  if length(c) < 4 or length(c) > 60 then raise exception 'Use a code of 4 to 60 letters, numbers or dashes.'; end if;
  if p_base is not null and not check_ok(p_base) then raise exception 'That saved result can''t be used.'; end if;
  if (select count(*) from check_surveys where owner_id = auth.uid()) >= 100 then raise exception 'You have 100 surveys. Remove one first.'; end if;
  o := check_team_org(p_team);
  begin
    insert into check_surveys (code, owner_id, label, base, org_id, team_id)
    values (c, auth.uid(), coalesce(nullif(left(trim(p_label), 80), ''), c), p_base, o, p_team) returning * into s;
  exception when unique_violation then raise exception 'That survey code is already in use. Choose a different one.';
  end;
  return check_state(s);
end $$;

/** Closing shows every answer, so a survey with results can't be reopened: one more answer would stand out. */
create or replace function check_close(p_code text, p_closed boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin
  perform 1 from check_surveys where id = s.id for update;
  if not p_closed and s.closed and (select count(*) from check_answers where survey_id = s.id) >= 3 then
    raise exception 'Its results are complete, so it can''t be reopened. Start a new survey instead.';
  end if;
  update check_surveys set closed = p_closed, closed_at = case when p_closed then coalesce(closed_at, now()) end where id = s.id returning * into s;
  return check_state(s);
end $$;

/** Share the combined result with a team in the portal, or stop (null). */
create or replace function check_share(p_code text, p_team uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code); o uuid := check_team_org(p_team);
begin
  update check_surveys set org_id = o, team_id = p_team where id = s.id returning * into s;
  return check_state(s);
end $$;

create or replace function check_remove(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin delete from check_surveys where id = s.id; end $$;

/** Everything the owner's result page needs. Never an id, a name or a time beside an answer. */
create or replace function check_full(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin
  return jsonb_build_object('state', check_state(s), 'base', to_jsonb(s.base), 'leader', to_jsonb(s.leader),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('answers', a.answers, 'comment', a.comment, 'checkin', a.checkin) order by md5(a.id::text)) from check_shown(s.id) a), '[]'),
    'earlier', coalesce((select jsonb_agg(jsonb_build_object('label', e.label, 'heart', c.j -> 'heart', 'head', c.j -> 'head') order by e.created_at)
      from check_surveys e, lateral (select check_combined(e.id) j) c where e.owner_id = s.owner_id and e.created_at < s.created_at and c.j is not null), '[]'));
end $$;

/** The leader's own answers. They never count toward the team. */
create or replace function check_lead_answers(p_code text, p_answers smallint[]) returns void
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin
  if not check_ok(p_answers) then raise exception 'Please answer every question.'; end if;
  update check_surveys set leader = p_answers where id = s.id;
end $$;

/* ---------------------------------------- answering, with no account */

create or replace function check_info(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', s.code, 'label', s.label, 'closed', s.closed, 'leader', split_part(account_name(s.owner_id), ' ', 1),
    'orgName', (select o.name from organizations o where o.id = s.org_id), 'mine', s.owner_id = auth.uid())
  from check_surveys s where s.code = lower(trim(p_code));
$$;

create or replace function check_submit(p_code text, p_answers smallint[], p_comment text default '', p_checkin text default '', p_token text default null) returns void
language plpgsql security definer set search_path = public as $$
declare s check_surveys; n int; i check_invites; ip text;
begin
  select * into s from check_surveys where code = lower(trim(p_code)) for update;
  if s.id is null then raise exception 'That survey code was not found. Check it with your team leader.'; end if;
  if s.closed then raise exception 'This survey is closed.'; end if;
  if not check_ok(p_answers) then raise exception 'Please answer every question.'; end if;
  if nullif(p_token, '') is not null then
    select * into i from check_invites where survey_id = s.id and token = p_token;
    if i.responded then raise exception 'You have already answered this survey.'; end if;
  end if;
  ip := split_part(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1);
  if not within_limit('answer:' || md5(ip || s.id::text), 60, interval '1 hour') then raise exception 'Too many answers from this network. Try again in an hour.'; end if;
  select count(*) into n from check_answers where survey_id = s.id;
  if n >= 1000 then raise exception 'This survey is full.'; end if;
  insert into check_answers (survey_id, batch, answers, comment, checkin)
  values (s.id, n / 3, p_answers, left(trim(coalesce(p_comment, '')), 500), case when p_checkin in ('none', '1', '2-3', '4+') then p_checkin else '' end);
  if i.id is not null then update check_invites set responded = true where id = i.id; end if;
end $$;

/* --------------------------------------------------------- in the portal */

/** Combined team results shared with an organization, newest first, for leaders and admins. */
create or replace function team_checks(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when can_lead(p_org) then coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'code', case when s.owner_id = auth.uid() then s.code end, 'label', s.label, 'team', s.team_id, 'teamName', t.name,
        'closed', s.closed, 'on', coalesce(s.closed_at, s.created_at)::date, 'by', account_name(s.owner_id),
        'responses', (select count(*) from check_answers a where a.survey_id = s.id),
        'asked', (select count(*) from check_invites i where i.survey_id = s.id), 'result', check_combined(s.id)) order by s.created_at desc)
    from check_surveys s join teams t on t.id = s.team_id where s.org_id = p_org and can_see_team(s.team_id)), '[]') end;
$$;

/* ------------------------------------- one account, one organization at a time */

drop policy if exists "read own request" on access_requests;
create policy "read own request" on access_requests for select using (user_id = auth.uid());

alter table access_requests drop constraint if exists access_requests_status_check;
alter table access_requests add constraint access_requests_status_check check (status in ('pending', 'approved', 'declined', 'cancelled'));

create or replace function cancel_my_request() returns void
language sql security definer set search_path = public as $$
  update access_requests set status = 'cancelled' where user_id = auth.uid() and status = 'pending';
$$;

/** For the account functions only: who an email belongs to. */
create or replace function account_by_email(p_email text) returns table (id uuid, confirmed boolean, org_id uuid)
language sql stable security definer set search_path = public as $$
  select u.id, u.email_confirmed_at is not null, (select m.org_id from memberships m where m.user_id = u.id limit 1)
  from auth.users u where lower(u.email) = lower(trim(p_email)) limit 1;
$$;

/** Whether this account holds survey results, which only its owner may open. */
create or replace function has_private_checks(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from check_results where user_id = p_user) or exists (select 1 from check_surveys where owner_id = p_user);
$$;

create or replace function org_invite_info(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('orgName', o.name, 'email', i.email, 'used', i.accepted_at is not null, 'expired', i.created_at < now() - interval '30 days')
  from org_invites i join organizations o on o.id = i.org_id where i.token = p_token;
$$;

create or replace function accept_org_invite(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare i org_invites; mine text; o uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into i from org_invites where token = p_token for update;
  if i.id is null or i.accepted_at is not null or i.created_at < now() - interval '30 days' then raise exception 'This invitation has been used or has expired. Ask for a new one.'; end if;
  select lower(email) into mine from auth.users where id = auth.uid();
  if mine is distinct from lower(i.email) then raise exception 'This invitation was sent to %. Sign in with that email.', i.email; end if;
  select org_id into o from memberships where user_id = auth.uid() limit 1;
  if o = i.org_id then update org_invites set accepted_at = now() where id = i.id; return; end if;
  if o is not null then raise exception 'You already belong to another organization. You can be in one at a time, so ask an admin there to remove you first.'; end if;
  insert into memberships (org_id, user_id, role, display_name, email)
  values (i.org_id, auth.uid(), i.role, coalesce(nullif(i.name, ''), account_name(auth.uid())), mine);
  if i.team_id is not null and exists (select 1 from teams where id = i.team_id and org_id = i.org_id and not archived) then
    insert into team_members (team_id, org_id, user_id) values (i.team_id, i.org_id, auth.uid());
  end if;
  update org_invites set accepted_at = now() where id = i.id;
  update access_requests set status = 'cancelled' where user_id = auth.uid() and status = 'pending';
end $$;

/**
 * Someone leaves an organization and keeps their account. What they wrote stays. Open work they owned
 * goes back to having no owner, and nothing about the organization reaches them any more.
 */
create or replace function leave_org(p_org uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update items set owner_id = null where org_id = p_org and owner_id = p_user and state in ('open', 'working');
  update measures set owner_id = null where org_id = p_org and owner_id = p_user;
  update themes set owner_id = null where org_id = p_org and owner_id = p_user;
  update initiatives set owner_id = null where org_id = p_org and owner_id = p_user;
  update rhythm_rituals set lead_user_id = null where lead_user_id = p_user and rhythm_id in (select id from rhythms where org_id = p_org);
  update rhythms set facilitator_id = nullif(facilitator_id, p_user), scribe_id = nullif(scribe_id, p_user) where org_id = p_org and p_user in (facilitator_id, scribe_id);
  delete from rhythm_people where user_id = p_user and rhythm_id in (select id from rhythms where org_id = p_org);
  delete from team_members where org_id = p_org and user_id = p_user;
  delete from team_join_requests where user_id = p_user;
  delete from calendar_links where user_id = p_user;
  delete from reply_tokens where user_id = p_user;
  delete from record_follows where user_id = p_user;
  delete from notifications where user_id = p_user;
  delete from coach_threads where user_id = p_user;
  update check_surveys set org_id = null, team_id = null where org_id = p_org and owner_id = p_user and not exists (select 1 from check_answers a where a.survey_id = check_surveys.id);
  delete from memberships where org_id = p_org and user_id = p_user;
end $$;

/* ------------------------------------------------------------------ who may */

revoke execute on function within_limit(text, int, interval), check_shown(uuid), check_combined(uuid), my_check(text), check_state(check_surveys), check_state_by_id(uuid), check_team_org(uuid), account_name(uuid),
  account_by_email(text), has_private_checks(uuid), leave_org(uuid, uuid), my_checks(), check_get(text), check_create(text, text, smallint[], uuid), check_close(text, boolean),
  check_share(text, uuid), check_remove(text), check_full(text), check_lead_answers(text, smallint[]), check_info(text), check_submit(text, smallint[], text, text, text),
  team_checks(uuid), cancel_my_request(), org_invite_info(text), accept_org_invite(text) from public, anon, authenticated;
grant execute on function check_info(text), check_submit(text, smallint[], text, text, text), org_invite_info(text) to anon, authenticated;
grant execute on function my_checks(), check_get(text), check_create(text, text, smallint[], uuid), check_close(text, boolean), check_share(text, uuid), check_remove(text),
  check_full(text), check_lead_answers(text, smallint[]), team_checks(uuid), cancel_my_request(), accept_org_invite(text) to authenticated;
grant execute on function within_limit(text, int, interval), check_state_by_id(uuid), account_by_email(text), account_name(uuid), has_private_checks(uuid), leave_org(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
