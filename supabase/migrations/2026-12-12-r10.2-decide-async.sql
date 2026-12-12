-- R10.2: Decide Async. One ritual, run async about one item: the people asked
-- comment by reply or on the site, and for an issue its owner decides with the
-- close prompts. Works for any item; only an issue ends in Decide. Additive.

-- The item a run is about, and when its owner was told all the input is in.
alter table iterations add column if not exists about_item_id uuid references items(id) on delete set null;
alter table iterations add column if not exists async_all_in_at timestamptz;
create index if not exists iterations_about_item on iterations (about_item_id) where about_item_id is not null;

-- The Decide Async ritual in an org's library, made the first time it's needed.
create or replace function decide_async_ritual(p_org uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if auth.uid() is not null and not is_member(p_org) then raise exception 'Not a member of this organization.'; end if;
  select id into rid from rituals where org_id = p_org and seeded_from = 'decide_async' order by created_at limit 1;
  if rid is null then
    insert into rituals (org_id, name, practice, filter, minutes, settings, practice_shows, seeded_from, folded, created_by)
    values (p_org, 'Decide Async', 'For a call that is hard to undo, reaches past one team or costs real money. Write it up in the description: the issue, the outcome wanted, the options with the one you prefer, and who it touches. Everyone asked comments in writing, by replying to the email or here. When all the input is in, the owner decides: a decision that solves it and the action items that follow, and the issue closes.',
            'decide_async', null, '{}'::jsonb, 'collapsed', 'decide_async', true, null)
    returning id into rid;
  end if;
  return rid;
end $$;
grant execute on function decide_async_ritual(uuid) to authenticated;

select decide_async_ritual(id) from organizations;

-- Keep it open: a new deadline for the same people, the comments so far kept.
create or replace function decide_async_reopen(p_iteration uuid, p_until timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_lead_session(p_iteration) then raise exception 'Only its owner, or whoever started it, can keep it open.'; end if;
  if p_until <= now() then raise exception 'Pick a date still to come.'; end if;
  update iterations set async_until = p_until, async_all_in_at = null, async_reminded_at = null,
         status = 'open', ended_at = null, ended_by = null
   where id = p_iteration and about_item_id is not null;
end $$;
grant execute on function decide_async_reopen(uuid, timestamptz) to authenticated;

-- Miles writes the prompts and the summary of comments.
insert into ai_models (job, provider, model)
select 'decide', provider, model from ai_models where job = 'coach'
on conflict do nothing;

-- When the last comment asked for comes in, on the site or by reply, the
-- owner is told at once (rhythm-emails sends it; it checks again first).
create or replace function decide_async_all_in() returns trigger
language plpgsql security definer set search_path = public as $$
declare i iterations; owner uuid;
begin
  select * into i from iterations where id = new.iteration_id;
  if i.about_item_id is null or i.status is distinct from 'open' or i.async_all_in_at is not null then return new; end if;
  select owner_id into owner from items where id = i.about_item_id;
  if exists (select 1 from unnest(i.live_invites) u where u is distinct from owner)
     and not exists (select 1 from unnest(i.live_invites) u where u is distinct from owner
                       and not exists (select 1 from session_answers a where a.iteration_id = i.id and a.user_id = u)) then
    perform call_rhythm_emails(jsonb_build_object('allIn', i.id));
  end if;
  return new;
end $$;
drop trigger if exists decide_async_all_in on session_answers;
create trigger decide_async_all_in after insert or update on session_answers
  for each row execute function decide_async_all_in();
