-- R9.24 One log for records emailed by hand: a story, a recognition or a Value
-- award, each email sent and to how many. Pages show the latest as "Emailed
-- to n · date", as rhythm rows and async runs do from their own logs. Additive.

create table if not exists record_emails (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  kind       text not null check (kind in ('story', 'recognition', 'award')),
  record_id  uuid not null,
  sent_by    uuid references auth.users(id) on delete set null,
  recipients int not null default 0,
  sent_at    timestamptz not null default now()
);
create index if not exists record_emails_record on record_emails (record_id, sent_at desc);
alter table record_emails enable row level security;
drop policy if exists "members read record emails" on record_emails;
create policy "members read record emails" on record_emails for select using (is_member(org_id));
drop policy if exists "members log their own emails" on record_emails;
create policy "members log their own emails" on record_emails for insert with check (sent_by = auth.uid() and is_member(org_id));
