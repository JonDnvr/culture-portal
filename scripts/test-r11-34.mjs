// R11.34: the small fixes, Miles, the recaps, the new Settle and how-to steps, and the six Cs. The database cases need
// PGlite:
//   PGLITE=<path to its dist/index.js> node --test scripts/test-r11-34.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile, keepSteps, BEFORE_STEPS } from './db-chain.mjs';
import { asked, checked, suggesting } from '../supabase/functions/_shared/wording.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-03-04-r11.34.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';
const source = (f) => readFileSync(`${repo}${f}`, 'utf8').replace(/\r/g, '');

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
  // Then everything since, so the board runs on this release.
  for (const f of readdirSync(`${repo}supabase/migrations`).filter((f) => f.endsWith('.sql') && f > '2027-02-15').sort()) await applyFile(db, `${repo}supabase/migrations/${f}`);
  const [a, b, c] = [await member(db, w.org, 'member'), await member(db, w.org, 'member'), await member(db, w.org, 'member')];
  return { db, w, a, b, c };
}
const RITUALS = ['Read the survey results together', 'Turn values into behaviors', 'Learn from people we admire', 'Name what builds trust', 'Describe us at our best', 'Picture success in three years', 'Choose one habit and one promise'];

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

test('the migration applies on everything before it, twice', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
  await db.close();
});

/** A board with three behaviors chosen and drafted, ready to name values. */
async function refining() {
  const s = await voting();
  const { db, w, a, board, cards } = s;
  for (const id of cards.slice(0, 3)) await call(db, a, 'board_choose', board, id, 'in');
  await call(db, w.user, 'board_drafts', board);
  await call(db, a, 'board_values_start', board);
  const values = async () => (await db.query('select id, name, coalesce(is_example, false) draft from values_ where org_id = $1 and not archived order by name', [w.org])).rows;
  const under = async (name) => (await db.query(`select count(*)::int n from behavior_values bv join values_ v on v.id = bv.value_id where v.org_id = $1 and v.name = $2`, [w.org, name])).rows[0].n;
  return { ...s, values, under };
}

test('a value reaches Name as a draft once named and holding a behavior, and follows the board', { skip }, async () => {
  const { db, w, a, board, cards, values, under } = await refining();
  const v = await call(db, a, 'board_value', board, null, 'Candor');
  assert.deepEqual(await values(), [], 'nothing under it yet');
  await call(db, a, 'board_place', board, [cards[0], cards[1]], v);
  assert.deepEqual((await values()).map((x) => [x.name, x.draft]), [['Candor', true]]);
  assert.equal(await under('Candor'), 2);
  const [{ id }] = await values();

  await call(db, a, 'board_value', board, v, 'Courage');
  assert.deepEqual((await values()).map((x) => [x.id === id, x.name, x.draft]), [[true, 'Courage', true]], 'renamed, not copied');
  await call(db, a, 'board_place', board, [cards[1]], null);
  assert.equal(await under('Courage'), 1);
  await call(db, a, 'board_place', board, [cards[0]], null);
  assert.deepEqual(await values(), [], 'no empty draft is left');

  await call(db, a, 'board_place', board, [cards[0]], v);
  await db.query('update values_ set is_example = false where org_id = $1', [w.org]);
  await call(db, a, 'board_value', board, v, 'Nerve');
  assert.deepEqual((await values()).map((x) => [x.name, x.draft]), [['Courage', false], ['Nerve', true]], 'a final value is never altered');
});

test('what a values session leaves unfinished is counted, and its recap names the values', { skip }, async () => {
  const { db, w, a, it, board, cards } = await refining();
  const v = await call(db, a, 'board_value', board, null, '');
  await call(db, a, 'board_place', board, [cards[0]], v);
  assert.deepEqual(await call(db, w.user, 'board_left', it), { unnamed: 1, unplaced: 2 });
  await call(db, a, 'board_value', board, v, 'Candor');
  const recap = await call(db, w.user, 'board_recap', it);
  assert.deepEqual(recap.values.map((x) => [x.name, x.behaviors.length]), [['Candor', 1]]);
});

test('the C of a draft is read and changed by whoever may write it', { skip }, async () => {
  const { db, w, a, board, cards } = await refining();
  await call(db, a, 'board_card_c', board, cards[0], 'Craft');
  assert.deepEqual((await call(db, a, 'board_card_cs', board))[cards[0]], ['Craft']);
  await call(db, a, 'board_card_c', board, cards[0], null);
  assert.deepEqual((await call(db, a, 'board_card_cs', board))[cards[0]], []);
  await db.query('update behaviors set is_example = false, is_draft = false where org_id = $1', [w.org]);
  await assert.rejects(call(db, a, 'board_card_c', board, cards[0], 'Craft'), /final/);
});

test('how to practice: finished by a champion or admin, kept as one record, and the step is done', { skip }, async () => {
  const { db, w, a } = await setup();
  const { val } = helpers(db);
  await db.query(`insert into behaviors (org_id, number, title, description) values ($1, 1, 'One', 'Do it.'), ($1, 2, 'Two', 'Do that.')`, [w.org]);
  await assert.rejects(call(db, a, 'finish_howto', w.org), /champion or admin/);
  if (!await sid(db, w, 'build_culture')) await call(db, w.user, 'seed_system', w.org, 'build_culture');
  const steps = async () => (await call(db, w.user, 'culture_program', w.org)).steps.howto;

  // Opened and added to, but not finished: a record, and the step still to do.
  const early = await call(db, a, 'howto_session', w.org);
  assert.equal((await steps()).done, false);
  const it = await call(db, w.user, 'finish_howto', w.org);
  assert.equal(it, early);
  assert.equal((await steps()).done, true);
  const made = () => val('select made from iterations where id = $1', [it]);
  assert.deepEqual((await made()).rows.map((r) => [r.number, r.owner, r.approved]), [[1, null, false], [2, null, false]]);
  await call(db, w.user, 'approve_practice', await val('select id from behaviors where org_id = $1 and number = 1', [w.org]), '{"quick_tip":"x"}');
  assert.equal(await call(db, w.user, 'finish_howto', w.org), it);
  assert.deepEqual((await made()).rows.map((r) => r.approved), [true, false]);
  assert.equal(await val(`select count(*)::int from iterations where org_id = $1 and made ->> 'kind' = 'howto'`, [w.org]), 1);
});

test('a later review that is closed and not settled leaves Settle to do', () => {
  assert.match(source(`supabase/migrations/${NAME}`), /p_step <> 'settle' or not exists \(select 1 from culture_reviews c2/);
});

test('the screen closer is declared before any screen uses it', () => {
  const app = source('src/App.jsx');
  assert.ok(app.indexOf('const closeScreen =') < app.indexOf('onClose={closeScreen}'));
});

test('your own reaction comes with the counts', () => {
  assert.match(source(`supabase/migrations/${NAME}`), /'mine'/);
  assert.match(source('src/components/ListSocial.jsx'), /<ReactButton row/);
});

test('Miles: with nothing typed he suggests new ones from what is there, and never answers about the asking', () => {
  const view = { content: { values: [{ id: 't', name: 'Trust', text: 'We rely on each other.' }], items: [{ id: 'b1', title: 'Keep your word', text: 'Do what you said.', value_id: 't' }, { id: 'b2', title: 'Say hello', text: 'Greet.', value_id: 'x' }] } };
  const one = { phase: 'answer', key: 'new:behavior', value_id: 't', typed: '' };
  assert.equal(suggesting(one), true);
  assert.match(asked(view, one), /value: Trust[\s\S]*rely on each other[\s\S]*- Keep your word: Do what you said\.[\s\S]*not to repeat:\n- Say hello$/);
  const missing = { phase: 'answer', key: 'new:behavior', value_id: null, typed: '' };
  assert.match(asked(view, missing), /The values now:\n- Trust[\s\S]*The behaviors now:[\s\S]*Say hello: Greet\./);
  assert.match(asked(view, { ...missing, key: 'new:value' }), /NEW VALUE/);
  assert.equal(suggesting({ ...one, typed: 'call back' }), false);
  assert.match(asked(view, { ...one, typed: 'call back' }), /Keep your word[\s\S]*typed so far: call back/);
  assert.deepEqual(checked({ wordings: ['No behavior text came through, so I have nothing to reword.', 'That isn’t up for review.', 'I own my mistakes.'] }).wordings, ['I own my mistakes.']);
  assert.deepEqual(checked({ wordings: ['Sorry, I can’t tell what you mean.'] }).wordings, []);
});

test('the screens: votes stacked, New category on top, ideas listed, Build Your Culture titled, and the rest', () => {
  const board = source('src/components/WorkshopBoard.jsx');
  assert.match(board, /wb-updown/);
  assert.match(board, /practicesFor\(c\)/);
  assert.match(board, /Add to the board/);
  assert.doesNotMatch(board, /Save the values to Name/);
  assert.match(source('src/components/BoardRecap.jsx'), /Still to talk about/);
  assert.match(source('src/components/CultureStrip.jsx'), /<b>Build Your Culture <\/b>/);
  assert.match(source('src/views/LiveSession.jsx'), /Add someone who’s here/);
  assert.match(source('src/views/Details.jsx'), /Rating <b>\{rated\.average\}<\/b> from \{rated\.n\}/);
  assert.match(source('src/views/Details.jsx'), /lead=\{<SessionItems/);
  assert.match(source('src/components/sessionOutputs.jsx'), /SESSION_OUTPUTS/);
  assert.match(source('src/components/SessionAdd.jsx'), /you add here show your name/);
  for (const f of ['src/components/TrialGuide.jsx', 'src/views/Details.jsx']) assert.match(source(f), /SituationsEdit/);
});

/* ------------------------------------------- where fewer than three people were asked */

// [asked, answers, shows]
const CASES = [[1, 1, true], [2, 1, true], [3, 2, false], [3, 3, true], [0, 1, false], [0, 2, false], [null, 2, false]];

/** An organization of `n` people (the champion and n - 1 members) with two behaviors. */
async function small(n, db) {
  const { val } = helpers(db);
  const w = await makeOrg(db, `Small ${Math.random().toString(36).slice(2, 7)}`);
  await offer(db, w);
  await on(db, w, ['define_culture']);
  const people = [w.user];
  for (let i = 1; i < n; i++) people.push(await member(db, w.org, 'member'));
  const behavior = await val(`insert into behaviors (org_id, number, title, description) values ($1, 1, 'One', 'Do it.') returning id`, [w.org]);
  return { w, people, behavior };
}
/** A session with these people in it. */
async function room(db, w, people) {
  const { val } = helpers(db);
  const it = await val(`insert into iterations (org_id, system_category_id, held_at, status, is_draft, recorded_by, recorded_by_name)
    values ($1, $2, now(), 'live', false, $3, 'x') returning id`, [w.org, await sid(db, w, 'culture_gather'), w.user]);
  for (const u of people) await db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [it, u]);
  return it;
}
async function everything() {
  const db = await replay(PGlite, repo, BEFORE_STEPS);
  await keepSteps(db, repo);
  for (const f of readdirSync(`${repo}supabase/migrations`).filter((f) => f.endsWith('.sql') && f > '2027-02-15').sort()) await applyFile(db, `${repo}supabase/migrations/${f}`);
  return db;
}

test('the one rule: one answer is enough only where one or two were asked', { skip }, async () => {
  const db = await everything();
  const { val } = helpers(db);
  for (const [asked, n, shows] of CASES) {
    assert.equal(n >= await val('select privacy_need($1)', [asked]), shows, `${n} of ${asked}`);
    // The behavior survey, on a closed round.
    if (asked !== null) assert.equal(Number(await val('select pulse_shown($1, $2, false)', [n, asked])) > 0, shows, `survey round, ${n} of ${asked}`);
  }
});

test('a team or leader survey: by those invited, and unknown when others may have answered', { skip }, async () => {
  const db = await everything();
  const { val } = helpers(db);
  const owner = await val(`insert into auth.users (email) values ('o@x.test') returning id`);
  const survey = async (kind, invited) => {
    const id = await val(`insert into check_surveys (code, kind, owner_id, label, base) values ($1, $2, $3, 'x', array_fill(3::smallint, array[24])) returning id`, [`c${Math.random().toString(36).slice(2, 9)}`, kind, owner]);
    for (let i = 0; i < invited; i++) await db.query(`insert into check_invites (survey_id, email) values ($1, $2)`, [id, `p${i}@x.test`]);
    return id;
  };
  const answer = async (id, byInvite = true) => {
    await db.query(`insert into check_answers (survey_id, batch, answers) select $1, count(*) / 3, array_fill(3::smallint, array[24]) from check_answers where survey_id = $1`, [id]);
    if (byInvite) await db.query(`update check_invites set responded = true where id = (select id from check_invites where survey_id = $1 and not responded limit 1)`, [id]);
  };
  const shown = async (id) => await val('select count(*)::int from check_shown($1)', [id]);
  const result = async (id) => await val('select check_combined($1) is not null', [id]);
  for (const kind of ['culture', 'inspire']) {
    for (const [asked, n, shows] of CASES.filter((c) => c[0])) {
      const id = await survey(kind, asked);
      for (let i = 0; i < n; i++) await answer(id);
      assert.equal(await shown(id) > 0, shows, `${kind}, ${n} of ${asked}`);
      if (kind === 'culture') assert.equal(await result(id), shows);
    }
  }
  const nobody = await survey('culture', 0);
  await answer(nobody, false);
  assert.equal(await shown(nobody), 0, 'nobody invited by name');
  const other = await survey('culture', 2);
  await answer(other);
  await answer(other, false);
  assert.equal(await shown(other), 0, 'someone not invited answered');
  const removed = await survey('culture', 3);
  await answer(removed);
  await db.query('delete from check_invites where survey_id = $1 and not responded', [removed]);
  assert.equal(await shown(removed), 0, 'removing people opens nothing');
  const added = await survey('culture', 2);
  await answer(added);
  assert.equal(await shown(added), 1);
  await db.query(`insert into check_invites (survey_id, email) values ($1, 'late@x.test')`, [added]);
  assert.equal(await shown(added), 0, 'back to three');
});

test('small groups and the gap question: by the people in the session', { skip }, async () => {
  const db = await everything();
  const { val } = helpers(db);
  const { w, people } = await small(4, db);
  const run = async (it) => await val(`insert into sg_runs (org_id, iteration_id, ritual_id, step) values ($1, $2, gen_random_uuid(), 'rounds') returning id`, [w.org, it]);
  const mark = (r, u) => db.query(`insert into sg_marks (run_id, user_id, round, slot, key) values ($1, $2, 0, 0, 'k')`, [r, u]);
  const board = async (it) => {
    const b = await val(`insert into boards (org_id) values ($1) returning id`, [w.org]);
    await db.query('insert into board_sessions (board_id, iteration_id) values ($1, $2)', [b, it]);
    return b;
  };
  const wrote = (b, u) => db.query(`insert into board_gaps (org_id, scope, board_id, user_id, body) values ($1, 'culture', $2, $3, 'gap')`, [w.org, b, u]);
  const both = async (it, answers) => {
    const [r, b] = [await run(it), await board(it)];
    for (const u of people.slice(0, answers)) { await mark(r, u); await wrote(b, u); }
    return [async () => (await val('select sg_counts($1, 0, 0)', [r])) !== null, async () => (await call(db, w.user, 'gap_answers', b)) !== null];
  };
  for (const [asked, n, shows] of CASES.filter((c) => c[0])) {
    for (const look of await both(await room(db, w, people.slice(0, asked)), n)) assert.equal(await look(), shows, `${n} of ${asked}`);
  }
  // Nobody known to be in it: three.
  for (const look of await both(await room(db, w, []), 2)) assert.equal(await look(), false);
  const removed = await room(db, w, people.slice(0, 3));
  await db.query('delete from session_people where iteration_id = $1 and user_id <> $2', [removed, people[0]]);
  for (const look of await both(removed, 1)) assert.equal(await look(), false, 'removing people opens nothing');
  const added = await room(db, w, people.slice(0, 2));
  const looks = await both(added, 1);
  for (const look of looks) assert.equal(await look(), true);
  const group = await val('select id from sg_runs where iteration_id = $1', [added]);
  assert.equal((await call(db, w.user, 'sg_view', group)).small, true);
  await db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [added, people[2]]);
  for (const look of looks) assert.equal(await look(), false, 'back to three');
  // Invited and not yet here counts.
  const invited = await room(db, w, people.slice(0, 1));
  await db.query('update iterations set live_invites = $2 where id = $1', [invited, people.slice(1, 3)]);
  for (const look of await both(invited, 1)) assert.equal(await look(), false);
});

test('a board vote sorts by itself for two asked who both voted, not for two of three', { skip }, async () => {
  const db = await everything();
  const { val } = helpers(db);
  const { w, people } = await small(3, db);
  for (const [asked, state] of [[2, 'in'], [3, 'talk']]) {
    const it = await room(db, w, people.slice(0, asked));
    const b = await val(`insert into boards (org_id, round) values ($1, 1) returning id`, [w.org]);
    await db.query('insert into board_sessions (board_id, iteration_id) values ($1, $2)', [b, it]);
    const card = await val('insert into board_cards (board_id) values ($1) returning id', [b]);
    const note = await val(`insert into board_notes (board_id, card_id, body, by_user) values ($1, $2, 'x', $3) returning id`, [b, card, people[0]]);
    for (const u of people.slice(0, 2)) await db.query('insert into board_votes (board_id, note_id, user_id, round, n) values ($1, $2, $3, 1, 1)', [b, note, u]);
    await db.query('select board_sort_by_vote($1)', [b]);
    assert.equal(await val('select state from board_cards where id = $1', [card]), state, `2 of ${asked}`);
  }
});

test('the Culture review: by everyone asked to answer', { skip }, async () => {
  const db = await everything();
  const { val } = helpers(db);
  const run = async (size, answers) => {
    const { w, people, behavior } = await small(size, db);
    await call(db, w.user, 'seed_system', w.org, 'culture_refresh').catch(() => {});
    const ritual = await val(`select rs.ritual_id from ritual_systems rs join system_categories c on c.id = rs.system_category_id
      where c.org_id = $1 and c.seeded_from = 'culture_refresh' and rs.part = 'meeting' order by rs.position limit 1`, [w.org]);
    const it = await call(db, w.user, 'review_start', w.org, 'both', 'async', JSON.stringify([{ ritual_id: ritual }]), new Date(Date.now() + 864e5).toISOString(), 'x', null, null);
    for (const u of people.slice(0, answers)) await call(db, u, 'review_mark', it, behavior, 'keep', null, null);
    return { w, people, it, shows: async () => (await val('select review_counts($1, $2)', [it, behavior])) !== null };
  };
  for (const [asked, n, shows] of CASES.filter((c) => c[0])) assert.equal(await (await run(asked, n)).shows(), shows, `${n} of ${asked}`);
  const two = await run(2, 1);
  assert.equal((await call(db, two.people[1], 'review_view', two.it)).small, true);
  await member(db, two.w.org, 'member');
  assert.equal(await two.shows(), false, 'someone added: back to three');
  const three = await run(3, 1);
  await db.query('delete from memberships where org_id = $1 and user_id <> $2', [three.w.org, three.w.user]);
  assert.equal(await three.shows(), false, 'removing people opens nothing');
});

test('a Culture review for chosen people counts those people, answering on their own or live', { skip }, async () => {
  const db = await everything();
  const { val } = helpers(db);
  for (const how of ['async', 'live']) {
    const { w, people, behavior } = await small(5, db);
    const ritual = await val(`select rs.ritual_id from ritual_systems rs join system_categories c on c.id = rs.system_category_id
      where c.org_id = $1 and c.seeded_from = 'culture_refresh' and rs.part = 'meeting' order by rs.position limit 1`, [w.org]);
    const it = await call(db, w.user, 'review_start', w.org, 'both', how, JSON.stringify([{ ritual_id: ritual }]),
      how === 'async' ? new Date(Date.now() + 864e5).toISOString() : null, null, people.slice(0, 2), null);
    await call(db, people[0], 'review_mark', it, behavior, 'keep', null, null);
    assert.equal((await call(db, people[0], 'review_view', it)).small, true, how);
    assert.notEqual(await val('select review_counts($1, $2)', [it, behavior]), null, how);
  }
});

test('a small group is told before it answers, on every screen and in the emails', () => {
  const words = /Fewer than 3 people were asked, so results show as soon as one person answers\. Others may be able to tell how you answered\./;
  assert.match(source('src/components/WorkshopBoard.jsx'), /function Survey\(\{ ctx, records, board, data \}\)/);
  assert.match(source('src/lib/smallNote.js'), words);
  assert.match(source('supabase/functions/checks/index.ts'), words);
  for (const f of ['src/checks/team.js', 'src/checks/leader.js', 'src/components/SmallGroups.jsx', 'src/components/CultureReview.jsx', 'src/components/WorkshopBoard.jsx', 'src/views/PulseCheck.jsx']) assert.match(source(f), /SMALL_NOTE/, f);
});

test('a two-person team sees its result early, however its members answer', { skip }, async () => {
  const db = await everything();
  const { val } = helpers(db);
  const team = async () => {
    const { w, people } = await small(3, db);
    const t = await val(`insert into teams (org_id, name) values ($1, 'Desk') returning id`, [w.org]);
    for (const u of people.slice(0, 2)) await db.query('insert into team_members (team_id, org_id, user_id) values ($1, $2, $3)', [t, w.org, u]);
    const code = `t${Math.random().toString(36).slice(2, 9)}`;
    const id = await val(`insert into check_surveys (code, kind, owner_id, team_id, org_id, label) values ($1, 'culture', $2, $3, $4, 'x') returning id`, [code, w.user, t, w.org]);
    const email = async (u) => await val('select lower(coalesce(m.email, u.email)) from auth.users u left join memberships m on m.user_id = u.id where u.id = $1 limit 1', [u]);
    const invite = async (u) => await val('insert into check_invites (survey_id, email) values ($1, $2) returning token', [id, await email(u)]);
    const answer = (u, token = null) => call(db, u, 'check_submit', code, `{${Array(24).fill(3)}}`, '', '', token, '{}');
    const shown = async () => await val('select count(*)::int from check_shown($1)', [id]);
    return { w, people, id, invite, answer, shown, email };
  };
  // Signed in inside the portal, never invited.
  let s = await team();
  await s.answer(s.people[0]);
  assert.equal(await s.shown(), 1, 'a member, signed in');
  // Invited, and answering signed in without the link: the invitation is marked.
  s = await team();
  await s.invite(s.people[0]);
  await s.invite(s.people[1]);
  await s.answer(s.people[1]);
  assert.equal(await val('select count(*)::int from check_invites where survey_id = $1 and responded', [s.id]), 1);
  assert.equal(await s.shown(), 1);
  // With the link.
  s = await team();
  const token = await s.invite(s.people[0]);
  await s.answer(null, token);
  assert.equal(await s.shown(), 1, 'by the link');
  // Someone in neither: unknown, so three.
  await s.answer(s.people[2]);
  assert.equal(await s.shown(), 0, 'an outsider');
  // The same member twice is one person.
  s = await team();
  await s.answer(s.people[0]);
  await s.answer(s.people[0]);
  assert.equal(await s.shown(), 0, 'twice is not two asked people');
  // Inviting someone outside the team brings it to three.
  s = await team();
  await s.answer(s.people[0]);
  assert.equal(await val('select check_plan($1, $2)', [s.id, `{${await s.email(s.people[2])}}`]), false);
  assert.equal(await s.shown(), 0);
  s = await team();
  assert.equal(await val('select check_plan($1, $2)', [s.id, `{${await s.email(s.people[0])}}`]), true, 'already on the team');
  // Only a yes or no is kept.
  assert.deepEqual((await db.query(`select column_name from information_schema.columns where table_name = 'check_answered' order by 1`)).rows.map((r) => r.column_name), ['survey_id', 'user_id']);
});

test('a session record: no empty box, commas, people, and no missing-notes line beside an output', () => {
  const page = source('src/views/Details.jsx');
  assert.match(source('src/styles.css'), /\.recordpanel:empty\{display:none\}/);
  assert.match(source('src/styles.css'), /\.recordshell:has\(\.sessout > \*\) \.nonotes\{display:none\}/);
  assert.match(page, /\{rated\.n === 1 \? 'person' : 'people'\}/);
  assert.match(page, /, and \{labels\.rock\.many\.toLowerCase\(\)\}/);
});
