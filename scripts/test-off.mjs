// R11.23: features that are off, the way to turn them on, and asking the
// champion. The database tests need PGlite, like test-bundles.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { offFeatures, wayOn, change, priceLine } from '../src/lib/off.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-08-r11.23-view-only.sql';
const NEXT = '2027-02-11-r11.24-off.sql';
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
  const org = await val(db, `insert into organizations (slug, name, plan, paid_through, billing_cycle, rhythms_enabled)
    values ($1, $1, 'unlimited', portal_today() + 30, 'monthly', true) returning id`, [`o${Math.random().toString(36).slice(2, 8)}`]);
  const w = { org };
  for (const role of ['champion', 'admin', 'leader', 'member']) w[role] = await member(db, org, role);
  await db.query('select seed_r9_systems($1)', [org]);
  await db.query('insert into org_billing (org_id) values ($1) on conflict (org_id) do nothing', [org]);
  await db.query('update org_billing set bundle = $2 where org_id = $1', [org, bundle]);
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
  assert.equal(wayOn({ how: 'switch' }, { canLead: true, canBuy: false, canSwitch: true }), 'on');
  assert.equal(wayOn({ how: 'switch' }, { canLead: true, canBuy: false, canSwitch: false }), 'ask');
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
  await applyFile(db, `${repo}/supabase/migrations/${NEXT}`);
});

/* ---------------------------------------------------------------- view only */

const COVERED = ['themes', 'initiatives', 'outcomes', 'items', 'item_attachments', 'item_events', 'item_weeks',
  'measures', 'measure_goals', 'measure_values', 'measure_entries', 'period_closures', 'period_versions',
  'record_comments', 'proposals', 'proposal_votes', 'iterations', 'iteration_attachments', 'session_answers', 'session_people',
  'session_ratings', 'session_highlights', 'council_notes', 'rhythms', 'rhythm_answers', 'rhythm_rsvps',
  'boards', 'board_cards', 'board_done', 'board_gaps', 'board_moves', 'board_notes', 'board_prework', 'board_sends',
  'board_sessions', 'board_values', 'board_votes', 'sg_runs', 'sg_answers', 'sg_marks', 'sg_people',
  'system_categories', 'placements', 'rhythm_people', 'rhythm_rituals', 'ritual_systems', 'behavior_rituals', 'ritual_filters', 'teams', 'team_members', 'team_join_requests', 'rituals'];

/** A Complete organization with work in Execute, a system session and the culture. */
async function built(db) {
  const w = await world(db, 'complete');
  // Every stage and add-on on.
  await db.query(`insert into rollouts (org_id, stage, addons, not_offered) values ($1, 4, array(select key from packages where kind = 'addon'), '{}')
    on conflict (org_id) do update set stage = 4, addons = excluded.addons, not_offered = '{}'`, [w.org]);
  await db.query('select apply_rollout($1)', [w.org]);
  const add = (sql, args) => val(db, `${sql} returning id`, args);
  w.item = (kind) => add(`insert into items (org_id, kind, title, level) values ($1, $2, $2, 'org')`, [w.org, kind]);
  w.issue = await w.item('issue');
  w.rock = await w.item('rock');
  w.commitment = await add(`insert into items (org_id, kind, title, level, parent_id, owner_id) values ($1, 'commitment', 'from the rock', 'org', $2, $3)`, [w.org, w.rock, w.champion]);
  w.theme = await add(`insert into themes (org_id, title) values ($1, 'T')`, [w.org]);
  w.system = await val(db, `select id from system_categories where org_id = $1 and seeded_from = 'leadership_team'`, [w.org]);
  w.session = await add(`insert into iterations (org_id, system_category_id, held_at) values ($1, $2, now())`, [w.org, w.system]);
  w.ritual = await add(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Ours', true, 'Weekly', 'Everyone')`, [w.org]);
  w.culture = await add(`insert into iterations (org_id, ritual_id, held_at) values ($1, $2, now())`, [w.org, w.ritual]);
  w.comment = await add(`insert into record_comments (org_id, kind, record_id, user_id, body) values ($1, 'item', $2, $3, 'c')`, [w.org, w.issue, w.champion]);
  w.note = await add(`insert into record_comments (org_id, kind, record_id, user_id, body) values ($1, 'item', $2, $3, 'c')`, [w.org, w.commitment, w.champion]);
  return w;
}
const VIEW = /View only|comes with|package/;
const touched = async (db, user, sql, args) => (await q(db, user, `${sql} returning 1`, args)).length;
const rename = (db, w, id, user = w.champion) => touched(db, user, `update items set title = 'new' where id = $1`, [id]);

test('every covered table has the guard', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const have = (await all(db, `select tgrelid::regclass::text t from pg_trigger where tgname = 'view_only'`)).map((r) => r.t).sort();
  assert.deepEqual(have, [...COVERED].sort());
});

for (const [state, apply] of [
  ['Practice', (db, w) => db.query(`update org_billing set bundle = 'rhythm' where org_id = $1`, [w.org])],
  ['a trial that ended', (db, w) => db.query(`update organizations set paid_through = null, trial_ends_at = portal_today() - 1, trial_used = true where id = $1`, [w.org])],
  ['lapsed', (db, w) => db.query(`update organizations set paid_through = portal_today() - 30 where id = $1`, [w.org])],
  ['ended', (db, w) => db.query(`update organizations set paid_through = portal_today() - 30, cancel_at_period_end = true where id = $1`, [w.org])]
]) {
  test(`${state}: earlier work reads and does not change, the culture stays editable`, { skip }, async () => {
    const db = await replay(PGlite, repo);
    const w = await built(db);
    const reads = () => q(db, w.champion, 'select id from items union all select id from iterations union all select id from record_comments union all select id from themes order by 1');
    const before = await reads();
    await apply(db, w);
    assert.deepEqual(await reads(), before, 'nothing hidden from them, nothing deleted');

    for (const id of [w.issue, w.rock]) {
      await assert.rejects(rename(db, w, id), VIEW);
      await assert.rejects(q(db, w.champion, 'delete from items where id = $1', [id]), VIEW);
    }
    await assert.rejects(q(db, w.champion, `update items set kind = 'commitment' where id = $1`, [w.issue]), VIEW);
    await assert.rejects(q(db, w.champion, `update themes set title = 'new' where id = $1`, [w.theme]), VIEW);
    await assert.rejects(q(db, w.champion, 'delete from themes where id = $1', [w.theme]), VIEW);
    await assert.rejects(q(db, w.champion, `update iterations set notes = 'new' where id = $1`, [w.session]), VIEW);
    await assert.rejects(q(db, w.champion, `insert into record_comments (org_id, kind, record_id, user_id, body) values ($1, 'item', $2, $3, 'more')`, [w.org, w.issue, w.champion]), VIEW);
    await assert.rejects(q(db, w.champion, `update record_comments set body = 'new' where id = $1`, [w.comment]), VIEW);

    // Always editable: commitments, even from a rock, and the culture's own.
    assert.equal(await rename(db, w, w.commitment), 1);
    assert.equal(await touched(db, w.champion, `update record_comments set body = 'new' where id = $1`, [w.note]), 1);
    assert.equal(await touched(db, w.champion, `update organizations set vision = 'v', mission = 'm' where id = $1`, [w.org]), 1);
    assert.equal(await touched(db, w.champion, `update rituals set name = 'Still ours' where id = $1`, [w.ritual]), 1);
    assert.equal(await touched(db, w.champion, `update iterations set notes = 'new' where id = $1`, [w.culture]), 1);
    await q(db, w.champion, `insert into items (org_id, kind, title, level) values ($1, 'commitment', 'new one', 'org')`, [w.org]);

    // Service jobs still write.
    await db.query(`update items set title = 'job' where id = $1`, [w.issue]);
    await db.query(`update iterations set notes = 'job' where id = $1`, [w.session]);

    // Back on Complete: all of it changes again.
    await db.query(`update organizations set paid_through = portal_today() + 30, cancel_at_period_end = false where id = $1`, [w.org]);
    await db.query(`update org_billing set bundle = 'complete' where org_id = $1`, [w.org]);
    assert.equal(await rename(db, w, w.issue), 1);
    assert.equal(await touched(db, w.champion, `update iterations set notes = 'again' where id = $1`, [w.session]), 1);
  });
}

test('a full plan, a trial, an override and a plan from before bundles change as they did', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await built(db);
  const both = async () => {
    assert.equal(await rename(db, w, w.issue), 1);
    assert.equal(await touched(db, w.champion, `update iterations set notes = 'x' where id = $1`, [w.session]), 1);
  };
  await both();
  await db.query(`update org_billing set bundle = 'practice' where org_id = $1`, [w.org]);
  await db.query(`update organizations set override_kind = 'invoiced', override_plan = 'unlimited', override_until = portal_today() + 10, execute_enabled = true where id = $1`, [w.org]);
  await db.query(`update org_billing set bundle_override = 'complete' where org_id = $1`, [w.org]);
  await both();
  await db.query(`update org_billing set bundle_override = null, bundle = null, legacy = true where org_id = $1`, [w.org]);
  await db.query(`update organizations set override_kind = null, override_until = null, execute_enabled = true where id = $1`, [w.org]);
  await db.query(`update system_categories set held_by_package = false, archived = false where org_id = $1`, [w.org]);
  await both();
  await db.query(`update org_billing set bundle = 'practice', legacy = false where org_id = $1`, [w.org]);
  await db.query(`update organizations set paid_through = null, trial_ends_at = portal_today() + 10, trial_used = true where id = $1`, [w.org]);
  await db.query(`update organizations set execute_enabled = true where id = $1`, [w.org]);
  await db.query(`update system_categories set held_by_package = false, archived = false where org_id = $1`, [w.org]);
  await both();
});

test('privacy does not widen, and deleting still works', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await built(db);
  const secret = await val(db, `insert into items (org_id, kind, title, level, owner_id, created_by) values ($1, 'issue', 'mine', 'private', $2, $2) returning id`, [w.org, w.leader]);
  const sees = async (user) => (await q(db, user, 'select 1 from items where id = $1', [secret])).length;
  const before = [await sees(w.leader), await sees(w.champion), await sees(w.member)];
  await db.query(`update org_billing set bundle = 'practice' where org_id = $1`, [w.org]);
  assert.deepEqual([await sees(w.leader), await sees(w.champion), await sees(w.member)], before);

  // Clearing example content, and what a delete carries along.
  const example = await val(db, `insert into items (org_id, kind, title, level, is_example) values ($1, 'issue', 'ex', 'org', true) returning id`, [w.org]);
  assert.equal(await touched(db, w.champion, 'delete from items where id = $1', [example]), 1);
  assert.equal(await touched(db, w.champion, 'delete from rituals where id = $1', [w.ritual]), 1);
  // A person, then the whole organization.
  await db.query(`select set_config('test.uid', $1, false)`, [w.champion]);
  await db.query('delete from memberships where org_id = $1 and user_id = $2', [w.org, w.leader]);
  await db.query('delete from organizations where id = $1', [w.org]);
  await db.query(`select set_config('test.uid', '', false)`);
  assert.equal(await val(db, 'select count(*)::int from items where org_id = $1', [w.org]), 0);
});

test('the rule runs for every covered table', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await built(db);
  await db.query(`update org_billing set bundle = 'practice' where org_id = $1`, [w.org]);
  const row = { org_id: w.org, kind: 'item', record_id: w.issue, item_id: w.issue, iteration_id: w.session, about_kind: 'item', about_id: w.issue, system_category_id: w.system };
  for (const t of COVERED) {
    const v = await val(db, 'select view_only_row($1, $2)', [t, JSON.stringify(t === 'items' ? { ...row, kind: 'issue' } : row)]);
    assert.equal(typeof v, 'boolean', t);
  }
  for (const t of ['themes', 'measures', 'record_comments', 'item_events', 'iterations', 'session_answers', 'rhythms']) {
    assert.equal(await val(db, 'select view_only_row($1, $2)', [t, JSON.stringify(row)]), true, t);
  }
});

test('the screens mark the same records view only', async () => {
  const { isViewOnly, hasExecuteWork, featureFor, featureOfSystem } = await import('../src/lib/off.js');
  const s = { execute_view: true, view_systems: ['lt'] };
  const data = { items: [{ id: 'i', kind: 'issue' }, { id: 'c', kind: 'commitment' }], activity: { iterations: [{ id: 'a', system_category_id: 'lt' }, { id: 'b', system_category_id: 'other' }] },
    systems: [{ id: 'lt', seeded_from: 'leadership_team' }] };
  assert.equal(isViewOnly(s, data, 'item', 'i'), true);
  assert.equal(isViewOnly(s, data, 'item', 'c'), false);
  assert.equal(isViewOnly(s, data, 'behavior', 'x'), false);
  assert.equal(isViewOnly(s, data, 'iteration', 'a'), true);
  assert.equal(isViewOnly(s, data, 'iteration', 'b'), false);
  assert.equal(isViewOnly(null, data, 'item', 'i'), false);
  assert.equal(featureFor(data, 'iteration', 'a'), featureOfSystem('leadership_team'));
  assert.equal(hasExecuteWork({ items: [{ kind: 'commitment' }, { kind: 'rock', is_example: true }] }), false);
  assert.equal(hasExecuteWork(data), true);
});

test('Practice shows the Off group once, and a view-only item offers no Edit', () => {
  const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.equal(src('views/Cadence.jsx').match(/<OffGroup\b/g).length, 1);
  assert.match(src('components/items.jsx'), /!locked && \(ctx\.canEdit[^\n]*Choose Edit to add one/);
});

/** A Complete organization with a rhythm, a culture ritual on a system and past answers; `offIt` takes it to Practice. */
async function setupWorld(db) {
  const w = await built(db);
  const add = (sql, args) => val(db, `${sql} returning id`, args);
  w.rhythm = await add(`insert into rhythms (org_id, system_category_id, name, starts_at, ends_at) values ($1, $2, 'LT', '09:00', '10:00')`, [w.org, w.system]);
  await db.query('insert into ritual_systems (ritual_id, system_category_id) values ($1, $2)', [w.ritual, w.system]);
  w.held = await add(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Past', false, 'Weekly', 'Everyone')`, [w.org]);
  w.past = await add(`insert into iterations (org_id, system_category_id, held_at) values ($1, $2, now())`, [w.org, w.system]);
  await db.query('insert into session_answers (iteration_id, ritual_id, user_id, answer) values ($1, $2, $3, $4)', [w.past, w.held, w.leader, 'said']);
  w.offIt = () => db.query(`update org_billing set bundle = 'rhythm' where org_id = $1`, [w.org]);
  return w;
}
const drop = (db, user, table, id) => touched(db, user, `delete from ${table} where id = $1`, [id]);

test('a delete that would take view-only history is refused, and works once on again', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await setupWorld(db);
  await w.offIt();
  await assert.rejects(drop(db, w.champion, 'rituals', w.held), /past sessions that are view only\. Archive it instead/);
  assert.equal(await touched(db, w.champion, 'update rituals set archived = true where id = $1', [w.held]), 1, 'archiving does work');
  await assert.rejects(drop(db, w.champion, 'system_categories', w.system), /past sessions that are view only, so it can't be deleted/);
  await assert.rejects(call(db, w.champion, 'delete_system', w.system), /view only|recorded sessions/);
  assert.equal(await val(db, 'select count(*)::int from session_answers where iteration_id = $1', [w.past]), 1);
  // Nothing view only under it: deletes as before.
  const spare = await val(db, `insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Spare', false, 'Weekly', 'Everyone') returning id`, [w.org]);
  assert.equal(await drop(db, w.champion, 'rituals', spare), 1);

  await db.query(`update org_billing set bundle = 'complete' where org_id = $1`, [w.org]);
  assert.equal(await drop(db, w.champion, 'rituals', w.held), 1);
});

test('an off system’s setup is view only; culture rituals are not', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await setupWorld(db);
  await w.offIt();
  await assert.rejects(q(db, w.champion, `update system_categories set name = 'x' where id = $1`, [w.system]), /View only/);
  await assert.rejects(q(db, w.champion, 'insert into rhythm_people (rhythm_id, user_id, position) values ($1, $2, 0)', [w.rhythm, w.champion]), /View only/);
  await assert.rejects(q(db, w.champion, 'insert into rhythm_rituals (rhythm_id, ritual_id, part, lead_user_id) values ($1, $2, \'meeting\', $3)', [w.rhythm, w.ritual, w.champion]), /View only/);
  // The culture ritual on that agenda: edited, and its links saved as the app saves them.
  assert.equal(await touched(db, w.champion, `update rituals set name = 'Ours still' where id = $1`, [w.ritual]), 1);
  await q(db, w.champion, 'delete from ritual_systems where ritual_id = $1', [w.ritual]);
  await q(db, w.champion, 'insert into ritual_systems (ritual_id, system_category_id) values ($1, $2)', [w.ritual, w.system]);
});

test('leaving, deleting an organization and super-user clean-up still work while off', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await setupWorld(db);
  await db.query('update items set owner_id = $2 where id = $1', [w.issue, w.leader]);
  await w.offIt();
  // The service calls this, with no signed-in user.
  await db.query('select leave_org($1, $2)', [w.org, w.leader]);
  assert.equal(await val(db, 'select owner_id from items where id = $1', [w.issue]), null);
  const root = await val(db, `insert into auth.users (email) values ('root@x.test') returning id`);
  await db.query('insert into platform_admins (user_id) values ($1)', [root]);
  await db.query(`select set_config('test.uid', $1, false)`, [root]);
  await db.query('delete from rituals where id = $1', [w.held]);
  await db.query('delete from organizations where id = $1', [w.org]);
  await db.query(`select set_config('test.uid', '', false)`);
  assert.equal(await val(db, 'select count(*)::int from system_categories where org_id = $1', [w.org]), 0);
});

/* ---------------------------------------------------------- the two switches */

const SWITCHED = /switched off for your organization, and nothing was deleted\. Contact Horizon Line to turn this on/;

test('Execute switched off keeps its work view only, for legacy too, and comes back whole', { skip }, async () => {
  const db = await replay(PGlite, repo);
  for (const legacy of [false, true]) {
    const w = await built(db);
    if (legacy) await db.query('update org_billing set bundle = null, legacy = true where org_id = $1', [w.org]);
    await db.query('update organizations set execute_enabled = false where id = $1', [w.org]);
    const s = await call(db, w.champion, 'off_state', w.org);
    assert.deepEqual([s.execute_view, s.execute_switched], [true, true], `legacy ${legacy}`);
    await assert.rejects(rename(db, w, w.issue), SWITCHED);
    await assert.rejects(q(db, w.champion, 'delete from items where id = $1', [w.rock]), SWITCHED);
    await assert.rejects(q(db, w.champion, `insert into themes (org_id, title) values ($1, 'n')`, [w.org]), VIEW);
    await assert.rejects(q(db, w.champion, `update themes set title = 'n' where id = $1`, [w.theme]), SWITCHED);
    await assert.rejects(q(db, w.champion, `update record_comments set body = 'n' where id = $1`, [w.comment]), SWITCHED);
    assert.equal(await rename(db, w, w.commitment), 1);
    assert.equal(await touched(db, w.champion, `update record_comments set body = 'n' where id = $1`, [w.note]), 1);
    const team = await val(db, `insert into teams (org_id, name) values ($1, $2) returning id`, [w.org, `T${legacy}`]);
    await q(db, w.champion, `insert into items (org_id, kind, title, level, team_id) values ($1, 'notice', 'n', 'team', $2)`, [w.org, team]);
    // Practice is untouched.
    assert.equal(await touched(db, w.champion, `update iterations set notes = 'n' where id = $1`, [w.session]), 1);
    assert.equal(await val(db, 'select count(*)::int from items where org_id = $1', [w.org]), 4);

    await db.query('update organizations set execute_enabled = true where id = $1', [w.org]);
    assert.equal(await rename(db, w, w.issue), 1);
    assert.equal(await touched(db, w.champion, `update themes set title = 'back' where id = $1`, [w.theme]), 1);
  }
});

test('Practice switched off keeps teams, rhythms, and the Playbook view only; the culture stays editable', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await setupWorld(db);
  const add = (sql, args) => val(db, `${sql} returning id`, args);
  const team = await add(`insert into teams (org_id, name) values ($1, 'Ops')`, [w.org]);
  const member = await add('insert into team_members (team_id, org_id, user_id) values ($1, $2, $3)', [team, w.org, w.leader]);
  const own = await add(`insert into system_categories (org_id, name, position) values ($1, 'Our own', 99)`, [w.org]);
  const reads = () => q(db, w.champion, 'select id from teams union all select id from rhythms union all select id from system_categories union all select id from rituals union all select id from iterations order by 1');
  const before = await reads();
  await db.query('update organizations set rhythms_enabled = false where id = $1', [w.org]);
  assert.deepEqual(await reads(), before, 'all readable');
  const s = await call(db, w.champion, 'off_state', w.org);
  assert.equal(s.practice_view, true);
  assert.ok(s.view_systems.includes(own) && s.view_systems.includes(w.system));

  for (const [sql, args] of [
    [`update teams set name = 'x' where id = $1`, [team]],
    [`insert into teams (org_id, name) values ($1, 'New')`, [w.org]],
    ['update team_members set left_on = current_date where id = $1', [member]],
    [`update rhythms set name = 'x' where id = $1`, [w.rhythm]],
    ['delete from rhythms where id = $1', [w.rhythm]],
    [`update system_categories set name = 'x' where id = $1`, [own]],
    [`update rituals set name = 'x' where id = $1`, [w.held]],
    [`update iterations set notes = 'x' where id = $1`, [w.session]],
    [`insert into iterations (org_id, system_category_id, held_at) values ($1, $2, now())`, [w.org, w.system]]
  ]) await assert.rejects(q(db, w.champion, sql, args), VIEW, sql);
  await assert.rejects(call(db, w.champion, 'archive_team', team, 'keep'), SWITCHED);
  await assert.rejects(call(db, w.champion, 'seed_system', w.org, 'brainstorm'), VIEW);

  // The weekly practice, the culture, and action items.
  assert.equal(await touched(db, w.champion, `update rituals set name = 'Still ours' where id = $1`, [w.ritual]), 1);
  assert.equal(await touched(db, w.champion, `update iterations set notes = 'n' where id = $1`, [w.culture]), 1);
  await q(db, w.champion, 'insert into iterations (org_id, ritual_id, held_at, recorded_by) values ($1, $2, now(), $3)', [w.org, w.ritual, w.champion]);
  assert.equal(await rename(db, w, w.commitment), 1);
  assert.equal(await touched(db, w.champion, `update organizations set vision = 'v' where id = $1`, [w.org]), 1);
  assert.equal(await rename(db, w, w.issue), 1, 'Execute is untouched');

  await db.query('update organizations set rhythms_enabled = true where id = $1', [w.org]);
  assert.equal(await touched(db, w.champion, `update teams set name = 'x' where id = $1`, [team]), 1);
  assert.equal(await touched(db, w.champion, `update rhythms set name = 'x' where id = $1`, [w.rhythm]), 1);
  assert.equal(await touched(db, w.champion, `update rituals set name = 'x' where id = $1`, [w.held]), 1);
  assert.equal(await touched(db, w.champion, `update iterations set notes = 'x' where id = $1`, [w.session]), 1);
});

/* ------------------------------------------------------- R11.25: off means off */

const ROLES = ['super', 'champion', 'admin', 'leader', 'member'];
// Refused by a rule, or nothing reached by row security: either way nothing changed.
const nothing = async (db, user, sql, args) => {
  try { return (await q(db, user, `${sql} returning 1`, args)).length === 0; }
  catch (e) { assert.match(e.message, /View only|comes with|package|switched off|no plan|row-level security|permission denied|Turn that on|plan\./i, sql); return true; }
};

/** A Complete organization with a ritual on a culture system held only by the Leadership Team Meeting. */
async function offWorld(db) {
  const w = await setupWorld(db);
  const add = (sql, args) => val(db, `${sql} returning id`, args);
  w.super = await val(db, `insert into auth.users (email) values ($1) returning id`, [`root${Math.random().toString(36).slice(2)}@x.test`]);
  await db.query('insert into platform_admins (user_id) values ($1)', [w.super]);
  w.own = await add(`insert into rituals (org_id, name, applies_to_all, cadence, owner, seeded_from) values ($1, 'LT only', false, 'Weekly', 'Everyone', 'lt_only')`, [w.org]);
  await db.query('insert into ritual_systems (ritual_id, system_category_id) values ($1, $2)', [w.own, w.system]);
  w.team = await add(`insert into teams (org_id, name) values ($1, 'Ops')`, [w.org]);
  return w;
}

const WAYS_OFF = {
  'Practice switched off': (db, w) => db.query('update organizations set rhythms_enabled = false where id = $1', [w.org]),
  'held by package stage': async (db, w) => {
    await db.query(`update rollouts set stage = 1, addons = '{}' where org_id = $1`, [w.org]);
    await db.query('select apply_rollout($1)', [w.org]);
  },
  'not in the plan': (db, w) => db.query(`update org_billing set bundle = 'practice' where org_id = $1`, [w.org]),
  'no plan': (db, w) => db.query(`update organizations set paid_through = portal_today() - 60, trial_used = true where id = $1`, [w.org])
};

for (const [way, apply] of Object.entries(WAYS_OFF)) {
  test(`off means off, ${way}: every role, and the weekly practice ritual stays`, { skip }, async () => {
    const db = await replay(PGlite, repo);
    const w = await offWorld(db);
    await apply(db, w);
    const s = await call(db, w.champion, 'off_state', w.org);
    assert.ok(s.view_rituals.includes(w.own), 'the ritual is listed view only');
    assert.ok(!s.view_rituals.includes(w.ritual), 'the weekly practice is not');
    const all = way === 'Practice switched off' || way === 'no plan';
    assert.equal(s.practice_view, all);
    for (const role of ROLES) {
      const u = w[role];
      for (const [sql, args] of [
        [`update rituals set name = 'x' where id = $1`, [w.own]],
        ['delete from ritual_systems where ritual_id = $1', [w.own]],
        [`update system_categories set name = 'x' where id = $1`, [w.system]],
        [`update rhythms set name = 'x' where id = $1`, [w.rhythm]],
        [`update iterations set notes = 'x' where id = $1`, [w.past]],
        ['insert into iterations (org_id, ritual_id, held_at, recorded_by) values ($1, $2, now(), $3)', [w.org, w.own, u]],
        ['insert into iterations (org_id, system_category_id, held_at, recorded_by) values ($1, $2, now(), $3)', [w.org, w.system, u]],
        ...(all ? [[`update teams set name = 'x' where id = $1`, [w.team]], [`insert into teams (org_id, name, created_by) values ($1, $2, $3)`, [w.org, `n${role}`, u]]] : [])
      ]) assert.ok(await nothing(db, u, sql, args), `${role}: ${sql}`);
    }
    // Running and tracking the weekly practice ritual, and editing it.
    // With no plan, row security already pauses everyone but the champion.
    for (const role of way === 'no plan' ? ['champion'] : ['super', 'champion', 'member']) {
      await q(db, w[role], 'insert into iterations (org_id, ritual_id, held_at, recorded_by) values ($1, $2, now(), $3)', [w.org, w.ritual, w[role]]);
    }
    assert.equal(await touched(db, w.champion, `update rituals set practice = 'still ours' where id = $1`, [w.ritual]), 1);
    assert.equal(await touched(db, w.champion, `update organizations set vision = 'v' where id = $1`, [w.org]), 1);
    assert.equal(await rename(db, w, w.commitment), 1);
  });
}

test('Execute switched off refuses every role, and names who to ask', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await offWorld(db);
  await db.query('update organizations set execute_enabled = false where id = $1', [w.org]);
  for (const role of ROLES) {
    assert.ok(await nothing(db, w[role], `update items set title = 'x' where id = $1`, [w.issue]), role);
    assert.ok(await nothing(db, w[role], `update themes set title = 'x' where id = $1`, [w.theme]), role);
  }
  const email = await val(db, `select email from memberships where org_id = $1 and role = 'champion'`, [w.org]);
  await assert.rejects(rename(db, w, w.issue), /Contact Horizon Line to turn this on\./);
  await assert.rejects(rename(db, w, w.issue, w.admin), new RegExp(`Request access from your culture champion: ${email.replace(/\./g, '\\.')}\\.`));
  await assert.rejects(rename(db, w, w.issue, w.super), /Turn it on in Admin, Super admin\./);
  await db.query(`update memberships set email = null where org_id = $1 and role = 'champion'`, [w.org]);
  await assert.rejects(rename(db, w, w.issue, w.admin), /your culture champion\./);
});

test('a package stage names Packages; a plan that lacks it names the plan', { skip }, async () => {
  const db = await replay(PGlite, repo);
  for (const [way, words] of [['held by package stage', /This package is off, and nothing was deleted\. An admin can turn it on in Admin, Packages\./],
    ['not in the plan', /This is off on your plan/], ['no plan', /This is off on your plan/]]) {
    const w = await offWorld(db);
    await WAYS_OFF[way](db, w);
    for (const [sql, id] of [[`update rituals set name = 'x' where id = $1`, w.own], [`update system_categories set name = 'x' where id = $1`, w.system]]) {
      await assert.rejects(q(db, w.champion, sql, [id]), words, `${way}: ${sql}`);
    }
  }
});

test('a plan ending that puts Practice back off makes work view only, and locks nobody who never had it', { skip }, async () => {
  const db = await replay(PGlite, repo);
  for (const work of [true, false]) {
    const w = await world(db, 'practice');
    if (work) await db.query(`insert into teams (org_id, name) values ($1, 'T')`, [w.org]);
    await db.query('update org_billing set was_rhythms = false, was_execute = false, applied_rank = 1 where org_id = $1', [w.org]);
    await db.query('update org_billing set bundle = null where org_id = $1', [w.org]);
    await db.query('select apply_bundle($1)', [w.org]);
    const row = (await all(db, 'select rhythms_enabled, practice_off from organizations where id = $1', [w.org]))[0];
    assert.deepEqual([row.rhythms_enabled, row.practice_off], [false, work], `work ${work}`);
  }
});

test('who to ask, and the screens follow the database', async () => {
  const { askWho, isViewOnly, featureFor } = await import('../src/lib/off.js');
  const people = [{ role: 'champion', email: 'c@x.test' }];
  assert.deepEqual(askWho({ isSuper: true, role: 'owner' }), { who: 'super' });
  assert.deepEqual(askWho({ role: 'champion', off: {} }), { who: 'horizon' });
  assert.deepEqual(askWho({ role: 'champion', off: { no_plan: true } }), { who: 'choose' });
  assert.deepEqual(askWho({ role: 'member', people }), { who: 'champion', email: 'c@x.test' });
  assert.deepEqual(askWho({ role: 'admin', people: [] }), { who: 'champion', email: null });
  const s = { view_rituals: ['held'], view_systems: ['sys'] };
  const data = { behaviors: [{ placements: [{ id: 'p', systemId: 'sys' }] }], allSystems: [{ id: 'sys', seeded_from: 'standup', held_by_package: true }],
    allRituals: [{ id: 'held', ritual_systems: [{ system_category_id: 'sys' }] }] };
  assert.equal(isViewOnly(s, data, 'ritual', 'held'), true);
  assert.equal(isViewOnly(s, data, 'ritual', 'other'), false);
  assert.equal(isViewOnly(s, data, 'placement', 'p'), true);
  assert.equal(featureFor(data, 'ritual', 'held'), 'standup');
});

test('the Name page has a notice for each behavior with proposals, and Practice offers Home’s buttons', () => {
  const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.match(src('views/Clarity.jsx'), /withProps\.map\(/);
  assert.match(src('views/Clarity.jsx'), /openBeh\(b\.id, 'proposals'\)/);
  for (const f of ['views/Home.jsx', 'views/Cadence.jsx']) assert.match(src(f), /<BehaviorActions /, f);
});

test('Execute off hides the list add buttons and + Propose', () => {
  const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.match(src('views/Execute.jsx'), /if \(locked \|\| \(\['theme', 'measure'\]/);
  assert.match(src('views/Execute.jsx'), /viewOnly\?\.\('execute'\) && <button className="xlink" onClick=\{\(\) => onNew/);
  assert.match(src('components/ItemTable.jsx'), /!ctx\.viewOnly\?\.\('item', i\.id\) && <button className="rowlink raise"/);
});
