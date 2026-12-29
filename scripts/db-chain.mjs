// Replays schema.sql and every migration on PGlite (Postgres in process), with
// just enough of Supabase stubbed for them to run. Used by test-library.mjs.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const STUBS = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage; create schema cron; create schema net; create schema vault; create schema extensions;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz, confirmed_at timestamptz, encrypted_password text, phone text, deleted_at timestamptz, banned_until timestamptz, invited_at timestamptz, updated_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('email', (select email from auth.users where id = auth.uid()), 'sub', auth.uid(), 'role', current_setting('role')) $$;
create function auth.role() returns text language sql stable as $$ select current_setting('role') $$;
create function auth.email() returns text language sql stable as $$ select email from auth.users where id = auth.uid() $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(n text) returns text[] language sql immutable as $$ select (string_to_array(n, '/'))[1:greatest(array_length(string_to_array(n, '/'), 1) - 1, 0)] $$;
create table cron.job (jobid serial, jobname text, schedule text, command text);
create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (a, b, c) returning jobid::bigint $$;
create function cron.unschedule(a text) returns boolean language sql as $$ delete from cron.job where jobname = a; select true $$;
create function cron.unschedule(a bigint) returns boolean language sql as $$ delete from cron.job where jobid = a; select true $$;
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 1000) returns bigint language sql as $$ select 1::bigint $$;
create table vault.decrypted_secrets (name text, decrypted_secret text);
create function vault.create_secret(a text, b text default null, c text default null) returns uuid language sql as $$ insert into vault.decrypted_secrets values (b, a); select gen_random_uuid() $$;
create publication supabase_realtime;
grant usage on schema public, auth, storage, extensions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

const version = (f) => f.slice(0, 10) + ' ' + (f.slice(11).match(/^r([\d.]+[a-z]?)/)?.[1] ?? '').split('.').map((x) => x.padStart(4, '0')).join('.');
const read = (f) => readFileSync(f, 'utf8').replace(/^\s*create extension[^;]*;/gim, '');

export const applyFile = (db, file) => db.exec(read(file));

/** Up to R11.26, and then R11.26 over an organization that keeps its step-by-step Brainstorm system. */
export const BEFORE_STEPS = (f) => f < '2027-02-14';
export async function keepSteps(db, repo) {
  await db.exec(`insert into data_marks (mark) values ('r11.26-brainstorm') on conflict do nothing`);
  await applyFile(db, join(repo, 'supabase', 'migrations', '2027-02-14-r11.26-brainstorm.sql'));
}

/** A database with schema.sql and the migrations that `keep` lets through. */
export async function replay(PGlite, repo, keep = () => true) {
  const db = new PGlite();
  await db.exec(STUBS);
  const dir = join(repo, 'supabase', 'migrations');
  const files = [join(repo, 'supabase', 'schema.sql'), ...readdirSync(dir).filter((f) => f.endsWith('.sql') && keep(f))
    .sort((a, b) => version(a).localeCompare(version(b))).map((f) => join(dir, f))];
  for (const f of files) {
    try { await applyFile(db, f); }
    catch (e) { throw new Error(`${f}: ${e.message}`); }
  }
  return db;
}
