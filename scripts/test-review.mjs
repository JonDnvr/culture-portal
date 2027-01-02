// R11.27: the Culture review and the one Build your culture list. Needs PGlite, like test-small-groups.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { denverDay } from '../src/lib/dates.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-16-r11.27-review.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

test('the migration applies twice', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
});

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

test('the system is the Culture review, and one is open at a time', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  assert.equal(await val(db, 'select name from system_categories where id = $1', [w.sys]), 'Culture review');
  await assert.rejects(start(db, w, { user: w.m[0] }), /Only leaders/);
  const it = await start(db, w);
  const row = (await all(db, 'select status, live_invites, async_invited from iterations where id = $1', [it]))[0];
  assert.deepEqual([row.status, row.live_invites.length, row.async_invited], ['open', 5, 5]);
  assert.equal(await val(db, `select count(*)::int from notifications where record_kind = 'review' and kind = 'review_open'`), 4);
  await assert.rejects(start(db, w), /already open/);
  const later = new Date(Date.now() + 9 * 86400000).toISOString();
  await assert.rejects(call(db, w.m[0], 'review_until', it, later), /Only whoever leads/);
  await call(db, w.champion, 'review_until', it, later);
  assert.equal((await val(db, 'select async_until from iterations where id = $1', [it])).toISOString(), later);
});

test('answers are private: no table can be read, totals need three, and words carry no name', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const it = await start(db, w);
  for (const t of ['culture_reviews', 'review_marks', 'review_ideas', 'culture_steps']) await assert.rejects(q(db, w.champion, `select * from ${t}`), /permission denied/);
  await call(db, w.m[0], 'review_mark', it, w.b[0], 'reword', 'Say it sooner.', 'Too long.');
  await call(db, w.m[1], 'review_mark', it, w.b[0], 'keep', null, null);
  await call(db, w.m[1], 'review_suggest', it, 'behavior', w.values[1], null, 'Ask how people are');
  await assert.rejects(call(db, w.champion, 'review_settle_view', it), /Close the review first/);
  await assert.rejects(call(db, w.m[0], 'review_settle_view', it), /champion or admin/);
  const mine = await call(db, w.champion, 'review_view', it);
  assert.deepEqual([mine.marks, mine.ideas], [{}, []], 'nobody sees anyone else’s');
  assert.equal(mine.content.items.length, 3);
  assert.ok(mine.content.items.every((x) => x.draft));
  await done(db, w, w.m[0], it);
  await close(db, w, it);
  await assert.rejects(call(db, w.m[1], 'review_mark', it, w.b[1], 'keep', null, null), /closed/);
  let v = await call(db, w.champion, 'review_settle_view', it);
  const one = v.items.find((x) => x.key === w.b[0]);
  assert.equal(one.counts, null, 'two answers show no totals');
  assert.deepEqual(one.words, [{ w: 'Say it sooner.', proposal: null }]);
  assert.deepEqual(one.comments, ['Too long.']);
  assert.ok(!JSON.stringify(v).includes(w.m[0]) && !JSON.stringify(v).includes(w.m[1]), 'no user ids anywhere');
});

test('settle and finish: applied, drafts final, unused words stay in the recap, one recap each', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  // Open proposals are brought in.
  const prop = await val(db, `insert into proposals (org_id, kind, record_id, type, body, user_id) values ($1, 'behavior', $2, 'change', 'From the page.', $3) returning id`, [w.org, w.b[1], w.m[3]]);
  const it = await start(db, w);
  for (const u of w.m.slice(0, 3)) {
    await call(db, u, 'review_mark', it, w.b[0], 'keep', null, null);
    await call(db, u, 'review_mark', it, w.b[2], 'retire', null, 'Overlaps.');
  }
  await call(db, w.m[0], 'review_mark', it, w.b[0], 'reword', 'First wording.', null);
  await call(db, w.m[1], 'review_mark', it, w.b[0], 'reword', 'Second wording.', null);
  await call(db, w.m[0], 'review_mark', it, w.values[0], 'reword', 'Candor, said better.', null);
  await call(db, w.m[0], 'review_suggest', it, 'value', null, 'Curious', 'We ask first.');
  await call(db, w.m[2], 'review_suggest', it, 'behavior', w.values[1], null, 'Finish it');
  await done(db, w, w.m[0], it);
  await close(db, w, it);
  const v = await call(db, w.champion, 'review_settle_view', it);
  assert.deepEqual(v.items.find((x) => x.key === w.b[1]).words, [{ w: 'From the page.', proposal: prop }]);
  assert.deepEqual(v.items.find((x) => x.key === w.b[2]).counts, { keep: 0, reword: 0, retire: 3 });
  const idea = v.new.find((x) => x.kind === 'behavior');
  const choose = (key, c) => call(db, w.champion, 'review_choose', it, key, JSON.stringify(c));
  // Accepted with a small edit: the suggestion it started from is not listed as other wording.
  await choose(w.b[0], { action: 'accept', name: 'Behavior one', text: 'First wording, edited.', from_text: 'First wording.' });
  await choose(w.b[1], { action: 'keep' });
  await choose(w.b[2], { action: 'archive' });
  await choose(idea.key, { action: 'add', name: 'Finish what we start', text: 'Close it out.' });
  assert.equal(await val(db, 'select count(*)::int from behaviors where org_id = $1', [w.org]), 3, 'nothing changes before Finish');
  await call(db, w.champion, 'review_finish', it);
  const b = await all(db, 'select number, title, description, is_example, is_draft, archived from behaviors where org_id = $1 order by number', [w.org]);
  assert.deepEqual(b.map((x) => [x.number, x.title, x.is_example, x.archived]),
    [[1, 'Behavior one', false, false], [2, 'Behavior 2', false, false], [3, 'Behavior 3', true, true], [4, 'Finish what we start', false, false]]);
  assert.equal(await val(db, 'select state from proposals where id = $1', [prop]), 'not_chosen');
  assert.deepEqual(await all(db, `select body from proposals where org_id = $1 and state = 'open'`, [w.org]), [], 'a review makes no proposals');
  assert.ok((await val(db, `select count(*)::int from record_events where kind = 'behavior' and record_id = $1 and field = 'description' and by = $2`, [w.b[0], w.champion])) > 0, 'history');
  const recap = await call(db, w.m[0], 'review_recap', it);
  assert.equal(recap.changed.length, 1);
  assert.equal(recap.added.length, 1);
  assert.equal(recap.archived.length, 1);
  assert.deepEqual(recap.kept, { behaviors: 1, values: 0 });
  assert.deepEqual(recap.values.map((x) => [x.title, x.note]), [['Curious', 'Not now']]);
  assert.deepEqual(recap.other.map((x) => [x.title, x.proposals ?? x.lines]), [['Candor', ['Candor, said better.']], ['1. Behavior one', ['Second wording.']]]);
  assert.equal(await val(db, `select count(*)::int from notifications where kind = 'review_recap'`), 3, 'each who answered');
  await assert.rejects(call(db, w.champion, 'review_finish', it), /finished/);
});

test('values only, behaviors with no value, and an organization with no values', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const it = await start(db, w, { what: 'values' });
  await assert.rejects(call(db, w.m[0], 'review_mark', it, w.b[0], 'keep', null, null), /isn’t up|isn.t up/);
  await call(db, w.m[0], 'review_mark', it, w.values[0], 'keep', null, null);
  const bare = await world(db);
  await db.query('delete from behavior_values where behavior_id = any ($1)', [bare.b]);
  await db.query('delete from values_ where org_id = $1', [bare.org]);
  const it2 = await start(db, bare);
  const v = await call(db, bare.m[0], 'review_view', it2);
  assert.deepEqual([v.content.values, v.content.items.map((x) => x.value_id)], [[], [null, null, null]]);
});

test('live: the room marks values too, counts in the review, and can be settled after it ends', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const it = await start(db, w, { how: 'live' });
  for (const u of [w.champion, ...w.m.slice(0, 3)]) await db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present') on conflict do nothing`, [it, u]);
  const run = await call(db, w.champion, 'sg_open', it, w.ritual);
  await call(db, w.champion, 'sg_make', run);
  const sg = await call(db, w.champion, 'sg_view', run);
  assert.deepEqual(sg.content.items.map((x) => x.kind), ['value', 'behavior', 'behavior', 'value', 'behavior']);
  for (const u of w.m.slice(0, 3)) await call(db, u, 'sg_mark', run, w.values[0], 'reword', true);
  await call(db, w.m[0], 'review_mark', it, w.values[0], 'reword', 'Better words.', null);
  await call(db, w.champion, 'sg_show', run);
  await db.query(`update iterations set status = 'closed', ended_at = now() where id = $1`, [it]);
  await call(db, w.champion, 'sg_settle', run, w.values[0], 'keep');
  const v = await call(db, w.champion, 'review_settle_view', it);
  const x = v.items.find((i) => i.key === w.values[0]);
  assert.deepEqual([x.counts, x.room, x.words.map((y) => y.w)], [{ keep: 1, reword: 3, retire: 0 }, 'keep', ['Better words.']]);   // the champion was in the room and marked nothing
});

test('one list: the steps, a later round, marking a step, and Launch optional once launched', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, { drafts: false });
  const steps = async () => (await call(db, w.champion, 'culture_program', w.org)).steps;
  await db.query(`update behaviors set is_draft = true, created_at = now() - interval '5 days' where org_id = $1`, [w.org]);
  let s = await steps();
  assert.deepEqual(Object.keys(s).sort(), ['gather', 'howto', 'launch', 'practice', 'refine', 'review', 'settle']);
  assert.deepEqual([s.gather.done, s.refine.done], [false, false]);
  await assert.rejects(call(db, w.m[0], 'set_culture_step', w.org, 'gather', 'imported'), /champion or admin/);
  await call(db, w.champion, 'set_culture_step', w.org, 'gather', 'imported');
  await call(db, w.champion, 'set_culture_step', w.org, 'refine', 'document');
  s = await steps();
  assert.deepEqual([s.gather.done, s.gather.how, s.refine.how, s.refine.note], [true, 'imported', 'document', '0 values and 3 behaviors']);
  // Round one: all five done, then the next review starts round two.
  const ran = (key) => db.query(`insert into iterations (org_id, system_category_id, held_at, recorded_by)
    values ($1, (select id from system_categories where org_id = $1 and seeded_from = $2), now() - interval '1 hour', $3)`, [w.org, key, w.champion]);
  await db.query(`update behaviors set is_draft = false where org_id = $1`, [w.org]);
  await ran('culture_refresh'); await ran('culture_launch');
  await db.query(`insert into iterations (org_id, ritual_id, held_at, recorded_by) values ($1, (select id from rituals where org_id = $1 and applies_to_all), now() - interval '1 hour', $2)`, [w.org, w.champion]);
  s = await steps();
  assert.ok(s.review.done && s.launch.done && s.practice.done && !s.launch.optional);
  await start(db, w);
  const p = await call(db, w.champion, 'culture_program', w.org);
  assert.equal(p.round, 2);
  assert.deepEqual([p.steps.review.done, p.steps.review.before, p.steps.gather.before, p.steps.launch.optional], [false, false, true, true]);
});

test('the yearly notice: a year after the last finished review, for the champion, put off a month', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const due = async (u = w.champion) => (await call(db, u, 'review_status', w.org)).due;
  assert.equal(await due(), false);
  const it = await start(db, w);
  await close(db, w, it);
  await db.query(`update culture_reviews set finished_at = now() - interval '13 months' where iteration_id = $1`, [it]);
  assert.equal(await due(), true);
  assert.equal(await due(w.m[0]), false);
  await call(db, w.champion, 'dismiss_notice', `reviewdue:${w.org}`);
  assert.equal(await due(), false);
  await db.query(`update notice_dismissals set at = now() - interval '31 days'`);
  assert.equal(await due(), true);
});

test('a review is done once it closes with answers, and settled once finished; an older run without one is both', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const state = async () => {
    const s = (await call(db, w.champion, 'culture_program', w.org)).steps;
    const f = await val(db, 'select trial_facts($1, $2)', [w.org, w.champion]);
    return [s.review.done, s.settle.done, f.reviewed, f.settled];
  };
  const it = await start(db, w);
  await call(db, w.m[0], 'review_mark', it, w.b[0], 'keep', null, null);
  await close(db, w, it);
  // trial_facts answers for a trial only.
  await db.query(`update organizations set trial_ends_at = portal_today() + 20, paid_through = null, billing_cycle = null where id = $1`, [w.org]);
  await db.query('update rollouts set trial_path = true where org_id = $1', [w.org]);
  assert.deepEqual(await state(), [true, false, true, false], 'closed, not settled');
  await call(db, w.champion, 'review_finish', it);
  assert.deepEqual(await state(), [true, true, true, true]);
  const old = await world(db);
  await db.query(`insert into iterations (org_id, system_category_id, held_at, recorded_by) values ($1, $2, now() - interval '1 hour', $3)`, [old.org, old.sys, old.champion]);
  await db.query('delete from culture_reviews where org_id = $1', [old.org]);
  const both = (await call(db, old.champion, 'culture_program', old.org)).steps;
  assert.deepEqual([both.review.done, both.settle.done], [true, true]);
});

test('suggested behaviors not added are listed in the recap, with their value and no name', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const it = await start(db, w);
  await call(db, w.m[0], 'review_suggest', it, 'behavior', w.values[1], null, 'Left undecided');
  await call(db, w.m[1], 'review_suggest', it, 'behavior', null, null, 'Turned away');
  await call(db, w.m[2], 'review_suggest', it, 'behavior', w.values[0], null, 'Taken up');
  await close(db, w, it);
  const v = await call(db, w.champion, 'review_settle_view', it);
  const key = (t) => v.new.find((x) => x.text === t).key;
  await call(db, w.champion, 'review_choose', it, key('Turned away'), JSON.stringify({ action: 'not_now' }));
  await call(db, w.champion, 'review_choose', it, key('Taken up'), JSON.stringify({ action: 'add', name: 'Taken up', text: 'Taken up' }));
  await call(db, w.champion, 'review_finish', it);
  const recap = await call(db, w.m[0], 'review_recap', it);
  assert.deepEqual(recap.ideas.map((x) => [x.title, x.value]).sort(), [['Left undecided', 'Care'], ['Turned away', null]]);
});

test('the wording names values and the review, only in copies nobody edited', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const w = await world(db);
  const rid = await val(db, `select id from rituals where org_id = $1 and library_key = 'dyc_still'`, [w.org]);
  const other = await world(db);
  await db.query(`update rituals set practice = 'Ours: once a year, take each behavior in turn.' where org_id = $1 and library_key = 'dyc_still'`, [other.org]);
  await db.query(`update system_categories set description = 'Our own words.' where org_id = $1 and seeded_from = 'build_culture'`, [other.org]);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
  const practice = await val(db, 'select practice from rituals where id = $1', [rid]);
  assert.match(practice, /Take each value and behavior in turn\./);
  assert.match(await val(db, `select practice from ritual_library where key = 'dyc_still'`), /Take each value and behavior in turn\./);
  assert.match(await val(db, `select description from system_categories where org_id = $1 and seeded_from = 'build_culture'`, [w.org]), /review them as a team/);
  assert.equal(await val(db, `select practice from rituals where org_id = $1 and library_key = 'dyc_still'`, [other.org]), 'Ours: once a year, take each behavior in turn.');
  assert.equal(await val(db, `select description from system_categories where org_id = $1 and seeded_from = 'build_culture'`, [other.org]), 'Our own words.');
  const fresh = await world(db);
  assert.match(await val(db, `select description from system_categories where org_id = $1 and seeded_from = 'build_culture'`, [fresh.org]), /review them as a team/);
});

test('a step’s day is the local one, not the UTC one', () => {
  assert.equal(denverDay('2026-12-30T03:00:00Z'), '2026-12-29');
});

test('the boards leave an archived value alone, and naming it on a values board brings it back', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
  const w = await world(db);
  const [candor, care] = w.values;
  await db.query('update values_ set archived = true where id = $1', [candor]);
  const sys = await val(db, `select id from system_categories where org_id = $1 and seeded_from = 'culture_gather'`, [w.org]);
  const it = await val(db, `insert into iterations (org_id, system_category_id, held_at, started_at, status, is_draft, recorded_by, run_by, recorded_by_name, live_blocks)
    values ($1, $2, now(), now(), 'live', false, $3, $3, 'x', '[]') returning id`, [w.org, sys, w.champion]);
  await done(db, w, w.champion, it);
  const board = await call(db, w.champion, 'board_join', it);

  await call(db, w.champion, 'board_values_start', board);
  assert.deepEqual((await all(db, 'select name from board_values where board_id = $1', [board])).map((x) => x.name), ['Care']);

  const note = await call(db, w.champion, 'board_add', board, 'Speak plainly');
  const card = (await call(db, w.champion, 'board_view', board)).notes.find((n) => n.id === note).card;
  await call(db, w.champion, 'board_choose', board, card, 'in');

  // A new value proposed from the board hangs on a value still in use.
  await db.query('update values_ set position = -1 where id = $1', [candor]);
  await call(db, w.champion, 'board_send', board, [card], null, null, true);
  const p = (await all(db, `select id, record_id from proposals where org_id = $1 and type = 'new_value'`, [w.org]))[0];
  assert.equal(p.record_id, care);

  await call(db, w.champion, 'board_drafts', board);
  const other = await call(db, w.champion, 'board_value', board, null, 'candor');
  const mine = await val(db, `select id from board_values where board_id = $1 and name = 'Care'`, [board]);
  const second = await call(db, w.champion, 'board_add', board, 'Ask first');
  const card2 = (await call(db, w.champion, 'board_view', board)).notes.find((n) => n.id === second).card;
  await call(db, w.champion, 'board_choose', board, card2, 'in');
  await call(db, w.champion, 'board_drafts', board);
  await call(db, w.champion, 'board_place', board, [card], other);
  await call(db, w.champion, 'board_place', board, [card2], mine);
  await call(db, w.champion, 'board_save_values', board);
  assert.equal(await val(db, 'select archived from values_ where id = $1', [candor]), false);
  assert.equal(await val(db, `select count(*)::int from values_ where org_id = $1 and lower(name) = 'candor'`, [w.org]), 1);

  // An archived name is free for an adopted value.
  await db.query('update values_ set archived = true where id = $1', [candor]);
  await call(db, w.champion, 'adopt_value_proposal', p.id, 'Candor', 'Say it kindly.', null);
  assert.equal(await val(db, `select count(*)::int from values_ where org_id = $1 and name = 'Candor' and not archived`, [w.org]), 1);
});

test('examples: in the review, removable, gone as a tag after Finish, and the rest counted before it goes', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await db.query('update organizations set has_example_content = true where id = $1', [w.org]);
  const own = await val(db, `insert into behaviors (org_id, number, title, description) values ($1, 4, 'Ours', 'Our own.') returning id`, [w.org]);
  const sys = await val(db, `insert into system_categories (org_id, name, is_example) values ($1, 'Example system', true) returning id`, [w.org]);
  const used = await val(db, `insert into system_categories (org_id, name, is_example) values ($1, 'Used system', true) returning id`, [w.org]);
  await db.query(`insert into iterations (org_id, system_category_id, held_at, recorded_by) values ($1, $2, now(), $3)`, [w.org, used, w.champion]);
  await db.query(`insert into stories (org_id, behavior_id, body, author_id, author_name, is_example) values ($1, $2, 'Made up.', $3, 'A', true)`, [w.org, w.b[0], w.champion]);
  await db.query(`insert into stories (org_id, behavior_id, body, author_id, author_name) values ($1, $2, 'Real.', $3, 'A')`, [w.org, w.b[1], w.champion]);

  const it = await start(db, w);
  const shown = await call(db, w.m[0], 'review_view', it);
  assert.equal(shown.content.items.length, 4, 'examples are in the review beside their own');
  await done(db, w, w.m[0], it);
  await close(db, w, it);

  await assert.rejects(call(db, w.m[0], 'remove_example', 'behavior', w.b[0]), /Only a champion/);
  await assert.rejects(call(db, w.champion, 'remove_example', 'behavior', own), /isn.t an example/);
  assert.equal(await call(db, w.champion, 'remove_example', 'behavior', w.b[0]), 'removed');
  assert.equal(await call(db, w.champion, 'remove_example', 'behavior', w.b[1]), 'archived', 'a real story stays');
  assert.equal(await val(db, `select count(*)::int from stories where body = 'Real.'`), 1);

  const counts = await call(db, w.champion, 'example_leftovers', w.org);
  assert.equal(counts.systems, 1, 'a system with a real session is not counted');
  await call(db, w.champion, 'review_finish', it);
  assert.equal(await val(db, 'select has_example_content from organizations where id = $1', [w.org]), false);
  assert.equal(await val(db, 'select count(*)::int from system_categories where id = $1', [sys]), 1, 'kept until asked');
  assert.equal(await call(db, w.champion, 'remove_other_examples', w.org), Object.values(counts).reduce((a, b) => a + b, 0));
  assert.deepEqual(await call(db, w.champion, 'example_leftovers', w.org), {});
  assert.equal(await val(db, 'select count(*)::int from system_categories where id = any ($1)', [[sys, used]]), 1);
  assert.equal(await val(db, 'select count(*)::int from behaviors where id = $1', [w.b[2]]), 1, 'an unsettled one stays, as a draft');
  assert.equal(await val(db, 'select count(*)::int from iterations where system_category_id = $1', [used]), 1);
});

test('with Gather and Refine recorded as imported and no review yet, a review opens, is answered, and settles', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  for (const step of ['gather', 'refine']) await call(db, w.champion, 'set_culture_step', w.org, step, 'imported');
  assert.equal(await val(db, 'select count(*)::int from culture_reviews'), 0);
  const it = await start(db, w);
  await call(db, w.m[0], 'review_mark', it, w.b[0], 'reword', 'Say it sooner.', 'Too long.');
  await done(db, w, w.m[0], it);
  await close(db, w, it);
  await call(db, w.champion, 'review_settle_view', it);
  await call(db, w.champion, 'review_choose', it, w.b[0], JSON.stringify({ action: 'accept', name: 'Behavior 1', text: 'Say it sooner.' }));
  await call(db, w.champion, 'review_finish', it);
  assert.equal(await val(db, 'select description from behaviors where id = $1', [w.b[0]]), 'Say it sooner.');
});
