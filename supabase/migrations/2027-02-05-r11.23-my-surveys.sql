-- R11.23: My surveys. A new portal can be offered the people someone invited to answer their survey (their own or a
-- leader check), my_checks says which result each survey compares with, and the sign-up function can ask whether a
-- limit is used up without using it. Safe to run twice. Run it before the functions, and the functions before the site.

-- The portal made after its owner asked to bring the people. No foreign key: a second link to organizations would
-- break embeds, and a portal since removed simply matches nobody.
alter table check_surveys add column if not exists people_org uuid;

/** Your surveys of one kind, newest first; every kind when it is null. Each says which answers it compares with. */
create or replace function my_checks(p_kind text default 'team') returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(check_state(s) || jsonb_build_object('base', to_jsonb(s.base)) order by s.created_at desc), '[]')
  from check_surveys s where s.owner_id = auth.uid() and (p_kind is null or s.kind = p_kind);
$$;

-- A leader check may be carried too, for its people only: check_claim never shares it or its scores.
create or replace function check_carry(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare s check_surveys := my_check(p_code);
begin
  if s.org_id is null then update check_surveys set carry_at = now() where id = s.id; end if;
end $$;

/**
 * For an organization the caller champions, made after they asked: their carried team surveys are attached to it, and
 * every carried survey is marked so its invited people can be listed there. Once: the mark is cleared. A leader check
 * is never attached. Returns how many surveys were attached. Results still show only after 3 answers (team_checks).
 */
create or replace function check_claim(p_org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare made timestamptz; t uuid; n int := 0;
begin
  select o.created_at into made from organizations o join memberships m on m.org_id = o.id
   where o.id = p_org and m.user_id = auth.uid() and m.role = 'champion';
  if made is null then return 0; end if;
  if exists (select 1 from check_surveys where owner_id = auth.uid() and kind in ('team', 'culture') and org_id is null and carry_at <= made) then
    insert into teams (org_id, name, created_by) values (p_org, 'Our team', auth.uid()) on conflict do nothing returning id into t;
    if t is null then
      select id into t from teams where org_id = p_org and lower(name) = 'our team';
    else
      insert into team_members (team_id, org_id, user_id, added_by, seen_at) values (t, p_org, auth.uid(), auth.uid(), now());
    end if;
    update check_surveys set org_id = p_org, team_id = t, people_org = p_org, carry_at = null
     where owner_id = auth.uid() and kind in ('team', 'culture') and org_id is null and carry_at <= made;
    get diagnostics n = row_count;
  end if;
  update check_surveys set people_org = p_org, carry_at = null
   where owner_id = auth.uid() and kind in ('inspire', 'maturity') and carry_at <= made;
  return n;
end $$;

/**
 * The people the champion invited to the surveys they brought here, for them to look over before anyone is invited to
 * the portal. Everyone invited is listed, never who answered. Their own address and anyone already in or asked in is
 * left out.
 */
create or replace function check_invited(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.email order by x.email), '[]') from (
    select distinct lower(i.email) as email
      from check_surveys s join check_invites i on i.survey_id = s.id
     where s.owner_id = auth.uid() and s.people_org = p_org
       and exists (select 1 from memberships m where m.org_id = p_org and m.user_id = auth.uid() and m.role = 'champion')
       and lower(i.email) is distinct from (select lower(u.email) from auth.users u where u.id = auth.uid())
       and not exists (select 1 from memberships m where m.org_id = p_org and lower(m.email) = lower(i.email))
       and not exists (select 1 from org_invites v where v.org_id = p_org and lower(v.email) = lower(i.email))
  ) x;
$$;

/** Has this limit been used up? Unlike within_limit, asking doesn't count. */
create or replace function limit_reached(p_key text, p_max int, p_window interval) returns boolean
language sql stable security definer set search_path = public as $$
  select count(*) >= p_max from rate_hits where key = p_key and at > now() - p_window;
$$;

revoke execute on function my_checks(text), check_carry(text), check_claim(uuid), check_invited(uuid), limit_reached(text, int, interval) from public, anon, authenticated;
grant execute on function my_checks(text), check_carry(text), check_claim(uuid), check_invited(uuid) to authenticated;
grant execute on function limit_reached(text, int, interval) to service_role;

notify pgrst, 'reload schema';
