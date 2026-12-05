-- R9.16 Rhythm emails: a rhythm sends its system's Before and After rituals
-- by email at the days it sets, and Send now sends one at once. Behind a
-- per-org switch only the super user turns on; each person can turn meeting
-- emails off. Every send is logged so it goes out once. Additive.

alter table organizations add column if not exists rhythm_emails_enabled boolean not null default false;

create or replace function organizations_guard_switch()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Direct SQL (no signed-in user) is the platform's own; anyone signed in must be the super user.
  if auth.uid() is not null and not is_platform_admin() then
    if new.execute_enabled is distinct from old.execute_enabled then new.execute_enabled := old.execute_enabled; end if;
    if new.rhythms_enabled is distinct from old.rhythms_enabled then new.rhythms_enabled := old.rhythms_enabled; end if;
    if new.rhythm_emails_enabled is distinct from old.rhythm_emails_enabled then new.rhythm_emails_enabled := old.rhythm_emails_enabled; end if;
  end if;
  return new;
end $$;

-- Meeting emails: invites, RSVPs, check-ins, status requests, items owned and recaps.
alter table memberships add column if not exists meeting_emails boolean not null default true;
create or replace function set_my_meeting_emails(p_on boolean)
returns void language sql security definer set search_path = public as $$
  update memberships set meeting_emails = p_on where user_id = auth.uid();
$$;
grant execute on function set_my_meeting_emails(boolean) to authenticated;

-- One row per Before or After ritual sent for a session date.
create table if not exists rhythm_sends (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  rhythm_id   uuid not null references rhythms(id) on delete cascade,
  ritual_id   uuid not null references rituals(id) on delete cascade,
  part        text not null check (part in ('before','after')),
  on_date     date not null,
  sent_at     timestamptz not null default now(),
  sent_by     uuid references auth.users(id) on delete set null,
  recipients  int not null default 0,
  unique (rhythm_id, ritual_id, part, on_date)
);
alter table rhythm_sends enable row level security;
drop policy if exists "see rhythm sends" on rhythm_sends;
create policy "see rhythm sends" on rhythm_sends for select using (is_member(org_id));
-- Written by the rhythm-emails function with the service role only.
