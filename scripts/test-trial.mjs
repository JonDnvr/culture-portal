// R11.16: the trial with everything but Launch your culture. The database tests
// need PGlite, like test-packages.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { billingNotices, noticeEmail } from '../supabase/functions/_shared/billing.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-01-29-r11.16-trial.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';
const HELD = /included with any annual plan/;

const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] ?? { v: null })[0];
/** Runs fn signed in as a user, under RLS. */
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const q = (db, user, sql, args) => as(db, user, async () => (await db.query(sql, args)).rows);
const call = async (db, user, fn, ...args) => (await q(db, user, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args))[0].v;

async function member(db, org, role) {
  const email = `${role}${Math.random().toString(36).slice(2, 8)}@x.test`;
  const user = await val(db, 'insert into auth.users (email) values ($1) returning id', [email]);
  await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $4)', [org, user, role, email]);
  return user;
}
/** As signup makes one (trial), or one that has paid. */
async function makeOrg(db, name, { trial = true } = {}) {
  const org = await val(db, `insert into organizations (slug, name, plan, trial_ends_at, trial_used, paid_through, has_example_content)
    values ($1, $1, 'unlimited', case when $2 then portal_today() + 29 end, $2, case when not $2 then portal_today() + 30 end, true) returning id`, [name, trial]);
  const champion = await member(db, org, 'champion');
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  await db.query(`insert into values_ (org_id, name, is_example) values ($1, 'Care', true)`, [org]);
  await db.query(`insert into behaviors (org_id, number, title, description, is_example) values ($1, 1, 'Example one', '', true)`, [org]);
  await db.query('select seed_r9_systems($1)', [org]);
  return { org, champion };
}
const sys = (db, w, key) => val(db, 'select id from system_categories where org_id = $1 and seeded_from = $2', [w.org, key]);
const ritual = (db, w, name) => val(db, 'select id from rituals where org_id = $1 and name = $2 and not archived limit 1', [w.org, name]);
const state = (db, user, w) => call(db, user, 'trial_state', w.org);
const run = async (db, w, { system = null, rit = null, status = null } = {}, user = w.champion) => q(db, user,
  `insert into iterations (org_id, system_category_id, ritual_id, held_at, status, is_draft, recorded_by, recorded_by_name)
   values ($1, $2, $3, now(), $4, false, $5, 'x') returning id`, [w.org, system, rit, status, user]);
const schedule = async (db, w, key) => q(db, w.champion,
  `insert into rhythms (org_id, system_category_id, name, starts_at, ends_at) values ($1, $2, 'R', '09:00', '10:00') returning id`, [w.org, await sys(db, w, key)]);
const set = (db, w, fields) => db.query(`update organizations set ${Object.keys(fields).map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [w.org, ...Object.values(fields)]);

test('a new trial: everything available, one path on, Launch there but held', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'trial');
  const s = await call(db, w.champion, 'rollout_status', w.org);
  assert.equal(s.stage, 1);
  assert.deepEqual(s.addons, ['brainstorm', 'define_culture']);
  assert.equal(s.launch_held, true);
  assert.ok(s.packages.every((p) => p.offered && !p.needs_execute));
  for (const k of ['brainstorm', 'culture_gather', 'culture_refine', 'culture_launch', 'culture_refresh']) {
    assert.equal(await val(db, 'select archived from system_categories where id = $1', [await sys(db, w, k)]), false, k);
  }
  assert.equal(await val(db, 'select execute_enabled from organizations where id = $1', [w.org]), false);
  assert.equal(await val(db, 'select rhythms_enabled from organizations where id = $1', [w.org]), true);

  // The champion turns on the rest, Execute with it.
  await call(db, w.champion, 'set_rollout', w.org, 4, ['one_to_ones', 'councils', 'thinking_time', 'brainstorm', 'define_culture'], null);
  assert.equal(await val(db, 'select execute_enabled from organizations where id = $1', [w.org]), true);
  assert.ok(await sys(db, w, 'leadership_council'));
  // But can't flip the switches by hand.
  await q(db, w.champion, 'update organizations set execute_enabled = false where id = $1', [w.org]);
  assert.equal(await val(db, 'select execute_enabled from organizations where id = $1', [w.org]), true);
  await assert.rejects(q(db, w.champion, 'update rollouts set trial_path = false where org_id = $1', [w.org]), /permission denied/);
});

test('Launch is refused during a trial, and open once subscribed', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'trial');
  const launch = await sys(db, w, 'culture_launch');
  const own = await ritual(db, w, 'Favorite and hardest');
  const blocked = async () => {
    await assert.rejects(run(db, w, { system: launch, status: 'live' }), HELD);
    await assert.rejects(run(db, w, { system: launch }), HELD);
    await assert.rejects(run(db, w, { rit: own, status: 'open' }), HELD);
    await assert.rejects(schedule(db, w, 'culture_launch'), HELD);
    await assert.rejects(q(db, w.champion, 'update system_categories set seeded_from = null where id = $1', [launch]), HELD);
    await assert.rejects(q(db, w.champion, 'update rituals set seeded_from = null where id = $1', [own]), HELD);
  };
  await blocked();
  // Gather and shared rituals run; a session can't be moved onto Launch.
  const [it] = await run(db, w, { system: await sys(db, w, 'culture_gather') });
  await run(db, w, { rit: await ritual(db, w, 'Wrap-up') });
  await assert.rejects(q(db, w.champion, 'update iterations set system_category_id = $2 where id = $1', [it.id, launch]), HELD);
  // A card on file, or an extension, is not a subscription.
  await set(db, w, { has_payment_method: true, billing_cycle: 'monthly', override_kind: 'extension', override_until: '2999-01-01' });
  await blocked();

  for (const paid of [{ override_kind: 'invoiced' }, { override_kind: null, paid_through: '2999-01-01' }]) {
    await set(db, w, paid);
    assert.equal((await state(db, w.champion, w)).launch_held, false);
    await run(db, w, { system: launch });
    await schedule(db, w, 'culture_launch');
  }
  await set(db, w, { paid_through: '2000-01-01' });
  assert.equal((await state(db, w.champion, w)).launch_held, true);
});

test('organizations already here are unchanged, running trials included', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const paid = await makeOrg(db, 'paid', { trial: false });
  const running = await makeOrg(db, 'running');
  const tables = ['organizations', 'rollouts', 'system_categories', 'rituals', 'ritual_systems', 'rhythms'];
  const snap = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t,
    (await db.query(`select (to_jsonb(x) - 'trial_path')::text j from ${t} x order by 1`)).rows])));
  const before = await snap();
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  assert.deepEqual(await snap(), before);
  for (const w of [paid, running]) {
    assert.deepEqual(await state(db, w.champion, w), { launch_held: false, guide: null });
    assert.equal((await call(db, w.champion, 'rollout_status', w.org)).packages.find((p) => p.key === 'define_culture').offered, false);
    await assert.rejects(call(db, w.champion, 'set_rollout', w.org, 3, null, null), /needs Execute/);
  }
  // A paid organization made after this is as before.
  const later = await makeOrg(db, 'later', { trial: false });
  assert.deepEqual((await call(db, later.champion, 'rollout_status', later.org)).addons, []);
  assert.equal(await sys(db, later, 'culture_launch'), null);
});

test('the guide counts what was done, not examples, and closes for good', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'trial');
  const other = await member(db, w.org, 'member');
  assert.equal((await state(db, other, w)).guide, null);
  const g = async () => (await state(db, w.champion, w)).guide;
  const flags = async () => { const x = await g(); return ['check', 'gather', 'refine', 'practice', 'plan'].filter((k) => x[k]); };
  assert.deepEqual(await flags(), []);
  assert.deepEqual([(await g()).day, (await g()).week], [1, 1]);
  await db.query(`insert into iterations (org_id, system_category_id, held_at, is_draft, is_example, recorded_by_name) values ($1, $2, now(), false, true, 'x')`, [w.org, await sys(db, w, 'culture_gather')]);
  await db.query(`insert into behaviors (org_id, number, title, description, is_draft) values ($1, 2, 'Drafted', '', true)`, [w.org]);
  assert.deepEqual(await flags(), []);
  assert.equal((await g()).drafts, 1);
  await db.query(`insert into check_results (user_id, kind, answers) values ($1, 'team', array_fill(3, array[24])::smallint[])`, [w.champion]);
  await run(db, w, { system: await sys(db, w, 'culture_gather') });
  await db.query(`update behaviors set is_draft = false where org_id = $1 and number = 2`, [w.org]);
  await run(db, w, { rit: await ritual(db, w, 'Behavior of the Week') });
  await set(db, w, { billing_cycle: 'yearly' });
  assert.deepEqual(await flags(), ['check', 'gather', 'refine', 'practice', 'plan']);
  await set(db, w, { trial_ends_at: await val(db, 'select portal_today() + 8') });
  assert.deepEqual([(await g()).day, (await g()).week], [22, 4]);
  await call(db, w.champion, 'dismiss_notice', `trialguide:${w.org}`);
  assert.equal(await g(), null);
});

test('an ended trial: the champion alone, and their culture still reads', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'trial');
  const mate = await member(db, w.org, 'member');
  await db.query(`insert into behaviors (org_id, number, title, description) values ($1, 2, 'Ours', '')`, [w.org]);
  await set(db, w, { trial_ends_at: '2000-01-01' });
  assert.equal(await val(db, 'select access_status($1)', [w.org]), 'trial_ended');
  for (const [table, n] of [['organizations', 1], ['values_', 1], ['behaviors', 2]]) {
    const read = `select count(*)::int v from ${table} where ${table === 'organizations' ? 'id' : 'org_id'} = $1`;
    assert.equal((await q(db, w.champion, read, [w.org]))[0].v, n, table);
    assert.equal((await q(db, mate, read, [w.org]))[0].v, 0, `${table}, teammate`);
  }
  assert.deepEqual(await state(db, w.champion, w), { launch_held: true, guide: null });
  await assert.rejects(run(db, w, { system: await sys(db, w, 'culture_launch') }), HELD);
});

test('the notices say what is kept, and link to the handout', () => {
  const org = { name: 'A', plan: 'unlimited', trial_ends_at: '2027-01-30' };
  for (const [kind, day] of [['trial', '2027-01-25'], ['trial-ended', '2027-02-02']]) {
    const m = noticeEmail(kind, org, day);
    assert.equal(m.also.path, '?open=handout');
    assert.match(m.body, /[Nn]othing is deleted/);
    assert.match(m.body, /PDF/);
    assert.match(billingNotices(org, day)[0].text, /PDF/);
  }
  assert.equal(noticeEmail('grace', { ...org, paid_through: '2027-01-30' }, '2027-02-01').also, null);
});
