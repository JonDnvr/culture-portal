-- R11.15: the free checks campaign. A confirmed email opt-in, and counts of check completions, opt-ins and trials by
-- source. Only platform admins read these tables. Nothing here points at an account, a survey or an answer: no foreign
-- keys, no scores, and completions are kept by day so a time can't be matched to anything else.

-- The mailing list: only addresses whose owner has shown they are theirs. Anything sent to it must carry
-- /checks?unsubscribe=<unsubscribe_token> and skip rows with unsubscribed_at.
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
  -- How the address was shown to be theirs: the confirmation email, an invitation sent to it, or being signed in.
  confirmed_by text not null check (confirmed_by in ('email', 'invitation', 'signin')),
  unsubscribe_token uuid not null unique default gen_random_uuid(),
  unsubscribed_at timestamptz
);

-- Asked, not yet confirmed. Not on the list. One per address; only a hash of the link's token is kept.
create table if not exists marketing_pending (
  email text primary key check (email = lower(email) and length(email) <= 200),
  asked_at timestamptz not null default now(),
  expires_at timestamptz not null,
  token_hash text not null unique,
  wording text not null,
  check_kind text not null check (check_kind in ('team', 'inspire', 'maturity')),
  utm_source text not null default '',
  utm_medium text not null default '',
  utm_campaign text not null default '',
  ref text not null default ''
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
alter table marketing_pending enable row level security;
alter table campaign_events enable row level security;
revoke all on marketing_optins, marketing_pending, campaign_events from anon, authenticated;
grant select on marketing_optins, campaign_events to authenticated;
grant select (email, asked_at, expires_at, wording, check_kind, utm_source, utm_medium, utm_campaign, ref) on marketing_pending to authenticated;
drop policy if exists "platform admins read pending optins" on marketing_pending;
create policy "platform admins read pending optins" on marketing_pending for select using (is_platform_admin());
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

/** Puts a proven address on the list, or renews it. The source that first brought them stays. */
create or replace function campaign_join(p_email text, p_wording text, p_check text, p_by text, p_source jsonb) returns void
language sql security definer set search_path = public as $$
  insert into marketing_optins (email, wording, check_kind, confirmed_by, utm_source, utm_medium, utm_campaign, ref)
  values (p_email, p_wording, p_check, p_by, campaign_clean(p_source, 'utm_source', 60), campaign_clean(p_source, 'utm_medium', 60),
    campaign_clean(p_source, 'utm_campaign', 60), campaign_clean(p_source, 'ref', 40))
  on conflict (email) do update set consented_at = now(), wording = excluded.wording, check_kind = excluded.check_kind,
    confirmed_by = excluded.confirmed_by, unsubscribed_at = null;
  delete from marketing_pending where email = p_email;
$$;

-- Called only by the optin function, which sends the email: the confirmation token never reaches the browser.
-- p_user is who the function found signed in, and p_amr how that session began. As with imported website results
-- (claim_site_results), only a sign-in from an emailed link counts: accounts an admin made are marked confirmed
-- without any email, and the admin chose their password. p_invite is the token from a personal invitation link; it is only
-- compared with the address it was sent to, never stored, and nothing about the survey is kept.
-- What it answers depends on the proof offered, never on whether the address is already listed.
create or replace function campaign_optin(p_email text, p_wording text, p_check text, p_source jsonb default '{}',
  p_invite text default null, p_user uuid default null, p_ip text default '', p_amr jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); how text; t text;
begin
  if length(e) > 200 or e !~ '^[^@[:space:]<>"'',;]+@[^@[:space:]<>"'',;]+\.[^@[:space:]<>"'',;]+$' then raise exception 'Enter a valid email.'; end if;
  if p_wording is distinct from 'Email me occasional tips on building team culture from Horizon Line Group. I can unsubscribe at any time.'
    then raise exception 'Reload the page, then try again.'; end if;
  if coalesce(p_check, '') not in ('team', 'inspire', 'maturity') then raise exception 'That check doesn''t exist.'; end if;
  if not within_limit('optinip:' || md5(coalesce(p_ip, '')), 20, interval '1 hour') or not within_limit('optin:' || md5(e), 3, interval '1 hour')
    or not within_limit('optinday:' || md5(e), 6, interval '1 day')
    then raise exception 'Too many tries. Wait a while, then ask again.'; end if;
  delete from marketing_pending where expires_at < now();
  if exists (select 1 from auth.users u where u.id = p_user and lower(u.email) = e and u.email_confirmed_at is not null)
    and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_amr) = 'array' then p_amr else '[]'::jsonb end) a
      where a ->> 'method' in ('otp', 'magiclink', 'recovery', 'invite', 'email/signup')) then how := 'signin';
  elsif exists (select 1 from check_invites i where i.token = p_invite and lower(i.email) = e) then how := 'invitation';
  end if;
  if how is not null then
    perform campaign_join(e, p_wording, p_check, how, p_source);
    return jsonb_build_object('status', 'joined');
  end if;
  t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into marketing_pending (email, expires_at, token_hash, wording, check_kind, utm_source, utm_medium, utm_campaign, ref)
  values (e, now() + interval '7 days', encode(sha256(convert_to(t, 'UTF8')), 'hex'), p_wording, p_check,
    campaign_clean(p_source, 'utm_source', 60), campaign_clean(p_source, 'utm_medium', 60),
    campaign_clean(p_source, 'utm_campaign', 60), campaign_clean(p_source, 'ref', 40))
  on conflict (email) do update set asked_at = now(), expires_at = excluded.expires_at, token_hash = excluded.token_hash,
    wording = excluded.wording, check_kind = excluded.check_kind;
  return jsonb_build_object('status', 'check-email', 'email', e, 'token', t);
end $$;

/** The button on the page an emailed link opens. True once; false for a used, replaced or expired link. */
create or replace function campaign_confirm(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
declare p marketing_pending;
begin
  if not within_limit('confirm:' || campaign_caller(), 30, interval '1 hour') then raise exception 'Too many tries. Wait an hour, then ask again.'; end if;
  delete from marketing_pending where expires_at < now();
  delete from marketing_pending where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') returning * into p;
  if p.email is null then return false; end if;
  perform campaign_join(p.email, p.wording, p.check_kind, 'email', to_jsonb(p));
  return true;
end $$;

/** By the token in an email's link, or by the address itself. The answer never says whether it was on the list. */
create or replace function campaign_unsubscribe(p_token text default null, p_email text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not within_limit('unsubscribe:' || campaign_caller(), 30, interval '1 hour') then raise exception 'Too many tries. Wait an hour, then ask again.'; end if;
  delete from marketing_pending where email = lower(trim(p_email))
    or email in (select o.email from marketing_optins o where o.unsubscribe_token::text = lower(trim(p_token)));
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
        count(*) filter (where kind = 'pending') pending,
        count(*) filter (where kind = 'trial') trials
      from (select kind, utm_source, utm_medium, utm_campaign, ref from campaign_events
        union all select 'optin', utm_source, utm_medium, utm_campaign, ref from marketing_optins
        union all select 'pending', utm_source, utm_medium, utm_campaign, ref from marketing_pending where expires_at >= now()) x
      group by utm_source, utm_medium, utm_campaign, ref) t), '[]');
end $$;

revoke execute on function campaign_join(text, text, text, text, jsonb), campaign_optin(text, text, text, jsonb, text, uuid, text, jsonb), campaign_confirm(text),
  campaign_unsubscribe(text, text), campaign_completed(text, jsonb), campaign_trial(jsonb), campaign_counts() from public, anon, authenticated;
grant execute on function campaign_optin(text, text, text, jsonb, text, uuid, text, jsonb) to service_role;
grant execute on function campaign_confirm(text), campaign_unsubscribe(text, text), campaign_completed(text, jsonb) to anon, authenticated;
grant execute on function campaign_counts() to authenticated;
grant execute on function campaign_trial(jsonb) to service_role;

-- Requests nobody confirmed are removed each night, whether or not anyone else signs up.
select cron.schedule('campaign-expired-optins', '17 8 * * *', 'delete from public.marketing_pending where expires_at < now()');

notify pgrst, 'reload schema';
