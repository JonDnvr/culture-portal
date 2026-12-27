// R11.15: the campaign's opt-in, unsubscribe, source handling and who can read what. Database tests need PGlite:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay } from './db-chain.mjs';
import { cleanSource, OPTIN_WORDING } from '../supabase/functions/_shared/campaign.js';
import { captureSource, getSource } from '../src/lib/campaign.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const store = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('source: only the four keys, cleaned and cut short; tokens and survey codes are never read', () => {
  const s = store();
  captureSource('?utm_source=Linked%20In!&utm_medium=social&utm_campaign=' + 'x'.repeat(200) + '&ref=' + 'p'.repeat(90)
    + '&code=team-abc&t=secret-token&k=reset-token&join=invite&mode=create', s, 1000);
  const got = getSource(s, 2000);
  assert.deepEqual(got, { utm_source: 'linkedin', utm_medium: 'social', utm_campaign: 'x'.repeat(60), ref: 'p'.repeat(40) });
  assert.doesNotMatch([...s.m.values()].join(), /secret|reset-token|team-abc|invite/);
});

test('source: kept across plain visits, replaced by a new link, forgotten after 90 days', () => {
  const s = store();
  captureSource('?ref=first', s, 0);
  captureSource('?check=inspire', s, 10);
  assert.deepEqual(getSource(s, 20), { ref: 'first' });
  captureSource('?utm_source=news', s, 30);
  assert.deepEqual(getSource(s, 40), { utm_source: 'news' });
  assert.deepEqual(getSource(s, 91 * 86400000), {});
  assert.deepEqual(getSource(null), {});
});

/** Runs fn as a user (or anonymous), under RLS. */
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user ?? '']);
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`);
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const person = async (db, email, { confirmed = true, admin = false, app = {} } = {}) => {
  const id = (await db.query(`insert into auth.users (email, email_confirmed_at, raw_app_meta_data) values ($1, $2, $3) returning id`,
    [email, confirmed ? new Date().toISOString() : null, JSON.stringify(app)])).rows[0].id;
  if (admin) await db.query('insert into platform_admins (user_id) values ($1)', [id]);
  return id;
};
const optin = (db, user, email, { wording = OPTIN_WORDING, check = 'team', source = {} } = {}) =>
  as(db, user, () => db.query('select campaign_optin($1, $2, $3, $4)', [email, wording, check, JSON.stringify(source)]));
const unsub = (db, token, email) => as(db, null, () => db.query('select campaign_unsubscribe($1, $2)', [token, email]));
const rows = async (db, sql) => (await db.query(sql)).rows;
const row = async (db, email) => (await db.query('select * from marketing_optins where email = $1', [email])).rows[0];

test('opt-in: validated, holds the wording and source, never scores or a link to anything', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await optin(db, null, '  Pat@Example.COM ', { check: 'inspire', source: { utm_source: 'News<script>', ref: 'ab_1', code: 'team-x' } });
  const r = await row(db, 'pat@example.com');
  assert.equal(r.wording, OPTIN_WORDING);
  assert.equal(r.check_kind, 'inspire');
  assert.equal(r.utm_source, 'newsscript');
  assert.equal(r.ref, 'ab_1');
  assert.equal(r.proven, false);
  assert.ok(r.consented_at);
  assert.deepEqual(Object.keys(r).sort(), ['check_kind', 'consented_at', 'email', 'id', 'proven', 'ref', 'unsubscribe_token', 'unsubscribed_at', 'utm_campaign', 'utm_medium', 'utm_source', 'wording']);
  assert.equal((await rows(db, `select 1 from pg_constraint where contype = 'f' and (conrelid in ('marketing_optins'::regclass, 'campaign_events'::regclass)
    or confrelid in ('marketing_optins'::regclass, 'campaign_events'::regclass))`)).length, 0);
  await assert.rejects(optin(db, null, 'not-an-email'), /valid email/);
  await assert.rejects(optin(db, null, 'a@b.co', { wording: 'Send me anything' }), /Reload the page/);
  await assert.rejects(optin(db, null, 'a@b.co', { check: 'other' }), /doesn't exist/);
});

test('the database cleans a source exactly as the browser does', { skip }, async () => {
  const db = await replay(PGlite, repo);
  for (const value of ['Linked In!', 'a.b-c_d', 'é%&?=/x', 'Z'.repeat(100), '']) {
    for (const [key, max] of [['utm_source', 60], ['ref', 40]]) {
      const sql = (await db.query('select campaign_clean($1, $2, $3) v', [JSON.stringify({ [key]: value }), key, max])).rows[0].v;
      assert.equal(sql, cleanSource({ [key]: value })[key] ?? '', `${key} ${value}`);
    }
  }
});

test('unsubscribe by token or address; only the signed-in owner of the address can join again', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await optin(db, null, 'a@x.test', { source: { ref: 'first' } });
  await optin(db, null, 'b@x.test');
  await unsub(db, (await row(db, 'a@x.test')).unsubscribe_token, null);
  assert.ok((await row(db, 'a@x.test')).unsubscribed_at);
  assert.equal((await row(db, 'b@x.test')).unsubscribed_at, null, 'only that address');
  await unsub(db, null, ' B@X.test ');
  assert.ok((await row(db, 'b@x.test')).unsubscribed_at);
  await unsub(db, 'nonsense', 'nobody@x.test');
  await unsub(db, null, null);

  await optin(db, null, 'a@x.test');
  assert.ok((await row(db, 'a@x.test')).unsubscribed_at, 'a stranger can’t undo it');
  await optin(db, await person(db, 'other@x.test'), 'a@x.test');
  assert.ok((await row(db, 'a@x.test')).unsubscribed_at, 'nor someone signed in as somebody else');
  await optin(db, await person(db, 'b@x.test', { app: { email_unproven: true } }), 'b@x.test');
  assert.ok((await row(db, 'b@x.test')).unsubscribed_at, 'nor an address nobody has proven');
  await optin(db, await person(db, 'a@x.test'), 'a@x.test');
  const a = await row(db, 'a@x.test');
  assert.equal(a.unsubscribed_at, null);
  assert.equal(a.proven, true);
  assert.equal(a.ref, 'first', 'the source that first brought them stays');
});

test('only platform admins read; nobody writes the tables directly', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await optin(db, null, 'a@x.test');
  await as(db, null, () => db.query(`select campaign_completed('team', '{}')`));
  const member = await person(db, 'm@x.test');
  const admin = await person(db, 'boss@x.test', { admin: true });
  for (const table of ['marketing_optins', 'campaign_events']) {
    await assert.rejects(as(db, null, () => db.query(`select * from ${table}`)), /permission denied/);
    assert.equal((await as(db, member, () => db.query(`select * from ${table}`))).rows.length, 0);
    assert.equal((await as(db, admin, () => db.query(`select * from ${table}`))).rows.length, 1);
    for (const who of [null, member, admin]) {
      await assert.rejects(as(db, who, () => db.query(`delete from ${table}`)), /permission denied/);
      await assert.rejects(as(db, who, () => db.query(`update ${table} set ref = 'x'`)), /permission denied/);
    }
  }
  await assert.rejects(as(db, null, () => db.query('select campaign_counts()')), /permission denied/);
  await assert.rejects(as(db, member, () => db.query('select campaign_counts()')), /platform admin/);
  for (const who of [null, member]) await assert.rejects(as(db, who, () => db.query(`select campaign_trial('{}')`)), /permission denied/);
});

test('counts by source; bad checks are ignored and tries are limited', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const admin = await person(db, 'boss@x.test', { admin: true });
  const src = { utm_source: 'linkedin', ref: 'p1' };
  const done = (check, s = {}) => as(db, null, () => db.query('select campaign_completed($1, $2)', [check, JSON.stringify(s)]));
  await done('team', src); await done('maturity', src); await done('inspire'); await done('bogus', src);
  await optin(db, null, 'a@x.test', { source: src });
  await db.exec('set role service_role'); await db.query('select campaign_trial($1)', [JSON.stringify(src)]); await db.exec('reset role');
  const counts = (await as(db, admin, () => db.query('select campaign_counts() v'))).rows[0].v;
  assert.deepEqual(counts, [
    { utm_source: 'linkedin', utm_medium: '', utm_campaign: '', ref: 'p1', completions: 2, optins: 1, trials: 1 },
    { utm_source: '', utm_medium: '', utm_campaign: '', ref: '', completions: 1, optins: 0, trials: 0 }
  ]);
  for (let i = 0; i < 70; i += 1) await done('team');
  assert.equal((await rows(db, `select count(*)::int n from campaign_events where kind = 'completion'`))[0].n, 60);
  for (let i = 0; i < 5; i += 1) await optin(db, null, 'same@x.test');
  await assert.rejects(optin(db, null, 'same@x.test'), /Too many tries/);
});
