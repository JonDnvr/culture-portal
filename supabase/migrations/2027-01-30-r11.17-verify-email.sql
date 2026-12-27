-- R11.17: an email address is shown to be its owner's before an account opens anything. Every link that confirms a new
-- account is ours: hashed, single use, good for 4 days, and renewable from the page it opens. Supabase's own links
-- can't last that long (one project-wide setting, also used by password reset). No foreign keys.

create table if not exists email_links (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email) and length(email) <= 200),
  kind text not null check (kind in ('trial', 'invite', 'join', 'account')),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  claimed_at timestamptz,
  used_at timestamptz,
  user_id uuid,          -- the unconfirmed account; a trial has none until the button is pressed
  org_id uuid,
  details jsonb not null default '{}',   -- what a new link needs to say and do: names, role, where they were headed
  unique (email, kind)
);
alter table email_links enable row level security;
revoke all on email_links from anon, authenticated;

create or replace function link_token() returns text language sql volatile as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
$$;
create or replace function link_hash(p text) returns text language sql immutable as $$
  select encode(sha256(convert_to(coalesce(p, ''), 'UTF8')), 'hex');
$$;

/**
 * Makes the link for an address, replacing any earlier one of the same kind, and returns its token. A trial is limited
 * here (anyone can fill in the form); the other callers are limited where they are. proven is true only when p_invite
 * is a personal survey invitation we sent to this same address.
 */
create or replace function link_hold(p_kind text, p_email text, p_user uuid default null, p_org uuid default null,
  p_details jsonb default '{}', p_invite text default null, p_ip text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); t text := link_token();
begin
  if p_kind = 'trial' and (not within_limit('signupip:' || md5(coalesce(p_ip, '')), 20, interval '1 hour')
    or not within_limit('signup:' || md5(e), 4, interval '1 hour') or not within_limit('signupday:' || md5(e), 10, interval '1 day'))
    then raise exception 'Too many tries. Wait an hour, then ask again.'; end if;
  delete from email_links where expires_at < now() - interval '90 days';
  insert into email_links (email, kind, token_hash, expires_at, user_id, org_id, details)
  values (e, p_kind, link_hash(t), now() + interval '4 days', p_user, p_org,
    case when jsonb_typeof(p_details) = 'object' and length(p_details::text) <= 3000 then p_details else '{}' end)
  on conflict (email, kind) do update set token_hash = excluded.token_hash, created_at = now(), expires_at = excluded.expires_at,
    claimed_at = null, used_at = null, user_id = excluded.user_id, org_id = excluded.org_id, details = excluded.details;
  return jsonb_build_object('token', t, 'proven',
    exists (select 1 from check_invites i where i.token = nullif(p_invite, '') and lower(i.email) = e));
end $$;

/**
 * What the page behind a link finds: live, expired, used, removed (the invitation or request it came from is gone) or
 * unknown (never ours, or replaced by a newer one). Reading it uses nothing up, so a mail scanner can open the link.
 */
create or replace function link_state(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l email_links; s text;
begin
  select * into l from email_links where token_hash = link_hash(p_token);
  if l.id is null then return jsonb_build_object('state', 'unknown'); end if;
  s := case
    when l.used_at is not null or exists (select 1 from auth.users u where u.id = l.user_id and u.email_confirmed_at is not null) then 'used'
    when l.kind <> 'trial' and not exists (select 1 from auth.users u where u.id = l.user_id) then 'removed'
    when l.kind = 'invite' and not exists (select 1 from memberships m where m.user_id = l.user_id and m.org_id = l.org_id) then 'removed'
    when l.kind = 'join' and not exists (select 1 from memberships m where m.user_id = l.user_id and m.org_id = l.org_id)
      and not exists (select 1 from access_requests r where r.user_id = l.user_id and r.org_id = l.org_id and r.status = 'pending') then 'removed'
    when l.expires_at < now() then 'expired'
    else 'live' end;
  return jsonb_build_object('state', s, 'kind', l.kind, 'email', l.email, 'user_id', l.user_id, 'details', l.details,
    'org_name', coalesce((select o.name from organizations o where o.id = l.org_id), l.details ->> 'orgName', ''));
end $$;

/** Takes a live link for the button press, so two presses can't both act. Null if it can't be taken. */
create or replace function link_claim(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st jsonb := link_state(p_token);
begin
  if st ->> 'state' <> 'live' then return st; end if;
  update email_links set claimed_at = now()
  where token_hash = link_hash(p_token) and (claimed_at is null or claimed_at < now() - interval '2 minutes');
  if not found then return jsonb_build_object('state', 'unknown'); end if;
  return st;
end $$;

/** After the press: the link is spent, or handed back when it could not be acted on. */
create or replace function link_settle(p_token text, p_done boolean) returns void
language sql security definer set search_path = public as $$
  update email_links set claimed_at = null, used_at = case when p_done then now() end where token_hash = link_hash(p_token);
$$;

/** "Send me a new link" on an expired one. Same address and details; the old token stops working. */
create or replace function link_renew(p_token text, p_ip text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare st jsonb := link_state(p_token); t text := link_token(); e text := st ->> 'email';
begin
  if st ->> 'state' <> 'expired' then return st; end if;
  if not within_limit('renewip:' || md5(coalesce(p_ip, '')), 10, interval '1 hour') or not within_limit('renew:' || md5(e), 3, interval '1 hour')
    or not within_limit('renewday:' || md5(e), 6, interval '1 day')
    then raise exception 'Too many tries. Wait an hour, then ask again.'; end if;
  update email_links set token_hash = link_hash(t), expires_at = now() + interval '4 days', claimed_at = null where token_hash = link_hash(p_token);
  return st || jsonb_build_object('state', 'renewed', 'token', t);
end $$;

/** The new one could not be emailed: the expired link is the one in their inbox again, so they can ask once more. */
create or replace function link_restore(p_old text, p_new text) returns void
language sql security definer set search_path = public as $$
  update email_links set token_hash = link_hash(p_old), expires_at = now() - interval '1 second' where token_hash = link_hash(p_new);
$$;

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

revoke execute on function link_token(), link_hash(text), link_hold(text, text, uuid, uuid, jsonb, text, text), link_state(text), link_claim(text),
  link_settle(text, boolean), link_renew(text, text), link_restore(text, text), unconfirmed_emails(), unconfirmed_members(uuid) from public, anon, authenticated;
grant execute on function link_token(), link_hash(text), link_hold(text, text, uuid, uuid, jsonb, text, text), link_state(text), link_claim(text),
  link_settle(text, boolean), link_renew(text, text), link_restore(text, text), unconfirmed_emails() to service_role;
grant execute on function unconfirmed_members(uuid) to authenticated;

select cron.schedule('old-email-links', '23 8 * * *', 'delete from public.email_links where expires_at < now() - interval ''90 days''');

notify pgrst, 'reload schema';
