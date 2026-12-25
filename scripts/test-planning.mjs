// R11.9.1: the three-year context, combining rocks and initiative budgets.
// The tests that run SQL need PGlite, like test-library.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { TOPICS, TOPIC_QUESTIONS, noteKey, mergeNotes, pulseRows, groupNotes, topicGroups, milesMessage, contextFrom } from '../src/lib/council.js';
import { FILTER, EXECUTE_FILTERS } from '../src/lib/filters.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const R119 = '2027-01-18-r11.9.1-planning.sql';
const migration = `${repo}/supabase/migrations/${R119}`;
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

/* ------------------------------------------------------------ the grouping */

const themes = [{ id: 't1', title: 'First', position: 1, active: true }];
const sessions = [{ id: 's2', held_at: '2026-12-02T15:00:00Z' }, { id: 's1', held_at: '2026-11-02T15:00:00Z' }];
const note = (iteration_id, topic, question, body, theme_id = null) => ({ iteration_id, theme_id, topic, question, body });
const notes = [
  note('s1', 'competitors', 'gap', 'New entrant.'),
  note('s1', 'employees', 'strength', 'People stay.'),
  note('s2', 'employees', 'matters', 'Flexibility.'),
  note('s1', 'employees', 'matters', 'Pay.'),
  note('s1', 'customers', 'gap', '   '),
  note('s1', null, 'mood', 'Calm.', 't1')
];

test('topic notes are grouped by group then question, in the order they are talked through', () => {
  const g = topicGroups(notes, { sessions });
  assert.deepEqual(g.map((x) => x.title), ['Employees', 'Competitors and substitutes']);
  assert.deepEqual(g[0].questions.map((q) => q.key), ['matters', 'strength']);
  assert.deepEqual(g[0].questions[0].entries.map((e) => e.note.body), ['Flexibility.', 'Pay.']);
  assert.equal(topicGroups(notes, { sessions, prefix: 'Three-year context' })[0].title, 'Three-year context: Employees');
  assert.equal(contextFrom('Employees'), 'From Three-year context: Employees.');
  const sent = milesMessage(g, { period: 'x to y', nameOf: () => 'Operations' });
  assert.match(sent.text, /## Employees\nWhat matters most to them in 3 years:\n- Operations, 2026-12-02: Flexibility\./);
});

test('the council pulse never shows a topic note, as General or anywhere', () => {
  const only = notes.filter((n) => n.topic);
  assert.deepEqual(groupNotes(only, { sessions, themes }), []);
  assert.deepEqual(groupNotes(notes, { sessions, themes }).map((x) => x.id), ['t1']);
  assert.deepEqual(pulseRows({ execute: true, themes, notes: only }).map((r) => r.id), ['t1']);
});

test('each group and question is its own note', () => {
  const keys = TOPICS.flatMap((t) => TOPIC_QUESTIONS.map((q) => noteKey(null, q.key, t.key)));
  assert.equal(new Set(keys).size, 12);
  const merged = mergeNotes({}, [note('s', 'employees', 'gap', 'a'), note('s', 'customers', 'gap', 'b')]);
  assert.equal(Object.keys(merged).length, 2);
});

test('the three-year context works with Execute off', () => {
  assert.equal(FILTER.context_review.name, 'Three-year context');
  assert.ok(!EXECUTE_FILTERS.has('context_review'));
});

/* ------------------------------------------------------------ the database */

const helpers = (db) => {
  const all = async (sql, args) => (await db.query(sql, args)).rows;
  const one = async (sql, args) => (await all(sql, args))[0];
  const val = async (sql, args) => Object.values((await one(sql, args)) ?? { v: null })[0];
  return { all, one, val };
};
const uid = (db, id) => db.query(`select set_config('test.uid', $1, false)`, [id ?? '']);
/** Run as a signed-in person, under row level security. */
async function as(db, user, fn) {
  await uid(db, user);
  await db.exec('set role authenticated');
  try { return await fn(); } finally { await db.exec('reset role'); await uid(db, ''); }
}

async function member(db, org, role, name) {
  const { val } = helpers(db);
  const user = await val('insert into auth.users (email) values ($1) returning id', [`${name}@${org}.test`]);
  await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3, $4, $5)', [org, user, role, name, `${name}@${org}.test`]);
  return user;
}
async function makeOrg(db, name = 'Test Org', { seed = true } = {}) {
  const { val } = helpers(db);
  const org = await val('insert into organizations (slug, name) values ($1, $2) returning id', [name.toLowerCase().replace(/\W+/g, '-'), name]);
  const user = await member(db, org, 'champion', 'champion');
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  if (seed) await db.query('select seed_r9_systems($1)', [org]);
  return { org, user };
}
const agenda = async (db, org) => (await db.query(
  `select r.name from ritual_systems rs join rituals r on r.id = rs.ritual_id join system_categories s on s.id = rs.system_category_id
    where s.org_id = $1 and s.seeded_from = 'strategy_annual' and rs.part = 'meeting' order by rs.position`, [org])).rows.map((x) => x.name);
const SNAPSHOT = ['ritual_library', 'rituals', 'ritual_systems', 'system_categories', 'record_events', 'council_notes', 'data_marks'];
const snapshot = async (db) => Object.fromEntries(await Promise.all(SNAPSHOT.map(async (t) =>
  [t, (await db.query(`select to_jsonb(x)::text j from ${t} x order by 1`)).rows.map((r) => r.j)])));

const ANNUAL = ['Recognize', 'Three-year context', 'Vision and scorecard', 'Theme review', 'Annual goal review', 'Annual rock review', "Quarter's focus", 'Solve the top issues', 'Wrap-up'];

test('organizations already here get it once, after Recognize, and a second run changes nothing', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < R119);
  const { val, all } = helpers(db);
  const usual = (await makeOrg(db, 'Usual')).org;
  const noAwards = (await makeOrg(db, 'No Awards')).org;
  await db.query(`delete from ritual_systems rs using rituals r, system_categories s
     where rs.ritual_id = r.id and s.id = rs.system_category_id and s.org_id = $1 and s.seeded_from = 'strategy_annual' and r.filter = 'awards'`, [noAwards]);
  const own = (await makeOrg(db, 'Own Way')).org;
  const mine = await val(`insert into rituals (org_id, name, filter) values ($1, 'Look ahead', 'context_review') returning id`, [own]);
  await db.query(`insert into ritual_systems (ritual_id, system_category_id, part, position)
     select $1, id, 'meeting', 20 from system_categories where org_id = $2 and seeded_from = 'strategy_annual'`, [mine, own]);
  const none = (await makeOrg(db, 'No Systems', { seed: false })).org;
  const before = await agenda(db, noAwards);

  await applyFile(db, migration);
  assert.deepEqual(await agenda(db, usual), ANNUAL);
  assert.deepEqual(await agenda(db, noAwards), ['Three-year context', ...before]);
  assert.ok(!(await agenda(db, own)).includes('Three-year context'));
  for (const o of [usual, noAwards, none]) {
    assert.equal(await val(`select count(*)::int from rituals where org_id = $1 and name = 'Three-year context' and filter = 'context_review'`, [o]), 1);
  }
  assert.equal(await val(`select count(*)::int from system_categories where org_id = $1`, [none]), 0);
  const events = await all(`select distinct via, by from record_events where field in ('agenda_added', 'agenda_order')`);
  assert.deepEqual(events, [{ via: 'migration', by: null }]);

  const once = await snapshot(db);
  await applyFile(db, migration);
  assert.deepEqual(await snapshot(db), once);
});

test('a new organization has it on the annual refresh', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val } = helpers(db);
  const { org, user } = await makeOrg(db);
  assert.deepEqual(await agenda(db, org), ANNUAL);
  // Added by hand in an org that lacks the system.
  const bare = await makeOrg(db, 'Bare', { seed: false });
  await as(db, bare.user, () => db.query(`select seed_system($1, 'strategy_annual')`, [bare.org]));
  assert.deepEqual(await agenda(db, bare.org), ANNUAL);
  assert.equal(await val(`select has_function_privilege('anon', 'seed_system(uuid, text)', 'execute')`), false);
  assert.ok(user);
});

test('notes save the old way and with a group, and a group note keeps to its shape', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val, all } = helpers(db);
  const { org, user } = await makeOrg(db);
  const session = await val(`insert into iterations (org_id, system_category_id, recorded_by)
     select $1, id, $2 from system_categories where org_id = $1 and seeded_from = 'strategy_annual' returning id`, [org, user]);
  const theme = await val(`insert into themes (org_id, title) values ($1, 'Grow') returning id`, [org]);
  const old = (q, body, was = '', th = null) => as(db, user, () => val(
    'select save_council_note(p_iteration => $1, p_theme => $2, p_question => $3, p_body => $4, p_was => $5)', [session, th, q, body, was]));
  const grouped = (topic, q, body, was = '', th = null) => as(db, user, () => val(
    'select save_council_note(p_iteration => $1, p_theme => $2, p_question => $3, p_body => $4, p_was => $5, p_topic => $6)', [session, th, q, body, was, topic]));

  assert.equal((await old('mood', 'Good.')).note.body, 'Good.');
  assert.equal((await old('mood', 'On theme.', '', theme)).note.body, 'On theme.');
  assert.equal((await grouped('employees', 'gap', 'Ageing crew.')).note.topic, 'employees');
  assert.equal((await grouped('customers', 'gap', 'Price.')).note.body, 'Price.');
  assert.equal((await grouped('employees', 'gap', 'Other words.')).conflict, true);
  assert.equal((await grouped('employees', 'gap', 'Ageing crews.', 'Ageing crew.')).note.body, 'Ageing crews.');
  assert.equal(await val('select count(*)::int from council_notes where iteration_id = $1', [session]), 4);

  await assert.rejects(grouped('employees', 'mood', 'x'), /No such question/);
  await assert.rejects(grouped('nobody', 'gap', 'x'), /No such group/);
  await assert.rejects(grouped('employees', 'matters', 'x', '', theme), /no theme/);
  await assert.rejects(old('gap', 'x'), /No such question/);
  // The table holds the line for a direct write too.
  await assert.rejects(db.query(`insert into council_notes (org_id, iteration_id, question, body) values ($1, $2, 'gap', 'x')`, [org, session]), /council_notes_topic_check/);
  await assert.rejects(db.query(`insert into council_notes (org_id, iteration_id, topic, question, body) values ($1, $2, 'employees', 'mood', 'x')`, [org, session]), /council_notes_topic_check/);
  await assert.rejects(db.query(`insert into council_notes (org_id, iteration_id, topic, question, body) values ($1, $2, 'suppliers', 'gap', 'a'), ($1, $2, 'suppliers', 'gap', 'b')`, [org, session]), /council_notes_one/);

  const overloads = await all(`select pg_get_function_identity_arguments(oid) a from pg_proc where proname = 'save_council_note'`);
  assert.equal(overloads.length, 1);
  for (const [who, can] of [['anon', false], ['authenticated', true]]) {
    assert.equal(await val(`select has_function_privilege($1, 'save_council_note(uuid, uuid, text, text, text, text)', 'execute')`, [who]), can, who);
  }
});
