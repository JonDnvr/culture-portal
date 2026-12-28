-- R11.23 Trial notices: what the next step is for each person, dismissals that can restart, and tip emails.
-- Additive. trial_state is unchanged, so the site before this release keeps working. Safe to run twice.

-- A repeat × restarts the 3 days for the notices that come back.
create or replace function dismiss_notice(p_key text) returns void
language sql security definer set search_path = public as $$
  insert into notice_dismissals (user_id, key) select auth.uid(), left(p_key, 200) where auth.uid() is not null
  on conflict (user_id, key) do update set at = now();
$$;
revoke execute on function dismiss_notice(text) from public, anon;
grant execute on function dismiss_notice(text) to authenticated;

-- Which tip emails were seen and sent, one row per person and notice. Only the daily job reads or writes it.
create table if not exists trial_tip_sends (
  user_id uuid not null references auth.users (id) on delete cascade,
  org_id uuid not null references organizations (id) on delete cascade,
  key text not null,
  seen_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (user_id, org_id, key)
);
alter table trial_tip_sends enable row level security;

-- What one champion, admin or leader has and hasn't done, during a trial on the one-path setup. Null for members and
-- everyone else. supabase/functions/_shared/trialTips.js turns it into the one notice to show. Examples never count.
create or replace function trial_facts(o uuid, u uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g organizations; m memberships; d int; res jsonb; last_at timestamptz; drafts int; published int; old boolean; practiced boolean;
begin
  select * into g from organizations where id = o;
  select * into m from memberships where org_id = o and user_id = u;
  if m.user_id is null or m.role::text not in ('champion', 'admin', 'leader') or coalesce(m.inactive, false)
     or not exists (select 1 from rollouts where org_id = o and trial_path)
     or access_status(o) is distinct from 'trial' then
    return null;
  end if;
  d := greatest(1, least(30, 30 - (g.trial_ends_at - portal_today())));
  select count(*) filter (where is_draft), count(*) filter (where not is_draft),
         coalesce(bool_or(is_draft and created_at < now() - interval '3 days'), false)
    into drafts, published, old
    from behaviors where org_id = o and not coalesce(is_example, false) and not coalesce(archived, false);
  -- Sessions that happened: not an example, a draft, or still running.
  select exists (select 1 from iterations i join rituals r on r.id = i.ritual_id
     where i.org_id = o and not i.is_draft and not i.archived and not coalesce(i.is_example, false)
       and coalesce(i.status, '') not in ('live', 'open') and i.held_at <= now() and r.applies_to_all) into practiced;
  last_at := greatest(
    (select max(created_at) from memberships where org_id = o and role = 'champion'),
    (select max(created_at) from behaviors where org_id = o and not coalesce(is_example, false)),
    (select max(held_at) from iterations where org_id = o and not is_draft and not coalesce(is_example, false) and held_at <= now()),
    (select max(created_at) from recognitions where org_id = o and not coalesce(is_example, false)),
    (select max(created_at) from check_surveys where org_id = o),
    (select max(taken_at) from check_results where user_id = u));
  res := jsonb_build_object(
    'role', m.role::text, 'day', d, 'ends', g.trial_ends_at, 'left', g.trial_ends_at - portal_today(),
    'off', exists (select 1 from notice_dismissals where user_id = u and key = 'tipsoff:' || o),
    'guide', not exists (select 1 from notice_dismissals where user_id = u and key = 'trialguide:' || o),
    'example', coalesce(g.has_example_content, false)
      or exists (select 1 from behaviors where org_id = o and is_example and not coalesce(archived, false))
      or exists (select 1 from values_ where org_id = o and is_example),
    'example_word', case when coalesce(g.has_example_content, false) then 'example' else 'draft' end,
    'real', drafts + published > 0, 'published', published, 'drafts', drafts, 'old_drafts', old,
    'gather', exists (select 1 from iterations i join system_categories s on s.id = i.system_category_id
      where i.org_id = o and s.seeded_from = 'culture_gather' and not i.is_draft and not i.archived
        and not coalesce(i.is_example, false) and coalesce(i.status, '') not in ('live', 'open') and i.held_at <= now()),
    -- Their own result (claimed from before the portal too), or a team result with enough answers.
    'surveyed', exists (select 1 from check_results where user_id = u and kind in ('team', 'culture'))
      or exists (select 1 from check_surveys s where s.org_id = o and s.kind in ('team', 'culture')
        and (select count(*) from check_answers a where a.survey_id = s.id) >= 3),
    'practice', practiced,
    'recognized', exists (select 1 from recognitions where org_id = o and author_id = u and not coalesce(is_example, false) and not is_draft),
    'ran_one', exists (select 1 from iterations where org_id = o and recorded_by = u and not is_draft and not coalesce(is_example, false)),
    'one_to_one', exists (select 1 from iterations i join system_categories s on s.id = i.system_category_id
      where i.org_id = o and i.recorded_by = u and not i.is_draft and not coalesce(i.is_example, false) and is_one_to_one(s.seeded_from)),
    'plan', g.billing_cycle is not null,
    'behavior', (select id from behaviors where org_id = o and not coalesce(is_example, false) and not is_draft
      and not coalesce(archived, false) order by number limit 1),
    'gather_system', (select id from system_categories where org_id = o and seeded_from = 'culture_gather' and not archived limit 1),
    'refine_system', (select id from system_categories where org_id = o and seeded_from = 'culture_refine' and not archived limit 1),
    'last_at', last_at,
    'dismissed', coalesce((select jsonb_object_agg(split_part(key, ':', 2), at) from notice_dismissals
      where user_id = u and key like 'tip:%:' || o), '{}'::jsonb));
  return res;
end $$;
revoke execute on function trial_facts(uuid, uuid) from public, anon, authenticated;
grant execute on function trial_facts(uuid, uuid) to service_role;

create or replace function trial_tips(o uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select trial_facts(o, auth.uid());
$$;
revoke execute on function trial_tips(uuid) from public, anon;
grant execute on function trial_tips(uuid) to authenticated;

-- For the two trial-ending emails: what has been built, and how many teammates would lose access.
create or replace function trial_built(o uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'behaviors', (select count(*) from behaviors where org_id = o and not coalesce(is_example, false) and not is_draft and not coalesce(archived, false)),
    'sessions', (select count(*) from iterations where org_id = o and not is_draft and not archived and not coalesce(is_example, false)
      and coalesce(status, '') not in ('live', 'open') and held_at <= now()),
    'recognitions', (select count(*) from recognitions where org_id = o and not coalesce(is_example, false) and not is_draft),
    'teammates', (select count(*) from memberships where org_id = o and role <> 'champion' and not coalesce(inactive, false)));
$$;
revoke execute on function trial_built(uuid) from public, anon, authenticated;
grant execute on function trial_built(uuid) to service_role;

notify pgrst, 'reload schema';
