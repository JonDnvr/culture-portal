-- R11.22: new front pages. Two plans are renamed where people see them (practice is now Essentials, rhythm is now
-- Practice; the ids stay), a survey run by a member doesn't call them the team's leader, and whoever carries a survey
-- into their new portal is on the team made for it. Functions only; no tables change and no existing rows are touched.
-- Safe to run twice. Run it before the functions, and the functions before the site.

create or replace function bundle_name(r int)
returns text language sql immutable set search_path = public as $$
  select (array['Essentials', 'Practice', 'Execute', 'Complete'])[r];
$$;

/* What someone opening a survey code is told. member: whoever runs it is a regular member of the organization, so the
   screens don't call them the leader or ask about one-to-ones with them. */
create or replace function check_info(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', s.code, 'kind', s.kind, 'label', s.label, 'closed', s.closed,
    'leader', coalesce(nullif(split_part(coalesce(account_name(s.owner_id), s.owner_name, ''), ' ', 1), ''),
      case when r.member then 'The person running this survey' else 'your team lead' end),
    'member', r.member,
    'orgName', (select o.name from organizations o where o.id = s.org_id), 'mine', coalesce(s.owner_id = auth.uid(), false))
  from check_surveys s,
    lateral (select exists (select 1 from memberships m where m.user_id = s.owner_id and m.role = 'member'
      and (s.org_id is null or m.org_id = s.org_id)) member) r
  where s.code = lower(trim(p_code));
$$;

/**
 * Attaches the caller's carried surveys to an organization they champion, if it was made after they asked. Once: the
 * mark is cleared. A team made for them here has the champion, who ran the survey, on it; a team already there is left
 * as it is. Results still show only after 3 answers (team_checks).
 */
create or replace function check_claim(p_org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare made timestamptz; t uuid; n int;
begin
  select o.created_at into made from organizations o join memberships m on m.org_id = o.id
   where o.id = p_org and m.user_id = auth.uid() and m.role = 'champion';
  if made is null or not exists (select 1 from check_surveys
     where owner_id = auth.uid() and kind in ('team', 'culture') and org_id is null and carry_at <= made) then return 0; end if;
  insert into teams (org_id, name, created_by) values (p_org, 'Our team', auth.uid()) on conflict do nothing returning id into t;
  if t is null then
    select id into t from teams where org_id = p_org and lower(name) = 'our team';
  else
    insert into team_members (team_id, org_id, user_id, added_by, seen_at) values (t, p_org, auth.uid(), auth.uid(), now());
  end if;
  update check_surveys set org_id = p_org, team_id = t, carry_at = null
   where owner_id = auth.uid() and kind in ('team', 'culture') and org_id is null and carry_at <= made;
  get diagnostics n = row_count;
  return n;
end $$;

notify pgrst, 'reload schema';
