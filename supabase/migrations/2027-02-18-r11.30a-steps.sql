-- R11.30: the round goes forward. A step run or recorded passes over any earlier one not done, and every step can
-- be run again. Runs after r11.29. Safe to run twice.

-- A function changed where it stands: `was` becomes `now_`. Skipped when already there; fails loudly when neither is.
create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if position(now_ in d) > 0 then return; end if;
  if position(was in d) = 0 then raise exception 'Nothing to change in %: %', fn, was; end if;
  execute replace(d, was, now_);
end $$;

-- The same rule as passedSteps in _shared/trialTips.js: the furthest step with a `how`, practice aside, passes over
-- every earlier one not done in this round or before.
create or replace function culture_round_skips(st jsonb)
returns text[] language sql immutable set search_path = public as $$
  with ord(k, i) as (values ('gather', 1), ('refine', 2), ('review', 3), ('launch', 4), ('practice', 5))
  select coalesce(array_agg(o.k order by o.i), '{}') from ord o
   where o.i < (select max(a.i) from ord a where a.k <> 'practice' and st -> a.k ->> 'how' is not null)
     and st ? o.k and not coalesce((st -> o.k ->> 'done')::boolean, false) and not coalesce((st -> o.k ->> 'before')::boolean, false);
$$;
revoke execute on function culture_round_skips(jsonb) from public, anon, authenticated;

select pg_temp.patch('culture_round_steps(uuid)', $a$  return st;$a$,
  $a$  foreach k in array culture_round_skips(st) loop
    st := jsonb_set(st, array[k, 'skipped'], 'true');
  end loop;
  return st;$a$);

create or replace function culture_round_finished(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from jsonb_each(culture_round_steps(o)) s
    where not coalesce((s.value ->> 'optional')::boolean, false) and not coalesce((s.value ->> 'skipped')::boolean, false)
      and not (s.value ->> 'done')::boolean and not (s.value ->> 'before')::boolean);
$$;
revoke execute on function culture_round_finished(uuid) from public, anon, authenticated;

-- The 30-day guide asks whether Refine was run, apart from whether anything is written.
select pg_temp.patch('trial_facts(uuid, uuid)', $a$'plan', g.billing_cycle is not null,$a$,
  $a$'plan', g.billing_cycle is not null,
    'refine_run', culture_evidence(o, 'refine', '-infinity', 'infinity') is not null,$a$);

notify pgrst, 'reload schema';
