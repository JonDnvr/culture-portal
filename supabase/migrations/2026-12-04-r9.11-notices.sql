-- R9.11 Team pages and notices. A notice is an item of a new kind, posted to
-- a team by anyone on it: a title, formatted text, and files. Each person's
-- reading is kept, so the page can say "read by 4 of 6" and the name badge
-- can count what you haven't read. One notice can be pinned above the rest.
-- Archiving a team hands its open items on in one step.

alter table items drop constraint if exists items_kind_check;
alter table items add constraint items_kind_check
  check (kind in ('goal','rock','issue','commitment','decision','notice'));
alter table items add column if not exists pinned_at timestamptz;

-- A notice goes to a team, from someone on it (or an admin).
create or replace function items_notice_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'notice' then
    if new.team_id is null then raise exception 'A notice goes to a team.'; end if;
    new.level := 'team';
    new.owner_id := coalesce(new.owner_id, new.created_by, auth.uid());
    if tg_op = 'INSERT' and auth.uid() is not null and not (on_team(new.team_id) or can_edit(new.org_id)) then
      raise exception 'Only people on the team can post a notice to it.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists items_notice_guard on items;
create trigger items_notice_guard before insert or update on items for each row execute function items_notice_guard();

-- ------------------------------------------------------------ files on items

create table if not exists item_attachments (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references items(id) on delete cascade,
  storage_path text not null,          -- bucket story-media: {org_id}/notices/{item_id}/{file}
  file_name    text not null,
  mime_type    text,
  byte_size    bigint,
  kind         text check (kind in ('image','video','file')) default 'file',
  created_at   timestamptz not null default now()
);
create index if not exists item_attachments_item on item_attachments (item_id);
alter table item_attachments enable row level security;
drop policy if exists "see item files" on item_attachments;
create policy "see item files" on item_attachments for select
  using (exists (select 1 from items i where i.id = item_id));          -- items' own rules decide
drop policy if exists "change item files" on item_attachments;
create policy "change item files" on item_attachments for all
  using (exists (select 1 from items i where i.id = item_id and can_change_item(i)))
  with check (exists (select 1 from items i where i.id = item_id and can_change_item(i)));

-- ------------------------------------------------------------ who has read a notice

create table if not exists notice_reads (
  item_id  uuid not null references items(id) on delete cascade,
  user_id  uuid not null references auth.users(id) on delete cascade,
  read_at  timestamptz not null default now(),
  primary key (item_id, user_id)
);
alter table notice_reads enable row level security;
drop policy if exists "see notice reads" on notice_reads;
create policy "see notice reads" on notice_reads for select
  using (exists (select 1 from items i where i.id = item_id));
drop policy if exists "mark read" on notice_reads;
create policy "mark read" on notice_reads for insert
  with check (user_id = auth.uid() and exists (select 1 from items i where i.id = item_id and i.kind = 'notice'));

-- ------------------------------------------------------------ archiving a team

-- Whoever started a team, or an admin, archives it. Its open items (notices
-- aside) go to the org, to another team, or stay where they are.
create or replace function archive_team(p_team uuid, p_move text default 'keep', p_to uuid default null)
returns int language plpgsql security definer set search_path = public as $$
declare t teams; n int := 0;
begin
  select * into t from teams where id = p_team;
  if not found then raise exception 'No such team.'; end if;
  if not (can_edit(t.org_id) or t.created_by = auth.uid()) then
    raise exception 'Only whoever started the team, or an admin, can archive it.';
  end if;
  if p_move = 'org' then
    update items set level = 'org', team_id = null
     where team_id = p_team and kind <> 'notice' and state not in ('done','cancelled','dropped','solved','carried') and not archived;
    get diagnostics n = row_count;
  elsif p_move = 'team' then
    if p_to is null or not exists (select 1 from teams x where x.id = p_to and x.org_id = t.org_id and not x.archived) then
      raise exception 'Pick the team the items go to.';
    end if;
    update items set team_id = p_to
     where team_id = p_team and kind <> 'notice' and state not in ('done','cancelled','dropped','solved','carried') and not archived;
    get diagnostics n = row_count;
  end if;
  update teams set archived = true, archived_at = now() where id = p_team;
  return n;
end $$;
grant execute on function archive_team(uuid, text, uuid) to authenticated;
