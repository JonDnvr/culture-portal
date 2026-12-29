// R11.26: Brainstorm is one ritual. Its five steps, single-idea categories, votes that add up, the recap,
// the move of old Brainstorm systems, and the unused "Meetings" systems.
//   PGLITE=<path to its dist/index.js> node --test scripts/test-brainstorm.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-14-r11.26-brainstorm.sql';
const MEET = '2027-02-15-r11.26-meetings.sql';
const file = (n) => join(repo, 'supabase', 'migrations', n);
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user ?? '']);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const call = (db, user, fn, ...args) => as(db, user, async () =>
  (await db.query(`select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args)).rows[0]?.v);

const tools = (db) => {
  const all = async (sql, args) => (await db.query(sql, args)).rows;
  const val = async (sql, args) => Object.values((await all(sql, args))[0] ?? { v: null })[0];
  return { db, all, val };
};

async function world(db) {
  const t = tools(db);
  const org = await t.val(`insert into organizations (slug, name, execute_enabled, plan, paid_through) values ($1, $1, true, 'unlimited', current_date + 30) returning id`, ['org' + Math.random().toString(36).slice(2, 8)]);
  const member = async (role) => {
    const email = `${role}${Math.random().toString(36).slice(2, 8)}@x.test`;
    const u = await t.val('insert into auth.users (email) values ($1) returning id', [email]);
    await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3, $5, $4)', [org, u, role, email, role]);
    return u;
  };
  const lead = await member('champion');
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  await db.query('select seed_r9_systems($1)', [org]);
  await db.query(`insert into rollouts (org_id, stage, addons, not_offered) values ($1, 4, array(select key from packages where kind = 'addon' and not starts_off), '{}')
    on conflict (org_id) do update set not_offered = '{}'`, [org]);
  await call(db, lead, 'set_rollout', org, null, ['brainstorm'], null);
  const w = { ...t, org, lead, a: await member('member'), b: await member('member') };
  w.ritual = await t.val(`select id from rituals where org_id = $1 and library_key = 'brainstorm'`, [org]);
  return w;
}

/** A live session of the ritual alone (or of a system), with everyone in it, and its board. */
async function start(w, { ritual = w.ritual, system = null, status = 'live', about = null } = {}) {
  const blocks = JSON.stringify(ritual ? [{ ritual_id: ritual, min: 60 }] : []);
  const it = await w.val(`insert into iterations (org_id, system_category_id, ritual_id, held_at, started_at, status, is_draft, recorded_by, run_by, recorded_by_name, live_blocks, brainstorm_kind, brainstorm_id${status === 'open' ? ', async_until' : ''})
    values ($1, $2, $3, now(), now(), $4, false, $5, $5, 'x', $6, $7, $8${status === 'open' ? ", now() + interval '2 days'" : ''}) returning id`,
  [w.org, system, system ? null : ritual, status, w.lead, blocks, about?.kind ?? null, about?.id ?? null]);
  for (const u of [w.lead, w.a, w.b]) await w.db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [it, u]);
  return { it, board: await call(w.db, w.lead, 'board_join', it) };
}
const view = (w, b, u = w.lead) => call(w.db, u, 'board_view', b, null);
const cardOf = (w, note) => w.val('select card_id from board_notes where id = $1', [note]);
const votes = async (w, b) => Object.fromEntries((await w.all('select card_id, votes, people from board_tally($1)', [b])).map((r) => [r.card_id, [Number(r.votes), Number(r.people)]]));

test('the ritual alone, with no system, from start to end', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  assert.ok(w.ritual, 'the package brings the ritual');
  assert.equal(Number(await w.val(`select count(*) from system_categories where org_id = $1 and (seeded_from = 'brainstorm' or name ilike 'brainstorm%')`, [w.org])), 0);
  const issue = await w.val(`insert into items (org_id, kind, title, level) values ($1, 'issue', 'Late handoffs', 'org') returning id`, [w.org]);
  const { it, board } = await start(w, { about: { kind: 'item', id: issue } });
  assert.equal((await view(w, board)).board.step, 'write');

  // Write Ideas: private until the group moves on.
  const form = await call(db, w.a, 'prework_form', w.org, null, w.ritual);
  await call(db, w.a, 'prework_save', w.org, null, w.ritual, form.asked ?? w.ritual, 0, 'Shared calendar\nOne owner each');
  await call(db, w.lead, 'board_join', it);
  assert.equal((await view(w, board)).notes.length, 0);
  await assert.rejects(call(db, w.a, 'board_step', board, 'share'), /leads/);
  await call(db, w.lead, 'board_step', board, 'share');
  let v = await view(w, board);
  assert.deepEqual(v.notes.map((n) => n.body), ['Shared calendar', 'One owner each']);

  const third = await call(db, w.b, 'board_add', board, 'Friday check');
  await call(db, w.b, 'board_rename', board, third, 'Friday review');
  await assert.rejects(call(db, w.a, 'board_rename', board, third, 'Mine now'), /renames/);

  // Group Ideas: one idea is enough for a category.
  await call(db, w.lead, 'board_step', board, 'group');
  const [n1, n2] = v.notes.map((n) => n.id);
  const solo = await call(db, w.a, 'board_group', board, [third], 'Rhythm');
  v = await view(w, board);
  assert.deepEqual([v.cards.find((c) => c.id === solo).group, v.cards.find((c) => c.id === solo).title], [true, 'Rhythm']);
  await call(db, w.a, 'board_undo', board, v.moves[0].id);
  assert.equal((await view(w, board)).cards.find((c) => c.id === solo).group, false);
  await call(db, w.a, 'board_group', board, [third], 'Rhythm');

  // Vote on Ideas, with an idea added while the vote is open.
  await call(db, w.lead, 'board_step', board, 'vote');
  await call(db, w.lead, 'board_vote_set', board, 'open', 3);
  const late = await call(db, w.a, 'board_add', board, 'Added during the vote');
  const [c1, c2, c3, c4] = [await cardOf(w, n1), await cardOf(w, n2), solo, await cardOf(w, late)];
  const vote = async (u, c, n) => { for (let k = 0; k < n; k++) await call(db, u, 'board_vote', board, c, 1); };
  await vote(w.a, c1, 2); await vote(w.a, c2, 1); await vote(w.b, c2, 1); await vote(w.b, c3, 2); await vote(w.lead, c4, 1);
  await assert.rejects(call(db, w.a, 'board_move', board, [n2], c1), /Voting is open/);

  // Back to Group Ideas: the vote pauses and keeps its votes.
  await call(db, w.lead, 'board_step', board, 'group');
  v = await view(w, board);
  assert.equal(v.board.vote, 'paused');
  const before = await votes(w, board);
  await call(db, w.lead, 'board_move', board, [n2], c1);
  assert.deepEqual((await votes(w, board))[c1], [4, 2], 'votes add up, and each person counts once');
  await call(db, w.lead, 'board_undo', board, (await view(w, board)).moves[0].id);
  const after = await votes(w, board);
  const back = await cardOf(w, n2);
  assert.deepEqual([after[c1], after[back]], [before[c1], before[c2]], 'undo puts the votes back');
  await call(db, w.lead, 'board_move', board, [n2], c1);

  // Close, reopen, close.
  await call(db, w.lead, 'board_vote_set', board, 'open');
  await call(db, w.lead, 'board_vote_set', board, 'close');
  await assert.rejects(call(db, w.a, 'board_vote_set', board, 'reopen'), /./);
  await call(db, w.lead, 'board_vote_set', board, 'reopen');
  assert.equal((await view(w, board)).board.vote, 'open');
  assert.deepEqual((await votes(w, board))[c1], [4, 2], 'kept through reopening');
  await call(db, w.a, 'board_vote', board, c1, -1);
  await call(db, w.lead, 'board_vote_set', board, 'close');

  // Choose Ideas and the recap: most votes first, counts shown with few voters.
  await call(db, w.lead, 'board_step', board, 'choose');
  await call(db, w.lead, 'board_choose', board, c1, 'in');
  await call(db, w.lead, 'board_choose', board, c3, 'talk');
  await call(db, w.lead, 'board_choose', board, c4, 'no');
  let r = await call(db, w.a, 'board_recap', it);
  assert.deepEqual(r.cards.map((c) => [c.id, c.votes, c.state]), [[c1, 3, 'in'], [c3, 2, 'talk'], [c4, 1, 'no']]);
  assert.deepEqual(r.cards[0].notes, ['Shared calendar', 'One owner each']);
  assert.equal(r.about.name, 'Late handoffs');
  assert.ok(!JSON.stringify(r).includes(w.a), 'totals only, never who voted');

  // Sent once: any group, and never twice to one record.
  const send = () => call(db, w.lead, 'board_send', board, [c1, c3, c4], 'item', issue, false);
  assert.deepEqual(await send(), { sent: 3, marked: 0 });
  assert.deepEqual(await send(), { sent: 0, marked: 0 });
  const body = await w.val('select body from proposals where board_card_id = $1', [c1]);
  assert.match(body, /One owner each/);

  // The finished session still lists and sends.
  await db.query(`update iterations set status = 'closed', ended_at = now() where id = $1`, [it]);
  r = await call(db, w.a, 'board_recap', it);
  assert.equal(r.cards.length, 3);
  assert.equal(r.sent.length, 3);
  assert.deepEqual(await send(), { sent: 0, marked: 0 });
});

test('in a system agenda, on their own time, and where the package is off', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const sys = await w.val(`insert into system_categories (org_id, name) values ($1, 'Offsite') returning id`, [w.org]);
  await db.query(`insert into ritual_systems (ritual_id, system_category_id, part, position) values ($1, $2, 'meeting', 0)`, [w.ritual, sys]);
  const s = await start(w, { system: sys });
  assert.equal((await view(w, s.board)).board.step, 'write');
  await db.query(`update iterations set status = 'closed', ended_at = now() where id = $1`, [s.it]);

  // Async: ideas go straight to the board.
  const asy = await start(w, { status: 'open' });
  assert.equal((await view(w, asy.board)).board.step, 'share');
  await call(db, w.a, 'board_add', asy.board, 'On my own time');

  // Off: nothing new, and what was made stays readable.
  await call(db, w.lead, 'set_rollout', w.org, null, [], null);
  await assert.rejects(call(db, w.a, 'board_add', asy.board, 'More'), /./);
  await assert.rejects(start(w), /./);
  assert.ok((await call(db, w.a, 'board_recap', asy.it)).cards.length);
  await call(db, w.lead, 'set_rollout', w.org, null, ['brainstorm'], null);
  await call(db, w.a, 'board_add', asy.board, 'Back again');
});

/* ------------------------------------------------- what is already there */

async function old() {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const w = await world(db);
  const sys = await w.val(`select id from system_categories where org_id = $1 and seeded_from = 'brainstorm'`, [w.org]);
  const collect = await w.val(`select x.id from rituals x join ritual_systems y on y.ritual_id = x.id where y.system_category_id = $1 and x.settings ->> 'step' = 'collect'`, [sys]);
  await db.query(`update rituals set settings = jsonb_set(settings, '{questions}', '[{"question":"Our own question?"}]'), practice = 'Our own words.' where id = $1`, [collect]);
  const it = await w.val(`insert into iterations (org_id, system_category_id, held_at, started_at, status, is_draft, recorded_by, run_by, recorded_by_name, live_blocks)
    values ($1, $2, now(), now(), 'live', false, $3, $3, 'x', (select jsonb_agg(jsonb_build_object('ritual_id', ritual_id, 'min', 10) order by position) from ritual_systems where system_category_id = $2 and part = 'meeting')) returning id`, [w.org, sys, w.lead]);
  for (const u of [w.lead, w.a, w.b]) await db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [it, u]);
  const board = await call(db, w.lead, 'board_join', it);
  const note = await call(db, w.a, 'board_add', board, 'Kept idea', collect, 0);
  await call(db, w.lead, 'board_vote_set', board, 'open', 3);
  await call(db, w.a, 'board_vote', board, await cardOf(w, note), 1);
  return { w, db, sys, collect, it, board, note };
}
const moved = async (db) => { await applyFile(db, file(NAME)); await applyFile(db, file(MEET)); await applyFile(db, file(NAME)); await applyFile(db, file(MEET)); };

test('an old Brainstorm system moves onto the ritual with nothing lost, run twice', { skip }, async () => {
  const { w, db, sys, collect, it, board, note } = await old();
  await moved(db);
  const rid = await w.val(`select id from rituals where org_id = $1 and library_key = 'brainstorm'`, [w.org]);
  assert.equal(Number(await w.val('select count(*) from system_categories where id = $1', [sys])), 0);
  const i = (await w.all('select ritual_id, system_category_id, live_blocks from iterations where id = $1', [it]))[0];
  assert.deepEqual([i.ritual_id, i.system_category_id], [rid, null]);
  assert.equal(i.live_blocks.filter((k) => k.ritual_id === rid).length, 1);
  const n = (await w.all('select ritual_id, body from board_notes where id = $1', [note]))[0];
  assert.deepEqual([n.ritual_id, n.body], [rid, 'Kept idea']);
  assert.equal(Number(await w.val('select sum(n) from board_votes where note_id = $1', [note])), 1);
  const x = (await w.all('select settings, practice from rituals where id = $1', [rid]))[0];
  assert.equal(x.settings.questions[0].question, 'Our own question?');
  assert.match(x.practice, /Our notes for Share Ideas:\*\*\nOur own words\./);
  assert.equal(Number(await w.val('select count(*) from rituals where id = $1', [collect])), 0);
  assert.equal(Number(await w.val(`select count(*) from rituals where org_id = $1 and library_key = 'brainstorm'`, [w.org])), 1);
  const v = await view(w, board);
  assert.equal(v.board.step, 'vote');
  assert.equal(v.notes.length, 1);
  assert.equal((await call(db, w.a, 'board_recap', it)).cards.length, 1);
});

test('a system with a rhythm stays as an ordinary one that runs the ritual', { skip }, async () => {
  const { w, db, sys, it } = await old();
  await db.query(`insert into rhythms (org_id, name, system_category_id, audience) values ($1, 'Monthly ideas', $2, 'org')`, [w.org, sys]);
  await moved(db);
  const s = (await w.all('select name, seeded_from, held_by_package, archived from system_categories where id = $1', [sys]))[0];
  assert.deepEqual(s, { name: 'Brainstorm session', seeded_from: null, held_by_package: false, archived: false });
  const rid = await w.val(`select id from rituals where org_id = $1 and library_key = 'brainstorm'`, [w.org]);
  const agenda = await w.all(`select ritual_id from ritual_systems where system_category_id = $1 and part = 'meeting'`, [sys]);
  assert.ok(agenda.some((a) => a.ritual_id === rid));
  assert.equal(await w.val('select system_category_id from iterations where id = $1', [it]), sys);
  assert.equal(Number(await w.val('select count(*) from rhythms where system_category_id = $1', [sys])), 1);
});

/** Ends a live session as the app does: closed, then a run under it for each ritual that ran (setSessionRituals). */
async function end(w, it, rituals) {
  await w.db.query(`update iterations set status = 'closed', ended_at = now() where id = $1`, [it]);
  const runs = {};
  for (const [r, secs] of rituals) {
    runs[r] = await w.val(`insert into iterations (org_id, ritual_id, parent_id, behavior_ids, run_seconds, recorded_by, recorded_by_name, held_at)
      values ($1, $2, $3, '{}', $4, $5, 'x', now()) returning id`, [w.org, r, it, secs, w.lead]);
  }
  return runs;
}

/** An old session, ended, whose runs have notes, a file, an item, and a comment on them. */
async function ended({ rhythm = false } = {}) {
  const o = await old();
  const { w, db, sys, it } = o;
  if (rhythm) await db.query(`insert into rhythms (org_id, name, system_category_id, audience) values ($1, 'Monthly ideas', $2, 'org')`, [w.org, sys]);
  const steps = (await w.all(`select y.ritual_id id, x.filter from ritual_systems y join rituals x on x.id = y.ritual_id where y.system_category_id = $1 order by y.position`, [sys]));
  const boards = steps.filter((r) => r.filter === 'workshop_board').map((r) => r.id);
  const other = steps.find((r) => r.filter !== 'workshop_board').id;
  const runs = await end(w, it, [...boards.map((r, k) => [r, (k + 1) * 10]), [other, 7]]);
  const run = runs[o.collect];
  await db.query(`update iterations set notes = 'Said while collecting.' where id = $1`, [run]);
  await db.query(`insert into iteration_attachments (iteration_id, storage_path, file_name, kind) values ($1, 'o/p.png', 'Photo', 'image')`, [run]);
  await db.query(`insert into items (org_id, kind, title, level, source_iteration_id) values ($1, 'commitment', 'Try it', 'org', $2)`, [w.org, run]);
  await db.query(`insert into record_comments (org_id, kind, record_id, body, user_id) values ($1, 'iteration', $2, 'On the run', $3)`, [w.org, run, w.a]);
  return { ...o, boards, other, runs };
}
const kept = async (w, id) => ({
  files: Number(await w.val('select count(*) from iteration_attachments where iteration_id = $1', [id])),
  items: Number(await w.val('select count(*) from items where source_iteration_id = $1', [id])),
  comments: Number(await w.val(`select count(*) from record_comments where kind = 'iteration' and record_id = $1`, [id]))
});

test('a removed system: the runs under a finished session fold into it, with nothing lost', { skip }, async () => {
  const { w, db, it, boards } = await ended();
  await moved(db);
  assert.equal(Number(await w.val('select count(*) from iterations where parent_id = $1', [it])), 0);
  const i = (await w.all('select notes, run_seconds, system_category_id, live_blocks from iterations where id = $1', [it]))[0];
  assert.equal(i.system_category_id, null);
  assert.match(i.notes, /\*\*[^*]+:\*\*\nSaid while collecting\./);
  assert.equal(i.run_seconds, boards.reduce((n, _, k) => n + (k + 1) * 10, 0) + 7);
  assert.deepEqual(await kept(w, it), { files: 1, items: 1, comments: 1 });
  await db.query(`update iterations set held_at = now() - interval '1 day' where id = $1`, [it]);
});

test('a kept system: the step runs become one run of the ritual, and the date can still change', { skip }, async () => {
  const { w, db, it, boards, other, runs } = await ended({ rhythm: true });
  await moved(db);
  const rid = await w.val(`select id from rituals where org_id = $1 and library_key = 'brainstorm'`, [w.org]);
  const kids = await w.all('select id, ritual_id, run_seconds, notes from iterations where parent_id = $1', [it]);
  assert.deepEqual(kids.map((k) => k.ritual_id).sort(), [rid, other].sort());
  const b = kids.find((k) => k.ritual_id === rid);
  assert.equal(b.run_seconds, boards.reduce((n, _, k) => n + (k + 1) * 10, 0));
  assert.match(b.notes, /Said while collecting\./);
  assert.equal(kids.find((k) => k.id === runs[other]).run_seconds, 7);
  assert.deepEqual(await kept(w, b.id), { files: 1, items: 1, comments: 1 });
  await db.query(`update iterations set held_at = '2027-01-05T12:00:00Z' where id = $1`, [it]);
  assert.equal(Number(await w.val(`select count(*) from iterations where parent_id = $1 and held_at = '2027-01-05T12:00:00Z'`, [it])), 2);
});

test('a step run under another system’s session becomes a run of the ritual, and its agenda is left alone', { skip }, async () => {
  const { w, db, collect } = await old();
  const sys = await w.val(`insert into system_categories (org_id, name) values ($1, 'Offsite') returning id`, [w.org]);
  const it = await w.val(`insert into iterations (org_id, system_category_id, held_at, recorded_by, recorded_by_name) values ($1, $2, now(), $3, 'x') returning id`, [w.org, sys, w.lead]);
  await db.query('insert into ritual_systems (ritual_id, system_category_id) values ($1, $2)', [collect, sys]);
  const runs = await end(w, it, [[collect, 30]]);
  await db.query('delete from ritual_systems where system_category_id = $1', [sys]);
  await moved(db);
  const rid = await w.val(`select id from rituals where org_id = $1 and library_key = 'brainstorm'`, [w.org]);
  assert.equal(await w.val('select ritual_id from iterations where id = $1', [runs[collect]]), rid);
  assert.equal(Number(await w.val('select count(*) from ritual_systems where system_category_id = $1', [sys])), 0);
  await db.query(`update iterations set held_at = now() - interval '1 day' where id = $1`, [it]);
});

test('only a never used Meetings system goes, and a second run changes nothing', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const w = await world(db);
  const make = (name) => w.val('insert into system_categories (org_id, name) values ($1, $2) returning id', [w.org, name]);
  const unused = await make('MEETINGS');
  const [session, example, rhythm, placed, linked] = [await make('Meetings'), await make('meetings'), await make('Meetings '), await make(' Meetings'), await make('MeetingS')];
  const held = (sys, ex) => db.query(`insert into iterations (org_id, system_category_id, held_at, recorded_by, recorded_by_name, is_example) values ($1, $2, now(), $3, 'x', $4)`, [w.org, sys, w.lead, ex]);
  await held(session, false);
  await held(example, true);
  await db.query(`insert into rhythms (org_id, name, system_category_id, audience) values ($1, 'Weekly', $2, 'org')`, [w.org, rhythm]);
  const bh = await w.val(`insert into behaviors (org_id, number, title, description) values ($1, 902, 'Say it', '') returning id`, [w.org]);
  await db.query('insert into placements (org_id, behavior_id, system_category_id, owner, cadence, artifact, template) values ($1, $2, $3, \'x\', \'x\', \'x\', \'x\')', [w.org, bh, placed]);
  await db.query(`insert into ritual_systems (ritual_id, system_category_id) values ((select id from rituals where org_id = $1 limit 1), $2)`, [w.org, linked]);
  await moved(db);
  const left = (await w.all(`select id from system_categories where org_id = $1 and lower(btrim(name)) = 'meetings'`, [w.org])).map((r) => r.id).sort();
  assert.deepEqual(left, [session, example, rhythm, placed, linked].sort());
  assert.ok(!left.includes(unused));
  assert.equal(Number(await w.val('select count(*) from iterations where system_category_id = any ($1)', [[session, example]])), 2);
  // A Meetings system made after the once-only run stays.
  const later = await make('mEETINGS');
  await applyFile(db, file(MEET));
  assert.equal(Number(await w.val('select count(*) from system_categories where id = $1', [later])), 1);
});
