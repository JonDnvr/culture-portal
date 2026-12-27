-- R11.19: the campaign's landing pages. A team survey can be carried into the portal its owner is about to start,
-- and new organizations start with the 6C tags off. Existing organizations are not changed.

alter table organizations alter column show_categories set default false;

/** When its owner asked to build a culture from this survey, before they had an organization. */
alter table check_surveys add column if not exists carry_at timestamptz;

create or replace function check_carry(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin
  if s.kind <> 'team' then raise exception 'A leader check stays private. It can''t be shared with a team.'; end if;
  if s.org_id is null then update check_surveys set carry_at = now() where id = s.id; end if;
end $$;

/**
 * Attaches the caller's carried surveys to an organization they champion, if it was made after they asked. Once: the
 * mark is cleared. Results still show only after 3 answers (team_checks).
 */
create or replace function check_claim(p_org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare made timestamptz; t uuid; n int;
begin
  select o.created_at into made from organizations o join memberships m on m.org_id = o.id
   where o.id = p_org and m.user_id = auth.uid() and m.role = 'champion';
  if made is null or not exists (select 1 from check_surveys
     where owner_id = auth.uid() and kind = 'team' and org_id is null and carry_at <= made) then return 0; end if;
  insert into teams (org_id, name, created_by) values (p_org, 'Our team', auth.uid()) on conflict do nothing;
  select id into t from teams where org_id = p_org and lower(name) = 'our team';
  update check_surveys set org_id = p_org, team_id = t, carry_at = null
   where owner_id = auth.uid() and kind = 'team' and org_id is null and carry_at <= made;
  get diagnostics n = row_count;
  return n;
end $$;

-- Sharing or unsharing by hand settles where the survey goes, so an older mark is dropped.
create or replace function check_share(p_code text, p_team uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code); o uuid := check_team_org(p_team);
begin
  if s.kind <> 'team' then raise exception 'A leader check stays private. It can''t be shared with a team.'; end if;
  update check_surveys set org_id = o, team_id = p_team, carry_at = null where id = s.id returning * into s;
  return check_state(s);
end $$;

revoke execute on function check_carry(text), check_claim(uuid) from public, anon;
grant execute on function check_carry(text), check_claim(uuid) to authenticated;
