-- R11.13b: ideas move between Idea boards and proposals, both ways, and the
-- first-time confirm for an add-on lists what it will make. Runs after r11.13a.
-- Safe to run twice.

-- 1. The confirm before turning something on -------------------------------

-- As r11.13a's, plus: a system this organization has never had is made inside a
-- block that is always undone, so its name and new rituals can be listed exactly
-- as turning on would make them. Not stable, as it writes and takes it back.
create or replace function rollout_preview(o uuid, p_stage int, p_addons text[])
returns json language plpgsql volatile security definer set search_path = public as $$
declare r rollouts; want text[]; now_on text[]; new_on text[]; adds uuid[]; hides uuid[]; held uuid[];
  missing text[]; had uuid[]; k text;
  made json := '[]'; made_new jsonb := '[]'; made_kept jsonb := '[]';
begin
  if not can_roll_out(o) then raise exception 'Only leaders, champions and admins change packages.'; end if;
  select * into r from rollouts where org_id = o;
  if r.org_id is null then r.stage := 4; r.addons := array(select key from packages where kind = 'addon' and not starts_off); end if;
  now_on := package_systems(r.stage, r.addons);
  want := addons_fit(r.addons, coalesce(p_addons, r.addons));
  new_on := package_systems(coalesce(p_stage, r.stage), want);
  select coalesce(array_agg(id), '{}') into adds from system_categories
   where org_id = o and held_by_package and seeded_from = any (new_on);
  select coalesce(array_agg(id), '{}') into hides from system_categories
   where org_id = o and not archived and seeded_from = any (now_on) and not (seeded_from = any (new_on));
  select coalesce(array_agg(id), '{}') into held from system_categories where org_id = o and held_by_package;

  missing := array(select x from unnest(new_on) x where not (x = any (now_on))
                    and not exists (select 1 from system_categories s where s.org_id = o and s.seeded_from = x));
  if cardinality(missing) > 0 then
    begin
      had := array(select id from rituals where org_id = o);
      perform rollout_row(o);
      update rollouts set stage = coalesce(p_stage, stage), addons = want where org_id = o;
      foreach k in array missing loop
        perform seed_system(o, k);
      end loop;
      select coalesce(json_agg(json_build_object('id', null, 'key', s.seeded_from, 'name', s.name, 'about', s.description) order by s.position, s.name), '[]')
        into made from system_categories s where s.org_id = o and s.seeded_from = any (missing);
      select coalesce(jsonb_agg(t.name), '[]') into made_new from rituals t where t.org_id = o and not (t.id = any (had));
      select coalesce(jsonb_agg(t.name), '[]') into made_kept from rituals t
       where t.org_id = o and not t.archived and t.id = any (had) and exists (select 1 from ritual_systems x
             join system_categories s on s.id = x.system_category_id where x.ritual_id = t.id and s.seeded_from = any (missing));
      raise exception using errcode = 'CP001', message = 'undo the preview';
    exception when sqlstate 'CP001' then null;
    end;
  end if;

  return json_build_object(
    'systems', (select coalesce(json_agg(q.x), '[]') from (
        select x from (
          select json_build_object('id', s.id, 'key', s.seeded_from, 'name', s.name, 'about', s.description) x
            from system_categories s where s.id = any (adds) order by s.position, s.name) a
        union all select value from json_array_elements(made)) q),
    'new', (select coalesce(json_agg(n.name order by n.name), '[]') from (
        select t.name from rituals t
         where t.org_id = o and t.held_by_package and (exists (select 1 from ritual_systems x where x.ritual_id = t.id and x.system_category_id = any (adds))
           or (t.seeded_from = 'brainstorm' and t.filter = 'workshop_board' and 'brainstorm' = any (want) and not ('brainstorm' = any (r.addons))))
        union select jsonb_array_elements_text(made_new)) n),
    'kept', (select coalesce(json_agg(n.name order by n.name), '[]') from (
        select t.name from rituals t
         where t.org_id = o and not t.archived and exists (select 1 from ritual_systems x where x.ritual_id = t.id and x.system_category_id = any (adds))
        union select jsonb_array_elements_text(made_kept)) n),
    'hidden_systems', (select coalesce(json_agg(s.name order by s.position, s.name), '[]') from system_categories s where s.id = any (hides)),
    'hidden_rituals', (select coalesce(json_agg(t.name order by t.name), '[]') from rituals t
             where t.org_id = o and not t.archived and ((cardinality(hides) > 0 and ritual_goes(t.id, held || hides))
               or (t.seeded_from = 'brainstorm' and t.filter = 'workshop_board' and 'brainstorm' = any (r.addons) and not ('brainstorm' = any (want))))),
    'paused', (select coalesce(json_agg(h.name order by h.name), '[]') from rhythms h
             where h.org_id = o and h.system_category_id = any (hides) and h.paused_at is null and not h.archived));
end $$;
revoke execute on function rollout_preview(uuid, int, text[]) from public, anon;
grant execute on function rollout_preview(uuid, int, text[]) to authenticated;

-- 2. Copy and link -----------------------------------------------------------
-- A note may point to the proposal it came from, a proposal to the card it came
-- from. No foreign keys: a second path between the tables would break embeds.
alter table board_notes add column if not exists proposal_id uuid;
alter table board_notes alter column by_user drop not null;   -- Miles's proposals have no author
alter table proposals add column if not exists board_card_id uuid;
alter table boards add column if not exists about_kind text;
alter table boards add column if not exists about_id uuid;
alter table iterations add column if not exists brainstorm_kind text;
alter table iterations add column if not exists brainstorm_id uuid;

-- What has gone from a board to a record, so sending twice adds nothing.
-- marked: the proposal was already there and got a line in its history.
create table if not exists board_sends (
  board_id    uuid not null references boards(id) on delete cascade,
  card_id     uuid not null,
  kind        text not null,
  record_id   uuid not null,
  type        text not null,
  proposal_id uuid not null,
  marked      boolean not null default false,
  primary key (board_id, card_id, proposal_id)
);
alter table board_sends enable row level security;
revoke all on board_sends from anon, authenticated;

-- A record's name when it takes proposals, else null. Drafts take none.
create or replace function board_record(o uuid, p_kind text, p_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'item' then (select title from items where id = p_id and org_id = o and kind in ('issue', 'goal', 'rock') and state = 'open' and (auth.uid() is null or can_see_item(items)))
    when 'theme' then (select title from themes where id = p_id and org_id = o and coalesce(active, true))
    when 'measure' then (select name from measures where id = p_id and org_id = o and coalesce(active, true))
    when 'behavior' then (select title from behaviors where id = p_id and org_id = o and not coalesce(archived, false) and not coalesce(is_draft, false))
    when 'ritual' then (select name from rituals where id = p_id and org_id = o and not coalesce(archived, false))
    when 'system' then (select name from system_categories where id = p_id and org_id = o and not coalesce(archived, false))
    when 'rhythm' then (select name from rhythms where id = p_id and org_id = o and not coalesce(archived, false) and (auth.uid() is null or can_see_rhythm(id)))
    when 'value' then (select name from values_ where id = p_id and org_id = o)
  end;
$$;
revoke execute on function board_record(uuid, text, uuid) from public, anon, authenticated;

-- A session started by "Brainstorm this" remembers its record, for good.
create or replace function brainstorm_about_ok() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.brainstorm_kind := old.brainstorm_kind;
    new.brainstorm_id := old.brainstorm_id;
  elsif new.brainstorm_id is not null and board_record(new.org_id, new.brainstorm_kind, new.brainstorm_id) is null then
    raise exception 'That record doesn''t take proposals.';
  end if;
  return new;
end $$;
revoke execute on function brainstorm_about_ok() from public, anon, authenticated;
drop trigger if exists brainstorm_about_ok on iterations;
create trigger brainstorm_about_ok before insert or update of brainstorm_kind, brainstorm_id on iterations
  for each row execute function brainstorm_about_ok();

-- One card for an open proposal, unless the board already has it. A board that
-- hides names shows none here either.
create or replace function board_take_proposal(b uuid, p proposals)
returns int language plpgsql security definer set search_path = public as $$
declare c uuid; t text;
begin
  if exists (select 1 from board_notes where board_id = b and proposal_id = p.id) then return 0; end if;
  t := left(btrim(regexp_replace(regexp_replace(p.body, '</(p|div|li)>|<br[^>]*>', ' ', 'gi'), '<[^>]*>', '', 'g')), 500);
  if t = '' then return 0; end if;
  insert into board_cards (board_id) values (b) returning id into c;
  insert into board_notes (board_id, card_id, named, body, by_user, proposal_id)
  values (b, c, board_names(b, null), t, p.user_id, p.id);
  return 1;
end $$;
revoke execute on function board_take_proposal(uuid, proposals) from public, anon, authenticated;

-- When a board first meets a "Brainstorm this" session: it takes the record and
-- its open proposals. An item's or rhythm's come only if everyone can see it.
create or replace function board_about() returns trigger
language plpgsql security definer set search_path = public as $$
declare i iterations; p proposals;
begin
  select * into i from iterations where id = new.iteration_id;
  if i.brainstorm_id is null or i.status not in ('live', 'open') then return new; end if;
  update boards set about_kind = i.brainstorm_kind, about_id = i.brainstorm_id, seq = seq + 1 where id = new.board_id and about_id is null;
  if not found then return new; end if;
  if i.brainstorm_kind = 'item' and not exists (select 1 from items t where t.id = i.brainstorm_id and t.level = 'org') then
    return new;
  end if;
  if i.brainstorm_kind = 'rhythm' and not exists (select 1 from rhythms h where h.id = i.brainstorm_id and (h.visibility = 'org' or h.audience = 'org')) then
    return new;
  end if;
  for p in select * from proposals q where q.org_id = i.org_id and q.kind = i.brainstorm_kind and q.record_id = i.brainstorm_id and q.state = 'open' order by q.created_at loop
    perform board_take_proposal(new.board_id, p);
  end loop;
  return new;
end $$;
revoke execute on function board_about() from public, anon, authenticated;
drop trigger if exists board_about on board_sessions;
create trigger board_about after insert on board_sessions for each row execute function board_about();

-- Build your culture: the open proposals on behaviors and values, when asked.
create or replace function board_bring_proposals(b uuid)
returns int language plpgsql security definer set search_path = public as $$
declare x boards; p proposals; n int := 0;
begin
  x := board_lock(b);
  if not board_leads(b) then raise exception 'Only whoever leads brings in proposals.'; end if;
  if not board_culture(b) then raise exception 'Start from the record with Brainstorm this.'; end if;
  if board_off(x.org_id, x.system_id) is not null then raise exception '%', board_off(x.org_id, x.system_id); end if;
  for p in select * from proposals q where q.org_id = x.org_id and q.kind in ('behavior', 'value') and q.state = 'open' order by q.created_at loop
    n := n + board_take_proposal(b, p);
  end loop;
  if n > 0 then perform board_bump(b); end if;
  return n;
end $$;

-- Copying the last board keeps each note's link.
create or replace function board_bring(b uuid)
returns void language plpgsql security definer set search_path = public as $$
declare src uuid; c board_cards; nc uuid;
begin
  perform board_lock(b);
  if not board_leads(b) then raise exception 'Only whoever leads brings in the last board.'; end if;
  src := board_last(b);
  if src is null or exists (select 1 from board_notes where board_id = b) then return; end if;
  for c in select * from board_cards k where k.board_id = src order by (select min(seq) from board_notes n where n.card_id = k.id) loop
    insert into board_cards (board_id, title) values (b, c.title) returning id into nc;
    insert into board_notes (board_id, card_id, ritual_id, q, q_label, q_text, named, body, category, by_user, proposal_id)
    select b, nc, ritual_id, q, q_label, q_text, named, body, category, by_user, proposal_id from board_notes where card_id = c.id order by seq;
  end loop;
  update boards set areas = coalesce(areas, (select areas from boards where id = src)), seq = seq + 1 where id = b;
end $$;

-- What board_view doesn't say. Never which proposal a note came from: its
-- author is on the record, and the board may hide names.
create or replace function board_links(b uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare x boards; nm text;
begin
  if not coalesce(board_can(b), false) then raise exception 'You can''t open that board.'; end if;
  select * into x from boards where id = b;
  nm := board_record(x.org_id, x.about_kind, x.about_id);
  return json_build_object(
    'about', case when nm is not null then json_build_object('kind', x.about_kind, 'id', x.about_id, 'name', nm) end,
    'from', (select coalesce(json_agg(n.id), '[]') from board_notes n where n.board_id = b and n.proposal_id is not null),
    'sent', (select coalesce(json_agg(json_build_object('card', s.card_id, 'kind', s.kind, 'record', s.record_id, 'marked', s.marked)), '[]')
             from board_sends s where s.board_id = b));
end $$;

-- A note can have no author (Miles's), so these two, else as r11.13a's, compare
-- with "is distinct from": only whoever leads takes such a note off, and it is
-- nobody's own.
create or replace function board_remove(b uuid, p_note uuid)
returns void language plpgsql security definer set search_path = public as $$
declare n board_notes;
begin
  if (board_lock(b)).vote = 'open' then raise exception 'Voting is open, so cards stay put.'; end if;
  select * into n from board_notes where id = p_note and board_id = b;
  if n.id is null then return; end if;
  if n.by_user is distinct from auth.uid() and not board_leads(b) then raise exception 'Only your own note comes off.'; end if;
  perform board_reanchor(p_note, (select id from board_notes where card_id = n.card_id and id <> p_note order by seq limit 1));
  delete from board_notes where id = p_note;
  delete from board_cards c where c.id = n.card_id and not exists (select 1 from board_notes x where x.card_id = c.id);
  if found then update boards set pool = array_remove(pool, n.card_id) where id = b and pool is not null; end if;
  perform board_bump(b);
end $$;

create or replace function board_view(b uuid, p_ritual uuid default null)
returns json language plpgsql stable security definer set search_path = public as $$
declare x boards; o uuid;
begin
  if not coalesce(board_can(b), false) then raise exception 'You can''t open that board.'; end if;
  select * into x from boards where id = b;
  o := x.org_id;
  return json_build_object(
    'board', json_build_object('id', x.id, 'org_id', x.org_id, 'status', x.status, 'seq', x.seq, 'aim', x.aim, 'each', x.each, 'vote', x.vote,
       'round', x.round, 'pool', x.pool, 'thin', x.thin, 'fine', x.fine, 'areas', coalesce(x.areas, '[]'), 'culture', board_culture(b), 'shared', x.scope is not null),
    'lead', board_leads(b),
    'records', coalesce(can_lead(o), false),
    'movers', board_movers(b),
    'questions', case when p_ritual is null then '[]'::jsonb else board_questions(b, p_ritual) end,
    'last', board_leads(b) and x.status = 'open' and not exists (select 1 from board_notes where board_id = b) and board_last(b) is not null,
    'people', board_people(b),
    'notes', (select coalesce(json_agg(json_build_object('id', n.id, 'card', n.card_id, 'ritual', n.ritual_id, 'q', n.q, 'label', n.q_label, 'asked', n.q_text, 'body', n.body, 'category', n.category,
                  'by', case when n.by_user = auth.uid() or n.named then n.by_user end, 'mine', n.by_user is not distinct from auth.uid(), 'moved_by', n.moved_by) order by n.seq), '[]')
              from board_notes n where n.board_id = b),
    'cards', (select coalesce(json_agg(json_build_object('id', c.id, 'title', c.title, 'state', c.state, 'value', c.value_id, 'behavior', bh.id,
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

-- 3. Send as proposals -------------------------------------------------------

-- Only board_send sets a card link or says "from a brainstorm".
create or replace function proposals_before() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.short is null or btrim(new.short) = '' then
    new.short := left(btrim(split_part(btrim(new.body), E'\n', 1)), 90);
  end if;
  if auth.uid() is not null and nullif(current_setting('cp.via', true), '') is not null then new.via := current_setting('cp.via', true); end if;
  -- "miles" says Miles wrote it; nobody else may say so.
  if new.via = 'miles' and not new.from_miles then new.via := 'portal'; end if;
  if coalesce(current_setting('cp.board', true), '') <> 'on' then
    new.board_card_id := null;
    if new.via = 'brainstorm' then new.via := 'portal'; end if;
  end if;
  return new;
end $$;

-- As R11.8.1's; a batch from a board tells followers once, in board_send.
create or replace function notify_proposal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('cp.board', true), '') = 'on' then return new; end if;
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text)
  select new.org_id, f.user_id, 'activity', new.kind, new.record_id, new.user_id,
         case when new.type = 'new_value' then 'Proposed a new value: ' else 'Proposed: ' end || coalesce(new.short, '')
    from record_follows f
   where f.org_id = new.org_id and f.kind = new.kind and f.record_id = new.record_id and f.user_id <> new.user_id;
  return new;
end $$;

-- Chosen cards become proposals on a record. A proposal's author is the note's
-- only when every note on the card shows names, one person wrote them all, and
-- the card's title is empty or one of those notes (anyone moving cards types it);
-- otherwise it is the sender's, "from a brainstorm". A card that came from a
-- proposal there adds nothing: that proposal gets a line in its history.
create or replace function board_send(b uuid, p_cards uuid[], p_kind text default null, p_id uuid default null, p_new_value boolean default false)
returns json language plpgsql security definer set search_path = public as $$
declare x boards; o uuid; c board_cards; p proposals; k text; rid uuid; ty text; title text; text_ text;
  author uuid; own boolean; pid uuid; counts text; sent int := 0; marked int := 0;
begin
  x := board_lock(b, false);
  o := x.org_id;
  if not board_leads(b) then raise exception 'Only whoever leads sends proposals.'; end if;
  if board_off(o, x.system_id) is not null then raise exception '%', board_off(o, x.system_id); end if;
  k := coalesce(p_kind, x.about_kind);
  rid := case when p_kind is null then x.about_id else p_id end;
  if p_new_value then
    k := 'value';
    rid := coalesce(rid, (select id from values_ where org_id = o order by position, name limit 1));
    if rid is null then raise exception 'Add a first value in Name, then propose more.'; end if;
  end if;
  if board_culture(b) and k not in ('behavior', 'value') then raise exception 'This board sends to behaviors and values only.'; end if;
  if board_record(o, k, rid) is null then raise exception 'That record doesn''t take proposals.'; end if;
  ty := case when p_new_value then 'new_value' when k in ('item', 'theme', 'measure') then 'solution' else 'change' end;

  perform set_config('cp.board', 'on', true);
  for c in select * from board_cards where board_id = b and id = any (p_cards) and state = 'in'
            order by (select min(n.seq) from board_notes n where n.card_id = board_cards.id) loop
    if exists (select 1 from board_notes n join proposals q on q.id = n.proposal_id
                where n.card_id = c.id and q.org_id = o and q.state <> 'withdrawn'
                  and ((q.kind = k and q.record_id = rid) or (ty = 'new_value' and q.type = 'new_value'))) then
      counts := (select t.votes || ' votes from ' || t.people || ' people' from board_tally(b) t where t.card_id = c.id and t.people >= 3);
      for p in select distinct q.* from board_notes n join proposals q on q.id = n.proposal_id
                where n.card_id = c.id and q.org_id = o and q.state <> 'withdrawn'
                  and ((q.kind = k and q.record_id = rid) or (ty = 'new_value' and q.type = 'new_value'))
                  and not exists (select 1 from board_sends s where s.board_id = b and s.proposal_id = q.id and s.marked) loop
        insert into board_sends (board_id, card_id, kind, record_id, type, proposal_id, marked) values (b, c.id, p.kind, p.record_id, p.type, p.id, true);
        if p.kind = 'item' then
          insert into item_events (item_id, org_id, kind, from_val, to_val, via, by) values (p.record_id, o, 'brainstormed', counts, p.short, 'portal', auth.uid());
        else
          insert into record_events (org_id, kind, record_id, field, from_val, to_val, via, by) values (o, p.kind, p.record_id, 'brainstormed', counts, p.short, 'portal', auth.uid());
        end if;
        marked := marked + 1;
      end loop;
      continue;
    end if;
    continue when exists (select 1 from board_sends s where s.board_id = b and s.card_id = c.id and s.kind = k and s.record_id = rid and s.type = ty);

    title := coalesce(nullif(btrim(c.title), ''), (select body from board_notes where card_id = c.id order by seq limit 1));
    text_ := left(concat_ws(E'\n', title, (select string_agg(n.body, E'\n' order by n.seq) from board_notes n where n.card_id = c.id and n.body <> title)), 8000);
    select bool_and(n.named and n.by_user is not null) and count(distinct n.by_user) = 1, min(n.by_user::text)::uuid
      into own, author from board_notes n where n.card_id = c.id;
    -- A typed title is someone else's words, so it isn't put under the author's name.
    if nullif(btrim(c.title), '') is not null and not exists (select 1 from board_notes n where n.card_id = c.id and btrim(n.body) = btrim(c.title)) then
      own := false;
    end if;
    if not coalesce(own, false) or not exists (select 1 from memberships m where m.org_id = o and m.user_id = author) then
      own := false; author := auth.uid();
    end if;
    insert into proposals (org_id, kind, record_id, type, body, user_id, via, board_card_id)
    values (o, k, rid, ty, text_, author, case when own then 'portal' else 'brainstorm' end, c.id) returning id into pid;
    insert into board_sends (board_id, card_id, kind, record_id, type, proposal_id) values (b, c.id, k, rid, ty, pid);
    sent := sent + 1;
  end loop;
  perform set_config('cp.board', '', true);

  if sent > 0 then
    insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text)
    select o, f.user_id, 'activity', k, rid, auth.uid(), sent || case when sent = 1 then ' proposal' else ' proposals' end || ' from a brainstorm'
      from record_follows f where f.org_id = o and f.kind = k and f.record_id = rid and f.user_id <> auth.uid();
  end if;
  if sent + marked > 0 then perform board_bump(b); end if;
  return json_build_object('sent', sent, 'marked', marked);
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = any (array['board_bring_proposals', 'board_bring', 'board_remove', 'board_view', 'board_links', 'board_send']) loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
