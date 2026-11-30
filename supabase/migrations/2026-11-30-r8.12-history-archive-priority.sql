-- R8.12 Item history also records archiving and priority. Same function as
-- before with two more checks. Additive.
create or replace function items_after_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  via text := coalesce(nullif(current_setting('cp.via', true), ''), 'portal');
  today date := portal_today();
begin
  if tg_op = 'INSERT' then
    insert into item_events (item_id, org_id, kind, to_val, via, by)
    values (new.id, new.org_id, 'created', new.kind, case when new.source = 'coach' then 'coach' else via end, auth.uid());
    return new;
  end if;
  if new.state is distinct from old.state then
    insert into item_events (item_id, org_id, kind, from_val, to_val, in_time, via, by)
    values (new.id, new.org_id, 'state', old.state, new.state,
            case when new.kind = 'commitment' and new.state = 'cancelled' then today <= coalesce(old.due_on, today) end,
            via, auth.uid());
  end if;
  if new.due_on is distinct from old.due_on then
    insert into item_events (item_id, org_id, kind, from_val, to_val, in_time, via, by)
    values (new.id, new.org_id, 'due', old.due_on::text, new.due_on::text,
            old.due_on is null or today <= old.due_on, via, auth.uid());
  end if;
  if new.owner_id is distinct from old.owner_id then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'owner', old.owner_id::text, new.owner_id::text, via, auth.uid());
  end if;
  if new.track is distinct from old.track then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'track', old.track, new.track, via, auth.uid());
  end if;
  if new.title is distinct from old.title then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'title', old.title, new.title, via, auth.uid());
  end if;
  if new.body is distinct from old.body then
    insert into item_events (item_id, org_id, kind, via, by) values (new.id, new.org_id, 'body', via, auth.uid());
  end if;
  if new.archived is distinct from old.archived then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'archived', old.archived::text, new.archived::text, via, auth.uid());
  end if;
  if new.priority is distinct from old.priority then
    insert into item_events (item_id, org_id, kind, from_val, to_val, via, by)
    values (new.id, new.org_id, 'priority', old.priority::text, new.priority::text, via, auth.uid());
  end if;
  return new;
end $$;
