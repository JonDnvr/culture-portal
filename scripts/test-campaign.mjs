// R11.15: the campaign's opt-in, unsubscribe, source handling and who can read what. Database tests need PGlite:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay } from './db-chain.mjs';
import { cleanSource, OPTIN_WORDING, unsubscribeLinks } from '../supabase/functions/_shared/campaign.js';
import { captureSource, DEBRIEF_URL, getSource, mailingCsv } from '../src/lib/campaign.js';
import { matrixSVG } from '../src/checks/matrix.js';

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

test('matrix: Heart runs across and Head up, so each kind of team lands in its own quadrant', () => {
  const names = ['Elite', 'Soulful', 'Mercenary', 'Decline'];
  const quad = Object.fromEntries(names.map((n) => [n, { light: n, fill: n, ink: '#000' }]));
  const attr = (tag, k) => Number(tag.match(new RegExp(' ' + k + '="([^"]+)"'))[1]);
  for (const [heart, head, name, right, bottom] of [[4.5, 1.5, 'Soulful', true, true], [1.5, 4.5, 'Mercenary', false, false]]) {
    const pt = { heart, head };
    const svg = matrixSVG(quad, String, [pt], pt, name, false, pt, [pt]);
    const cells = [...svg.matchAll(/<rect [^>]*rx="8"[^>]*>/g)].map((m) => m[0]);
    const cell = cells.find((r) => r.includes(`fill="${name}"`));
    assert.equal(attr(cell, 'x') > Math.min(...cells.map((r) => attr(r, 'x'))), right, name);
    assert.equal(attr(cell, 'y') > Math.min(...cells.map((r) => attr(r, 'y'))), bottom, name);
    const nameY = attr(svg.match(new RegExp(`<text [^>]*(?=>${name}</text>)`))[0], 'y');
    assert.equal(nameY > attr(cell, 'y') + attr(cell, 'height') / 2, name === 'Soulful', `${name} label`);
    const dots = [...svg.matchAll(/<circle [^>]*>/g)].map((m) => m[0]);
    assert.equal(dots.length, 6); // earlier, each response, the average and you (each with a halo)
    for (const d of dots) {
      const dx = attr(d, 'cx') - attr(cell, 'x');
      const dy = attr(d, 'cy') - attr(cell, 'y');
      assert.ok(dx > 0 && dx < attr(cell, 'width') && dy > 0 && dy < attr(cell, 'height'), `${name}: ${d}`);
    }
  }
});

test('the debrief button has somewhere to go', () => {
  assert.equal(DEBRIEF_URL, 'https://calendly.com/jon_strickler/meet');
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
const optin = (db, user, email, { again = email, wording = OPTIN_WORDING, check = 'team', source = {} } = {}) =>
  as(db, user, async () => (await db.query('select campaign_optin($1, $2, $3, $4, $5) v', [email, again, wording, check, JSON.stringify(source)])).rows[0].v);
const unsub = (db, token, email) => as(db, null, () => db.query('select campaign_unsubscribe($1, $2)', [token, email]));
const rows = async (db, sql) => (await db.query(sql)).rows;
const row = async (db, email) => (await db.query('select * from marketing_optins where email = $1', [email])).rows[0];
const forgetLimits = (db) => db.exec('delete from rate_hits');
const list = async (db, user) => as(db, user, async () => (await db.query('select campaign_list() v')).rows[0].v);

test('opt-in: typed twice, joins at once, holds the wording and source and nothing else', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await optin(db, null, '  Pat@Example.COM ', { again: 'pat@example.com  ', check: 'inspire', source: { utm_source: 'News<script>', ref: 'ab_1', code: 'team-x' } });
  const r = await row(db, 'pat@example.com');
  assert.equal(r.wording, OPTIN_WORDING);
  assert.equal(r.check_kind, 'inspire');
  assert.equal(r.utm_source, 'newsscript');
  assert.equal(r.ref, 'ab_1');
  assert.ok(r.consented_at && r.unsubscribe_token);
  assert.deepEqual(Object.keys(r).sort(), ['check_kind', 'consented_at', 'email', 'id', 'ref', 'unsubscribe_token', 'unsubscribed_at', 'utm_campaign', 'utm_medium', 'utm_source', 'wording']);
  const ours = `('marketing_optins'::regclass, 'campaign_events'::regclass)`;
  assert.equal((await rows(db, `select 1 from pg_constraint where contype = 'f' and (conrelid in ${ours} or confrelid in ${ours})`)).length, 0);
  for (const again of ['pat@exmaple.com', '', null]) await assert.rejects(optin(db, null, 'x@b.co', { again }), /don't match/);
  await assert.rejects(optin(db, null, 'not-an-email'), /valid email/);
  await assert.rejects(optin(db, null, 'a@b.co', { wording: 'Send me anything' }), /Reload the page/);
  await assert.rejects(optin(db, null, 'a@b.co', { check: 'other' }), /doesn't exist/);
  assert.equal(await row(db, 'x@b.co'), undefined);
});

test('unsubscribe by token or typed address; opting in again rejoins with the same link', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const admin = await person(db, 'boss@x.test', { admin: true });
  await optin(db, null, 'a@x.test', { source: { ref: 'first' } });
  await optin(db, null, 'b@x.test');
  const token = (await row(db, 'a@x.test')).unsubscribe_token;
  assert.notEqual(token, (await row(db, 'b@x.test')).unsubscribe_token);
  await unsub(db, null, null);
  await unsub(db, 'nonsense', null);
  assert.equal((await list(db, admin)).length, 2);
  await unsub(db, token, null);
  assert.deepEqual((await list(db, admin)).map((x) => x.email), ['b@x.test'], 'active people only');
  await unsub(db, null, ' B@X.test ');
  assert.deepEqual(await list(db, admin), []);
  await unsub(db, null, 'nobody@x.test');

  assert.equal(await optin(db, null, 'a@x.test'), await optin(db, null, 'new@x.test'), 'the same answer listed or not');
  const [a] = await list(db, admin);
  assert.equal(a.email, 'a@x.test');
  assert.equal(a.token, token);
  assert.ok(a.joined);
  assert.equal((await row(db, 'a@x.test')).ref, 'first', 'the source that first brought them stays');
});

test('only the typed-address unsubscribe is rate limited: mail services share a few addresses', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await forgetLimits(db);
  for (let i = 0; i < 40; i += 1) await unsub(db, 'some-token', null);
  for (let i = 0; i < 30; i += 1) await unsub(db, null, 'a@x.test');
  await assert.rejects(unsub(db, null, 'a@x.test'), /Too many tries/);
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
  for (const fn of ['campaign_counts()', 'campaign_list()']) {
    await assert.rejects(as(db, null, () => db.query(`select ${fn}`)), /permission denied/);
    await assert.rejects(as(db, member, () => db.query(`select ${fn}`)), /platform admin/);
  }
  for (const who of [null, member, admin]) await assert.rejects(as(db, who, () => db.query(`select campaign_trial('{}')`)), /permission denied/);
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
  await forgetLimits(db);
  for (let i = 0; i < 3; i += 1) await optin(db, null, 'same@x.test');
  await assert.rejects(optin(db, null, 'same@x.test'), /Too many tries/, 'by address');
  await forgetLimits(db);
  for (let i = 0; i < 20; i += 1) await optin(db, null, `n${i}@x.test`);
  await assert.rejects(optin(db, null, 'one-more@x.test'), /Too many tries/, 'by visitor');
});

test('each address gets its own link and one-click headers, and the file can’t run a formula', () => {
  const l = unsubscribeLinks('https://app.test', 'https://db.test', 'tok');
  assert.equal(l.link, 'https://app.test/checks?unsubscribe=tok');
  assert.deepEqual(l.headers, { 'List-Unsubscribe': '<https://db.test/functions/v1/unsubscribe?t=tok>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  const csv = mailingCsv([{ email: '=cmd@x.co', joined: '2026-12-26', token: 'tok' }], 'https://app.test', 'https://db.test').split('\r\n');
  assert.equal(csv[1], `"'=cmd@x.co","2026-12-26","${l.link}","${l.oneClick}"`);
});

test('the one-click address unsubscribes on POST; opening it changes nothing', async () => {
  const { transform } = await import('esbuild');
  const { code } = await transform(readFileSync(`${repo}supabase/functions/unsubscribe/index.ts`, 'utf8').replace(/^import .*$/gm, ''), { loader: 'ts' });
  const calls = [];
  let handler; let error = null;
  new Function('Deno', 'createClient', 'APP_URL', code)({ env: { get: () => 'x' }, serve: (h) => { handler = h; } },
    () => ({ rpc: async (name, args) => { calls.push([name, args]); return { error }; } }), 'https://app.test');
  const opened = await handler(new Request('https://f.test/unsubscribe?t=abc'));
  assert.equal(opened.status, 302);
  assert.equal(opened.headers.get('location'), 'https://app.test/checks?unsubscribe=abc');
  assert.equal(calls.length, 0);
  const post = () => handler(new Request('https://f.test/unsubscribe?t=abc', { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }));
  assert.equal((await post()).status, 200);
  assert.deepEqual(calls, [['campaign_unsubscribe', { p_token: 'abc' }]]);
  error = { message: 'down' };
  assert.equal((await post()).status, 500, 'so the mail service tries again');
});
