-- R11.6: the two leader checks in the surveys app: Inspirational Leadership (the 6Cs, 18 questions) and Leadership
-- Maturity (10 questions). They use the same tables and the same rules as team surveys: nobody sees an answer until
-- 3 people have answered, and new ones show 3 at a time. A leader's survey can never be linked to an organization,
-- so no portal, admin or champion can reach its scores.

/** Whether these answers fit the check: 24 for a team, 18 for the 6Cs, 10 for maturity, each 1 to 5. */
create or replace function check_fits(p_kind text, p smallint[]) returns boolean language sql immutable as $$
  select coalesce(array_ndims(p) = 1 and array_length(p, 1) = case p_kind when 'team' then 24 when 'inspire' then 18 when 'maturity' then 10 end
    and 1 <= all (p) and 5 >= all (p), false);
$$;

alter table check_results drop constraint if exists check_results_kind_check;
alter table check_results add constraint check_results_kind_check check (kind in ('team', 'inspire', 'maturity'));
alter table check_results drop constraint if exists check_results_answers;
alter table check_results add constraint check_results_answers check (check_fits(kind, answers));
-- The 6C questions where someone chose both ends, with their own note on why.
alter table check_results add column if not exists mix jsonb not null default '[]' check (jsonb_typeof(mix) = 'array' and length(mix::text) < 20000);

alter table check_surveys drop constraint if exists check_surveys_kind_check;
alter table check_surveys add constraint check_surveys_kind_check check (kind in ('team', 'inspire', 'maturity'));
alter table check_surveys drop constraint if exists check_surveys_leader_private;
alter table check_surveys add constraint check_surveys_leader_private check (kind = 'team' or (org_id is null and team_id is null and base is not null));

-- A comment on one question, by its place in the check: {"0": "…"}.
alter table check_answers add column if not exists notes jsonb not null default '{}';

create or replace function check_state(s check_surveys) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', s.code, 'kind', s.kind, 'label', s.label, 'closed', s.closed, 'created', s.created_at,
    'responses', (select count(*) from check_answers a where a.survey_id = s.id),
    'shown', (select count(*) from check_shown(s.id)),
    'responded', (select count(*) from check_invites i where i.survey_id = s.id and i.responded),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('email', i.email, 'sent', i.sent_at::date) order by i.email) from check_invites i where i.survey_id = s.id), '[]'),
    'reminded', (select max(i.reminded_at) from check_invites i where i.survey_id = s.id),
    'team', s.team_id, 'teamName', (select t.name from teams t where t.id = s.team_id),
    'orgName', (select o.name from organizations o where o.id = s.org_id));
$$;

/** Your surveys of one kind, newest first; every kind when it is null. */
drop function if exists my_checks();
create or replace function my_checks(p_kind text default 'team') returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(check_state(s) order by s.created_at desc), '[]') from check_surveys s
  where s.owner_id = auth.uid() and (p_kind is null or s.kind = p_kind);
$$;

drop function if exists check_create(text, text, smallint[], uuid);
create or replace function check_create(p_label text, p_code text, p_base smallint[] default null, p_team uuid default null, p_kind text default 'team') returns jsonb
language plpgsql security definer set search_path = public as $$
declare s check_surveys; c text := trim(both '-' from regexp_replace(lower(trim(coalesce(p_code, ''))), '[^a-z0-9_]+', '-', 'g')); o uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to run a survey.'; end if;
  if coalesce(p_kind, '') not in ('team', 'inspire', 'maturity') then raise exception 'That survey doesn''t exist.'; end if;
  if length(c) < 4 or length(c) > 60 then raise exception 'Use a code of 4 to 60 letters, numbers or dashes.'; end if;
  if p_kind <> 'team' and p_base is null then raise exception 'Take the check first. Others'' answers are compared with yours.'; end if;
  if p_base is not null and not check_fits(p_kind, p_base) then raise exception 'That saved result can''t be used.'; end if;
  if p_kind <> 'team' and p_team is not null then raise exception 'A leader check stays private. It can''t be shared with a team.'; end if;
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
  if s.kind <> 'team' then raise exception 'A leader check stays private. It can''t be shared with a team.'; end if;
  update check_surveys set org_id = o, team_id = p_team where id = s.id returning * into s;
  return check_state(s);
end $$;

create or replace function check_full(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin
  return jsonb_build_object('state', check_state(s), 'base', to_jsonb(s.base), 'leader', to_jsonb(s.leader),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('answers', a.answers, 'comment', a.comment, 'checkin', a.checkin, 'notes', a.notes) order by md5(a.id::text)) from check_shown(s.id) a), '[]'),
    'earlier', case when s.kind = 'team' then coalesce((select jsonb_agg(jsonb_build_object('label', e.label, 'heart', c.j -> 'heart', 'head', c.j -> 'head') order by e.created_at)
      from check_surveys e, lateral (select check_combined(e.id) j) c where e.owner_id = s.owner_id and e.kind = 'team' and e.created_at < s.created_at and c.j is not null), '[]') else '[]' end);
end $$;

create or replace function check_lead_answers(p_code text, p_answers smallint[]) returns void
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin
  if s.kind <> 'team' or not check_fits('team', p_answers) then raise exception 'Please answer every question.'; end if;
  update check_surveys set leader = p_answers where id = s.id;
end $$;

create or replace function check_info(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', s.code, 'kind', s.kind, 'label', s.label, 'closed', s.closed, 'leader', split_part(account_name(s.owner_id), ' ', 1),
    'orgName', (select o.name from organizations o where o.id = s.org_id), 'mine', coalesce(s.owner_id = auth.uid(), false))
  from check_surveys s where s.code = lower(trim(p_code));
$$;

drop function if exists check_submit(text, smallint[], text, text, text);
create or replace function check_submit(p_code text, p_answers smallint[], p_comment text default '', p_checkin text default '', p_token text default null, p_notes jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare s check_surveys; n int; i check_invites; ip text; k jsonb := '{}';
begin
  select * into s from check_surveys where code = lower(trim(p_code)) for update;
  if s.id is null then raise exception 'That survey code was not found. Check it with the person who invited you.'; end if;
  if s.closed then raise exception 'This survey is closed.'; end if;
  if s.kind <> 'team' and s.owner_id = auth.uid() then raise exception 'This survey asks other people about you. Take the check yourself instead.'; end if;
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
    from check_surveys s join teams t on t.id = s.team_id where s.org_id = p_org and s.kind = 'team' and can_see_team(s.team_id)), '[]') end;
$$;

revoke execute on function my_checks(text), check_create(text, text, smallint[], uuid, text), check_submit(text, smallint[], text, text, text, jsonb) from public, anon, authenticated;
grant execute on function check_submit(text, smallint[], text, text, text, jsonb) to anon, authenticated;
grant execute on function my_checks(text), check_create(text, text, smallint[], uuid, text) to authenticated;

drop function if exists check_ok(smallint[]);

notify pgrst, 'reload schema';
