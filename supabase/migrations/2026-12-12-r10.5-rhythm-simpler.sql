-- R10.5: a rhythm can be linked to its calendar meeting series (the invite's UID),
-- so a forwarded summary or transcript finds its session.
alter table rhythms add column if not exists calendar_uid text;
create index if not exists rhythms_calendar_uid on rhythms (calendar_uid) where calendar_uid is not null;

-- Capture from a transcript or a forwarded meeting summary (step 1): one draft
-- per transcript, on its session, for a person to approve. Each draft line
-- carries the quote and time it came from.
alter table scribe_imports alter column rhythm_id drop not null;
alter table scribe_imports add column if not exists source text not null default 'email';  -- email | summary | transcript | paste
alter table scribe_imports add column if not exists attendance jsonb not null default '[]'::jsonb;   -- [{user_id, name, quote, at, keep}]
alter table scribe_imports add column if not exists rituals jsonb not null default '[]'::jsonb;      -- [{ritual_id, name, quote, at, keep}]
alter table scribe_imports add column if not exists recognitions jsonb not null default '[]'::jsonb; -- [{to_user_id, by_user_id, text, quote, at}]
alter table scribe_imports add column if not exists recap text;
alter table scribe_imports add column if not exists purged_at timestamptz;
create index if not exists scribe_imports_iteration on scribe_imports (iteration_id) where iteration_id is not null;

drop policy if exists "rhythm runners read imports" on scribe_imports;
create policy "rhythm runners read imports" on scribe_imports for select
  using ((rhythm_id is not null and can_run_rhythm(rhythm_id)) or (iteration_id is not null and can_lead_session(iteration_id)));
drop policy if exists "rhythm runners settle imports" on scribe_imports;
create policy "rhythm runners settle imports" on scribe_imports for update
  using ((rhythm_id is not null and can_run_rhythm(rhythm_id)) or (iteration_id is not null and can_lead_session(iteration_id)))
  with check ((rhythm_id is not null and can_run_rhythm(rhythm_id)) or (iteration_id is not null and can_lead_session(iteration_id)));

-- Keep only what was approved, plus the short quotes: the raw transcript goes after three days.
create or replace function purge_transcripts() returns int
language sql security definer set search_path = public as $$
  with gone as (
    update scribe_imports set body = '', purged_at = now()
     where purged_at is null and source in ('transcript', 'paste', 'summary') and received_at < now() - interval '3 days'
    returning 1)
  select count(*)::int from gone;
$$;

-- Guardrails: Capture is turned on per rhythm, and everyone invited is told.
-- A PACT one-to-one captures only once each of its people has turned it on.
alter table rhythms add column if not exists capture boolean not null default false;
alter table rhythms add column if not exists capture_ok uuid[] not null default '{}';
alter table rhythms add column if not exists capture_told_at timestamptz;

-- Turn Capture on or off. Whoever runs the rhythm sets it; each of its people
-- can add or take back their own yes (what a PACT one-to-one needs from both).
create or replace function set_capture(p_rhythm uuid, p_on boolean)
returns rhythms language plpgsql security definer set search_path = public as $$
declare r rhythms; mine boolean;
begin
  select * into r from rhythms where id = p_rhythm;
  if r.id is null then raise exception 'That rhythm is gone.'; end if;
  mine := exists (select 1 from rhythm_people where rhythm_id = r.id and user_id = auth.uid())
       or (r.team_id is not null and exists (select 1 from team_members where team_id = r.team_id and user_id = auth.uid() and left_on is null));
  if not can_run_rhythm(r.id) and not mine then raise exception 'Only its people, or whoever runs it, can change Capture.'; end if;
  update rhythms set
    capture = case when can_run_rhythm(r.id) then p_on else capture end,
    capture_ok = case when p_on then array(select distinct unnest(capture_ok || auth.uid())) else array_remove(capture_ok, auth.uid()) end,
    capture_told_at = case when not p_on and can_run_rhythm(r.id) then null else capture_told_at end
  where id = r.id returning * into r;
  return r;
end $$;
grant execute on function set_capture(uuid, boolean) to authenticated;
