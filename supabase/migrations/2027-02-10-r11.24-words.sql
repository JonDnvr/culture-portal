-- R11.24, look and words: the Cheer question, and no more requests to join.
-- Safe to run twice.

/* --------------------------------------------- requests to join are gone */

-- The table stays, with what is in it. Nothing in a browser reads or writes it now, and the list of organization names
-- is nobody's business but their own.
drop policy if exists "read own request" on access_requests;
drop policy if exists "admins read requests" on access_requests;
drop policy if exists "admins update requests" on access_requests;
revoke all on table access_requests from public, anon, authenticated;
revoke all on function cancel_my_request() from public, anon, authenticated;
revoke all on function organization_names() from public, anon, authenticated;

/* ------------------------------- "How do we celebrate and recharge?" */

-- board_slot as R11.20 left it, with Cheer asked the new way. What a new system is given.
create or replace function board_slot(sk text, lib text)
returns jsonb language sql immutable set search_path = public as $$
  select case
    when sk = 'culture_launch' and lib = 'session_invite' then jsonb_build_object('link', 'behaviors')
    when sk = 'culture_gather' and lib = 'bs_prework' then jsonb_build_object(
      'gap', 'Where is the biggest gap between what we say we value and how we work day to day?',
      'practice', 'About 20 minutes, on your own time. Write one thing you could see someone do on each line.')
    when sk = 'culture_refine' and lib = 'bs_gaps' then jsonb_build_object('areas', $j$[
      {"name":"Character","question":"Who are we when it costs us?"},{"name":"Connection","question":"How do we treat people?"},
      {"name":"Craft","question":"How do we create clarity and build capability?"},{"name":"Cause","question":"Who is this for and why does it matter?"},
      {"name":"Change","question":"How do we stay significant?"},{"name":"Cheer","question":"How do we celebrate and recharge?"}]$j$::jsonb)
    when sk = 'culture_refine' and lib = 'bs_vote' then jsonb_build_object('practice', 'Which of these would change the most here? Vote quietly, on your own. Counts stay hidden until everyone is done.')
  end;
$$;

-- Copies already held. Only a question that is still exactly the old one changes; closed boards are left as they were.
update categories set question = 'How do we celebrate and recharge?' where question = 'What brings us joy?';

do $do$
declare
  was text := '"question": "What brings us joy?"';
  now_ text := '"question": "How do we celebrate and recharge?"';
begin
  update ritual_systems set settings = replace(settings::text, was, now_)::jsonb where strpos(settings::text, was) > 0;
  update rituals set settings = replace(settings::text, was, now_)::jsonb where strpos(settings::text, was) > 0;
  update boards set areas = replace(areas::text, was, now_)::jsonb, seq = seq + 1 where status = 'open' and strpos(areas::text, was) > 0;
end $do$;

notify pgrst, 'reload schema';
