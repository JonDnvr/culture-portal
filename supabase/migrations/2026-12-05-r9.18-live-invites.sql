-- R9.18 Who a live session is for: its team or rhythm's people, whoever
-- started or leads it, and anyone the facilitator invites. They see it is
-- live in the portal; nobody else is told. Additive.

alter table iterations add column if not exists live_invites uuid[] not null default '{}';

-- The facilitator invites people, or takes an invitation back.
create or replace function live_invite(p_iteration uuid, p_users uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_lead_session(p_iteration) then raise exception 'Only whoever leads the session invites people.'; end if;
  update iterations set live_invites = coalesce(p_users, '{}') where id = p_iteration;
end $$;
grant execute on function live_invite(uuid, uuid[]) to authenticated;
