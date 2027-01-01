// R11.12: packages, Thinking time and Execute off. The database tests need
// PGlite, like test-library.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { replay, applyFile } from './db-chain.mjs';
import { keepsKind } from '../src/lib/itemCore.js';
import { WORKS_WITHOUT_EXECUTE, filterAbout } from '../src/lib/filters.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-01-23-r11.12-packages.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';
const ADDONS = ['one_to_ones', 'councils', 'thinking_time'];

const helpers = (db) => {
  const all = async (sql, args) => (await db.query(sql, args)).rows;
  const one = async (sql, args) => (await all(sql, args))[0];
  const val = async (sql, args) => Object.values((await one(sql, args)) ?? { v: null })[0];
  return { all, one, val };
};
const insert = async (db, table, row) => {
  const keys = Object.keys(row);
  return (await db.query(`insert into ${table} (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, keys.map((k) => row[k]))).rows[0];
};
/** Runs fn signed in as a user (or anonymous), under RLS. */
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user ?? '']);
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`);
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}

async function member(db, org, role) {
  const { val } = helpers(db);
  const email = `${role}${Math.random().toString(36).slice(2, 8)}@x.test`;
  const user = await val('insert into auth.users (email) values ($1) returning id', [email]);
  await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3, $5, $4)', [org, user, role, email, role]);
  return user;
}
async function makeOrg(db, name, { execute = true } = {}) {
  const { val } = helpers(db);
  const org = await val('insert into organizations (slug, name, execute_enabled, plan, paid_through) values ($1, $2, $3, \'unlimited\', current_date + 30) returning id', [name.toLowerCase().replace(/\W+/g, '-'), name, execute]);
  const user = await member(db, org, 'champion');
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  await db.query('select seed_r9_systems($1)', [org]);
  const sys = (k) => val('select id from system_categories where org_id = $1 and seeded_from = $2', [org, k]);
  const rit = (n) => val('select id from rituals where org_id = $1 and name = $2', [org, n]);
  return { org, user, sys, rit };
}
/** What an org sees: systems, rituals with their places, rhythms. */
async function visible(db, org) {
  const { all } = helpers(db);
  return {
    systems: await all('select id, name, position, description from system_categories where org_id = $1 and not archived order by name', [org]),
    rituals: await all('select id, name, practice, minutes from rituals where org_id = $1 and not archived order by name', [org]),
    places: await all('select ritual_id, system_category_id, part, position, rs.minutes from ritual_systems rs join rituals r on r.id = rs.ritual_id where r.org_id = $1 order by 2, 3, 4, 1', [org]),
    rhythms: await all('select id, name, paused_at, pauses, archived from rhythms where org_id = $1 order by name', [org])
  };
}
const names = async (db, org, table, extra = '') => (await db.query(`select name from ${table} where org_id = $1 and not archived ${extra} order by name`, [org])).rows.map((r) => r.name);
const roll = (db, user, org, stage = null, addons = null, pace = null) =>
  as(db, user, () => db.query('select set_rollout($1, $2, $3, $4)', [org, stage, addons, pace]));
const status = (db, user, org) => as(db, user, async () => (await db.query('select rollout_status($1) s', [org])).rows[0].s);

const ALWAYS = ['Behavior of the Week', 'Highlights', 'Attendance log', 'RSVP', 'Recognize', 'Session invite', 'Wrap-up'];

test('organizations already here keep everything; Vail Daily starts at stage 1', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const { val, all } = helpers(db);
  const keeps = await makeOrg(db, 'Keeps', { execute: false });
  const vail = await makeOrg(db, 'Vail Daily', { execute: false });
  await db.query('update system_categories set archived = true where id = $1', [await keeps.sys('standup')]);
  await insert(db, 'rhythms', { org_id: keeps.org, system_category_id: await keeps.sys('pact'), name: 'Us', starts_at: '09:00', ends_at: '09:50' });
  const before = await visible(db, keeps.org);

  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);

  const after = await visible(db, keeps.org);
  const think = (x) => ({ ...x, systems: x.systems.filter((s) => s.name !== 'Thinking time'), rituals: x.rituals.filter((r) => r.name !== 'Thinking time') });
  assert.deepEqual(think(after).systems, before.systems);
  assert.deepEqual(think(after).rituals, before.rituals);
  assert.deepEqual(after.rhythms, before.rhythms);
  assert.equal(after.places.length, before.places.length + 2);
  assert.ok(await keeps.sys('thinking_time'));
  assert.deepEqual(await all('select stage, addons, pace from rollouts where org_id = $1', [keeps.org]), [{ stage: 4, addons: ADDONS, pace: 'steady' }]);
  assert.deepEqual(await all('select stage, addons, pace from rollouts where org_id = $1', [vail.org]), [{ stage: 1, addons: [], pace: 'steady' }]);
  assert.deepEqual(await names(db, vail.org, 'system_categories'), []);
  assert.deepEqual(await names(db, vail.org, 'rituals'), [...ALWAYS].sort());
  assert.equal(await val(`select count(*)::int from record_events where org_id = $1 and field = 'archived'`, [vail.org]), 0);

  // A second run resets nothing.
  await roll(db, vail.user, vail.org, 2);
  const TABLES = ['packages', 'ritual_library', 'rollouts', 'rollout_events', 'rituals', 'ritual_systems', 'system_categories', 'rhythms', 'record_events', 'data_marks'];
  const snap = async () => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await all(`select to_jsonb(x)::text j from ${t} x order by 1`)])));
  const once = await snap();
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  assert.deepEqual(await snap(), once);
});

test('up, back and up again restores the same set, and keeps what people did', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val, one } = helpers(db);
  const w = await makeOrg(db, 'New Org');
  assert.equal((await status(db, w.user, w.org)).stage, 1);
  assert.deepEqual(await names(db, w.org, 'system_categories'), []);
  assert.deepEqual(await names(db, w.org, 'rituals'), [...ALWAYS].sort());
  assert.equal(await val('select rhythms_enabled from organizations where id = $1', [w.org]), false);
  await insert(db, 'rituals', { org_id: w.org, name: 'Our own', filter: 'discussion' });

  await roll(db, w.user, w.org, 4, ADDONS);
  assert.equal(await val('select rhythms_enabled from organizations where id = $1', [w.org]), true);
  const full = await visible(db, w.org);
  assert.equal(full.systems.length, 10);

  // Edits, a person's own archive, a renamed ready-made one and an own ritual on a held system.
  await db.query(`update rituals set practice = 'Ours.', name = 'Huddle check' where id = $1`, [await w.rit('Check-in')]);
  await db.query(`update rituals set name = 'Kudos' where id = $1`, [await w.rit('Recognize')]);
  const annual = await w.sys('strategy_annual');
  await as(db, w.user, () => db.query('select archive_system($1, true)', [annual]));
  await insert(db, 'ritual_systems', { ritual_id: await w.rit('Our own'), system_category_id: await w.sys('standup'), part: 'meeting', position: 9 });
  const rhythm = async (k, name) => insert(db, 'rhythms', { org_id: w.org, system_category_id: await w.sys(k), name, starts_at: '09:00', ends_at: '09:15' });
  const huddle = await rhythm('standup', 'Huddle');
  const resting = await rhythm('standup', 'Resting');
  await db.query(`update rhythms set paused_at = '2026-01-01' where id = $1`, [resting.id]);
  const set = await visible(db, w.org);

  await roll(db, w.user, w.org, 1, []);
  const low = await visible(db, w.org);
  assert.deepEqual(low.systems, []);
  assert.deepEqual(low.rituals.map((r) => r.name), ['Attendance log', 'Behavior of the Week', 'Highlights', 'Kudos', 'Our own', 'RSVP', 'Session invite', 'Wrap-up']);
  assert.ok((await one('select paused_at from rhythms where id = $1', [huddle.id])).paused_at);
  // No bringing it back by hand, or by seeding it.
  const standup = await w.sys('standup');
  for (const [sql, args] of [['update system_categories set archived = false where id = $1', [standup]],
    ['select seed_system($1, $2)', [w.org, 'standup']], ['select archive_system($1, false)', [standup]],
    ['update rhythms set paused_at = null where id = $1', [huddle.id]]]) {
    await assert.rejects(as(db, w.user, () => db.query(sql, args)), /This is in the Team rhythm package\. Turn that on first\./, sql);
  }
  await db.query('select seed_system($1, $2)', [w.org, 'standup']);
  assert.equal(await val('select archived from system_categories where id = $1', [standup]), true);

  await roll(db, w.user, w.org, 4, ADDONS);
  const again = await visible(db, w.org);
  assert.deepEqual([again.systems, again.rituals, again.places], [set.systems, set.rituals, set.places]);
  assert.equal(await val('select archived from system_categories where id = $1', [annual]), true, 'their own archive stays');
  const h = await one('select paused_at, jsonb_array_length(pauses) n from rhythms where id = $1', [huddle.id]);
  assert.deepEqual([h.paused_at, h.n], [null, 1]);
  assert.ok((await one('select paused_at from rhythms where id = $1', [resting.id])).paused_at, 'a person’s pause stays');
});

test('a ritual shared between two packages stays while either is on; Closure goes with Councils', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'Shared');
  const has = async (n) => (await names(db, w.org, 'rituals')).includes(n);
  await roll(db, w.user, w.org, 2);
  assert.ok(await has('Check-in'));
  assert.ok(!(await has('Accountability')));
  await roll(db, w.user, w.org, 1, ['one_to_ones']);
  assert.ok(await has('Accountability'), 'on PACT, though Same Page is off');
  assert.ok(!(await has('Check-in')));
  assert.ok(!(await has('Closure')));
  await roll(db, w.user, w.org, 1, ['councils']);
  assert.ok(await has('Closure'));
});

test('archiving by hand what a held system also uses does not lose it', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val, one } = helpers(db);
  const w = await makeOrg(db, 'By Hand');
  await roll(db, w.user, w.org, 2);
  const standup = await w.sys('standup');
  const checkIn = await w.rit('Check-in');
  const state = () => one('select archived, held_by_package from rituals where id = $1', [checkIn]);
  const archive = (on) => as(db, w.user, () => db.query('select archive_system($1, $2)', [standup, on]));

  await archive(true);
  assert.deepEqual(await state(), { archived: true, held_by_package: true });
  await archive(false);
  assert.deepEqual(await state(), { archived: false, held_by_package: false });

  await archive(true);
  await roll(db, w.user, w.org, 3);
  assert.deepEqual(await state(), { archived: false, held_by_package: false });
  assert.equal(await val('select archived from system_categories where id = $1', [standup]), true, 'their own archive stays');
});

test('every rollout_status caller uses the parameter the migration declares', () => {
  const [, param] = readFileSync(`${repo}/supabase/migrations/${NAME}`, 'utf8').match(/function rollout_status\((\w+) uuid\)/);
  const found = readdirSync(`${repo}/src`, { recursive: true }).map((f) => `src/${f}`)
    .concat(readdirSync(`${repo}/supabase/functions`, { recursive: true }).map((f) => `supabase/functions/${f}`))
    .filter((f) => /\.(js|jsx|ts)$/.test(f))
    .flatMap((f) => [...readFileSync(`${repo}/${f}`, 'utf8').matchAll(/['"]rollout_status['"],\s*\{\s*(\w+)\s*:/g)].map((m) => m[1]));
  assert.ok(found.length >= 2, 'the app and Miles both ask');
  assert.deepEqual([...new Set(found)], [param]);
});

test('who may change it, and what is refused', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val } = helpers(db);
  const w = await makeOrg(db, 'Rules', { execute: false });
  const other = await makeOrg(db, 'Other');
  const plain = await member(db, w.org, 'member');
  const leader = await member(db, w.org, 'leader');
  const admin = await member(db, w.org, 'admin');
  const boss = await val(`insert into auth.users (email) values ('super@x.test') returning id`);
  await db.query('insert into platform_admins (user_id) values ($1)', [boss]);

  await assert.rejects(roll(db, plain, w.org, 2), /Only champions and admins/);
  // A leader reads the packages and asks; turning, pace, and snooze are refused.
  await assert.rejects(roll(db, leader, w.org, 2), /Only champions and admins/);
  await assert.rejects(roll(db, leader, w.org, null, null, 'hold'), /Only champions and admins/);
  await assert.rejects(as(db, leader, () => db.query('select snooze_rollout($1)', [w.org])), /Only champions and admins/);
  await assert.rejects(roll(db, other.user, w.org, 2), /Only champions and admins/);
  await assert.rejects(roll(db, null, w.org, 2), /permission denied/);
  await assert.rejects(status(db, other.user, w.org), /Not a member/);
  await assert.rejects(as(db, leader, () => db.query('select apply_rollout($1)', [w.org])), /permission denied/);
  await assert.rejects(as(db, leader, () => db.query('update rollouts set stage = 4 where org_id = $1', [w.org])), /permission denied/);
  await assert.rejects(as(db, leader, () => db.query('select set_packages_offered($1, $2)', [w.org, []])), /Only Horizon Line/);
  await assert.rejects(roll(db, admin, w.org, 3), /Leadership team needs Execute\. Request access from your culture champion: \S+@x\.test\./);
  await assert.rejects(roll(db, admin, w.org, 4), /needs Execute/);
  await assert.rejects(roll(db, admin, w.org, null, ['councils']), /Councils needs Execute/);
  await roll(db, admin, w.org, 2, ['one_to_ones']);
  assert.equal(await val('select rhythms_enabled from organizations where id = $1', [w.org]), true);
  // Practice switched off with work in it: an admin's package doesn't switch it back on.
  await db.query('update organizations set rhythms_enabled = false where id = $1', [w.org]);
  await db.query(`insert into teams (org_id, name) values ($1, 'Ops')`, [w.org]);
  await assert.rejects(roll(db, admin, w.org, null, ['one_to_ones', 'thinking_time']), /Practice is switched off.*Request access from your culture champion/);
  await db.query('update organizations set rhythms_enabled = true where id = $1', [w.org]);
  // Execute taken away keeps what is on.
  await db.query('update organizations set execute_enabled = true where id = $1', [w.org]);
  await roll(db, admin, w.org, 3);
  await db.query('update organizations set execute_enabled = false where id = $1', [w.org]);
  await roll(db, admin, w.org, 3, [], 'hold');
  assert.equal(await val('select count(*)::int from rollout_events where org_id = $1', [w.org]), 3);

  await as(db, boss, () => db.query('select set_packages_offered($1, $2)', [w.org, ['team_rhythm', 'leadership', 'strategy', 'one_to_ones']]));
  await assert.rejects(roll(db, admin, w.org, null, ['thinking_time']), /Thinking time isn't offered to your organization\./);
  await roll(db, boss, w.org, 1);
  assert.equal((await status(db, plain, w.org)).packages.find((p) => p.key === 'thinking_time').offered, false);
});

test('the preview says what a change adds and hides', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'Preview');
  const preview = (stage, addons) => as(db, w.user, async () => (await db.query('select rollout_preview($1, $2, $3) p', [w.org, stage, addons])).rows[0].p);
  const up = await preview(3, []);
  assert.deepEqual(up.systems.map((s) => s.name), ['Standup', 'Leadership Team Session', 'Same Page Session']);
  assert.ok(up.systems.every((s) => !('minutes' in s)));
  assert.ok(up.new.includes('Check-in') && up.kept.includes('Recognize'));
  await roll(db, w.user, w.org, 3);
  await insert(db, 'rhythms', { org_id: w.org, system_category_id: await w.sys('standup'), name: 'Huddle', starts_at: '09:00', ends_at: '09:15' });
  const down = await preview(1, []);
  assert.deepEqual(down.paused, ['Huddle']);
  assert.ok(down.hidden_rituals.includes('Check-in') && !down.hidden_rituals.includes('Recognize'));
  const before = await names(db, w.org, 'rituals');
  await roll(db, w.user, w.org, 1);
  assert.deepEqual(before.filter((n) => !down.hidden_rituals.includes(n)), await names(db, w.org, 'rituals'), 'what it said is what happened');
});

test('the next stage is suggested after enough weeks of practice, at its pace', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'Paced');
  await db.query(`update rollouts set stage_since = now() - interval '100 days' where org_id = $1`, [w.org]);
  const ritual_id = await w.rit('Highlights');
  const practice = (weeksAgo, f = {}) => insert(db, 'iterations', { org_id: w.org, recorded_by: w.user, status: 'closed', held_at: new Date(Date.now() - weeksAgo * 7 * 864e5 - 36e5).toISOString(), ...(f.system_category_id ? f : { ritual_id }) });
  const s = async () => { const x = await status(db, w.user, w.org); return [x.weeks, x.needed, x.ready]; };
  await practice(0);
  await practice(0);
  assert.deepEqual(await s(), [1, 4, null]);
  await practice(1);
  await roll(db, w.user, w.org, null, null, 'faster');
  assert.deepEqual(await s(), [2, 2, 2]);
  await as(db, w.user, () => db.query('select snooze_rollout($1)', [w.org]));
  assert.deepEqual(await s(), [2, 2, null]);
  assert.ok(await helpers(db).val(`select snoozed_until > now() + interval '13 days' from rollouts where org_id = $1`, [w.org]));
  await db.query('update rollouts set snoozed_until = null where org_id = $1', [w.org]);
  await roll(db, w.user, w.org, null, null, 'slower');
  assert.deepEqual(await s(), [2, 8, null]);
  for (let n = 2; n < 8; n++) await practice(n);
  assert.deepEqual(await s(), [8, 8, 2]);
  await roll(db, w.user, w.org, null, null, 'hold');
  assert.deepEqual(await s(), [8, null, null]);
  // At stage 2, only its own systems count, from when the stage began.
  await roll(db, w.user, w.org, 2, null, 'faster');
  assert.deepEqual(await s(), [0, 2, null]);
  await db.query(`update rollouts set stage_since = now() - interval '100 days' where org_id = $1`, [w.org]);
  assert.deepEqual(await s(), [0, 2, null]);
  const system_category_id = await w.sys('standup');
  await practice(0, { system_category_id });
  await practice(1, { system_category_id });
  assert.deepEqual(await s(), [2, 2, 3]);
  await db.query('update organizations set execute_enabled = false where id = $1', [w.org]);
  assert.deepEqual(await s(), [2, 2, null]);
});

test('Thinking time is its person’s alone', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val, one } = helpers(db);
  const w = await makeOrg(db, 'Quiet');
  const other = await member(db, w.org, 'admin');
  await roll(db, w.user, w.org, null, ['thinking_time']);
  const system = await w.sys('thinking_time'), ritual = await w.rit('Thinking time');
  const start = (f) => as(db, w.user, () => insert(db, 'iterations', { org_id: w.org, recorded_by: w.user, held_at: new Date().toISOString(), status: 'live', ...f }));
  const it = await start({ system_category_id: system });
  const alone = await start({ ritual_id: ritual, status: 'closed' });
  const child = await start({ parent_id: it.id, ritual_id: ritual, status: 'closed' });
  await as(db, w.user, () => db.query('insert into session_answers (iteration_id, ritual_id, user_id, answer) values ($1, $2, $3, $4)', [it.id, ritual, w.user, 'SECRET']));
  await as(db, w.user, () => db.query(`update iterations set notes = 'SECRET' where id = $1`, [it.id]));
  await as(db, w.user, () => db.query(`update iterations set notes = 'SECRET 2' where id = $1`, [it.id]));
  const item = await as(db, w.user, () => insert(db, 'items', { org_id: w.org, kind: 'issue', level: 'org', title: 'SECRET', source_iteration_id: it.id }));
  assert.deepEqual([item.level, item.owner_id, item.team_id], ['private', w.user, null]);

  const sees = (user) => as(db, user, async () => {
    const n = async (t, col) => val(`select count(*)::int from ${t} where ${col} = any ($1)`, [[it.id, alone.id, child.id]]);
    return [await n('iterations', 'id'), await n('session_answers', 'iteration_id'), await n('record_events', 'record_id'), await val('select count(*)::int from items where id = $1', [item.id])];
  });
  const mine = await sees(w.user);
  assert.deepEqual([mine[0], mine[1], mine[3]], [3, 1, 1]);
  assert.ok(mine[2] > 0);
  assert.deepEqual(await sees(other), [0, 0, 0, 0]);
  // Its person may share what they raised.
  await as(db, w.user, () => db.query(`update items set level = 'org' where id = $1`, [item.id]));
  assert.equal(await as(db, other, () => val('select count(*)::int from items where id = $1', [item.id])), 1);

  await db.query(`update iterations set status = 'closed' where id = $1`, [it.id]);
  assert.equal(await val('select miles_run_open($1, $2)', [w.org, it.id]), false);
  assert.equal(await val('select miles_run_open($1, $2)', [w.org, alone.id]), false);
  assert.equal(await val(`select miles_record($1, 'system', $2)`, [w.org, system]), null);
  assert.equal(await val(`select miles_record($1, 'ritual', $2)`, [w.org, ritual]), null);
  assert.equal((await one('select is_one_to_one($1) v', ['thinking_time'])).v, false);
});

test('with Execute off nothing keeps, offers or mentions a measure', async () => {
  const off = { execute_enabled: false };
  assert.deepEqual(['commitment', 'measure', 'issue', 'rock'].map((k) => keepsKind(off, k)), [true, false, false, false]);
  assert.ok(keepsKind({ execute_enabled: true }, 'measure'));
  assert.ok(!WORKS_WITHOUT_EXECUTE.has('measures'));
  assert.doesNotMatch(filterAbout('status_request', null, off), /measure/i);
  // The services fetch measures only with Execute on.
  const read = (f) => readFileSync(`${repo}/supabase/functions/${f}`, 'utf8');
  for (const m of read('rhythm-emails/index.ts').matchAll(/^.*from\('measures'\)\.select\('id, name, unit.*$/gm)) assert.match(m[0], /execute_enabled/);
  assert.match(read('rhythm-emails/weekly.ts'), /execute_enabled \|\| f\.kind !== 'measure'/);
  assert.match(read('email-inbound/index.ts'), /execute_enabled \? await myMeasures/);
  assert.match(read('ai-coach/index.ts'), /if \(!o\.execute_enabled\) for \(const q of \[measures, mValues, mGoals\]\) q\.data = \[\];/);
});
