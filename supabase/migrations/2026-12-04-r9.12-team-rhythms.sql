-- R9.12 A rhythm is for a team, for chosen people, or for the whole org. A
-- team's rhythm follows the team: whoever is on the team is invited and can
-- see it. A rhythm for the org is seen by everyone in it. Chosen people work
-- as before, through rhythm_people.

alter table rhythms add column if not exists team_id  uuid references teams(id) on delete set null;
alter table rhythms add column if not exists audience text not null default 'people';
alter table rhythms drop constraint if exists rhythms_audience_check;
alter table rhythms add constraint rhythms_audience_check check (audience in ('people','team','org'));
create index if not exists rhythms_team on rhythms (team_id);

create or replace function can_see_rhythm(r uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rhythms x where x.id = r and is_member(x.org_id) and (
      x.visibility = 'org'
      or x.audience = 'org'
      or x.created_by = auth.uid()
      or (x.audience = 'team' and x.team_id is not null and on_team(x.team_id))
      or exists (select 1 from rhythm_people p where p.rhythm_id = x.id and p.user_id = auth.uid())
      or (x.visibility = 'private' and can_edit(x.org_id))
    ));
$$;

drop policy if exists "see rhythms" on rhythms;
-- Checked on the row's own columns, so a rhythm just added can be read back.
create policy "see rhythms" on rhythms for select using (is_member(org_id) and (
  visibility = 'org' or audience = 'org' or created_by = auth.uid()
  or (audience = 'team' and team_id is not null and on_team(team_id))
  or exists (select 1 from rhythm_people p where p.rhythm_id = id and p.user_id = auth.uid())
  or (visibility = 'private' and can_edit(org_id))));
