-- R9.17 Rhythm emails go out once a morning, at a time each org sets
-- (7:30 Mountain to start), and right after a session is saved. Before and
-- After are whole days: Before 1 day or more, After 0 days (when the session
-- is saved) or more. Additive, apart from rounding existing days.
--
-- Each project keeps the function's address and the job's secret in Vault:
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/rhythm-emails', 'rhythm_emails_url');
--   select vault.create_secret('<the RHYTHM_CRON_SECRET>', 'rhythm_cron_secret');

alter table organizations add column if not exists rhythm_email_time time not null default '07:30';

-- Whole days. A Before set to the same day, or to minutes, becomes 1 day before.
update ritual_systems set delay_minutes = -greatest(1, round(abs(delay_minutes) / 1440.0))::int * 1440
 where part = 'before' and delay_minutes is not null;
update rhythm_rituals set delay_minutes = -greatest(1, round(abs(delay_minutes) / 1440.0))::int * 1440
 where part = 'before' and delay_minutes is not null;
update ritual_systems set delay_minutes = round(abs(delay_minutes) / 1440.0)::int * 1440
 where part = 'after' and delay_minutes is not null;
update rhythm_rituals set delay_minutes = round(abs(delay_minutes) / 1440.0)::int * 1440
 where part = 'after' and delay_minutes is not null;

-- Calls the rhythm-emails function with the job's secret, from Vault.
create or replace function call_rhythm_emails(p_body jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare u text; s text;
begin
  select decrypted_secret into u from vault.decrypted_secrets where name = 'rhythm_emails_url';
  select decrypted_secret into s from vault.decrypted_secrets where name = 'rhythm_cron_secret';
  if u is null or s is null then return; end if;
  perform net.http_post(url := u, body := p_body,
    headers := jsonb_build_object('x-cron-secret', s, 'Content-Type', 'application/json'));
end $$;
revoke execute on function call_rhythm_emails(jsonb) from public, anon, authenticated;

-- One job per org at its time. Mountain time is UTC-6 in summer and UTC-7 in
-- winter, so it runs at both UTC hours; the run an hour early finds nothing due.
create or replace function schedule_rhythm_emails(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o organizations; h int; m int; v_job text := 'rhythm-emails-' || p_org;
begin
  perform cron.unschedule(j.jobname) from cron.job j where j.jobname = v_job;
  select * into o from organizations where id = p_org;
  if o.id is null or not o.rhythm_emails_enabled or not o.rhythms_enabled then return; end if;
  h := extract(hour from o.rhythm_email_time)::int;
  m := extract(minute from o.rhythm_email_time)::int;
  perform cron.schedule(v_job, format('%s %s,%s * * *', m, (h + 6) % 24, (h + 7) % 24),
    format('select call_rhythm_emails(%L::jsonb)', jsonb_build_object('orgId', p_org)::text));
end $$;
revoke execute on function schedule_rhythm_emails(uuid) from public, anon, authenticated;

create or replace function organizations_rhythm_emails_job()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.rhythm_email_time is distinct from old.rhythm_email_time
     or new.rhythm_emails_enabled is distinct from old.rhythm_emails_enabled
     or new.rhythms_enabled is distinct from old.rhythms_enabled then
    perform schedule_rhythm_emails(new.id);
  end if;
  return new;
end $$;
drop trigger if exists organizations_rhythm_emails_job on organizations;
create trigger organizations_rhythm_emails_job after update on organizations
  for each row execute function organizations_rhythm_emails_job();

-- A rhythm's session saved (recorded, published, or a live session ended)
-- sends its After rituals set to 0 days.
create or replace function iterations_rhythm_emails()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.rhythm_id is null or new.scheduled_for is null or new.parent_id is not null
     or new.is_draft or new.status = 'live' then return new; end if;
  if tg_op = 'UPDATE' and not ((old.is_draft and not new.is_draft) or (old.status = 'live')) then return new; end if;
  if exists (select 1 from organizations o where o.id = new.org_id and o.rhythm_emails_enabled and o.rhythms_enabled) then
    perform call_rhythm_emails(jsonb_build_object('orgId', new.org_id, 'rhythmId', new.rhythm_id, 'onDate', new.scheduled_for, 'event', 'session'));
  end if;
  return new;
end $$;
drop trigger if exists iterations_rhythm_emails on iterations;
create trigger iterations_rhythm_emails after insert or update of status, is_draft on iterations
  for each row execute function iterations_rhythm_emails();

-- The every-five-minutes job from R9.16 is replaced by the jobs above.
select cron.unschedule(jobname) from cron.job where jobname = 'rhythm-emails';
select schedule_rhythm_emails(id) from organizations where rhythm_emails_enabled and rhythms_enabled;
