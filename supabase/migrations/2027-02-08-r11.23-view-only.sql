-- R11.23: features that are off stay in view with a way to turn them on, and
-- what was built before a downgrade stays readable but not changeable.
-- Safe to run twice.

/* ------------------------------------------------- the words people see */

CREATE OR REPLACE FUNCTION public.bundle_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k text; off text[];
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' then
    if tg_table_name = 'iterations' then
      if new.system_category_id is not distinct from old.system_category_id and new.ritual_id is not distinct from old.ritual_id
         and (new.status is not distinct from old.status or coalesce(new.status, '') not in ('live', 'open')) then return new; end if;
    elsif new.system_category_id is not distinct from old.system_category_id and (new.paused_at is not null or old.paused_at is null) then
      return new;
    end if;
  end if;
  off := bundle_off(new.org_id);
  select seeded_from into k from system_categories where id = new.system_category_id;
  -- A ritual run on its own carries the system it came with.
  if tg_table_name = 'iterations' then
    if new.system_category_id is null then
      select seeded_from into k from rituals where id = new.ritual_id and not ritual_always(filter, seeded_from);
    end if;
  end if;
  if k = any (off) and k <> 'culture_launch' then
    raise exception 'That comes with %the % plan. The culture champion can change it in Admin, Plan and billing.',
      case when k like 'culture\_%' then 'annual billing or ' else '' end, bundle_name(system_rank(k));
  end if;
  if tg_table_name = 'iterations' then
    if context_off(new.org_id) and exists (select 1 from rituals where id = new.ritual_id and filter = 'context_review') then
      raise exception 'Three-year context comes with the Complete plan.';
    end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.execute_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or not execute_held(new.org_id) then return new; end if;
  if tg_table_name = 'items' then
    if new.kind = 'commitment' then return new; end if;
  end if;
  raise exception 'That comes with the Execute plan. The culture champion can change it in Admin, Plan and billing.';
end $function$;

CREATE OR REPLACE FUNCTION public.package_check(o uuid, p packages)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if p.key = any (coalesce((select not_offered from rollouts where org_id = o), '{}')) then
    raise exception '% isn''t offered to your organization.', p.name;
  end if;
  if package_bundle(o, p) is not null then
    raise exception '% comes with the % plan. The culture champion can change it in Admin, Plan and billing.', p.name, package_bundle(o, p);
  end if;
  if p.needs_execute and not (select execute_enabled from organizations where id = o)
     and not coalesce((select trial_path from rollouts where org_id = o), false) then
    raise exception '% needs Execute. Ask Horizon Line to turn it on.', p.name;
  end if;
end $function$;

/* ------------------------------------------------- what is off, and asking */

-- A trial that ended with no plan, and a plan that ran out: only the culture
-- stays changeable. 'free' is an organization nothing has been billed to.
create or replace function feature_no_plan(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(access_status(o) in ('trial_ended', 'lapsed', 'ended'), false);
$$;
revoke execute on function feature_no_plan(uuid) from public, anon;
grant execute on function feature_no_plan(uuid) to authenticated, service_role;

create table if not exists feature_asks (
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null,
  asked_at timestamptz not null default now(),
  primary key (org_id, user_id, feature)
);
alter table feature_asks enable row level security;
revoke all on feature_asks from anon, authenticated;

create or replace function off_state(o uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b org_billing; g organizations; r rollouts;
begin
  if not (coalesce(is_member(o), false) or is_platform_admin()) then
    raise exception 'Not a member of this organization.';
  end if;
  select * into b from org_billing where org_id = o;
  select * into g from organizations where id = o;
  select * into r from rollouts where org_id = o;
  return jsonb_build_object(
    'status', access_status(o), 'no_plan', feature_no_plan(o), 'annual', coalesce(annual_plan(o), false),
    'systems_off', to_jsonb(systems_off(o)), 'bundle_off', to_jsonb(bundle_off(o)),
    'context_off', context_off(o), 'execute_off', execute_held(o) or not coalesce(g.execute_enabled, false),
    'launch_held', launch_held(o), 'trial_path', coalesce(r.trial_path, false),
    'bundle', b.bundle, 'legacy', coalesce(b.legacy, false), 'effective', effective_bundle(o),
    'cycle', g.billing_cycle, 'people', billable_people(o),
    'offer', bundle_prices(o, false) - 'credit_multiplier', 'prices', bundle_prices(o) - 'credit_multiplier',
    -- What a super user has said this organization does not get.
    'not_offered', to_jsonb(coalesce(r.not_offered, array(select key from packages where starts_off))),
    'refused', (select coalesce(jsonb_agg(key), '[]') from jsonb_each_text(coalesce(b.features, '{}')) where value = 'false'),
    'stage', coalesce(r.stage, 4),
    'addons', to_jsonb(coalesce(r.addons, array(select key from packages where kind = 'addon' and not starts_off order by position))),
    'asked', (select coalesce(jsonb_object_agg(feature, asked_at), '{}') from feature_asks
               where org_id = o and user_id = auth.uid() and asked_at > now() - interval '7 days'));
end $$;
revoke execute on function off_state(uuid) from public, anon;
grant execute on function off_state(uuid) to authenticated;

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check check (kind in
  ('mention', 'reply', 'activity', 'asked', 'idea_added', 'invite', 'final', 'dri', 'weekly', 'weekly_preview', 'recommend', 'miles_added', 'declined', 'feature_ask'));

-- One item in the champion's Inbox, once per person and feature each 7 days.
-- Marked digested: it sends no email.
create or replace function ask_feature(o uuid, p_feature text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare nm text; at timestamptz;
begin
  if not (coalesce(can_lead(o), false)) then raise exception 'Only leaders and admins ask for a feature.'; end if;
  nm := case p_feature
    when 'execute' then 'Execute' when 'standup' then 'Standup' when 'one_to_ones' then 'One-to-ones'
    when 'leadership_team' then 'Leadership Team Meeting' when 'same_page' then 'Same Page Meeting'
    when 'strategy' then 'Strategy Refresh' when 'councils' then 'Councils' when 'thinking_time' then 'Thinking time'
    when 'brainstorm' then 'Brainstorm' when 'context' then 'Three-year context' when 'build' then 'Build your culture'
    when 'launch' then 'Launch your culture' when 'review' then 'Annual culture review' end;
  if nm is null then raise exception 'No such feature.'; end if;
  insert into feature_asks as a (org_id, user_id, feature) values (o, auth.uid(), p_feature)
    on conflict (org_id, user_id, feature) do update set asked_at = now() where a.asked_at <= now() - interval '7 days'
    returning a.asked_at into at;
  if at is null then
    return (select asked_at from feature_asks where org_id = o and user_id = auth.uid() and feature = p_feature);
  end if;
  insert into notifications (org_id, user_id, kind, record_kind, record_id, actor_id, text, digested_at)
  select o, m.user_id, 'feature_ask', 'feature:' || p_feature, o, auth.uid(),
         coalesce(member_name(o, auth.uid()), 'Someone') || ' asked you to turn on ' || nm, now()
    from memberships m where m.org_id = o and m.role = 'champion' and m.user_id is not null and m.user_id <> auth.uid();
  return at;
end $$;
revoke execute on function ask_feature(uuid, text) from public, anon;
grant execute on function ask_feature(uuid, text) to authenticated;

CREATE OR REPLACE FUNCTION public.inbox(p_org uuid, p_limit integer DEFAULT 60)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_member(p_org) then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  return jsonb_build_object(
    'unread', (select count(*) from notifications where user_id = auth.uid() and org_id = p_org and read_at is null and kind <> 'activity'),
    'items', coalesce((select jsonb_agg(q.x order by q.at desc) from (
      select jsonb_build_object('id', n.id, 'comment_id', n.comment_id, 'mine', n.actor_id = auth.uid(), 'kind', n.kind, 'record_kind', n.record_kind, 'record_id', n.record_id,
             'text', case when n.kind in ('weekly', 'weekly_preview', 'recommend', 'miles_added', 'feature_ask') then null else n.text end, 'at', n.created_at,
             'part', c.part, 'read', n.read_at is not null, 'name', member_name(p_org, n.actor_id),
             'title', case when n.kind in ('weekly', 'weekly_preview', 'recommend', 'miles_added', 'feature_ask') then n.text
                      else coalesce(record_label(n.record_kind, n.record_id) ->> 'title', miles_record(p_org, n.record_kind, n.record_id) ->> 'title') end) x, n.created_at at
        from notifications n left join record_comments c on c.id = n.comment_id
       where n.user_id = auth.uid() and n.org_id = p_org order by n.created_at desc limit greatest(1, least(p_limit, 200))) q), '[]'::jsonb));
end $function$;
