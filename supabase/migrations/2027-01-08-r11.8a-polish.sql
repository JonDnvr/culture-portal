-- R11.8a Polish: a team's page takes the same thread as other records, and a
-- ritual, a system and a rhythm can each have an owner who is a real person.
-- Additive. Notices stay as they are; new posts are comments on the team.

-- ------------------------------------------------------------ teams as records

do $$
declare t text; c text;
begin
  foreach t in array array['record_comments', 'record_reactions', 'record_follows'] loop
    c := t || '_kind_check';
    execute format('alter table %I drop constraint if exists %I', t, c);
    execute format('alter table %I add constraint %I check (kind in (''item'', ''iteration'', ''story'', ''recognition'', ''award'', ''behavior'', ''ritual'', ''theme'', ''measure'', ''system'', ''rhythm'', ''team''))', t, c);
  end loop;
end $$;

-- Whether a named person (not the caller) may see a team: for who hears about its thread.
create or replace function team_visible_to(p_team uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from teams t join memberships m on m.org_id = t.org_id and m.user_id = p_user
                  where t.id = p_team and not coalesce(m.inactive, false)
                    and (not t.private or m.role in ('admin', 'champion', 'owner') or t.created_by = p_user
                         or exists (select 1 from team_members tm where tm.team_id = t.id and tm.user_id = p_user and tm.left_on is null)));
$$;
revoke all on function team_visible_to(uuid, uuid) from public, anon, authenticated;
grant execute on function team_visible_to(uuid, uuid) to service_role;

do $$
declare d text;
begin
  d := replace(pg_get_functiondef('record_org(text,uuid)'::regprocedure), E'\r', '');
  if position('''team''' in d) = 0 then
    d := replace(d, $x$    when 'rhythm' then (select org_id from rhythms where id = p_id)$x$,
      $x$    when 'rhythm' then (select org_id from rhythms where id = p_id)
    when 'team' then (select org_id from teams where id = p_id)$x$);
    if position('''team''' in d) = 0 then raise exception 'record_org patch did not apply'; end if;
    execute d;
  end if;

  d := replace(pg_get_functiondef('record_label(text,uuid)'::regprocedure), E'\r', '');
  if position('from teams tm where tm.id = p_id' in d) = 0 then
    d := replace(d, $x$  elsif p_kind = 'measure' then
    select jsonb_build_object('kind', 'measure'$x$, $x$  elsif p_kind = 'team' then
    select jsonb_build_object('kind', 'team', 'id', tm.id, 'title', tm.name, 'date', tm.created_at, 'archived', tm.archived, 'by', tm.created_by) into o from teams tm where tm.id = p_id;
  elsif p_kind = 'measure' then
    select jsonb_build_object('kind', 'measure'$x$);
    if position('from teams tm where tm.id = p_id' in d) = 0 then raise exception 'record_label patch did not apply'; end if;
    execute d;
  end if;

  d := replace(pg_get_functiondef('get_record(text,uuid)'::regprocedure), E'\r', '');
  if position('from teams x' in d) = 0 then
    d := replace(d, $x$  elsif p_kind = 'rhythm' then select to_jsonb(x) into r from rhythms x where x.id = p_id;$x$,
      $x$  elsif p_kind = 'rhythm' then select to_jsonb(x) into r from rhythms x where x.id = p_id;
  elsif p_kind = 'team' then select to_jsonb(x) into r from teams x where x.id = p_id;$x$);
    -- A rhythm's facilitator runs it; owning it is separate now.
    d := replace(d, $x$(r ->> 'facilitator_id')::uuid), 'role', 'owner')$x$, $x$(r ->> 'facilitator_id')::uuid), 'role', 'facilitator')$x$);
    d := replace(d, $x$  -- Ties shared by every kind$x$, $x$  if p_kind = 'team' then
    title := r ->> 'name'; at := (r ->> 'created_at')::timestamptz; body := r ->> 'purpose';
    status := case when (r ->> 'archived')::boolean then 'archived' end;
    if r ->> 'created_by' is not null then by_ := by_ || jsonb_build_object('id', r ->> 'created_by', 'name', member_name(org, (r ->> 'created_by')::uuid), 'role', 'added'); end if;
  end if;
  if p_kind in ('ritual', 'system', 'rhythm') and r ->> 'owner_id' is not null then
    by_ := jsonb_build_array(jsonb_build_object('id', r ->> 'owner_id', 'name', member_name(org, (r ->> 'owner_id')::uuid), 'role', 'owner')) || by_;
  end if;

  -- Ties shared by every kind$x$);
    if position('from teams x' in d) = 0 or position('''facilitator'')' in d) = 0 or position('''owner_id'' is not null then
    by_ := jsonb_build_array' in d) = 0 then raise exception 'get_record patch did not apply'; end if;
    execute d;
  end if;

  -- Counts say nothing about a team you cannot see.
  d := replace(pg_get_functiondef('record_counts(uuid)'::regprocedure), E'\r', '');
  if position('can_see_team' in d) = 0 then
    d := replace(d, $x$where not exists (select 1 from items it where it.id = ids.id and not can_see_item(it))$x$,
      $x$where not exists (select 1 from items it where it.id = ids.id and not can_see_item(it))
      and not exists (select 1 from teams tm where tm.id = ids.id and not can_see_team(tm.id))$x$);
    if position('can_see_team' in d) = 0 then raise exception 'record_counts patch did not apply'; end if;
    execute d;
  end if;

  -- Nobody hears about a private team's thread once they can't see the team.
  d := replace(pg_get_functiondef('notify_comment()'::regprocedure), E'\r', '');
  if position('team_visible_to' in d) = 0 then
    d := replace(d, $x$from record_comments c where c.id = new.parent_id and c.user_id <> new.user_id and c.user_id is not null;$x$,
      $x$from record_comments c where c.id = new.parent_id and c.user_id <> new.user_id and c.user_id is not null
       and (new.kind <> 'team' or team_visible_to(new.record_id, c.user_id));$x$);
    d := replace(d, $x$   where m.org_id = new.org_id and m.user_id <> new.user_id and coalesce(btrim(m.display_name), '') <> ''$x$,
      $x$   where m.org_id = new.org_id and m.user_id <> new.user_id and coalesce(btrim(m.display_name), '') <> ''
     and (new.kind <> 'team' or team_visible_to(new.record_id, m.user_id))$x$);
    d := replace(d, $x$   where f.org_id = new.org_id and f.kind = new.kind and f.record_id = new.record_id$x$,
      $x$   where f.org_id = new.org_id and f.kind = new.kind and f.record_id = new.record_id
     and (new.kind <> 'team' or team_visible_to(new.record_id, f.user_id))$x$);
    if (length(d) - length(replace(d, 'team_visible_to', ''))) / length('team_visible_to') <> 3 then raise exception 'notify_comment patch did not apply'; end if;
    execute d;
  end if;
end $$;

-- A reply by email arrives through the service role, so the rule is kept here too.
create or replace function team_comment_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'team' and not (case when new.user_id = auth.uid() then can_see_team(new.record_id) else team_visible_to(new.record_id, new.user_id) end) then
    raise exception 'Only people who can see this team can post on it.';
  end if;
  return new;
end $$;
drop trigger if exists team_comment_guard on record_comments;
create trigger team_comment_guard before insert on record_comments for each row execute function team_comment_guard();

-- The people on a team follow its thread, and stop when they leave it.
create or replace function team_follow() returns trigger
language plpgsql security definer set search_path = public as $$
declare gone boolean := tg_op = 'DELETE';
begin
  if not gone then gone := new.left_on is not null; end if;
  if gone then
    delete from record_follows where kind = 'team' and record_id = old.team_id and user_id = old.user_id;
    update notifications n set read_at = coalesce(n.read_at, now()), digested_at = coalesce(n.digested_at, now())
     where n.record_kind = 'team' and n.record_id = old.team_id and n.user_id = old.user_id
       and not team_visible_to(old.team_id, old.user_id);
    return null;
  end if;
  insert into record_follows (org_id, kind, record_id, user_id)
  select new.org_id, 'team', new.team_id, u.id from auth.users u where u.id = new.user_id on conflict do nothing;
  return null;
end $$;
drop trigger if exists team_follow on team_members;
create trigger team_follow after insert or delete or update of left_on on team_members for each row execute function team_follow();

insert into record_follows (org_id, kind, record_id, user_id)
select m.org_id, 'team', m.team_id, m.user_id from team_members m join auth.users u on u.id = m.user_id
 where m.left_on is null on conflict do nothing;

-- ------------------------------------------------------------ owners

alter table rituals add column if not exists owner_id uuid references auth.users (id) on delete set null;
alter table system_categories add column if not exists owner_id uuid references auth.users (id) on delete set null;
alter table rhythms add column if not exists owner_id uuid references auth.users (id) on delete set null;

-- An owner is someone in the organization. Owning gives no extra rights; they follow the record.
create or replace function record_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.owner_id is null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.owner_id is not distinct from old.owner_id then return new; end if;
  end if;
  if not exists (select 1 from memberships m where m.org_id = new.org_id and m.user_id = new.owner_id) then
    raise exception 'An owner has to be someone in this organization.';
  end if;
  insert into record_follows (org_id, kind, record_id, user_id) values (new.org_id, tg_argv[0], new.id, new.owner_id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists record_owner on rituals;
create trigger record_owner after insert or update of owner_id on rituals for each row execute function record_owner('ritual');
drop trigger if exists record_owner on system_categories;
create trigger record_owner after insert or update of owner_id on system_categories for each row execute function record_owner('system');
drop trigger if exists record_owner on rhythms;
create trigger record_owner after insert or update of owner_id on rhythms for each row execute function record_owner('rhythm');

-- Someone who leaves stops owning these; the role written on a ritual stays.
do $$
declare d text;
begin
  d := replace(pg_get_functiondef('leave_org(uuid,uuid)'::regprocedure), E'\r', '');
  if position('update rituals set owner_id' in d) = 0 then
    d := replace(d, $x$  update measures set owner_id = null where org_id = p_org and owner_id = p_user;$x$,
      $x$  update measures set owner_id = null where org_id = p_org and owner_id = p_user;
  update rituals set owner_id = null where org_id = p_org and owner_id = p_user;
  update system_categories set owner_id = null where org_id = p_org and owner_id = p_user;
  update rhythms set owner_id = null where org_id = p_org and owner_id = p_user;$x$);
    if position('update rituals set owner_id' in d) = 0 then raise exception 'leave_org patch did not apply'; end if;
    execute d;
  end if;
end $$;

notify pgrst, 'reload schema';
