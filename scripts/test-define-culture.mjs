// R11.13 part 1: the Idea board, and the Brainstorm and Build your culture add-ons. Needs PGlite,
// like test-library.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile, keepSteps, BEFORE_STEPS } from './db-chain.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-01-25-r11.13a-define-culture.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const helpers = (db) => {
  const all = async (sql, args) => (await db.query(sql, args)).rows;
  const one = async (sql, args) => (await all(sql, args))[0];
  const val = async (sql, args) => Object.values((await one(sql, args)) ?? { v: null })[0];
  return { all, one, val };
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
/** One function call as a user; returns its value. */
const call = (db, user, fn, ...args) => as(db, user, async () =>
  (await db.query(`select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args)).rows[0]?.v);

async function member(db, org, role) {
  const { val } = helpers(db);
  const email = `${role}${Math.random().toString(36).slice(2, 8)}@x.test`;
  const user = await val('insert into auth.users (email) values ($1) returning id', [email]);
  await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3, $5, $4)', [org, user, role, email, role]);
  return user;
}
async function makeOrg(db, name) {
  const { val } = helpers(db);
  const org = await val('insert into organizations (slug, name, execute_enabled, plan, paid_through) values ($1, $2, false, \'unlimited\', current_date + 30) returning id', [name.toLowerCase().replace(/\W+/g, '-'), name]);
  const user = await member(db, org, 'champion');
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  await db.query('select seed_r9_systems($1)', [org]);
  return { org, user };
}
/** What an org sees: systems, rituals with their places, rhythms. */
async function visible(db, org) {
  const { all } = helpers(db);
  return {
    systems: await all('select id, name, position, description from system_categories where org_id = $1 and not archived order by name', [org]),
    rituals: await all('select id, name, practice, minutes from rituals where org_id = $1 and not archived order by name', [org]),
    places: await all('select ritual_id, system_category_id, part, position from ritual_systems rs join rituals r on r.id = rs.ritual_id where r.org_id = $1 and not r.archived and system_category_id in (select id from system_categories where not archived) order by 2, 3, 4, 1', [org])
  };
}
const on = (db, w, list) => call(db, w.user, 'set_rollout', w.org, null, list, null);
const addons = async (db, w) => (await call(db, w.user, 'rollout_status', w.org)).addons;
const pack = async (db, w, key) => (await call(db, w.user, 'rollout_status', w.org)).packages.find((p) => p.key === key);
/** What a platform admin's two boxes do. */
const offer = (db, w) => db.query(`insert into rollouts (org_id, stage, addons, not_offered) values ($1, 4, array(select key from packages where kind = 'addon' and not starts_off), '{}')
  on conflict (org_id) do update set not_offered = '{}'`, [w.org]);
async function platformAdmin(db) {
  const { val } = helpers(db);
  const boss = await val(`insert into auth.users (email) values ('boss@x.test') returning id`);
  await db.query('insert into platform_admins (user_id) values ($1)', [boss]);
  return boss;
}
const GENERAL = ['Write ideas first', 'Collect ideas', 'Check for gaps', 'Group ideas', 'Vote on ideas', 'Choose together'];

const rid = async (db, w, name) => helpers(db).val('select id from rituals where org_id = $1 and name = $2 and not archived order by created_at limit 1', [w.org, name]);
const sid = async (db, w, key) => helpers(db).val('select id from system_categories where org_id = $1 and seeded_from = $2', [w.org, key]);
const COLLECT = ['Turn values into behaviors', 'Learn from people we admire', 'Name what builds trust', 'Describe us at our best'];
/** The pre-work screen of a system, and saving on it. */
const form = async (db, u, w, system = 'culture_gather') => call(db, u, 'prework_form', w.org, await sid(db, w, system), await rid(db, w, 'Write ideas first'));
const pre = async (db, u, w, i, body, system = 'culture_gather') => {
  const q = (await form(db, u, w, system)).questions;
  const x = system === 'culture_gather' ? q.find((y) => y.label === ['Values', 'Excellence', 'Trust', 'At our best'][i]) : q[i];
  return call(db, u, 'prework_save', w.org, await sid(db, w, system), await rid(db, w, 'Write ideas first'), x.ritual, x.q, body);
};
const gap = async (db, u, w, body) => call(db, u, 'gap_save', w.org, await sid(db, w, 'culture_gather'), await rid(db, w, 'Write ideas first'), body);
/** A live session with everyone in it, and the board opened in it. */
async function session(db, w, people) {
  const { val } = helpers(db);
  const sys = await val(`select id from system_categories where org_id = $1 and seeded_from = 'culture_gather'`, [w.org]);
  const it = await val(`insert into iterations (org_id, system_category_id, held_at, started_at, status, is_draft, recorded_by, run_by, recorded_by_name, live_blocks)
    values ($1, $2, now(), now(), 'live', false, $3, $3, 'x', '[]') returning id`, [w.org, sys, w.user]);
  for (const u of people) await db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [it, u]);
  const board = await call(db, w.user, 'board_join', it);
  return { it, board };
}
const view = (db, user, board) => call(db, user, 'board_view', board);
async function setup() {
  const db = await replay(PGlite, repo, BEFORE_STEPS);
  const w = await makeOrg(db, 'Workshop');
  await offer(db, w);
  await on(db, w, ['define_culture']);
  await keepSteps(db, repo);
  const [a, b, c] = [await member(db, w.org, 'member'), await member(db, w.org, 'member'), await member(db, w.org, 'member')];
  return { db, w, a, b, c };
}
const RITUALS = ['Read the survey results together', 'Turn values into behaviors', 'Learn from people we admire', 'Name what builds trust', 'Describe us at our best', 'Picture success in three years', 'Choose one habit and one promise'];

test('the migration: Brainstorm on for organizations already here, off and not offered for new ones; culture offered to none', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const { val, all } = helpers(db);
  const noRow = await makeOrg(db, 'No Row');
  // As an organization from before packages: everything there, and no row.
  await call(db, noRow.user, 'set_rollout', noRow.org, null, null, null);
  await db.query('update organizations set execute_enabled = true where id = $1', [noRow.org]);
  await db.query('update rollouts set stage = 4, addons = $2 where org_id = $1', [noRow.org, ['one_to_ones', 'councils', 'thinking_time']]);
  await db.query('select apply_rollout($1)', [noRow.org]);
  await db.query('delete from rollouts where org_id = $1', [noRow.org]);
  const low = await makeOrg(db, 'Stage One');
  assert.deepEqual([(await call(db, low.user, 'rollout_status', low.org)).stage, await addons(db, low)], [1, []]);
  await db.query(`insert into rituals (org_id, name, filter) values ($1, 'Group', 'discussion')`, [noRow.org]);
  const before = { noRow: await visible(db, noRow.org), low: await visible(db, low.org) };

  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  const fresh = await makeOrg(db, 'Fresh');

  for (const [w, was] of [[noRow, before.noRow], [low, before.low]]) {
    const b = await pack(db, w, 'brainstorm');
    assert.deepEqual([b.on, b.offered], [true, true]);
    const c = await pack(db, w, 'define_culture');
    assert.deepEqual([c.on, c.offered], [false, false]);
    // Only Brainstorm and its general rituals are new, and they are there once.
    const after = await visible(db, w.org);
    const brain = after.systems.find((x) => x.name === 'Brainstorm');
    const added = after.rituals.filter((r) => !was.rituals.some((x) => x.id === r.id));
    assert.ok(brain);
    assert.deepEqual(added.map((r) => r.name).filter((n) => GENERAL.includes(n)).sort(), [...GENERAL].sort());
    assert.deepEqual(after.systems.filter((x) => x.id !== brain.id), was.systems);
    assert.ok(was.rituals.every((r) => after.rituals.some((x) => x.id === r.id)));
    assert.equal((await call(db, w.user, 'rollout_preview', w.org, null, await addons(db, w))).hidden_rituals.length, 0);
  }
  assert.equal(await val('select count(*)::int from rollouts where org_id = $1', [noRow.org]), 0, 'no row is made');
  for (const key of ['brainstorm', 'define_culture']) {
    const p = await pack(db, fresh, key);
    assert.deepEqual([p.on, p.offered], [false, false], key);
    await assert.rejects(on(db, fresh, [key]), /isn't offered/);
  }
  assert.equal(await val(`select count(*)::int from system_categories where org_id = $1 and (seeded_from = 'brainstorm' or seeded_from like 'culture%')`, [fresh.org]), 0);
  assert.equal(await val(`select count(*)::int from rituals where org_id = $1 and filter = 'workshop_board'`, [fresh.org]), 0);
  for (const w of [noRow, low, fresh]) await assert.rejects(call(db, w.user, 'seed_system', w.org, 'culture_gather'), /Build your culture package/);
  await assert.rejects(on(db, low, ['brainstorm', 'define_culture']), /Build your culture isn't offered/);

  // Turned off, it stays off when the migration runs again.
  await on(db, low, []);
  await on(db, noRow, ['one_to_ones']);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  for (const w of [low, noRow]) assert.equal((await pack(db, w, 'brainstorm')).on, false);
  assert.ok(!(await visible(db, low.org)).systems.some((x) => x.name === 'Brainstorm'));
});

test('culture needs Brainstorm: each goes on and off with the other, and offering one offers both', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val, all } = helpers(db);
  const w = await makeOrg(db, 'Both');
  const boss = await platformAdmin(db);
  const offered = (keys) => call(db, boss, 'set_packages_offered', w.org, keys);
  await assert.rejects(call(db, w.user, 'set_packages_offered', w.org, ['define_culture']), /Horizon Line/);
  await offered(['define_culture']);
  assert.equal((await pack(db, w, 'brainstorm')).offered, true);

  const before = await visible(db, w.org);
  await on(db, w, ['define_culture']);
  assert.deepEqual((await addons(db, w)).sort(), ['brainstorm', 'define_culture']);
  const now = await visible(db, w.org);
  assert.ok([...RITUALS, 'Brainstorm'].every((n) => now.rituals.some((r) => r.name === n)));
  assert.deepEqual(now.systems.map((x) => x.name).filter((n) => !before.systems.some((x) => x.name === n)).sort(), ['Culture refresh', 'Gather', 'Launch your culture', 'Refine']);
  // The agendas add up as designed.
  const minutes = (k) => val(`select sum(coalesce(rs.minutes, r.minutes))::int from ritual_systems rs join system_categories s on s.id = rs.system_category_id join rituals r on r.id = rs.ritual_id where s.org_id = $1 and s.seeded_from = $2 and rs.part = 'meeting'`, [w.org, k]);
  assert.deepEqual([await minutes('culture_gather'), await minutes('culture_refine')], [102, 110]);

  // Withdrawing the offer turns nothing off.
  await offered([]);
  assert.equal((await pack(db, w, 'define_culture')).on, true);
  assert.equal((await pack(db, w, 'brainstorm')).on, true);
  // Culture alone goes off and leaves Brainstorm.
  await on(db, w, ['brainstorm']);
  assert.deepEqual(await addons(db, w), ['brainstorm']);
  assert.ok((await visible(db, w.org)).rituals.some((r) => r.name === 'Brainstorm'));
  assert.deepEqual(await all(`select name from system_categories where org_id = $1 and seeded_from like 'culture%' and not archived`, [w.org]), []);
  await offered(['define_culture']);
  await on(db, w, ['brainstorm', 'define_culture']);
  assert.deepEqual(await visible(db, w.org), now, 'on again brings it back');
  // Taking Brainstorm off takes culture with it, and the preview says so.
  const list = (await addons(db, w)).filter((k) => k !== 'brainstorm');
  const p = await call(db, w.user, 'rollout_preview', w.org, null, list);
  assert.deepEqual(p.hidden_systems.sort(), ['Culture refresh', 'Gather', 'Launch your culture', 'Refine']);
  assert.ok(p.hidden_rituals.includes('Brainstorm'));
  await on(db, w, list);
  assert.deepEqual(await addons(db, w), []);
  assert.deepEqual(await visible(db, w.org), before);
});

test('pre-work is private until the session starts, and becomes notes once', { skip }, async () => {
  const { db, w, a, b } = await setup();
  const { val, all } = helpers(db);
  await pre(db, a, w, 0, 'Says the hard thing early\n\n- Asks first\n');
  await pre(db, a, w, 2, 'Kept a promise');
  await pre(db, b, w, 0, 'Shows up');
  assert.equal((await form(db, b, w)).count, 2);
  for (const who of [b, w.user]) {
    assert.equal((await as(db, who, () => db.query('select * from board_prework where user_id = $1', [a]))).rows.length, 0, 'only the author reads it');
  }
  await assert.rejects(as(db, w.user, () => db.query('select * from board_notes')), /permission denied/);

  const { it, board } = await session(db, w, [w.user, a, b]);
  await call(db, a, 'board_join', it);
  await call(db, b, 'board_join', it);
  const v = await view(db, w.user, board);
  assert.deepEqual(v.notes.map((n) => n.body).sort(), ['Asks first', 'Kept a promise', 'Says the hard thing early', 'Shows up']);
  assert.equal(v.cards.length, 4);
  assert.equal(v.notes.find((n) => n.body === 'Kept a promise').label, 'Trust');
  // Two at once: both calls take their turn on the board, and nothing doubles.
  await pre(db, a, w, 1, 'Late thought');
  const take = () => db.query('select board_take_prework($1, $2, $3)', [board, it, 'culture']);
  await Promise.all([take(), take()]);
  assert.equal(await val(`select count(*)::int from board_notes where board_id = $1`, [board]), 5);
  assert.equal((await all('select * from board_prework where not boarded')).length, 0);
});

test('the gap answers wait for three people and the session, then stay as they are', { skip }, async () => {
  const { db, w, a, b, c } = await setup();
  const { val } = helpers(db);
  await gap(db, a, w, 'We say candor, we stay quiet');
  await gap(db, b, w, 'Dates slip');
  await gap(db, c, w, 'Customers last');
  assert.equal((await form(db, a, w)).gap_closed, false);
  const early = await call(db, w.user, 'board_open', w.org, await rid(db, w, 'Turn values into behaviors'));
  assert.equal(await call(db, w.user, 'gap_answers', early), null, 'a board alone releases nothing');
  await assert.rejects(call(db, a, 'gap_answers', early), /Only leaders/);
  assert.equal((await as(db, w.user, () => db.query('select * from board_gaps'))).rows.length, 0, 'raw rows are their author’s alone');
  const cols = (await db.query(`select column_name from information_schema.columns where table_name = 'board_gaps' order by 1`)).rows.map((r) => r.column_name);
  assert.deepEqual(cols, ['board_id', 'body', 'org_id', 'scope', 'user_id'], 'no id and no time');
  const { board } = await session(db, w, [w.user]);
  assert.equal(board, early);
  assert.equal((await call(db, w.user, 'gap_answers', board)).length, 3);
  assert.equal((await form(db, a, w)).gap_closed, true);
  for (const [u, body] of [[a, 'changed'], [a, ''], [w.user, 'a fourth']]) await assert.rejects(gap(db, u, w, body), /closed when the session started/);
  assert.equal(await val('select count(*)::int from board_notes where board_id = $1', [board]), 0);
});

/** A session row the way the app inserts one, by the person themself. */
async function starts(db, w, user, seededFrom, extra = {}) {
  const { val } = helpers(db);
  const sys = seededFrom ? await val('select id from system_categories where org_id = $1 and seeded_from = $2', [w.org, seededFrom]) : null;
  const it = await as(db, user, async () => (await db.query(`insert into iterations (org_id, system_category_id, held_at, started_at, status, is_draft, recorded_by, run_by, recorded_by_name, live_blocks)
    values ($1, $2, now(), now(), 'live', false, $3, $3, 'x', $4) returning id`, [w.org, sys, user, JSON.stringify(extra.blocks ?? [])])).rows[0].id);
  await as(db, user, () => db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [it, user]));
  return it;
}

test('only a session with an Idea board opens one, and a ritual added for one run gets no pre-work', { skip }, async () => {
  const { db, w, a, b } = await setup();
  const { val } = helpers(db);
  await pre(db, b, w, 0, 'private line');
  // Standup is on: an off system's sessions are view only (R11.23).
  await db.query("update system_categories set held_by_package = false, archived = false where org_id = $1 and seeded_from = 'standup'", [w.org]);
  await assert.rejects(call(db, a, 'board_join', await starts(db, w, a, 'standup')), /no Idea board/);
  const added = await starts(db, w, a, 'standup', { blocks: [{ ritual_id: await rid(db, w, 'Collect ideas') }] });
  const own = await call(db, a, 'board_join', added);
  assert.equal((await view(db, a, own)).notes.length, 0, 'the blocks on a session release nothing');
  assert.equal(await val('select count(*)::int from board_prework where not boarded'), 1);
  assert.equal((await form(db, a, w)).gap_closed, false);
  await assert.rejects(as(db, a, () => db.query('insert into board_sessions values ($1, $2)', [own, added])), /permission denied/);
  await assert.rejects(as(db, a, () => db.query(`insert into iterations (org_id, held_at, status, is_draft, recorded_by, recorded_by_name, live_blocks) values ($1, now(), 'live', false, $2, 'x', '[]')`, [w.org, w.user])), /row-level security/);
});

test('turning the group off stops a new board being made', { skip }, async () => {
  const { db, w } = await setup();
  const values = await rid(db, w, 'Turn values into behaviors');
  await on(db, w, ['brainstorm']);
  await assert.rejects(call(db, w.user, 'board_open', w.org, values), /is off|no board|opens in the session/);
  assert.equal(await helpers(db).val('select count(*)::int from boards'), 0);
});

test('with names off, nobody is sent who wrote another’s note', { skip }, async () => {
  const { db, w, a, b, board } = await voting();
  const [values, excellence] = [await rid(db, w, 'Turn values into behaviors'), await rid(db, w, 'Learn from people we admire')];
  await db.query(`update rituals set settings = settings || '{"names":false}' where id = $1`, [values]);
  await call(db, a, 'board_add', board, 'mine', values, 0);
  await call(db, a, 'board_add', board, 'named', excellence, 0);
  const seen = async (u) => Object.fromEntries((await view(db, u, board)).notes.map((n) => [n.body, [n.by, n.mine]]));
  for (const u of [b, w.user]) {
    const s = await seen(u);
    assert.deepEqual(s.mine, [null, false]);
    assert.deepEqual(s.named, [a, false]);
  }
  assert.deepEqual((await seen(a)).mine, [a, true]);
  // Turning names on later never reveals an earlier note.
  await db.query(`update rituals set settings = settings || '{"names":true}' where id = $1`, [values]);
  assert.deepEqual((await seen(b)).mine, [null, false]);
  await call(db, a, 'board_add', board, 'after', values, 0);
  assert.deepEqual((await seen(b)).after, [a, false]);
});

/** Opens a round, casts one vote per [person, card] and closes it. */
async function round(db, w, board, votes, again = false) {
  await call(db, w.user, again ? 'board_vote_again' : 'board_vote_set', ...(again ? [board] : [board, 'open', 3]));
  for (const [u, c] of votes) await call(db, u, 'board_vote', board, c, 1);
  await call(db, w.user, 'board_vote_set', board, 'close', null);
}
const totalsOf = async (db, u, board) => Object.fromEntries((await as(db, u, () => db.query('select * from board_totals($1)', [board]))).rows.map((r) => [r.card_id, [r.votes, r.people]]));

test('a later round with one voter shows nothing of it, and keeps the earlier counts', { skip }, async () => {
  const { db, w, a, b, c, board, cards } = await voting();
  await round(db, w, board, [[a, cards[0]], [b, cards[0]], [c, cards[0]]]);
  await round(db, w, board, [[a, cards[3]]], true);
  // The latest round a card was voted in counts, however few voted.
  assert.deepEqual(await totalsOf(db, w.user, board), { [cards[0]]: [3, 3], [cards[3]]: [1, 1] });
  let v = await view(db, w.user, board);
  assert.equal(v.cards.find((x) => x.id === cards[3]).state, 'talk');
  assert.ok(v.board.pool.every((id) => v.cards.find((x) => x.id === id).state === 'talk'));
  // A third round with three voters sorts by its own votes only.
  await round(db, w, board, [a, b, c].map((u) => [u, cards[3]]), true);
  v = await view(db, w.user, board);
  assert.ok(v.board.pool.filter((id) => id !== cards[3]).every((id) => v.cards.find((x) => x.id === id).state === 'no'));
});

test('grouping keeps the choice, the draft and the value, and undo restores them', { skip }, async () => {
  const { db, w, a, board, cards, notes } = await voting();
  const { val } = helpers(db);
  for (const id of cards.slice(0, 2)) await call(db, a, 'board_choose', board, id, 'in');
  await call(db, w.user, 'board_drafts', board);
  const value = await call(db, a, 'board_value', board, null, 'Candor');
  await call(db, a, 'board_place', board, [cards[1]], value);
  const before = (await view(db, w.user, board)).cards;
  const merged = await call(db, a, 'board_move', board, [notes[0], notes[1]], null, 'Merged');
  let m = (await view(db, w.user, board)).cards.find((x) => x.id === merged);
  assert.deepEqual([m.state, !!m.behavior, m.value], ['in', true, value]);
  assert.equal(await val('select count(*)::int from behaviors where org_id = $1', [w.org]), 2, 'the other draft stays in Name');
  assert.equal(await call(db, w.user, 'board_drafts', board), 0);
  await call(db, a, 'board_undo', board, (await view(db, a, board)).moves[0].id);
  const key = (l) => l.map((c) => [c.id, c.state, c.behavior, c.value]).sort();
  assert.deepEqual(key((await view(db, w.user, board)).cards), key(before));
});

test('grouping and ungrouping while a later round is paused stays in the vote', { skip }, async () => {
  const { db, w, a, b, c, board, cards, notes } = await voting();
  await round(db, w, board, [[a, cards[0]], [b, cards[0]], [c, cards[0]]]);
  await call(db, w.user, 'board_vote_again', board);
  await call(db, w.user, 'board_vote_set', board, 'pause', null);
  const pool = async () => (await view(db, w.user, board)).board.pool;
  const was = await pool();
  const made = await call(db, a, 'board_move', board, [notes[3], notes[4]], null, 'New');
  assert.ok((await pool()).includes(made));
  const out = await call(db, a, 'board_move', board, [notes[4]], null);
  assert.ok((await pool()).includes(out));
  for (let i = 0; i < 2; i++) await call(db, a, 'board_undo', board, (await view(db, a, board)).moves[0].id);
  assert.deepEqual((await pool()).sort(), was.sort());
});

test('saving values again leaves what others added, and finished behaviors', { skip }, async () => {
  const { db, w, a, b, board, cards } = await voting();
  const { val, all } = helpers(db);
  for (const id of cards.slice(0, 2)) await call(db, a, 'board_choose', board, id, 'in');
  await call(db, w.user, 'board_drafts', board);
  const [p, q, r] = [await call(db, a, 'board_value', board, null, 'One'), await call(db, a, 'board_value', board, null, 'Two'), await call(db, a, 'board_value', board, null, 'Three')];
  await call(db, a, 'board_place', board, [cards[0]], p);
  await call(db, a, 'board_place', board, [cards[1]], q);
  await call(db, w.user, 'board_save_values', board);
  const h = await val('select behavior_id from board_cards where id = $1', [cards[0]]);
  await db.query(`insert into values_ (org_id, name) values ($1, 'Added by hand')`, [w.org]);
  await db.query(`insert into behavior_values select $1, id from values_ where org_id = $2 and name = 'Added by hand'`, [h, w.org]);
  const names = async () => (await all('select v.name from behavior_values x join values_ v on v.id = x.value_id where x.behavior_id = $1 order by 1', [h])).map((x) => x.name);
  await call(db, w.user, 'board_save_values', board);
  assert.deepEqual(await names(), ['Added by hand', 'One']);
  await call(db, a, 'board_place', board, [cards[0]], r);
  await call(db, a, 'board_place', board, [cards[1]], p);
  await call(db, w.user, 'board_save_values', board);
  assert.deepEqual(await names(), ['Added by hand', 'Three']);
  // Final, and saved by a leader who can't edit behaviors: left alone.
  await db.query('update behaviors set is_example = false, is_draft = false where id = $1', [h]);
  const lead = await member(db, w.org, 'leader');
  await call(db, a, 'board_place', board, [cards[0]], q);
  await call(db, lead, 'board_save_values', board);
  assert.deepEqual(await names(), ['Added by hand', 'Three']);
});

test('taking the top keeps what is already in', { skip }, async () => {
  const { db, w, a, b, c, board, cards } = await voting();
  for (let i = 0; i < 6; i++) await call(db, a, 'board_add', board, `more ${i}`);
  await call(db, w.user, 'board_aim', board, 6);
  await round(db, w, board, [[a, cards[0]], [b, cards[0]], [c, cards[0]]]);
  const others = (await view(db, w.user, board)).cards.map((x) => x.id).filter((id) => id !== cards[0]);
  await round(db, w, board, [a, b, c].flatMap((u) => others.slice(0, 3).map((id) => [u, id])), true);
  await call(db, w.user, 'board_take_top', board);
  const v = await view(db, w.user, board);
  assert.equal(v.cards.find((x) => x.id === cards[0]).state, 'in');
  assert.equal(v.cards.filter((x) => x.state === 'in').length, 6);
});

test('ideas can be added while a vote is open', { skip }, async () => {
  const { db, w, a, b, board, cards } = await voting();
  await call(db, w.user, 'board_vote_set', board, 'open', 2);
  await call(db, b, 'board_vote', board, cards[0], 1);
  await call(db, a, 'board_add', board, 'x');
  assert.deepEqual((await view(db, b, board)).mine, { [cards[0]]: 1 });
  assert.equal((await view(db, b, board)).board.vote, 'open');
});

test('only people in the room count as done', { skip }, async () => {
  const { db, w, a, b, c, it, board } = await voting();
  const away = await member(db, w.org, 'leader');
  await call(db, w.user, 'board_vote_set', board, 'open', 2);
  await assert.rejects(call(db, away, 'board_vote_done', board, true), /Join the session/);
  for (const u of [w.user, a, b]) await call(db, u, 'board_vote_done', board, true);
  await db.query(`update session_people set status = 'early' where iteration_id = $1 and user_id = $2`, [it, b]);
  let v = await view(db, w.user, board);
  assert.deepEqual([v.done.n, v.people, v.board.vote], [2, 3, 'open']);
  await call(db, c, 'board_vote_done', board, true);
  assert.equal((await view(db, w.user, board)).board.vote, 'closed');
});

test('undo takes back the move it names, or nothing', { skip }, async () => {
  const { db, w, a, b, board, cards, notes } = await voting();
  await call(db, a, 'board_move', board, [notes[1]], cards[0]);
  const first = (await view(db, a, board)).moves[0].id;
  await call(db, b, 'board_move', board, [notes[2]], cards[0]);
  await assert.rejects(call(db, a, 'board_undo', board, first), /Someone moved something since/);
  assert.equal((await view(db, w.user, board)).cards.length, 4);
});

test('outsiders are refused', { skip }, async () => {
  const { db, w, a } = await setup();
  const other = await makeOrg(db, 'Elsewhere');
  const { it, board } = await session(db, w, [w.user]);
  for (const who of [other.user, a, null]) {
    await assert.rejects(call(db, who, 'board_view', board), /can't open|permission denied/);
    await assert.rejects(call(db, who, 'board_add', board, 'x'), /can't open|permission denied/);
    if (who !== a) await assert.rejects(call(db, who, 'board_join', it), /can see|permission denied/);
  }
  await assert.rejects(call(db, other.user, 'gap_answers', board), /Only leaders/);
  await assert.rejects(call(db, other.user, 'prework_form', w.org, null, await rid(db, w, 'Write ideas first')), /Not a member/);
  assert.equal((await as(db, other.user, () => db.query('select * from boards'))).rows.length, 0);
  await assert.rejects(as(db, null, () => db.query('select * from boards')), /permission denied/);
  await assert.rejects(as(db, w.user, () => db.query('insert into boards (org_id) values ($1)', [w.org])), /permission denied/);
  // In the session, a member gets the board.
  await db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [it, a]);
  assert.equal((await view(db, a, board)).board.id, board);
});

/** Six notes, a board, everyone in the room. */
async function voting() {
  const s = await setup();
  const { db, w, a, b, c } = s;
  const { it, board } = await session(db, w, [w.user, a, b, c]);
  for (const u of [a, b, c]) await call(db, u, 'board_join', it);
  const notes = [];
  for (const t of ['one', 'two', 'three', 'four', 'five', 'six']) notes.push(await call(db, a, 'board_add', board, t));
  const card = async (note) => (await view(db, w.user, board)).notes.find((n) => n.id === note).card;
  const cards = [];
  for (const n of notes) cards.push(await card(n));
  return { ...s, it, board, notes, cards, card };
}

test('the vote: limit, secrecy before and after closing, and surviving a regroup', { skip }, async () => {
  const { db, w, a, b, c, board, notes, cards, card } = await voting();
  await assert.rejects(call(db, a, 'board_vote_set', board, 'open', null), /Only whoever leads/);
  await call(db, w.user, 'board_vote_set', board, 'open', 2);
  await call(db, a, 'board_vote', board, cards[0], 1);
  await call(db, a, 'board_vote', board, cards[0], 1);
  await assert.rejects(call(db, a, 'board_vote', board, cards[1], 1), /used all your votes/);
  await call(db, b, 'board_vote', board, cards[0], 1);
  await call(db, b, 'board_vote', board, cards[1], 1);
  await call(db, c, 'board_vote', board, cards[1], 1);
  await assert.rejects(call(db, a, 'board_move', board, [notes[1]], cards[0]), /Voting is open/);

  const votesOf = async (u) => (await as(db, u, () => db.query('select distinct user_id from board_votes'))).rows.map((r) => r.user_id);
  for (const u of [a, w.user]) {
    assert.ok((await votesOf(u)).every((x) => x === u), 'own votes only, admins too');
    await assert.rejects(as(db, u, () => db.query('select * from board_totals($1)', [board])), /hidden until/);
  }
  assert.equal(JSON.stringify(await view(db, w.user, board)).includes('"votes"'), false);
  await call(db, w.user, 'board_vote_set', board, 'pause', null);
  await assert.rejects(as(db, w.user, () => db.query('select * from board_totals($1)', [board])), /hidden until/);
  // Regroup while paused: card two goes onto card one.
  await call(db, a, 'board_move', board, [notes[1]], cards[0]);
  await call(db, w.user, 'board_vote_set', board, 'open', null);
  await call(db, w.user, 'board_vote_set', board, 'close', null);
  const totals = async () => Object.fromEntries((await as(db, a, () => db.query('select * from board_totals($1)', [board]))).rows.map((r) => [r.card_id, [r.votes, r.people]]));
  assert.deepEqual(await totals(), { [cards[0]]: [5, 3] });
  assert.ok((await votesOf(w.user)).length === 0, 'still nobody else’s after closing');
  // Undo puts the note, and its votes, back.
  await call(db, a, 'board_undo', board, (await view(db, a, board)).moves[0].id);
  const t = await totals();
  assert.equal(Object.values(t).reduce((n, [v]) => n + v, 0), 5);
  assert.deepEqual(t[await card(notes[0])], [3, 2]);
  assert.deepEqual(t[await card(notes[1])], [2, 2]);
  // Taking the note that carries a group's votes out leaves them on the group.
  await call(db, a, 'board_move', board, [notes[1]], cards[0]);
  await call(db, a, 'board_move', board, [notes[0]], null);
  assert.deepEqual((await totals())[await card(notes[1])], [5, 3]);
});

test('fewer than three voters shows totals and sorts nothing; everyone done closes the vote', { skip }, async () => {
  const { db, w, a, b, c, board, cards } = await voting();
  await call(db, w.user, 'board_vote_set', board, 'open', 3);
  await call(db, a, 'board_vote', board, cards[0], 1);
  await call(db, w.user, 'board_vote_set', board, 'close', null);
  assert.deepEqual((await as(db, w.user, () => db.query('select * from board_totals($1)', [board]))).rows.map((r) => [r.card_id, r.votes, r.people]), [[cards[0], 1, 1]]);
  assert.ok((await view(db, w.user, board)).cards.every((x) => x.state === 'talk'));
  await call(db, w.user, 'board_vote_again', board);
  for (const u of [w.user, a, b, c]) {
    await call(db, u, 'board_vote', board, cards[0], 1);
    await call(db, u, 'board_vote_done', board, true);
  }
  const v = await view(db, w.user, board);
  assert.equal(v.board.vote, 'closed');
  assert.equal(v.cards.find((x) => x.id === cards[0]).state, 'in');
  assert.equal(v.cards.find((x) => x.id === cards[1]).state, 'no');
});

test('two people moving at once both land; who can move is the ritual’s setting', { skip }, async () => {
  const { db, w, a, b, board, notes, cards } = await voting();
  // PGlite is one connection, so this is the order the board lock would give.
  await call(db, a, 'board_move', board, [notes[1]], cards[0]);
  await call(db, b, 'board_move', board, [notes[2]], cards[0]);
  await call(db, a, 'board_move', board, [notes[1]], cards[3]);
  const v = await view(db, w.user, board);
  assert.equal(v.cards.length, 4);
  assert.equal(v.notes.find((n) => n.id === notes[2]).card, cards[0]);
  assert.equal(v.notes.find((n) => n.id === notes[1]).card, cards[3]);
  assert.equal(v.moves.length, 3);
  assert.equal(v.moves[0].by, a);
  await db.query(`update rituals set settings = settings || '{"movers":"lead"}' where org_id = $1 and settings ->> 'step' = 'group'`, [w.org]);
  await assert.rejects(call(db, a, 'board_move', board, [notes[4]], cards[0]), /Only whoever leads/);
  await call(db, w.user, 'board_move', board, [notes[4]], cards[0]);
});

test('coverage is fixed when counted, and by hand', { skip }, async () => {
  const { db, w, a, board, notes } = await voting();
  await call(db, a, 'board_use_areas', board, await rid(db, w, 'Check for gaps'));
  const sorted = Object.fromEntries(notes.map((n, i) => [n, i < 4 ? 'Connection' : i === 4 ? 'Craft' : 'nonsense']));
  await call(db, a, 'board_sort', board, JSON.stringify(sorted));
  let v = await view(db, w.user, board);
  assert.equal(v.notes.filter((n) => n.category).length, 5);
  assert.deepEqual(v.board.thin, ['Character', 'Cause', 'Change', 'Cheer']);
  await call(db, a, 'board_add', board, 'more', null, null, 'Cheer');
  await call(db, a, 'board_count', board, false);
  v = await view(db, w.user, board);
  assert.ok(v.board.thin.includes('Cheer'), 'a card stays while people add');
});

test('drafts and values are made once', { skip }, async () => {
  const { db, w, a, b, c, board, cards } = await voting();
  const { val } = helpers(db);
  for (const id of cards.slice(0, 3)) await call(db, a, 'board_choose', board, id, 'in');
  await assert.rejects(call(db, a, 'board_drafts', board), /leader, champion or admin/);
  assert.equal(await call(db, w.user, 'board_drafts', board), 3);
  assert.equal(await call(db, w.user, 'board_drafts', board), 0);
  assert.equal(await val('select count(*)::int from behaviors where org_id = $1', [w.org]), 3);
  await call(db, a, 'board_write', board, cards[0], 'Say it early', 'Tells the owner the same day');
  const h = (await view(db, w.user, board)).cards.find((x) => x.id === cards[0]);
  assert.deepEqual([h.draft_title, h.good, h.draft], ['Say it early', 'Tells the owner the same day', true]);

  await call(db, a, 'board_values_start', board);
  const candor = await call(db, a, 'board_value', board, null, 'Candor');
  const care = await call(db, a, 'board_value', board, null, 'Care');
  await call(db, a, 'board_place', board, [cards[0], cards[1]], candor);
  await assert.rejects(call(db, w.user, 'board_save_values', board), /two to seven/);
  await call(db, b, 'board_place', board, [cards[2]], care);
  await call(db, w.user, 'board_save_values', board);
  await call(db, w.user, 'board_save_values', board);
  assert.equal(await val(`select count(*)::int from values_ where org_id = $1 and name in ('Candor', 'Care')`, [w.org]), 2);
  assert.equal(await val(`select count(*)::int from behavior_values bv join behaviors h on h.id = bv.behavior_id where h.org_id = $1`, [w.org]), 3);
});

test('a new board closes the last, which stays readable; turning the group off keeps it', { skip }, async () => {
  const { db, w, a, board } = await voting();
  const next = await call(db, w.user, 'board_new', board);
  assert.notEqual(next, board);
  assert.equal((await view(db, a, board)).board.status, 'closed');
  assert.equal((await view(db, a, board)).notes.length, 6);
  await assert.rejects(call(db, a, 'board_add', board, 'x'), /closed/);
  await on(db, w, (await addons(db, w)).filter((k) => k !== 'define_culture'));
  assert.equal((await view(db, w.user, board)).notes.length, 6);
  await assert.rejects(pre(db, a, w, 0, 'x'), /is off|null value|Cannot read/);
});

test('Miles’s answers are kept only where they name what is on the board', async () => {
  const { build } = await import('esbuild');
  const out = await build({ entryPoints: [fileURLToPath(new URL('../supabase/functions/ai-coach/board.ts', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
    plugins: [{ name: 'no-ai', setup: (b) => {
      b.onResolve({ filter: /_shared\/ai\.ts$/ }, () => ({ path: 'ai', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export class AiError {} export const chat = 0, modelFor = 0, recordRun = 0;' }));
    } }] });
  const { asked, checked } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
  const v = { board: { areas: [{ name: 'Craft', question: 'q' }] }, values: [{ id: 'v1', name: 'Candor' }], notes: [['n1', 'a'], ['n2', 'b'], ['n3', 'c'], ['n4', 'c'], ['n5', 'd']].map(([id, card]) => ({ id, card, body: id, category: null })),
    cards: ['a', 'b', 'c', 'd'].map((id) => ({ id, behavior: `h${id}`, state: id === 'd' ? 'talk' : 'in', value: null })) };
  assert.deepEqual(checked('sort', v, { sorted: { n1: 'Craft', nope: 'Craft', n2: 'Courage' } }), { sorted: { n1: 'Craft' } });
  assert.deepEqual(checked('group', v, { groups: [{ cards: ['a', 'a', 'zz'], title: 'One' }, { cards: ['a', 'b', 'd'], title: 'Two' }, { cards: ['a'], to: 'c' }, null] }).groups.map((g) => g.cards), [['a', 'b', 'd']]);
  assert.deepEqual(checked('group', v, { groups: 'no' }), { groups: [] });
  const many = Array.from({ length: 9 }, (_, i) => ({ name: `V${i}`, cards: [['a', 'b', 'c'][i] ?? 'zz'] }));
  assert.equal(checked('values', { ...v, values: Array.from({ length: 6 }, (_, i) => ({ id: `v${i}`, name: 'x' })) }, { values: many }).values.length, 1, 'seven at most');
  assert.deepEqual(checked('values', v, { values: [{ id: 'nope', name: '', cards: ['a'] }, { id: 'v1', cards: ['a', 'a', 'd', 'zz'] }, { name: 'New', cards: 'a' }] }).values, [{ id: 'v1', name: '', cards: ['a'] }]);
  for (const kind of ['sort', 'group', 'wording', 'values']) assert.doesNotThrow(() => checked(kind, v, {}));
  assert.doesNotMatch(asked('values', v, '').text, /\nd: /, 'only what is In');
});

test('a platform admin with no membership leads a Gather like an owner', { skip }, async () => {
  const { db, w, b } = await setup();
  const { val } = helpers(db);
  const boss = await val("insert into auth.users (email) values ('super@x.test') returning id");
  await db.query('insert into platform_admins (user_id) values ($1)', [boss]);
  await pre(db, b, w, 0, 'one line');
  const it = await starts(db, w, boss, 'culture_gather');
  const board = await call(db, boss, 'board_join', it);
  const v = await view(db, boss, board);
  assert.deepEqual([v.lead, v.notes.length, v.people], [true, 1, 1]);
  assert.equal((await form(db, b, w)).gap_closed, true);
  await call(db, boss, 'board_vote_set', board, 'open', 2);
  await call(db, boss, 'board_vote_done', board, true);
});

test('undo takes back the move and keeps what was decided since', { skip }, async () => {
  const { db, w, a, b, c, board, cards, notes } = await voting();
  const all3 = [a, b, c];
  const state = async (id) => (await view(db, a, board)).cards.find((x) => x.id === id);
  const undo = async () => call(db, a, 'board_undo', board, (await view(db, a, board)).moves[0].id);
  // Voted In after the move: both cards that come apart stay In.
  await call(db, a, 'board_move', board, [notes[1]], cards[0]);
  await round(db, w, board, all3.map((u) => [u, cards[0]]));
  assert.equal((await state(cards[0])).state, 'in');
  await undo();
  assert.deepEqual([(await state(cards[0])).state, (await state(cards[1])).state], ['in', 'in']);
  // Chosen, given a draft and checked after the move: kept.
  await call(db, a, 'board_move', board, [notes[3]], cards[2]);
  await call(db, a, 'board_choose', board, cards[2], 'no');
  await call(db, a, 'board_choose', board, cards[2], 'in');
  await call(db, w.user, 'board_drafts', board);
  await call(db, a, 'board_write', board, cards[2], null, null, [1]);
  const made = (await state(cards[2])).behavior;
  await undo();
  const two = await state(cards[2]), three = await state(cards[3]);
  assert.deepEqual([two.state, two.behavior, two.checks], ['in', made, [1]]);
  assert.deepEqual([three.state, three.behavior, three.checks], ['in', null, [1]]);
  // Nothing decided since: everything goes back as it was.
  await call(db, a, 'board_choose', board, cards[3], 'talk');
  const before = (await view(db, a, board)).cards.map((x) => [x.id, x.state, x.behavior, x.checks]).sort();
  await call(db, a, 'board_move', board, [notes[3]], cards[2]);
  await undo();
  assert.deepEqual((await view(db, a, board)).cards.map((x) => [x.id, x.state, x.behavior, x.checks]).sort(), before);
});

/* ------------------------------------------- the general Idea board */

/** An organization with Brainstorm and no other package. */
async function bare() {
  const db = await replay(PGlite, repo, BEFORE_STEPS);
  const w = await makeOrg(db, 'Plain');
  await offer(db, w);
  await on(db, w, ['brainstorm']);
  await keepSteps(db, repo);
  const [a, b, c, d] = [await member(db, w.org, 'member'), await member(db, w.org, 'member'), await member(db, w.org, 'member'), await member(db, w.org, 'member')];
  return { db, w, a, b, c, d };
}
/** Starts a session of a system or a lone ritual as `user`, with `people` in it, and opens its board. */
async function opens(db, w, user, { system = null, ritual = null, people = [], team = null, blocks = [], invites = null } = {}) {
  const { val } = helpers(db);
  const sys = system ? await sid(db, w, system) : null;
  const r = ritual ? await rid(db, w, ritual) : null;
  const it = await as(db, user, async () => (await db.query(`insert into iterations (org_id, system_category_id, ritual_id, team_id, held_at, started_at, status, is_draft, recorded_by, run_by, recorded_by_name, live_blocks, live_invites)
    values ($1, $2, $3, $4, now(), now(), 'live', false, $5, $5, 'x', $6, $7) returning id`, [w.org, sys, r, team, user, JSON.stringify(blocks), invites ?? []])).rows[0].id);
  for (const u of [user, ...people]) await as(db, u, () => db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [it, u]));
  return { it, board: await call(db, user, 'board_join', it) };
}
const ask = async (db, u, board, w, list, name = 'Collect ideas') => call(db, u, 'board_ask', board, await rid(db, w, name), JSON.stringify(list));

test('a member runs Brainstorm alone with no other package: two own questions, a vote, a choice', { skip }, async () => {
  const { db, w, a, b, c } = await bare();
  const { val } = helpers(db);
  const collect = await rid(db, w, 'Collect ideas');
  const { board } = await opens(db, w, a, { system: 'brainstorm', people: [b, c] });
  for (const u of [b, c]) await call(db, u, 'board_join', (await db.query('select iteration_id from board_sessions where board_id = $1', [board])).rows[0].iteration_id);
  await ask(db, a, board, w, [{ label: 'Start', question: 'What should we start?' }, { question: 'What should we stop?' }]);
  await call(db, a, 'board_add', board, 'Weekly demo', collect, 0);
  await call(db, b, 'board_add', board, 'Status meetings', collect, 1);
  await assert.rejects(call(db, b, 'board_add', board, 'x', collect, 2), /isn’t on this board|isn't on this board/);
  await call(db, a, 'board_vote_set', board, 'open', 1);
  let v = await view(db, a, board);
  assert.deepEqual(v.notes.map((n) => [n.label, n.asked]), [['Start', 'What should we start?'], [null, 'What should we stop?']]);
  assert.deepEqual([v.lead, v.board.aim, v.board.culture, v.board.areas.length], [true, 5, false, 0]);
  for (const u of [a, b, c]) await call(db, u, 'board_vote', board, v.cards[0].id, 1);
  await call(db, a, 'board_vote_set', board, 'close', null);
  await call(db, a, 'board_choose', board, v.cards[1].id, 'in');
  await call(db, a, 'board_take_top', board);
  await call(db, a, 'board_aim', board, 1);
  for (const [fn, args] of [['board_drafts', [board]], ['board_save_values', [board]], ['board_values_start', [board]], ['board_write', [board, v.cards[0].id, 't', 'g', null]]]) {
    await assert.rejects(call(db, a, fn, ...args), /doesn't (make|write|name)/);
  }
  // Later edits don't change what was asked.
  await ask(db, a, board, w, [{ question: 'Something else?' }]);
  v = await view(db, a, board);
  assert.equal(v.notes[0].asked, 'What should we start?');
  // A chosen card can become an action item.
  const item = await val(`insert into items (org_id, kind, title, created_by) values ($1, 'commitment', 'Demo', $2) returning id`, [w.org, a]);
  await call(db, a, 'board_became', board, v.cards[0].id, 'commitment', item);
  assert.equal((await view(db, a, board)).cards[0].became, 'commitment');
});

test('one Collect ritual asks each system its own questions, and two sessions stay apart', { skip }, async () => {
  const { db, w, a, b } = await bare();
  const collect = await rid(db, w, 'Collect ideas');
  const other = (await db.query(`insert into system_categories (org_id, name) values ($1, 'Retro') returning id`, [w.org])).rows[0].id;
  await db.query(`insert into ritual_systems (ritual_id, system_category_id, part, position, settings) values ($1, $2, 'meeting', 0, $3), ($4, $2, 'before', 0, '{}')`,
    [collect, other, JSON.stringify({ questions: [{ question: 'What slowed us down?' }] }), await rid(db, w, 'Write ideas first')]);
  const one = await opens(db, w, a, { system: 'brainstorm' });
  const it = await as(db, b, async () => (await db.query(`insert into iterations (org_id, system_category_id, held_at, status, is_draft, recorded_by, run_by, recorded_by_name, live_blocks) values ($1, $2, now(), 'live', false, $3, $3, 'x', '[]') returning id`, [w.org, other, b])).rows[0].id);
  const two = await call(db, b, 'board_join', it);
  assert.notEqual(one.board, two);
  const q = async (u, board) => (await call(db, u, 'board_view', board, collect)).questions.map((x) => x.question);
  assert.deepEqual(await q(a, one.board), ['What ideas do you have?']);
  assert.deepEqual(await q(b, two), ['What slowed us down?']);
  await call(db, a, 'board_add', one.board, 'from one', collect, 0);
  await assert.rejects(call(db, b, 'board_view', one.board), /can't open/);
  await assert.rejects(call(db, a, 'board_add', two, 'x'), /can't open/);
  await assert.rejects(call(db, a, 'board_vote_set', two, 'open', 2), /can't open/);
  assert.equal((await view(db, b, two)).notes.length, 0);
});

test('pre-work of one system never reaches another, and a new board can bring in the last', { skip }, async () => {
  const { db, w, a, b } = await bare();
  const { val } = helpers(db);
  const other = (await db.query(`insert into system_categories (org_id, name, seeded_from) values ($1, 'Retro', 'retro') returning id`, [w.org])).rows[0].id;
  await db.query(`insert into ritual_systems (ritual_id, system_category_id, part, position) values ($1, $2, 'meeting', 0)`, [await rid(db, w, 'Collect ideas'), other]);
  await pre(db, a, w, 0, 'for brainstorm', 'brainstorm');
  const retro = await opens(db, w, b, { system: 'retro' });
  assert.equal((await view(db, b, retro.board)).notes.length, 0);
  // A private run takes only its own people's.
  const solo = await opens(db, w, b, { system: 'brainstorm', blocks: [] });
  await db.query('update iterations set live_here = true, status = $2 where id = $1', [solo.it, 'closed']);
  assert.equal((await view(db, b, solo.board)).notes.length, 1, 'an open session of the system takes everyone’s');
  const next = await opens(db, w, b, { system: 'brainstorm' });
  assert.notEqual(next.board, solo.board);
  let v = await view(db, b, next.board);
  assert.deepEqual([v.notes.length, v.last], [0, true]);
  await call(db, b, 'board_bring', next.board);
  v = await view(db, b, next.board);
  assert.deepEqual([v.notes.map((n) => n.body), v.last], [['for brainstorm'], false]);
  assert.equal(await val('select count(*)::int from board_prework where not boarded'), 0);
});

test('a member’s private run takes nobody else’s pre-work', { skip }, async () => {
  const { db, w, a, b } = await bare();
  const { val } = helpers(db);
  await pre(db, a, w, 0, 'mine alone', 'brainstorm');
  const sys = await sid(db, w, 'brainstorm');
  const it = await as(db, b, async () => (await db.query(`insert into iterations (org_id, system_category_id, held_at, status, is_draft, recorded_by, run_by, recorded_by_name, live_blocks, live_here) values ($1, $2, now(), 'live', false, $3, $3, 'x', '[]', true) returning id`, [w.org, sys, b])).rows[0].id);
  const board = await call(db, b, 'board_join', it);
  assert.equal((await view(db, b, board)).notes.length, 0);
  assert.equal(await val('select count(*)::int from board_prework where not boarded'), 1);
});

test('Gather and Refine share a board; another member can’t pull it up with a session of their own', { skip }, async () => {
  const { db, w, a, b, c } = await setup();
  const gather = await opens(db, w, w.user, { system: 'culture_gather', people: [a] });
  await call(db, w.user, 'board_add', gather.board, 'kept');
  await db.query(`update iterations set status = 'closed' where id = $1`, [gather.it]);
  const refine = await opens(db, w, a, { system: 'culture_refine', people: [b] });
  assert.equal(refine.board, gather.board);
  assert.equal((await view(db, a, refine.board)).lead, true, 'whoever runs it leads the board');
  for (const [fn, args, say] of [['board_drafts', [refine.board], /leader, champion or admin/], ['board_save_values', [refine.board], /leader, champion or admin/]]) {
    await assert.rejects(call(db, a, fn, ...args), say);
  }
  await assert.rejects(opens(db, w, c, { system: 'culture_refine' }), /already under way/);
  await assert.rejects(call(db, c, 'board_view', gather.board), /can't open/);
});

test('a team or one-to-one board is closed to those not in it, leaders included for two', { skip }, async () => {
  const { db, w, a, b, c } = await bare();
  const { val } = helpers(db);
  const team = await val(`insert into teams (org_id, name) values ($1, 'T') returning id`, [w.org]);
  await db.query('insert into team_members (org_id, team_id, user_id) values ($4, $1, $2), ($4, $1, $3)', [team, a, b, w.org]);
  await pre(db, c, w, 0, 'not on the team', 'brainstorm');
  const t = await opens(db, w, a, { system: 'brainstorm', team });
  assert.equal((await view(db, b, t.board)).board.id, t.board, 'the team reads it');
  assert.equal((await view(db, b, t.board)).notes.length, 0, 'and takes only its own pre-work');
  for (const u of [c, w.user]) await assert.rejects(call(db, u, 'board_view', t.board), /can't open/);
  await on(db, w, ['brainstorm', 'one_to_ones']);
  const pact = await sid(db, w, 'pact');
  await db.query(`insert into ritual_systems (ritual_id, system_category_id, part, position) values ($1, $2, 'meeting', 20)`, [await rid(db, w, 'Collect ideas'), pact]);
  const two = await opens(db, w, a, { system: 'pact', invites: [b], people: [b] });
  assert.equal((await view(db, b, two.board)).board.id, two.board);
  for (const u of [c, w.user]) {
    await assert.rejects(call(db, u, 'board_view', two.board), /can't open/);
    await assert.rejects(call(db, u, 'board_join', two.it), /stays between|Join the session|No board/);
  }
});

test('turning Brainstorm off hides only its own things, refuses new sessions and keeps boards readable', { skip }, async () => {
  const { db, w, a } = await bare();
  const { val } = helpers(db);
  const mine = await val(`insert into rituals (org_id, name, filter) values ($1, 'Our board', 'workshop_board') returning id`, [w.org]);
  const talk = await val(`insert into rituals (org_id, name, filter) values ($1, 'Our talk', 'discussion') returning id`, [w.org]);
  const { board, it } = await opens(db, w, a, { system: 'brainstorm' });
  await call(db, a, 'board_add', board, 'kept', await rid(db, w, 'Collect ideas'), 0);
  const before = await visible(db, w.org);
  await on(db, w, []);
  const after = await visible(db, w.org);
  assert.deepEqual(before.systems.filter((x) => !after.systems.some((y) => y.id === x.id)).map((x) => x.name), ['Brainstorm']);
  assert.deepEqual(before.rituals.filter((x) => !after.rituals.some((y) => y.id === x.id)).map((x) => x.name).sort(), [...GENERAL].sort(), 'their own and the everyday rituals stay');
  assert.equal((await view(db, a, board)).notes.length, 1);
  assert.equal(await call(db, a, 'board_join', it), board);
  await assert.rejects(call(db, a, 'board_add', board, 'x'), /Brainstorm is off/);
  for (const what of [{ system: 'brainstorm' }, { ritual: 'Our board' }]) await assert.rejects(opens(db, w, a, what), /Brainstorm is off/);
  await assert.rejects(call(db, a, 'prework_form', w.org, null, mine), /Brainstorm is off/);
  await opens(db, w, a, { ritual: 'Our talk' }).catch((e) => assert.match(e.message, /Brainstorm is off|no Idea board/));
  await assert.rejects(as(db, w.user, async () => db.query('update rituals set archived = false where org_id = $1 and seeded_from = $2 and name = $3', [w.org, 'brainstorm', 'Check for gaps'])), /Brainstorm package/);
  await on(db, w, ['brainstorm']);
  assert.deepEqual(await visible(db, w.org), before);
  await call(db, a, 'board_add', board, 'again', await rid(db, w, 'Collect ideas'), 0);
  assert.ok(talk);
});

test('a note with no question shows no name where a Collect ritual has names off', { skip }, async () => {
  const { db, w, a, b } = await bare();
  const collect = await rid(db, w, 'Collect ideas');
  const by = async (board, body) => (await view(db, b, board)).notes.find((n) => n.body === body).by;
  // Off on the ritual, in a system: an empty board already hides.
  await db.query(`update rituals set settings = settings || '{"names":false}' where id = $1`, [collect]);
  const one = await opens(db, w, a, { system: 'brainstorm', people: [b] });
  await call(db, b, 'board_join', one.it);
  await call(db, a, 'board_add', one.board, 'from talk');
  assert.equal(await by(one.board, 'from talk'), null);
  // A system's agenda can say off while the ritual has them on, and the other way.
  await db.query(`update rituals set settings = settings || '{"names":true}' where id = $1`, [collect]);
  await db.query(`update ritual_systems set settings = settings || '{"names":false}' where ritual_id = $1`, [collect]);
  const two = await opens(db, w, a, { system: 'brainstorm', people: [b] });
  await call(db, b, 'board_join', two.it);
  await call(db, a, 'board_add', two.board, 'hidden');
  assert.equal(await by(two.board, 'hidden'), null);
  await db.query(`update ritual_systems set settings = settings - 'names' where ritual_id = $1`, [collect]);
  const three = await opens(db, w, a, { system: 'brainstorm', people: [b] });
  await call(db, b, 'board_join', three.it);
  await call(db, a, 'board_add', three.board, 'shown');
  assert.equal(await by(three.board, 'shown'), a);
  // Outside a system, the session's agenda decides.
  await db.query(`update rituals set settings = settings || '{"names":false}' where id = $1`, [collect]);
  const gaps = await rid(db, w, 'Check for gaps');
  const lone = await opens(db, w, a, { ritual: 'Check for gaps', blocks: [{ ritual_id: gaps }, { ritual_id: collect }] });
  await call(db, a, 'board_add', lone.board, 'lone');
  assert.equal((await view(db, a, lone.board)).notes[0].by, a, 'your own is yours');
  assert.equal(await helpers(db).val(`select named from board_notes where body = 'lone'`), false);
});

test('the migration turns Practice on once, and leaves the rhythm emails alone', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const { one } = helpers(db);
  const w = await makeOrg(db, 'Vail Daily');
  await db.query('update organizations set rhythms_enabled = false, rhythm_emails_enabled = false where id = $1', [w.org]);
  const org = () => one('select rhythms_enabled r, rhythm_emails_enabled e from organizations where id = $1', [w.org]);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  assert.deepEqual(await org(), { r: true, e: false });
  await db.query('update organizations set rhythms_enabled = false where id = $1', [w.org]);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  assert.deepEqual(await org(), { r: false, e: false });
});
