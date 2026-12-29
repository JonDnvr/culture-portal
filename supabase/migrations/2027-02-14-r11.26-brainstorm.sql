-- R11.26: Brainstorm is one ritual, not a system. Its board holds five steps: Write Ideas, Share Ideas, Group Ideas,
-- Vote on Ideas, and Choose Ideas. A single idea can be a category, grouping adds votes up, voting can be reopened,
-- and a finished session lists its ideas. Existing Brainstorm systems, sessions, and boards move onto the ritual.
-- Safe to run twice. Runs after r11.25, and changes some functions in place rather than replacing them.

create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if now_ <> '' and position(now_ in d) > 0 then return; end if;
  if position(was in d) = 0 then
    if now_ = '' then return; end if;
    raise exception 'Nothing to change in %: %', fn, was;
  end if;
  execute replace(d, was, now_);
end $$;

-- The step the board's group is on, and a category that may hold one idea.
alter table boards add column if not exists step text;
alter table boards drop constraint if exists boards_step_check;
alter table boards add constraint boards_step_check check (step in ('write', 'share', 'group', 'vote', 'choose'));
alter table board_cards add column if not exists is_group boolean not null default false;

/* ------------------------------------------------- which ritual is Brainstorm */

create or replace function is_brainstorm(p_ritual uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from rituals r left join ritual_filters f on f.id = r.custom_filter_id
    where r.id = p_ritual and not r.archived and coalesce(f.base, r.filter) = 'workshop_board'
      and coalesce(r.settings ->> 'step', f.settings ->> 'step') = 'brainstorm');
$$;

-- The Brainstorm ritual a session runs: itself, a block of this run, or one on its system's agenda.
create or replace function session_brainstorm(p_iteration uuid, p_system uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select q.id from (
    select i.ritual_id id, 1 n from iterations i where i.id = p_iteration
    union all
    select r.id, 2 from iterations i
      cross join lateral jsonb_array_elements(case when jsonb_typeof(i.live_blocks) = 'array' then i.live_blocks else '[]'::jsonb end) k
      join rituals r on r.id::text = k ->> 'ritual_id' and r.org_id = i.org_id
     where i.id = p_iteration
    union all
    select x.ritual_id, 3 from ritual_systems x join system_categories s on s.id = x.system_category_id
      join iterations i on i.id = p_iteration and i.org_id = s.org_id
     where x.system_category_id = p_system and x.part = 'meeting') q
  where is_brainstorm(q.id) order by q.n limit 1;
$$;

-- Where writing ahead for a session's board is kept.
create or replace function board_pre_key(p_iteration uuid, p_system uuid)
returns text language sql stable security definer set search_path = public as $$
  select board_scope_key(i.org_id,
      coalesce(p_system, case when session_brainstorm(i.id, p_system) is not null
        then coalesce(i.system_category_id, (select system_category_id from iterations where id = i.parent_id)) end),
      coalesce(i.ritual_id, session_brainstorm(i.id, p_system)))
    from iterations i where i.id = p_iteration;
$$;

-- The step a board is on. One made before there were steps says it by its vote.
create or replace function board_step_of(x boards)
returns text language sql stable set search_path = public as $$
  select coalesce(x.step, case when x.vote in ('open', 'paused') then 'vote' when x.vote = 'closed' then 'choose' else 'share' end);
$$;

/* ------------------------------------------------- opening the board */

-- board_join as R11.13a left it. While a Brainstorm is on Write Ideas, what people wrote stays private.
create or replace function board_join(p_iteration uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare i iterations; sys uuid; agenda boolean; sc text; b uuid; linked int; own boolean; bs uuid;
begin
  select * into i from iterations where id = p_iteration;
  if i.id is null or not coalesce(is_member(i.org_id), false) then raise exception 'That session isn''t one you can see.'; end if;
  if i.status in ('live', 'open') then
    if not in_session(i.id) then raise exception 'Join the session first.'; end if;
    if session_one_to_one(i.id) and not session_pair_sees(i.id) then raise exception 'This board stays between the two.'; end if;
    perform pg_advisory_xact_lock(hashtext('board:' || i.org_id::text));
    -- One ritual run from a system's agenda works for that system, where the agenda really holds it.
    sys := coalesce(i.system_category_id, (select system_category_id from iterations where id = i.parent_id),
      (select x.system_category_id from ritual_systems x where x.ritual_id = i.ritual_id and x.system_category_id::text = i.live_blocks -> 0 ->> 'system_id' limit 1));
    -- Off: a board already made still opens to read. Asked first, as a system
    -- that is off is hidden from board_system.
    if board_off(i.org_id, sys) is not null then
      select x.id into b from board_sessions k join boards x on x.id = k.board_id
       where k.iteration_id = i.id and board_can(x.id) order by (x.status = 'open') desc, x.created_at desc limit 1;
      if b is null then raise exception '%', board_off(i.org_id, sys); end if;
      return b;
    end if;
    sys := board_system(i.org_id, sys, i.ritual_id);
    bs := session_brainstorm(i.id, sys);
    agenda := sys is not null or board_ritual(i.ritual_id) or bs is not null;
    -- A ritual added to this run only: a board of its own, with no pre-work.
    if not agenda and not (jsonb_typeof(i.live_blocks) = 'array' and exists (select 1 from jsonb_array_elements(i.live_blocks) k
          join rituals r on r.id::text = k ->> 'ritual_id' and r.org_id = i.org_id where board_ritual(r.id))) then
      raise exception 'This session has no Idea board.';
    end if;
    -- A shared board is never for a one-to-one.
    select case when session_one_to_one(i.id) then null else board_scope end into sc from system_categories where id = sys;
    own := sc is null;
    if own then
      select x.id into b from board_sessions s join boards x on x.id = s.board_id
       where s.iteration_id = i.id order by (x.status = 'open') desc, x.created_at desc limit 1;
    else
      select id into b from boards where org_id = i.org_id and scope = sc and status = 'open';
      -- One already under way goes on with someone who was part of it, or a leader.
      if b is not null and not exists (select 1 from board_sessions s where s.board_id = b and s.iteration_id = i.id)
         and exists (select 1 from board_notes n where n.board_id = b)
         and not board_leader(i.org_id, i.recorded_by)
         and not exists (select 1 from board_sessions s join iterations j on j.id = s.iteration_id
                          where s.board_id = b and (j.recorded_by = i.recorded_by or i.recorded_by = any (coalesce(j.live_invites, '{}'))
                             or exists (select 1 from session_people p where p.iteration_id = j.id and p.user_id = i.recorded_by))) then
        raise exception 'This board is already under way. Someone who was part of it, or a leader, starts the session.';
      end if;
    end if;
    if b is null then
      b := board_make(i.org_id, sc, sys);
      -- In the room, people write first. On their own time, ideas go straight to the board.
      if bs is not null then update boards set step = case when i.status = 'live' then 'write' else 'share' end where id = b; end if;
    elsif bs is not null then
      update boards x set step = board_step_of(x) where x.id = b and x.step is null;
    end if;
    insert into board_sessions (board_id, iteration_id) values (b, i.id) on conflict do nothing;
    get diagnostics linked = row_count;
    if linked > 0 then perform board_bump(b); end if;
    if agenda and exists (select 1 from boards x where x.id = b and x.status = 'open'
        and not (bs is not null and i.status = 'live' and x.step is not distinct from 'write')) then
      perform board_take_prework(b, i.id, board_pre_key(i.id, sys));
    end if;
  else
    select x.id into b from board_sessions s join boards x on x.id = s.board_id
     where s.iteration_id = i.id and board_can(x.id) order by (x.status = 'open') desc, x.created_at desc limit 1;
  end if;
  if b is null or not board_can(b) then raise exception 'No board to show.'; end if;
  return b;
end $$;

-- Whoever leads moves everyone to a step, forward or back.
create or replace function board_step(b uuid, p_step text)
returns void language plpgsql security definer set search_path = public as $$
declare x boards; i record; was text;
begin
  x := board_lock(b);
  if not board_leads(b) then raise exception 'Only whoever leads moves everyone to a step.'; end if;
  if p_step is null or p_step not in ('write', 'share', 'group', 'vote', 'choose') then raise exception 'That isn''t a step.'; end if;
  was := board_step_of(x);
  -- Going back to Group Ideas pauses an open vote. The votes stay.
  update boards set step = p_step, vote = case when p_step = 'group' and vote = 'open' then 'paused' else vote end, seq = seq + 1 where id = b;
  if was = 'write' and p_step <> 'write' then
    for i in select j.id, coalesce(j.system_category_id, p.system_category_id,
                 (select y.system_category_id from ritual_systems y where y.ritual_id = j.ritual_id and y.system_category_id::text = j.live_blocks -> 0 ->> 'system_id' limit 1)) sys,
                 j.org_id, j.ritual_id
        from board_sessions s join iterations j on j.id = s.iteration_id and j.status in ('live', 'open')
        left join iterations p on p.id = j.parent_id
       where s.board_id = b loop
      perform board_take_prework(b, i.id, board_pre_key(i.id, board_system(i.org_id, i.sys, i.ritual_id)));
    end loop;
  end if;
end $$;

/* ------------------------------------------------- adding, renaming, taking off */

-- board_add as R11.13a left it, with ideas taken while a vote is open.
create or replace function board_add(b uuid, p_body text, p_ritual uuid default null, p_q int default null, p_category text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare x boards; c uuid; n uuid; t text := left(btrim(coalesce(p_body, '')), 500); ask jsonb; names boolean;
begin
  x := board_lock(b);
  if t = '' then raise exception 'Write something first.'; end if;
  if p_q is not null then
    ask := board_questions(b, p_ritual) -> p_q;
    if ask is null or p_q < 0 then raise exception 'That question isn''t on this board.'; end if;
  end if;
  if p_category is not null and not (p_category = any (board_areas(b))) then raise exception 'That area isn''t on this board.'; end if;
  -- A note that answers no question shows its name only when every note here
  -- does, and no ritual collecting on this board has names off.
  names := case when p_q is null then board_names(b, p_ritual)
                else coalesce(board_settings(x.org_id, x.system_id, p_ritual) ->> 'names', 'true') <> 'false' end;
  insert into board_cards (board_id) values (b) returning id into c;
  insert into board_notes (board_id, card_id, ritual_id, q, q_label, q_text, named, body, by_user, category)
  values (b, c, p_ritual, p_q, ask ->> 'label', ask ->> 'question', names, t, auth.uid(), p_category) returning id into n;
  -- A later round votes on a set of cards: a new one joins it.
  if x.pool is not null then update boards set pool = x.pool || c where id = b; end if;
  -- Everyone gets to see it before an open vote closes itself.
  if x.vote = 'open' then delete from board_done where board_id = b; end if;
  perform board_bump(b);
  return n;
end $$;

create or replace function board_remove(b uuid, p_note uuid)
returns void language plpgsql security definer set search_path = public as $$
declare n board_notes;
begin
  perform board_lock(b);
  select * into n from board_notes where id = p_note and board_id = b;
  if n.id is null then return; end if;
  if n.by_user is distinct from auth.uid() and not board_leads(b) then raise exception 'Only your own note comes off.'; end if;
  perform board_reanchor(p_note, (select id from board_notes where card_id = n.card_id and id <> p_note order by seq limit 1));
  delete from board_notes where id = p_note;
  delete from board_cards c where c.id = n.card_id and not exists (select 1 from board_notes x where x.card_id = c.id);
  if found then update boards set pool = array_remove(pool, n.card_id) where id = b and pool is not null; end if;
  perform board_bump(b);
end $$;

-- An idea is renamed by whoever wrote it or whoever leads.
create or replace function board_rename(b uuid, p_note uuid, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare n board_notes; t text := left(btrim(coalesce(p_body, '')), 500);
begin
  perform board_lock(b);
  select * into n from board_notes where id = p_note and board_id = b;
  if n.id is null then raise exception 'That idea is gone.'; end if;
  if n.by_user is distinct from auth.uid() and not board_leads(b) then raise exception 'Only whoever wrote it, or whoever leads, renames an idea.'; end if;
  if t = '' then raise exception 'Write something first.'; end if;
  update board_notes set body = t where id = p_note;
  -- A category named after its one idea keeps up.
  update board_cards set title = left(t, 300) where id = n.card_id and title = left(n.body, 300);
  perform board_bump(b);
end $$;

/* ------------------------------------------------- moving and categories */

create or replace function board_may_move(b uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x boards;
begin
  x := board_lock(b);
  if x.vote = 'open' then raise exception 'Voting is open. Whoever leads goes back to Group Ideas, which pauses it.'; end if;
  if board_movers(b) = 'lead' and not board_leads(b) then
    raise exception 'Only whoever leads moves cards.';
  end if;
end $$;

-- A category is renamed by whoever may move cards, at any step.
create or replace function board_title(b uuid, p_card uuid, p_title text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform board_lock(b);
  if board_movers(b) = 'lead' and not board_leads(b) then raise exception 'Only whoever leads renames a category.'; end if;
  update board_cards set title = nullif(left(btrim(coalesce(p_title, '')), 300), '') where id = p_card and board_id = b;
  perform board_bump(b);
end $$;

-- The votes on the notes of these cards, to put back on an undo.
create or replace function board_votes_of(p_notes uuid[])
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(note_id, user_id, round, n) order by note_id, user_id, round), '[]')
    from board_votes where note_id = any (p_notes);
$$;

-- board_move as R11.13a left it. Grouping adds the votes up: each part counts from the last round it was voted in,
-- so those rounds are lined up before the cards become one.
create or replace function board_move(b uuid, p_notes uuid[], p_to uuid default null, p_title text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare ids uuid[]; dest uuid := p_to; was jsonb; cards jsonb; n record; src uuid[]; gone uuid[]; what text; one text;
  old_pool uuid[]; d board_cards; g board_cards; open_one boolean; settled boolean;
  merging uuid[]; touched uuid[]; votes_was jsonb; top int; c record;
begin
  perform board_may_move(b);
  select coalesce(array_agg(id order by seq), '{}') into ids from board_notes where board_id = b and id = any (p_notes);
  if cardinality(ids) = 0 then raise exception 'Those notes are gone.'; end if;
  if dest is not null and not exists (select 1 from board_cards where id = dest and board_id = b) then raise exception 'That group is gone.'; end if;
  if dest is not null then ids := array(select u from unnest(ids) u where not exists (select 1 from board_notes x where x.id = u and x.card_id = dest)); end if;
  if cardinality(ids) = 0 then return dest; end if;
  select coalesce(array_agg(distinct card_id), '{}') into src from board_notes where id = any (ids);
  select jsonb_object_agg(id, card_id) into was from board_notes where id = any (ids);
  select jsonb_agg(to_jsonb(k)) into cards from board_cards k where k.id = any (src) or k.id = p_to;
  select pool into old_pool from boards where id = b;
  touched := array(select id from board_notes where card_id = any (src) or card_id = p_to);
  votes_was := board_votes_of(touched);
  -- Cards that go whole, with the one they join.
  merging := array(select u from unnest(src) u where not exists (select 1 from board_notes x where x.card_id = u and not (x.id = any (ids))));
  if p_to is not null then merging := merging || p_to; end if;
  if cardinality(merging) > 1 then
    select max(v.round) into top from board_votes v join board_notes k on k.id = v.note_id where k.card_id = any (merging);
    for c in select k.card_id, max(v.round) r from board_votes v join board_notes k on k.id = v.note_id
              where k.card_id = any (merging) group by k.card_id having max(v.round) < top loop
      update board_votes v set round = top from board_notes k where k.id = v.note_id and k.card_id = c.card_id and v.round = c.r;
    end loop;
  end if;
  if dest is null then
    insert into board_cards (board_id, title, moved_by) values (b, nullif(btrim(coalesce(p_title, '')), ''), auth.uid()) returning id into dest;
  end if;
  -- Votes stay with a card that keeps other notes.
  for n in select id, card_id from board_notes where id = any (ids) loop
    perform board_reanchor(n.id, (select id from board_notes where card_id = n.card_id and not (id = any (ids)) order by seq limit 1));
  end loop;
  update board_notes set card_id = dest, moved_by = auth.uid() where id = any (ids);
  gone := array(select u from unnest(src) u where u <> dest and not exists (select 1 from board_notes x where x.card_id = u));
  -- A card that takes others in keeps what was decided about them.
  select * into d from board_cards where id = dest;
  for g in select * from board_cards k where k.id = any (gone)
            order by array_position(array['in', 'talk', 'no'], k.state) nulls last loop
    if coalesce(array_position(array['in', 'talk', 'no'], g.state), 9) < coalesce(array_position(array['in', 'talk', 'no'], d.state), 9) then d.state := g.state; end if;
    if d.behavior_id is null or not exists (select 1 from behaviors where id = d.behavior_id) then
      d.behavior_id := g.behavior_id; d.saved_value := g.saved_value;
    end if;
    d.value_id := coalesce(d.value_id, g.value_id);
    if cardinality(d.checks) = 0 then d.checks := g.checks; end if;
  end loop;
  update board_cards set state = d.state, behavior_id = d.behavior_id, saved_value = d.saved_value, value_id = d.value_id, checks = d.checks, moved_by = auth.uid() where id = dest;
  delete from board_cards where id = any (gone);
  -- The cards still being voted on keep up.
  if old_pool is not null then
    open_one := dest = any (old_pool) or src && old_pool or (p_to is null and d.state is null);
    settled := d.state = 'in' and exists (select 1 from unnest(gone || dest) u where not (u = any (old_pool)) and (u <> dest or p_to is not null));
    update boards set pool = (select coalesce(array_agg(u), '{}') from (
        select u from unnest(pool) u where u <> dest and not (u = any (gone))
        union all select dest where open_one and not settled) x)
     where id = b;
  end if;
  select body into one from board_notes where id = ids[1];
  what := case when cardinality(ids) > 1 then cardinality(ids) || ' notes' else '“' || left(one, 80) || '”' end;
  what := 'moved ' || what || case
    when p_to is not null then ' to “' || left(coalesce((select title from board_cards where id = dest), (select body from board_notes where card_id = dest order by seq limit 1)), 80) || '”'
    when (select count(*) from board_notes where card_id = dest) > 1 then ' into a new group'
    else ' out of its group' end;
  insert into board_moves (board_id, by_user, what, undo)
  select b, auth.uid(), what, jsonb_build_object('kind', 'notes', 'notes', was, 'cards', cards, 'made', case when p_to is null then dest end, 'pool', to_jsonb(old_pool),
    'dest', dest, 'vote', x.vote, 'round', x.round, 'touched', to_jsonb(touched), 'votes_was', votes_was, 'votes_after', board_votes_of(touched),
    -- How the move left the cards, to tell what was decided after it.
    'after', (select jsonb_object_agg(k.id, to_jsonb(k)) from board_cards k where k.board_id = b and (k.id = dest or k.id = any (src))))
    from boards x where x.id = b;
  delete from board_moves where board_id = b and id not in (select id from board_moves where board_id = b order by id desc limit 20);
  perform board_bump(b);
  return dest;
end $$;

-- Puts ideas in a category of their own. One idea is enough; p_title names it.
create or replace function board_group(b uuid, p_notes uuid[], p_title text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare ids uuid[]; k board_cards; dest uuid; t text := nullif(left(btrim(coalesce(p_title, '')), 300), ''); first_body text;
begin
  perform board_may_move(b);
  select coalesce(array_agg(id order by seq), '{}') into ids from board_notes where board_id = b and id = any (p_notes);
  if cardinality(ids) = 0 then raise exception 'Those notes are gone.'; end if;
  select left(body, 300) into first_body from board_notes where id = ids[1];
  if cardinality(ids) = 1 then
    select c.* into k from board_cards c join board_notes n on n.card_id = c.id where n.id = ids[1];
    if (select count(*) from board_notes where card_id = k.id) = 1 then
      update board_cards set is_group = true, title = coalesce(t, k.title, first_body), moved_by = auth.uid() where id = k.id;
      insert into board_moves (board_id, by_user, what, undo)
      values (b, auth.uid(), 'made “' || left(coalesce(t, k.title, first_body), 80) || '” a category',
        jsonb_build_object('kind', 'category', 'card', k.id, 'title', k.title, 'was', k.is_group));
      delete from board_moves where board_id = b and id not in (select id from board_moves where board_id = b order by id desc limit 20);
      perform board_bump(b);
      return k.id;
    end if;
  end if;
  dest := board_move(b, ids, null, t);
  update board_cards set is_group = true, title = coalesce(t, case when cardinality(ids) = 1 then first_body end, title) where id = dest;
  return dest;
end $$;

-- board_undo as R11.13a left it, with the votes put back where they were.
create or replace function board_undo(b uuid, p_move bigint)
returns void language plpgsql security definer set search_path = public as $$
declare m board_moves; e record; c jsonb; made uuid; bh uuid; x boards;
  dest board_cards; cur board_cards; was board_cards; left_as board_cards; ahead board_cards; decided boolean; back uuid[] := '{}';
  touched uuid[];
begin
  perform board_may_move(b);
  select * into m from board_moves where board_id = b order by id desc limit 1;
  if m.id is null then return; end if;
  if m.id is distinct from p_move then raise exception 'Someone moved something since. Check the latest moves, then undo.'; end if;
  if m.undo ->> 'kind' = 'values' then
    for e in select key, value from jsonb_each_text(m.undo -> 'cards') loop
      update board_cards set value_id = (select id from board_values where id = e.value::uuid and board_id = b) where id = e.key::uuid and board_id = b;
    end loop;
  elsif m.undo ->> 'kind' = 'category' then
    update board_cards set title = m.undo ->> 'title', is_group = (m.undo ->> 'was')::boolean where id = (m.undo ->> 'card')::uuid and board_id = b;
  else
    -- A draft made on the group since goes back with one of its cards.
    made := (m.undo ->> 'made')::uuid;
    select * into x from boards where id = b;
    select * into dest from board_cards where id = (m.undo ->> 'dest')::uuid;
    bh := (select behavior_id from board_cards where id = made);
    -- A vote closed since the move is a decision, even where it says the same.
    decided := x.vote = 'closed' and (m.undo ->> 'vote' is distinct from 'closed' or x.round is distinct from (m.undo ->> 'round')::int);
    for c in select * from jsonb_array_elements(coalesce(m.undo -> 'cards', '[]')) loop
      was := jsonb_populate_record(null::board_cards, c);
      select * into cur from board_cards where id = was.id and board_id = b;
      if cur.id is null then
        -- It comes back, with whatever was decided about the group it was in.
        left_as := jsonb_populate_record(null::board_cards, m.undo -> 'after' -> (m.undo ->> 'dest'));
        ahead := dest;
        back := back || was.id;
      else
        left_as := jsonb_populate_record(null::board_cards, m.undo -> 'after' -> (was.id::text));
        ahead := cur;
      end if;
      if ahead.id is not null then
        if decided or ahead.state is distinct from left_as.state then was.state := ahead.state; end if;
        if ahead.value_id is distinct from left_as.value_id then was.value_id := ahead.value_id; end if;
        if ahead.checks is distinct from left_as.checks then was.checks := ahead.checks; end if;
      end if;
      if cur.id is not null and cur.behavior_id is distinct from left_as.behavior_id then
        was.behavior_id := cur.behavior_id; was.saved_value := cur.saved_value;
      end if;
      insert into board_cards (id, board_id, title, state, behavior_id, value_id, checks, saved_value, is_group)
      values (was.id, b, was.title, was.state, was.behavior_id, was.value_id, coalesce(was.checks, '{}'), was.saved_value, coalesce(was.is_group, false))
      on conflict (id) do update set state = excluded.state, behavior_id = excluded.behavior_id, value_id = excluded.value_id,
        checks = excluded.checks, saved_value = excluded.saved_value, is_group = excluded.is_group;
    end loop;
    -- A note goes back with whatever votes it carries.
    for e in select key, value from jsonb_each_text(m.undo -> 'notes') loop
      update board_notes set card_id = e.value::uuid, moved_by = auth.uid() where id = e.key::uuid and board_id = b;
    end loop;
    -- Nobody has voted since: every vote goes back exactly where it was.
    if m.undo ? 'touched' then
      touched := array(select v::uuid from jsonb_array_elements_text(m.undo -> 'touched') v);
      if board_votes_of(touched) = m.undo -> 'votes_after' then
        delete from board_votes where note_id = any (touched);
        insert into board_votes (board_id, note_id, user_id, round, n)
        select b, (v ->> 0)::uuid, (v ->> 1)::uuid, (v ->> 2)::int, (v ->> 3)::int from jsonb_array_elements(m.undo -> 'votes_was') v
         where exists (select 1 from board_notes k where k.id = (v ->> 0)::uuid);
      end if;
    end if;
    if bh is not null and not exists (select 1 from board_cards where board_id = b and behavior_id = bh and id <> made) then
      update board_cards set behavior_id = bh where id = (select id from board_cards where board_id = b and id <> made and behavior_id is null
        and id in (select value::uuid from jsonb_each_text(m.undo -> 'notes')) limit 1);
    end if;
    delete from board_cards y where y.board_id = b and not exists (select 1 from board_notes n where n.card_id = y.id);
    -- After a closed vote the pool stays, with the cards that came back beside their group.
    if decided then
      if dest.id = any (x.pool) then update boards set pool = x.pool || back where id = b; end if;
      update boards set pool = array(select u from unnest(pool) u where exists (select 1 from board_cards k where k.id = u)) where id = b and pool is not null;
    elsif jsonb_typeof(m.undo -> 'pool') = 'array' then
      update boards set pool = array(select v::uuid from jsonb_array_elements_text(m.undo -> 'pool') v) where id = b;
    end if;
  end if;
  delete from board_moves where id = m.id;
  perform board_bump(b);
end $$;

/* ------------------------------------------------- the vote */

-- board_vote_set as R11.13a left it, and a closed vote can be opened again with everyone's votes on it.
create or replace function board_vote_set(b uuid, p_to text, p_each int default null)
returns void language plpgsql security definer set search_path = public as $$
declare x boards;
begin
  x := board_lock(b);
  if not board_leads(b) then raise exception 'Only whoever leads opens or closes the vote.'; end if;
  if p_to = 'open' then
    if x.vote = 'closed' then raise exception 'That vote is closed. Reopen it, or vote again on the rest.'; end if;
    update boards set vote = 'open', each = coalesce(p_each, each, board_suggest((select count(*)::int from board_pool(b)), board_people(b))),
      step = case when step is not null then 'vote' end, seq = seq + 1 where id = b;
  elsif p_to = 'reopen' and x.vote = 'closed' then
    delete from board_done where board_id = b;
    update boards set vote = 'open', step = case when step is not null then 'vote' end, seq = seq + 1 where id = b;
  elsif p_to = 'pause' and x.vote = 'open' then
    update boards set vote = 'paused', seq = seq + 1 where id = b;
  elsif p_to = 'close' and x.vote in ('open', 'paused') then
    update boards set vote = 'closed', seq = seq + 1 where id = b;
    perform board_sort_by_vote(b);
  elsif p_to = 'each' and x.vote <> 'closed' and p_each between 1 and 10 then
    update boards set each = p_each, seq = seq + 1 where id = b;
  end if;
end $$;

select pg_temp.patch('board_vote_again(uuid)',
  $a$set vote = 'open', round = round + 1,$a$,
  $a$set step = case when step is not null then 'vote' end, vote = 'open', round = round + 1,$a$);

-- Votes and people for each card, from the latest round it was voted in. Only totals, never who.
create or replace function board_tally(b uuid)
returns table (card_id uuid, votes int, people int) language sql stable security definer set search_path = public as $$
  with v as (select n.card_id, x.user_id, x.round, x.n from board_votes x join board_notes n on n.id = x.note_id where x.board_id = b),
       last as (select v.card_id, max(v.round) r from v group by v.card_id)
  select v.card_id, sum(v.n)::int, count(distinct v.user_id)::int from v join last l on l.card_id = v.card_id and l.r = v.round group by v.card_id;
$$;

/* ------------------------------------------------- what the screens read */

create or replace function board_view(b uuid, p_ritual uuid default null)
returns json language plpgsql stable security definer set search_path = public as $$
declare x boards; o uuid;
begin
  if not coalesce(board_can(b), false) then raise exception 'You can''t open that board.'; end if;
  select * into x from boards where id = b;
  o := x.org_id;
  return json_build_object(
    'board', json_build_object('id', x.id, 'org_id', x.org_id, 'status', x.status, 'seq', x.seq, 'aim', x.aim, 'each', x.each, 'vote', x.vote,
       'round', x.round, 'step', board_step_of(x), 'pool', x.pool, 'thin', x.thin, 'fine', x.fine, 'areas', coalesce(x.areas, '[]'), 'culture', board_culture(b), 'shared', x.scope is not null),
    'lead', board_leads(b),
    'records', coalesce(can_lead(o), false),
    'movers', board_movers(b),
    'questions', case when p_ritual is null then '[]'::jsonb else board_questions(b, p_ritual) end,
    'last', board_leads(b) and x.status = 'open' and not exists (select 1 from board_notes where board_id = b) and board_last(b) is not null,
    'people', board_people(b),
    'notes', (select coalesce(json_agg(json_build_object('id', n.id, 'card', n.card_id, 'ritual', n.ritual_id, 'q', n.q, 'label', n.q_label, 'asked', n.q_text, 'body', n.body, 'category', n.category,
                  'by', case when n.by_user = auth.uid() or n.named then n.by_user end, 'mine', n.by_user is not distinct from auth.uid(), 'moved_by', n.moved_by) order by n.seq), '[]')
              from board_notes n where n.board_id = b),
    'cards', (select coalesce(json_agg(json_build_object('id', c.id, 'title', c.title, 'group', c.is_group, 'state', c.state, 'value', c.value_id, 'behavior', bh.id,
                  'draft_title', bh.title, 'good', bh.description, 'draft', coalesce(bh.is_draft or bh.is_example, false), 'unpublished', coalesce(bh.is_draft, false), 'moved_by', c.moved_by, 'checks', c.checks, 'became', c.became)
                  order by (select min(n.seq) from board_notes n where n.card_id = c.id)), '[]')
              from board_cards c left join behaviors bh on bh.id = c.behavior_id and bh.org_id = o where c.board_id = b),
    'values', (select coalesce(json_agg(json_build_object('id', v.id, 'name', v.name, 'saved', v.value_id is not null) order by v.position, v.name), '[]')
               from board_values v where v.board_id = b),
    'moves', (select coalesce(json_agg(json_build_object('id', m.id, 'by', m.by_user, 'what', m.what) order by m.id desc), '[]')
              from (select * from board_moves where board_id = b order by id desc limit 3) m),
    'mine', (select coalesce(json_object_agg(card_id, n), '{}') from (
               select n.card_id, sum(v.n)::int n from board_votes v join board_notes n on n.id = v.note_id
                where v.board_id = b and v.user_id = auth.uid() and v.round = x.round group by n.card_id) m),
    'done', json_build_object('n', (select count(*) from board_done d where d.board_id = b and d.user_id in (select board_room(b))),
       'me', exists (select 1 from board_done where board_id = b and user_id = auth.uid())));
end $$;

-- What came out of a session's board, for whoever can open the session: ideas, choices, and totals. No names.
create or replace function board_recap(p_iteration uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare i iterations; x boards;
begin
  select * into i from iterations where id = p_iteration;
  -- The same people the session itself is open to, and a one-to-one stays between the two.
  if i.id is null or not (coalesce(is_member(i.org_id), false)
      and (not i.is_draft or i.recorded_by = auth.uid())
      and (i.rhythm_id is null or can_see_rhythm(i.rhythm_id) or i.recorded_by = auth.uid())
      and (i.about_rhythm_id is null or can_see_rhythm(i.about_rhythm_id))
      and (i.rhythm_id is not null or i.recorded_by = auth.uid() or i.run_by = auth.uid() or coalesce(auth.uid() = any (i.live_invites), false)
           or not is_own_time(i.system_category_id, i.ritual_id, i.parent_id))
      and (not session_one_to_one(i.id) or session_pair_sees(i.id))) then
    return null;
  end if;
  select y.* into x from board_sessions s join boards y on y.id = s.board_id join iterations j on j.id = s.iteration_id
   where (j.id = i.id or j.parent_id = i.id) and exists (select 1 from board_notes n where n.board_id = y.id)
   order by (y.status = 'open') desc, y.created_at desc limit 1;
  if x.id is null then return null; end if;
  return json_build_object(
    'board', json_build_object('id', x.id, 'vote', x.vote, 'culture', board_culture(x.id)),
    'lead', board_leads(x.id),
    'about', case when board_record(x.org_id, x.about_kind, x.about_id) is not null
      then json_build_object('kind', x.about_kind, 'id', x.about_id, 'name', board_record(x.org_id, x.about_kind, x.about_id)) end,
    'sent', (select coalesce(json_agg(json_build_object('card', s.card_id, 'kind', s.kind, 'record', s.record_id, 'marked', s.marked)), '[]')
             from board_sends s where s.board_id = x.id),
    'cards', (select coalesce(json_agg(json_build_object('id', c.id, 'title', c.title, 'group', c.is_group, 'state', coalesce(c.state, 'talk'),
                  'votes', case when x.vote = 'closed' then coalesce(t.votes, 0) end, 'people', case when x.vote = 'closed' then coalesce(t.people, 0) end,
                  'notes', (select json_agg(n.body order by n.seq) from board_notes n where n.card_id = c.id))
                  order by case when x.vote = 'closed' then coalesce(t.votes, 0) else 0 end desc, case when x.vote = 'closed' then coalesce(t.people, 0) else 0 end desc,
                    (select min(n.seq) from board_notes n where n.card_id = c.id)), '[]')
              from board_cards c left join board_tally(x.id) t on t.card_id = c.id where c.board_id = x.id));
end $$;

/* ------------------------------------------------- sending, bringing over, who moves, names */

-- Ideas in any group can be sent, not only what is In.
select pg_temp.patch('board_send(uuid, uuid[], text, uuid, boolean)', $a$ and state = 'in'$a$, '');
select pg_temp.patch('board_bring(uuid)',
  $a$insert into board_cards (board_id, title) values (b, c.title) returning id into nc;$a$,
  $a$insert into board_cards (board_id, title, is_group) values (b, c.title, c.is_group) returning id into nc;$a$);

-- Who moves cards, from the Brainstorm ritual or the Group ritual in this board's system.
create or replace function board_movers(b uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select board_settings(x.org_id, x.system_id, r.id) ->> 'movers' from boards x
      join rituals r on r.org_id = x.org_id and r.filter = 'workshop_board' and r.settings ->> 'step' in ('group', 'brainstorm') and not r.archived
     where x.id = b
     order by exists (select 1 from ritual_systems y where y.ritual_id = r.id and y.system_category_id = x.system_id) desc,
       (x.step is not null and r.settings ->> 'step' = 'brainstorm') desc, r.created_at limit 1), 'all');
$$;

select pg_temp.patch('board_names(uuid, uuid)',
  $a$coalesce(board_settings(x.org_id, h.sys, h.ritual_id) ->> 'step', 'collect') = 'collect'$a$,
  $a$coalesce(board_settings(x.org_id, h.sys, h.ritual_id) ->> 'step', 'collect') in ('collect', 'brainstorm')$a$);
select pg_temp.patch('prework_questions(uuid, uuid, uuid)',
  $a$where coalesce(c.st ->> 'step', 'collect') = 'collect'
    union all$a$,
  $a$where coalesce(c.st ->> 'step', 'collect') in ('collect', 'brainstorm')
    union all$a$);
select pg_temp.patch('prework_questions(uuid, uuid, uuid)',
  $a$where not exists (select 1 from collect c where coalesce(c.st ->> 'step', 'collect') = 'collect'))$a$,
  $a$where not exists (select 1 from collect c where coalesce(c.st ->> 'step', 'collect') in ('collect', 'brainstorm')))$a$);

do $$
declare f text;
begin
  foreach f in array array['is_brainstorm(uuid)', 'session_brainstorm(uuid, uuid)', 'board_pre_key(uuid, uuid)', 'board_step_of(boards)',
    'board_votes_of(uuid[])', 'board_may_move(uuid)', 'board_tally(uuid)', 'board_movers(uuid)'] loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['board_join(uuid)', 'board_step(uuid, text)', 'board_add(uuid, text, uuid, integer, text)', 'board_remove(uuid, uuid)',
    'board_rename(uuid, uuid, text)', 'board_title(uuid, uuid, text)', 'board_move(uuid, uuid[], uuid, text)', 'board_group(uuid, uuid[], text)',
    'board_undo(uuid, bigint)', 'board_vote_set(uuid, text, integer)', 'board_view(uuid, uuid)', 'board_recap(uuid)'] loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;

/* ------------------------------------------------- the ritual */

create temp table if not exists r1126_old (key text primary key, name text, practice text);
delete from r1126_old;
-- What the step rituals said before this, to tell an organization's own words from ours.
insert into r1126_old select key, name, practice from ritual_library where key like 'bs\_%';
insert into r1126_old values
  ('o_prework', 'Write ideas first', 'On your own, before the session. One idea on each line. Only you see your answers until the session starts.'),
  ('o_collect', 'Collect ideas', 'Write one idea at a time. Collect everything; no debate yet.'),
  ('o_group', 'Group ideas', 'Put notes together when they say the same thing. Keep the original wording. Leave apart what is only related.'),
  ('o_vote', 'Vote on ideas', 'Vote quietly, on your own. Counts stay hidden until everyone is done.'),
  ('o_choose', 'Choose together', 'The vote sorted the list. Spend your time on the ones people disagree on, and settle each together.')
on conflict (key) do nothing;

insert into ritual_library (key, name, filter, minutes, settings, practice, practice_shows)
values ('brainstorm', 'Brainstorm', 'workshop_board', 60,
  $j${"step":"brainstorm","names":true,"movers":"all","questions":[{"question":"What ideas do you have?"}]}$j$::jsonb,
  $t$For any question worth more than one person's answer. One board, five steps.

1. **Write Ideas.** A few quiet minutes, or ahead of the session. One idea on each line, and no talking yet.
2. **Share Ideas.** The ideas come onto the board. Read them, and add what they spark. No debate yet.
3. **Group Ideas.** Put together the ones that say the same thing, and give each category a short name. One idea can be a category of its own.
4. **Vote on Ideas.** Vote quietly, on your own, for the ones that would make the most difference. Counts stay hidden until the vote closes.
5. **Choose Ideas.** Start with the ones people disagree on, and settle each: In, Talk, or Out.

You can go back to any step. Grouping after a vote adds the votes up.

**Leading it:** Keep quantity ahead of quality until you vote. A vote sorts the list. It doesn't make the decision.$t$, 'collapsed')
on conflict (key) do update set name = excluded.name, filter = excluded.filter, minutes = excluded.minutes,
  settings = excluded.settings, practice = excluded.practice, practice_shows = excluded.practice_shows;

-- The steps Build your culture still uses take the same names.
update ritual_library set name = case key when 'bs_prework' then 'Write Ideas' when 'bs_group' then 'Group Ideas'
  when 'bs_vote' then 'Vote on Ideas' when 'bs_choose' then 'Choose Ideas' else name end
 where key in ('bs_prework', 'bs_group', 'bs_vote', 'bs_choose');

-- The Brainstorm ritual, made where it isn't there yet.
create or replace function brainstorm_ritual(o uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; was text := coalesce(current_setting('cp.seeding', true), '');
begin
  select id into rid from rituals where org_id = o and library_key = 'brainstorm' order by archived, created_at limit 1;
  if rid is not null then return rid; end if;
  perform set_config('cp.seeding', 'on', true);
  insert into rituals (org_id, name, practice, filter, minutes, settings, practice_shows, seeded_from, folded, created_by, library_key)
  select o, l.name, l.practice, l.filter, l.minutes, l.settings, l.practice_shows, 'brainstorm', true, null, l.key
    from ritual_library l where l.key = 'brainstorm'
  returning id into rid;
  perform set_config('cp.seeding', was, true);
  return rid;
end $$;
revoke execute on function brainstorm_ritual(uuid) from public, anon, authenticated;

-- Turning the Brainstorm package on brings the ritual, and no system.
select pg_temp.patch('seed_system(uuid, text)',
  $a$select id, held_by_package into sys, held from system_categories where org_id = o and seeded_from = k limit 1;$a$,
  $a$if k = 'brainstorm' then
    if auth.uid() is not null and coalesce(current_setting('cp.rollout', true), '') <> 'on' and practice_view(o) then
      raise exception 'View only. This is switched off for your organization, and nothing was deleted. %', ask_line(o);
    end if;
    perform brainstorm_ritual(o);
    perform apply_rollout(o);
    return null;
  end if;
  select id, held_by_package into sys, held from system_categories where org_id = o and seeded_from = k limit 1;$a$);

/* ------------------------------------------------- what is already there, once */

-- Records pointed at by kind and id, with no foreign key, move to the ritual. A copy it already has is dropped.
create or replace function pg_temp.repoint(p_kind text, p_from uuid, p_to uuid) returns void language plpgsql as $$
declare t record; r record;
begin
  for t in select c.table_name tbl, k.column_name col from information_schema.columns c
      join information_schema.columns k on k.table_schema = c.table_schema and k.table_name = c.table_name and k.column_name in ('kind', 'record_kind')
      join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.column_name = 'record_id' loop
    for r in execute format('select ctid c from %I where %I = $1 and record_id = $2', t.tbl, t.col) using p_kind, p_from loop
      begin
        execute format('update %I set %I = ''ritual'', record_id = $1 where ctid = $2', t.tbl, t.col) using p_to, r.c;
      exception when unique_violation then
        execute format('delete from %I where ctid = $1', t.tbl) using r.c;
      end;
    end loop;
  end loop;
end $$;

-- Folds one run into another (a ritual's run into its session, or one step's run into another's) and deletes it.
-- Everything that points at it moves along. Only an exact duplicate is dropped; anything else that would collide stops
-- the migration.
create or replace function pg_temp.fold_run(p_from uuid, p_to uuid, p_seconds boolean) returns void language plpgsql as $$
declare a iterations; z iterations; nm text; t record; row_ record; same boolean;
begin
  select * into a from iterations where id = p_from;
  select * into z from iterations where id = p_to;
  select name into nm from rituals where id = a.ritual_id;

  update iterations set
    notes = case when btrim(coalesce(a.notes, '')) = '' then notes
                 else concat_ws(E'\n\n', nullif(notes, ''), '**' || coalesce(nm, 'Ritual') || ':**' || E'\n' || a.notes) end,
    ai_summary = case when btrim(coalesce(a.ai_summary, '')) = '' then ai_summary
                      else concat_ws(E'\n\n', nullif(ai_summary, ''), a.ai_summary) end,
    behavior_ids = array(select distinct u from unnest(coalesce(behavior_ids, '{}') || coalesce(a.behavior_ids, '{}')) u),
    practiced_user_ids = case when a.practiced_user_ids is null then practiced_user_ids
      else array(select distinct u from unnest(coalesce(practiced_user_ids, '{}') || a.practiced_user_ids) u) end,
    practiced_team_ids = case when a.practiced_team_ids is null then practiced_team_ids
      else array(select distinct u from unnest(coalesce(practiced_team_ids, '{}') || a.practiced_team_ids) u) end,
    practiced_org = case when a.practiced_org then true else practiced_org end,
    run_seconds = case when p_seconds and (run_seconds is not null or a.run_seconds is not null)
                       then coalesce(run_seconds, 0) + coalesce(a.run_seconds, 0) else run_seconds end
   where id = p_to;

  -- Comments typed in the run: one row per person and ritual, so two are joined.
  for row_ in select * from session_answers where iteration_id = p_from loop
    update session_answers set answer = case when answer = row_.answer then answer else concat_ws(E'\n', nullif(answer, ''), row_.answer) end
     where iteration_id = p_to and ritual_id = row_.ritual_id and user_id = row_.user_id;
    if found then delete from session_answers where id = row_.id;
    else update session_answers set iteration_id = p_to where id = row_.id; end if;
  end loop;
  -- One attendance and one rating a person: the session's own stands, and a different comment is kept in the notes.
  delete from session_people x where x.iteration_id = p_from
     and exists (select 1 from session_people y where y.iteration_id = p_to and y.user_id = x.user_id);
  for row_ in select x.* from session_ratings x join session_ratings y on y.iteration_id = p_to and y.user_id = x.user_id
                where x.iteration_id = p_from loop
    if btrim(coalesce(row_.comment, '')) <> '' then
      update session_ratings set comment = case when comment = row_.comment then comment else concat_ws(E'\n', nullif(comment, ''), row_.comment) end
       where iteration_id = p_to and user_id = row_.user_id;
    end if;
    delete from session_ratings where iteration_id = p_from and user_id = row_.user_id;
  end loop;
  -- An emailed link is only a way in: the session's own is enough.
  delete from reply_tokens x where x.iteration_id = p_from
     and exists (select 1 from reply_tokens y where y.iteration_id = p_to and y.user_id = x.user_id and y.kind = x.kind);
  delete from board_sessions x where x.iteration_id = p_from
     and exists (select 1 from board_sessions y where y.iteration_id = p_to and y.board_id = x.board_id);

  -- Everything else with a key to the run.
  for t in select c.conrelid::regclass::text tbl, k.attname col from pg_constraint c
      join pg_attribute k on k.attrelid = c.conrelid and k.attnum = c.conkey[1]
     where c.contype = 'f' and c.confrelid = 'iterations'::regclass and c.conrelid <> 'iterations'::regclass loop
    execute format('update %s set %I = $1 where %I = $2', t.tbl, t.col, t.col) using p_to, p_from;
  end loop;
  -- And what names it by kind and id.
  for t in select c.table_name tbl, k.column_name col from information_schema.columns c
      join information_schema.columns k on k.table_schema = c.table_schema and k.table_name = c.table_name and k.column_name in ('kind', 'record_kind')
      join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.column_name = 'record_id' loop
    for row_ in execute format('select ctid c from %I where %I = ''iteration'' and record_id = $1', t.tbl, t.col) using p_from loop
      begin
        execute format('update %I set record_id = $1 where ctid = $2', t.tbl) using p_to, row_.c;
      exception when unique_violation then
        -- Following or reacting twice says nothing more.
        execute format('delete from %I where ctid = $1', t.tbl) using row_.c;
      end;
    end loop;
  end loop;
  delete from iterations where id = p_from;
end $$;

create or replace function pg_temp.move_brainstorm(p_sys uuid) returns void language plpgsql as $$
declare
  s system_categories; o uuid; bid uuid; steps uuid[]; gone uuid[]; swap uuid[]; its uuid[]; rh uuid[]; brds uuid[];
  keep boolean; lent uuid; lib ritual_library; r record; t record; row_ record; i iterations; blocks jsonb; extra text := '';
  qs jsonb; st jsonb; pos int; ahead boolean; held_off boolean;
begin
  select * into s from system_categories where id = p_sys;
  o := s.org_id;
  select * into lib from ritual_library where key = 'brainstorm';
  bid := brainstorm_ritual(o);

  steps := array(select x.id from rituals x where x.org_id = o and x.id <> bid and x.filter = 'workshop_board' and x.applies_to_all is not true
    and x.settings ->> 'step' in ('prework', 'collect', 'group', 'vote', 'choose') and (x.seeded_from = 'brainstorm' or x.library_key like 'bs\_%'));
  gone := array(select u from unnest(steps) u where not exists (select 1 from ritual_systems y where y.ritual_id = u and y.system_category_id <> p_sys));

  -- What the organization made its own: the questions, names, and who moves cards.
  for st in select q.st from (
      select y.settings st, 1 n, x.created_at from ritual_systems y join rituals x on x.id = y.ritual_id
       where y.system_category_id = p_sys and x.id = any (steps) and x.settings ->> 'step' = 'collect'
      union all select x.settings, 2, x.created_at from rituals x where x.id = any (steps) and x.settings ->> 'step' = 'collect'
      union all select y.settings, 3, x.created_at from ritual_systems y join rituals x on x.id = y.ritual_id
       where y.system_category_id = p_sys and x.id = any (steps) and x.settings ->> 'step' = 'prework'
      union all select x.settings, 4, x.created_at from rituals x where x.id = any (steps) and x.settings ->> 'step' = 'prework') q
    order by q.n, q.created_at loop
    if qs is null and jsonb_typeof(st -> 'questions') = 'array' and st -> 'questions' <> lib.settings -> 'questions' then qs := st -> 'questions'; end if;
    if st ->> 'names' = 'false' then update rituals set settings = settings || '{"names":false}' where id = bid; end if;
  end loop;
  if qs is not null then update rituals set settings = jsonb_set(settings, '{questions}', qs) where id = bid; end if;
  if exists (select 1 from rituals x left join ritual_systems y on y.ritual_id = x.id and y.system_category_id = p_sys
              where x.id = any (steps) and x.settings ->> 'step' = 'group' and coalesce(y.settings ->> 'movers', x.settings ->> 'movers') = 'lead') then
    update rituals set settings = settings || '{"movers":"lead"}' where id = bid;
  end if;

  -- Words the organization changed go under the guide, so none are lost.
  for r in select q.label, q.body, min(q.n) n from (
      select coalesce(case x.settings ->> 'step' when 'prework' then 'Write Ideas' when 'collect' then 'Share Ideas' when 'group' then 'Group Ideas'
               when 'vote' then 'Vote on Ideas' when 'choose' then 'Choose Ideas' end, x.name) label,
             v.body, case x.settings ->> 'step' when 'prework' then 1 when 'collect' then 2 when 'group' then 3 when 'vote' then 4 else 5 end n
        from rituals x left join ritual_systems y on y.ritual_id = x.id and y.system_category_id = p_sys
        cross join lateral (values (x.practice), (y.settings ->> 'practice')) v(body)
       where x.id = any (steps)
      union all
      select x.name, y.settings ->> 'practice', 6 from ritual_systems y join rituals x on x.id = y.ritual_id
       where y.system_category_id = p_sys and not (x.id = any (steps)) and y.settings ->> 'practice' is distinct from seed_slot('brainstorm', x.library_key, y.part) ->> 'practice'
      union all select 'the rules to keep in view', s.rules, 7
      union all select 'what it is for', s.description, 8 where s.description not in
        ('About 1 hour: write ideas first, then collect, group, vote and choose.', 'About 1 hour: write ideas first, then collect, group, vote, and choose.')) q
    where btrim(coalesce(q.body, '')) <> ''
      and not exists (select 1 from r1126_old w where btrim(replace(w.practice, E'\r', '')) = btrim(replace(q.body, E'\r', '')))
    group by q.label, q.body order by 3, 1 loop
    extra := extra || E'\n\n**Our notes for ' || r.label || E':**\n' || btrim(r.body);
  end loop;
  if extra <> '' then update rituals set practice = practice || extra where id = bid; end if;

  -- A rhythm, a placed behavior, or the organization's own ritual on the agenda keeps the system, as one of their own.
  keep := exists (select 1 from rhythms where system_category_id = p_sys)
    or exists (select 1 from placements where system_category_id = p_sys)
    or exists (select 1 from ritual_systems y join rituals x on x.id = y.ritual_id where y.system_category_id = p_sys
                and not (x.id = any (steps)) and coalesce(x.filter, '') not in ('invite', 'wrap_up')
                and coalesce(x.library_key, '') not in ('session_invite', 'wrap_up'));
  rh := array(select id from rhythms where system_category_id = p_sys);

  -- The agenda.
  held_off := s.held_by_package;
  if keep then
    select min(position) into pos from ritual_systems where system_category_id = p_sys and ritual_id = any (steps) and part = 'meeting';
    ahead := exists (select 1 from ritual_systems y join rituals x on x.id = y.ritual_id
      where y.system_category_id = p_sys and x.id = any (steps) and x.settings ->> 'step' = 'prework');
    delete from ritual_systems where system_category_id = p_sys and ritual_id = any (steps);
    insert into ritual_systems (ritual_id, system_category_id, part, position) values (bid, p_sys, 'meeting', coalesce(pos, 0))
      on conflict (ritual_id, system_category_id, part) do nothing;
    if ahead then
      insert into ritual_systems (ritual_id, system_category_id, part, position, delay_minutes, settings)
      values (bid, p_sys, 'before', 1, -2880, '{"practice":"Write your ideas before the session. One on each line. Only you see them until everyone shares."}')
      on conflict (ritual_id, system_category_id, part) do nothing;
    end if;
    update system_categories set seeded_from = null, board_scope = null, held_by_package = false, archived = (s.archived or held_off),
      name = case when name = 'Brainstorm' then 'Brainstorm session' else name end where id = p_sys;
    update rhythms set held_by_package = false where system_category_id = p_sys;
  end if;

  -- The ritual takes over the records, then the system and the step rituals nothing else uses go.
  -- A finished session holds a run for each ritual that ran. Without its system it can hold none, so they fold into it.
  if not keep then
    for i in select * from iterations where org_id = o and system_category_id = p_sys loop
      ahead := i.run_seconds is null;
      for r in select c.id from iterations c left join rituals x on x.id = c.ritual_id where c.parent_id = i.id
                order by array_position(array['prework', 'collect', 'group', 'vote', 'choose'], x.settings ->> 'step'), c.created_at, c.id loop
        perform pg_temp.fold_run(r.id, i.id, ahead);
      end loop;
    end loop;
  end if;
  -- In a session that keeps its system, the steps' runs become one run of the ritual.
  for i in select * from iterations x where x.org_id = o and x.system_category_id is not null
      and exists (select 1 from iterations c where c.parent_id = x.id
                   and c.ritual_id = any (case when x.system_category_id = p_sys then steps else gone end)) loop
    swap := array(select c.id from iterations c join rituals x on x.id = c.ritual_id
                   where c.parent_id = i.id and c.ritual_id = any (case when i.system_category_id = p_sys then steps else gone end)
                   order by array_position(array['prework', 'collect', 'group', 'vote', 'choose'], x.settings ->> 'step'), c.created_at, c.id);
    for n in 2 .. cardinality(swap) loop
      perform pg_temp.fold_run(swap[n], swap[1], true);
    end loop;
    -- The run is only taken where the agenda lists the ritual; elsewhere it is listed for this one change.
    lent := null;
    insert into ritual_systems (ritual_id, system_category_id, part, position) values (bid, i.system_category_id, 'meeting', 999)
      on conflict (ritual_id, system_category_id, part) do nothing returning id into lent;
    update iterations set ritual_id = bid where id = swap[1];
    delete from ritual_systems where id = lent;
  end loop;

  its := array(with top as (select id from iterations where org_id = o and (system_category_id = p_sys or ritual_id = any (gone)))
    select id from top union select id from iterations where parent_id in (select id from top));

  -- Sessions.
  for i in select * from iterations x where x.org_id = o and (x.id = any (its)
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(x.live_blocks) = 'array' then x.live_blocks else '[]'::jsonb end) k
                  where k ->> 'ritual_id' = any (gone::text[]))) loop
    swap := case when i.id = any (its) then steps else gone end;
    if jsonb_typeof(i.live_blocks) = 'array' then
      -- The five step blocks become one Brainstorm block, where the first of them was.
      select coalesce(jsonb_agg(z.k order by z.ord), '[]') into blocks from (
        select case when q.is_step then (q.k - 'ritual_id' - 'min' - 'system_id' - 'seconds' - 'skipped') || jsonb_build_object('ritual_id', bid, 'min', lib.minutes)
                      || case when q.secs is null then '{}'::jsonb else jsonb_build_object('seconds', q.secs) end
                      || case when q.skipped then '{"skipped":true}'::jsonb else '{}'::jsonb end
                      || case when keep and q.k ? 'system_id' then jsonb_build_object('system_id', q.k -> 'system_id') else '{}'::jsonb end
                    when not keep and q.k ->> 'system_id' = p_sys::text then q.k - 'system_id' else q.k end k, q.ord
          from (select k, ord, coalesce(k ->> 'ritual_id' = any (swap::text[]), false) is_step,
                  sum((k ->> 'seconds')::numeric) over (partition by coalesce(k ->> 'ritual_id' = any (swap::text[]), false)) secs,
                  bool_and(coalesce((k ->> 'skipped')::boolean, false)) over (partition by coalesce(k ->> 'ritual_id' = any (swap::text[]), false)) skipped,
                  row_number() over (partition by coalesce(k ->> 'ritual_id' = any (swap::text[]), false) order by ord) rn
                  from jsonb_array_elements(i.live_blocks) with ordinality as e(k, ord)) q
         where not (q.is_step and q.rn > 1)) z;
    else blocks := i.live_blocks;
    end if;
    update iterations set
      live_blocks = blocks,
      current_block = case when current_block = any (swap) then bid else current_block end,
      ritual_id = case when not keep and system_category_id = p_sys then bid when ritual_id = any (swap) then bid else ritual_id end,
      system_category_id = case when not keep and system_category_id = p_sys then null else system_category_id end
     where id = i.id;
  end loop;
  if not keep then
    for i in select * from iterations where org_id = o and about_system_id = p_sys loop
      begin
        update iterations set about_system_id = null, about_ritual_id = bid where id = i.id;
      exception when unique_violation then
        update iterations set about_system_id = null, about_ritual_id = bid, status = 'closed' where id = i.id;
      end;
    end loop;
    update iterations set brainstorm_kind = 'ritual', brainstorm_id = bid where org_id = o and brainstorm_kind = 'system' and brainstorm_id = p_sys;
    update boards set about_kind = 'ritual', about_id = bid where org_id = o and about_kind = 'system' and about_id = p_sys;
  end if;
  update iterations set brainstorm_kind = 'ritual', brainstorm_id = bid where org_id = o and brainstorm_kind = 'ritual' and brainstorm_id = any (gone);
  update boards set about_id = bid where org_id = o and about_kind = 'ritual' and about_id = any (gone);

  -- Comments typed on a step are joined into one for the ritual.
  for row_ in select * from session_answers where (iteration_id = any (its) and ritual_id = any (steps)) or ritual_id = any (gone) order by answered_at loop
    update session_answers set answer = concat_ws(E'\n', nullif(answer, ''), row_.answer) where iteration_id = row_.iteration_id and ritual_id = bid and user_id = row_.user_id;
    if found then delete from session_answers where id = row_.id;
    else update session_answers set ritual_id = bid where id = row_.id; end if;
  end loop;

  -- Boards.
  brds := array(select x.id from boards x where x.org_id = o and (x.system_id = p_sys
    or exists (select 1 from board_sessions k where k.board_id = x.id and k.iteration_id = any (its))));
  update board_notes set ritual_id = bid where (board_id = any (brds) and ritual_id = any (steps)) or ritual_id = any (gone);
  for r in select u from unnest(steps) with ordinality as e(u, n) join rituals x on x.id = e.u
            order by array_position(array['collect', 'prework', 'group', 'vote', 'choose'], x.settings ->> 'step') loop
    update boards set questions = (questions - r.u::text) || jsonb_build_object(bid::text, coalesce(questions -> bid::text, questions -> r.u::text))
     where (id = any (brds) or r.u = any (gone)) and org_id = o and questions ? r.u::text;
  end loop;
  -- What was written ahead waits for the ritual's next board.
  for row_ in select * from board_prework where org_id = o and (scope = p_sys::text or ritual_id = any (gone)
      or scope = any (array(select 'r:' || u::text from unnest(gone) u))) loop
    begin
      update board_prework set ritual_id = case when row_.ritual_id = any (steps) then bid else ritual_id end,
        scope = case when keep then case when scope like 'r:%' then 'r:' || bid::text else scope end
                     when scope = p_sys::text or scope like 'r:%' then 'r:' || bid::text else scope end
       where id = row_.id;
    exception when unique_violation then
      update board_prework set body = left(body || E'\n' || row_.body, 4000)
       where org_id = o and user_id = row_.user_id and not boarded and ritual_id = bid and q = row_.q
         and scope = case when keep then p_sys::text else 'r:' || bid::text end;
      delete from board_prework where id = row_.id;
    end;
  end loop;
  if not keep then
    update boards set system_id = null where org_id = o and system_id = p_sys;
  end if;
  update boards x set step = board_step_of(x) where x.id = any (brds) and x.step is null and not board_culture(x.id);

  -- Everything else that names a step ritual.
  for t in select c.table_name tbl,
        exists (select 1 from information_schema.columns z where z.table_schema = 'public' and z.table_name = c.table_name and z.column_name = 'iteration_id') by_it,
        exists (select 1 from information_schema.columns z where z.table_schema = 'public' and z.table_name = c.table_name and z.column_name = 'rhythm_id') by_rh
      from information_schema.columns c join information_schema.tables y on y.table_schema = c.table_schema and y.table_name = c.table_name and y.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.column_name = 'ritual_id'
       and c.table_name not in ('ritual_systems', 'iterations', 'board_notes', 'board_prework', 'session_answers') loop
    for row_ in execute format('select ctid c from %I where ritual_id = any ($1) or (ritual_id = any ($2) and (%s or %s))', t.tbl,
        case when t.by_it then 'iteration_id = any ($3)' else 'false' end, case when t.by_rh then 'rhythm_id = any ($4)' else 'false' end)
        using gone, steps, its, rh loop
      begin
        execute format('update %I set ritual_id = $1 where ctid = $2', t.tbl) using bid, row_.c;
      exception when unique_violation then
        execute format('delete from %I where ctid = $1', t.tbl) using row_.c;
      end;
    end loop;
  end loop;

  perform pg_temp.repoint('ritual', u, bid) from unnest(gone) u;
  if not keep then
    if exists (select 1 from iterations where system_category_id = p_sys) then raise exception 'Sessions still on the Brainstorm system %', p_sys; end if;
    perform pg_temp.repoint('system', p_sys, bid);
    delete from system_categories where id = p_sys;
    perform pg_temp.repoint('system', p_sys, bid);
  end if;
  delete from rituals where id = any (gone);
  perform pg_temp.repoint('ritual', u, bid) from unnest(gone) u;
  -- Check for gaps came with the system for nobody to run it: it goes where it was never touched.
  delete from rituals x using ritual_library l where x.org_id = o and x.seeded_from = 'brainstorm' and x.library_key = 'bs_gaps' and l.key = 'bs_gaps'
    and x.practice is not distinct from l.practice and x.name = l.name
    and not exists (select 1 from ritual_systems y where y.ritual_id = x.id)
    and not exists (select 1 from iterations y where y.ritual_id = x.id or y.live_blocks::text like '%' || x.id::text || '%')
    and not exists (select 1 from board_notes y where y.ritual_id = x.id)
    and not exists (select 1 from record_comments y where y.kind = 'ritual' and y.record_id = x.id)
    and not exists (select 1 from proposals y where y.kind = 'ritual' and y.record_id = x.id);
  -- Removed by the organization, not by a package: the ritual stays removed too.
  if s.archived and not held_off and not keep then update rituals set archived = true where id = bid; end if;
  perform apply_rollout(o);
end $$;

do $$
declare s record;
  was_seeding text := coalesce(current_setting('cp.seeding', true), '');
  was_rollout text := coalesce(current_setting('cp.rollout', true), '');
begin
  if exists (select 1 from data_marks where mark = 'r11.26-brainstorm') then return; end if;
  perform set_config('cp.seeding', 'on', true);
  perform set_config('cp.rollout', 'on', true);
  alter table iterations disable trigger brainstorm_about_ok;
  for s in select id from system_categories where seeded_from = 'brainstorm' order by org_id loop
    perform pg_temp.move_brainstorm(s.id);
  end loop;
  alter table iterations enable trigger brainstorm_about_ok;
  -- The step rituals that stay take the new names, unless someone renamed them.
  update rituals r set name = l.name from ritual_library l, r1126_old w
   where l.key = r.library_key and w.key = l.key and r.name = w.name and l.name <> w.name
     and not exists (select 1 from rituals x where x.org_id = r.org_id and x.id <> r.id and x.name = l.name);
  insert into data_marks (mark) values ('r11.26-brainstorm');
  perform set_config('cp.seeding', was_seeding, true);
  perform set_config('cp.rollout', was_rollout, true);
end $$;

-- Nothing seeds Collect ideas any more.
delete from ritual_library where key = 'bs_collect';
drop table r1126_old;

notify pgrst, 'reload schema';
