import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay } from './db-chain.mjs';
import { offFeatures, oneScreen } from '../src/lib/off.js';
import { BUNDLES } from '../supabase/functions/_shared/bundles.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite).catch(() => null);
const skip = !PGlite && 'PGlite is not installed';

const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0];
async function as(db, user, run) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await run(); } finally { await db.exec(`reset role; select set_config('test.uid', '', false)`); }
}

/** A paying organization on `bundle`, with its champion. */
async function world(db, bundle = 'practice', cycle = 'monthly') {
  const n = Math.random().toString(36).slice(2, 8);
  const champion = await val(db, 'insert into auth.users (email) values ($1) returning id', [`c${n}@x.test`]);
  const org = await val(db, `insert into organizations (slug, name, execute_enabled, plan, paid_through, billing_cycle)
    values ($1, $1, true, 'unlimited', current_date + 30, $2) returning id`, [`o${n}`, cycle]);
  await db.query(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'champion', 'Cam', $3)`, [org, champion, `c${n}@x.test`]);
  await db.query('insert into rollouts (org_id, stage, addons) values ($1, 4, array(select key from packages where kind = \'addon\')) on conflict (org_id) do update set stage = 4', [org]);
  await db.query('insert into org_billing (org_id) values ($1) on conflict (org_id) do nothing', [org]);
  const w = { db, org, champion };
  w.plan = (b) => db.query('update org_billing set bundle = $2 where org_id = $1', [org, b]);
  if (bundle) await w.plan(bundle);
  w.ritual = await val(db, `insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Huddle', true, 'Weekly', 'Everyone') returning id`, [org]);
  w.system = async (key) => val(db, `insert into system_categories (org_id, name, position, seeded_from) values ($1, $2, 1, $2)
    on conflict do nothing returning id`, [org, key]).then(async (id) => id ?? val(db, 'select id from system_categories where org_id = $1 and seeded_from = $2', [org, key]));
  return w;
}

const WAYS = { here: { status: 'live', live_here: true }, live: { status: 'live' }, own: { status: 'open', async_until: '2999-01-01' } };
function start(w, way, extra = {}) {
  const row = { org_id: w.org, ritual_id: w.ritual, recorded_by: w.champion, is_draft: false, live_blocks: '[]', ...WAYS[way], ...extra };
  const keys = Object.keys(row);
  return as(w.db, w.champion, () => val(w.db, `insert into iterations (${keys.join(', ')}, held_at) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}, now()) returning id`, Object.values(row)));
}
const all = async (w) => { for (const way of Object.keys(WAYS)) assert.ok(await start(w, way), way); };
const REFUSED = /Live and async sessions come with the Practice plan/;

test('Essentials starts sessions on one screen only; a running one carries on after a downgrade', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, 'rhythm');
  await all(w);
  const running = await start(w, 'live');
  await w.plan('practice');
  assert.ok(await start(w, 'here'));
  await assert.rejects(start(w, 'live'), REFUSED);
  await assert.rejects(start(w, 'own'), REFUSED);
  await as(db, w.champion, () => db.query(`insert into session_answers (iteration_id, ritual_id, user_id, answer) values ($1, $2, $3, 'here')`, [running, w.ritual, w.champion]));
  await as(db, w.champion, () => db.query(`update iterations set notes = 'joined' where id = $1`, [running]));
  await as(db, w.champion, () => db.query(`update iterations set status = 'done' where id = $1`, [running]).catch(async () => db.query(`update iterations set status = 'closed' where id = $1`, [running])));
  const here = await start(w, 'here');
  await assert.rejects(as(db, w.champion, () => db.query('update iterations set live_here = false where id = $1', [here])), REFUSED);
  // The service keeps everything.
  await db.query(`insert into iterations (org_id, ritual_id, status, held_at) values ($1, $2, 'live', now())`, [w.org, w.ritual]);
});

test('Practice, a trial, a plan from before plans and a free override keep every way', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await all(await world(db, 'rhythm'));
  await all(await world(db, null));
  const trial = await world(db);
  await db.query(`update organizations set paid_through = null, trial_ends_at = current_date + 10 where id = $1`, [trial.org]);
  await all(trial);
  const free = await world(db);
  await db.query(`update organizations set override_kind = 'invoiced', override_until = current_date + 30 where id = $1`, [free.org]);
  await all(free);
});

test('annual Essentials runs Build and Launch your culture every way', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, 'practice', 'yearly');
  const launch = await w.system('culture_launch');
  for (const way of ['live', 'own', 'here']) assert.ok(await start(w, way, { system_category_id: launch, ritual_id: null }), way);
  await assert.rejects(start(w, 'live'), REFUSED);
});

test('the annual refresh comes with Complete; the quarterly one stays in Execute', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, 'complete');
  const off = async () => val(db, 'select bundle_off($1)', [w.org]);
  assert.ok(!(await off()).includes('strategy_annual'));
  await w.plan('execute');
  const now = await off();
  assert.ok(now.includes('strategy_annual'));
  assert.ok(!now.includes('strategy_refresh'));
  const state = await as(db, w.champion, () => val(db, 'select off_state($1)', [w.org]));
  assert.deepEqual(offFeatures(state).filter((f) => /strategy/.test(f.key)).map((f) => [f.key, f.plan]), [['annual_strategy', 'complete']]);
});

test('the screens: one way on Essentials, and the plans say so', () => {
  const s = { live_off: true, systems_off: [] };
  assert.equal(oneScreen(s), true);
  assert.equal(oneScreen(s, { seeded_from: 'culture_launch' }), false);
  assert.equal(oneScreen({ live_off: true, systems_off: ['culture_launch'] }, { seeded_from: 'culture_launch' }), true);
  assert.equal(oneScreen({ live_off: false }), false);
  const live = offFeatures({ ...s, not_offered: [], refused: [], effective: 'practice' }).find((f) => f.key === 'live');
  assert.equal(live.plan, 'rhythm');
  assert.match(BUNDLES[0].adds.join(), /Run It Here/);
  assert.match(BUNDLES[3].adds.join(), /Annual Strategy Refresh/);
  assert.doesNotMatch(BUNDLES[2].adds.join(), /Annual/);
  assert.match(readFileSync(new URL('../src/components/ui.jsx', import.meta.url), 'utf8'), /oneScreen \? null : live/);
});
