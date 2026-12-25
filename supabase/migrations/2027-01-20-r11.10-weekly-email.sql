-- R11.10: the weekly email, its preview and settings, and team DRIs.
-- Additive, safe to run twice, and the old front end keeps working: it goes on
-- calling set_my_week_emails, and week_sends stays (unused from here on).

/* ------------------------------------------------------------ team DRI */

-- The directly responsible individual: a say in the team's weekly section,
-- and nothing else.
alter table teams add column if not exists dri_id uuid references auth.users (id) on delete set null;

-- Set only through set_team_dri. A signed-in client writing the column is refused.
create or replace function teams_guard_dri()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon')
     and ((tg_op = 'INSERT' and new.dri_id is not null) or (tg_op = 'UPDATE' and new.dri_id is distinct from old.dri_id)) then
    raise exception 'Choose the DRI from the team page.';
  end if;
  return new;
end $$;
drop trigger if exists teams_guard_dri on teams;
create trigger teams_guard_dri before insert or update on teams for each row execute function teams_guard_dri();

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check
  check (kind in ('mention', 'reply', 'activity', 'asked', 'idea_added', 'invite', 'final', 'dri', 'weekly', 'weekly_preview'));

/** A current, active member of the team, or nobody. */
create or replace function set_team_dri(p_team uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare t teams;
begin
  select * into t from teams where id = p_team;
  if t.id is null or not can_see_team(p_team) or not (on_team(p_team) or can_lead(t.org_id)) then
    raise exception 'Only someone on the team, a leader, the champion or an admin can choose its DRI.';
  end if;
  if p_user is not null and not exists (
       select 1 from team_members tm join memberships m on m.org_id = tm.org_id and m.user_id = tm.user_id
        where tm.team_id = p_team and tm.user_id = p_user and tm.left_on is null and not coalesce(m.inactive, false)) then
    raise exception 'The DRI has to be someone on the team now.';
  end if;
  if t.dri_id is not distinct from p_user then return; end if;
  update teams set dri_id = p_user where id = p_team;
  -- Told in their Inbox, never by email: marked digested so the digest leaves it alone.
  if p_user is not null and p_user <> auth.uid() then
    insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text, digested_at)
    values (t.org_id, p_user, 'dri', 'team', p_team, auth.uid(), 'You have a say in what the weekly email shares about this team.', now());
  end if;
end $$;
revoke execute on function set_team_dri(uuid, uuid) from public, anon;
grant execute on function set_team_dri(uuid, uuid) to authenticated, service_role;

-- Leaving the team, or becoming inactive, ends it.
create or replace function clear_dri_on_leave()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    update teams set dri_id = null where id = old.team_id and dri_id = old.user_id;
  elsif new.left_on is not null then
    update teams set dri_id = null where id = new.team_id and dri_id = new.user_id;
  end if;
  return null;
end $$;
revoke execute on function clear_dri_on_leave() from public, anon, authenticated;
drop trigger if exists team_members_clear_dri on team_members;
create trigger team_members_clear_dri after update or delete on team_members for each row execute function clear_dri_on_leave();

create or replace function clear_dri_on_inactive()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' or coalesce(new.inactive, false) then
    update teams set dri_id = null where org_id = old.org_id and dri_id = old.user_id;
  end if;
  return null;
end $$;
revoke execute on function clear_dri_on_inactive() from public, anon, authenticated;
drop trigger if exists memberships_clear_dri on memberships;
create trigger memberships_clear_dri after update of inactive or delete on memberships for each row execute function clear_dri_on_inactive();

/* ------------------------------------------------------------ settings */

alter table organizations add column if not exists weekly_enabled boolean not null default false;
alter table organizations add column if not exists weekly_day smallint not null default 1 check (weekly_day between 0 and 6);
alter table organizations add column if not exists weekly_time time not null default '07:30';
alter table organizations add column if not exists weekly_every text not null default 'week' check (weekly_every in ('week', '2weeks', 'month'));
alter table organizations add column if not exists weekly_anchor date;       -- the first date of a two-week cycle
alter table organizations add column if not exists weekly_since timestamptz; -- when it was switched on

alter table memberships add column if not exists weekly_off text[] not null default '{}';  -- topics turned off
alter table memberships add column if not exists weekly_teams boolean not null default true;
alter table memberships add column if not exists weekly_me boolean not null default true;

/** The first send date whose preview can still be drafted: the last weekday before it, at the send time. */
create or replace function weekly_first_date(p_day int, p_time time)
returns date language plpgsql stable security definer set search_path = public as $$
declare d date := portal_today(); p date;
begin
  loop
    if extract(dow from d)::int = p_day then
      p := d - 1;
      while extract(dow from p)::int in (0, 6) loop p := p - 1; end loop;
      if ((p + p_time) at time zone 'America/Denver') > now() then return d; end if;
    end if;
    d := d + 1;
  end loop;
end $$;
revoke execute on function weekly_first_date(int, time) from public, anon, authenticated;

-- One job per org, every day at its time (both UTC hours, as the rhythm job
-- does); the function decides whether today drafts or sends. It needs neither
-- rhythms, rhythm emails nor Execute.
create or replace function schedule_weekly_email(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o organizations; h int; m int; v_job text := 'weekly-email-' || p_org;
begin
  perform cron.unschedule(j.jobname) from cron.job j where j.jobname = v_job;
  select * into o from organizations where id = p_org;
  if o.id is null or not o.weekly_enabled then return; end if;
  h := extract(hour from o.weekly_time)::int;
  m := extract(minute from o.weekly_time)::int;
  perform cron.schedule(v_job, format('%s %s,%s * * *', m, (h + 6) % 24, (h + 7) % 24),
    format('select call_rhythm_emails(%L::jsonb)', jsonb_build_object('weekly', true, 'orgId', p_org)::text));
end $$;
revoke execute on function schedule_weekly_email(uuid) from public, anon, authenticated;

select schedule_weekly_email(id) from organizations where weekly_enabled;

create or replace function set_my_weekly(p_on boolean, p_off text[], p_teams boolean, p_me boolean)
returns void language sql security definer set search_path = public as $$
  update memberships set week_emails = coalesce(p_on, true),
         weekly_off = coalesce((select array_agg(x) from unnest(p_off) x where x in ('top3', 'behavior', 'teams', 'celebrate', 'decided', 'themes')), '{}'),
         weekly_teams = coalesce(p_teams, true), weekly_me = coalesce(p_me, true)
   where user_id = auth.uid();
$$;
revoke execute on function set_my_weekly(boolean, text[], boolean, boolean) from public, anon;
grant execute on function set_my_weekly(boolean, text[], boolean, boolean) to authenticated, service_role;

/* ------------------------------------------------------------ editions and issues */

-- What is planned for a date: one row for the organization (team_id null) and
-- one per team. Written by the edge function; people change it through weekly_edit.
create table if not exists weekly_editions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  on_date date not null,
  team_id uuid references teams (id) on delete cascade,
  lines jsonb not null default '[]',       -- in order: {id, topic, text, why, head, facts, sigs, teams, out}
  lead text,                               -- the line chosen to lead
  note text check (char_length(note) <= 300),
  offer text check (char_length(offer) <= 300),  -- a team's line for the organization part
  keep_out text[] not null default '{}',   -- a team's records its DRI keeps out of the organization part
  offers_used uuid[] not null default '{}',-- organization row: the teams whose offered line was taken
  held boolean not null default false,
  state text not null default 'draft' check (state in ('draft', 'sent')),
  period_from timestamptz not null,
  drafted_at timestamptz not null default now(),
  send_at timestamptz,
  told_at timestamptz,
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz
);
create unique index if not exists weekly_editions_org on weekly_editions (org_id, on_date) where team_id is null;
create unique index if not exists weekly_editions_team on weekly_editions (team_id, on_date) where team_id is not null;

create or replace function weekly_editions_send_at()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.send_at is null then
    select (new.on_date + o.weekly_time) at time zone 'America/Denver' into new.send_at from organizations o where o.id = new.org_id;
  end if;
  return new;
end $$;
revoke execute on function weekly_editions_send_at() from public, anon, authenticated;
drop trigger if exists weekly_editions_send_at on weekly_editions;
create trigger weekly_editions_send_at before insert on weekly_editions for each row execute function weekly_editions_send_at();

alter table weekly_editions enable row level security;
drop policy if exists "editors and DRIs read editions" on weekly_editions;
create policy "editors and DRIs read editions" on weekly_editions for select
  using (can_edit(org_id) or (team_id is not null and exists (select 1 from teams t where t.id = team_id and t.dri_id = auth.uid())));
revoke all on weekly_editions from anon;
revoke insert, update, delete, truncate on weekly_editions from authenticated;
grant select on weekly_editions to authenticated;
grant all on weekly_editions to service_role;

-- What one person received. Theirs alone to read; one a date, which also stops double sends.
create table if not exists weekly_issues (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  on_date date not null,
  subject text not null,
  content jsonb not null,
  email_wanted boolean not null default true,
  emailed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, user_id, on_date)
);
alter table weekly_issues enable row level security;
drop policy if exists "read my issues" on weekly_issues;
create policy "read my issues" on weekly_issues for select using (user_id = auth.uid() and is_member(org_id));
revoke all on weekly_issues from anon;
revoke insert, update, delete, truncate on weekly_issues from authenticated;
grant select on weekly_issues to authenticated;
grant all on weekly_issues to service_role;

/* ------------------------------------------------------------ changes to the schedule */

/**
 * The first send date after a change. A draft that still fits keeps its date;
 * otherwise it is the first one whose preview can still be seen. After a change
 * of time alone, a date nobody can be shown any more is stepped over.
 */
create or replace function weekly_anchor_after(o organizations, n organizations)
returns date language plpgsql stable security definer set search_path = public as $$
declare d date; today date := portal_today(); passed boolean;
begin
  if not o.weekly_enabled then return weekly_first_date(n.weekly_day, n.weekly_time); end if;
  if n.weekly_day is distinct from o.weekly_day or n.weekly_every is distinct from o.weekly_every then
    select min(e.on_date) into d from weekly_editions e
     where e.org_id = n.id and e.team_id is null and e.state = 'draft' and e.on_date >= today
       and extract(dow from e.on_date)::int = n.weekly_day and (n.weekly_every <> 'month' or extract(day from e.on_date) <= 7)
       and ((e.on_date + n.weekly_time) at time zone 'America/Denver') > now();
    return coalesce(d, weekly_first_date(n.weekly_day, n.weekly_time));
  end if;
  if n.weekly_time is distinct from o.weekly_time then
    -- Drafting happens the day before at the latest, at the send time.
    passed := ((today + n.weekly_time) at time zone 'America/Denver') <= now();
    d := case when passed then today + 1 else today end;
    if extract(dow from d)::int = n.weekly_day and d >= coalesce(o.weekly_anchor, d)
       and (n.weekly_every <> 'month' or extract(day from d) <= 7)
       and (n.weekly_every <> '2weeks' or (d - coalesce(o.weekly_anchor, d)) % 14 = 0)
       and not exists (select 1 from weekly_editions e where e.org_id = n.id and e.on_date = d and e.team_id is null) then
      return d + case when n.weekly_every = '2weeks' then 14 else 1 end;
    end if;
  end if;
  return o.weekly_anchor;
end $$;
revoke execute on function weekly_anchor_after(organizations, organizations) from public, anon, authenticated;

/** The unsent drafts that will never go under these settings. */
create or replace function weekly_dropped(n organizations)
returns setof weekly_editions language sql stable security definer set search_path = public as $$
  select e.* from weekly_editions e
   where e.org_id = n.id and e.state = 'draft'
     and (not n.weekly_enabled or (e.on_date >= portal_today() and not (
           extract(dow from e.on_date)::int = n.weekly_day
       and e.on_date >= coalesce(n.weekly_anchor, e.on_date)
       and (n.weekly_every <> 'month' or extract(day from e.on_date) <= 7)
       and (n.weekly_every <> '2weeks' or (e.on_date - coalesce(n.weekly_anchor, e.on_date)) % 14 = 0)
       and ((e.on_date + n.weekly_time) at time zone 'America/Denver') > now())));
$$;
revoke execute on function weekly_dropped(organizations) from public, anon, authenticated;

create or replace function organizations_weekly_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not new.weekly_enabled then
    new.weekly_since := null;
  elsif tg_op = 'INSERT' then
    new.weekly_since := now();
    new.weekly_anchor := weekly_first_date(new.weekly_day, new.weekly_time);
  else
    new.weekly_since := case when old.weekly_enabled then old.weekly_since else now() end;
    new.weekly_anchor := weekly_anchor_after(old, new);
  end if;
  return new;
end $$;
revoke execute on function organizations_weekly_stamp() from public, anon, authenticated;
drop trigger if exists organizations_weekly_stamp on organizations;
create trigger organizations_weekly_stamp before insert or update on organizations for each row execute function organizations_weekly_stamp();

-- Reschedules the job, removes drafts that will never go (and their unread
-- notices), and moves the rest to the new time. What was sent stays.
create or replace function organizations_weekly_job()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform cron.unschedule(j.jobname) from cron.job j where j.jobname = 'weekly-email-' || old.id;
    return old;
  end if;
  if new.weekly_enabled is distinct from old.weekly_enabled or new.weekly_time is distinct from old.weekly_time then
    perform schedule_weekly_email(new.id);
  end if;
  if new.weekly_enabled is distinct from old.weekly_enabled or new.weekly_time is distinct from old.weekly_time
     or new.weekly_day is distinct from old.weekly_day or new.weekly_every is distinct from old.weekly_every then
    with gone as (
      delete from weekly_editions x where x.id in (select d.id from weekly_dropped(new) d) returning x.id)
    delete from notifications n where n.kind = 'weekly_preview' and n.read_at is null and n.record_id in (select id from gone);
    update weekly_editions set send_at = (on_date + new.weekly_time) at time zone 'America/Denver'
     where org_id = new.id and state = 'draft' and on_date >= portal_today();
  end if;
  return new;
end $$;
revoke execute on function organizations_weekly_job() from public, anon, authenticated;
drop trigger if exists organizations_weekly_job on organizations;
create trigger organizations_weekly_job after update or delete on organizations for each row execute function organizations_weekly_job();

/** Before a change to the schedule: the drafts someone has edited that it would throw away, and who. */
create or replace function weekly_change_loses(p_org uuid, p_on boolean default null, p_day int default null, p_time time default null, p_every text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o organizations; n organizations; out jsonb;
begin
  if not can_edit(p_org) then return '[]'::jsonb; end if;
  select * into o from organizations where id = p_org;
  n := o;
  n.weekly_enabled := coalesce(p_on, o.weekly_enabled);
  n.weekly_day := coalesce(p_day, o.weekly_day);
  n.weekly_time := coalesce(p_time, o.weekly_time);
  n.weekly_every := coalesce(p_every, o.weekly_every);
  if n.weekly_enabled then n.weekly_anchor := weekly_anchor_after(o, n); end if;
  select coalesce(jsonb_agg(jsonb_build_object('on_date', x.on_date, 'names', x.names) order by x.on_date), '[]'::jsonb) into out
    from (select d.on_date, jsonb_agg(distinct coalesce(member_name(p_org, d.changed_by), 'Someone')) names
            from weekly_dropped(n) d where d.changed_by is not null group by d.on_date) x;
  return out;
end $$;
revoke execute on function weekly_change_loses(uuid, boolean, int, time, text) from public, anon;
grant execute on function weekly_change_loses(uuid, boolean, int, time, text) to authenticated, service_role;

-- The wording Miles gave someone's "Preview mine", kept an hour so the test
-- send doesn't pay for it again. No edition; only the edge function reads it.
create table if not exists weekly_previews (
  org_id uuid not null references organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  on_date date not null,
  editions jsonb not null,
  made_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
alter table weekly_previews enable row level security;
revoke all on weekly_previews from anon, authenticated;
grant all on weekly_previews to service_role;

/* ------------------------------------------------------------ the desk */

/** May this person change this edition: champions and admins any, a DRI their team's. */
create or replace function can_edit_edition(e weekly_editions)
returns boolean language sql stable security definer set search_path = public as $$
  select can_edit(e.org_id)
      or (e.team_id is not null and exists (select 1 from teams t where t.id = e.team_id and t.dri_id = auth.uid() and can_see_team(t.id)));
$$;
revoke execute on function can_edit_edition(weekly_editions) from public, anon;
grant execute on function can_edit_edition(weekly_editions) to authenticated, service_role;

/** The next issue's sections this person may change. A DRI also sees the organization lines that mention their team. */
create or replace function weekly_desk(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_date date; o weekly_editions; sections jsonb := '[]'; e record;
begin
  if not is_member(p_org) then return jsonb_build_object('sections', sections); end if;
  select min(on_date) into v_date from weekly_editions where org_id = p_org and state = 'draft' and on_date >= portal_today();
  if v_date is null then return jsonb_build_object('sections', sections); end if;
  select * into o from weekly_editions where org_id = p_org and on_date = v_date and team_id is null;

  if o.id is not null and can_edit(p_org) then
    sections := sections || jsonb_build_object('id', o.id, 'team_id', null, 'name', null, 'lines', o.lines, 'lead', o.lead, 'note', o.note,
      'held', o.held, 'send_at', o.send_at,
      'kept_out', coalesce((select jsonb_agg(distinct k) from weekly_editions x, unnest(x.keep_out) k
                             where x.org_id = p_org and x.on_date = v_date and x.team_id is not null), '[]'::jsonb),
      'offers', coalesce((select jsonb_agg(jsonb_build_object('team_id', x.team_id, 'team', t.name, 'text', x.offer, 'used', x.team_id = any (o.offers_used)) order by t.name)
                            from weekly_editions x join teams t on t.id = x.team_id
                           where x.org_id = p_org and x.on_date = v_date and x.offer is not null and not t.private and not t.archived), '[]'::jsonb));
  end if;

  for e in select x as ed, t.name, t.private, t.dri_id from weekly_editions x join teams t on t.id = x.team_id
            where x.org_id = p_org and x.on_date = v_date and not t.archived order by t.name loop
    if not can_edit_edition(e.ed) then continue; end if;
    sections := sections || jsonb_build_object('id', (e.ed).id, 'team_id', (e.ed).team_id, 'name', e.name, 'private', e.private,
      'lines', (e.ed).lines, 'lead', (e.ed).lead, 'note', (e.ed).note, 'held', (e.ed).held, 'send_at', (e.ed).send_at,
      'offer', (e.ed).offer, 'mine', e.dri_id = auth.uid(),
      'org_lines', case when e.private then '[]'::jsonb else coalesce((
         select jsonb_agg(jsonb_build_object('id', l ->> 'id', 'text', l ->> 'text', 'facts', l -> 'facts',
                  'kept', exists (select 1 from jsonb_array_elements_text(l -> 'facts') f where f = any ((e.ed).keep_out))))
           from jsonb_array_elements(o.lines) l
          where coalesce(l -> 'teams', '[]'::jsonb) ? (e.ed).team_id::text), '[]'::jsonb) end);
  end loop;
  return jsonb_build_object('on_date', v_date, 'send_at', o.send_at, 'sections', sections);
end $$;
revoke execute on function weekly_desk(uuid) from public, anon;
grant execute on function weekly_desk(uuid) to authenticated, service_role;

/**
 * One change to an edition, until it goes. p_op: up, down, out, back, lead,
 * unlead, note, hold, release, offer (a team's line for the organization part),
 * keep and unkeep (a team's records, out of the organization part), use and
 * unuse (the organization row takes a team's offered line).
 */
create or replace function weekly_edit(p_edition uuid, p_op text, p_arg text default null)
returns void language plpgsql security definer set search_path = public as $$
declare e weekly_editions; org_ed weekly_editions; i int; j int; n int; v_private boolean;
begin
  select * into e from weekly_editions where id = p_edition for update;
  if e.id is null or not can_edit_edition(e) then raise exception 'That section is not yours to change.'; end if;
  if e.state = 'sent' or e.send_at <= now() then raise exception 'It has gone, so it can''t be changed now.'; end if;
  if e.team_id is not null then select private into v_private from teams where id = e.team_id; end if;

  if p_op in ('up', 'down', 'out', 'back', 'lead') then
    select t.ord - 1 into i from jsonb_array_elements(e.lines) with ordinality t(l, ord) where t.l ->> 'id' = p_arg;
    if i is null then raise exception 'That line is not there any more.'; end if;
  end if;

  if p_op in ('up', 'down') then
    -- Swapped with the nearest line of the same topic, which is how the email groups them.
    n := jsonb_array_length(e.lines);
    j := i + case when p_op = 'up' then -1 else 1 end;
    while j >= 0 and j < n and e.lines -> j ->> 'topic' is distinct from e.lines -> i ->> 'topic' loop
      j := j + case when p_op = 'up' then -1 else 1 end;
    end loop;
    if j >= 0 and j < n then
      e.lines := jsonb_set(jsonb_set(e.lines, array[i::text], e.lines -> j), array[j::text], e.lines -> i);
    end if;
  elsif p_op in ('out', 'back') then
    e.lines := jsonb_set(e.lines, array[i::text, 'out'], to_jsonb(p_op = 'out'));
    if p_op = 'out' and e.lead = p_arg then e.lead := null; end if;
  elsif p_op = 'lead' then
    e.lead := p_arg;
    e.lines := jsonb_set(e.lines, array[i::text, 'out'], 'false');
  elsif p_op = 'unlead' then e.lead := null;
  elsif p_op in ('note', 'offer') then
    if char_length(btrim(coalesce(p_arg, ''))) > 300 then raise exception 'Keep it to 300 characters.'; end if;
    if p_op = 'note' then e.note := weekly_text(p_arg, 300);
    else
      if e.team_id is null or v_private then raise exception 'A private team''s news stays with the team.'; end if;
      e.offer := weekly_text(p_arg, 300);
    end if;
  elsif p_op in ('hold', 'release') then e.held := p_op = 'hold';
  elsif p_op in ('keep', 'unkeep') then
    if e.team_id is null then raise exception 'Leave the line out instead.'; end if;
    if p_op = 'keep' then
      select * into org_ed from weekly_editions where org_id = e.org_id and on_date = e.on_date and team_id is null;
      if not exists (select 1 from jsonb_array_elements(org_ed.lines) l, jsonb_array_elements_text(l -> 'facts') f
                      where f = p_arg and coalesce(l -> 'teams', '[]'::jsonb) ? e.team_id::text) then
        raise exception 'That is not something from this team.';
      end if;
      e.keep_out := array_append(array_remove(e.keep_out, p_arg), p_arg);
    else e.keep_out := array_remove(e.keep_out, p_arg);
    end if;
  elsif p_op in ('use', 'unuse') then
    if e.team_id is not null then raise exception 'Only the organization section takes an offered line.'; end if;
    if p_op = 'use' then e.offers_used := array_append(array_remove(e.offers_used, p_arg::uuid), p_arg::uuid);
    else e.offers_used := array_remove(e.offers_used, p_arg::uuid);
    end if;
  else raise exception 'Unknown change.';
  end if;

  update weekly_editions set lines = e.lines, lead = e.lead, note = e.note, offer = e.offer, keep_out = e.keep_out,
         offers_used = e.offers_used, held = e.held, changed_by = auth.uid(), changed_at = now() where id = e.id;
end $$;
revoke execute on function weekly_edit(uuid, text, text) from public, anon;
grant execute on function weekly_edit(uuid, text, text) to authenticated, service_role;

/* ------------------------------------------------------------ the facts */

-- Only what every member of the organization can already open: published, not
-- archived, not an example, organization level, nothing from a private team.
-- Never private items, one-to-ones, session answers, attendance, ratings,
-- survey or check results, concerns or votes.

create or replace function weekly_text(p text, p_max int default 280)
returns text language plpgsql immutable set search_path = public as $$
declare s text := replace(coalesce(p, ''), chr(13), ''); m text[]; pair text[];
begin
  s := regexp_replace(s, '</?[a-zA-Z][^>]*>|<!--[^>]*>', ' ', 'g');
  -- Line marks: code fences, rules, headings, quotes and list marks.
  s := regexp_replace(s, '(^|\n)[ \t]*```[a-zA-Z0-9]*', '\1', 'g');
  s := regexp_replace(s, '(^|\n)[ \t]*([-*_][ \t]*){3,}(?=\n|$)', '\1', 'g');
  s := regexp_replace(s, '(^|\n)[ \t]*(#{1,6}|>+)[ \t]+', '\1', 'g');
  s := regexp_replace(s, '(^|\n)[ \t]*([-*+]|[0-9]{1,2}[.)])[ \t]+(\[[ xX]\][ \t]+)?', '\1', 'g');
  -- Links and pictures keep their words.
  s := regexp_replace(s, '!?\[([^]]*)\]\([^)]*\)', '\1', 'g');
  s := regexp_replace(s, '`+([^`]*)`+', '\1', 'g');
  -- Emphasis. Two asterisks are never ordinary writing; a single one or an
  -- underscore goes only when it hugs words, so 5 * 3 and snake_case stay.
  s := regexp_replace(s, '\*{2,}|~~', '', 'g');
  s := regexp_replace(s, '(^|[^[:alnum:]_])__([^_[:space:]]([^_]*[^_[:space:]])?)__(?![[:alnum:]_])', '\1\2', 'g');
  s := regexp_replace(s, '(^|[^[:alnum:]*])\*([^*[:space:]]([^*]*[^*[:space:]])?)\*(?![[:alnum:]*])', '\1\2', 'g');
  s := regexp_replace(s, '(^|[^[:alnum:]_])_([^_[:space:]]([^_]*[^_[:space:]])?)_(?![[:alnum:]_])', '\1\2', 'g');
  s := regexp_replace(s, '\\([][\\`*_{}()#+.!>~-])', '\1', 'g');
  foreach pair slice 1 in array array[['&nbsp;', ' '], ['&lt;', '<'], ['&gt;', '>'], ['&quot;', '"'], ['&apos;', ''''], ['&mdash;', '—'], ['&ndash;', '–'],
                                      ['&hellip;', '…'], ['&rsquo;', '’'], ['&lsquo;', '‘'], ['&rdquo;', '”'], ['&ldquo;', '“']] loop
    s := replace(s, pair[1], pair[2]);
  end loop;
  for m in select regexp_matches(s, '&#([0-9]{2,6});', 'g') loop
    if m[1]::int between 32 and 1114111 and m[1]::int not between 55296 and 57343 then s := replace(s, '&#' || m[1] || ';', chr(m[1]::int)); end if;
  end loop;
  s := replace(replace(s, '&#x27;', ''''), '&amp;', '&');
  return nullif(left(btrim(regexp_replace(s, '\s+', ' ', 'g')), p_max), '');
end $$;
revoke execute on function weekly_text(text, int) from public, anon, authenticated;

create or replace function weekly_open_team(p_team uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_team is null or exists (select 1 from teams t where t.id = p_team and not t.private and not t.is_example);
$$;
revoke execute on function weekly_open_team(uuid) from public, anon, authenticated;

/** Published recognitions and awards, as facts. p_team narrows to one team's people and awards. */
create or replace function weekly_praise(p_org uuid, p_team uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.f order by x.at desc), '[]'::jsonb) from (
    select jsonb_build_object('id', 'recognition:' || r.id, 'kind', 'recognition', 'link', 'recognition:' || r.id,
             'title', weekly_text(r.title, 120), 'text', weekly_text(r.body),
             'for', coalesce(member_name(p_org, r.recipient_user_id), r.recipient), 'by', r.author_name,
             'behavior', (select b.title from behaviors b where b.id = r.behavior_id and not b.is_draft and not b.archived),
             'teams', (select coalesce(jsonb_agg(tm.team_id), '[]'::jsonb) from team_members tm where tm.org_id = p_org and tm.user_id = r.recipient_user_id and tm.left_on is null)) f,
           r.created_at at
      from recognitions r
     where r.org_id = p_org and not r.is_draft and not r.archived and not r.is_example and r.created_at > p_from and r.created_at <= p_to
       and (p_team is null or exists (select 1 from team_members tm where tm.team_id = p_team and tm.user_id = r.recipient_user_id and tm.left_on is null))
    union all
    select jsonb_build_object('id', 'award:' || g.id, 'kind', 'award', 'link', 'award:' || g.id,
             'title', a.name, 'text', weekly_text(g.citation),
             'for', coalesce((select t.name from teams t where t.id = g.team_id), member_name(p_org, g.recipient_user_id), g.recipient_name), 'by', g.granted_by_name,
             'teams', case when g.team_id is not null then jsonb_build_array(g.team_id)
                      else (select coalesce(jsonb_agg(tm.team_id), '[]'::jsonb) from team_members tm where tm.org_id = p_org and tm.user_id = g.recipient_user_id and tm.left_on is null) end),
           g.granted_at
      from award_grants g join award_types a on a.id = g.award_type_id
     where g.org_id = p_org and not g.is_draft and not g.archived and not g.is_example and g.granted_at > p_from and g.granted_at <= p_to
       and case when p_team is null then weekly_open_team(g.team_id) else g.team_id = p_team end
    order by 2 desc limit 12) x;
$$;
revoke execute on function weekly_praise(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;

/** Items that may be told: decisions, what a checked decision taught, solved issues and rocks done. */
create or replace function weekly_items(p_org uuid, p_team uuid, p_from timestamptz, p_to timestamptz, p_execute boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  with mine as (
    select i.* from items i
     where i.org_id = p_org and p_execute and not i.is_draft and not i.archived and not i.is_example
       and case when p_team is null then i.level = 'org' and weekly_open_team(i.team_id)
           else i.level in ('team', 'org') and i.team_id = p_team end),
  f as (
    select 'decision' k, i.id, i.title, null::text body, null::text result, i.owner_id, i.team_id, i.created_at at
      from mine i where i.kind = 'decision' and i.created_at > p_from and i.created_at <= p_to and i.check_result is null
    union all
    select 'lesson', i.id, i.title, i.check_note, i.check_result, i.owner_id, i.team_id, i.checked_at
      from mine i where i.kind = 'decision' and i.check_result is not null and i.checked_at > p_from and i.checked_at <= p_to
    union all
    select 'solved', i.id, i.title, null, null, i.owner_id, i.team_id, i.closed_at
      from mine i where i.kind = 'issue' and i.state = 'solved' and i.closed_at > p_from and i.closed_at <= p_to
    union all
    select 'rock', i.id, i.title, null, null, i.owner_id, i.team_id, i.closed_at
      from mine i where i.kind = 'rock' and i.state = 'done' and i.closed_at > p_from and i.closed_at <= p_to)
  select coalesce(jsonb_agg(jsonb_build_object('id', x.k || ':' || x.id, 'kind', x.k, 'link', 'item:' || x.id,
           'title', weekly_text(x.title, 160), 'text', weekly_text(x.body), 'result', x.result,
           'for', member_name(p_org, x.owner_id),
           'teams', case when x.team_id is null then '[]'::jsonb else jsonb_build_array(x.team_id) end) order by x.at desc), '[]'::jsonb)
    from (select * from f order by at desc limit 16) x;
$$;
revoke execute on function weekly_items(uuid, uuid, timestamptz, timestamptz, boolean) from public, anon, authenticated;

-- p_behavior: the behavior a drafted line was about, so a rotation since doesn't drop it.
create or replace function weekly_org_facts(p_org uuid, p_from timestamptz, p_to timestamptz, p_behavior uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o organizations; x boolean; out jsonb; more jsonb; b behaviors; idea record;
begin
  select * into o from organizations where id = p_org;
  x := coalesce(o.execute_enabled, false);
  out := weekly_praise(p_org, null, p_from, p_to) || weekly_items(p_org, null, p_from, p_to, x);

  select coalesce(jsonb_agg(jsonb_build_object('id', 'story:' || s.id, 'kind', 'story', 'link', 'story:' || s.id,
           'text', weekly_text(s.body), 'by', s.author_name, 'behavior', bh.title, 'teams', '[]'::jsonb) order by s.created_at desc), '[]'::jsonb) into more
    from (select * from stories where org_id = p_org and not is_draft and not archived and not is_example
             and created_at > p_from and created_at <= p_to order by created_at desc limit 6) s
    left join behaviors bh on bh.id = s.behavior_id and not bh.is_draft and not bh.archived;
  out := out || more;

  if x then
    select jsonb_agg(f) into more from (
      -- The organization's rocks as they stand, by this week's code.
      select jsonb_build_object('id', 'rocks:org', 'kind', 'rocks', 'numbers', jsonb_build_object(
               'on_track', count(*) filter (where status_code = 'G'), 'at_risk', count(*) filter (where status_code = 'Y'),
               'blocked', count(*) filter (where status_code = 'R'), 'open', count(*)), 'teams', '[]'::jsonb) f
        from items where org_id = p_org and kind = 'rock' and level = 'org' and state = 'open' and not is_draft and not archived and not is_example
         and weekly_open_team(team_id)
      having count(*) filter (where status_code is not null) > 0
      union all
      select jsonb_build_object('id', 'measure:' || m.id, 'kind', 'measure', 'link', 'measure:' || m.id, 'title', weekly_text(m.name, 120), 'unit', m.unit,
               'numbers', jsonb_build_object('value', v.value, 'previous', (select p.value from measure_values p where p.measure_id = m.id and p.week_ending < v.week_ending order by p.week_ending desc limit 1)),
               'teams', '[]'::jsonb)
        from measures m join lateral (select value, week_ending, entered_at from measure_values where measure_id = m.id order by week_ending desc limit 1) v on true
       where m.org_id = p_org and m.active and v.entered_at > p_from
      union all
      select jsonb_build_object('id', 'theme:' || t.id, 'kind', 'theme', 'link', 'theme:' || t.id, 'title', weekly_text(t.title, 120),
               'numbers', jsonb_build_object('done', count(*)), 'teams', '[]'::jsonb)
        from themes t join items i on i.theme_id = t.id and i.level = 'org' and not i.is_draft and not i.archived and not i.is_example
             and i.state in ('done', 'solved') and i.closed_at > p_from and i.closed_at <= p_to and weekly_open_team(i.team_id)
       where t.org_id = p_org and t.active and not t.is_example group by t.id, t.title) q;
    out := out || coalesce(more, '[]'::jsonb);
  end if;

  -- The behavior of the week, with its newest idea and a question to talk over.
  select * into b from behaviors where id = coalesce(p_behavior, o.weekly_behavior_id) and org_id = p_org and not archived and not is_draft and not is_example;
  if b.id is null and p_behavior is null then
    select * into b from behaviors where org_id = p_org and not archived and not is_draft and not is_example order by number limit 1;
  end if;
  if b.id is not null then
    select c.body, member_name(p_org, c.user_id) who into idea from record_comments c
     where c.org_id = p_org and c.kind = 'behavior' and c.record_id = b.id and c.part in ('tip', 'point') order by c.created_at desc limit 1;
    out := out || jsonb_build_object('id', 'behavior:' || b.id, 'kind', 'behavior', 'link', 'behavior:' || b.id, 'title', b.title,
      'question', weekly_text(coalesce(
         (select c.body from record_comments c where c.org_id = p_org and c.kind = 'behavior' and c.record_id = b.id and c.part = 'question' order by c.created_at desc limit 1),
         b.questions[1 + (extract(week from p_to)::int % greatest(1, cardinality(b.questions)))]), 200),
      'text', weekly_text(idea.body, 200), 'by', idea.who, 'teams', '[]'::jsonb);
  end if;
  return out;
end $$;
revoke execute on function weekly_org_facts(uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function weekly_org_facts(uuid, timestamptz, timestamptz, uuid) to service_role;

-- Only what every current member of the team can open: its team and
-- organization items, never private ones, and published praise for its people.
create or replace function weekly_team_facts(p_team uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t teams; x boolean; out jsonb; n record;
begin
  select * into t from teams where id = p_team;
  if t.id is null or t.archived or t.is_example then return '[]'::jsonb; end if;
  select coalesce(execute_enabled, false) into x from organizations where id = t.org_id;
  out := weekly_items(t.org_id, t.id, p_from, p_to, x) || weekly_praise(t.org_id, t.id, p_from, p_to);

  select count(*) filter (where kind = 'commitment' and state = 'done' and closed_at > p_from and closed_at <= p_to) done,
         count(*) filter (where x and kind = 'issue' and state = 'solved' and closed_at > p_from and closed_at <= p_to) solved,
         count(*) filter (where x and kind = 'rock' and state = 'open' and status_code = 'G') on_track,
         count(*) filter (where x and kind = 'rock' and state = 'open' and status_code = 'Y') at_risk,
         count(*) filter (where x and kind = 'rock' and state = 'open' and status_code = 'R') blocked into n
    from items where org_id = t.org_id and team_id = t.id and level in ('team', 'org') and not is_draft and not archived and not is_example;
  if n.done + n.solved + n.on_track + n.at_risk + n.blocked > 0 then
    out := out || jsonb_build_object('id', 'numbers:' || t.id, 'kind', 'numbers', 'link', 'team:' || t.id,
      'numbers', jsonb_build_object('done', n.done, 'solved', n.solved, 'on_track', n.on_track, 'at_risk', n.at_risk, 'blocked', n.blocked),
      'teams', jsonb_build_array(t.id));
  end if;
  return out;
end $$;
revoke execute on function weekly_team_facts(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function weekly_team_facts(uuid, timestamptz, timestamptz) to service_role;

/* ------------------------------------------------------------ the Inbox */

-- As R10.8's, with the weekly email's own title (it is not a record).
create or replace function inbox(p_org uuid, p_limit int default 60) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_org) then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  return jsonb_build_object(
    'unread', (select count(*) from notifications where user_id = auth.uid() and org_id = p_org and read_at is null and kind <> 'activity'),
    'items', coalesce((select jsonb_agg(q.x order by q.at desc) from (
      select jsonb_build_object('id', n.id, 'comment_id', n.comment_id, 'mine', n.actor_id = auth.uid(), 'kind', n.kind, 'record_kind', n.record_kind, 'record_id', n.record_id,
             'text', case when n.kind in ('weekly', 'weekly_preview') then null else n.text end, 'at', n.created_at,
             'part', c.part, 'read', n.read_at is not null, 'name', member_name(p_org, n.actor_id),
             'title', case when n.kind in ('weekly', 'weekly_preview') then n.text else record_label(n.record_kind, n.record_id) ->> 'title' end) x, n.created_at at
        from notifications n left join record_comments c on c.id = n.comment_id
       where n.user_id = auth.uid() and n.org_id = p_org order by n.created_at desc limit greatest(1, least(p_limit, 200))) q), '[]'::jsonb));
end $$;
revoke execute on function inbox(uuid, int) from public, anon;
grant execute on function inbox(uuid, int) to authenticated, service_role;

-- Miles writes the weekly email with the same model as the other jobs.
insert into ai_models (job, provider, model)
select 'weekly', provider, model from ai_models where job = 'brief'
on conflict (job) do nothing;

notify pgrst, 'reload schema';
