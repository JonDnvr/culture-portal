-- R11.34. Safe to apply while R11.33 is live, and safe to run twice: everything here adds to what is there.

/* ---------------------------------------------------------------- your own reaction on list rows */

do $$
declare d text; was text := $a$'followers', coalesce(fc.n, 0), 'stories'$a$;
  now_ text := $a$'followers', coalesce(fc.n, 0), 'mine', (select x.reaction from record_reactions x where x.record_id = ids.id and x.comment_id is null and x.user_id = auth.uid() limit 1), 'stories'$a$;
begin
  d := replace(pg_get_functiondef('record_counts(uuid)'::regprocedure), E'\r', '');
  if position(now_ in d) > 0 then return; end if;
  if position(was in d) = 0 then raise exception 'Nothing to change in record_counts'; end if;
  execute replace(d, was, now_);
end $$;

/* ------------------------------------- results where fewer than three people were asked */

-- The one rule (R11.34), wherever answers are hidden until three people have answered: where fewer than 3 people were
-- asked, results show from the first answer. Where 3 or more were asked, or the number isn't known, it takes 3.
create or replace function privacy_need(p_asked integer) returns integer language sql immutable set search_path = public as $$
  select case when p_asked between 1 and 2 then 1 else 3 end;
$$;
revoke execute on function privacy_need(integer) from public, anon, authenticated;

-- The number asked, where more answered than were counted; still unknown where nobody is known to have been asked.
create or replace function asked_of(p_asked integer, p_answered integer) returns integer language sql immutable set search_path = public as $$
  select case when p_asked > 0 then greatest(p_asked, p_answered) end;
$$;
revoke execute on function asked_of(integer, integer) from public, anon, authenticated;

-- The highest number ever asked, by survey or session, so removing someone can't open results that were hidden.
create table if not exists asked_high (id uuid primary key, n integer not null);
alter table asked_high enable row level security;
revoke all on asked_high from public, anon, authenticated;
grant all on asked_high to service_role;

create or replace function note_asked(p_id uuid, p_n integer) returns void language sql security definer set search_path = public as $$
  insert into asked_high (id, n) values (p_id, coalesce(p_n, 0)) on conflict (id) do update set n = greatest(asked_high.n, excluded.n);
$$;
revoke execute on function note_asked(uuid, integer) from public, anon, authenticated;

-- A session's people: those in it and those invited to it.
create or replace function session_asked(p_iteration uuid) returns integer language sql stable security definer set search_path = public as $$
  select greatest(
    (select count(*)::int from (select user_id from session_people where iteration_id = p_iteration
       union select unnest(live_invites) from iterations where id = p_iteration) u),
    coalesce((select async_invited from iterations where id = p_iteration), 0),
    coalesce((select n from asked_high where id = p_iteration), 0));
$$;
revoke execute on function session_asked(uuid) from public, anon, authenticated;

-- A board's: the largest of the sessions it was used in.
create or replace function board_asked(b uuid) returns integer language sql stable security definer set search_path = public as $$
  select coalesce(max(session_asked(s.iteration_id)), 0) from board_sessions s where s.board_id = b;
$$;
revoke execute on function board_asked(uuid) from public, anon, authenticated;

-- A Culture review's: everyone who may answer it.
create or replace function review_asked(p_iteration uuid) returns integer language sql stable security definer set search_path = public as $$
  select greatest(session_asked(p_iteration),
    coalesce((select case when r.audience is null then pulse_active(r.org_id)
                else (select count(*)::int from (select unnest(r.audience) union select unnest(i.live_invites) from iterations i where i.id = r.iteration_id
                        union select user_id from session_people where iteration_id = r.iteration_id) u) end
                from culture_reviews r where r.iteration_id = p_iteration), 0));
$$;
revoke execute on function review_asked(uuid) from public, anon, authenticated;

create or replace function asked_session_people() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform note_asked(new.iteration_id, session_asked(new.iteration_id));
  if exists (select 1 from culture_reviews where iteration_id = new.iteration_id) then
    perform note_asked(new.iteration_id, review_asked(new.iteration_id));
  end if;
  return null;
end $$;
create or replace function asked_iteration() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform note_asked(new.id, session_asked(new.id));
  return null;
end $$;
create or replace function asked_review() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform note_asked(new.iteration_id, review_asked(new.iteration_id));
  return null;
end $$;
create or replace function asked_invite() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform note_asked(new.survey_id, (select count(*)::int from check_people(new.survey_id)));
  return null;
end $$;
revoke execute on function asked_session_people(), asked_iteration(), asked_review(), asked_invite() from public, anon, authenticated;
drop trigger if exists asked_session_people on session_people;
create trigger asked_session_people after insert or update on session_people for each row execute function asked_session_people();
drop trigger if exists asked_iteration on iterations;
create trigger asked_iteration after insert or update of live_invites, async_invited on iterations for each row execute function asked_iteration();
-- Not when the review's row is made: its chosen people are set just after, so that is when they are counted. And at
-- the first answers, for a review nobody chose people for.
drop trigger if exists asked_review on culture_reviews;
create trigger asked_review after update of audience on culture_reviews for each row execute function asked_review();
drop trigger if exists asked_review_mark on review_marks;
create trigger asked_review_mark after insert on review_marks for each row execute function asked_review();
drop trigger if exists asked_invite on check_invites;
create trigger asked_invite after insert on check_invites for each row execute function asked_invite();

create or replace function asked_team() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform note_asked(s.id, (select count(*)::int from check_people(s.id))) from check_surveys s where s.team_id = new.team_id;
  return null;
end $$;
revoke execute on function asked_team() from public, anon, authenticated;
drop trigger if exists asked_team on team_members;
create trigger asked_team after insert or update of left_on on team_members for each row execute function asked_team();

-- After an answer: whoever gave it is marked as having answered, and nothing else is kept about them. With a link from
-- an email that invitation is the one; signed in without one, their own invitation, or their place on the team. One
-- answer marks one person.
create or replace function check_mark(p_survey uuid, p_invite uuid) returns void language plpgsql security definer set search_path = public as $$
declare mine uuid := p_invite; s check_surveys;
begin
  select * into s from check_surveys where id = p_survey;
  if mine is null and auth.uid() is not null then
    select i.id into mine from check_invites i where i.survey_id = p_survey and not i.responded
       and lower(i.email) in (select lower(email) from auth.users where id = auth.uid()
                              union select lower(email) from memberships where user_id = auth.uid() and org_id = s.org_id)
     order by i.sent_at, i.id limit 1;
    if mine is null then
      insert into check_answered (survey_id, user_id)
        select p_survey, auth.uid() where exists (select 1 from team_members where team_id = s.team_id and user_id = auth.uid() and left_on is null)
        on conflict do nothing;
    end if;
  end if;
  if mine is not null then update check_invites set responded = true where id = mine; end if;
  perform note_asked(p_survey, (select count(*)::int from check_people(p_survey)));
end $$;
revoke execute on function check_mark(uuid, uuid) from public, anon, authenticated;

-- Before invitations go out: whether the survey will be a small one once these addresses are asked. Three or more is
-- recorded at once, so results can't open early if the rest fail to send.
create or replace function check_plan(p_survey uuid, p_emails text[]) returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  select greatest(count(*)::int, coalesce((select h.n from asked_high h where h.id = p_survey), 0)) into n from (
    select email from check_people(p_survey) union select lower(e) from unnest(p_emails) e) x;
  if n >= 3 then perform note_asked(p_survey, n); end if;
  return privacy_need(n) = 1
    and (select count(*) from check_answers where survey_id = p_survey) <= (select count(*) from check_people(p_survey) where answered);
end $$;
revoke execute on function check_plan(uuid, text[]) from public, anon, authenticated;
grant execute on function check_plan(uuid, text[]) to service_role;

-- What is there already.
select note_asked(x.iteration_id, session_asked(x.iteration_id)) from (select distinct iteration_id from session_people) x;
select note_asked(x.iteration_id, review_asked(x.iteration_id)) from culture_reviews x;

-- The behavior survey: with fewer than 3 asked, what whoever has rated said shows at once.
create or replace function pulse_shown(p_n bigint, p_asked integer, p_open boolean) returns bigint language sql immutable set search_path = public as $$
  select case when privacy_need(p_asked) = 1 then p_n
              when p_open then p_n - p_n % pulse_min()
              when p_n >= pulse_min() then p_n else 0 end;
$$;
revoke execute on function pulse_shown(bigint, integer, boolean) from public, anon, authenticated;

-- That a member of the survey's team has answered: yes or no, with no link to any answer and no time.
create table if not exists check_answered (
  survey_id uuid not null references check_surveys on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  primary key (survey_id, user_id)
);
alter table check_answered enable row level security;
revoke all on check_answered from public, anon, authenticated;
grant all on check_answered to service_role;

-- Who a survey asked, by address: those invited, and the team's members where it is a team's. And whether each has answered.
create or replace function check_people(p_survey uuid) returns table (email text, answered boolean)
language sql stable security definer set search_path = public as $$
  select x.email, bool_or(x.answered) from (
    select lower(i.email) email, i.responded answered from check_invites i where i.survey_id = p_survey
    union all
    select lower(coalesce(m.email, u.email)), exists (select 1 from check_answered a where a.survey_id = s.id and a.user_id = t.user_id)
      from check_surveys s join team_members t on t.team_id = s.team_id and t.left_on is null
      join auth.users u on u.id = t.user_id
      left join memberships m on m.org_id = s.org_id and m.user_id = t.user_id
     where s.id = p_survey) x
  group by x.email;
$$;
revoke execute on function check_people(uuid) from public, anon, authenticated;

-- A survey's number asked. Unknown (null) when nobody is known to have been, or when more have answered than asked
-- people did, since its code may have gone to anyone.
create or replace function check_asked(p_survey uuid) returns integer language sql stable security definer set search_path = public as $$
  select case when k.asked > 0 and k.answers <= k.responded then k.asked end
    from (select greatest((select count(*)::int from check_people(p_survey)),
                          coalesce((select n from asked_high where id = p_survey), 0)) asked,
                 (select count(*)::int from check_people(p_survey) where answered) responded,
                 (select count(*)::int from check_answers where survey_id = p_survey) answers) k;
$$;
revoke execute on function check_asked(uuid) from public, anon, authenticated;

create or replace function check_small(p_survey uuid) returns boolean language sql stable security definer set search_path = public as $$
  select privacy_need(check_asked(p_survey)) = 1;
$$;
revoke execute on function check_small(uuid) from public, anon, authenticated;

-- The surveys there already.
select note_asked(x.id, (select count(*)::int from check_people(x.id))) from check_surveys x;

create or replace function check_shown(p_survey uuid) returns setof check_answers
language sql stable security definer set search_path = public as $$
  select a.* from check_answers a join check_surveys s on s.id = a.survey_id,
    lateral (select count(*) n from check_answers x where x.survey_id = p_survey) c,
    lateral (select check_small(p_survey) small) k
  where a.survey_id = p_survey and (k.small or (c.n >= 3 and (s.closed or a.batch < c.n / 3)))
  order by md5(a.id::text);
$$;

do $$
declare x record; d text;
begin
  for x in select * from (values
    ('check_submit(text,smallint[],text,text,text,jsonb)', 'if i.id is not null then update check_invites set responded = true where id = i.id; end if;',
     'perform check_mark(s.id, i.id);'),
    ('check_combined(uuid)', 'from check_shown(p_survey)) >= 3 then',
     'from check_shown(p_survey)) >= case when check_small(p_survey) then 1 else 3 end then'),
    ('check_state(check_surveys)', $a$'team', s.team_id, 'teamName'$a$, $a$'small', check_small(s.id), 'team', s.team_id, 'teamName'$a$),
    ('check_info(text)', $a$'member', r.member,$a$, $a$'member', r.member, 'small', check_small(s.id),$a$),
    ('team_checks(uuid)', $a$'result', check_combined(s.id))$a$, $a$'small', check_small(s.id), 'result', check_combined(s.id))$a$)
  ) v(fn, was, now_) loop
    d := replace(pg_get_functiondef(x.fn::regprocedure), E'\r', '');
    continue when position(x.now_ in d) > 0;
    if position(x.was in d) = 0 then raise exception 'Nothing to change in %: %', x.fn, x.was; end if;
    execute replace(d, x.was, x.now_);
  end loop;
  -- Wherever the trial's facts count a survey's answers.
  for x in select p.oid::regprocedure fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prosrc like '%a.survey_id = s.id) >= 3%' loop
    execute replace(pg_get_functiondef(x.fn), 'a.survey_id = s.id) >= 3', 'a.survey_id = s.id) >= privacy_need(check_asked(s.id))');
  end loop;
end $$;

-- The private gap answers.
create or replace function gap_answers(b uuid)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare x boards; texts text[]; people int;
begin
  select * into x from boards where id = b;
  if x.id is null or not (coalesce(is_member(x.org_id), false) and coalesce(can_lead(x.org_id), false)) then raise exception 'Only leaders, champions, and admins see these.'; end if;
  select count(distinct user_id), array_agg(body order by md5(body)) into people, texts from board_gaps where board_id = b;
  if people < privacy_need(asked_of(board_asked(b), people)) then return null; end if;
  return texts;
end $$;

-- Small groups.
create or replace function sg_counts(p_run uuid, p_round int, p_slot int)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when count(*) >= privacy_need(asked_of((select session_asked(r.iteration_id) from sg_runs r where r.id = p_run), count(*)::int))
    then (select jsonb_object_agg(k, n) from (
      select key k, count(*) n from sg_marks where run_id = p_run and round = p_round and slot = p_slot group by key) y) end
    from sg_marks where run_id = p_run and round = p_round and slot = p_slot;
$$;

-- The Culture review's totals.
create or replace function review_tallied(p_iteration uuid, p_target uuid, p_closing boolean default false)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when m.n + a.n >= privacy_need(asked_of(review_asked(p_iteration), (m.n + a.n)::int))
    then jsonb_build_object('keep', m.keep + a.n, 'reword', m.reword, 'retire', m.retire) end
    from (select count(*) n, count(*) filter (where mark = 'keep') keep, count(*) filter (where mark = 'reword') reword,
            count(*) filter (where mark = 'retire') retire
            from review_marks where iteration_id = p_iteration and target = p_target) m,
         (select review_assumed(p_iteration, p_target, p_closing) n) a;
$$;
revoke execute on function review_tallied(uuid, uuid, boolean) from public, anon, authenticated;

-- Votes, and what the screens are told so they can warn a small group before it answers.
do $$
declare x record; d text;
begin
  for x in select * from (values
    ('board_sort_by_vote(uuid)', 'if voters < 3 then', 'if voters < privacy_need(asked_of(board_asked(b), voters)) then'),
    ('board_send(uuid,uuid[],text,uuid,boolean)', 't.people >= 3);', 't.people >= privacy_need(asked_of(board_asked(b), t.people)));'),
    ('board_take_top(uuid)', 'Vote first, with three or more people.', 'Vote first.'),
    ('board_view(uuid,uuid)', $a$'lead', board_leads(b),$a$, $a$'small', privacy_need(board_asked(b)) = 1, 'lead', board_leads(b),$a$),
    ('sg_view(uuid)', $a$'id', x.id, 'step', x.step,$a$,
     $a$'small', privacy_need(case when exists (select 1 from culture_reviews where iteration_id = x.iteration_id) then review_asked(x.iteration_id) else session_asked(x.iteration_id) end) = 1, 'id', x.id, 'step', x.step,$a$),
    ('review_view(uuid)', $a$jsonb_build_object('id', i.id, 'what', r.what,$a$, $a$jsonb_build_object('small', privacy_need(review_asked(p_iteration)) = 1, 'id', i.id, 'what', r.what,$a$)
  ) v(fn, was, now_) loop
    d := replace(pg_get_functiondef(x.fn::regprocedure), E'\r', '');
    continue when position(x.now_ in d) > 0;
    if position(x.was in d) = 0 then raise exception 'Nothing to change in %: %', x.fn, x.was; end if;
    execute replace(d, x.was, x.now_);
  end loop;
end $$;

/* ------------------------------------------- the survey results, read together in a session */

-- Totals only, for anyone who can open the board: the newest Team Culture Survey result of a team they can see, and
-- the latest round of the behavior survey that has something to show. Never a name, an id of a person, or a comment.
create or replace function board_survey(b uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare o uuid; culture json; waiting int; latest int; shown int;
begin
  if not coalesce(board_can(b), false) then raise exception 'You can''t open that board.'; end if;
  select org_id into o from boards where id = b;
  select json_build_object('label', s.label, 'teamName', t.name, 'on', coalesce(s.closed_at, s.created_at)::date, 'result', r.j) into culture
    from check_surveys s join teams t on t.id = s.team_id, lateral (select check_combined(s.id) j) r
   where s.org_id = o and s.kind = 'culture' and can_see_team(s.team_id) and r.j is not null
   order by coalesce(s.closed_at, s.created_at) desc limit 1;
  select count(*) into waiting from check_surveys s where s.org_id = o and s.kind = 'culture' and can_see_team(s.team_id);
  select max(p.round) into latest from pulse_responses p where p.org_id = o
     and not exists (select 1 from pulse_rounds h where h.org_id = o and h.round = p.round and (h.archived_at is not null or h.deleted_at is not null));
  select max(v.round) into shown from pulse_visible(o) v join behaviors bh on bh.id = v.behavior_id and not bh.archived and not bh.is_example and not bh.is_draft;
  return json_build_object(
    'culture', culture, 'surveys', waiting,
    'round', shown, 'latest', latest,
    'behaviors', case when shown is null then '[]'::json else (
      select coalesce(json_agg(json_build_object('number', x.number, 'title', x.title, 'avg', x.a, 'n', x.n) order by x.number), '[]')
        from (select bh.number, bh.title, round(avg(v.score), 1) a, count(*) n
                from pulse_visible(o) v join behaviors bh on bh.id = v.behavior_id and not bh.archived and not bh.is_example and not bh.is_draft
               where v.round = shown group by bh.id) x) end);
end $$;
revoke execute on function board_survey(uuid) from public, anon;
grant execute on function board_survey(uuid) to authenticated;

/* ------------------------------------------- values reach Name as drafts as they are named */

-- Which board values the board may keep in step with Name: ones it made, and ones it started from. A value only matched
-- by name is linked and never renamed. The values each board made are kept so an empty one can be taken away again.
alter table board_values add column if not exists follows boolean not null default false;
alter table board_values add column if not exists saved_name text;
alter table boards add column if not exists made_values uuid[] not null default '{}';

-- Boards that already linked a value keep following it while it is a draft.
update board_values bv set follows = true, saved_name = v.name from values_ v
 where v.id = bv.value_id and bv.saved_name is null and coalesce(v.is_example, false);

create or replace function board_value_link() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.value_id is not null then
    new.follows := true;
    new.saved_name := (select name from values_ where id = new.value_id);
  end if;
  return new;
end $$;
revoke execute on function board_value_link() from public, anon, authenticated;
drop trigger if exists board_value_link on board_values;
create trigger board_value_link before insert on board_values for each row execute function board_value_link();

-- A value goes to Name, as a draft, once it is named and holds a behavior, and its name and behaviors follow the board
-- from then on. A final value is never renamed or removed from here, and nothing empty is left behind.
create or replace function board_sync_values(b uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; v record; w values_; vid uuid; examples boolean; nm text; holds boolean; added int; c record;
begin
  select * into x from boards where id = b for update;
  if x.id is null or x.status <> 'open' or not board_culture(b) or board_locked(x.org_id, x.system_id) then return; end if;
  select coalesce(has_example_content, false) into examples from organizations where id = x.org_id;
  for v in select * from board_values where board_id = b order by position loop
    nm := btrim(v.name);
    holds := exists (select 1 from board_cards k join behaviors h on h.id = k.behavior_id and h.org_id = x.org_id
                      where k.board_id = b and k.value_id = v.id and k.state = 'in');
    select * into w from values_ where id = v.value_id and org_id = x.org_id;
    -- Renamed in Name and not here: the board takes that name.
    if w.id is not null and v.saved_name is not null and nm = btrim(v.saved_name) and w.name <> v.saved_name then
      update board_values set name = left(w.name, 80), saved_name = w.name where id = v.id;
      continue;
    end if;
    continue when nm = '' or not holds;
    if w.id is not null and lower(nm) = lower(btrim(w.name)) and not w.archived then
      -- A change of capitals only, on a draft the board follows.
      if v.follows and w.name <> nm and w.name = v.saved_name and coalesce(w.is_example, false) then
        update values_ set name = nm where id = w.id;
        update values_ set is_example = true where id = w.id;
        update board_values set saved_name = nm where id = v.id;
      end if;
      continue;
    end if;
    select id into vid from values_ where org_id = x.org_id and lower(btrim(name)) = lower(nm) order by archived limit 1;
    if vid is not null then
      update values_ set archived = false where id = vid and archived;
      update board_values set value_id = vid, follows = false, saved_name = (select name from values_ where id = vid) where id = v.id;
    elsif w.id is not null and v.follows and w.name = v.saved_name and not w.archived
          and (coalesce(w.is_example, false) or (examples and w.id = any (x.made_values))) then
      update values_ set name = nm where id = w.id;
      -- A change of wording takes the Draft tag off; it is still a draft here.
      if coalesce(w.is_example, false) then update values_ set is_example = true where id = w.id; end if;
      update board_values set saved_name = nm where id = v.id;
    else
      -- The same tag drafts get elsewhere: none while the organization still shows example content, so clearing the
      -- examples keeps it.
      insert into values_ (org_id, name, position, is_example) values (x.org_id, nm, 99, not examples) returning id into vid;
      x.made_values := x.made_values || vid;
      update boards set made_values = x.made_values where id = b;
      update board_values set value_id = vid, follows = true, saved_name = nm where id = v.id;
    end if;
  end loop;
  -- Each behavior under the value its card is under. Final behaviors are left to a champion or admin.
  for c in select k.id card, k.saved_value old, case when btrim(bv.name) <> '' then bv.value_id end new, h.id behavior
             from board_cards k join behaviors h on h.id = k.behavior_id and h.org_id = x.org_id
             left join board_values bv on bv.id = k.value_id
            where k.board_id = b and k.state = 'in' and (h.is_draft or coalesce(h.is_example, false) or coalesce(can_edit(x.org_id), false)) loop
    continue when c.old is not distinct from c.new;
    delete from behavior_values where behavior_id = c.behavior and value_id = c.old;
    added := 0;
    if c.new is not null then
      insert into behavior_values (behavior_id, value_id) values (c.behavior, c.new) on conflict do nothing;
      get diagnostics added = row_count;
    end if;
    update board_cards set saved_value = case when added > 0 then c.new end where id = c.card;
  end loop;
  -- One the board made that is still a draft and now holds nothing goes.
  for w in select * from values_ z where z.org_id = x.org_id and z.id = any (x.made_values)
              and (coalesce(z.is_example, false) or examples) and coalesce(z.description, '') = ''
              and not exists (select 1 from behavior_values bh where bh.value_id = z.id)
              and not exists (select 1 from board_values bv join board_cards k on k.value_id = bv.id and k.board_id = bv.board_id
                               where bv.value_id = z.id and k.state = 'in' and k.behavior_id is not null and btrim(bv.name) <> '')
              and not exists (select 1 from record_comments r where r.record_id = z.id)
              and not exists (select 1 from record_follows r where r.record_id = z.id)
              and not exists (select 1 from proposals p where p.record_id = z.id)
              and not exists (select 1 from stories t where t.value_id = z.id) loop
    update board_values set value_id = null, saved_name = null where value_id = w.id;
    delete from values_ where id = w.id;
  end loop;
end $$;
revoke execute on function board_sync_values(uuid) from public, anon, authenticated;

-- After each change to a board, once everything in it is written.
create or replace function board_values_follow() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform board_sync_values(new.id);
  return null;
end $$;
revoke execute on function board_values_follow() from public, anon, authenticated;
drop trigger if exists board_values_follow on boards;
create constraint trigger board_values_follow after update of seq on boards deferrable initially deferred for each row execute function board_values_follow();

-- What a values session leaves unfinished, said before it ends.
create or replace function board_left(p_iteration uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare y uuid;
begin
  select s.board_id into y from board_sessions s join boards b on b.id = s.board_id where s.iteration_id = p_iteration and board_culture(s.board_id);
  if y is null or not coalesce(board_can(y), false) then return null; end if;
  return json_build_object(
    'unnamed', (select count(*) from board_values v where v.board_id = y and btrim(v.name) = ''
                 and exists (select 1 from board_cards k where k.value_id = v.id and k.state = 'in' and k.behavior_id is not null)),
    'unplaced', (select count(*) from board_cards k where k.board_id = y and k.state = 'in' and k.behavior_id is not null and k.value_id is null));
end $$;
revoke execute on function board_left(uuid) from public, anon;
grant execute on function board_left(uuid) to authenticated;

/* ------------------------------------------- the recap of a board names its values */

do $$
declare d text; was text := $a$'sent', (select coalesce(json_agg$a$;
  -- A member is never told of a behavior that isn't published.
  now_ text := $a$'values', (select coalesce(json_agg(json_build_object('name', z.name, 'behaviors', z.titles) order by z.position), '[]')
              from (select v.name, v.position, json_agg(h.title order by h.number) titles
                      from board_values v join board_cards k on k.value_id = v.id and k.state = 'in'
                      join behaviors h on h.id = k.behavior_id and h.org_id = x.org_id and (not h.is_draft or coalesce(can_lead(x.org_id), false))
                     where v.board_id = x.id and btrim(v.name) <> '' group by v.id, v.name, v.position) z),
    'sent', (select coalesce(json_agg$a$;
begin
  d := replace(pg_get_functiondef('board_recap(uuid)'::regprocedure), E'\r', '');
  if position('''values'', (select' in d) > 0 then return; end if;
  if position(was in d) = 0 then raise exception 'Nothing to change in board_recap'; end if;
  execute replace(d, was, now_);
end $$;

/* Miles, while settling, is told which value each behavior is under and what each value means. */
do $$
declare d text; x text[];
begin
  d := replace(pg_get_functiondef('review_settle_view(uuid)'::regprocedure), chr(13), '');
  if position($a$'under',$a$ in d) > 0 then return; end if;
  foreach x slice 1 in array array[
    array[$a$'number', n.number, 'name', n.name, 'text', n.text,$a$,
          $a$'number', n.number, 'name', n.name, 'text', n.text,
      'under', case when n.kind = 'behavior' then (select y.id from behavior_values bv join values_ y on y.id = bv.value_id and y.org_id = r.org_id and not y.archived
                                  where bv.behavior_id = n.id order by y.position, y.name limit 1) end,$a$],
    array[$a$jsonb_build_object('id', v.id, 'name', v.name) order by v.position$a$,
          $a$jsonb_build_object('id', v.id, 'name', v.name, 'text', v.description) order by v.position$a$]] loop
    if position(x[1] in d) = 0 then raise exception 'review_settle_view has changed; patch it by hand'; end if;
    d := replace(d, x[1], x[2]);
  end loop;
  execute d;
end $$;

/* ------------------------------------------------- settling is a step of its own */

-- Review is done once one closes with answers; Settle once someone finishes it. A review held in a session (the older
-- ritual) is both.
create or replace function culture_evidence(o uuid, p_step text, since timestamptz, upto timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('at', i.held_at, 'people', greatest(coalesce(cardinality(i.practiced_user_ids), 0),
           (select count(*) from session_people p where p.iteration_id = i.id and p.status in ('present', 'late', 'early'))))
    from iterations i left join system_categories s on s.id = i.system_category_id left join rituals r on r.id = i.ritual_id
    left join culture_reviews cr on cr.iteration_id = i.id
   where i.org_id = o and not i.is_draft and not i.archived and not coalesce(i.is_example, false)
     and (coalesce(i.status, '') not in ('live', 'open')
          or (p_step = 'review' and cr.iteration_id is not null and i.status = 'open' and i.async_until <= now()))
     and (cr.iteration_id is null or cr.finished_at is not null
          or (p_step = 'review' and exists (select 1 from review_answered(i.id))))
     and i.held_at <= now() and i.held_at >= since and i.held_at < upto
     -- A later review that closed with answers and isn't finished puts the organization back on Settle.
     and (p_step <> 'settle' or not exists (select 1 from culture_reviews c2 join iterations j on j.id = c2.iteration_id
           where j.org_id = o and not j.is_draft and not j.archived and c2.finished_at is null
             and j.held_at > i.held_at and j.held_at <= now() and j.held_at >= since and j.held_at < upto
             and (coalesce(j.status, '') not in ('live', 'open') or (j.status = 'open' and j.async_until <= now()))
             and exists (select 1 from review_answered(j.id))))
     and case p_step when 'gather' then s.seeded_from = 'culture_gather' when 'refine' then s.seeded_from = 'culture_refine'
           when 'review' then s.seeded_from = 'culture_refresh' or r.library_key = 'dyc_review'
           when 'settle' then s.seeded_from = 'culture_refresh' or r.library_key = 'dyc_review'
           when 'launch' then s.seeded_from = 'culture_launch' when 'practice' then coalesce(r.applies_to_all, false) else false end
   order by i.held_at desc limit 1;
$$;
revoke execute on function culture_evidence(uuid, text, timestamptz, timestamptz) from public, anon, authenticated;

do $$
declare d text; x text[];
begin
  d := replace(pg_get_functiondef('culture_round_steps(uuid)'::regprocedure), chr(13), '');
  if position($a$'review', 'settle'$a$ in d) > 0 then return; end if;
  foreach x slice 1 in array array[
    array[$a$'review', 'launch'$a$, $a$'review', 'settle', 'launch'$a$],
    array[$a$before := since is not null and k <> 'review'$a$,
          $a$done := done or (k = 'settle' and exists (select 1 from culture_steps where org_id = o and round = n and step = 'review'));
    before := since is not null and k not in ('review', 'settle')$a$],
    array[$a$e ->> 'approved' = e ->> 'total'$a$, $a$e ->> 'approved' = e ->> 'total' or coalesce((e ->> 'finished')::boolean, false)$a$]] loop
    if position(x[1] in d) = 0 then raise exception 'culture_round_steps has changed; patch it by hand: %', x[1]; end if;
    d := replace(d, x[1], x[2]);
  end loop;
  execute d;
end $$;

create or replace function culture_round_skips(st jsonb)
returns text[] language sql immutable set search_path = public as $$
  with ord(k, i) as (values ('gather', 1), ('refine', 2), ('review', 3), ('settle', 4), ('howto', 5), ('launch', 6), ('practice', 7))
  select coalesce(array_agg(o.k order by o.i), '{}') from ord o
   where o.i < (select max(a.i) from ord a where a.k not in ('howto', 'practice') and st -> a.k ->> 'how' is not null)
     and st ? o.k and not coalesce((st -> o.k ->> 'done')::boolean, false) and not coalesce((st -> o.k ->> 'before')::boolean, false);
$$;

/* ------------------------------------------------- "Write how to practice" can be finished */

-- What a session produced, kept on its record where nothing else holds it.
alter table iterations add column if not exists made jsonb;

create or replace function practice_count(o uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('total', count(*), 'approved', count(*) filter (where b.practice_approved_at is not null),
    'to_check', count(*) filter (where b.practice_approved_at is null
      and (practice_written(b.*::behaviors) or exists (select 1 from practice_drafts d where d.behavior_id = b.id))),
    'finished', exists (select 1 from iterations i where i.org_id = o and i.made ->> 'kind' = 'howto' and not i.archived
      and i.made ? 'rows' and i.held_at >= coalesce((select max(started_at) from culture_rounds where org_id = o), '-infinity')))
    from practice_final(o) b;
$$;
revoke execute on function practice_count(uuid) from public, anon, authenticated;

-- The 30-day guide: a review that closed with answers is done, and settling is its own step.
do $$
declare d text;
begin
  d := replace(pg_get_functiondef('trial_facts(uuid, uuid)'::regprocedure), chr(13), '');
  if position($a$'settled',$a$ in d) > 0 then return; end if;
  if position($a$'howto', practice_count(o),$a$ in d) = 0 then raise exception 'trial_facts has changed; patch it by hand'; end if;
  execute replace(d, $a$'howto', practice_count(o),$a$, $a$'howto', practice_count(o),
    'reviewed', culture_evidence(o, 'review', '-infinity', 'infinity') is not null,
    'settled', culture_evidence(o, 'settle', '-infinity', 'infinity') is not null,$a$);
end $$;

-- The round's record of it: made the first time something is added from the screen, or when it is finished.
create or replace function howto_session(o uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare sys uuid; it uuid; nm text;
begin
  if not coalesce(is_member(o), false) then raise exception 'Not a member of this organization.'; end if;
  perform pg_advisory_xact_lock(hashtext('howto-' || o));
  select id into it from iterations where org_id = o and made ->> 'kind' = 'howto' and not archived
     and held_at >= coalesce((select max(started_at) from culture_rounds where org_id = o), '-infinity')
   order by held_at desc limit 1;
  if it is not null then return it; end if;
  select id into sys from system_categories where org_id = o and seeded_from = 'build_culture' and not archived limit 1;
  if sys is null then return null; end if;
  select coalesce(display_name, email) into nm from memberships where org_id = o and user_id = auth.uid();
  insert into iterations (org_id, system_category_id, held_at, status, ended_at, recorded_by, recorded_by_name, made)
    values (o, sys, now(), 'closed', now(), auth.uid(), nm, '{"kind":"howto"}') returning id into it;
  return it;
end $$;
revoke execute on function howto_session(uuid) from public, anon;
grant execute on function howto_session(uuid) to authenticated;

-- Closes the step and keeps a session record under Build your culture. Finishing again in the same round updates it.
create or replace function finish_howto(o uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare it uuid; rows_ jsonb;
begin
  if not coalesce(can_edit(o), false) then raise exception 'A champion or admin finishes this.'; end if;
  it := howto_session(o);
  if it is null then raise exception 'Add Build your culture on Systems first.'; end if;
  select jsonb_agg(jsonb_build_object('id', b.id, 'number', b.number, 'title', b.title,
      'owner', (select coalesce(m.display_name, m.email) from memberships m where m.org_id = o and m.user_id = b.owner_id),
      'approved', b.practice_approved_at is not null) order by b.number) into rows_ from practice_final(o) b;
  if rows_ is null then raise exception 'There is nothing to finish yet.'; end if;
  update iterations set made = jsonb_build_object('kind', 'howto', 'rows', rows_), ended_at = now(), ended_by = auth.uid(), updated_at = now() where id = it;
  return it;
end $$;
revoke execute on function finish_howto(uuid) from public, anon;
grant execute on function finish_howto(uuid) to authenticated;

/* ------------------------------------------------- the six Cs while building (all optional) */

-- A new behavior added while settling can be given its C.
create or replace function review_asks(c jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select case when c is null then null
    when c ->> 'action' in ('accept', 'add') then jsonb_build_object('a', c ->> 'action', 'n', btrim(coalesce(c ->> 'name', '')), 't', btrim(coalesce(c ->> 'text', '')),
      'v', case when c ->> 'action' = 'add' then nullif(c ->> 'value_id', '') end,
      'c', case when c ->> 'action' = 'add' then nullif(c ->> 'c', '') end)
    else jsonb_build_object('a', c ->> 'action') end;
$$;
revoke execute on function review_asks(jsonb) from public, anon, authenticated;

do $$
declare d text; was text;
begin
  d := replace(pg_get_functiondef('review_finish(uuid)'::regprocedure), chr(13), '');
  if position($a$g.name = ch ->> 'c'$a$ in d) = 0 then
    was := $a$values (o, n, nm, tx, false, false) returning id into nid;$a$;
    if position(was in d) = 0 then raise exception 'review_finish has changed; patch it by hand'; end if;
    execute replace(d, was, was || $a$
        insert into behavior_categories (behavior_id, category) select nid, g.name from categories g where g.name = ch ->> 'c' on conflict do nothing;$a$);
  end if;
  d := replace(pg_get_functiondef('review_save(uuid)'::regprocedure), chr(13), '');
  if position($a$g.name = nc ->> 'c'$a$ in d) = 0 then
    was := $a$m := m || jsonb_build_object(c.k, coalesce(m -> c.k, '{}') || jsonb_build_object('row', rid));$a$;
    if position(was in d) = 0 then raise exception 'review_save has changed; patch it by hand'; end if;
    execute replace(d, was, $a$if knd = 'behavior' and (row_ is null or nc ->> 'c' is distinct from oc ->> 'c') then
          delete from behavior_categories where behavior_id = rid;
          insert into behavior_categories (behavior_id, category) select rid, g.name from categories g where g.name = nc ->> 'c' on conflict do nothing;
        end if;
        $a$ || was);
  end if;
end $$;

-- The Cs on each draft of a Refine board, read and changed by whoever may write the draft.
create or replace function board_card_cs(b uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o uuid;
begin
  select org_id into o from boards where id = b;
  if o is null or not coalesce(is_member(o), false) then raise exception 'That board isn''t one you can see.'; end if;
  return (select coalesce(jsonb_object_agg(k.id, (select coalesce(jsonb_agg(x.category order by x.category), '[]') from behavior_categories x where x.behavior_id = h.id)), '{}')
    from board_cards k join behaviors h on h.id = k.behavior_id and h.org_id = o where k.board_id = b);
end $$;
revoke execute on function board_card_cs(uuid) from public, anon;
grant execute on function board_card_cs(uuid) to authenticated;

create or replace function board_card_c(b uuid, p_card uuid, p_category text)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; h behaviors;
begin
  x := board_lock(b);
  if not board_culture(b) then raise exception 'This board doesn''t write behaviors.'; end if;
  select h2.* into h from board_cards c join behaviors h2 on h2.id = c.behavior_id and h2.org_id = x.org_id where c.id = p_card and c.board_id = b;
  if h.id is null then raise exception 'Make the draft first.'; end if;
  if not (h.is_draft or coalesce(h.is_example, false)) and not coalesce(can_edit(x.org_id), false) then
    raise exception 'That one is final. A champion or admin changes it.';
  end if;
  delete from behavior_categories where behavior_id = h.id;
  insert into behavior_categories (behavior_id, category) select h.id, g.name from categories g where g.name = p_category;
  perform board_bump(b);
end $$;
revoke execute on function board_card_c(uuid, uuid, text) from public, anon;
grant execute on function board_card_c(uuid, uuid, text) to authenticated;

notify pgrst, 'reload schema';
