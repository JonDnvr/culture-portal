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

-- A team survey counts as small when fewer than 3 were asked (its team of two, or one or two invited by email) and
-- fewer than 3 have answered. A team holding only its creator, as one made for a carried website survey is, keeps the
-- usual rule: its code may have gone to anyone.
create or replace function check_small(p_survey uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select s.team_id is not null
      and greatest(k.members, k.invited) between 1 and 2 and (k.members = 2 or k.invited > 0)
      and (select count(*) from check_answers a where a.survey_id = s.id) < 3
    from check_surveys s, lateral (select (select count(*) from team_members m where m.team_id = s.team_id) members,
        (select count(*) from check_invites i where i.survey_id = s.id) invited) k
   where s.id = p_survey), false);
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
