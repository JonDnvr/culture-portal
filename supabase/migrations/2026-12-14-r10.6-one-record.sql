-- R10.6 One layout for every record. Every kind (item, run, story,
-- recognition, award) gets the same comments and history, the same edges
-- (by, for, tied to, led from, led to), and one get_record(kind, id) that
-- returns the same shape for all of them.

-- What led to a story, a recognition or an award: a run, a recognition, an award.
alter table stories add column if not exists from_kind text, add column if not exists from_id uuid;
alter table recognitions add column if not exists from_kind text, add column if not exists from_id uuid;
alter table award_grants add column if not exists from_kind text, add column if not exists from_id uuid;
create index if not exists stories_from on stories (from_id) where from_id is not null;
create index if not exists recognitions_from on recognitions (from_id) where from_id is not null;
create index if not exists award_grants_from on award_grants (from_id) where from_id is not null;

create table if not exists record_comments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null check (kind in ('item', 'iteration', 'story', 'recognition', 'award')),
  record_id uuid not null,
  user_id uuid not null default auth.uid(),
  body text not null check (length(btrim(body)) between 1 and 8000),
  via text not null default 'portal',
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index if not exists record_comments_on on record_comments (kind, record_id, created_at);

create table if not exists record_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null,
  record_id uuid not null,
  field text not null,
  from_val text,
  to_val text,
  via text not null default 'portal',
  by uuid,
  at timestamptz not null default now()
);
create index if not exists record_events_on on record_events (kind, record_id, at desc);

-- Whether the caller can see a record (each table's own rules apply), and its org.
create or replace function record_org(p_kind text, p_id uuid) returns uuid
language sql stable security invoker set search_path = public as $$
  select case p_kind
    when 'item' then (select org_id from items where id = p_id)
    when 'iteration' then (select org_id from iterations where id = p_id)
    when 'story' then (select org_id from stories where id = p_id)
    when 'recognition' then (select org_id from recognitions where id = p_id)
    when 'award' then (select org_id from award_grants where id = p_id)
  end $$;

alter table record_comments enable row level security;
drop policy if exists "see comments" on record_comments;
create policy "see comments" on record_comments for select using (is_member(org_id) and record_org(kind, record_id) = org_id);
drop policy if exists "add comments" on record_comments;
create policy "add comments" on record_comments for insert
  with check (user_id = auth.uid() and via = 'portal' and is_member(org_id) and record_org(kind, record_id) = org_id);
drop policy if exists "edit own comments" on record_comments;
create policy "edit own comments" on record_comments for update using (user_id = auth.uid()) with check (user_id = auth.uid() and via = 'portal');
drop policy if exists "delete comments" on record_comments;
create policy "delete comments" on record_comments for delete using (user_id = auth.uid() or can_edit(org_id));

alter table record_events enable row level security;
drop policy if exists "see record history" on record_events;
create policy "see record history" on record_events for select using (is_member(org_id) and record_org(kind, record_id) = org_id);

-- A comment from Miles (an ai-coach write) says so.
create or replace function record_comment_via() returns trigger
language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and nullif(current_setting('cp.via', true), '') is not null then new.via := current_setting('cp.via', true); end if;
  if tg_op = 'UPDATE' then new.edited_at := now(); new.created_at := old.created_at; end if;
  return new;
end $$;
drop trigger if exists record_comment_via on record_comments;
create trigger record_comment_via before insert or update of body on record_comments for each row execute function record_comment_via();

-- Everyone on the thread hears about a new comment, and can answer by replying.
create or replace function record_comment_notice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform call_rhythm_emails(jsonb_build_object('commentNotice', new.id));
  return new;
end $$;
drop trigger if exists record_comment_notice on record_comments;
create trigger record_comment_notice after insert on record_comments for each row execute function record_comment_notice();

-- History for every kind but items (item_events has theirs). Field lists come
-- from each trigger. A person's edits to one field within ten minutes are one
-- change; long text keeps only the earlier version.
create or replace function log_record_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k text := tg_argv[0];
  v text := coalesce(nullif(current_setting('cp.via', true), ''), 'portal');
  o jsonb; n jsonb; f text; i int; last_id uuid; long boolean;
begin
  if tg_op = 'INSERT' then
    insert into record_events (org_id, kind, record_id, field, via, by) values (new.org_id, k, new.id, 'created', v, auth.uid());
    return new;
  end if;
  o := to_jsonb(old); n := to_jsonb(new);
  for i in 1 .. tg_nargs - 1 loop
    f := tg_argv[i];
    continue when (o -> f) is not distinct from (n -> f);
    continue when k = 'iteration' and f = 'notes' and n ->> 'status' = 'live';
    long := f in ('body', 'notes', 'citation');
    select id into last_id from record_events
     where kind = k and record_id = new.id and field = f and by is not distinct from auth.uid() and at > now() - interval '10 minutes'
     order by at desc limit 1;
    if last_id is not null then
      update record_events set to_val = case when long then null else n ->> f end, at = now() where id = last_id;
      delete from record_events where id = last_id and not long and from_val is not distinct from n ->> f;
    else
      insert into record_events (org_id, kind, record_id, field, from_val, to_val, via, by)
      values (new.org_id, k, new.id, f, o ->> f, case when long then null else n ->> f end, v, auth.uid());
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists log_story on stories;
create trigger log_story after insert or update on stories for each row
  execute function log_record_event('story', 'body', 'behavior_id', 'tie', 'value_id', 'theme_id', 'is_draft', 'archived');
drop trigger if exists log_recognition on recognitions;
create trigger log_recognition after insert or update on recognitions for each row
  execute function log_record_event('recognition', 'body', 'title', 'recipient', 'behavior_id', 'is_draft', 'archived');
drop trigger if exists log_award on award_grants;
create trigger log_award after insert or update on award_grants for each row
  execute function log_record_event('award', 'citation', 'award_type_id', 'recipient_user_id', 'team_id', 'is_draft', 'archived');
drop trigger if exists log_iteration on iterations;
create trigger log_iteration after insert or update on iterations for each row
  execute function log_record_event('iteration', 'notes', 'held_at', 'status', 'is_draft', 'archived');

-- One history for every kind: items' own events and everyone else's.
create or replace view record_history with (security_invoker = true) as
  select e.id, e.org_id, 'item'::text as kind, e.item_id as record_id, e.kind as field, e.from_val, e.to_val, e.via, e.by, e.at, e.change_id
    from item_events e
  union all
  select r.id, r.org_id, r.kind, r.record_id, r.field, r.from_val, r.to_val, r.via, r.by, r.at, null
    from record_events r;
grant select on record_history to authenticated;

create or replace function member_name(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(m.display_name, m.email) from memberships m where m.org_id = p_org and m.user_id = p_user and is_member(p_org) $$;

-- A record's one-line label: what lists, Related and the tied-to lists show.
create or replace function record_label(p_kind text, p_id uuid) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare o jsonb;
begin
  if p_kind = 'item' then
    select jsonb_build_object('kind', 'item', 'id', i.id, 'sub', i.kind, 'title', i.title, 'state', i.state, 'date', i.created_at, 'archived', i.archived, 'by', i.owner_id, 'draft', i.is_draft)
      into o from items i where i.id = p_id;
  elsif p_kind = 'iteration' then
    select jsonb_build_object('kind', 'iteration', 'id', t.id, 'title', coalesce(sc.name, ru.name, 'Session'), 'state', t.status, 'date', t.held_at, 'archived', t.archived, 'by', coalesce(t.run_by, t.recorded_by), 'draft', t.is_draft)
      into o from iterations t left join system_categories sc on sc.id = t.system_category_id left join rituals ru on ru.id = t.ritual_id where t.id = p_id;
  elsif p_kind = 'story' then
    select jsonb_build_object('kind', 'story', 'id', s.id, 'title', left(btrim(regexp_replace(regexp_replace(coalesce(s.body, ''), '<[^>]+>', ' ', 'g'), '\s+', ' ', 'g')), 90), 'date', s.created_at, 'archived', s.archived, 'by', s.author_id, 'draft', s.is_draft)
      into o from stories s where s.id = p_id;
  elsif p_kind = 'recognition' then
    select jsonb_build_object('kind', 'recognition', 'id', x.id, 'title', coalesce(nullif(x.title, ''), x.recipient), 'for', x.recipient, 'date', x.created_at, 'archived', x.archived, 'by', x.author_id, 'draft', x.is_draft)
      into o from recognitions x where x.id = p_id;
  elsif p_kind = 'award' then
    select jsonb_build_object('kind', 'award', 'id', g.id, 'title', aw.name, 'for', coalesce(g.recipient_name, tm.name), 'date', g.granted_at, 'archived', g.archived, 'by', g.granted_by, 'draft', g.is_draft)
      into o from award_grants g left join award_types aw on aw.id = g.award_type_id left join teams tm on tm.id = g.team_id where g.id = p_id;
  end if;
  return o;
end $$;

/*
 * One record, the same shape for every kind:
 *   kind, id, org_id, title, status, date, body,
 *   by [{ id, name, role }], for [{ kind: person|team|org, id, name, role }],
 *   ties [{ kind: behavior|value|theme|rock|measure|team|purpose|vision, id, name }],
 *   led_from [label], led_to [label], comments [...], history [...].
 * Each table's own rules decide what the caller sees.
 */
create or replace function get_record(p_kind text, p_id uuid) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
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
  elsif p_kind = 'award' then
    title := coalesce((select name from award_types where id = (r ->> 'award_type_id')::uuid), 'Award'); at := (r ->> 'granted_at')::timestamptz; body := r ->> 'citation';
    status := case when (r ->> 'is_draft')::boolean then 'draft' end;
    by_ := by_ || jsonb_build_object('id', r ->> 'granted_by', 'name', coalesce(member_name(org, (r ->> 'granted_by')::uuid), r ->> 'granted_by_name'), 'role', 'gave');
    if r ->> 'recipient_user_id' is not null or r ->> 'recipient_name' is not null then
      for_ := for_ || jsonb_build_object('kind', 'person', 'id', r ->> 'recipient_user_id', 'name', coalesce(member_name(org, (r ->> 'recipient_user_id')::uuid), r ->> 'recipient_name'), 'role', 'awarded'); end if;
    vids := array(select value_id from award_type_values where award_type_id = (r ->> 'award_type_id')::uuid);
    if r ->> 'from_id' is not null then from_ := coalesce((select jsonb_agg(l) from (select record_label(r ->> 'from_kind', (r ->> 'from_id')::uuid) l) z where l is not null), '[]'); end if;
    select coalesce(jsonb_agg(l order by l ->> 'date'), '[]') into to_ from (select record_label('story', s.id) l from stories s where s.from_id = p_id) z where l is not null;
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
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'user_id', c.user_id, 'name', member_name(org, c.user_id), 'body', c.body, 'via', c.via, 'at', c.created_at, 'edited_at', c.edited_at) order by c.created_at)
      from record_comments c where c.kind = p_kind and c.record_id = p_id), '[]'),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'field', h.field, 'from_val', h.from_val, 'to_val', h.to_val, 'via', h.via, 'by', h.by, 'name', member_name(org, h.by), 'at', h.at, 'change_id', h.change_id) order by h.at desc)
      from (select * from record_history where kind = p_kind and record_id = p_id order by at desc limit 100) h), '[]'));
end $$;
grant execute on function get_record(text, uuid) to authenticated;

-- Everything tied to a behavior, value, theme, team, rock or measure: what a tie chip opens.
create or replace function records_tied(p_kind text, p_id uuid) returns jsonb
language sql stable security invoker set search_path = public as $$
  with b as (
    select p_id as id where p_kind = 'behavior'
    union select behavior_id from behavior_values where p_kind = 'value' and value_id = p_id
  ), bs as (select coalesce(array_agg(id), '{}') ids from b),
  hits (kind, id) as (
    select 'story', s.id from stories s, bs where s.behavior_id = any(bs.ids) or (p_kind = 'value' and s.value_id = p_id) or (p_kind = 'theme' and s.theme_id = p_id)
    union all select 'recognition', x.id from recognitions x, bs where x.behavior_id = any(bs.ids)
    union all select 'item', i.id from items i, bs where i.behavior_ids && bs.ids or (p_kind = 'team' and i.team_id = p_id) or (p_kind = 'theme' and i.theme_id = p_id)
      or (p_kind = 'measure' and i.measure_id = p_id) or (p_kind = 'rock' and i.parent_id = p_id)
    union all select 'iteration', t.id from iterations t, bs where t.parent_id is null and t.status is distinct from 'live'
      and (t.behavior_ids && bs.ids or (p_kind = 'team' and (t.team_id = p_id or p_id = any(t.practiced_team_ids)))
        or (p_kind = 'theme' and t.about_theme_id = p_id) or (p_kind = 'measure' and t.about_measure_id = p_id) or (p_kind = 'rock' and t.about_item_id = p_id))
    union all select 'award', g.id from award_grants g where (p_kind = 'team' and g.team_id = p_id)
      or (p_kind = 'value' and g.award_type_id in (select award_type_id from award_type_values where value_id = p_id))
  )
  select coalesce(jsonb_agg(l order by l ->> 'date' desc), '[]') from (
    select record_label(kind, id) l from hits
  ) z where l is not null and not coalesce((l ->> 'archived')::boolean, false) and not coalesce((l ->> 'draft')::boolean, false)
$$;
grant execute on function records_tied(text, uuid) to authenticated;
