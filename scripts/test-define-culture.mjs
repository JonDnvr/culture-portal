// R11.13 part 1: Define your culture and the Workshop board. Needs PGlite,
// like test-library.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';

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
const packOn = async (db, w) => (await call(db, w.user, 'rollout_status', w.org)).packages.find((p) => p.key === 'define_culture').on;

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
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'Workshop');
  await on(db, w, ['define_culture']);
  const [a, b, c] = [await member(db, w.org, 'member'), await member(db, w.org, 'member'), await member(db, w.org, 'member')];
  return { db, w, a, b, c };
}
const RITUALS = ['What the survey shows', 'From values to behaviors', 'Learn from excellence', 'Behaviors that build trust', 'Us at our best', 'Picture three years out', 'One ritual, one promise'];

test('off for a no-row, an existing-row and a new organization; turning on and off changes nothing else', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const { val, all } = helpers(db);
  const noRow = await makeOrg(db, 'No Row');
  // As an organization from before packages: everything there, and no row.
  await call(db, noRow.user, 'set_rollout', noRow.org, null, null, null);
  await db.query('update organizations set execute_enabled = true where id = $1', [noRow.org]);
  await db.query('update rollouts set stage = 4, addons = $2 where org_id = $1', [noRow.org, ['one_to_ones', 'councils', 'thinking_time']]);
  await db.query('select apply_rollout($1)', [noRow.org]);
  await db.query('delete from rollouts where org_id = $1', [noRow.org]);
  assert.ok((await visible(db, noRow.org)).systems.length >= 10);
  const row = await makeOrg(db, 'Has Row');
  await on(db, row, ['one_to_ones', 'thinking_time']);
  await db.query(`insert into rituals (org_id, name, filter) values ($1, 'Group', 'discussion')`, [noRow.org]);
  const before = await visible(db, noRow.org);

  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  const fresh = await makeOrg(db, 'Fresh');

  for (const w of [noRow, row, fresh]) {
    assert.equal(await packOn(db, w), false, 'off');
    assert.ok(!(await addons(db, w)).includes('define_culture'));
    assert.equal(await val(`select count(*)::int from system_categories where org_id = $1 and seeded_from like 'culture%'`, [w.org]), 0);
    await assert.rejects(call(db, w.user, 'seed_system', w.org, 'culture_gather'), /Define your culture package/);
  }
  assert.deepEqual(await visible(db, noRow.org), before);
  assert.equal(await val('select count(*)::int from rollouts where org_id = $1', [noRow.org]), 0, 'no row is made');

  for (const w of [noRow, row, fresh]) {
    const was = await visible(db, w.org);
    const list = await addons(db, w);
    const preview = await call(db, w.user, 'rollout_preview', w.org, null, [...list, 'define_culture']);
    assert.deepEqual(preview.hidden_systems, []);
    assert.deepEqual(preview.hidden_rituals, []);
    await on(db, w, [...list, 'define_culture']);
    assert.equal(await packOn(db, w), true);
    const now = await visible(db, w.org);
    assert.deepEqual(now.systems.filter((s) => !['Gather', 'Refine'].includes(s.name)), was.systems);
    assert.ok(RITUALS.every((n) => now.rituals.some((r) => r.name === n)));
    assert.deepEqual(await all(`select name from system_categories where org_id = $1 and seeded_from like 'culture%' and not archived order by 1`, [w.org]), [{ name: 'Gather' }, { name: 'Refine' }]);
    await on(db, w, list);
    assert.deepEqual(await visible(db, w.org), was, 'off again leaves it as it was');
    await on(db, w, [...list, 'define_culture']);
    assert.deepEqual(await visible(db, w.org), now, 'and on again brings it back');
  }
  // The org's own "Group" ritual is not taken for the workshop one.
  assert.equal(await val(`select count(*)::int from rituals where org_id = $1 and name = 'Group'`, [noRow.org]), 2);
  // The agendas add up as designed.
  const minutes = (k) => val(`select sum(coalesce(rs.minutes, r.minutes))::int from ritual_systems rs join system_categories s on s.id = rs.system_category_id join rituals r on r.id = rs.ritual_id where s.org_id = $1 and s.seeded_from = $2 and rs.part = 'meeting'`, [fresh.org, k]);
  assert.equal(await minutes('culture_gather'), 102);
  assert.equal(await minutes('culture_refine'), 110);
});

test('pre-work is private until the session starts, and becomes notes once', { skip }, async () => {
  const { db, w, a, b, c } = await setup();
  const { val, all } = helpers(db);
  await call(db, a, 'prework_save', w.org, 0, 'Says the hard thing early\n\n- Asks first\n');
  await call(db, a, 'prework_save', w.org, 2, 'Kept a promise');
  await call(db, b, 'prework_save', w.org, 0, 'Shows up');
  assert.equal(await call(db, b, 'prework_count', w.org), 2);
  for (const who of [b, w.user]) {
    assert.equal((await as(db, who, () => db.query('select * from board_prework where user_id = $1', [a]))).rows.length, 0, 'only the author reads it');
  }
  await assert.rejects(as(db, w.user, () => db.query('select * from board_notes')), /permission denied/);

  const { it, board } = await session(db, w, [w.user, a, b]);
  await call(db, a, 'board_join', it);
  await call(db, b, 'board_join', it);
  let v = await view(db, w.user, board);
  assert.deepEqual(v.notes.map((n) => n.body).sort(), ['Asks first', 'Kept a promise', 'Says the hard thing early', 'Shows up']);
  assert.equal(v.cards.length, 4);
  // Two at once: both calls take their turn on the board, and nothing doubles.
  await call(db, a, 'prework_save', w.org, 1, 'Late thought');
  await Promise.all([db.query('select board_take_prework($1)', [board]), db.query('select board_take_prework($1)', [board])]);
  assert.equal(await val(`select count(*)::int from board_notes where board_id = $1`, [board]), 5);
  assert.equal((await all('select * from board_prework where not boarded')).length, 0);
});

test('the gap question: nothing under three answers, then no names and no order that tells', { skip }, async () => {
  const { db, w, a, b, c } = await setup();
  const { val } = helpers(db);
  await call(db, a, 'prework_save', w.org, 4, 'We say candor, we stay quiet');
  await call(db, b, 'prework_save', w.org, 4, 'Dates slip');
  assert.equal(await call(db, w.user, 'gap_answers', w.org), null);
  await assert.rejects(call(db, a, 'gap_answers', w.org), /Only leaders/);
  assert.equal((await as(db, w.user, () => db.query('select * from board_gaps'))).rows.length, 0, 'raw rows are their author’s alone');
  await call(db, c, 'prework_save', w.org, 4, 'Customers last');
  const got = await call(db, w.user, 'gap_answers', w.org);
  assert.equal(got.length, 3);
  const cols = (await db.query(`select column_name from information_schema.columns where table_name = 'board_gaps' order by 1`)).rows.map((r) => r.column_name);
  assert.deepEqual(cols, ['board_id', 'body', 'org_id', 'user_id'], 'no id and no time');
  // Making the board keeps them, and none of them lands on it.
  const { board } = await session(db, w, [w.user]);
  assert.equal((await call(db, w.user, 'gap_answers', w.org)).length, 3);
  assert.equal(await val('select count(*)::int from board_notes where board_id = $1', [board]), 0);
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
  await assert.rejects(call(db, other.user, 'gap_answers', w.org), /Only leaders/);
  await assert.rejects(call(db, other.user, 'prework_save', w.org, 0, 'x'), /Not a member/);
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
  await assert.rejects(call(db, a, 'board_move', board, [notes[1]], cards[0]), /cards stay put/);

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
  await call(db, a, 'board_undo', board);
  const t = await totals();
  assert.equal(Object.values(t).reduce((n, [v]) => n + v, 0), 5);
  assert.deepEqual(t[await card(notes[0])], [3, 2]);
  assert.deepEqual(t[await card(notes[1])], [2, 2]);
  // Taking the note that carries a group's votes out leaves them on the group.
  await call(db, a, 'board_move', board, [notes[1]], cards[0]);
  await call(db, a, 'board_move', board, [notes[0]], null);
  assert.deepEqual((await totals())[await card(notes[1])], [5, 3]);
});

test('fewer than three voters shows no counts; everyone done closes the vote', { skip }, async () => {
  const { db, w, a, b, c, board, cards } = await voting();
  await call(db, w.user, 'board_vote_set', board, 'open', 3);
  await call(db, a, 'board_vote', board, cards[0], 1);
  await call(db, w.user, 'board_vote_set', board, 'close', null);
  assert.deepEqual((await as(db, w.user, () => db.query('select * from board_totals($1)', [board]))).rows, []);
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
  const sorted = Object.fromEntries(notes.map((n, i) => [n, i < 4 ? 'Connection' : i === 4 ? 'Craft' : 'nonsense']));
  await call(db, a, 'board_sort', board, JSON.stringify(sorted));
  let v = await view(db, w.user, board);
  assert.equal(v.notes.filter((n) => n.category).length, 5);
  assert.deepEqual(v.board.thin, ['Character', 'Cause', 'Change', 'Cheer']);
  await call(db, a, 'board_add', board, 'more', null, 'Cheer');
  await call(db, a, 'board_count', board, false);
  v = await view(db, w.user, board);
  assert.ok(v.board.thin.includes('Cheer'), 'a card stays while people add');
});

test('drafts and values are made once', { skip }, async () => {
  const { db, w, a, b, c, board, cards } = await voting();
  const { val } = helpers(db);
  for (const id of cards.slice(0, 3)) await call(db, a, 'board_choose', board, id, 'in');
  await assert.rejects(call(db, a, 'board_drafts', board), /Only whoever leads/);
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
  await assert.rejects(call(db, a, 'prework_save', w.org, 0, 'x'), /is off/);
});
