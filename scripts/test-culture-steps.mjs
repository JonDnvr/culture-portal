// R11.30: the round goes forward, and every step can be run again. The database cases need PGlite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { passedSteps, nextStep, tipFor, ROUND } from '../supabase/functions/_shared/trialTips.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-18-r11.30a-steps.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const ran = { done: true, how: 'run' };
const no = { done: false, how: null };
const written = { done: true, how: null };
const before = { done: false, before: true, how: null };
/** [name, gather, refine, review, settle, howto, launch, practice] → what is skipped, and what is next. */
const CASES = [
  ['nothing yet', [no, no, no, no, no, no, no], [], 'gather'],
  ['written only: Refine counts, Gather is not passed over', [no, written, no, no, no, no, no], [], 'gather'],
  ['practiced first: Launch is not passed over', [no, written, no, no, no, no, ran], [], 'gather'],
  ['review finished, Gather never run', [no, written, ran, ran, no, no, no], ['gather'], 'howto'],
  ['review finished, nothing written', [no, no, ran, ran, no, no, no], ['gather', 'refine'], 'howto'],
  ['launched without the rest', [no, no, no, no, no, ran, no], ['gather', 'refine', 'review', 'settle', 'howto'], 'practice'],
  ['launched and practiced', [no, no, no, no, no, ran, ran], ['gather', 'refine', 'review', 'settle', 'howto'], null],
  ['refine recorded', [no, { done: true, how: 'imported' }, no, no, no, no, no], ['gather'], 'review'],
  ['earlier round counts', [before, before, no, no, no, before, no], [], 'review'],
  ['review in a later round, others done before', [before, before, ran, ran, no, before, before], [], 'howto'],
  ['all run', [ran, ran, ran, ran, ran, ran, ran], [], null],
  ['gather run again after launch moves nothing back', [ran, no, no, no, no, ran, no], ['refine', 'review', 'settle', 'howto'], 'practice'],
  ['review closed and not settled', [ran, written, ran, no, no, no, no], [], 'settle']
];
const stepsOf = (row) => Object.fromEntries(ROUND.map((k, i) => [k, row[i]]));
const nextOf = (steps) => ROUND.find((k) => !steps[k].done && !steps[k].before && !passedSteps(steps).includes(k)) ?? null;

test('the rule, over a table of cases', () => {
  for (const [name, row, skipped, next] of CASES) {
    assert.deepEqual([passedSteps(stepsOf(row)), nextOf(stepsOf(row))], [skipped, next], name);
  }
});

test('a trial is never sent back to Gather once the review is done', () => {
  const f = { role: 'champion', real: true, surveyed: true, published: 3, input: true, settled: true, launch_held: false, launch: false, dismissed: {}, left: 20 };
  assert.equal(nextStep(f), 'launch');
  assert.equal(tipFor(f).id, 'launch');
  assert.equal(tipFor({ ...f, practice: true, recognized: true }).id, 'launch', 'practice does not pass Launch over');
  assert.equal(nextStep({ ...f, published: 0, input: false, settled: false }), 'gather');
  assert.equal(nextStep({ ...f, input: false, settled: false, refine_run: true }), 'input');
});

test('the database agrees', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
  await applyFile(db, `${repo}supabase/migrations/2027-02-21-r11.30d-howto.sql`);
  await applyFile(db, `${repo}supabase/migrations/2027-03-04-r11.34.sql`);
  for (const [name, row, skipped] of CASES) {
    const got = (await db.query('select culture_round_skips($1::jsonb) v', [JSON.stringify(stepsOf(row))])).rows[0].v;
    assert.deepEqual(got, skipped, name);
  }
});

const all = async (db, sql, args) => (await db.query(sql, args)).rows;
const val = async (db, sql, args) => Object.values((await all(db, sql, args))[0] ?? { v: null })[0];
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const q = (db, user, sql, args) => as(db, user, () => all(db, sql, args));
const call = async (db, user, fn, ...args) => (await q(db, user, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args))[0].v;

test('after a finished review with Gather never run, Launch can be started, and every step runs twice', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const org = await val(db, `insert into organizations (slug, name, plan, paid_through, billing_cycle)
    values ('steps', 'steps', 'unlimited', portal_today() + 30, 'yearly') returning id`);
  const user = await val(db, `insert into auth.users (email) values ('c@x.test') returning id`);
  await db.query(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'champion', 'C', 'c@x.test')`, [org, user]);
  await db.query(`insert into org_billing (org_id, bundle) values ($1, 'complete') on conflict (org_id) do update set bundle = 'complete'`, [org]);
  await db.query('select rollout_row($1)', [org]);
  await db.query(`update rollouts set not_offered = '{}' where org_id = $1`, [org]);
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  await db.query(`insert into behaviors (org_id, number, title, description) values ($1, 1, 'One', 'Do it.')`, [org]);
  await call(db, user, 'seed_system', org, 'build_culture');
  await call(db, user, 'seed_system', org, 'culture_refresh');
  const sys = (k) => val(db, 'select id from system_categories where org_id = $1 and seeded_from = $2', [org, k]);
  const run = async (key) => q(db, user, `insert into iterations (org_id, system_category_id, status, held_at, recorded_by, practiced_user_ids) values ($1, $2, null, now(), $3, array[$3]::uuid[]) returning id`, [org, await sys(key), user]);
  const program = () => call(db, user, 'culture_program', org);
  const under = async () => (await call(db, user, 'review_status', org)).under_way;

  // The review was finished; Gather was never run.
  await db.query(`insert into culture_steps (org_id, round, step, how) values ($1, 1, 'review', 'imported')`, [org]);
  let f = await program();
  assert.deepEqual([f.steps.gather.skipped, f.steps.gather.done, f.steps.launch.skipped, f.steps.launch.done], [true, false, undefined, false]);
  assert.equal(nextOf({ ...f.steps }), 'howto', 'how to practice comes next, and Launch can still be run');
  assert.equal(await under(), true);

  // Launch starts, live, past every guard.
  const [live] = await q(db, user, `insert into iterations (org_id, system_category_id, status, held_at, started_at, block_started_at, recorded_by)
    values ($1, $2, 'live', now(), now(), now(), $3) returning id`, [org, await sys('culture_launch'), user]);
  assert.ok(live.id);
  await q(db, user, `update iterations set status = null where id = $1`, [live.id]);
  await run('culture_launch');
  f = await program();
  assert.equal(f.steps.launch.done, true);
  for (const k of ['culture_gather', 'culture_refine', 'culture_refresh']) { await run(k); await run(k); }
  f = await program();
  assert.deepEqual(['gather', 'refine', 'review', 'launch'].map((k) => [k, f.steps[k].done, !!f.steps[k].skipped]), [['gather', true, false], ['refine', true, false], ['review', true, false], ['launch', true, false]]);
});

test('every step has a button, and only the next one is filled', () => {
  const src = readFileSync(`${repo}src/components/TrialGuide.jsx`, 'utf8');
  assert.match(src, /\{r\.next \? <span className="stepnext">\{act\(r\)\}<\/span> : act\(r\)\}/);
  assert.match(src, /'Run it again' : r\.skipped \? 'Run it'/);
  assert.match(src, /'Review again'/);
});
