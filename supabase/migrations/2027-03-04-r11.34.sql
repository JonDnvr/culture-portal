-- R11.34. Safe to apply while R11.33 is live, and safe to run twice: everything here adds to what is there.

/* ---------------------------------------------------------------- your own reaction on list rows */

do $$
declare d text; was text := $a$'followers', coalesce(fc.n, 0), 'stories'$a$;
  now_ text := $a$'followers', coalesce(fc.n, 0), 'mine', (select x.reaction from record_reactions x where x.record_id = ids.id and x.comment_id is null and x.user_id = auth.uid() limit 1), 'stories'$a$;
begin
  d := replace(pg_get_functiondef('record_counts(uuid)'::regprocedure), E'\r', '');
  if position(now_ in d) > 0 then return; end if;
  if position(was in d) = 0 then raise exception 'Nothing to change in record_counts'; end if;
  execute replace(d, was, now_);
end $$;

notify pgrst, 'reload schema';
