-- R10.7: the daily digest. One email a day with what happened on the records
-- you follow, from the notifications table. On unless you turn it off, and
-- the all-email opt-out still wins.
alter table memberships add column if not exists digest_emails boolean not null default true;

create or replace function set_my_digest_emails(p_on boolean) returns void
language sql security definer set search_path = public as $$
  update memberships set digest_emails = coalesce(p_on, true) where user_id = auth.uid();
$$;
grant execute on function set_my_digest_emails(boolean) to authenticated;
