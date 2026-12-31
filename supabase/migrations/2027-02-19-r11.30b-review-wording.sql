-- R11.30: the wording a choice started from is never listed again as other wording, and a review makes no proposals.
-- Recaps already written keep what they say. Runs after r11.30a. Safe to run twice.

create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if position(now_ in d) > 0 then return; end if;
  if position(was in d) = 0 then raise exception 'Nothing to change in %: %', fn, was; end if;
  execute replace(d, was, now_);
end $$;

select pg_temp.patch('review_finish(uuid)', $a$        and btrim(words) is distinct from btrim(coalesce(v.description, ''))) x;$a$,
$a$        and btrim(words) is distinct from btrim(coalesce(v.description, ''))
        and btrim(words) is distinct from btrim(coalesce(ch ->> 'from_text', ''))) x;$a$);

select pg_temp.patch('review_finish(uuid)', $a$    -- Wordings not used become proposals on the behavior, with no author.
    made := 0;
    if a is distinct from 'archive' then
      for wording in select x.words from (select distinct btrim(words) words from review_marks
          where iteration_id = p_iteration and target = b.id and words is not null
            and btrim(words) is distinct from btrim(b.description) and btrim(words) is distinct from btrim(case when a = 'accept' then tx else b.description end)) x order by md5(x.words) loop
        continue when exists (select 1 from proposals where org_id = o and kind = 'behavior' and record_id = b.id and state = 'open' and btrim(body) = wording);
        insert into proposals (org_id, kind, record_id, type, body, user_id, from_review) values (o, 'behavior', b.id, 'change', wording, null, true);
        made := made + 1;
      end loop;
    end if;
    if made > 0 then other := other || jsonb_build_object('title', b.number || '. ' || nm, 'proposals', made); end if;$a$,
$a$    -- Wording for a behavior that wasn't used shows in the recap only, like a value's. A review makes no proposals.
    select coalesce(jsonb_agg(w order by md5(w)), '[]') into lines from (select distinct btrim(words) w from review_marks
      where iteration_id = p_iteration and target = b.id and words is not null
        and btrim(words) is distinct from btrim(case when a = 'accept' then tx else b.description end)
        and btrim(words) is distinct from btrim(b.description)
        and btrim(words) is distinct from btrim(coalesce(ch ->> 'from_text', ''))) x;
    if jsonb_array_length(lines) > 0 then other := other || jsonb_build_object('title', b.number || '. ' || nm, 'lines', lines); end if;$a$);

notify pgrst, 'reload schema';
