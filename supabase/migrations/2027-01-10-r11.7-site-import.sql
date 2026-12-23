-- R11.7: the surveys that lived on horizonlinegroup.com move into the surveys app. An admin exports them from the
-- website plugin and import_site_checks() copies them in. Running it again adds only what is new.
--
-- Someone without an account yet keeps everything: their surveys still take answers, and their saved results wait in a
-- table nobody can read. Both become theirs the first time they sign in from an emailed link with that address.
-- A "confirmed" flag alone is not enough, because accounts made for people in the portal carry it without any email.

alter table check_surveys alter column owner_id drop not null;
alter table check_surveys add column if not exists pending_email text;
alter table check_surveys add column if not exists owner_name text;
alter table check_surveys drop constraint if exists check_surveys_has_owner;
alter table check_surveys add constraint check_surveys_has_owner check (owner_id is not null or pending_email is not null);
create index if not exists check_surveys_pending on check_surveys (pending_email) where pending_email is not null;

-- The website kept longer notes beside a saved result.
alter table check_results drop constraint if exists check_results_comment_check;
alter table check_results add constraint check_results_comment_check check (length(comment) <= 2000);

/** Saved results whose owner has no account yet. */
create table if not exists check_held (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  kind text not null check (kind in ('team', 'inspire', 'maturity')),
  answers smallint[] not null,
  comment text not null default '',
  mix jsonb not null default '[]',
  taken_at timestamptz not null
);
create index if not exists check_held_email on check_held (email);
alter table check_held enable row level security;

/** What has already been copied, so a second run skips it, even if its owner has since removed it. */
create table if not exists check_imported (
  source text primary key,
  survey_id uuid references check_surveys on delete set null
);
alter table check_imported enable row level security;

revoke all on check_held, check_imported from anon, authenticated;

create or replace function check_info(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', s.code, 'kind', s.kind, 'label', s.label, 'closed', s.closed,
    'leader', coalesce(nullif(split_part(coalesce(account_name(s.owner_id), s.owner_name, ''), ' ', 1), ''), 'your team lead'),
    'orgName', (select o.name from organizations o where o.id = s.org_id), 'mine', coalesce(s.owner_id = auth.uid(), false))
  from check_surveys s where s.code = lower(trim(p_code));
$$;

/** Hands over what waited for this address. Only a session that began from an emailed link counts. */
create or replace function claim_site_results() returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); mail text; n int := 0; m int := 0;
begin
  if me is null or not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) a
    where a ->> 'method' in ('otp', 'magiclink', 'recovery', 'invite', 'email/signup')) then return 0; end if;
  select lower(email) into mail from auth.users where id = me and email_confirmed_at is not null;
  if mail is null then return 0; end if;
  update check_surveys set owner_id = me, pending_email = null where pending_email = mail and owner_id is null;
  get diagnostics n = row_count;
  with gone as (delete from check_held where email = mail returning *)
  insert into check_results (user_id, kind, answers, comment, mix, taken_at) select me, kind, answers, comment, mix, taken_at from gone;
  get diagnostics m = row_count;
  return n + m;
end $$;

create or replace function site_numbers(j jsonb) returns smallint[] language sql immutable as $$
  select case when jsonb_typeof(j) = 'array' then (select array_agg(case when v ~ '^[0-9]$' then v::smallint else 0 end order by n) from jsonb_array_elements_text(j) with ordinality e(v, n)) end;
$$;

/**
 * Copies one website export: {records: [{id, kind, code, owner, token, created, payload}], names: {email: name}}.
 * Returns counts only, never an address.
 */
create or replace function import_site_checks(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r record; x record; k text; code_new text; code_old text; src text; sid uuid; uid uuid; mail text; base smallint[]; a smallint[];
  notes jsonb; shift int; n int; t timestamptz;
  surveys int := 0; answers int := 0; invites int := 0; results int := 0; held int := 0; clashes int := 0; skipped int := 0;
begin
  if jsonb_typeof(p -> 'records') is distinct from 'array' then raise exception 'That is not a website export.'; end if;
  create temp table imp on commit drop as
    select * from jsonb_to_recordset(p -> 'records') as t(id bigint, kind text, code text, owner text, token text, created bigint, payload jsonb);

  for r in select * from imp where kind in ('tc_code', 'lm_req') order by id loop
    code_old := r.code;
    mail := lower(trim(coalesce(r.owner, '')));
    if r.kind = 'tc_code' then
      k := 'team'; code_new := code_old;
      base := site_numbers(r.payload -> 'base' -> 'r' -> 'answers');
      if not check_fits(k, base) then base := null; end if;
    else
      k := case when r.payload ->> 'check' = 'cen' then 'inspire' else 'maturity' end;
      base := site_numbers(r.payload -> 'self' -> case k when 'inspire' then 'cs' else 'answers' end);
      -- A team survey with the same code keeps it. The website works out the same new code for old links.
      code_new := code_old || case when exists (select 1 from imp i where i.kind = 'tc_code' and i.code = code_old) then '-' || k else '' end;
    end if;
    if coalesce(code_old, '') = '' or mail = '' or (k <> 'team' and not check_fits(k, base)) then skipped := skipped + 1; continue; end if;

    src := 'site:' || r.kind || ':' || r.id;
    if exists (select 1 from check_imported where source = src) then
      select survey_id into sid from check_imported where source = src;
      if sid is null then continue; end if; -- its owner removed it
    elsif exists (select 1 from check_surveys where code = code_new) then
      clashes := clashes + 1; continue;
    else
      select id into uid from auth.users where lower(email) = mail and email_confirmed_at is not null limit 1;
      t := coalesce(to_timestamp(nullif(r.created, 0) / 1000.0), now());
      insert into check_surveys (code, kind, owner_id, pending_email, owner_name, label, base, created_at)
      values (code_new, k, uid, case when uid is null then mail end,
        coalesce(nullif(p -> 'names' ->> mail, ''), case when coalesce(r.payload ->> 'leaderName', '') not like '%@%' then r.payload ->> 'leaderName' end),
        coalesce(nullif(left(trim(r.payload ->> 'label'), 120), ''), code_new), base, t) returning id into sid;
      insert into check_imported values (src, sid);
      surveys := surveys + 1;
    end if;

    if coalesce((r.payload ->> 'closed')::boolean, false) then
      update check_surveys set closed = true, closed_at = coalesce(closed_at, created_at) where id = sid and not closed;
    end if;
    if k = 'team' then
      select site_numbers(i.payload -> 'r' -> 'answers') into a from imp i where i.kind = 'tc_leader' and i.code = code_old order by i.id desc limit 1;
      if check_fits('team', a) then update check_surveys set leader = a where id = sid and leader is null; end if;
    end if;

    for x in select * from imp i where i.kind = case k when 'team' then 'tc_resp' else 'lm_resp' end and i.code = code_old order by i.id loop
      src := 'site:resp:' || x.id;
      if exists (select 1 from check_imported where source = src) then continue; end if;
      a := site_numbers(case k when 'team' then x.payload -> 'r' -> 'answers' when 'inspire' then x.payload -> 'cs' else x.payload -> 'answers' end);
      if not check_fits(k, a) then skipped := skipped + 1; continue; end if;
      -- The website numbers a leader's comments across both checks: 0-17 are the 6Cs, 18-27 are maturity.
      shift := case k when 'maturity' then 18 else 0 end;
      notes := '{}';
      if jsonb_typeof(x.payload -> 'comments') = 'object' then
        select coalesce(jsonb_object_agg((e.key::int - shift)::text, left(trim(e.value), 300)), '{}') into notes
        from jsonb_each_text(x.payload -> 'comments') e
        where case when e.key ~ '^[0-9]{1,2}$' then e.key::int - shift between 0 and array_length(a, 1) - 1 else false end and trim(coalesce(e.value, '')) <> '';
      end if;
      select count(*) into n from check_answers where survey_id = sid;
      insert into check_answers (survey_id, batch, answers, comment, checkin, notes)
      values (sid, n / 3, a, left(trim(coalesce(x.payload ->> 'comment', '')), 500),
        case when x.payload ->> 'checkin' in ('none', '1', '2-3', '4+') then x.payload ->> 'checkin' else '' end, notes);
      insert into check_imported values (src, sid);
      answers := answers + 1;
    end loop;

    for x in select * from imp i where i.kind = case k when 'team' then 'tc_invite' else 'lm_invite' end and i.code = code_old order by i.id loop
      mail := lower(trim(coalesce(x.payload ->> 'email', '')));
      if mail = '' or coalesce(x.token, '') = '' then continue; end if;
      src := 'site:inv:' || x.id;
      if exists (select 1 from check_imported where source = src) then
        if coalesce((x.payload ->> 'responded')::boolean, false) then update check_invites set responded = true where survey_id = sid and token = x.token; end if;
        continue;
      end if;
      insert into check_invites (survey_id, email, token, sent_at, responded)
      values (sid, mail, case when exists (select 1 from check_invites where token = x.token) then replace(gen_random_uuid()::text, '-', '') else x.token end,
        coalesce(to_timestamp((x.payload ->> 'sentAt')::numeric / 1000.0), now()), coalesce((x.payload ->> 'responded')::boolean, false))
      on conflict (survey_id, email) do update set responded = check_invites.responded or excluded.responded;
      insert into check_imported values (src, sid);
      invites := invites + 1;
    end loop;
  end loop;

  for r in select * from imp where kind in ('lm_result', 'tc_result') order by id loop
    src := 'site:res:' || r.id;
    if exists (select 1 from check_imported where source = src) then continue; end if;
    mail := lower(trim(coalesce(r.owner, '')));
    k := case when r.kind = 'tc_result' then 'team' when r.payload ->> 'check' = 'cen' then 'inspire' else 'maturity' end;
    a := site_numbers(case k when 'team' then r.payload -> 'r' -> 'answers' when 'inspire' then r.payload -> 'cs' else r.payload -> 'answers' end);
    if mail = '' or not check_fits(k, a) then skipped := skipped + 1; continue; end if;
    t := coalesce(case when r.payload ->> 'completed_at' ~ '^\d{4}-\d\d-\d\dT' then (r.payload ->> 'completed_at')::timestamptz end,
      case when r.payload ->> 'ts' ~ '^\d{12,14}$' then to_timestamp((r.payload ->> 'ts')::numeric / 1000.0) end,
      to_timestamp(nullif(r.created, 0) / 1000.0), now());
    notes := case when jsonb_typeof(r.payload -> 'mix') = 'array' and length((r.payload -> 'mix')::text) < 20000 then r.payload -> 'mix' else '[]'::jsonb end;
    select id into uid from auth.users where lower(email) = mail and email_confirmed_at is not null limit 1;
    if uid is null then
      insert into check_held (email, kind, answers, comment, mix, taken_at)
      values (mail, k, a, left(coalesce(r.payload ->> 'note', r.payload ->> 'comment', ''), 2000), notes, t);
      held := held + 1;
    else
      insert into check_results (user_id, kind, answers, comment, mix, taken_at)
      values (uid, k, a, left(coalesce(r.payload ->> 'note', r.payload ->> 'comment', ''), 2000), notes, t);
      results := results + 1;
    end if;
    insert into check_imported values (src, null);
  end loop;

  drop table imp;
  return jsonb_build_object('surveys', surveys, 'answers', answers, 'invites', invites, 'results_matched', results, 'results_waiting', held,
    'surveys_waiting', (select count(*) from check_surveys where pending_email is not null), 'code_clashes', clashes, 'skipped', skipped);
end $$;

revoke execute on function claim_site_results(), site_numbers(jsonb), import_site_checks(jsonb) from public, anon, authenticated;
grant execute on function claim_site_results() to authenticated;
grant execute on function import_site_checks(jsonb) to service_role;

notify pgrst, 'reload schema';
