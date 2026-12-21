-- R10.12: each person can turn off Miles's brief (the day before a rhythm
-- meets) and keep their other meeting emails. On unless turned off; turning
-- meeting emails off still stops the brief too.
alter table memberships add column if not exists brief_emails boolean not null default true;

create or replace function set_my_brief_emails(p_on boolean) returns void
language sql security definer set search_path = public as $$
  update memberships set brief_emails = coalesce(p_on, true) where user_id = auth.uid();
$$;
revoke execute on function set_my_brief_emails(boolean) from public, anon;
grant execute on function set_my_brief_emails(boolean) to authenticated;
