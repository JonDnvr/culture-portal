// R11.33: survey results with fewer than 3 people, archiving and deleting survey rounds, and a suggested new name in
// the Culture review. Needs PGlite, like test-review.mjs.
import { seenRows, taggedSince } from '../src/lib/seenRows.js';
import { numbered, byNumber } from '../src/lib/sgNumbers.js';
import { fromCard, overTyped } from '../src/lib/practiceDraft.js';
import { asked, checked } from '../supabase/functions/_shared/wording.js';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-03-03-r11.33.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const all = async (db, sql, args) => (await db.query(sql, args)).rows;
const val = async (db, sql, args) => Object.values((await all(db, sql, args))[0] ?? { v: null })[0];
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const q = (db, user, sql, args) => as(db, user, () => all(db, sql, args));
const call = async (db, user, fn, ...args) => (await q(db, user, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args))[0].v;

async function member(db, org, role) {
  const email = `${role}${Math.random().toString(36).slice(2, 9)}@x.test`;
  const user = await val(db, 'insert into auth.users (email) values ($1) returning id', [email]);
  await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $4)', [org, user, role, email]);
  return user;
}
/** An organization with Build your culture, two values, and three draft behaviors. */
async function world(db, { members = 4, drafts = true } = {}) {
  const org = await val(db, `insert into organizations (slug, name, plan, paid_through, billing_cycle)
    values ($1, $1, 'unlimited', portal_today() + 30, 'yearly') returning id`, [`o${Math.random().toString(36).slice(2, 8)}`]);
  const w = { org, m: [] };
  w.champion = await member(db, org, 'champion');
  for (let i = 0; i < members; i += 1) w.m.push(await member(db, org, 'member'));
  await db.query(`insert into org_billing (org_id, bundle) values ($1, 'complete') on conflict (org_id) do update set bundle = 'complete'`, [org]);
  await db.query('select rollout_row($1)', [org]);
  await db.query(`update rollouts set not_offered = '{}' where org_id = $1`, [org]);
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  await call(db, w.champion, 'seed_system', org, 'build_culture');
  await call(db, w.champion, 'seed_system', org, 'culture_refresh');
  w.values = [];
  for (const [i, name] of ['Candor', 'Care'].entries()) w.values.push(await val(db, 'insert into values_ (org_id, name, description, position, is_example) values ($1, $2, $3, $4, $5) returning id', [org, name, `${name} means this.`, i, drafts]));
  w.b = [];
  for (let i = 1; i <= 3; i += 1) {
    const id = await val(db, `insert into behaviors (org_id, number, title, description, is_example) values ($1, $2, $3, $4, $5) returning id`, [org, i, `Behavior ${i}`, `What ${i} looks like.`, drafts]);
    w.b.push(id);
    await db.query('insert into behavior_values (behavior_id, value_id) values ($1, $2)', [id, w.values[i === 3 ? 1 : 0]]);
  }
  w.sys = await val(db, `select id from system_categories where org_id = $1 and seeded_from = 'culture_refresh'`, [org]);
  w.ritual = await val(db, `select x.ritual_id from ritual_systems x where x.system_category_id = $1 and x.part = 'meeting' order by position limit 1`, [w.sys]);
  w.blocks = JSON.stringify([{ ritual_id: w.ritual }]);
  return w;
}
const start = (db, w, { user = w.champion, what = 'both', how = 'async', days = 5, who = null } = {}) => call(db, user, 'review_start', w.org, what, how, w.blocks,
  how === 'async' ? new Date(Date.now() + days * 86400000).toISOString() : null, 'Tell us what fits.', who, null);
const done = (db, w, u, it) => q(db, u, `insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present') on conflict (iteration_id, user_id) do update set status = 'present'`, [it, u]);
const close = (db, w, it) => call(db, w.champion, 'close_async', it);

/** An organization with three behaviors: the champion, then `members` members. */
async function small(db, { members = 1, leader = false } = {}) {
  const w = await world(db, { members, drafts: false });
  if (leader) await db.query(`update memberships set role = 'leader' where org_id = $1 and user_id = $2`, [w.org, w.m[0]]);
  return w;
}
const rate = (db, w, u, score, ids = w.b) => call(db, u, 'submit_pulse', w.org, JSON.stringify(Object.fromEntries(ids.map((id) => [id, score]))));
const results = (db, w, round = null, u = w.champion) => q(db, u, 'select behavior_id, responses::int n, answers::int from pulse_results($1, $2) order by number', [w.org, round]);
const history = (db, w, u = w.champion) => q(db, u, 'select * from pulse_round_history($1)', [w.org]);
const counts = async (db, w, round) => (await results(db, w, round)).map((r) => r.n);

test('the migration applies twice', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
});

test('one rule: whoever has rated when fewer than three were asked, otherwise three, in threes while open', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const cases = [[0, 1, true, 0], [1, 1, true, 1], [1, 2, true, 1], [2, 2, true, 2], [2, 2, false, 2], [1, 2, false, 1], [0, 0, false, 0],
    [2, 3, false, 0], [3, 3, false, 3], [2, 10, true, 0], [4, 10, true, 3], [5, 10, false, 5]];
  for (const [n, asked, open, want] of cases) assert.equal(Number(await val(db, 'select pulse_shown($1, $2, $3)', [n, asked, open])), want, `${n} of ${asked}, open ${open}`);
  await assert.rejects(q(db, (await world(db)).champion, 'select pulse_shown(1, 1, true)'), /permission denied/);
});

test('two people: what is rated shows at once, and the round closes when both have', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await small(db);
  assert.equal((await call(db, w.champion, 'pulse_assignment', w.org, true)).asked, 2);
  await rate(db, w, w.champion, 4);
  assert.deepEqual(await counts(db, w, 1), [1, 1, 1]);
  await rate(db, w, w.m[0], 2);
  assert.deepEqual(await counts(db, w, 1), [2, 2, 2]);
  const [open, closed] = await history(db, w);
  assert.deepEqual([open.round, closed.round, closed.asked, Number(closed.avg_score)], [2, 1, 2, 3]);
  assert.equal((await q(db, w.champion, 'select * from pulse_answer_sheets($1, 1)', [w.org])).length, 6);
});

test('two people, closed by hand with one answer: it shows', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await small(db);
  await rate(db, w, w.champion, 4);
  await call(db, w.champion, 'close_pulse_round', w.org);
  assert.deepEqual(await counts(db, w, 1), [1, 1, 1]);
  // The other leaves afterwards: the round still asked two.
  await db.query('update memberships set inactive = true where user_id = $1', [w.m[0]]);
  assert.deepEqual(await counts(db, w, 1), [1, 1, 1]);
});

test('a larger organization keeps its rule, and removing people does not open a round', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await small(db, { members: 4 });
  await rate(db, w, w.m[0], 5);
  await rate(db, w, w.m[1], 3);
  assert.deepEqual(await counts(db, w, 1), [0, 0, 0]);
  await db.query('update memberships set inactive = true where user_id = any($1)', [[w.m[1], w.m[2], w.m[3]]]);
  assert.equal((await call(db, w.champion, 'pulse_status', w.org)).asked, 5);
  assert.deepEqual(await counts(db, w, null), [0, 0, 0]);
});

test('archive and delete: closed rounds only, champion or admin only, numbers never reused', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await small(db, { leader: true });
  const leader = w.m[0];
  await rate(db, w, w.champion, 4);
  await assert.rejects(call(db, w.champion, 'archive_pulse_round', w.org, 1, true), /Close it first/);
  await assert.rejects(call(db, w.champion, 'delete_pulse_round', w.org, 1), /Close it first/);
  await rate(db, w, leader, 4);                     // round 1 closes
  await rate(db, w, w.champion, 2);
  await rate(db, w, leader, 2);                     // round 2 closes
  for (const [fn, args] of [['archive_pulse_round', [w.org, 2, true]], ['delete_pulse_round', [w.org, 2]]]) {
    await assert.rejects(call(db, leader, fn, ...args), /admin or the champion/);
  }
  await call(db, w.champion, 'archive_pulse_round', w.org, 2, true);
  assert.deepEqual((await history(db, w)).map((r) => [r.round, r.archived]), [[3, false], [2, true], [1, false]]);
  assert.deepEqual((await history(db, w, leader)).map((r) => r.round), [3, 1]);
  assert.deepEqual(await counts(db, w, 2), [0, 0, 0]);
  assert.deepEqual((await q(db, w.champion, 'select round from pulse_spread_by_round($1)', [w.org])).map((r) => r.round), [1]);
  assert.deepEqual(await q(db, leader, 'select round from pulse_rounds where org_id = $1', [w.org]), [{ round: 1 }]);
  await assert.rejects(q(db, w.champion, 'select * from pulse_answer_sheets($1, 2)', [w.org]), /once the round closes/);
  assert.equal((await call(db, w.champion, 'pulse_status', w.org)).closed, 1);
  await call(db, w.champion, 'archive_pulse_round', w.org, 2, false);
  assert.deepEqual(await counts(db, w, 2), [2, 2, 2]);
  await call(db, w.champion, 'delete_pulse_round', w.org, 2);
  assert.equal(await val(db, 'select count(*)::int from pulse_responses where org_id = $1 and round = 2', [w.org]), 0);
  assert.equal(await val(db, 'select count(*)::int from pulse_responses where org_id = $1 and round = 1', [w.org]), 6);
  assert.deepEqual((await history(db, w)).map((r) => r.round), [3, 1]);
  assert.equal((await call(db, w.champion, 'pulse_status', w.org)).round, 3);
  await assert.rejects(call(db, w.champion, 'archive_pulse_round', w.org, 2, true), /Close it first/);
  await assert.rejects(call(db, w.champion, 'delete_pulse_round', w.org, 2), /Close it first/);
  await rate(db, w, w.champion, 5);
  await rate(db, w, leader, 5);
  assert.deepEqual((await history(db, w)).map((r) => r.round), [4, 3, 1]);
  await call(db, w.champion, 'miles_signals', w.org).catch((e) => assert.match(e.message, /permission denied/));
});

test('a suggested name: kept only when new, shuffled apart from wordings, and applied on accept', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const it = await start(db, w);
  // The live release's call, with five named arguments.
  await q(db, w.m[0], `select review_mark(p_iteration => $1, p_target => $2, p_mark => 'reword', p_words => 'Said better.', p_comment => null)`, [it, w.b[0]]);
  await call(db, w.m[1], 'review_mark', it, w.b[0], 'reword', null, null, 'Speak sooner');
  await call(db, w.m[2], 'review_mark', it, w.b[0], 'reword', null, null, 'Behavior 1');
  await call(db, w.m[0], 'review_mark', it, w.values[0], 'reword', null, null, 'Straight talk');
  await call(db, w.m[1], 'review_mark', it, w.values[1], 'reword', null, null, 'Kindness');
  assert.equal((await call(db, w.m[1], 'review_view', it)).marks[w.b[0]].name, 'Speak sooner');
  await done(db, w, w.m[0], it);
  await close(db, w, it);
  const v = await call(db, w.champion, 'review_settle_view', it);
  const one = v.items.find((x) => x.key === w.b[0]);
  assert.deepEqual(one.names, ['Speak sooner']);
  assert.deepEqual(one.words, [{ w: 'Said better.', proposal: null }]);
  assert.equal(one.reworded, true);
  const val0 = v.items.find((x) => x.key === w.values[0]);
  assert.deepEqual([val0.names, val0.reworded], [['Straight talk'], true]);
  assert.ok(!JSON.stringify(v).includes(w.m[1]));
  await call(db, w.champion, 'review_choose', it, w.b[0], JSON.stringify({ action: 'accept', name: 'Speak sooner', text: 'Said better.' }));
  await call(db, w.champion, 'review_choose', it, w.values[0], JSON.stringify({ action: 'accept', name: 'Straight talk' }));
  await call(db, w.champion, 'review_choose', it, w.values[1], JSON.stringify({ action: 'keep' }));
  await call(db, w.champion, 'review_finish', it);
  assert.equal(await val(db, 'select title from behaviors where id = $1', [w.b[0]]), 'Speak sooner');
  assert.equal(await val(db, 'select name from values_ where id = $1', [w.values[0]]), 'Straight talk');
  assert.equal(await val(db, 'select name from values_ where id = $1', [w.values[1]]), 'Care');
  const recap = await call(db, w.champion, 'review_recap', it);
  assert.deepEqual(recap.changed.map((x) => x.was).sort(), ['Behavior 1', 'Candor']);
  assert.deepEqual(recap.other.find((x) => x.title === 'Care').lines, ['Name: Kindness']);
});

test('Miles spending for every organization comes in one call, for a super user only', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await assert.rejects(call(db, w.champion, 'ai_usage_all'), /super user/);
  await db.query('insert into platform_admins (user_id) values ($1)', [w.champion]);
  const all_ = await call(db, w.champion, 'ai_usage_all');
  assert.deepEqual(all_[w.org], await call(db, w.champion, 'ai_usage', w.org));
});

test('a behavior’s story and recognition counts are exactly what their lists hold', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, { drafts: false });
  const [b, other] = w.b;
  const [u, v] = w.m;
  const story = (by, extra = {}) => db.query("insert into stories (org_id, behavior_id, author_id, author_name, body, is_draft, archived) values ($1, $2, $3, 'Someone', $4, $5, $6)",
    [w.org, extra.b ?? b, by, 'A story', !!extra.draft, !!extra.archived]);
  const rec = (by, extra = {}) => db.query("insert into recognitions (org_id, behavior_id, author_id, author_name, recipient, body, is_draft, archived) values ($1, $2, $3, 'Someone', $4, $5, $6, $7)",
    [w.org, extra.b ?? b, by, 'Sam', 'Well done', !!extra.draft, !!extra.archived]);
  const said = (by, days) => db.query(`insert into record_comments (org_id, kind, record_id, user_id, body, behavior_ids, created_at) values ($1, 'behavior', $2, $3, 'Saw it', array[$4]::uuid[], now() - ($5 || ' days')::interval)`,
    [w.org, other, by, b, String(days)]);
  await story(u); await story(v); await story(u, { draft: true }); await story(v, { draft: true }); await story(u, { archived: true }); await story(u, { b: other });
  await rec(u); await rec(v, { draft: true }); await rec(u, { archived: true });
  await said(u, 2); await said(v, 29); await said(u, 45);
  const count = (await call(db, v, 'record_counts', w.org))[b];
  const rows = {
    stories: await q(db, v, 'select * from stories where org_id = $1 and behavior_id = $2', [w.org, b]),
    recognitions: await q(db, v, 'select * from recognitions where org_id = $1 and behavior_id = $2', [w.org, b]),
    comments: await q(db, v, 'select * from record_comments where org_id = $1 and $2 = any (behavior_ids) and created_at > $3', [w.org, b, taggedSince()])
  };
  assert.equal(seenRows(rows, 'story').length, count.stories);
  assert.equal(count.stories, 2);
  assert.equal(seenRows(rows, 'recognition').length, count.recognitions);
  assert.equal(count.recognitions, 1);
  assert.equal(seenRows(rows).length, count.stories + count.recognitions + count.seen30);
  assert.equal(count.seen30, 2);
  assert.deepEqual([...new Set(seenRows(rows, 'story').map((x) => x.kind))], ['story']);
});

/* ------------------------------------------------- unmarked counts as Keep */

const tally = async (db, w, it, id, by = w.champion) => (await call(db, by, 'review_settle_view', it)).items.find((x) => x.key === id).counts;
const mark = (db, u, it, target, m) => call(db, u, 'review_mark', it, target, m, null, null);
const unmark = (db, u, it, target) => call(db, u, 'review_mark', it, target, null, null, null);

test('whoever is done counts as Keep on what they left unmarked; a mark replaces it', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const it = await start(db, w);
  const [a, b, c, idle] = w.m;
  await mark(db, a, it, w.b[0], 'retire');
  await mark(db, idle, it, w.b[1], 'reword');
  await done(db, w, a, it);
  await done(db, w, b, it);          // done with nothing marked
  await done(db, w, c, it);
  await close(db, w, it);
  assert.deepEqual(await tally(db, w, it, w.b[0]), { keep: 2, reword: 0, retire: 1 });
  assert.deepEqual(await tally(db, w, it, w.values[0]), { keep: 3, reword: 0, retire: 0 });
  // Not done: no assumed Keeps, but what they saved still counts.
  assert.deepEqual(await tally(db, w, it, w.b[1]), { keep: 3, reword: 1, retire: 0 });
  assert.equal(await val(db, 'select count(*)::int from review_marks where iteration_id = $1', [it]), 2);
});

test('a mark changed after done replaces the assumed Keep, and taking it off brings the Keep back', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const it = await start(db, w);
  for (const u of w.m.slice(0, 3)) await done(db, w, u, it);
  const seen = () => val(db, 'select review_counts($1, $2)', [it, w.b[0]]);
  assert.deepEqual(await seen(), { keep: 3, reword: 0, retire: 0 });
  await mark(db, w.m[0], it, w.b[0], 'reword');
  assert.deepEqual(await seen(), { keep: 2, reword: 1, retire: 0 });
  await unmark(db, w.m[0], it, w.b[0]);
  assert.deepEqual(await seen(), { keep: 3, reword: 0, retire: 0 });
});

test('a values-only review assumes nothing about behaviors', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const it = await start(db, w, { what: 'values' });
  for (const u of w.m.slice(0, 3)) await done(db, w, u, it);
  assert.deepEqual(await val(db, 'select review_counts($1, $2)', [it, w.values[0]]), { keep: 3, reword: 0, retire: 0 });
  assert.equal(await val(db, 'select review_counts($1, $2)', [it, w.b[0]]), null);
});

test('in a live review nothing is assumed until the room is shown or the session ends', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const it = await start(db, w, { how: 'live' });
  for (const u of w.m.slice(0, 3)) await done(db, w, u, it);   // joining the room marks them present
  const seen = () => val(db, 'select review_counts($1, $2)', [it, w.b[0]]);
  assert.equal(await seen(), null);
  const run = await val(db, `insert into sg_runs (org_id, iteration_id, ritual_id, step, shown) values ($1, $2, $3, 'still_true', '{0}') returning id`, [w.org, it, w.ritual]);
  assert.deepEqual(await seen(), { keep: 3, reword: 0, retire: 0 });
  await db.query('delete from sg_runs where id = $1', [run]);
  await db.query(`update iterations set status = 'closed' where id = $1`, [it]);
  assert.deepEqual(await seen(), { keep: 3, reword: 0, retire: 0 });
});

test('finishing keeps the totals, and a review finished before this release keeps what was marked', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const it = await start(db, w);
  for (const u of w.m.slice(0, 3)) await done(db, w, u, it);
  await close(db, w, it);
  await call(db, w.champion, 'review_choose', it, w.b[0], JSON.stringify({ action: 'archive' }));
  await call(db, w.champion, 'review_finish', it);
  assert.equal((await call(db, w.champion, 'review_recap', it)).archived[0].note, '3 keep');
  const seen = () => val(db, 'select review_counts($1, $2)', [it, w.b[0]]);
  await done(db, w, w.m[3], it).catch(() => {});
  await db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present') on conflict do nothing`, [it, w.m[3]]);
  assert.deepEqual(await seen(), { keep: 3, reword: 0, retire: 0 });
  await db.query('update culture_reviews set tallies = null where iteration_id = $1', [it]);
  assert.equal(await seen(), null);
});

/* ------------------------------------------------- change what was decided */

const choose = (db, w, it, key, action, more = {}) => call(db, w.champion, 'review_choose', it, key, JSON.stringify({ action, ...more }));
const view = (db, w, it) => call(db, w.champion, 'review_settle_view', it);
const recap = (db, w, it) => call(db, w.champion, 'review_recap', it);
const save = (db, w, it, by = w.champion) => call(db, by, 'review_save', it);
const reopen = (db, w, it, by = w.champion) => call(db, by, 'review_change', it);
const beh = async (db, id) => (await all(db, 'select title, description, archived, is_draft, is_example from behaviors where id = $1', [id]))[0];
const cardsOf = (db, w) => all(db, `select k.id, k.title, b.status, b.id board from board_cards k join boards b on b.id = k.board_id where b.org_id = $1 order by k.title`, [w.org]);
/** A review answered by three, with one idea for a behavior, closed, and with Culture Refine on. */
async function answered(db) {
  const w = await world(db);
  await call(db, w.champion, 'seed_system', w.org, 'culture_refine');
  const it = await start(db, w);
  await call(db, w.m[0], 'review_suggest', it, 'behavior', w.values[0], null, 'Say it early.');
  for (const u of w.m.slice(0, 3)) await done(db, w, u, it);
  await close(db, w, it);
  const idea = (await view(db, w, it)).new[0].key;
  return { w, it, idea };
}

test('changing a decision applies only what changed, and back again', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { w, it } = await answered(db);
  const [a, b, c] = w.b;
  await choose(db, w, it, a, 'accept', { name: 'Tell it straight', text: 'New words.' });
  await choose(db, w, it, b, 'archive');
  await choose(db, w, it, c, 'keep');
  await choose(db, w, it, w.values[0], 'accept', { name: 'Openness', text: 'Value words.' });
  await call(db, w.champion, 'review_finish', it);
  const first = await recap(db, w, it);
  assert.equal(first.can_change, true);
  assert.equal(first.updated, undefined);

  // Reopened, nothing is different for anyone until Save, and Cancel drops it.
  await reopen(db, w, it);
  assert.equal((await view(db, w, it)).reopened, true);
  await choose(db, w, it, a, 'keep');
  assert.equal((await beh(db, a)).title, 'Tell it straight');
  assert.deepEqual(await recap(db, w, it), first);
  assert.equal((await view(db, w, it)).items.find((x) => x.key === a).choice.action, 'keep');
  await call(db, w.champion, 'review_change_cancel', it);
  assert.equal((await view(db, w, it)).reopened, false);
  assert.deepEqual(await save(db, w, it), { changed: false });

  await reopen(db, w, it);
  const shown = (await view(db, w, it)).items.find((x) => x.key === a);
  assert.deepEqual([shown.name, shown.text, shown.edited], ['Behavior 1', 'What 1 looks like.', false]);
  assert.deepEqual(await save(db, w, it), { changed: false });
  assert.equal((await recap(db, w, it)).updated, undefined);

  // Accept to Keep, Archive to Keep, Keep to Archive.
  await reopen(db, w, it);
  await choose(db, w, it, a, 'keep');
  await choose(db, w, it, b, 'keep');
  await choose(db, w, it, c, 'archive');
  await choose(db, w, it, w.values[0], 'keep');
  assert.equal((await save(db, w, it)).changed, true);
  assert.deepEqual([(await beh(db, a)).title, (await beh(db, a)).description], ['Behavior 1', 'What 1 looks like.']);
  assert.equal((await beh(db, b)).archived, false);
  assert.equal((await beh(db, c)).archived, true);
  assert.equal(await val(db, 'select name from values_ where id = $1', [w.values[0]]), 'Candor');
  const second = await recap(db, w, it);
  assert.ok(second.updated);
  assert.equal(second.date, first.date);
  assert.deepEqual([second.changed.length, second.archived.map((x) => x.title), second.kept], [0, ['3. Behavior 3'], { behaviors: 2, values: 1 }]);
  assert.equal(second.archived[0].note, '3 keep');
  assert.equal(await val(db, `select count(*)::int from notifications where record_id = $1 and kind = 'review_recap'`, [it]), 3);
  assert.equal(await val(db, `select distinct text from notifications where record_id = $1 and kind = 'review_recap'`, [it]), 'Culture review: what was decided (updated)');

  // And the other way round.
  await reopen(db, w, it);
  await choose(db, w, it, a, 'accept', { name: 'Again', text: 'Other words.' });
  await choose(db, w, it, b, 'archive');
  await choose(db, w, it, c, 'keep');
  await save(db, w, it);
  assert.equal((await beh(db, a)).title, 'Again');
  assert.equal((await beh(db, b)).archived, true);
  assert.equal((await beh(db, c)).archived, false);
  // Accept to other wording.
  await reopen(db, w, it);
  await choose(db, w, it, a, 'accept', { name: 'Third', text: 'Third words.' });
  await save(db, w, it);
  assert.equal((await beh(db, a)).description, 'Third words.');
  // A value name already taken is refused, and nothing is applied.
  await reopen(db, w, it);
  await choose(db, w, it, c, 'archive');
  await choose(db, w, it, w.values[0], 'accept', { name: 'care', text: 'x' });
  await assert.rejects(save(db, w, it), /already a value called/);
  assert.equal((await beh(db, c)).archived, false);
});

test('something added is archived, not deleted, and comes back as the same row', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { w, it, idea } = await answered(db);
  await choose(db, w, it, idea, 'add', { name: 'Early', text: 'Say it early.', value_id: w.values[0] });
  await call(db, w.champion, 'review_finish', it);
  const rows = () => all(db, 'select id, title, description, archived from behaviors where org_id = $1 and number = 4 or org_id = $1 and number > 4', [w.org]);
  const [made] = await rows();
  const change = async (action, more) => { await reopen(db, w, it); await choose(db, w, it, idea, action, more); return save(db, w, it); };
  await change('not_now');
  assert.deepEqual(await rows(), [{ ...made, archived: true }]);
  await change('add', { name: 'Early', text: 'Say it early.', value_id: w.values[0] });
  assert.deepEqual(await rows(), [made]);
  await change('add', { name: 'Sooner', text: 'Say it sooner.', value_id: w.values[1] });
  assert.deepEqual(await rows(), [{ ...made, title: 'Sooner', description: 'Say it sooner.' }]);
  assert.equal(await val(db, 'select value_id from behavior_values where behavior_id = $1', [made.id]), w.values[1]);
  assert.equal((await recap(db, w, it)).added[0].title, '4. Sooner');
});

test('Refine on and off: a card goes on the open board, and comes off only if nobody worked on it', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { w, it } = await answered(db);
  const [a, b] = w.b;
  await choose(db, w, it, a, 'refine');
  await choose(db, w, it, b, 'keep');
  await call(db, w.champion, 'review_finish', it);
  const [card] = await cardsOf(db, w);
  const change = async (key, action) => { await reopen(db, w, it); await choose(db, w, it, key, action); return save(db, w, it); };
  assert.deepEqual((await change(a, 'keep')).cards_left, []);
  assert.deepEqual(await cardsOf(db, w), []);
  await change(b, 'refine');
  const now = await cardsOf(db, w);
  assert.deepEqual(now.map((x) => [x.title, x.status, x.board]), [['Behavior 2', 'open', card.board]]);
  assert.equal(await val(db, 'select count(*)::int from boards where org_id = $1', [w.org]), 1);
  await db.query(`update board_cards set state = 'talk' where id = $1`, [now[0].id]);
  assert.deepEqual((await change(b, 'keep')).cards_left, ['Behavior 2']);
  assert.equal((await cardsOf(db, w)).length, 1);
  await change(b, 'refine');
  assert.equal((await cardsOf(db, w)).length, 1);   // the one left there is still its card
});

test('edited on its own page since: marked, shown as it is now, and left alone unless changed here', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { w, it } = await answered(db);
  const [a, b] = w.b;
  await choose(db, w, it, a, 'accept', { name: 'Tell it', text: 'New words.' });
  await choose(db, w, it, b, 'keep');
  await call(db, w.champion, 'review_finish', it);
  await db.query(`update behaviors set description = 'Edited on the page.' where id = $1`, [a]);
  await reopen(db, w, it);
  const x = (await view(db, w, it)).items.find((i) => i.key === a);
  assert.deepEqual([x.edited, x.name, x.text], [true, 'Tell it', 'Edited on the page.']);
  await choose(db, w, it, b, 'archive');
  await save(db, w, it);
  assert.equal((await beh(db, a)).description, 'Edited on the page.');
  await reopen(db, w, it);
  assert.equal((await view(db, w, it)).items.find((i) => i.key === a).edited, true);
  await choose(db, w, it, a, 'keep');
  await save(db, w, it);
  assert.equal((await beh(db, a)).description, 'Edited on the page.');   // keeping it keeps what is there
});

test('reopening is for a champion or admin, on the latest review, with no other under way, and moves no step or date', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { w, it } = await answered(db);
  for (const id of w.b) await choose(db, w, it, id, 'keep');
  await call(db, w.champion, 'review_finish', it);
  const leader = await member(db, w.org, 'leader');
  for (const u of [leader, w.m[0]]) {
    for (const fn of ['review_change', 'review_save', 'review_change_cancel']) await assert.rejects(call(db, u, fn, it), /champion or admin/);
  }
  assert.equal((await call(db, w.m[0], 'review_recap', it)).can_change, false);
  const steps = async () => Object.entries(await val(db, 'select culture_round_steps($1)', [w.org])).filter(([k]) => k !== 'howto').map(([k, s]) => [k, s.done, s.how]);
  const state = async () => [await steps(), await val(db, 'select count(*)::int from culture_rounds where org_id = $1', [w.org]),
    await val(db, 'select finished_at from culture_reviews where iteration_id = $1', [it]), await val(db, `select culture_evidence($1, 'review', '-infinity', 'infinity')`, [w.org])];
  const before = await state();
  await reopen(db, w, it);
  await choose(db, w, it, w.b[0], 'archive');
  await save(db, w, it);
  assert.deepEqual(await state(), before);

  await reopen(db, w, it);
  const next = await start(db, w);
  assert.equal((await recap(db, w, it)).can_change, false);
  await assert.rejects(save(db, w, it), /Only the latest/);
  await assert.rejects(choose(db, w, it, w.b[1], 'keep'), /Only the latest/);
  await done(db, w, w.m[0], next);
  await close(db, w, next);
  await assert.rejects(reopen(db, w, it), /Only the latest/);   // one waiting to be settled
  await call(db, w.champion, 'review_finish', next);
  await assert.rejects(reopen(db, w, it), /Only the latest/);   // an older one
  assert.equal((await recap(db, w, next)).can_change, true);
});

test('a review finished before this release can be changed; what it added is found by its name, or not at all', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { w, it, idea } = await answered(db);
  const [a, b] = w.b;
  await choose(db, w, it, a, 'accept', { name: 'Tell it', text: 'New words.' });
  await choose(db, w, it, b, 'refine');
  await choose(db, w, it, idea, 'add', { name: 'Early', text: 'Say it early.' });
  await call(db, w.champion, 'review_finish', it);
  await db.query('update culture_reviews set made = null, tallies = null where iteration_id = $1', [it]);
  await reopen(db, w, it);
  let v = await view(db, w, it);
  assert.deepEqual([v.new[0].own_page, v.items.find((x) => x.key === a).edited], [false, false]);
  await choose(db, w, it, a, 'keep');
  await choose(db, w, it, b, 'keep');
  await choose(db, w, it, idea, 'not_now');
  await save(db, w, it);
  assert.equal((await beh(db, a)).title, 'Behavior 1');
  assert.deepEqual(await cardsOf(db, w), []);
  assert.equal(await val(db, `select archived from behaviors where org_id = $1 and title = 'Early'`, [w.org]), true);

  // Renamed on its own page before anything recorded it: left to that page.
  await db.query('update culture_reviews set made = null, choices = jsonb_set(choices, array[$2], $3) where iteration_id = $1', [it, idea, JSON.stringify({ action: 'add', name: 'Gone', text: 'x' })]);
  await reopen(db, w, it);
  v = await view(db, w, it);
  assert.equal(v.new[0].own_page, true);
});

test('drafting how to practice builds on what is typed and never loses it', async () => {
  const typed = { coaching_tips: 'Mine', teaching_points: '', questions: '', quick_tip: 'My own words', hard_rule: '', failure_state: '' };
  const parts = [{ field: 'coaching_tips', list: true, proposed: ['Mine', 'Theirs'] }, { field: 'quick_tip', proposed: 'Other words' }, { field: 'hard_rule', proposed: 'Filled' }];
  const saved = { coaching_tips: ['Saved long ago'] };
  const next = fromCard(saved, { parts }, typed);
  assert.deepEqual([next.values.coaching_tips, next.values.quick_tip, next.values.hard_rule], ['Mine\nTheirs', 'My own words', 'Filled']);
  assert.deepEqual(next.suggested, { quick_tip: 'Other words' });
  // Typed while the draft was being saved: it stays, and the new lines still arrive.
  const now = { ...typed, coaching_tips: 'Mine\nTyped since', hard_rule: 'Typed since' };
  const merged = overTyped(now, typed, next.values);
  assert.deepEqual([merged.coaching_tips, merged.hard_rule, merged.quick_tip], ['Mine\nTyped since\nTheirs', 'Typed since', 'My own words']);
  assert.deepEqual(overTyped(typed, typed, next.values).hard_rule, 'Filled');
});

test('leaders see unpublished behaviors and write how to practice them ahead; members learn nothing', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, { drafts: false });
  const member_ = w.m[0];
  const lead = await member(db, w.org, 'leader');
  const owner = await member(db, w.org, 'leader');
  const admin = await member(db, w.org, 'admin');
  const boss = await val(db, `insert into auth.users (email) values ('boss@x.test') returning id`);
  await db.query('insert into platform_admins (user_id) values ($1)', [boss]);
  await db.query('update behaviors set owner_id = $1 where id = $2', [owner, w.b[0]]);
  const draft = await val(db, `insert into behaviors (org_id, number, title, description, is_draft) values ($1, 4, 'Coming soon', 'Not yet.', true) returning id`, [w.org]);
  await db.query('insert into behavior_values (behavior_id, value_id) values ($1, $2)', [draft, w.values[0]]);
  await db.query(`insert into record_comments (org_id, kind, record_id, user_id, body) values ($1, 'behavior', $2, $3, 'A thought')`, [w.org, draft, admin]);
  const writes = { member: member_, lead, owner, admin, champion: w.champion, boss };

  for (const [who, id] of Object.entries(writes)) {
    const sees = who !== 'member';
    const count = async (sql) => (await q(db, id, sql, [draft])).length;
    assert.equal(await count('select 1 from behaviors where id = $1'), sees ? 1 : 0, who);
    assert.equal(await count('select 1 from behavior_values where behavior_id = $1'), sees ? 1 : 0, `${who} values`);
    assert.equal(await count('select 1 from record_comments where record_id = $1'), sees ? 1 : 0, `${who} comments`);
    const state = await call(db, id, 'practice_state', w.org);
    assert.equal(draft in state, sees, `${who} state`);
    if (who !== 'boss') assert.equal(draft in await call(db, id, 'record_counts', w.org), sees, `${who} counts`);
    assert.equal(await call(db, id, 'can_write_practice', draft), sees, `${who} writes the draft`);
    assert.equal(await call(db, id, 'can_write_practice', w.b[0]), ['owner', 'admin', 'champion', 'boss'].includes(who), `${who} writes a final one`);
  }
  assert.equal((await call(db, member_, 'culture_program', w.org)).drafts.behaviors, 0);
  await assert.rejects(call(db, member_, 'claim_behavior', draft), /no longer there/);
  await assert.rejects(call(db, member_, 'save_practice_draft', draft, '{"values":{}}'), /can.t write/);

  // A notice about one they can't see never reaches a member.
  await db.query('update behaviors set owner_id = null where id = $1', [draft]);
  await q(db, w.champion, 'update behaviors set owner_id = $1 where id = $2', [member_, draft]);
  assert.equal(await val(db, 'select count(*)::int from notifications where user_id = $1 and record_id = $2', [member_, draft]), 0);
  await db.query('update behaviors set owner_id = null where id = $1', [draft]);
  await call(db, lead, 'claim_behavior', draft);
  // A leader can't change its wording or remove it.
  await q(db, lead, `update behaviors set title = 'Mine now', is_draft = false where id = $1`, [draft]);
  await q(db, lead, 'delete from behaviors where id = $1', [draft]);
  assert.equal(await val(db, 'select title from behaviors where id = $1 and is_draft', [draft]), 'Coming soon');

  // Two writing the same one: the second is told, not overwritten.
  const parts = (tip) => JSON.stringify({ values: { quick_tip: tip } });
  const first = await call(db, lead, 'save_practice_draft', draft, parts('Ask first.'), 'none');
  assert.equal(first.saved, true);
  const second = await call(db, admin, 'save_practice_draft', draft, parts('Listen first.'), 'none');
  assert.deepEqual([second.saved, second.by, second.parts.values.quick_tip], [false, 'leader', 'Ask first.']);
  assert.equal((await call(db, admin, 'save_practice_draft', draft, parts('Listen first.'), second.at)).saved, true);
  assert.equal((await call(db, lead, 'save_practice_draft', draft, parts('Ask, then listen.'), first.at)).saved, false);
  await assert.rejects(call(db, w.champion, 'approve_practice', draft, '{"quick_tip":"x"}'), /wording first/);

  // Published: kept, waiting to be checked, and said to be written before the wording changed.
  await q(db, w.champion, `update behaviors set title = 'Here now', is_draft = false where id = $1`, [draft]);
  let s = (await call(db, w.champion, 'practice_state', w.org))[draft];
  assert.deepEqual([s.draft.values.quick_tip, s.changed, s.approved_at], ['Listen first.', true, null]);
  assert.equal((await call(db, w.champion, 'culture_program', w.org)).steps.howto.total, 4);
  // Once final it is the owner's and the editors' again.
  assert.equal(await call(db, lead, 'can_write_practice', draft), true);
  assert.equal(await call(db, owner, 'can_write_practice', draft), false);
  await call(db, lead, 'save_practice_draft', draft, parts('Still fits.'), s.at);
  s = (await call(db, w.champion, 'practice_state', w.org))[draft];
  assert.equal(s.changed, false);
});

test('an example can be owned and written ahead; keeping it keeps both, removing it deletes both', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await db.query(`update behaviors set quick_tip = 'Sample tip' where org_id = $1`, [w.org]);
  await db.query('update organizations set has_example_content = true where id = $1', [w.org]);
  const lead = await member(db, w.org, 'leader');
  const admin = await member(db, w.org, 'admin');
  const steps = async () => JSON.stringify((await call(db, w.champion, 'culture_program', w.org)).steps);
  const before = await steps();

  await assert.rejects(call(db, w.m[0], 'claim_behavior', w.b[0]), /Only a leader/);
  await call(db, lead, 'claim_behavior', w.b[0]);
  await q(db, admin, 'update behaviors set owner_id = $1 where id = $2', [admin, w.b[1]]);
  await q(db, w.champion, 'update behaviors set owner_id = $1 where id = $2', [lead, w.b[1]]);
  await call(db, lead, 'save_practice_draft', w.b[0], '{"values":{"quick_tip":"Ours"}}', 'none');
  assert.equal(await call(db, w.m[0], 'can_write_practice', w.b[0]), false);
  const state = await call(db, lead, 'practice_state', w.org);
  assert.equal(state[w.b[2]].draft, null, 'sample text is not the team’s writing');
  assert.equal(await steps(), before, 'owning an example counts for nothing');
  assert.equal(await val(db, 'select has_example_content from organizations where id = $1', [w.org]), true);
  assert.equal(await val(db, 'select count(*)::int from behaviors where org_id = $1 and is_example', [w.org]), 3);
  await assert.rejects(call(db, w.champion, 'approve_practice', w.b[0], '{"quick_tip":"x"}'), /wording first/);

  // Reworded, so kept: the owner and the writing stay.
  await q(db, w.champion, `update behaviors set title = 'Our own' where id = $1`, [w.b[0]]);
  const kept = (await call(db, w.champion, 'practice_state', w.org))[w.b[0]];
  assert.equal(kept.draft.values.quick_tip, 'Ours');
  assert.equal(await val(db, 'select owner_id from behaviors where id = $1 and not is_example', [w.b[0]]), lead);

  await call(db, w.champion, 'remove_example', 'behavior', w.b[1]);
  assert.equal(await val(db, 'select count(*)::int from behaviors where id = $1', [w.b[1]]), 0);
  await db.query('update behaviors set archived = true where id = $1', [w.b[2]]);
  await assert.rejects(call(db, lead, 'claim_behavior', w.b[2]), /can’t be owned/);
});

test('a number is changed only by reordering, which saves all of it or none and steps around drafts', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, { drafts: false });
  const lead = await member(db, w.org, 'leader');
  const admin = await member(db, w.org, 'admin');
  const boss = await val(db, `insert into auth.users (email) values ('boss@x.test') returning id`);
  await db.query('insert into platform_admins (user_id) values ($1)', [boss]);
  const numbers = async () => (await all(db, 'select number from behaviors where org_id = $1 and id = any ($2) order by array_position($2, id)', [w.org, w.b])).map((r) => r.number);
  const add = async (user, extra = '') => (await q(db, user, `insert into behaviors (org_id, title, description${extra && ', number'}) values ($1, 'New', 'One'${extra && `, ${extra}`}) returning number`, [w.org]))[0].number;
  assert.equal(await add(w.champion), 4);
  assert.equal(await add(admin, '4'), 5, 'one already taken is replaced, as when two add at once');
  await db.query('update behaviors set is_draft = true where org_id = $1 and number = 4', [w.org]);
  await db.query('update behaviors set archived = true where org_id = $1 and number = 5', [w.org]);

  // R11.32 sends the number with the form, unchanged, and its Rotation tab changes numbers alone.
  await q(db, w.champion, `update behaviors set number = 1, title = 'Renamed' where id = $1`, [w.b[0]]);
  await assert.rejects(q(db, w.champion, `update behaviors set number = 9, title = 'Moved' where id = $1`, [w.b[0]]), /Rotation tab/);
  await q(db, w.champion, 'update behaviors set number = 1001 where id = $1', [w.b[0]]);
  await q(db, w.champion, 'update behaviors set number = 1 where id = $1', [w.b[0]]);

  for (const [who, id] of [['member', w.m[0]], ['leader', lead]]) {
    await assert.rejects(call(db, id, 'reorder_behaviors', w.org, [w.b[2], w.b[1], w.b[0]]), /champion or admin/, who);
  }
  for (const id of [w.champion, admin, boss]) await call(db, id, 'reorder_behaviors', w.org, [w.b[2], w.b[1], w.b[0]]);
  assert.deepEqual(await numbers(), [3, 2, 1]);
  // The draft takes 2, which the list then steps around.
  await db.query('update behaviors set number = 20 where id = $1', [w.b[1]]);
  await db.query('update behaviors set number = 2 where org_id = $1 and is_draft', [w.org]);
  await call(db, w.champion, 'reorder_behaviors', w.org, [w.b[0], w.b[1], w.b[2]]);
  assert.deepEqual(await numbers(), [1, 3, 4], 'the draft keeps 2 and the archived one 5');

  const other = await world(db);
  await assert.rejects(call(db, w.champion, 'reorder_behaviors', w.org, [w.b[2], other.b[0]]), /list has changed/);
  assert.deepEqual(await numbers(), [1, 3, 4], 'nothing moved');
});

test('small groups show each behavior’s number as it is now, and a finished session keeps what it said', () => {
  const content = { items: [{ key: 'a', title: 'Say it', number: 7, value: 'Candor' }, { key: 'v', kind: 'value', title: 'Care' }, { key: 'l1', title: 'A typed line' }], cuts: [3] };
  const behaviors = [{ id: 'a', number: 2, title: 'Say it' }];
  assert.deepEqual(numbered(content, behaviors, true).items.map((x) => x.title), ['2. Say it', 'Care', 'A typed line']);
  assert.equal(numbered(content, behaviors, false).items[0].title, '7. Say it');
  assert.equal(numbered(content, behaviors, true).items[0].name, 'Say it');
  assert.deepEqual(byNumber([{ number: 12 }, {}, { number: 3 }]).map((x) => x.number), [3, 12, undefined]);
});

test('the top bar reads search (phone), Awards, to-dos, Inbox, Admin, picture, Miles, in the order the keyboard takes', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const foot = app.slice(app.indexOf('const FOOT = ['), app.indexOf('];', app.indexOf('const FOOT = [')));
  assert.deepEqual([...foot.matchAll(/id: '(\w+)'/g)].map((m) => m[1]), ['wall', 'mine', 'admin']);
  const bar = app.slice(app.indexOf('<div className="topnav">'), app.indexOf('</header>', app.indexOf('<div className="topnav">')));
  const at = ['{phoneSearch}', '{foot.map', '<InboxButton', 'adminbtn', '<MeMenu', '<MilesButton'].map((x) => bar.indexOf(x));
  assert.ok(at.every((n, i) => n >= 0 && (!i || n > at[i - 1])), at.join());
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.(topbtn|phonesearch|adminbtn|mebtn)[^{}]*\{[^}]*\border:/, 'nothing reorders them by CSS');
});

test('Miles is told the one item, what was typed, and unsigned suggestions only while settling', () => {
  const view = { values: [{ id: 'v1', name: 'Care' }], items: [{ key: 'b1', kind: 'behavior', name: 'Close the loop', text: 'Say when it is done.', words: [{ w: 'Report back.', proposal: 'p1' }], names: ['Finish it'], comments: ['Too vague'] }], new: [] };
  const said = asked(view, { phase: 'settle', key: 'b1', typed: 'Tell them' });
  assert.match(said, /Close the loop/);
  assert.match(said, /- Report back\./);
  assert.match(said, /- Finish it/);
  assert.match(said, /- Too vague/);
  assert.match(said, /typed so far: Tell them/);
  assert.ok(!said.includes('p1'));
  // Answering reads the review's own content, and never anyone else's suggestions.
  const answer = { content: { values: [{ id: 'v1', name: 'Care', text: 'We look out.' }], items: [{ id: 'b1', title: 'Close the loop', text: 'Say when it is done.' }] }, ideas: [{ body: 'mine' }] };
  const one = asked(answer, { phase: 'answer', key: 'b1' });
  assert.match(one, /THE BEHAVIOR: Close the loop/);
  assert.ok(!one.includes('mine') && !one.includes('We look out.'));
  assert.match(asked(answer, { key: 'v1' }), /THE VALUE: Care/);
  assert.match(asked(answer, { key: 'new:behavior', value_id: 'v1', typed: 'call back' }), /shows the value: Care/);
  assert.equal(asked(answer, { key: 'nope' }), null);
  assert.deepEqual(checked({ wordings: ['a', 'A', '', 'b', 'c', 'd'] }).wordings, ['a', 'b', 'c']);
  assert.deepEqual(checked(null).wordings, []);
});
