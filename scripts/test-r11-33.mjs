// R11.33: survey results with fewer than 3 people, archiving and deleting survey rounds, and a suggested new name in
// the Culture review. Needs PGlite, like test-review.mjs.
import { seenRows, taggedSince } from '../src/lib/seenRows.js';
import test from 'node:test';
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

test('one rule: every one of fewer than three, otherwise three, in threes while open', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const cases = [[0, 1, true, 0], [1, 1, true, 1], [1, 2, true, 0], [2, 2, true, 2], [2, 2, false, 2], [1, 2, false, 0], [0, 0, false, 0],
    [2, 3, false, 0], [3, 3, false, 3], [2, 10, true, 0], [4, 10, true, 3], [5, 10, false, 5]];
  for (const [n, asked, open, want] of cases) assert.equal(Number(await val(db, 'select pulse_shown($1, $2, $3)', [n, asked, open])), want, `${n} of ${asked}, open ${open}`);
  await assert.rejects(q(db, (await world(db)).champion, 'select pulse_shown(1, 1, true)'), /permission denied/);
});

test('two people: nothing shows until both have rated, then it all does, and the round closes', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await small(db);
  assert.equal((await call(db, w.champion, 'pulse_assignment', w.org, true)).asked, 2);
  await rate(db, w, w.champion, 4);
  assert.deepEqual(await counts(db, w, 1), [0, 0, 0]);
  await rate(db, w, w.m[0], 2);
  assert.deepEqual(await counts(db, w, 1), [2, 2, 2]);
  const [open, closed] = await history(db, w);
  assert.deepEqual([open.round, closed.round, closed.asked, Number(closed.avg_score)], [2, 1, 2, 3]);
  assert.equal((await q(db, w.champion, 'select * from pulse_answer_sheets($1, 1)', [w.org])).length, 6);
});

test('two people, closed by hand with one answer: it stays hidden', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await small(db);
  await rate(db, w, w.champion, 4);
  await call(db, w.champion, 'close_pulse_round', w.org);
  assert.deepEqual(await counts(db, w, 1), [0, 0, 0]);
  // The other leaves afterwards: the round still asked two.
  await db.query('update memberships set inactive = true where user_id = $1', [w.m[0]]);
  assert.deepEqual(await counts(db, w, 1), [0, 0, 0]);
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
