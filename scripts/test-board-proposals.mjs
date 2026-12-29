// R11.13b: ideas between Idea boards and proposals, and the first-time confirm.
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile, keepSteps, BEFORE_STEPS } from './db-chain.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-01-26-r11.13b-board-proposals.sql';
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

test('the first time an add-on is turned on, the confirm lists what it will make, and makes nothing', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val, all } = helpers(db);
  const w = await makeOrg(db, 'First Time');
  await offer(db, w);
  const count = () => val(`select (select count(*) from system_categories where org_id = $1) + 1000 * (select count(*) from rituals where org_id = $1)
    + 1000000 * (select count(*) from ritual_systems x join rituals r on r.id = x.ritual_id where r.org_id = $1) + 0`, [w.org]);
  const before = [await count(), await addons(db, w)];
  const p = await call(db, w.user, 'rollout_preview', w.org, null, ['define_culture']);
  assert.deepEqual(p.systems.map((s) => s.name), ['Gather', 'Refine', 'Launch your culture', 'Culture refresh']);
  assert.ok(p.systems.every((s) => s.id === null && s.key));
  assert.ok(p.new.includes('Brainstorm') && p.new.includes('Turn values into behaviors'));
  assert.deepEqual([await count(), await addons(db, w)], before, 'nothing was made');
  await on(db, w, ['define_culture']);
  const made = await all(`select name from system_categories where org_id = $1 and seeded_from in ('brainstorm', 'culture_gather', 'culture_refine', 'culture_launch', 'culture_refresh') order by name`, [w.org]);
  assert.deepEqual(made.map((s) => s.name), ['Culture refresh', 'Gather', 'Launch your culture', 'Refine']);
  const rituals = (await all('select name from rituals where org_id = $1', [w.org])).map((r) => r.name);
  assert.ok(p.new.every((n) => rituals.includes(n)), 'every ritual listed is now there');
});

/* ------------------------------------------------------- boards and proposals */

async function world(culture = false) {
  const db = await replay(PGlite, repo, BEFORE_STEPS);
  const w = await makeOrg(db, 'Ideas');
  await db.query('update organizations set execute_enabled = true where id = $1', [w.org]);
  await offer(db, w);
  await on(db, w, culture ? ['define_culture'] : ['brainstorm']);
  await keepSteps(db, repo);
  const [a, b, c, d] = [await member(db, w.org, 'member'), await member(db, w.org, 'member'), await member(db, w.org, 'member'), await member(db, w.org, 'member')];
  return { db, w, a, b, c, d, ...helpers(db) };
}
const sid = (db, w, key) => helpers(db).val('select id from system_categories where org_id = $1 and seeded_from = $2', [w.org, key]);
/** A live session of a system, everyone in it, and its board. */
async function live(t, people, about = null, key = 'brainstorm', extra = {}) {
  const { db, w, val } = t;
  const it = await val(`insert into iterations (org_id, system_category_id, held_at, started_at, status, is_draft, recorded_by, run_by, recorded_by_name, live_blocks, brainstorm_kind, brainstorm_id, team_id)
    values ($1, $2, now(), now(), 'live', false, $3, $3, 'x', '[]', $4, $5, $6) returning id`, [w.org, await sid(db, w, key), extra.by ?? w.user, about?.kind ?? null, about?.id ?? null, extra.team ?? null]);
  for (const u of people) await db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [it, u]);
  return { it, board: await call(db, extra.by ?? w.user, 'board_join', it) };
}
const RECORDS = {
  item: `insert into items (org_id, kind, title, level) values ($1, 'issue', 'Late handoffs', 'org') returning id`,
  theme: `insert into themes (org_id, title) values ($1, 'Simpler') returning id`,
  measure: `insert into measures (org_id, name) values ($1, 'Calls returned') returning id`,
  behavior: `insert into behaviors (org_id, number, title, description) values ($1, 901, 'Say it early', '') returning id`,
  ritual: `insert into rituals (org_id, name) values ($1, 'Morning huddle') returning id`,
  system: `insert into system_categories (org_id, name) values ($1, 'Onboarding') returning id`,
  rhythm: `insert into rhythms (org_id, name, system_category_id, audience) select $1, 'Weekly', id, 'org' from system_categories where org_id = $1 limit 1 returning id`,
  value: `insert into values_ (org_id, name) values ($1, 'Candor') returning id`
};
const record = async (t, kind) => ({ kind, id: await t.val(RECORDS[kind], [t.w.org]) });
const propose = (t, user, r, body) => as(t.db, user, async () => (await t.db.query(
  `insert into proposals (org_id, kind, record_id, type, body) values ($1, $2, $3, $4, $5) returning id`,
  [t.w.org, r.kind, r.id, ['item', 'theme', 'measure'].includes(r.kind) ? 'solution' : 'change', body])).rows[0].id);
const add = (t, user, board, body) => call(t.db, user, 'board_add', board, body);
const cardOf = (t, note) => t.val('select card_id from board_notes where id = $1', [note]);
const choose = async (t, board, ...cards) => { for (const c of cards) await call(t.db, t.w.user, 'board_choose', board, c, 'in'); };
const send = (t, user, board, cards, r = null, newValue = false) => call(t.db, user, 'board_send', board, cards, r?.kind ?? null, r?.id ?? null, newValue);
const proposalsOn = (t, r) => t.all('select id, user_id, via, body, board_card_id from proposals where record_id = $1 order by created_at, body', [r.id]);
const history = (t, r) => r.kind === 'item'
  ? t.all(`select from_val, to_val from item_events where item_id = $1 and kind = 'brainstormed'`, [r.id])
  : t.all(`select from_val, to_val from record_events where record_id = $1 and field = 'brainstormed'`, [r.id]);
const cardsOn = (t, board) => t.all('select n.id note, n.card_id card, n.body, n.named, n.proposal_id from board_notes n where n.board_id = $1 order by n.seq', [board]);

test('each kind of record: its open proposals become cards, and chosen cards go back to it', { skip }, async () => {
  const t = await world();
  // Systems that are off are view only (R11.23), so these are on.
  await t.db.query('update system_categories set held_by_package = false, archived = false where org_id = $1', [t.w.org]);
  for (const kind of Object.keys(RECORDS)) {
    const r = await record(t, kind);
    const open = await propose(t, t.a, r, `<p>Open idea on ${kind}</p>`);
    const gone = await propose(t, t.b, r, `Withdrawn on ${kind}`);
    await call(t.db, t.b, 'withdraw_proposal', gone);
    const s = await live(t, [t.w.user, t.a, t.b], r);
    const notes = await cardsOn(t, s.board);
    assert.deepEqual(notes.map((n) => [n.body, n.proposal_id]), [[`Open idea on ${kind}`, open]], kind);
    const links = await call(t.db, t.a, 'board_links', s.board);
    assert.equal(links.about.kind, kind);
    assert.deepEqual(links.from, [notes[0].note]);
    const fresh = await cardOf(t, await add(t, t.a, s.board, `New idea on ${kind}`));
    await choose(t, s.board, notes[0].card, fresh);
    assert.deepEqual(await send(t, t.w.user, s.board, [notes[0].card, fresh]), { sent: 1, marked: 1 }, kind);
    assert.deepEqual(await send(t, t.w.user, s.board, [notes[0].card, fresh]), { sent: 0, marked: 0 }, `${kind}: twice adds nothing`);
    const all = await proposalsOn(t, r);
    assert.equal(all.length, 3);
    assert.deepEqual(all.filter((p) => p.board_card_id === fresh).map((p) => [p.user_id, p.via, p.body]), [[t.a, 'portal', `New idea on ${kind}`]]);
    assert.deepEqual(await history(t, r), [{ from_val: null, to_val: `<p>Open idea on ${kind}</p>` }]);
    assert.equal(await t.val('select state from proposals where id = $1', [open]), 'open', 'never chosen or closed from here');
  }
});

test('a proposal goes to a board and comes back; counts show only with three voters; a group marks each', { skip }, async () => {
  const t = await world();
  const r = await record(t, 'ritual');
  const s = await live(t, [t.w.user, t.a, t.b, t.c, t.d]);
  const n1 = await add(t, t.a, s.board, 'Start on time');
  const n2 = await add(t, t.a, s.board, 'End on time');
  const card = await cardOf(t, n1);
  await call(t.db, t.w.user, 'board_move', s.board, [n2], card);
  await choose(t, s.board, card);
  assert.deepEqual(await send(t, t.w.user, s.board, [card], r), { sent: 1, marked: 0 });
  assert.deepEqual((await proposalsOn(t, r)).map((p) => [p.user_id, p.body]), [[t.a, 'Start on time\nEnd on time']]);
  const other = await propose(t, t.b, r, 'Stand up');

  const again = await live(t, [t.w.user, t.a, t.b, t.c, t.d], r);
  const [x, y] = await cardsOn(t, again.board);
  await call(t.db, t.w.user, 'board_move', again.board, [y.note], x.card);
  const votes = async (users, n) => { for (const u of users) await t.db.query(`insert into board_votes (board_id, note_id, user_id, round, n) values ($1, $2, $3, 1, $4) on conflict (note_id, user_id, round) do update set n = excluded.n`, [again.board, x.note, u, n]); };
  await votes([t.a, t.b], 2);
  await t.db.query(`update boards set vote = 'closed' where id = $1`, [again.board]);
  await choose(t, again.board, x.card);
  assert.deepEqual(await send(t, t.w.user, again.board, [x.card], r), { sent: 0, marked: 2 });
  assert.equal((await proposalsOn(t, r)).length, 2);
  assert.ok((await history(t, r)).every((e) => e.from_val === null), 'two voters: no counts');

  const third = await live(t, [t.w.user, t.a, t.b, t.c, t.d], r);
  const [q] = await cardsOn(t, third.board);
  for (const [u, n] of [[t.a, 2], [t.b, 2], [t.c, 1], [t.d, 1]]) await t.db.query('insert into board_votes (board_id, note_id, user_id, round, n) values ($1, $2, $3, 1, $4)', [third.board, q.note, u, n]);
  await t.db.query(`update boards set vote = 'closed' where id = $1`, [third.board]);
  await choose(t, third.board, q.card);
  await send(t, t.w.user, third.board, [q.card], r);
  assert.ok((await history(t, r)).some((e) => e.from_val === '6 votes from 4 people'));
  assert.ok(other);
});

test('hidden names are nowhere a member can read them', { skip }, async () => {
  const t = await world();
  await t.db.query(`update rituals set settings = settings || '{"names": false}' where org_id = $1 and name = 'Collect ideas'`, [t.w.org]);
  const r = await record(t, 'system');
  const pid = await propose(t, t.d, r, 'Public one');
  await t.db.query('delete from record_follows where record_id = $1', [r.id]);
  await t.db.query(`insert into record_follows (org_id, kind, record_id, user_id) values ($1, 'system', $2, $3)`, [t.w.org, r.id, t.c]);
  await t.db.query('delete from notifications');
  const s = await live(t, [t.w.user, t.a, t.b, t.c], r);
  const [from] = await cardsOn(t, s.board);
  assert.equal(from.named, false, 'a proposal shows no name on a names-hidden board');
  const note = await add(t, t.a, s.board, 'Secret idea');
  const card = await cardOf(t, note);
  await choose(t, s.board, card);
  await send(t, t.w.user, s.board, [card], r);
  const sent = (await proposalsOn(t, r)).find((p) => p.board_card_id === card);
  assert.deepEqual([sent.user_id, sent.via], [t.w.user, 'brainstorm']);
  for (const [sql, args] of [
    ['select * from proposals where record_id = $1', [r.id]], ['select * from record_events where record_id = $1', [r.id]],
    ['select * from record_follows where record_id = $1', [r.id]], ['select * from notifications', []], ['select * from board_sends', []]
  ]) assert.ok(!JSON.stringify(await t.all(sql, args)).includes(t.a), sql);
  for (const u of [t.b, t.w.user]) {
    const view = await call(t.db, u, 'board_view', s.board);
    assert.ok(!view.notes.some((n) => n.by === t.a || n.by === t.d));
    const links = JSON.stringify(await call(t.db, u, 'board_links', s.board));
    assert.ok(![t.a, t.d, pid].some((x) => links.includes(x)), 'no link to the proposal or a person');
    await assert.rejects(as(t.db, u, () => t.db.query('select * from board_notes')), /permission|denied/i, undefined).catch(async () => {
      assert.equal((await as(t.db, u, () => t.db.query('select * from board_notes'))).rows.length, 0);
    });
    assert.equal((await as(t.db, u, () => t.db.query(`select * from board_sends`)).catch(() => ({ rows: [] }))).rows.length, 0);
  }
});

test('one notice for a batch, only the leader sends, and a board you cannot see stays shut', { skip }, async () => {
  const t = await world();
  const r = await record(t, 'theme');
  await t.db.query(`insert into record_follows (org_id, kind, record_id, user_id) values ($1, 'theme', $2, $3)`, [t.w.org, r.id, t.c]);
  const s = await live(t, [t.w.user, t.a, t.b]);
  const cards = [];
  for (const x of ['One', 'Two', 'Three']) cards.push(await cardOf(t, await add(t, t.a, s.board, x)));
  await choose(t, s.board, ...cards);
  await assert.rejects(send(t, t.a, s.board, cards, r), /whoever leads/);
  await assert.rejects(send(t, t.d, s.board, cards, r), /whoever leads|can't|cannot/i, 'not invited');
  await assert.rejects(call(t.db, t.d, 'board_links', s.board), /can't open/);
  await assert.rejects(call(t.db, null, 'board_send', s.board, cards, r.kind, r.id, false), /permission/);
  await t.db.query('delete from notifications');
  assert.deepEqual(await send(t, t.w.user, s.board, cards, r), { sent: 3, marked: 0 });
  const notes = await t.all('select user_id, text from notifications order by user_id');
  assert.deepEqual(notes.filter((n) => n.user_id === t.c).map((n) => n.text), ['3 proposals from a brainstorm']);
  assert.ok(notes.every((n) => n.user_id !== t.w.user) && new Set(notes.map((n) => n.user_id)).size === notes.length);

  // A one-to-one: a champion who is not one of the two cannot send from it.
  const boss = await member(t.db, t.w.org, 'admin');
  const pair = await live(t, [t.a, t.b], null, 'brainstorm', { by: t.a });
  await t.db.query('update iterations set rhythm_id = (select id from rhythms where org_id = $1 limit 1) where id = $2', [t.w.org, pair.it]);
  await assert.rejects(send(t, boss, pair.board, [], r), /whoever leads|can't open/);
});

test('a client cannot forge a board link, send to a closed record, or use Brainstorm when off', { skip }, async () => {
  const t = await world();
  const r = await record(t, 'item');
  const forged = await as(t.db, t.a, async () => (await t.db.query(
    `insert into proposals (org_id, kind, record_id, type, body, via, board_card_id) values ($1, 'item', $2, 'solution', 'x', 'brainstorm', gen_random_uuid()) returning via, board_card_id`, [t.w.org, r.id])).rows[0]);
  assert.deepEqual(forged, { via: 'portal', board_card_id: null });
  const s = await live(t, [t.w.user, t.a]);
  const card = await cardOf(t, await add(t, t.a, s.board, 'Later'));
  await choose(t, s.board, card);
  await t.db.query(`update items set state = 'solved' where id = $1`, [r.id]);
  await assert.rejects(send(t, t.w.user, s.board, [card], r), /doesn't take proposals/);
  await assert.rejects(live(t, [t.w.user], r), /doesn't take proposals/);
  await on(t.db, t.w, []);
  await assert.rejects(send(t, t.w.user, s.board, [card], await record(t, 'theme')), /Brainstorm is off/);
  await assert.rejects(live(t, [t.w.user], await record(t, 'value')), /Brainstorm is off|violates|not-null/);
});

test('an item only some can see: its proposals stay off the board, and others cannot send to it', { skip }, async () => {
  const t = await world();
  const r = await record(t, 'item');
  await propose(t, t.a, r, 'For a few');
  await t.db.query(`update items set level = 'person', owner_id = $2 where id = $1`, [r.id, t.a]);
  const s = await live(t, [t.w.user, t.a, t.b], r, 'brainstorm', { by: t.a });
  assert.deepEqual(await cardsOn(t, s.board), []);
  assert.equal((await call(t.db, t.b, 'board_links', s.board)).about, null);
});

test('a culture board brings in behavior and value proposals, and sends to nothing else', { skip }, async () => {
  const t = await world(true);
  const [beh, val_, theme] = [await record(t, 'behavior'), await record(t, 'value'), await record(t, 'theme')];
  const p1 = await propose(t, t.a, beh, 'Say it sooner');
  await propose(t, t.b, val_, 'Candor, kindly');
  await propose(t, t.b, theme, 'Not for this board');
  const s = await live(t, [t.w.user, t.a, t.b], null, 'culture_gather');
  await assert.rejects(call(t.db, t.a, 'board_bring_proposals', s.board), /whoever leads/);
  assert.equal(await call(t.db, t.w.user, 'board_bring_proposals', s.board), 2);
  assert.equal(await call(t.db, t.w.user, 'board_bring_proposals', s.board), 0, 'once each');
  const came = (await cardsOn(t, s.board)).find((n) => n.proposal_id === p1);
  const fresh = await cardOf(t, await add(t, t.a, s.board, 'Show your work'));
  await choose(t, s.board, came.card, fresh);
  await assert.rejects(send(t, t.w.user, s.board, [fresh], theme), /behaviors and values only/);
  assert.deepEqual(await send(t, t.w.user, s.board, [came.card, fresh], beh), { sent: 1, marked: 1 });
  assert.deepEqual(await send(t, t.w.user, s.board, [fresh], val_), { sent: 1, marked: 0 });
  assert.deepEqual(await send(t, t.w.user, s.board, [fresh], null, true), { sent: 1, marked: 0 });
  assert.deepEqual((await t.all('select type from proposals where board_card_id = $1 order by type', [fresh])).map((p) => p.type), ['change', 'change', 'new_value']);
});

test('a note with no author comes off only for whoever leads, and is nobody\u2019s own', { skip }, async () => {
  const t = await world();
  const s = await live(t, [t.w.user, t.a]);
  const note = await add(t, t.a, s.board, 'From Miles');
  await t.db.query('update board_notes set by_user = null where id = $1', [note]);
  assert.equal((await call(t.db, t.a, 'board_view', s.board)).notes[0].mine, false);
  await assert.rejects(call(t.db, t.a, 'board_remove', s.board, note), /Only your own note/);
  await call(t.db, t.w.user, 'board_remove', s.board, note);
  assert.deepEqual(await cardsOn(t, s.board), []);
  await assert.rejects(call(t.db, null, 'board_remove', s.board, note), /permission/);
  await assert.rejects(call(t.db, null, 'board_view', s.board), /permission/);
});

test('a typed card title is not put under the author\u2019s name', { skip }, async () => {
  const t = await world();
  const r = await record(t, 'system');
  const s = await live(t, [t.w.user, t.a]);
  const two = async (x, y, title) => {
    const n = await add(t, t.a, s.board, x);
    const card = await cardOf(t, n);
    await call(t.db, t.w.user, 'board_move', s.board, [await add(t, t.a, s.board, y)], card);
    await t.db.query('update board_cards set title = $2 where id = $1', [card, title]);
    return card;
  };
  const typed = await two('Pair up', 'Share notes', 'Words someone else typed');
  const own = await two('Start early', 'Finish early', '  Finish early ');
  const blank = await two('Ask first', 'Ask again', '   ');
  await choose(t, s.board, typed, own, blank);
  await send(t, t.w.user, s.board, [typed, own, blank], r);
  const by = Object.fromEntries((await proposalsOn(t, r)).map((p) => [p.board_card_id, [p.user_id, p.via]]));
  assert.deepEqual(by[typed], [t.w.user, 'brainstorm']);
  assert.deepEqual(by[own], [t.a, 'portal']);
  assert.deepEqual(by[blank], [t.a, 'portal']);
});

test('the migration runs twice', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
});
