-- R8 Execute: themes, initiatives and outcomes, and the items that carry the
-- work (goals, rocks, issues, commitments, decisions), each with an owner,
-- visibility, history, and honoring decided on the server's clock.
-- Additive only.

-- ---------------------------------------------------------------- org settings

-- Each org names the item kinds, as it names behaviors: { "rock": ["Rock","Rocks"], ... }
alter table organizations add column if not exists item_labels jsonb not null default '{}'::jsonb;
-- Quarters follow the calendar unless an org's fiscal year starts in another month.
alter table organizations add column if not exists fiscal_year_start int not null default 1
  check (fiscal_year_start between 1 and 12);

-- The first day of the quarter that holds d, for this org's fiscal year.
create or replace function quarter_start(p_org uuid, d date)
returns date language sql stable set search_path = public as $$
  with f as (select coalesce((select fiscal_year_start from organizations where id = p_org), 1) as m)
  select (date_trunc('month', d)
          - make_interval(months => (((extract(month from d)::int - f.m) % 3 + 3) % 3)))::date
  from f;
$$;

-- ---------------------------------------------------------------- strategy

-- 3 to 7 org-wide destinations, about three years out.
create table if not exists themes (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  position    int not null default 0,
  title       text not null,
  description text,
  starts_on   date,
  ends_on     date,
  active      boolean not null default true,
  is_example  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists themes_org on themes (org_id, position);

-- What changes when a theme is carried out well.
create table if not exists outcomes (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  theme_id    uuid not null references themes(id) on delete cascade,
  position    int not null default 0,
  title       text not null,
  description text,
  is_example  boolean not null default false
);

-- A one-year effort that moves a theme. When a theme has none for the year,
-- its default initiative (is_default) stands in, so a rock always has a home.
create table if not exists initiatives (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  theme_id    uuid not null references themes(id) on delete cascade,
  year        int not null default extract(year from now())::int,
  title       text not null,
  description text,
  owner_id    uuid references auth.users(id) on delete set null,
  is_default  boolean not null default false,
  active      boolean not null default true,
  is_example  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists initiatives_theme on initiatives (theme_id, year);

-- Every theme gets its default initiative the moment it is made.
create or replace function add_default_initiative()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into initiatives (org_id, theme_id, title, is_default, is_example)
  values (new.org_id, new.id, new.title, true, new.is_example);
  return new;
end $$;
drop trigger if exists themes_default_initiative on themes;
create trigger themes_default_initiative after insert on themes
  for each row execute function add_default_initiative();

-- The default initiative keeps its theme's name.
create or replace function rename_default_initiative()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.title is distinct from old.title then
    update initiatives set title = new.title where theme_id = new.id and is_default;
  end if;
  return new;
end $$;
drop trigger if exists themes_rename_default on themes;
create trigger themes_rename_default after update on themes
  for each row execute function rename_default_initiative();

-- ---------------------------------------------------------------- items

create table if not exists items (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references organizations(id) on delete cascade,
  kind          text not null check (kind in ('goal','rock','issue','commitment','decision')),
  -- Who sees it: the whole org, a team, or the people on it.
  level         text not null default 'person' check (level in ('org','team','person')),
  team_id       uuid references teams(id) on delete set null,
  title         text not null,
  body          text,
  owner_id      uuid references auth.users(id) on delete set null,
  created_by    uuid references auth.users(id) on delete set null,
  requested_by  uuid references auth.users(id) on delete set null,
  theme_id      uuid references themes(id) on delete set null,
  initiative_id uuid references initiatives(id) on delete set null,
  parent_id     uuid references items(id) on delete set null,
  issue_type    text check (issue_type in ('blocker','idea','insight')),
  -- Goals step up: quarter -> year -> three_year.
  period_kind   text check (period_kind in ('quarter','year','three_year')),
  quarter_start date,
  measure_id    uuid references measures(id) on delete set null,
  target        text,
  done_means    text,
  -- open | on_track | off_track | done | cancelled | dropped | solved
  state         text not null default 'open',
  track         text check (track in ('on','off')),
  outcome       text,
  outcome_reason text,
  first_due_on  date,
  due_on        date,
  closed_at     timestamptz,
  priority      int,
  behavior_ids  uuid[] not null default '{}',
  source_iteration_id uuid references iterations(id) on delete set null,
  source        text not null default 'person' check (source in ('person','session','coach','import','email')),
  is_draft      boolean not null default false,
  is_example    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists items_org_kind on items (org_id, kind, state);
create index if not exists items_owner on items (owner_id, kind, state);
create index if not exists items_iteration on items (source_iteration_id);
create index if not exists items_parent on items (parent_id);

-- Every change, on the server's clock. Never edited.
create table if not exists item_events (
  id        uuid primary key default gen_random_uuid(),
  item_id   uuid not null references items(id) on delete cascade,
  org_id    uuid not null references organizations(id) on delete cascade,
  kind      text not null,          -- created | state | due | owner | title | body | track | coach_edit ...
  from_val  text,
  to_val    text,
  in_time   boolean,                -- for a moved or cancelled commitment
  note      text,
  via       text not null default 'portal',   -- portal | coach | email | import
  by        uuid references auth.users(id) on delete set null,
  at        timestamptz not null default now()
);
create index if not exists item_events_item on item_events (item_id, at);

-- ---------------------------------------------------------------- visibility

create or replace function my_team(p_org uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select team_id from memberships where org_id = p_org and user_id = auth.uid();
$$;

-- Org-level items: everyone. Team items: the whole team. Person items: the
-- owner, creator and requester, leaders on the owner's or creator's team, and
-- admins and the champion. Leaders on a team also see that team's items.
create or replace function can_see_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id) and (
    can_edit(i.org_id)
    or i.owner_id = auth.uid() or i.created_by = auth.uid() or i.requested_by = auth.uid()
    or (i.level = 'org' and not i.is_draft)
    or (i.level = 'team' and not i.is_draft and i.team_id is not null and i.team_id = my_team(i.org_id))
    or (can_lead(i.org_id) and my_team(i.org_id) is not null and exists (
          select 1 from memberships m
           where m.org_id = i.org_id and m.team_id = my_team(i.org_id)
             and m.user_id in (i.owner_id, i.created_by)))
    -- Earlier owners keep read access to what they held.
    or exists (select 1 from item_events e where e.item_id = i.id and e.kind = 'owner' and e.from_val = auth.uid()::text)
  );
$$;

create or replace function can_change_item(i items)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(i.org_id) and (
    can_edit(i.org_id)
    or i.owner_id = auth.uid() or i.created_by = auth.uid()
    or (i.kind = 'goal' and can_lead(i.org_id))
  );
$$;

-- ---------------------------------------------------------------- honoring

-- Commitments: honored if done, moved or cancelled before the date. Decided
-- here, on the server's clock, so an edit after the fact can't turn a miss
-- into a kept. Everything else gets its history written the same way.
create or replace function items_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare today date := portal_today(); moved_late boolean := false;
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    new.owner_id := coalesce(new.owner_id, new.created_by);
    if new.kind = 'commitment' and new.due_on is not null then
      new.first_due_on := new.due_on;
    end if;
    if new.kind = 'issue' and new.issue_type is null then new.issue_type := 'blocker'; end if;
    if new.kind = 'rock' and new.quarter_start is null then
      new.quarter_start := quarter_start(new.org_id, coalesce(new.due_on, today));
    end if;
    -- A rock links to an initiative; with only a theme, the theme's default stands in.
    if new.kind = 'rock' and new.initiative_id is null and new.theme_id is not null then
      select id into new.initiative_id from initiatives
       where theme_id = new.theme_id and is_default limit 1;
    end if;
    if new.initiative_id is not null and new.theme_id is null then
      select theme_id into new.theme_id from initiatives where id = new.initiative_id;
    end if;
    return new;
  end if;

  -- Fields nobody sets by hand.
  new.created_by := old.created_by;
  new.first_due_on := coalesce(old.first_due_on, new.first_due_on);
  if new.initiative_id is distinct from old.initiative_id and new.initiative_id is not null then
    select theme_id into new.theme_id from initiatives where id = new.initiative_id;
  end if;

  if new.state is distinct from old.state then
    if new.state in ('done','cancelled','dropped','solved') then
      new.closed_at := now();
      if new.kind = 'commitment' then
        -- A date moved after it had passed already broke it.
        moved_late := exists (select 1 from item_events e where e.item_id = old.id and e.kind = 'due' and e.in_time = false);
        new.outcome := case
          when moved_late and new.state = 'done' then 'late'
          when moved_late then 'missed'
          when new.state = 'done' and today <= coalesce(old.due_on, today) and old.due_on = old.first_due_on then 'kept'
          when new.state = 'done' and today <= coalesce(old.due_on, today) then 'kept_moved'
          when new.state = 'done' then 'late'
          when new.state = 'cancelled' and today <= coalesce(old.due_on, today) then 'cancelled_in_time'
          else 'missed' end;
      end if;
    elsif old.state in ('done','cancelled','dropped','solved') then
      new.closed_at := null;
      if new.kind = 'commitment' then new.outcome := null; end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists items_before on items;
create trigger items_before before insert or update on items
  for each row execute function items_before_write();

create or replace function items_after_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  via text := coalesce(nullif(current_setting('cp.via', true), ''), 'portal');
  today date := portal_today();
begin
  if tg_op = 'INSERT' then
    insert into item_events (item_id, org_id, kind, to_val, via, by)
    values (new.id, new.org_id, 'created', new.kind, case when new.source = 'coach' then 'coach' else via end, auth.uid());
    return new;
  end if;
  if new.state is distinct from old.state then
    insert into item_events (item_id, org_id, kind, from_val, to_val, in_time, via, by)
    values (new.id, new.org_id, 'state', old.state, new.state,
            case when new.kind = 'commitment' and new.state = 'cancelled' then today <= coalesce(old.due_on, today) end,
            via, auth.uid());
  end if;
  if new.due_on is distinct from old.due_on then
    insert into item_events (item_id, org_id, kind, from_val, to_val, in_time, via, by)
    values (new.id, new.org_id, 'due', old.due_on::text, new.due_on::text,
            old.due_on is null or today <= old.due_on, via, auth.uid());
  end if;
  if new.owner_id is distinct from old.owner_id then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'owner', old.owner_id::text, new.owner_id::text, via, auth.uid());
  end if;
  if new.track is distinct from old.track then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'track', old.track, new.track, via, auth.uid());
  end if;
  if new.title is distinct from old.title then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'title', old.title, new.title, via, auth.uid());
  end if;
  if new.body is distinct from old.body then
    insert into item_events (item_id, org_id, kind, via, by) values (new.id, new.org_id, 'body', via, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists items_after on items;
create trigger items_after after insert or update on items
  for each row execute function items_after_write();

-- A commitment is broken when it closes late or missed, or sits open past its date.
create or replace function commitment_broken(i items)
returns boolean language sql stable set search_path = public as $$
  select i.kind = 'commitment' and not i.is_draft and (
    i.outcome in ('late','missed')
    or (i.state not in ('done','cancelled') and i.due_on is not null and i.due_on < portal_today()));
$$;

-- Your follow-through: this quarter's counts and the Word Kept streak (whole
-- weeks since your last broken commitment, counted from the first one you made).
create or replace function my_follow_through(p_org uuid)
returns json language sql stable security definer set search_path = public as $$
  with mine as (
    select * from items i
     where i.org_id = p_org and i.owner_id = auth.uid() and i.kind = 'commitment' and not i.is_draft
  ),
  q as (select quarter_start(p_org, portal_today()) as start),
  quarter as (
    select m.* from mine m, q
     where coalesce(m.closed_at::date, m.due_on) >= q.start
       and (m.state in ('done','cancelled') or m.due_on < portal_today())
  ),
  last_broken as (
    select max(coalesce(case when m.outcome in ('late','missed') then m.first_due_on end,
                        case when m.state not in ('done','cancelled') then m.due_on end)) as d
      from mine m
     where m.outcome in ('late','missed')
        or (m.state not in ('done','cancelled') and m.due_on < portal_today())
  ),
  first_made as (select min(created_at)::date as d from mine)
  select json_build_object(
    'quarter_start', (select start from q),
    'closed', (select count(*) from quarter),
    'honored', (select count(*) from quarter where outcome in ('kept','kept_moved','cancelled_in_time')),
    'kept_first_date', (select count(*) from quarter where outcome = 'kept'),
    'moved_in_time', (select count(*) from quarter where outcome = 'kept_moved'),
    'cancelled_in_time', (select count(*) from quarter where outcome = 'cancelled_in_time'),
    'broken', (select count(*) from quarter
                where outcome in ('late','missed') or (state not in ('done','cancelled') and due_on < portal_today())),
    'last_broken_on', (select d from last_broken),
    'word_kept_weeks', case when (select d from first_made) is null then 0
      else ((portal_today() - greatest(coalesce((select d from last_broken), (select d from first_made)),
                                       (select d from first_made))) / 7) end,
    'open', (select count(*) from mine where state not in ('done','cancelled')),
    'overdue', (select count(*) from mine where state not in ('done','cancelled') and due_on < portal_today())
  )
  where is_member(p_org);
$$;

-- ---------------------------------------------------------------- policies

alter table themes      enable row level security;
alter table outcomes    enable row level security;
alter table initiatives enable row level security;
alter table items       enable row level security;
alter table item_events enable row level security;

-- Strategy is visible to everyone; admins and leaders edit it.
drop policy if exists "members read themes" on themes;
create policy "members read themes" on themes for select using (is_member(org_id));
drop policy if exists "leaders write themes" on themes;
create policy "leaders write themes" on themes for all using (can_lead(org_id)) with check (can_lead(org_id));
drop policy if exists "members read outcomes" on outcomes;
create policy "members read outcomes" on outcomes for select using (is_member(org_id));
drop policy if exists "leaders write outcomes" on outcomes;
create policy "leaders write outcomes" on outcomes for all using (can_lead(org_id)) with check (can_lead(org_id));
drop policy if exists "members read initiatives" on initiatives;
create policy "members read initiatives" on initiatives for select using (is_member(org_id));
drop policy if exists "leaders write initiatives" on initiatives;
create policy "leaders write initiatives" on initiatives for all using (can_lead(org_id)) with check (can_lead(org_id));

drop policy if exists "see items" on items;
create policy "see items" on items for select using (can_see_item(items));
drop policy if exists "members raise items" on items;
create policy "members raise items" on items for insert
  with check (is_member(org_id) and created_by = auth.uid() and (kind <> 'goal' or can_lead(org_id)));
drop policy if exists "owners change items" on items;
create policy "owners change items" on items for update using (can_change_item(items)) with check (is_member(org_id));
drop policy if exists "creators remove items" on items;
create policy "creators remove items" on items for delete using (can_edit(org_id) or created_by = auth.uid());

drop policy if exists "see item history" on item_events;
create policy "see item history" on item_events for select
  using (exists (select 1 from items i where i.id = item_id and can_see_item(i)));

grant select, insert, update, delete on themes, outcomes, initiatives, items to authenticated;
grant select on item_events to authenticated;
grant execute on function my_follow_through(uuid) to authenticated;
grant execute on function quarter_start(uuid, date) to authenticated;
grant execute on function can_see_item(items) to authenticated;
grant execute on function can_change_item(items) to authenticated;

-- ---------------------------------------------------------------- Miles edits

-- What Miles proposed in a reply, and what became of each: proposed, saved,
-- undone or declined. The change itself is made by the person, as themselves.
alter table coach_messages add column if not exists actions jsonb;
drop policy if exists "rate own coach messages" on coach_messages;
create policy "rate own coach messages" on coach_messages for update
  using (exists (select 1 from coach_threads t where t.id = thread_id and t.user_id = auth.uid()));

-- Behavior edits Miles helped make, kept so they can be undone and traced.
create table if not exists behavior_edits (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  behavior_id uuid not null references behaviors(id) on delete cascade,
  field       text not null,
  from_val    text,
  to_val      text,
  via         text not null default 'coach',
  by          uuid references auth.users(id) on delete set null,
  at          timestamptz not null default now()
);
alter table behavior_edits enable row level security;
drop policy if exists "editors read behavior edits" on behavior_edits;
create policy "editors read behavior edits" on behavior_edits for select using (can_edit(org_id));
drop policy if exists "editors log behavior edits" on behavior_edits;
create policy "editors log behavior edits" on behavior_edits for insert
  with check (can_edit(org_id) and by = auth.uid());
grant select, insert on behavior_edits to authenticated;

-- A draft session's items publish with it.
create or replace function publish_session_items()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.is_draft and not new.is_draft then
    update items set is_draft = false where source_iteration_id = new.id and is_draft;
  end if;
  return new;
end $$;
drop trigger if exists iterations_publish_items on iterations;
create trigger iterations_publish_items after update of is_draft on iterations
  for each row execute function publish_session_items();

-- A change Miles proposed and the person confirmed. It runs as the person,
-- under the same rules as any edit, and its history says it came by Miles.
create or replace function coach_update_item(p_id uuid, p_changes jsonb)
returns items language plpgsql security invoker set search_path = public as $$
declare r items;
begin
  perform set_config('cp.via', 'coach', true);
  update items set
    state      = case when p_changes ? 'state'    then p_changes->>'state'          else state end,
    due_on     = case when p_changes ? 'due_on'   then (p_changes->>'due_on')::date else due_on end,
    owner_id   = case when p_changes ? 'owner_id' then (p_changes->>'owner_id')::uuid else owner_id end,
    title      = case when p_changes ? 'title'    then p_changes->>'title'          else title end,
    body       = case when p_changes ? 'body'     then p_changes->>'body'           else body end,
    track      = case when p_changes ? 'track'    then nullif(p_changes->>'track', '') else track end,
    theme_id   = case when p_changes ? 'theme_id' then (p_changes->>'theme_id')::uuid else theme_id end,
    initiative_id = case when p_changes ? 'initiative_id' then (p_changes->>'initiative_id')::uuid else initiative_id end
  where id = p_id
  returning * into r;
  if r.id is null then raise exception 'You can''t change that item.'; end if;
  return r;
end $$;
grant execute on function coach_update_item(uuid, jsonb) to authenticated;
