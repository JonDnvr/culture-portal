-- R9.8 Attendance: a rhythm's attendance grid. Adds "left early" to who was
-- in the room, RSVPs for a rhythm's coming sessions (set by hand until Live
-- mode and email set them), and lets whoever runs a rhythm mark attendance on
-- any of its sessions. Additive.

alter table session_people drop constraint if exists session_people_status_check;
alter table session_people add constraint session_people_status_check
  check (status in ('invited','present','late','early','absent_notice','absent'));

-- An RSVP for one date of a rhythm: accepted or declined.
create table if not exists rhythm_rsvps (
  rhythm_id uuid not null references rhythms(id) on delete cascade,
  on_date   date not null,
  user_id   uuid not null references auth.users(id) on delete cascade,
  response  text not null check (response in ('accepted','declined')),
  set_by    uuid references auth.users(id) on delete set null default auth.uid(),
  set_at    timestamptz not null default now(),
  primary key (rhythm_id, on_date, user_id)
);

alter table rhythm_rsvps enable row level security;
drop policy if exists "see rsvps" on rhythm_rsvps;
create policy "see rsvps" on rhythm_rsvps for select using (can_see_rhythm(rhythm_id));
-- Your own RSVP, or anyone's if you run the rhythm.
drop policy if exists "set rsvps" on rhythm_rsvps;
create policy "set rsvps" on rhythm_rsvps for all
  using (can_see_rhythm(rhythm_id) and (user_id = auth.uid() or can_run_rhythm(rhythm_id)))
  with check (can_see_rhythm(rhythm_id) and (user_id = auth.uid() or can_run_rhythm(rhythm_id)));

-- Whoever recorded a session, an editor, or whoever runs its rhythm marks attendance.
drop policy if exists "recorder sets session people" on session_people;
create policy "recorder sets session people" on session_people for all
  using (exists (select 1 from iterations i where i.id = iteration_id
                 and (i.recorded_by = auth.uid() or can_edit(i.org_id) or (i.rhythm_id is not null and can_run_rhythm(i.rhythm_id)))))
  with check (exists (select 1 from iterations i where i.id = iteration_id
                 and (i.recorded_by = auth.uid() or can_edit(i.org_id) or (i.rhythm_id is not null and can_run_rhythm(i.rhythm_id)))));
