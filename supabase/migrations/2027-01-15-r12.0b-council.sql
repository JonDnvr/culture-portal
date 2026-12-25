-- R12.0 part C: the council loop. Additive and safe to run twice.
-- What a Team Council says about progress, relevance and mood: one shared note
-- per session, theme (or none) and question. Row rules:
--   read: whoever can open the session;
--   write: anyone in it while it is live or open, and whoever leads it after.

-- No foreign key on theme_id: deleting a theme keeps what was said about it.
create table if not exists council_notes (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  iteration_id uuid not null references iterations(id) on delete cascade,
  theme_id     uuid,
  question     text not null check (question in ('progress', 'relevance', 'mood')),
  body         text not null default '' check (length(body) <= 4000),
  updated_by   uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at   timestamptz not null default now()
);
create unique index if not exists council_notes_one
  on council_notes (iteration_id, coalesce(theme_id, '00000000-0000-0000-0000-000000000000'::uuid), question);

-- May you write on this session's notes? Reading the session is checked apart,
-- by its own row rules.
create or replace function can_note_session(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select in_session(p_iteration) or exists (
    select 1 from iterations i where i.id = p_iteration and i.status is distinct from 'live' and i.status is distinct from 'open'
      and is_member(i.org_id) and can_lead_session(i.id));
$$;

alter table council_notes enable row level security;

-- The subqueries on iterations run as the person asking, under its row rules:
-- a session you can't open gives no notes and takes none.
drop policy if exists "see council notes" on council_notes;
create policy "see council notes" on council_notes for select
  using (exists (select 1 from iterations i where i.id = iteration_id));
drop policy if exists "add a council note" on council_notes;
create policy "add a council note" on council_notes for insert
  with check (updated_by = auth.uid() and can_note_session(iteration_id)
    and exists (select 1 from iterations i where i.id = iteration_id and i.org_id = council_notes.org_id)
    and (theme_id is null or exists (select 1 from themes t where t.id = theme_id and t.org_id = council_notes.org_id)));
drop policy if exists "change a council note" on council_notes;
create policy "change a council note" on council_notes for update
  using (can_note_session(iteration_id) and exists (select 1 from iterations i where i.id = iteration_id))
  with check (updated_by = auth.uid() and can_note_session(iteration_id)
    and exists (select 1 from iterations i where i.id = iteration_id and i.org_id = council_notes.org_id));

revoke all on council_notes from public, anon, authenticated;
grant select, insert on council_notes to authenticated;
-- What a note is about never changes, only what it says.
grant update (body, updated_by, updated_at) on council_notes to authenticated;

-- Save one note. p_was is what it said when the writer last saw it: if it says
-- something else now, nothing is written and the note comes back with
-- conflict true, so two people typing never erase each other unseen. Runs as
-- the person saving: the row rules above decide.
create or replace function save_council_note(p_iteration uuid, p_theme uuid, p_question text, p_body text, p_was text default '')
returns jsonb language plpgsql set search_path = public as $$
declare s record; n council_notes; txt text := coalesce(p_body, '');
begin
  select id, org_id into s from iterations where id = p_iteration;
  if not found then raise exception 'That session isn''t one you can open.'; end if;
  if not can_note_session(p_iteration) then
    raise exception 'Notes are written by the people in the session while it runs, and by whoever leads it afterwards.';
  end if;
  if p_question is null or p_question not in ('progress', 'relevance', 'mood') then raise exception 'No such question.'; end if;
  if length(txt) > 4000 then raise exception 'That note is too long: 4,000 characters at most.'; end if;

  select * into n from council_notes where iteration_id = p_iteration and theme_id is not distinct from p_theme and question = p_question for update;
  if not found then
    if btrim(txt) = '' then return jsonb_build_object('conflict', false, 'note', null); end if;
    if p_theme is not null and not exists (select 1 from themes t where t.id = p_theme and t.org_id = s.org_id) then
      raise exception 'That theme isn''t there any more.';
    end if;
    insert into council_notes (org_id, iteration_id, theme_id, question, body, updated_by, updated_at)
    values (s.org_id, p_iteration, p_theme, p_question, txt, auth.uid(), clock_timestamp())
    on conflict do nothing returning * into n;
    if found then return jsonb_build_object('conflict', false, 'note', to_jsonb(n)); end if;
    -- Someone else wrote the first word in the same moment.
    select * into n from council_notes where iteration_id = p_iteration and theme_id is not distinct from p_theme and question = p_question for update;
  end if;
  if n.body = txt then return jsonb_build_object('conflict', false, 'note', to_jsonb(n)); end if;
  if n.body is distinct from coalesce(p_was, '') then return jsonb_build_object('conflict', true, 'note', to_jsonb(n)); end if;
  update council_notes set body = txt, updated_by = auth.uid(), updated_at = clock_timestamp() where id = n.id returning * into n;
  return jsonb_build_object('conflict', false, 'note', to_jsonb(n));
end $$;

revoke execute on function can_note_session(uuid), save_council_note(uuid, uuid, text, text, text) from public, anon;
grant execute on function can_note_session(uuid), save_council_note(uuid, uuid, text, text, text) to authenticated;

-- Live for everyone in the room, as highlights are.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'council_notes') then
    alter publication supabase_realtime add table council_notes; end if;
end $$;
