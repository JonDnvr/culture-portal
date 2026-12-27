-- R11.15: the free checks campaign. An email opt-in, and counts of check completions, opt-ins and trials by source.
-- Only platform admins read either table. Nothing here points at an account, a survey or an answer: no foreign keys,
-- no scores, and completions are kept by day so a time can't be matched to anything else.

create table if not exists marketing_optins (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and length(email) <= 200),
  consented_at timestamptz not null default now(),
  wording text not null,
  check_kind text not null check (check_kind in ('team', 'inspire', 'maturity')),
  utm_source text not null default '',
  utm_medium text not null default '',
  utm_campaign text not null default '',
  ref text not null default '',
  -- Signed in with this address when they agreed. When false, anyone could have typed it: confirm before mailing.
  proven boolean not null default false,
  unsubscribe_token uuid not null unique default gen_random_uuid(),
  unsubscribed_at timestamptz
);

create table if not exists campaign_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('completion', 'trial')),
  check_kind text not null default '',
  day date not null default current_date,
  utm_source text not null default '',
  utm_medium text not null default '',
  utm_campaign text not null default '',
  ref text not null default ''
);

alter table marketing_optins enable row level security;
alter table campaign_events enable row level security;
revoke all on marketing_optins, campaign_events from anon, authenticated;
grant select on marketing_optins, campaign_events to authenticated;
drop policy if exists "platform admins read optins" on marketing_optins;
create policy "platform admins read optins" on marketing_optins for select using (is_platform_admin());
drop policy if exists "platform admins read campaign events" on campaign_events;
create policy "platform admins read campaign events" on campaign_events for select using (is_platform_admin());

/** One source value, cleaned as supabase/functions/_shared/campaign.js cleans it. */
create or replace function campaign_clean(p jsonb, k text, n int) returns text language sql immutable as $$
  select left(regexp_replace(lower(coalesce(p ->> k, '')), '[^a-z0-9._-]', '', 'g'), n);
$$;

/** The caller's network, hashed, for rate limits. */
create or replace function campaign_caller() returns text language sql stable as $$
  select md5(split_part(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1));
$$;

-- An address already on the list changes only when its owner is signed in, so a stranger can't undo an unsubscribe.
-- The answer is the same either way, so the form doesn't say who is on the list.
create or replace function campaign_optin(p_email text, p_wording text, p_check text, p_source jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); own boolean;
begin
  if length(e) > 200 or e !~ '^[^@[:space:]<>"'',;]+@[^@[:space:]<>"'',;]+\.[^@[:space:]<>"'',;]+$' then raise exception 'Enter a valid email.'; end if;
  if p_wording is distinct from 'Email me occasional tips on building team culture from Horizon Line Group. I can unsubscribe at any time.'
    then raise exception 'Reload the page, then try again.'; end if;
  if coalesce(p_check, '') not in ('team', 'inspire', 'maturity') then raise exception 'That check doesn''t exist.'; end if;
  if not within_limit('optinip:' || campaign_caller(), 20, interval '1 hour') or not within_limit('optin:' || md5(e), 5, interval '1 hour')
    then raise exception 'Too many tries. Wait an hour, then ask again.'; end if;
  own := exists (select 1 from auth.users u where u.id = auth.uid() and lower(u.email) = e and u.email_confirmed_at is not null
    and coalesce(u.raw_app_meta_data ->> 'email_unproven', '') <> 'true');
  insert into marketing_optins as m (email, wording, check_kind, utm_source, utm_medium, utm_campaign, ref, proven)
  values (e, p_wording, p_check, campaign_clean(p_source, 'utm_source', 60), campaign_clean(p_source, 'utm_medium', 60),
    campaign_clean(p_source, 'utm_campaign', 60), campaign_clean(p_source, 'ref', 40), own)
  on conflict (email) do update set consented_at = now(), wording = excluded.wording, check_kind = excluded.check_kind,
    proven = true, unsubscribed_at = null
  where excluded.proven;
end $$;

/** By the token in an email's link, or by the address itself. The answer never says whether it was on the list. */
create or replace function campaign_unsubscribe(p_token text default null, p_email text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not within_limit('unsubscribe:' || campaign_caller(), 30, interval '1 hour') then raise exception 'Too many tries. Wait an hour, then ask again.'; end if;
  update marketing_optins set unsubscribed_at = now()
  where unsubscribed_at is null and (unsubscribe_token::text = lower(trim(p_token)) or email = lower(trim(p_email)));
end $$;

/** A check someone finished for themselves. Never called for an answer to someone else's survey. */
create or replace function campaign_completed(p_check text, p_source jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_check, '') not in ('team', 'inspire', 'maturity') then return; end if;
  if not within_limit('done:' || campaign_caller(), 60, interval '1 hour') then return; end if;
  insert into campaign_events (kind, check_kind, utm_source, utm_medium, utm_campaign, ref)
  values ('completion', p_check, campaign_clean(p_source, 'utm_source', 60), campaign_clean(p_source, 'utm_medium', 60),
    campaign_clean(p_source, 'utm_campaign', 60), campaign_clean(p_source, 'ref', 40));
end $$;

/** A new trial, recorded by the signup function. */
create or replace function campaign_trial(p_source jsonb default '{}') returns void
language sql security definer set search_path = public as $$
  insert into campaign_events (kind, utm_source, utm_medium, utm_campaign, ref)
  values ('trial', campaign_clean(p_source, 'utm_source', 60), campaign_clean(p_source, 'utm_medium', 60),
    campaign_clean(p_source, 'utm_campaign', 60), campaign_clean(p_source, 'ref', 40));
$$;

/** Completions, opt-ins and trials for each source. */
create or replace function campaign_counts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Only a platform admin can see this.'; end if;
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.trials desc, t.optins desc, t.completions desc, t.utm_source, t.utm_medium, t.utm_campaign, t.ref)
    from (
      select utm_source, utm_medium, utm_campaign, ref,
        count(*) filter (where kind = 'completion') completions,
        count(*) filter (where kind = 'optin') optins,
        count(*) filter (where kind = 'trial') trials
      from (select kind, utm_source, utm_medium, utm_campaign, ref from campaign_events
        union all select 'optin', utm_source, utm_medium, utm_campaign, ref from marketing_optins) x
      group by utm_source, utm_medium, utm_campaign, ref) t), '[]');
end $$;

revoke execute on function campaign_optin(text, text, text, jsonb), campaign_unsubscribe(text, text), campaign_completed(text, jsonb),
  campaign_trial(jsonb), campaign_counts() from public, anon, authenticated;
grant execute on function campaign_optin(text, text, text, jsonb), campaign_unsubscribe(text, text), campaign_completed(text, jsonb) to anon, authenticated;
grant execute on function campaign_counts() to authenticated;
grant execute on function campaign_trial(jsonb) to service_role;

notify pgrst, 'reload schema';
