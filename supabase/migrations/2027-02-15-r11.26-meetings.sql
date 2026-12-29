-- R11.26: "Meetings" is no longer offered. A Meetings system that was never used is removed. One that was used in any
-- way stays exactly as it is, archived or not. No session is touched. Runs once; a system given that name later stays.

do $$
declare s record; t record; used boolean; hit boolean; n record;
begin
  if exists (select 1 from data_marks where mark = 'r11.26-meetings') then return; end if;
  create temp table r1126_gone (org_id uuid) on commit drop;
  for s in select id, org_id from system_categories where lower(btrim(name)) = 'meetings' and seeded_from is null loop
    -- Anything with a foreign key to it: sessions (example ones count), rhythms, placed behaviors, linked rituals.
    used := false;
    for t in select conrelid::regclass::text tbl, a.attname col from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
       where c.contype = 'f' and c.confrelid = 'system_categories'::regclass loop
      execute format('select exists (select 1 from %s where %I = $1)', t.tbl, t.col) using s.id into hit;
      used := used or hit;
    end loop;
    -- And what points at it with no foreign key: boards, comments, proposals, follows, notices, and the like.
    for t in select c.table_name tbl, c.column_name col from information_schema.columns c
        join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
       where c.table_schema = 'public' and c.column_name in ('record_id', 'about_id', 'brainstorm_id', 'system_id') and c.data_type = 'uuid' loop
      -- The history the database writes by itself is not use.
      continue when t.tbl = 'record_events';
      execute format('select exists (select 1 from %I where %I = $1)', t.tbl, t.col) using s.id into hit;
      used := used or hit;
    end loop;
    used := used or exists (select 1 from board_prework where scope = s.id::text)
      or exists (select 1 from iterations where org_id = s.org_id and live_blocks::text like '%' || s.id::text || '%');
    continue when used;
    delete from record_events where kind = 'system' and record_id = s.id;
    delete from system_categories where id = s.id;
    insert into r1126_gone values (s.org_id);
  end loop;
  for n in select o.name, count(g.org_id) c from organizations o left join r1126_gone g on g.org_id = o.id group by o.id, o.name order by o.name loop
    raise notice 'Meetings removed from %: %', n.name, n.c;
  end loop;
  insert into data_marks (mark) values ('r11.26-meetings');
end $$;
