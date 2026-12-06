-- R9.21 Emails asking people to answer an async run (and the reminder before
-- it closes) have their own opt-out in Email preferences, apart from portal
-- email and meeting emails. On unless turned off. Additive.

alter table memberships add column if not exists async_emails boolean not null default true;

create or replace function set_my_async_emails(p_on boolean)
returns void language sql security definer set search_path = public as $$
  update memberships set async_emails = p_on where user_id = auth.uid();
$$;
grant execute on function set_my_async_emails(boolean) to authenticated;

-- When an async run was last emailed, and how many it went to.
alter table iterations add column if not exists async_emailed_at timestamptz;
alter table iterations add column if not exists async_emailed int;
