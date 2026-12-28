-- R11.21: anyone can run the Team Culture Check for a team they are on, and the portal can find the survey a person's
-- own team has open. Functions only; no tables or data change. Safe to run twice. Run it before the checks function,
-- and the function before the site.

/* Sharing with a portal: a team you are on, or for a leader or admin any team they can see. */
create or replace function check_team_org(p_team uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare o uuid;
begin
  if p_team is null then return null; end if;
  select org_id into o from teams where id = p_team and not archived;
  if o is null or not is_member(o) or not can_see_team(p_team) or not (can_lead(o) or on_team(p_team))
    then raise exception 'You can share a survey with a team you are on. Leaders and admins can choose any team they can see.'; end if;
  return o;
end $$;

/* Combined results in the portal. Leaders and admins see every team they can see; a member sees only surveys they run.
   check_combined still shows nothing below 3 answers. */
create or replace function team_checks(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when is_member(p_org) then coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'code', case when s.owner_id = auth.uid() then s.code end, 'label', s.label, 'team', s.team_id, 'teamName', t.name,
        'closed', s.closed, 'on', coalesce(s.closed_at, s.created_at)::date, 'by', account_name(s.owner_id),
        'responses', (select count(*) from check_answers a where a.survey_id = s.id),
        'asked', (select count(*) from check_invites i where i.survey_id = s.id), 'result', check_combined(s.id)) order by s.created_at desc)
    from check_surveys s join teams t on t.id = s.team_id
    where s.org_id = p_org and s.kind in ('team', 'culture') and can_see_team(s.team_id)
      and (can_lead(p_org) or s.owner_id = auth.uid())), '[]') end;
$$;

/* The open team surveys of the teams you are on, newest first, so a link can open the right one. */
create or replace function my_team_checks(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when is_member(p_org) then coalesce((
    select jsonb_agg(jsonb_build_object('code', s.code, 'kind', s.kind, 'label', s.label, 'team', s.team_id, 'teamName', t.name,
        'on', s.created_at::date) order by s.created_at desc)
    from check_surveys s join teams t on t.id = s.team_id and t.org_id = s.org_id and not t.archived
    where s.org_id = p_org and not s.closed and s.kind in ('team', 'culture') and on_team(s.team_id)), '[]') end;
$$;

revoke execute on function my_team_checks(uuid) from public, anon, authenticated;
grant execute on function my_team_checks(uuid) to authenticated;

notify pgrst, 'reload schema';
