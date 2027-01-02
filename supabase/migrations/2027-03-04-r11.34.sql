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

/* ------------------------------------- survey results where fewer than three people were asked */

-- The behavior survey (R11.34): with fewer than 3 asked, what whoever has rated said shows at once, without waiting for
-- the others. With 3 or more asked nothing changes.
create or replace function pulse_shown(p_n bigint, p_asked integer, p_open boolean) returns bigint language sql immutable set search_path = public as $$
  select case when p_asked < pulse_min() then case when p_asked > 0 then p_n else 0 end
              when p_open then p_n - p_n % pulse_min()
              when p_n >= pulse_min() then p_n else 0 end;
$$;
revoke execute on function pulse_shown(bigint, integer, boolean) from public, anon, authenticated;

-- A team survey counts as small when its team, and those invited by email, are fewer than 3, and fewer than 3 have
-- answered. With 3 or more answers the usual rule applies, whoever the team is.
create or replace function check_small(p_survey uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select s.team_id is not null
      and greatest((select count(*) from team_members m where m.team_id = s.team_id),
                   (select count(*) from check_invites i where i.survey_id = s.id)) between 1 and 2
      and (select count(*) from check_answers a where a.survey_id = s.id) < 3
    from check_surveys s where s.id = p_survey), false);
$$;
revoke execute on function check_small(uuid) from public, anon, authenticated;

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

notify pgrst, 'reload schema';
