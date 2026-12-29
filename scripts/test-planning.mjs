// R11.9.1: the three-year context, combining rocks and initiative budgets.
// The tests that run SQL need PGlite, like test-library.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { TOPICS, TOPIC_QUESTIONS, noteKey, mergeNotes, pulseRows, groupNotes, topicGroups, milesMessage, contextFrom } from '../src/lib/council.js';
import { FILTER, EXECUTE_FILTERS } from '../src/lib/filters.js';
import { latestResults } from '../src/lib/teamChecks.js';
import { parseMoney, formatMoney, budgetTotal } from '../src/lib/money.js';
import { canCombine, combinedAway, combinedDone, workedRock, widerView } from '../src/lib/reviews.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const R119 = '2027-01-18-r11.9.1-planning.sql';
const migration = `${repo}/supabase/migrations/${R119}`;
const archivedMigration = `${repo}/supabase/migrations/2027-01-19-r11.9.2-archived-rocks.sql`;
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
  const org = await val('insert into organizations (slug, name, execute_enabled) values ($1, $2, true) returning id', [name.toLowerCase().replace(/\W+/g, '-'), name]);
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
// What a new organization is given since R11.24; the older migrations still make the earlier names.
const NOW = { 'Three-year context': 'Scan the three-year context', 'Vision and scorecard': 'Review the vision and scorecard', 'Theme review': 'Keep, renew, or close each theme',
  'Quarterly goal review': "Close the quarter's goals and set the next", 'Annual goal review': "Close the year's goals and set the next",
  'Quarterly rock review': "Close the quarter's rocks and set the next", 'Annual rock review': "Close the year's initiatives and set the next",
  "Quarter's focus": "Choose the quarter's one focus", Context: 'Review our direction', 'Progress, relevance and mood': 'Progress, relevance, and mood' };
const renamed = (names) => names.map((n) => NOW[n] ?? n);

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
  assert.deepEqual(await agenda(db, org), renamed(ANNUAL));
  // Added by hand in an org that lacks the system.
  const bare = await makeOrg(db, 'Bare', { seed: false });
  await as(db, bare.user, () => db.query(`select seed_system($1, 'strategy_annual')`, [bare.org]));
  assert.deepEqual(await agenda(db, bare.org), renamed(ANNUAL));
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
  // The refresh is on: an off system's sessions are view only (R11.23).
  await db.query("update system_categories set held_by_package = false, archived = false where org_id = $1", [org]);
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

/* ------------------------------------------------------------ combining rocks */

test('a combined rock is followed to the one being worked, and counts nowhere else', () => {
  const items = [
    { id: 'old', kind: 'rock' },
    { id: 'copy', kind: 'rock', carried_from: 'old', archived: true, combined_into: 'keep' },
    { id: 'keep', kind: 'rock' }
  ];
  assert.equal(workedRock(items, items[0]).id, 'keep');
  assert.equal(workedRock(items.slice(0, 2), items[0]).id, 'old');
  assert.equal(combinedAway(items[1]), true);
  assert.equal(combinedAway({ archived: false, combined_into: 'keep' }), false, 'restored, it is a rock again');
  assert.equal(combinedDone({ done_means: 'Signed. ' }, { done_means: 'Shipped.' }), 'Signed.\nShipped.');
  assert.equal(combinedDone({ done_means: '' }, { done_means: 'Shipped.' }), 'Shipped.');
  assert.equal(canCombine({ kind: 'rock', state: 'open' }), true);
  for (const x of [{ state: 'done' }, { is_draft: true }, { level: 'private' }, { archived: true }]) {
    assert.equal(canCombine({ kind: 'rock', state: 'open', ...x }), false, JSON.stringify(x));
  }
});

// R11.11.1 replaces seed_system; running this older file over it would put the old one back.
const beforeLater = (f) => f < '2027-01-22';

test('combine_rocks moves the work, keeps the history, and a close does not bring the other back', { skip }, async () => {
  const db = await replay(PGlite, repo, beforeLater);
  await applyFile(db, migration);
  const { val, one, all } = helpers(db);
  const { org, user } = await makeOrg(db);
  const worker = await member(db, org, 'member', 'worker');
  const gone = await member(db, org, 'member', 'gone');
  await db.query('update memberships set inactive = true where user_id = $1', [gone]);
  await uid(db, user);
  const theme = await val(`insert into themes (org_id, title) values ($1, 'Grow') returning id`, [org]);
  const theme2 = await val(`insert into themes (org_id, title) values ($1, 'Care') returning id`, [org]);
  const real = await val(`insert into initiatives (org_id, theme_id, year, title) values ($1, $2, 2026, 'New market') returning id`, [org, theme]);
  const behaviors = (await all(`insert into behaviors (org_id, number, title, description) values ($1, 1, 'Listen', 'x'), ($1, 2, 'Act', 'x') returning id`, [org])).map((x) => x.id);
  const rock = async (title, more = {}) => {
    const row = { org_id: org, kind: 'rock', level: 'org', title, owner_id: user, created_by: user, ...more };
    const keys = Object.keys(row);
    return val(`insert into items (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, keys.map((k) => row[k]));
  };
  const keep = await rock('Keep', { theme_id: theme, done_means: 'A.', body: 'First.', behavior_ids: [behaviors[0]] });
  const other = await rock('Other', { theme_id: theme, initiative_id: real, done_means: 'B.', body: 'Second.', behavior_ids: behaviors, owner_id: worker });
  const stranger = await rock('Elsewhere', { theme_id: theme2 });
  const task = await rock('Call them', { kind: 'commitment', parent_id: other });
  const issue = await rock('How to', { kind: 'issue', parent_id: other });
  await db.query(`insert into item_attachments (item_id, storage_path, file_name) values ($1, $2, 'plan.pdf')`, [other, `${org}/notices/${other}/plan.pdf`]);
  await db.query(`insert into record_comments (org_id, kind, record_id, user_id, body) values ($1, 'item', $2, $3, 'Watch this.')`, [org, other, worker]);
  const version = await val('select version_id from items where id = $1', [keep]);
  await uid(db, '');

  const combine = (who, a = keep, b = other, title = 'Both', owner = worker) =>
    as(db, who, () => val('select combine_rocks($1, $2, $3, $4, $5)', [a, b, title, owner, 'A.\nB.']));
  await assert.rejects(combine(worker), /Only leaders/);
  await assert.rejects(combine(user, keep, keep), /two different/);
  await assert.rejects(combine(user, keep, task), /Only rocks/);
  await assert.rejects(combine(user, keep, other, '  '), /title/);
  await assert.rejects(combine(user, keep, other, 'Both', gone), /owner/);
  await assert.rejects(combine(user, keep, other, 'Both', null), /owner/);
  for (const [change, back, message] of [["state = 'done'", "state = 'open'", /open/], ['archived = true', 'archived = false', /archived/],
    ["level = 'private'", "level = 'org'", /not two rocks|private/], ['is_draft = true', 'is_draft = false', /draft/]]) {
    await db.query(`update items set ${change} where id = $1`, [other]);
    await assert.rejects(combine(user), message, change);
    await db.query(`update items set ${back} where id = $1`, [other]);
  }
  const elsewhere = await makeOrg(db, 'Elsewhere Inc');
  await assert.rejects(combine(elsewhere.user), /Only leaders/);
  assert.equal(await val(`select has_function_privilege('anon', 'combine_rocks(uuid, uuid, text, uuid, text)', 'execute')`), false);

  const notices = await val('select count(*)::int from notifications');
  assert.equal(await combine(user), keep);
  assert.equal(await val('select count(*)::int from notifications'), notices, 'no notifications');
  const k = await one('select * from items where id = $1', [keep]);
  assert.deepEqual([k.title, k.owner_id, k.done_means, k.body, k.theme_id, k.initiative_id, k.state, k.archived],
    ['Both', worker, 'A.\nB.', 'First.\n\nSecond.', theme, real, 'open', false]);
  assert.deepEqual(k.behavior_ids, behaviors);
  const o = await one('select archived, state, combined_into from items where id = $1', [other]);
  assert.deepEqual(o, { archived: true, state: 'open', combined_into: keep });
  for (const id of [task, issue]) assert.equal(await val('select parent_id from items where id = $1', [id]), keep);
  assert.equal(await val('select item_id from item_attachments'), keep);
  assert.equal(await val(`select count(*)::int from record_comments where record_id = $1`, [other]), 1, 'comments stay');
  assert.equal(await val(`select count(*)::int from record_follows where kind = 'item' and record_id = $1 and user_id = $2`, [keep, worker]), 1);
  const events = await all(`select item_id, from_val, to_val, note from item_events where kind = 'combined' order by from_val desc`);
  assert.deepEqual(events, [{ item_id: keep, from_val: 'with', to_val: other, note: 'Other' }, { item_id: other, from_val: 'into', to_val: keep, note: 'Both' }]);
  await assert.rejects(combine(user), /archived/);

  // A third into the first pair: what led to the kept rock leads on.
  await as(db, user, () => val('select combine_rocks($1, $2, $3, $4, $5)', [stranger, keep, 'All', user, '']));
  assert.equal(await val('select combined_into from items where id = $1', [other]), stranger);
  assert.equal(await val('select theme_id from items where id = $1', [stranger]), theme2, 'its own theme stays');
  assert.equal(await val('select theme_id from initiatives where id = (select initiative_id from items where id = $1)', [stranger]), theme2);

  // Closing carries the one rock, not the two combined into it.
  await as(db, user, () => val(`select close_version($1, current_date, null, '', '{}', '{}')`, [version]));
  assert.deepEqual((await all(`select title from items where kind = 'rock' and version_id <> $1 order by title`, [version])).map((x) => x.title), ['All']);
  await assert.rejects(as(db, user, () => val('select combine_rocks($1, $2, $3, $4, $5)', [keep, other, 'x', user, ''])), /closed|open|archived/);
});

test('the migration runs twice after rocks have been combined', { skip }, async () => {
  const db = await replay(PGlite, repo, beforeLater);
  await applyFile(db, migration);
  await applyFile(db, migration);
  assert.equal(await helpers(db).val(`select count(*)::int from pg_proc where proname in ('close_version', 'combine_rocks', 'seed_system', 'save_council_note')`), 4);
});

/* ------------------------------------------------------------ budgets */

test('a budget is whole dollars, with or without the sign and commas', () => {
  for (const [text, value] of [['$40,000', 40000], ['40000', 40000], [' $ 40000 ', 40000], ['1,250,000.00', 1250000], ['0', 0], ['', null], [null, null]]) {
    assert.deepEqual(parseMoney(text), { value }, String(text));
  }
  for (const text of ['forty', '40k', '-5', '4,0000', '40000.50', '$', '1e6', '9999999999999']) {
    assert.ok(parseMoney(text).error, text);
  }
  assert.equal(formatMoney(40000), '$40,000');
  assert.equal(formatMoney('1250000.00'), '$1,250,000');
  assert.equal(budgetTotal([{ budget: 10 }, { budget: null }, { budget: '5.00' }]), 15);
  assert.equal(budgetTotal([{ budget: null }, {}]), null);
});

test('a budget is never negative, and a close does not copy it into next year', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val, all } = helpers(db);
  const { org, user } = await makeOrg(db);
  await uid(db, user);
  const theme = await val(`insert into themes (org_id, title) values ($1, 'Grow') returning id`, [org]);
  const version = await val(`select current_version($1, 'rocks', 'year')`, [org]);
  const made = await val(`insert into initiatives (org_id, theme_id, year, version_id, title, budget) values ($1, $2, 2026, $3, 'New market', 40000) returning id`, [org, theme, version]);
  await uid(db, '');
  await assert.rejects(db.query('update initiatives set budget = -1 where id = $1', [made]), /initiatives_budget_check/);
  await as(db, user, () => val(`select close_version($1, current_date, null, '', '{}', '{}')`, [version]));
  assert.deepEqual(await all('select budget from initiatives where carried_from = $1', [made]), [{ budget: null }]);
});

/* ------------------------------------------------------------ archived at a close */

test('a quarter close leaves archived rocks where they are', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, archivedMigration);
  const { val, one, all } = helpers(db);
  const { org, user } = await makeOrg(db);
  await uid(db, user);
  const rock = (title) => val(`insert into items (org_id, kind, level, title, owner_id, created_by) values ($1, 'rock', 'org', $2, $3, $3) returning id`, [org, title, user]);
  const open = await rock('Open'), shelved = await rock('Shelved'), marked = await rock('Shelved, marked done'), combined = await rock('Combined');
  await db.query('update items set archived = true where id = any($1)', [[shelved, marked]]);
  await db.query('update items set archived = true, combined_into = $2 where id = $1', [combined, open]);
  const version = await val('select version_id from items where id = $1', [open]);
  await uid(db, '');

  // Whatever the close dialog sends for an archived rock is ignored.
  const picks = JSON.stringify({ [shelved]: 'carry', [marked]: 'done' });
  const out = await as(db, user, () => val(`select close_version($1, current_date, null, '', '{}', $2)`, [version, picks]));
  assert.deepEqual([out.carried, out.closed], [1, 0]);
  assert.deepEqual((await all(`select title from items where kind = 'rock' and version_id <> $1`, [version])).map((x) => x.title), ['Open']);
  for (const id of [shelved, marked, combined]) {
    assert.deepEqual(await one('select state, outcome, archived, version_id from items where id = $1', [id]), { state: 'open', outcome: null, archived: true, version_id: version });
  }
  // The closed quarter is locked, so it can't be restored.
  const restored = await as(db, user, () => db.query('update items set archived = false where id = $1 returning id', [shelved]));
  assert.equal(restored.rows.length, 0);
});

test('a year close leaves archived initiatives where they are', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, archivedMigration);
  await applyFile(db, archivedMigration);
  const { val, one, all } = helpers(db);
  const { org, user } = await makeOrg(db);
  await uid(db, user);
  const theme = await val(`insert into themes (org_id, title) values ($1, 'Grow') returning id`, [org]);
  const version = await val(`select current_version($1, 'rocks', 'year')`, [org]);
  const initiative = (title) => val(`insert into initiatives (org_id, theme_id, year, version_id, title) values ($1, $2, 2026, $3, $4) returning id`, [org, theme, version, title]);
  await initiative('Open');
  const unset = await initiative('Never set');
  const shelved = await initiative('Shelved');
  await db.query('alter table initiatives alter column active drop not null');
  await db.query('update initiatives set active = null where id = $1', [unset]);
  await db.query('update initiatives set active = false where id = $1', [shelved]);
  await uid(db, '');

  const out = await as(db, user, () => val(`select close_version($1, current_date, null, '', '{}', $2)`, [version, JSON.stringify({ [shelved]: 'carry' })]));
  assert.deepEqual([out.carried, out.closed], [2, 0]);
  assert.deepEqual((await all('select title from initiatives where carried_from is not null order by title')).map((x) => x.title), ['Never set', 'Open']);
  assert.deepEqual(await one('select state, active, version_id from initiatives where id = $1', [shelved]), { state: 'open', active: false, version_id: version });
  // A theme's default initiative belongs to no year, so a close never touches it.
  assert.deepEqual(await all('select version_id, state, carried_from from initiatives where is_default and theme_id = $1', [theme]), [{ version_id: null, state: 'open', carried_from: null }]);
});

/* ------------------------------------------------------------ team checks */

test('beside a plan: each team, its latest survey that has a result, and the one before', () => {
  const rows = [
    { id: 'a3', team: 'a', teamName: 'Ops', result: null },
    { id: 'b1', team: 'b', teamName: 'Field', result: { n: 3 } },
    { id: 'a2', team: 'a', teamName: 'Ops', result: { n: 4 } },
    { id: 'c1', team: 'c', teamName: 'New', result: null },
    { id: 'a1', team: 'a', teamName: 'Ops', result: { n: 5 } }
  ];
  assert.deepEqual(latestResults(rows).map((x) => [x.r.id, x.before?.id ?? null]), [['b1', null], ['a2', 'a1']]);
  assert.deepEqual(latestResults(null), []);
});

test('combining says so when more people will see the other rock', () => {
  const org = { level: 'org', team_id: null };
  const a = { level: 'team', team_id: 'a' };
  const b = { level: 'team', team_id: 'b' };
  assert.equal(widerView(org, org), false);
  assert.equal(widerView(org, a), true);
  assert.equal(widerView(b, a), true);
  assert.equal(widerView(a, { ...a }), false);
  assert.equal(widerView(a, org), false);
});
