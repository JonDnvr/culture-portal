// R11.15: the campaign's opt-in, unsubscribe, source handling and who can read what. Database tests need PGlite:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay } from './db-chain.mjs';
import { cleanSource, OPTIN_WORDING } from '../supabase/functions/_shared/campaign.js';
import { confirmEmail, CONFIRM_SUBJECT } from '../supabase/functions/_shared/confirmEmail.js';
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
const INVITE_SQL = `insert into check_surveys (code, owner_id, label) values ($1, $2, 'T') returning id`;
/** The function's own call, as it makes it: service role, with whoever it found signed in. */
async function optin(db, user, email, { wording = OPTIN_WORDING, check = 'team', source = {}, invite = null, ip = '1.2.3.4', amr = 'otp' } = {}) {
  await db.exec('set role service_role');
  try { return (await db.query('select campaign_optin($1, $2, $3, $4, $5, $6, $7, $8) v', [email, wording, check, JSON.stringify(source), invite, user, ip, JSON.stringify([{ method: amr, timestamp: 1 }])])).rows[0].v; }
  finally { await db.exec('reset role'); }
}
const confirm = (db, token) => as(db, null, async () => (await db.query('select campaign_confirm($1) v', [token])).rows[0].v);
const link = (db, token) => as(db, null, async () => (await db.query('select campaign_link($1) v', [token])).rows[0].v);
const renew = async (db, token) => { await db.exec('set role service_role'); try { return (await db.query('select campaign_renew($1) v', [token])).rows[0].v; } finally { await db.exec('reset role'); } };
/** Time passing, for every pending request. */
const later = (db, span) => db.exec(`update marketing_pending set asked_at = asked_at - interval '${span}', expires_at = expires_at - interval '${span}'`);
/** Asked and confirmed. */
const join = async (db, email, opts) => confirm(db, (await optin(db, null, email, opts)).token);
const unsub = (db, token, email) => as(db, null, () => db.query('select campaign_unsubscribe($1, $2)', [token, email]));
const rows = async (db, sql) => (await db.query(sql)).rows;
const row = async (db, email) => (await db.query('select * from marketing_optins where email = $1', [email])).rows[0];
const pending = async (db, email) => (await db.query('select * from marketing_pending where email = $1', [email])).rows[0];
const forgetLimits = (db) => db.exec('delete from rate_hits');

test('opt-in: pending until confirmed, confirmed once, holds the wording and source and nothing else', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const first = await optin(db, null, '  Pat@Example.COM ', { check: 'inspire', source: { utm_source: 'News<script>', ref: 'ab_1', code: 'team-x' } });
  assert.equal(first.status, 'check-email');
  assert.equal(await row(db, 'pat@example.com'), undefined, 'not on the list yet');
  const p = await pending(db, 'pat@example.com');
  assert.ok(p.expires_at > new Date());
  assert.doesNotMatch(JSON.stringify(p), new RegExp(first.token), 'only a hash is kept');
  const days = (p.expires_at - p.asked_at) / 86400000;
  assert.equal(Math.round(days), 4, 'a link lasts 4 days');
  assert.equal(await link(db, first.token), 'ready');
  assert.equal(await row(db, 'pat@example.com'), undefined, 'looking changes nothing');
  assert.equal(await confirm(db, 'nonsense'), 'unknown');
  assert.equal(await confirm(db, first.token), 'confirmed');
  assert.equal(await confirm(db, first.token), 'used', 'once');
  assert.equal(await link(db, first.token), 'used');
  assert.equal(await pending(db, 'pat@example.com'), undefined);
  const r = await row(db, 'pat@example.com');
  assert.equal(r.wording, OPTIN_WORDING);
  assert.equal(r.check_kind, 'inspire');
  assert.equal(r.utm_source, 'newsscript');
  assert.equal(r.ref, 'ab_1');
  assert.equal(r.confirmed_by, 'email');
  assert.deepEqual(Object.keys(r).sort(), ['check_kind', 'confirm_hash', 'confirmed_by', 'consented_at', 'email', 'id', 'ref', 'unsubscribe_token', 'unsubscribed_at', 'utm_campaign', 'utm_medium', 'utm_source', 'wording']);
  const ours = `('marketing_optins'::regclass, 'marketing_pending'::regclass, 'campaign_events'::regclass)`;
  assert.equal((await rows(db, `select 1 from pg_constraint where contype = 'f' and (conrelid in ${ours} or confrelid in ${ours})`)).length, 0);
  await assert.rejects(optin(db, null, 'not-an-email'), /valid email/);
  await assert.rejects(optin(db, null, 'a@b.co', { wording: 'Send me anything' }), /Reload the page/);
  await assert.rejects(optin(db, null, 'a@b.co', { check: 'other' }), /doesn't exist/);
});

test('an expired link can send a new one to the same address, which replaces it', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const old = await optin(db, null, 'a@x.test', { source: { ref: 'p1' } });
  assert.deepEqual(await renew(db, old.token), { status: 'gone' }, 'not while it still works');
  await later(db, '4 days 1 minute');
  assert.equal(await link(db, old.token), 'expired');
  assert.equal(await confirm(db, old.token), 'expired');
  assert.equal(await row(db, 'a@x.test'), undefined);
  const next = await renew(db, old.token);
  assert.equal(next.email, 'a@x.test');
  assert.equal(await link(db, old.token), 'unknown', 'replaced');
  assert.deepEqual(await renew(db, old.token), { status: 'gone' });
  // It couldn't be sent: the expired link can ask again.
  await db.query('select campaign_unrenew($1, $2)', [next.token, old.token]);
  assert.equal(await link(db, old.token), 'expired');
  const sent = await renew(db, old.token);
  assert.equal(await confirm(db, sent.token), 'confirmed');
  assert.equal((await row(db, 'a@x.test')).ref, 'p1');

  await forgetLimits(db);
  let t = (await optin(db, null, 'b@x.test')).token;
  for (let i = 0; i < 2; i += 1) { await later(db, '5 days'); t = (await renew(db, t)).token; }
  await later(db, '5 days');
  await assert.rejects(renew(db, t), /Too many tries/, 'by address, shared with asking');
});

test('a week after expiry the request is deleted, and the answer doesn’t show who is listed', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const old = await optin(db, null, 'a@x.test');
  await later(db, '11 days 1 minute');
  assert.equal(await link(db, old.token), 'unknown');
  assert.deepEqual(await renew(db, old.token), { status: 'gone' });
  const job = (await rows(db, `select command from cron.job where jobname = 'campaign-expired-optins'`))[0].command;
  await db.exec(job);
  assert.equal(await pending(db, 'a@x.test'), undefined, 'removed');
  const one = await optin(db, null, 'a@x.test');
  const two = await optin(db, null, 'a@x.test');
  assert.equal(await confirm(db, one.token), 'unknown');
  assert.equal(await confirm(db, two.token), 'confirmed');
  await forgetLimits(db);
  const listed = await optin(db, null, 'a@x.test');
  const unlisted = await optin(db, null, 'b@x.test');
  assert.deepEqual(Object.keys(listed).sort(), Object.keys(unlisted).sort());
  assert.equal(listed.status, unlisted.status);
});

test('a personal invitation or being signed in skips the email, only for that same address', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const owner = await person(db, 'lead@x.test');
  const survey = (await db.query(INVITE_SQL, ['demo-code', owner])).rows[0].id;
  const token = (await db.query(`insert into check_invites (survey_id, email) values ($1, 'Invitee@x.test') returning token`, [survey])).rows[0].token;

  assert.equal((await optin(db, null, 'someone@x.test', { invite: token })).status, 'check-email', 'another address typed');
  assert.equal((await optin(db, null, 'invitee@x.test', { invite: 'demo-code' })).status, 'check-email', 'a shared code proves nothing');
  assert.equal((await optin(db, null, 'invitee@x.test', { invite: token })).status, 'joined');
  const r = await row(db, 'invitee@x.test');
  assert.equal(r.confirmed_by, 'invitation');
  assert.equal(await pending(db, 'invitee@x.test'), undefined);
  assert.doesNotMatch(JSON.stringify(r), new RegExp(`${token}|${survey}|demo-code`));

  assert.equal((await optin(db, owner, 'lead@x.test')).status, 'joined');
  assert.equal((await row(db, 'lead@x.test')).confirmed_by, 'signin');
  assert.equal((await optin(db, owner, 'else@x.test')).status, 'check-email');
  assert.equal((await optin(db, await person(db, 'n@x.test', { confirmed: false }), 'n@x.test')).status, 'check-email');
});

test('an account an admin made is marked confirmed but proves nothing until an emailed link signs it in', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const made = await person(db, 'new@x.test');   // email_confirm: true, with a password the admin chose
  assert.equal((await optin(db, made, 'new@x.test', { amr: 'password' })).status, 'check-email');
  assert.equal(await row(db, 'new@x.test'), undefined);
  assert.equal((await optin(db, made, 'new@x.test', { amr: 'recovery' })).status, 'joined');
});

test('unsubscribe by token or address; only proof of the address joins again', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await join(db, 'a@x.test', { source: { ref: 'first' } });
  await join(db, 'b@x.test');
  await unsub(db, (await row(db, 'a@x.test')).unsubscribe_token, null);
  assert.ok((await row(db, 'a@x.test')).unsubscribed_at);
  assert.equal((await row(db, 'b@x.test')).unsubscribed_at, null, 'only that address');
  await unsub(db, null, ' B@X.test ');
  assert.ok((await row(db, 'b@x.test')).unsubscribed_at);
  await unsub(db, 'nonsense', 'nobody@x.test');
  await unsub(db, null, null);

  await forgetLimits(db);
  const again = await optin(db, null, 'a@x.test');
  assert.ok((await row(db, 'a@x.test')).unsubscribed_at, 'asking is not enough');
  assert.equal(await confirm(db, again.token), 'confirmed');
  const a = await row(db, 'a@x.test');
  assert.equal(a.unsubscribed_at, null);
  assert.equal(a.ref, 'first', 'the source that first brought them stays');

  const asked = await optin(db, null, 'c@x.test');
  await unsub(db, null, 'c@x.test');
  assert.equal(await confirm(db, asked.token), 'unknown', 'unsubscribing withdraws a pending request');
});

test('only platform admins read; nobody writes the tables or calls the opt-in directly', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await join(db, 'a@x.test');
  await optin(db, null, 'w@x.test');
  await as(db, null, () => db.query(`select campaign_completed('team', '{}')`));
  const member = await person(db, 'm@x.test');
  const admin = await person(db, 'boss@x.test', { admin: true });
  for (const [table, cols] of [['marketing_optins', '*'], ['marketing_pending', 'email, expires_at'], ['campaign_events', '*']]) {
    await assert.rejects(as(db, null, () => db.query(`select ${cols} from ${table}`)), /permission denied/);
    assert.equal((await as(db, member, () => db.query(`select ${cols} from ${table}`))).rows.length, 0);
    assert.equal((await as(db, admin, () => db.query(`select ${cols} from ${table}`))).rows.length, 1);
    for (const who of [null, member, admin]) {
      await assert.rejects(as(db, who, () => db.query(`delete from ${table}`)), /permission denied/);
      await assert.rejects(as(db, who, () => db.query(`update ${table} set ref = 'x'`)), /permission denied/);
    }
  }
  await assert.rejects(as(db, admin, () => db.query('select token_hash from marketing_pending')), /permission denied/);
  await assert.rejects(as(db, null, () => db.query('select campaign_counts()')), /permission denied/);
  await assert.rejects(as(db, member, () => db.query('select campaign_counts()')), /platform admin/);
  for (const who of [null, member, admin]) {
    for (const sql of [`select campaign_trial('{}')`, `select campaign_join('z@x.test', 'w', 'team', 'email', '{}')`,
      `select campaign_optin('z@x.test', 'w', 'team')`]) await assert.rejects(as(db, who, () => db.query(sql)), /permission denied/);
  }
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
  await join(db, 'a@x.test', { source: src });
  await optin(db, null, 'b@x.test', { source: src });
  await optin(db, null, 'old@x.test', { source: src });
  await db.exec(`update marketing_pending set expires_at = now() - interval '1 minute' where email = 'old@x.test'`);
  await db.exec('set role service_role'); await db.query('select campaign_trial($1)', [JSON.stringify(src)]); await db.exec('reset role');
  const counts = (await as(db, admin, () => db.query('select campaign_counts() v'))).rows[0].v;
  assert.deepEqual(counts, [
    { utm_source: 'linkedin', utm_medium: '', utm_campaign: '', ref: 'p1', completions: 2, optins: 1, pending: 1, trials: 1 },
    { utm_source: '', utm_medium: '', utm_campaign: '', ref: '', completions: 1, optins: 0, pending: 0, trials: 0 }
  ]);
  for (let i = 0; i < 70; i += 1) await done('team');
  assert.equal((await rows(db, `select count(*)::int n from campaign_events where kind = 'completion'`))[0].n, 60);
  for (let i = 0; i < 3; i += 1) await optin(db, null, 'same@x.test', { ip: `9.9.9.${i}` });
  await assert.rejects(optin(db, null, 'same@x.test', { ip: '8.8.8.8' }), /Too many tries/, 'by address');
  for (let i = 0; i < 20; i += 1) await optin(db, null, `n${i}@x.test`, { ip: '7.7.7.7' });
  await assert.rejects(optin(db, null, 'one-more@x.test', { ip: '7.7.7.7' }), /Too many tries/, 'by visitor');
});

/** The optin function itself, with Deno, Supabase and the mailer stood in for. */
async function loadFunction({ rpc, user = null, sent = true }) {
  const { transform } = await import('esbuild');
  const source = readFileSync(`${repo}supabase/functions/optin/index.ts`, 'utf8').replace(/^import .*$/gm, '');
  const { code } = await transform(source, { loader: 'ts' });
  const mail = [];
  let handler;
  new Function('Deno', 'createClient', 'APP_URL', 'confirmEmail', 'fetch', code)(
    { env: { get: () => 'x' }, serve: (h) => { handler = h; } },
    () => ({ auth: { getUser: async () => ({ data: { user } }) }, rpc }),
    'https://app.test', confirmEmail, async (url, init) => { mail.push(JSON.parse(init.body)); return { ok: sent }; });
  const post = async (body, token = 'x') => (await handler(new Request('https://f.test', { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': '1.1.1.1, 2.2.2.2' } }))).json();
  return { post, mail };
}

test('the confirmation email puts the button first, with the link and the reasons under it', () => {
  const { subject, html, text } = confirmEmail('https://app.test/checks?confirm=abc');
  assert.equal(subject, CONFIRM_SUBJECT);
  const at = (s) => { const i = html.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('<h1') < at('>Confirm my email</a>'));
  assert.ok(at('>Confirm my email</a>') < at('open this link'));
  assert.ok(at('open this link') < at('You’re getting this'));
  at('lasts 4 days');
  assert.match(text, /Confirm my email: https:\/\/app\.test\/checks\?confirm=abc/);
});

test('the function sends a new link only to the address on file, and puts the old one back if it can’t', async () => {
  const calls = [];
  const rpc = async (name, args) => { calls.push([name, args]); return { data: { status: 'check-email', email: 'a@x.test', token: 'new' } }; };
  let f = await loadFunction({ rpc });
  assert.deepEqual(await f.post({ renew: 'old', email: 'other@x.test' }), { status: 'check-email' });
  assert.deepEqual(f.mail[0].to, ['a@x.test']);
  assert.equal(calls.length, 1);
  f = await loadFunction({ rpc, sent: false });
  assert.match((await f.post({ renew: 'old' })).error, /could not send/);
  assert.deepEqual(calls.at(-1), ['campaign_unrenew', { p_new: 'new', p_old: 'old' }]);
  f = await loadFunction({ rpc: async () => ({ data: { status: 'gone' } }) });
  assert.deepEqual(await f.post({ renew: 'old' }), { status: 'gone' });
  assert.equal(f.mail.length, 0);
});

test('the function emails only a pending address, and never hands the link to the browser', async () => {
  const calls = [];
  let f = await loadFunction({ rpc: async (name, args) => { calls.push([name, args]); return { data: { status: 'check-email', email: 'a@x.test', token: 'secret123' } }; } });
  assert.deepEqual(await f.post({ email: 'A@x.test', wording: 'w', check: 'team', invite: 'inv' }), { status: 'check-email' });
  assert.equal(calls[0][1].p_ip, '1.1.1.1');
  assert.equal(calls[0][1].p_invite, 'inv');
  assert.deepEqual(f.mail[0].to, ['a@x.test']);
  assert.match(f.mail[0].html, /href="https:\/\/app\.test\/checks\?confirm=secret123"/);

  f = await loadFunction({ rpc: async () => ({ data: { status: 'joined' } }) });
  assert.deepEqual(await f.post({}), { status: 'joined' });
  assert.equal(f.mail.length, 0);

  // How the signed-in session began comes from the token the auth server accepted; signed out, nothing does.
  const jwt = `h.${Buffer.from(JSON.stringify({ amr: [{ method: 'password' }] })).toString('base64url')}.s`;
  for (const [user, want] of [[{ id: 'u1' }, [{ method: 'password' }]], [null, []]]) {
    let got;
    f = await loadFunction({ user, rpc: async (name, args) => { got = args.p_amr; return { data: { status: 'joined' } }; } });
    await f.post({}, jwt);
    assert.deepEqual(got, want);
  }

  f = await loadFunction({ rpc: async () => ({ data: { status: 'check-email', email: 'a@x.test', token: 't' } }), sent: false });
  assert.match((await f.post({})).error, /could not send/);
});
