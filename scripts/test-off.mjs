// R11.23: features that are off, the way to turn them on, and asking the
// champion. The database tests need PGlite, like test-bundles.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { offFeatures, wayOn, change, priceLine } from '../src/lib/off.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-08-r11.23-view-only.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const all = async (db, sql, args) => (await db.query(sql, args)).rows;
const val = async (db, sql, args) => Object.values((await all(db, sql, args))[0] ?? { v: null })[0];
async function q(db, user, sql, args) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await all(db, sql, args); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const call = async (db, user, fn, ...args) => (await q(db, user, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args))[0].v;

async function member(db, org, role) {
  const email = `${role}${Math.random().toString(36).slice(2, 9)}@x.test`;
  const user = await val(db, 'insert into auth.users (email) values ($1) returning id', [email]);
  await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $4)', [org, user, role, email]);
  return user;
}
async function world(db, bundle) {
  const org = await val(db, `insert into organizations (slug, name, plan, paid_through, billing_cycle)
    values ($1, $1, 'unlimited', portal_today() + 30, 'monthly') returning id`, [`o${Math.random().toString(36).slice(2, 8)}`]);
  const w = { org };
  for (const role of ['champion', 'admin', 'leader', 'member']) w[role] = await member(db, org, role);
  await db.query('select seed_r9_systems($1)', [org]);
  await db.query('insert into org_billing (org_id, bundle) values ($1, $2) on conflict (org_id) do update set bundle = $2', [org, bundle]);
  return w;
}
const offOf = async (db, w) => offFeatures(await call(db, w.champion, 'off_state', w.org));
const byKey = (list) => Object.fromEntries(list.map((f) => [f.key, f]));

test('each plan lists what is off and the way on', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, 'practice');
  await db.query(`insert into rollouts (org_id, stage, not_offered) values ($1, 4, '{define_culture}')
    on conflict (org_id) do update set stage = 4, not_offered = '{define_culture}'`, [w.org]);
  let off = byKey(await offOf(db, w));
  assert.deepEqual([off.execute.how, off.execute.plan], ['plan', 'execute']);
  assert.deepEqual([off.standup.how, off.standup.plan], ['plan', 'rhythm']);
  assert.deepEqual([off.brainstorm.plan, off.context.plan], ['complete', 'complete']);
  assert.ok(!off.build, 'not offered unless a super user offers it');

  await db.query(`update org_billing set bundle = 'complete' where org_id = $1`, [w.org]);
  off = byKey(await offOf(db, w));
  assert.ok(!off.execute && !off.context && !off.strategy);

  // Included in the plan but switched off: the package turns it on.
  await db.query(`insert into rollouts (org_id, stage, addons) values ($1, 1, '{}')
    on conflict (org_id) do update set stage = 1, addons = '{}'`, [w.org]);
  off = byKey(await offOf(db, w));
  assert.deepEqual([off.standup.how, off.one_to_ones.how, off.brainstorm.how], ['switch', 'switch', 'switch']);

  // Refused by a super user: not offered.
  await db.query(`update rollouts set not_offered = '{councils}' where org_id = $1`, [w.org]);
  await db.query(`update org_billing set features = '{"thinking_time": false}' where org_id = $1`, [w.org]);
  off = byKey(await offOf(db, w));
  assert.ok(!off.councils && !off.thinking_time);
});

test('a trial has only Launch off', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, 'practice');
  await db.query(`update organizations set paid_through = null, trial_ends_at = portal_today() + 20, trial_used = true where id = $1`, [w.org]);
  await db.query(`insert into rollouts (org_id, stage, addons, trial_path) values ($1, 4, array(select key from packages where kind = 'addon'), true)
    on conflict (org_id) do update set stage = 4, addons = excluded.addons, trial_path = true, not_offered = '{}'`, [w.org]);
  const off = await offOf(db, w);
  assert.deepEqual(off.map((f) => f.key), ['launch']);
  const s = await call(db, w.champion, 'off_state', w.org);
  assert.match(priceLine(s, off[0]), /^Included with any annual plan, or with Complete\./);
  assert.doesNotMatch(priceLine(s, off[0]), /You pay/);
});

test('who turns it on, who asks, and the price from the organization’s own settings', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, 'practice');
  await db.query(`update org_billing set prices = '{"execute": {"small_monthly": 61}}' where org_id = $1`, [w.org]);
  const s = await call(db, w.champion, 'off_state', w.org);
  const ex = byKey(offFeatures(s)).execute;
  assert.equal(priceLine(s, ex), 'Included in the Execute plan: $61 a month for your size. You pay $15 a month now.');
  assert.deepEqual(change(s, ex), { plan: 'execute', billing: 'monthly' });
  assert.equal(wayOn(ex, { canLead: true, canBuy: true }), 'see');
  assert.equal(wayOn(ex, { canLead: true, canBuy: false }), 'ask');
  assert.equal(wayOn(ex, { canLead: false, canBuy: false }), null);
  assert.equal(wayOn({ how: 'switch' }, { canLead: true, canBuy: false }), 'on');
});

test('asking puts one item in the champion’s Inbox, once in seven days', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, 'practice');
  const count = () => val(db, `select count(*)::int from notifications where user_id = $1 and kind = 'feature_ask'`, [w.champion]);
  const first = await call(db, w.leader, 'ask_feature', w.org, 'execute');
  const again = await call(db, w.leader, 'ask_feature', w.org, 'execute');
  assert.deepEqual(again, first);
  assert.equal(await count(), 1);
  await call(db, w.admin, 'ask_feature', w.org, 'execute');
  await call(db, w.leader, 'ask_feature', w.org, 'standup');
  assert.equal(await count(), 3);
  await db.exec(`update feature_asks set asked_at = now() - interval '8 days'`);
  await call(db, w.leader, 'ask_feature', w.org, 'execute');
  assert.equal(await count(), 4);
  assert.ok((await call(db, w.leader, 'off_state', w.org)).asked.execute);
  const inbox = await call(db, w.champion, 'inbox', w.org);
  assert.equal(inbox.items[0].title, 'leader asked you to turn on Execute');
  assert.equal(await val(db, `select count(*)::int from notifications where kind = 'feature_ask' and digested_at is null`), 0, 'no email');
  await assert.rejects(call(db, w.member, 'ask_feature', w.org, 'execute'), /Only leaders/);
  await assert.rejects(call(db, w.leader, 'ask_feature', w.org, 'anything at all'), /No such feature/);
  await assert.rejects(q(db, w.leader, 'delete from feature_asks'), /permission denied/);
  const other = await world(db, 'practice');
  await assert.rejects(call(db, other.leader, 'off_state', w.org), /Not a member/);
});

test('the refusals say plan', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, 'practice');
  await assert.rejects(q(db, w.champion, `insert into items (org_id, kind, title, level) values ($1, 'issue', 'x', 'org')`, [w.org]), /comes with the Execute plan/);
});

test('safe to run twice', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
});
