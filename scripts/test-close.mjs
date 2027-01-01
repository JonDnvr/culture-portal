// R11.31: closing a period. The Then rule, the close date, Carry forward on
// measures, dates ahead and behind, and the order of Practice's tabs. The
// tests that run SQL need PGlite, like test-library.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { thenAfter, thenFor, measureSuggestion, redated, closeDateDefault, nextStart, longDay, closedDuring, rockAsOf } from '../src/lib/reviews.js';
import { windowOf, versionWeeks, overdue, latestIn, trendPair, noWeeksNote, enterWeek, beforeWeeks, closedNote, weekPeriod, weekEditable, codeHome } from '../src/lib/versions.js';
import { todayISO, addDays, weekEnding } from '../src/lib/periods.js';
import { PRACTICE_TABS, PRACTICE_LINE } from '../src/lib/off.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const R1131 = `${repo}/supabase/migrations/2027-03-02-r11.31-close-period.sql`;
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

/* ------------------------------------------------------------ the screen's rules */

test('Complete sets Then to done and Dropped to dropped; leaving either carries again', () => {
  assert.equal(thenAfter('carry', 'G', 'D'), 'drop');
  assert.equal(thenAfter('carry', '', 'C'), 'done');
  assert.equal(thenAfter('drop', 'D', 'C'), 'done');
  assert.equal(thenAfter('done', 'C', 'D'), 'drop');
  assert.equal(thenAfter('drop', 'D', 'G'), 'carry');
  assert.equal(thenAfter('done', 'C', ''), 'carry');
  // Picked by hand, and not set by the status being left: it stays.
  assert.equal(thenAfter('drop', 'G', 'Y'), 'drop');
  assert.equal(thenAfter('done', 'R', 'Y'), 'done');
  assert.equal(thenAfter('carry', 'D', 'R'), 'carry');
  assert.equal(thenAfter('done', 'D', 'G'), 'done');
  // A rock that arrives coded D starts as dropped.
  assert.equal(thenFor({ code: 'D', state: 'open' }), 'drop');
});

test('the close date is today, or the first day of a period that starts later', () => {
  assert.equal(closeDateDefault({ starts_on: '2026-10-01' }, '2027-01-09'), '2027-01-09', 'past the planned end, still today');
  assert.equal(closeDateDefault({ starts_on: '2027-02-01' }, '2027-01-09'), '2027-02-01');
  assert.equal(nextStart('2026-12-31'), '2027-01-01');
  assert.equal(nextStart(''), '');
  assert.equal(longDay('2027-01-01'), 'January 1, 2027');
});

const org = { fiscal_year_start: 1 };
const today = todayISO();
const ahead = { id: 'v', scope: 'measures', kind: 'quarter', status: 'current', fiscal_start: '2099-01-01', starts_on: '2099-05-01' };

test('a period that starts ahead has no weeks, no latest number, and is not overdue', () => {
  assert.deepEqual(windowOf(ahead, org), { kind: 'quarter', start: '2099-05-01', end: '2099-05-01' });
  assert.deepEqual(versionWeeks(ahead, org), []);
  assert.equal(overdue({ ...ahead, fiscal_start: '2020-01-01' }, org), false);
  const values = [{ measure_id: 'm', week_ending: weekEnding(today), value: 4 }];
  assert.equal(latestIn(ahead, 'm', values, org), null);
  assert.equal(trendPair(ahead, 'm', values, org), null);
  assert.match(noWeeksNote(ahead, org), /^No weekly columns yet\. This period starts /);
  assert.equal(noWeeksNote({ ...ahead, starts_on: '2020-01-01', fiscal_start: '2020-01-01' }, org), '');
});

test('a period closed with a date ahead shows no week that has not come', () => {
  const closed = { ...ahead, status: 'closed', starts_on: addDays(today, -30), ends_on: addDays(today, 60) };
  const weeks = versionWeeks(closed, org);
  assert.ok(weeks.length > 0 && weeks[0] <= weekEnding(today));
});

test('a theme closed before a later-starting period begins still counts in it', () => {
  const v = { scope: 'rocks', kind: 'three_year', status: 'current', starts_on: addDays(today, 40) };
  const data = { versions: [{ scope: 'rocks', kind: 'three_year', status: 'closed', closed_at: '2026-01-02T00:00:00Z' }] };
  assert.equal(closedDuring(data, v, { closed_at: '2026-01-03T00:00:00Z' }, today), true);
  assert.equal(closedDuring(data, v, { closed_at: '2026-01-01T00:00:00Z' }, today), false);
  const begun = { ...v, starts_on: '2026-03-01' };
  assert.equal(closedDuring(data, begun, { closed_at: '2026-03-01T10:00:00Z' }, today), true);
  assert.equal(closedDuring(data, begun, { closed_at: '2026-02-01T10:00:00Z' }, today), false);
});

test('Practice lists Calendar, Playbook, Teams, Rhythms, and Recent sessions after This week or month', () => {
  assert.deepEqual(PRACTICE_TABS, [['calendar', 'Calendar'], ['playbook', 'Playbook'], ['teams', 'Teams'], ['rhythms', 'Rhythms'], ['recent', 'Recent sessions']]);
  assert.match(PRACTICE_LINE, /Calendar, Playbook, Teams, and Rhythms/);
});

const quarter = { id: 'q', scope: 'measures', kind: 'quarter', status: 'current', fiscal_start: '2026-10-01', starts_on: '2026-10-01' };
const week = (week_ending, value, measure_id = 'm') => ({ measure_id, week_ending, value });
const calls = { id: 'm', rollup: 'last' };
const entered = [week('2026-12-11', 10), week('2026-12-18', 20), week('2026-12-25', 30), week('2026-12-18', 99, 'other')];

test('a measures close offers only numbers up to the close date', () => {
  const at = (date, v = quarter, m = calls) => { const s = measureSuggestion(m, v, entered, org, date); return [s.latest?.week_ending ?? null, s.value]; };
  assert.deepEqual(at('2026-12-31'), ['2026-12-25', '30']);
  assert.deepEqual(at('2026-12-24'), ['2026-12-18', '20']);
  assert.deepEqual(at('2026-12-18'), ['2026-12-18', '20'], 'the date itself counts');
  assert.deepEqual(at('2026-12-01'), [null, '']);
  // A year adds its weeks up, to the same date.
  const year = { ...quarter, kind: 'year', fiscal_start: '2026-01-01', starts_on: '2026-01-01' };
  assert.equal(at('2026-12-18', year, { id: 'm', rollup: 'sum' })[1], '30');
  // A final typed in the goal review wins on any date.
  assert.equal(at('2026-12-18', { ...quarter, draft_final: { m: 25 } })[1], '25');
});

test('changing the close date moves the suggestion, and a typed final stays', () => {
  const rows = [{ id: 'm', m: calls, value: '30' }, { id: 'm2', m: calls, value: '31', typed: true }];
  const back = redated(rows, quarter, entered, org, '2026-12-18');
  assert.deepEqual(back.map((r) => [r.value, r.latest.week_ending]), [['20', '2026-12-18'], ['31', '2026-12-18']]);
  assert.deepEqual(redated(back, quarter, entered, org, '2026-12-31').map((r) => r.value), ['30', '31']);
});

/* ------------------------------------------------------------ the database */

const uid = (db, id) => db.query(`select set_config('test.uid', $1, false)`, [id ?? '']);
async function as(db, user, fn) {
  await uid(db, user);
  await db.exec('set role authenticated');
  try { return await fn(); } finally { await db.exec('reset role'); await uid(db, ''); }
}

let shared;
async function world() {
  if (!shared) {
    shared = await replay(PGlite, repo);
    await applyFile(shared, R1131);          // safe to run twice
  }
  const db = shared;
  const all = async (sql, args) => (await db.query(sql, args)).rows;
  const val = async (sql, args) => Object.values((await all(sql, args))[0] ?? { v: null })[0];
  const slug = `close-${Math.random().toString(36).slice(2, 8)}`;
  const org = await val('insert into organizations (slug, name, execute_enabled) values ($1, $1, true) returning id', [slug]);
  const user = await val('insert into auth.users (email) values ($1) returning id', [`${slug}@example.test`]);
  await db.query(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'champion', 'Champion', $3)`, [org, user, `${slug}@example.test`]);
  const version = (scope, kind = 'quarter') => as(db, user, () => val('select current_version($1, $2, $3)', [org, scope, kind]));
  const row = async (id) => (await all(`select status, to_char(starts_on, 'YYYY-MM-DD') starts_on, to_char(ends_on, 'YYYY-MM-DD') ends_on, fiscal_start from period_versions where id = $1`, [id]))[0];
  const close = (v, date, final = {}, picks = {}) => as(db, user, () => val(`select close_version($1, $2, null, '', $3, $4)`, [v, date, JSON.stringify(final), JSON.stringify(picks)]));
  return { db, all, val, org, user, version, row, close };
}

async function measures(w, names) {
  const ids = {};
  const v = await w.version('measures');
  for (const n of names) {
    ids[n] = await w.val('insert into measures (org_id, name, owner_id) values ($1, $2, $3) returning id', [w.org, n, w.user]);
    await as(w.db, w.user, () => w.db.query('insert into measure_goals (org_id, measure_id, version_id, threshold, target, stretch) values ($1, $2, $3, 1, 2, 3)', [w.org, ids[n], v]));
  }
  return { v, ids };
}
const bandsIn = async (w, version) => (await w.all('select m.name from measure_goals g join measures m on m.id = g.measure_id where g.version_id = $1 order by m.name', [version])).map((x) => x.name);
const active = async (w) => (await w.all('select name from measures where org_id = $1 and active order by name', [w.org])).map((x) => x.name);

test('Carry forward: No archives the measure and leaves its bands behind; Yes and no key carry', { skip }, async () => {
  const w = await world();
  const other = await world();
  const theirs = await measures(other, ['Theirs']);
  const { v, ids } = await measures(w, ['Kept', 'Left', 'Unsaid']);
  const out = await w.close(v, today, { measures: {
    [ids.Kept]: { value: 1, carry: true }, [ids.Left]: { value: 7, carry: false }, [ids.Unsaid]: { value: 2 },
    [theirs.ids.Theirs]: { value: 1, carry: false }                     // another organization's: ignored
  } });
  assert.deepEqual(await active(w), ['Kept', 'Unsaid']);
  assert.deepEqual(await active(other), ['Theirs']);
  assert.deepEqual(await bandsIn(w, out.next), ['Kept', 'Unsaid']);
  assert.equal(await w.val(`select (final->'measures'->$2->>'value')::int from period_versions where id = $1`, [v, ids.Left]), 7, 'its final value stays');
  assert.ok(await w.val('select retired_at is not null from measures where id = $1', [ids.Left]), 'archived the usual way');
});

test('Carry forward: a period planned ahead keeps the bands it has', { skip }, async () => {
  const w = await world();
  const { v, ids } = await measures(w, ['Left']);
  const planned = await as(w.db, w.user, () => w.val(`select plan_ahead($1, 'measures', 'quarter')`, [w.org]));
  const out = await w.close(v, today, { measures: { [ids.Left]: { value: 1, carry: false } } });
  assert.equal(out.next, planned);
  assert.deepEqual(await bandsIn(w, planned), ['Left']);
  assert.deepEqual(await active(w), []);
  assert.deepEqual([(await w.row(planned)).status, (await w.row(planned)).starts_on], ['current', nextStart(today)]);
});

test('a close dated ahead: the next period is current at once, takes new work, and closes with its own default', { skip }, async () => {
  for (const plan of [false, true]) {
    const w = await world();
    const v = await w.version('rocks');
    const m = await measures(w, ['Calls']);
    const planned = plan ? await as(w.db, w.user, () => w.val(`select plan_ahead($1, 'rocks', 'quarter')`, [w.org])) : null;
    const date = addDays(today, 45);
    const out = await w.close(v, date);
    const mq = (await w.close(m.v, date)).next;
    if (plan) assert.equal(out.next, planned);
    const next = await w.row(out.next);
    assert.deepEqual([next.status, next.starts_on], ['current', addDays(date, 1)]);
    assert.equal(await w.version('rocks'), out.next);
    // A new rock and new bands join it, and this week's code is accepted.
    const rock = await as(w.db, w.user, () => w.val(`insert into items (org_id, kind, level, title, owner_id) values ($1, 'rock', 'org', 'New', $2) returning id`, [w.org, w.user]));
    assert.equal(await w.val('select version_id from items where id = $1', [rock]), out.next);
    await as(w.db, w.user, () => w.db.query(`update items set title = 'Edited' where id = $1`, [rock]));
    await as(w.db, w.user, () => w.db.query('insert into item_weeks (org_id, item_id, week_ending, code) values ($1, $2, $3, $4)', [w.org, rock, weekEnding(today), 'G']));
    await as(w.db, w.user, () => w.db.query('update measure_goals set target = 2.5 where version_id = $1', [mq]));
    // The closed quarter's weeks stay editable.
    await as(w.db, w.user, () => w.db.query(...put(w, m.ids.Calls, addDays(weekEnding(today), -7), 1)));
    // Closing it straight away with the date the dialog opens on.
    const def = closeDateDefault(next, today);
    const after = await w.close(out.next, def);
    assert.equal((await w.row(after.next)).starts_on, addDays(def, 1));
  }
});

test('a close dated back: later weeks go with the carried rock and stay open for measures', { skip }, async () => {
  const w = await world();
  const v = await w.version('rocks');
  const m = await measures(w, ['Calls']);
  await w.db.query('update period_versions set starts_on = $2 where id = any($1)', [[v, m.v], addDays(today, -60)]);
  const date = addDays(today, -21);
  const before = weekEnding(addDays(date, -7)), later = weekEnding(addDays(date, 7));
  const rock = await as(w.db, w.user, () => w.val(`insert into items (org_id, kind, level, title, owner_id) values ($1, 'rock', 'org', 'Open', $2) returning id`, [w.org, w.user]));
  for (const [week, code] of [[before, 'G'], [later, 'R']]) {
    await as(w.db, w.user, () => w.db.query('insert into item_weeks (org_id, item_id, week_ending, code) values ($1, $2, $3, $4)', [w.org, rock, week, code]));
    await as(w.db, w.user, () => w.db.query('insert into measure_values (org_id, measure_id, week_ending, value) values ($1, $2, $3, 5)', [w.org, m.ids.Calls, week]));
  }
  const out = await w.close(v, date);
  await w.close(m.v, date);
  const copy = await w.val('select id from items where carried_from = $1', [rock]);
  assert.deepEqual(await w.all(`select to_char(week_ending, 'YYYY-MM-DD') week, code from item_weeks where item_id = $1`, [copy]), [{ week: later, code: 'R' }]);
  assert.equal(await w.val('select status_code from items where id = $1', [copy]), 'R');
  assert.equal((await w.row(out.next)).starts_on, addDays(date, 1));
  const edit = (week) => as(w.db, w.user, async () => (await w.db.query('update measure_values set value = 9 where measure_id = $1 and week_ending = $2 returning id', [m.ids.Calls, week])).rows.length);
  assert.equal(await edit(later), 1, 'open in the new period');
  assert.equal(await edit(before), 1, 'still editable in the closed one');
  assert.deepEqual(await w.all(`select to_char(week_ending, 'YYYY-MM-DD') week, code from item_weeks where item_id = $1`, [rock]), [{ week: before, code: 'G' }], 'the old rock keeps only its own weeks');
  assert.equal(await w.val('select status_code from items where id = $1', [rock]), 'G');
});

/* ------------------------------------------------------------ which period a week belongs to */

// 2026-12-31 is a Thursday; 2027-01-01 a Friday.
const shut = (ends_on, extra = {}) => ({ id: 'old', scope: 'measures', kind: 'quarter', status: 'closed', starts_on: '2026-10-01', ends_on, fiscal_start: '2026-10-01', ...extra });

test('a week through the close date is the closed period\'s, a later one the next\'s, until archived', () => {
  const old = shut('2027-01-15'), next = { id: 'new', status: 'current', starts_on: '2027-01-16' };
  for (const [week, id] of [['2026-10-02', 'old'], ['2027-01-15', 'old'], ['2027-01-22', 'new']]) {
    assert.deepEqual([weekPeriod([old, next], week).version.id, weekPeriod([old, next], week).editable], [id, true]);
  }
  assert.equal(weekEditable(old, '2027-01-22'), false);
  assert.equal(weekEditable(next, '2027-01-15'), false);
  assert.equal(weekEditable({ ...old, archived: true }, '2027-01-08'), false);
  assert.equal(weekEditable({ status: 'ahead', starts_on: '2026-01-01' }, '2027-01-08'), false);
});

test('what a review asks about, and what each period says', () => {
  const closed = shut(addDays(today, 30), { starts_on: addDays(today, -60) });
  assert.equal(enterWeek(closed), weekEnding(today));
  assert.equal(enterWeek(shut(addDays(today, -30), { starts_on: addDays(today, -90) })), null);
  const next = { id: 'n', scope: 'measures', kind: 'quarter', status: 'current', starts_on: addDays(today, 31), fiscal_start: '2099-01-01' };
  const data = { versions: [closed, next] };
  assert.equal(beforeWeeks(data, next, org).open.id, 'old');
  assert.match(beforeWeeks(data, next, org).text, /^Weeks through \w+ \d+ are still open in /);
  assert.match(beforeWeeks({ versions: [next] }, next, org).text, /^No weekly columns yet/);
  assert.match(closedNote(data, closed, org), /^Final values are locked\. Weekly numbers through .+ can still be edited in this period; later weeks belong to .+\.$/);
  assert.match(closedNote(data, { ...closed, archived: true }, org), /archived/);
});

test('a code goes on the rock whose period holds the week, back or forward', () => {
  const versions = [
    { id: 'old', status: 'closed', starts_on: '2026-10-01', ends_on: '2027-01-15' },
    { id: 'new', status: 'current', starts_on: '2027-01-16' }];
  const rocks = [{ id: 'a', version_id: 'old', state: 'carried' }, { id: 'b', version_id: 'new', state: 'open', carried_from: 'a' },
    { id: 'c', version_id: 'new', state: 'open' }, { id: 'd', version_id: 'old', state: 'done' }];
  const at = (n, week) => codeHome(rocks[n], week, versions, rocks);
  assert.deepEqual(at(1, '2027-01-08'), { id: 'a' });
  assert.deepEqual(at(1, '2027-01-22'), { id: 'b' });
  assert.deepEqual(at(0, '2027-01-22'), { id: 'b' }, 'sent to the old rock, lands on the carried one');
  assert.deepEqual(at(0, '2027-01-08'), { id: 'a' });
  assert.deepEqual(at(2, '2027-01-08'), { id: null, startsOn: '2027-01-16' }, 'nothing carried');
  assert.deepEqual(at(3, '2027-01-22'), { id: null, startsOn: null }, 'done: no later weeks');
});

test('the close dialog reads a rock as it stood on the close date', () => {
  const weeks = [{ item_id: 'r', week_ending: '2026-12-11', code: 'Y' }, { item_id: 'r', week_ending: '2026-12-25', code: 'C' }];
  const rock = { id: 'r', state: 'done', status_code: 'C' };
  assert.deepEqual(rockAsOf(rock, weeks, '2026-12-18'), { id: 'r', state: 'open', status_code: 'Y' });
  assert.equal(rockAsOf(rock, weeks, '2026-12-31'), rock);
});

const asServer = async (db, fn) => { await db.exec('set role service_role'); try { return await fn(); } finally { await db.exec('reset role'); } };
const openWeek = weekEnding(today), endedWeek = addDays(openWeek, -7);
const put = (w, measure, week, value) => ['insert into measure_values (org_id, measure_id, week_ending, value) values ($1, $2, $3, $4) on conflict (measure_id, week_ending) do update set value = excluded.value', [w.org, measure, week, value]];
const code = (w, item, week, c) => ['insert into item_weeks (org_id, item_id, week_ending, code) values ($1, $2, $3, $4) on conflict (item_id, week_ending) do update set code = excluded.code', [w.org, item, week, c]];
const person = async (w, role) => {
  const id = await w.val('insert into auth.users (email) values ($1) returning id', [`${role}-${Math.random().toString(36).slice(2, 8)}@example.test`]);
  await w.db.query('insert into memberships (org_id, user_id, role, display_name) values ($1, $2, $3, $4)', [w.org, id, role, role]);
  return id;
};
const of = (rows, id) => rows.filter((x) => x.measure_id === id);
const back = (w, ids) => w.db.query('update period_versions set starts_on = $2 where id = any($1)', [ids, addDays(today, -60)]);

for (const ahead of [45, 0, -21]) {
  test(`closed ${ahead} days from today: numbers through the close date stay editable by the usual people, never the final`, { skip }, async () => {
    const w = await world();
    const { v, ids } = await measures(w, ['Calls', 'Left']);
    await back(w, [v]);
    const member = await person(w, 'member');
    const date = addDays(today, ahead), inside = weekEnding(addDays(date, -7)), after = weekEnding(addDays(date, 7));
    await w.close(v, date, { measures: { [ids.Calls]: { value: 3, carry: true }, [ids.Left]: { value: 4, carry: false } } });
    const final = () => w.val('select final::text from period_versions where id = $1', [v]);
    const was = await final();
    const write = (user, ...q) => as(w.db, user, () => w.db.query(...q));
    await write(w.user, ...put(w, ids.Calls, inside, 8));
    await write(w.user, ...put(w, ids.Calls, inside, 9));
    await write(w.user, ...put(w, ids.Left, inside, 2));
    await asServer(w.db, () => w.db.query(...put(w, ids.Calls, inside, 11)));
    await write(w.user, ...put(w, ids.Calls, after, 5));
    await assert.rejects(write(member, ...put(w, ids.Calls, inside, 1)), /row-level security/);
    await assert.rejects(write(w.user, ...put(w, ids.Left, after, 1)), /week is closed/, 'archived with the close');
    await assert.rejects(asServer(w.db, () => w.db.query(...put(w, ids.Left, after, 1))), /week is closed/);
    assert.equal(await final(), was);
    await as(w.db, w.user, () => w.db.query('select set_version_archived($1, true)', [v]));
    await assert.rejects(write(w.user, ...put(w, ids.Calls, inside, 1)), /row-level security|week is closed/, 'archived period');
    await assert.rejects(asServer(w.db, () => w.db.query(...put(w, ids.Calls, inside, 1))), /week is closed/);
    await as(w.db, w.user, () => w.db.query('select set_version_archived($1, false)', [v]));
    await write(w.user, ...put(w, ids.Calls, inside, 12));
    await w.db.query('update organizations set execute_enabled = false where id = $1', [w.org]);
    await assert.rejects(write(w.user, ...put(w, ids.Calls, inside, 13)), /View only/);
  });

  test(`closed ${ahead} days from today: carried, done, and dropped rocks take codes through the close date`, { skip }, async () => {
    const w = await world();
    const v = await w.version('rocks');
    await back(w, [v]);
    const member = await person(w, 'member');
    const rock = (title) => as(w.db, w.user, () => w.val(`insert into items (org_id, kind, level, title, owner_id) values ($1, 'rock', 'org', $2, $3) returning id`, [w.org, title, w.user]));
    const carried = await rock('Carried'), done = await rock('Done'), dropped = await rock('Dropped');
    const date = addDays(today, ahead), inside = weekEnding(addDays(date, -7)), after = weekEnding(addDays(date, 7));
    await as(w.db, w.user, () => w.db.query(...code(w, carried, weekEnding(addDays(date, -14)), 'G')));
    await w.close(v, date, { rocks: { [carried]: { code: 'G' } } }, { [done]: 'done', [dropped]: 'drop' });
    const copy = await w.val('select id from items where carried_from = $1', [carried]);
    const rows = async () => { const out = []; for (const id of [carried, done, dropped, copy]) out.push(await w.all('select state, status_code, track, outcome from items where id = $1', [id])); return out; };
    const was = await rows();
    const write = (user, ...q) => as(w.db, user, () => w.db.query(...q));
    for (const id of [carried, done, dropped]) {
      for (const c of ['R', 'D', 'C']) await write(w.user, ...code(w, id, inside, c));
      await asServer(w.db, () => w.db.query(...code(w, id, inside, 'Y')));
      await assert.rejects(write(member, ...code(w, id, inside, 'G')), /row-level security/);
      await assert.rejects(write(w.user, ...code(w, id, after, 'G')), /week is closed/);
      await assert.rejects(asServer(w.db, () => w.db.query(...code(w, id, after, 'G'))), /week is closed/);
    }
    assert.deepEqual(await rows(), was);
    await as(w.db, w.user, () => w.db.query('select set_version_archived($1, true)', [v]));
    await assert.rejects(write(w.user, ...code(w, carried, inside, 'G')), /row-level security|week is closed/);
    await as(w.db, w.user, () => w.db.query('select set_version_archived($1, false)', [v]));
    await w.db.query('update organizations set execute_enabled = false where id = $1', [w.org]);
    await assert.rejects(write(w.user, ...code(w, carried, inside, 'G')), /View only/);
  });
}

for (const [last, state] of [['C', 'done'], ['D', 'dropped'], ['G', 'open']]) {
  test(`a close dated back: a later ${last} moves to the carried rock, which ends ${state}`, { skip }, async () => {
    const w = await world();
    const v = await w.version('rocks');
    await back(w, [v]);
    const date = addDays(today, -21), inside = weekEnding(addDays(date, -7)), after = weekEnding(addDays(date, 7));
    const rock = await as(w.db, w.user, () => w.val(`insert into items (org_id, kind, level, title, owner_id) values ($1, 'rock', 'org', 'Rock', $2) returning id`, [w.org, w.user]));
    for (const [week, c] of [[inside, 'Y'], [after, last]]) await as(w.db, w.user, () => w.db.query(...code(w, rock, week, c)));
    await w.close(v, date);
    const copy = await w.val('select id from items where carried_from = $1', [rock]);
    const row = (id) => w.all('select state, status_code from items where id = $1', [id]);
    assert.deepEqual(await row(copy), [{ state, status_code: last }]);
    assert.deepEqual(await row(rock), [{ state: 'carried', status_code: 'Y' }]);
    assert.equal(await w.val('select count(*)::int from item_weeks where item_id = $1 and week_ending > $2', [rock, date]), 0);
  });
}

/* ------------------------------------------------------------ a close dated back keeps the later numbers */

for (const kind of ['quarter', 'year', 'three_year']) {
  test(`a ${kind} close dated back: later numbers are untouched, stay open, and count in the new period`, { skip }, async () => {
    const w = await world();
    const v = await w.version('measures', kind);
    const quarterV = kind === 'quarter' ? v : await w.version('measures');
    await w.db.query('update period_versions set starts_on = $2 where id = any($1)', [[v, quarterV], addDays(today, -90)]);
    const ids = {};
    for (const n of ['Kept', 'Left']) ids[n] = await w.val('insert into measures (org_id, name, owner_id) values ($1, $2, $3) returning id', [w.org, n, w.user]);
    const date = addDays(today, -21);
    const later = [weekEnding(addDays(date, 7)), weekEnding(addDays(date, 14))];
    for (const m of Object.values(ids)) {
      for (const [i, week] of later.entries()) await as(w.db, w.user, () => w.db.query(...put(w, m, week, i + 5)));
    }
    const read = () => w.all(`select measure_id, to_char(week_ending, 'YYYY-MM-DD') week_ending, value::float value, entered_at from measure_values where org_id = $1 order by 1, 2`, [w.org]);
    const before = await read();
    const out = await w.close(v, date, { measures: { [ids.Kept]: { value: 1, carry: true }, [ids.Left]: { value: 2, carry: false } } });
    assert.deepEqual(await read(), before, 'close_version touches no value');
    const next = { ...(await w.row(out.next)), id: out.next, kind, scope: 'measures', status: 'current' };
    next.fiscal_start = '2099-01-01';
    for (const week of later) assert.ok(versionWeeks(next, org).includes(week));
    assert.deepEqual([latestIn(next, ids.Kept, of(before, ids.Kept), org).value, latestIn(next, ids.Kept, of(before, ids.Kept), org).week_ending], [6, later[1]]);
    assert.deepEqual(trendPair(next, ids.Kept, before, org), { now: 6, before: 5 });
    const edit = () => as(w.db, w.user, () => w.db.query(...put(w, ids.Kept, later[0], 7)));
    await edit();
    // Not carried forward: its numbers stay, and it is all there again once restored.
    assert.equal((await read()).filter((x) => x.measure_id === ids.Left).length, 2);
    await as(w.db, w.user, () => w.db.query('update measures set active = true where id = $1', [ids.Left]));
    await as(w.db, w.user, () => w.db.query(...put(w, ids.Left, later[1], 8)));
    assert.equal(latestIn(next, ids.Left, of(await read(), ids.Left), org).value, 8);
  });
}
