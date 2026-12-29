// R11.24: after any downgrade, whoever still has access keeps editing the
// culture and runs and tracks the behavior of the week.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay } from './db-chain.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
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
const touched = async (db, user, sql, args) => (await q(db, user, `${sql} returning 1`, args)).length;
const add = (db, sql, args) => val(db, `${sql} returning id`, args);

async function member(db, org, role) {
  const user = await add(db, 'insert into auth.users (email) values ($1)', [`${role}${Math.random().toString(36).slice(2, 9)}@x.test`]);
  await db.query('insert into memberships (org_id, user_id, role, display_name) values ($1, $2, $3::member_role, $3::text)', [org, user, role]);
  return user;
}

/** A Complete organization with Practice on, two behaviors, and the weekly practice. */
async function world(db) {
  const org = await add(db, `insert into organizations (slug, name, plan, paid_through, billing_cycle, rhythms_enabled, execute_enabled)
    values ($1, $1, 'unlimited', portal_today() + 30, 'monthly', true, true)`, [`o${Math.random().toString(36).slice(2, 8)}`]);
  const w = { org };
  for (const role of ['champion', 'member']) w[role] = await member(db, org, role);
  await db.query('select seed_r9_systems($1)', [org]);
  await db.query(`insert into org_billing (org_id, bundle) values ($1, 'complete') on conflict (org_id) do update set bundle = 'complete'`, [org]);
  w.behaviors = [];
  for (const n of [1, 2]) w.behaviors.push(await add(db, `insert into behaviors (org_id, number, title, description, quick_tip, hard_rule, failure_state) values ($1, $2, 'B' || $2::int, 'd', 't', 'r', 'f')`, [org, n]));
  w.ritual = await val(db, 'select id from rituals where org_id = $1 and applies_to_all', [org])
    ?? await add(db, `insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  w.other = await add(db, `insert into rituals (org_id, name, cadence, owner, filter, seeded_from) values ($1, 'Standup', 'Weekly', 'Lead', 'check_in', 'standup')`, [org]);
  w.system = await val(db, `select id from system_categories where org_id = $1 and seeded_from = 'leadership_team'`, [org]);
  return w;
}

const set = (db, w, sql) => db.query(`update organizations set ${sql} where id = $1`, [w.org]);
const bundle = (db, w, b) => db.query('update org_billing set bundle = $2 where org_id = $1', [w.org, b]);
// left: with no plan, only the champion can sign in.
const CASES = [
  ['a trial that ended', (db, w) => set(db, w, 'paid_through = null, trial_ends_at = portal_today() - 1, trial_used = true'), { noPlan: true }],
  ['a subscription that ended', (db, w) => set(db, w, 'paid_through = portal_today() - 30, cancel_at_period_end = true'), { noPlan: true }],
  ['lapsed', (db, w) => set(db, w, 'paid_through = portal_today() - 30'), { noPlan: true }],
  ['monthly Essentials after Complete', (db, w) => bundle(db, w, 'practice'), {}],
  ['Practice switched off', (db, w) => set(db, w, 'rhythms_enabled = false'), {}]
];

for (const [name, downgrade, { noPlan }] of CASES) {
  test(`${name}: the behavior of the week can be chosen, run, recorded, and tracked`, { skip }, async () => {
    const db = await replay(PGlite, repo);
    const w = await world(db);
    const earlier = await add(db, 'insert into iterations (org_id, ritual_id, behavior_ids, held_at) values ($1, $2, array[$3::uuid], now() - interval \'8 days\')', [w.org, w.ritual, w.behaviors[0]]);
    await downgrade(db, w);
    const me = w.champion;

    // Choose it, or let it rotate.
    assert.equal(await touched(db, me, 'update organizations set weekly_behavior_id = $2 where id = $1', [w.org, w.behaviors[1]]), 1);
    await set(db, w, `auto_advance = true, weekly_set_at = now() - interval '7 days'`);
    await q(db, me, 'select maybe_advance_weekly($1)', [w.org]);
    assert.equal(await val(db, 'select weekly_behavior_id from organizations where id = $1', [w.org]), w.behaviors[0]);

    // Run It Here, as the app does it.
    const [{ id }] = await q(db, me, `insert into iterations (org_id, ritual_id, held_at, started_at, block_started_at, status, is_draft, recorded_by, run_by, live_here, behavior_ids)
      values ($1, $2, now(), now(), now(), 'live', false, $3, $3, true, array[$4::uuid]) returning id`, [w.org, w.ritual, me, w.behaviors[0]]);
    await q(db, me, `insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present') on conflict (iteration_id, user_id) do nothing`, [id, me]);
    await q(db, me, `insert into session_answers (iteration_id, ritual_id, user_id, answer) values ($1, $2, $3, 'yes')`, [id, w.ritual, me]);
    await q(db, me, `insert into session_highlights (org_id, iteration_id, tone, body) values ($1, $2, 'good', 'x')`, [w.org, id]);
    await q(db, me, 'select live_set($1, null, null, true)', [id]);
    assert.equal(await touched(db, me, `update iterations set notes = 'how it went' where id = $1`, [id]), 1);
    // Record one that already happened.
    assert.equal(await touched(db, me, 'insert into iterations (org_id, ritual_id, held_at, recorded_by, behavior_ids) values ($1, $2, now(), $3, array[$4::uuid])', [w.org, w.ritual, me, w.behaviors[0]]), 1);

    // History, which streaks and tracking are counted from.
    const runs = await q(db, me, 'select id from iterations where ritual_id = $1', [w.ritual]);
    assert.equal(runs.length, 3);
    assert.ok(runs.some((r) => r.id === earlier));

    // The culture stays editable.
    assert.equal(await touched(db, me, `update organizations set vision = 'v', mission = 'm' where id = $1`, [w.org]), 1);
    assert.equal(await touched(db, me, `update behaviors set title = 'new' where id = $1`, [w.behaviors[0]]), 1);
    assert.equal(await touched(db, me, `update rituals set name = 'Ours' where id = $1`, [w.ritual]), 1);

    // Nothing else opens up.
    const no = /View only|comes with|package|Practice plan|row-level/;
    if (noPlan || name === 'Practice switched off') {
      await assert.rejects(q(db, me, 'insert into iterations (org_id, system_category_id, held_at, recorded_by) values ($1, $2, now(), $3)', [w.org, w.system, me]), no);
    }
    if (noPlan) {
      await assert.rejects(q(db, me, `insert into items (org_id, kind, title, level) values ($1, 'rock', 'r', 'org')`, [w.org]), no);
      assert.equal((await q(db, w.member, 'select id from iterations where org_id = $1', [w.org])).length, 0);
      await assert.rejects(q(db, w.member, 'insert into iterations (org_id, ritual_id, held_at, recorded_by) values ($1, $2, now(), $3)', [w.org, w.ritual, w.member]), no);
    }
  });
}
