-- R8.1 Measures move from Track into Execute, under a theme; every theme,
-- initiative and measure has an owner. Additive only.

alter table themes   add column if not exists owner_id uuid references auth.users(id) on delete set null;

alter table measures add column if not exists theme_id   uuid references themes(id) on delete set null;
alter table measures add column if not exists owner_id   uuid references auth.users(id) on delete set null;
alter table measures add column if not exists unit       text;
alter table measures add column if not exists direction  text not null default 'up' check (direction in ('up','down'));
-- A measure runs until it is retired.
alter table measures add column if not exists active     boolean not null default true;
alter table measures add column if not exists retired_at timestamptz;
alter table measures add column if not exists created_at timestamptz not null default now();

-- Whoever makes a theme, initiative or measure owns it until it is handed on.
create or replace function default_owner()
returns trigger language plpgsql set search_path = public as $$
begin
  new.owner_id := coalesce(new.owner_id, auth.uid());
  return new;
end $$;
drop trigger if exists themes_default_owner on themes;
create trigger themes_default_owner before insert on themes for each row execute function default_owner();
drop trigger if exists initiatives_default_owner on initiatives;
create trigger initiatives_default_owner before insert on initiatives for each row execute function default_owner();
drop trigger if exists measures_default_owner on measures;
create trigger measures_default_owner before insert on measures for each row execute function default_owner();

-- A theme's default initiative is owned by the theme's owner.
create or replace function add_default_initiative()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into initiatives (org_id, theme_id, title, is_default, is_example, owner_id)
  values (new.org_id, new.id, new.title, true, new.is_example, new.owner_id);
  return new;
end $$;

-- Measures are strategy now: leaders and admins define them, as they do themes.
drop policy if exists "champions write measures" on measures;
drop policy if exists "leaders write measures" on measures;
create policy "leaders write measures" on measures for all using (can_lead(org_id)) with check (can_lead(org_id));

-- Retiring stamps the date; bringing one back clears it.
create or replace function measures_retire_stamp()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.active is distinct from old.active then
    new.retired_at := case when new.active then null else now() end;
  end if;
  return new;
end $$;
drop trigger if exists measures_retire on measures;
create trigger measures_retire before update on measures for each row execute function measures_retire_stamp();

-- Every org that has measures gets a "High-Perf Culture" theme to hold them,
-- owned by its culture champion, and its measures move under it.
do $$
declare o record; t uuid; champ uuid;
begin
  for o in select distinct org_id from measures where theme_id is null loop
    select m.user_id into champ from memberships m where m.org_id = o.org_id and m.role = 'champion' limit 1;
    select id into t from themes where org_id = o.org_id and title = 'High-Perf Culture' limit 1;
    if t is null then
      insert into themes (org_id, title, description, owner_id, position)
      values (o.org_id, 'High-Perf Culture',
              'The culture that makes the rest possible: the measures our behaviors are meant to move.',
              champ, -1)
      returning id into t;
    end if;
    update measures set theme_id = t, owner_id = coalesce(owner_id, champ) where org_id = o.org_id and theme_id is null;
    update initiatives set owner_id = coalesce(owner_id, champ) where theme_id = t and is_default;
  end loop;
end $$;
