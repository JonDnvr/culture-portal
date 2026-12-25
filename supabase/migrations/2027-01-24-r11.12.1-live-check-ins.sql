-- R11.12.1 Live check-ins are saved. What someone types into a check-in (or a
-- Thinking time box) while a session is live is their row in session_answers,
-- as in Run Async. Safe to run twice.

-- Writing: your own row, in a session you can see, while it is live, and for
-- two minutes after it ends so words still being saved are kept. Run Async is
-- "answer while open", unchanged.
drop policy if exists "answer own time" on session_answers;
drop policy if exists "answer while live" on session_answers;
create policy "answer while live" on session_answers for all
  using (user_id = auth.uid() and exists (select 1 from iterations i where i.id = iteration_id and is_member(i.org_id)
           and (i.status = 'live' or (i.status = 'closed' and i.async_until is null and i.ended_at > now() - interval '2 minutes'))))
  with check (user_id = auth.uid() and exists (select 1 from iterations i where i.id = iteration_id and is_member(i.org_id)
           and (i.status = 'live' or (i.status = 'closed' and i.async_until is null and i.ended_at > now() - interval '2 minutes'))));

-- Reading a one-to-one's answers: the two people in it. Its rhythm's people and
-- team, whoever recorded or runs it and whoever was invited. Opening a live
-- session puts you in session_people, so that counts only while it names no
-- more than the two. No exception for admins or champions.
create or replace function session_pair_sees(p_iteration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with i as (
    select coalesce(p.id, i.id) id, coalesce(i.rhythm_id, p.rhythm_id) rhythm,
           coalesce(p.recorded_by, i.recorded_by) recorder, coalesce(p.run_by, i.run_by) runner,
           coalesce(p.live_invites, i.live_invites) invites
      from iterations i left join iterations p on p.id = i.parent_id where i.id = p_iteration),
  chosen as (
    select x.user_id u from i join rhythm_people x on x.rhythm_id = i.rhythm
    union select t.user_id from i join rhythms h on h.id = i.rhythm join team_members t on t.team_id = h.team_id and t.left_on is null
    union select i.recorder from i
    union select i.runner from i
    union select unnest(i.invites) from i),
  named as (select u from chosen where u is not null),
  came as (
    select u from named
    union select x.user_id from i join session_people x on x.iteration_id = i.id)
  select coalesce(auth.uid() in (select u from named), false)
      or ((select count(*) from named) < 2 and (select count(*) from came) <= 2 and coalesce(auth.uid() in (select u from came), false));
$$;
revoke execute on function session_pair_sees(uuid) from public, anon;
grant execute on function session_pair_sees(uuid) to authenticated;

-- A policy runs as whoever is asking, and R11.11.1 kept this one from them.
grant execute on function session_one_to_one(uuid) to authenticated;

drop policy if exists "one-to-one answers stay between the two" on session_answers;
create policy "one-to-one answers stay between the two" on session_answers as restrictive for select
  using (user_id = auth.uid() or not session_one_to_one(iteration_id) or session_pair_sees(iteration_id));
