-- R11.17: an email address is shown to be its owner's before an account opens anything. A new trial waits here until
-- the emailed link is used: no account, no organization and no password yet. No foreign keys.

create table if not exists pending_signups (
  email text primary key check (email = lower(email) and length(email) <= 200),
  token_hash text not null unique,
  asked_at timestamptz not null default now(),
  expires_at timestamptz not null,
  claimed_at timestamptz,
  org_name text not null check (length(org_name) between 1 and 200),
  subtitle text not null default '',
  champion_name text not null check (length(champion_name) between 1 and 200),
  source jsonb not null default '{}'
);
alter table pending_signups enable row level security;
revoke all on pending_signups from anon, authenticated;

/**
 * Holds a new trial and hands the signup function the token for its link. One per address: asking again replaces
 * the earlier link. proven is true only when p_invite is a personal survey invitation we sent to this same address;
 * the function then lets that browser carry on without an email.
 */
create or replace function signup_hold(p_email text, p_org text, p_subtitle text, p_name text, p_source jsonb default '{}',
  p_invite text default null, p_ip text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); t text;
begin
  if not within_limit('signupip:' || md5(coalesce(p_ip, '')), 20, interval '1 hour') or not within_limit('signup:' || md5(e), 4, interval '1 hour')
    or not within_limit('signupday:' || md5(e), 10, interval '1 day')
    then raise exception 'Too many tries. Wait an hour, then ask again.'; end if;
  delete from pending_signups where expires_at < now();
  t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into pending_signups (email, token_hash, expires_at, org_name, subtitle, champion_name, source)
  values (e, encode(sha256(convert_to(t, 'UTF8')), 'hex'), now() + interval '3 days', trim(p_org), trim(coalesce(p_subtitle, '')), trim(p_name),
    case when jsonb_typeof(p_source) = 'object' and length(p_source::text) <= 1000 then p_source else '{}' end)
  on conflict (email) do update set token_hash = excluded.token_hash, asked_at = now(), expires_at = excluded.expires_at, claimed_at = null,
    org_name = excluded.org_name, subtitle = excluded.subtitle, champion_name = excluded.champion_name, source = excluded.source;
  return jsonb_build_object('token', t, 'proven',
    exists (select 1 from check_invites i where i.token = nullif(p_invite, '') and lower(i.email) = e));
end $$;

/** What the page behind the link shows. Reading it uses nothing up, so a mail scanner can open the link. */
create or replace function signup_peek(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(p) - 'token_hash' from pending_signups p
  where p.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') and p.expires_at >= now();
$$;

/** Takes the link for the button press, so two presses can't both open a portal. */
create or replace function signup_claim(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p pending_signups;
begin
  update pending_signups set claimed_at = now()
  where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') and expires_at >= now()
    and (claimed_at is null or claimed_at < now() - interval '2 minutes')
  returning * into p;
  return case when p.email is null then null else to_jsonb(p) - 'token_hash' end;
end $$;

/** After the press: the link is spent, or handed back when the portal could not be opened. */
create or replace function signup_settle(p_token text, p_opened boolean) returns void
language plpgsql security definer set search_path = public as $$
declare h text := encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
begin
  if p_opened then delete from pending_signups where token_hash = h;
  else update pending_signups set claimed_at = null where token_hash = h; end if;
end $$;

/** Members' addresses nobody has confirmed. The portal sends them nothing until they do. */
create or replace function unconfirmed_emails() returns setof text
language sql stable security definer set search_path = public as $$
  select distinct lower(u.email) from auth.users u join memberships m on m.user_id = u.id where u.email_confirmed_at is null;
$$;

/** For Admin: who in this organization was invited and hasn't confirmed. */
create or replace function unconfirmed_members(p_org uuid) returns setof uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() and not exists (select 1 from memberships where org_id = p_org and user_id = auth.uid() and role in ('champion', 'owner', 'admin'))
    then return; end if;
  return query select u.id from auth.users u join memberships m on m.user_id = u.id where m.org_id = p_org and u.email_confirmed_at is null;
end $$;

revoke execute on function signup_hold(text, text, text, text, jsonb, text, text), signup_peek(text), signup_claim(text),
  signup_settle(text, boolean), unconfirmed_emails(), unconfirmed_members(uuid) from public, anon, authenticated;
grant execute on function signup_hold(text, text, text, text, jsonb, text, text), signup_peek(text), signup_claim(text),
  signup_settle(text, boolean), unconfirmed_emails() to service_role;
grant execute on function unconfirmed_members(uuid) to authenticated;

select cron.schedule('expired-signups', '23 8 * * *', 'delete from public.pending_signups where expires_at < now()');

notify pgrst, 'reload schema';
