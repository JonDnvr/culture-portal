// R11.14: Small groups, Launch your culture and the yearly refresh. Needs PGlite:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-01-27-r11.14-launch.sql';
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

const sid = (db, w, key) => helpers(db).val('select id from system_categories where org_id = $1 and seeded_from = $2', [w.org, key]);
const rid = (db, w, name) => helpers(db).val('select id from rituals where org_id = $1 and name = $2 order by created_at limit 1', [w.org, name]);
const on = (db, w, list) => call(db, w.user, 'set_rollout', w.org, null, list, null);
const offer = (db, w) => db.query(`insert into rollouts (org_id, stage, addons, not_offered) values ($1, 4, array(select key from packages where kind = 'addon' and not starts_off), '{}')
  on conflict (org_id) do update set not_offered = '{}'`, [w.org]);

/** An organization with `people` members and `behaviors` final behaviors, and a package on. */
async function world({ people = 4, behaviors = 6, addons = ['define_culture'] } = {}) {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'Groups');
  await offer(db, w);
  await on(db, w, addons);
  const m = [];
  for (let i = 0; i < people; i += 1) m.push(await member(db, w.org, 'member'));
  for (let i = 1; i <= behaviors; i += 1) await db.query(`insert into behaviors (org_id, number, title, description) values ($1, $2, $3, 'What it looks like')`, [w.org, i, `Behavior ${i}`]);
  return { db, w, m, ...helpers(db) };
}
/** A running session of a system (or a lone ritual), with these people present, and the run opened. */
async function run(t, people, name = 'Pick your favorite and your hardest', { key = 'culture_launch', team = null, by = t.w.user } = {}) {
  const { db, w, val } = t;
  const ritual = await rid(db, w, name);
  const it = await val(`insert into iterations (org_id, system_category_id, held_at, started_at, status, is_draft, recorded_by, run_by, recorded_by_name, live_blocks, team_id, ritual_id)
    values ($1, $2, now(), now(), 'live', false, $3, $3, 'x', $4, $5, $6) returning id`, [w.org, key ? await sid(db, w, key) : null, by, JSON.stringify([{ ritual_id: ritual }]), team, key ? null : ritual]);
  for (const u of people) await db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [it, u]);
  return { it, ritual, id: await call(db, by, 'sg_open', it, ritual) };
}
const view = (t, u, id) => call(t.db, u, 'sg_view', id);
const go = (t, u, fn, ...args) => call(t.db, u, fn, ...args);
const groups = async (t, id) => (await t.all('select grp, count(*)::int n from sg_people where run_id = $1 group by grp order by grp', [id])).map((x) => x.n);
const mark = (t, u, id, key, m = 'first') => go(t, u, 'sg_mark', id, key, m, true);
const keysOf = (v, at = v.at) => v.content.items.slice(at ? v.content.cuts[at - 1] : 0, v.content.cuts[at]).map((x) => x.key);

test('group sizes for 1 to 30: nobody alone, five or fewer together', { skip }, async () => {
  const { val } = helpers(await replay(PGlite, repo));
  for (const per of [4, 6]) {
    for (let n = 1; n <= 30; n += 1) {
      const s = await val('select sg_sizes($1, $2)', [n, per]);
      assert.equal(s.reduce((a, x) => a + x, 0), n, `${n}/${per}`);
      if (n <= 5) assert.equal(s.length, 1, `${n}/${per}`);
      else {
        assert.ok(Math.min(...s) >= (per === 4 ? 3 : 3), `${n}/${per}: ${s}`);
        assert.ok(Math.max(...s) <= per, `${n}/${per}: ${s}`);
        assert.ok(Math.max(...s) - Math.min(...s) <= 1);
      }
    }
  }
});

test('rounds for 1, 5, 6, 11, 12 and 30, never a round of one, values kept together', { skip }, async () => {
  const { val } = helpers(await replay(PGlite, repo));
  const sizes = (cuts) => cuts.map((c, i) => c - (cuts[i - 1] ?? 0));
  for (const [n, want] of [[1, [1]], [5, [5]], [6, [3, 3]], [11, [4, 3, 4]], [12, [4, 4, 4]], [30, [5, 5, 5, 5, 5, 5]]]) {
    const got = sizes(await val('select sg_cuts($1::text[], 5)', [Array(n).fill(null)]));
    assert.equal(got.length, want.length, `${n}`);
    assert.equal(got.reduce((a, x) => a + x, 0), n);
    assert.ok(n === 1 || Math.min(...got) >= 2, `${n}: ${got}`);
  }
  for (let size = 3; size <= 6; size += 1) {
    for (let n = 2; n <= 30; n += 1) {
      const got = sizes(await val('select sg_cuts($1::text[], $2)', [Array.from({ length: n }, (_, i) => `v${i % 3}`).sort(), size]));
      assert.ok(Math.min(...got) >= 2 && Math.max(...got) <= size, `${n}/${size}: ${got}`);
      assert.equal(got.reduce((a, x) => a + x, 0), n);
    }
  }
  assert.deepEqual(await val('select sg_cuts($1::text[], 5)', [['a', 'a', 'a', 'a', 'b', 'b', 'b', 'b']]), [4, 8]);
});

test('make groups, a late joiner, shuffle stops at the first answer, and one person moves', { skip }, async () => {
  const t = await world({ people: 9 });
  const here = [t.w.user, ...t.m.slice(0, 7)];
  const r = await run(t, here);
  await assert.rejects(go(t, t.m[0], 'sg_make', r.id), /Only whoever leads/);
  await go(t, t.w.user, 'sg_make', r.id);
  assert.deepEqual((await groups(t, r.id)).sort(), [4, 4]);
  await go(t, t.w.user, 'sg_make', r.id);
  // Joins later: into the smallest group when they open it.
  await t.db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [r.it, t.m[7]]);
  await go(t, t.m[7], 'sg_open', r.it, r.ritual);
  assert.deepEqual((await groups(t, r.id)).sort(), [4, 5]);
  const v = await view(t, t.m[0], r.id);
  assert.equal(v.groups.length, 1, 'a member sees only their own group');
  assert.ok(v.groups[0].people.includes(t.m[0]));
  assert.equal((await view(t, t.w.user, r.id)).groups.length, 2);
  await mark(t, t.m[0], r.id, keysOf(v)[0]);
  await assert.rejects(go(t, t.w.user, 'sg_make', r.id), /Answers are in/);
  const to = v.grp === 1 ? 2 : 1;
  await assert.rejects(go(t, t.m[0], 'sg_move', r.id, t.m[0], to), /Only whoever leads/);
  await go(t, t.w.user, 'sg_move', r.id, t.m[0], to);
  assert.equal((await view(t, t.m[0], r.id)).grp, to);
});

test('marks are nobody else\u2019s, before and after showing, and no counts show under three', { skip }, async () => {
  const t = await world();
  const r = await run(t, [t.w.user, ...t.m]);
  await go(t, t.w.user, 'sg_make', r.id);
  const [x, y] = keysOf(await view(t, t.w.user, r.id));
  await mark(t, t.m[0], r.id, x);
  await mark(t, t.m[1], r.id, x);
  await mark(t, t.m[0], r.id, y, 'second');
  const mineOnly = async () => {
    for (const [u, n] of [[t.m[2], 0], [t.w.user, 0], [t.m[0], 2]]) {
      assert.equal(await as(t.db, u, async () => (await t.db.query('select count(*)::int n from sg_marks')).rows[0].n), n);
    }
    for (const table of ['sg_people', 'sg_answers']) {
      await assert.rejects(as(t.db, t.w.user, () => t.db.query(`select * from ${table}`)), /permission denied/);
    }
    await assert.rejects(as(t.db, null, () => t.db.query('select * from sg_marks')), /permission denied/);
    for (const fn of ['sg_counts', 'sg_content', 'sg_lock', 'sg_seat']) {
      await assert.rejects(as(t.db, t.w.user, () => t.db.query(`select ${fn}($1${fn === 'sg_counts' ? ', 0, 0' : ''})`, [r.id])), /permission denied/);
    }
  };
  await mineOnly();
  const before = await view(t, t.w.user, r.id);
  assert.deepEqual(before.results, {});
  assert.deepEqual(before.mine, []);
  await go(t, t.w.user, 'sg_show', r.id);
  await mineOnly();
  let res = (await view(t, t.w.user, r.id)).results[0];
  assert.deepEqual([res.first, res.second], [null, null], 'two favorites and one hardest: nothing');
  assert.deepEqual(await go(t, t.w.user, 'sg_hardest', r.it), []);
  await assert.rejects(mark(t, t.m[2], r.id, x), /room is shown/);
  // Three or more: totals only, each kind on its own.
  await go(t, t.w.user, 'sg_step', r.id, 1);
  const [p, q] = keysOf(await view(t, t.w.user, r.id));
  for (const u of t.m.slice(0, 3)) await mark(t, u, r.id, p);
  await mark(t, t.m[0], r.id, q, 'second');
  await go(t, t.w.user, 'sg_show', r.id);
  res = (await view(t, t.m[3], r.id)).results[1];
  assert.deepEqual([res.first, res.second], [{ [p]: 3 }, null]);
  // Going back keeps what was answered.
  await go(t, t.w.user, 'sg_step', r.id, 0);
  assert.equal((await view(t, t.m[0], r.id)).mine.filter((m) => m.round === 0).length, 2);
});

test('one box a group: the last save wins, others see it, and words show without a group', { skip }, async () => {
  const t = await world({ people: 7 });
  const r = await run(t, [t.w.user, ...t.m]);
  await go(t, t.w.user, 'sg_make', r.id);
  const people = await t.all('select user_id, grp from sg_people where run_id = $1', [r.id]);
  const [a, b] = people.filter((p) => p.grp === 1).map((p) => p.user_id);
  const c = people.find((p) => p.grp === 2).user_id;
  await Promise.all([go(t, a, 'sg_write', r.id, 0, 'first words', null, null), go(t, b, 'sg_write', r.id, 0, 'second words', null, null)]);
  assert.equal((await view(t, a, r.id)).box.body, 'second words');
  assert.equal((await view(t, c, r.id)).box, null, 'another group sees nothing of it');
  await go(t, a, 'sg_write', r.id, 0, null, null, true);
  const v = await view(t, a, r.id);
  assert.deepEqual([v.box.body, v.box.ready, v.ready, v.count], ['second words', true, 1, 2]);
  await go(t, c, 'sg_write', r.id, 0, 'their words', null, null);
  await go(t, t.w.user, 'sg_show', r.id);
  assert.deepEqual([...(await view(t, c, r.id)).results[0].words].sort(), ['second words', 'their words']);
  await assert.rejects(go(t, a, 'sg_write', r.id, 0, null, null, false), /room is shown/);
});

test('one person alone still works', { skip }, async () => {
  const t = await world({ people: 0 });
  const r = await run(t, []);
  await go(t, t.w.user, 'sg_make', r.id);
  assert.deepEqual(await groups(t, r.id), [1]);
});

test('uninvited people, outsiders, and a leader outside a team run are refused', { skip }, async () => {
  const t = await world();
  const team = await t.val(`insert into teams (org_id, name) values ($1, 'Ops') returning id`, [t.w.org]);
  await t.db.query('insert into team_members (org_id, team_id, user_id) values ($4, $1, $2), ($4, $1, $3)', [team, t.m[0], t.m[1], t.w.org]);
  const leader = await member(t.db, t.w.org, 'leader');
  const r = await run(t, [t.m[0], t.m[1]], 'Pick your favorite and your hardest', { team, by: t.m[0] });
  const other = await makeOrg(t.db, 'Other');
  for (const u of [t.m[2], leader, t.w.user, other.user]) {
    await assert.rejects(view(t, u, r.id), /can.t open/);
    await assert.rejects(go(t, u, 'sg_open', r.it, r.ritual), /isn.t one you can see/);
    await assert.rejects(go(t, u, 'sg_make', r.id), /can.t open/);
    assert.equal(await as(t.db, u, async () => (await t.db.query('select count(*)::int n from sg_runs')).rows[0].n), 0);
    assert.deepEqual(await as(t.db, u, async () => (await t.db.query('select * from sg_list($1)', [r.it])).rows), []);
  }
  await assert.rejects(view(t, null, r.id), /permission denied/);
  // A member leading their own.
  await go(t, t.m[0], 'sg_make', r.id);
  // An organization-wide session: someone not in it is refused too.
  const open = await run(t, [t.m[0]]);
  await assert.rejects(view(t, t.m[3], open.id), /can.t open/);
});

test('a one-to-one run stays between the two', { skip }, async () => {
  const t = await world({ addons: ['define_culture', 'one_to_ones'] });
  const r = await run(t, [t.m[0], t.m[1]], 'Pick your favorite and your hardest', { key: 'light_check_in', by: t.m[0] });
  await assert.rejects(view(t, t.w.user, r.id), /can.t open/);
});

test('a member leads one with only Brainstorm on, with their own list and no behaviors', { skip }, async () => {
  const t = await world({ addons: ['brainstorm'], behaviors: 0 });
  const made = await t.val(`insert into rituals (org_id, name, filter, settings) values ($1, 'Sort our ideas', 'small_groups', $2) returning id`,
    [t.w.org, JSON.stringify({ step: 'rounds', source: 'list', list: 'One\n\n Two \nThree', size: 3, marks: ['Do', 'Drop'] })]);
  assert.equal(await t.val(`select count(*)::int from rituals where org_id = $1 and filter = 'small_groups' and id <> $2`, [t.w.org, made]), 0, 'no new rituals');
  const r = await run(t, t.m, 'Sort our ideas', { key: null, by: t.m[0] });
  await go(t, t.m[0], 'sg_make', r.id);
  const v = await view(t, t.m[0], r.id);
  assert.deepEqual(v.content.items.map((x) => x.title), ['One', 'Two', 'Three']);
  assert.deepEqual(v.content.marks, ['Do', 'Drop']);
  // Brainstorm off: no new run, and the one there takes nothing more.
  await on(t.db, t.w, []);
  await assert.rejects(go(t, t.m[0], 'sg_mark', r.id, 'l1', 'first', true), /Brainstorm is off/);
  await assert.rejects(as(t.db, t.m[0], () => t.db.query(`insert into iterations (org_id, ritual_id, held_at, status, is_draft, recorded_by, recorded_by_name, live_blocks)
    values ($1, $2, now(), 'live', false, $3, 'x', '[]')`, [t.w.org, made, t.m[0]])), /Brainstorm is off/);
  assert.equal((await view(t, t.m[0], r.id)).content.items.length, 3, 'still readable');
});

test('Draft-tagged behaviors are used when nothing is final; unpublished drafts only in a review', { skip }, async () => {
  const t = await world({ behaviors: 0 });
  await t.db.query(`insert into behaviors (org_id, number, title, description, is_draft, is_example) values
    ($1, 1, 'Tagged one', '', false, true), ($1, 2, 'Tagged two', '', false, true), ($1, 3, 'Secret', 'Not yet', true, false)`, [t.w.org]);
  const secret = await t.val('select id from behaviors where org_id = $1 and number = 3', [t.w.org]);
  for (const [name, key] of [['Pick your favorite and your hardest', 'culture_launch'], ['Practice on real situations', 'culture_launch'], ['Keep, reword, or retire each behavior', 'culture_refresh']]) {
    const r = await run(t, [t.w.user, ...t.m], name, { key });
    for (const made of [false, true]) {
      if (made) await go(t, t.w.user, 'sg_make', r.id);
      for (const u of [t.m[0], t.w.user]) {
        const v = await view(t, u, r.id);
        // A Culture review includes every draft, unpublished ones too (R11.27).
        const review = name === 'Keep, reword, or retire each behavior';
        assert.deepEqual(v.content.items.map((x) => x.title), review ? ['Tagged one', 'Tagged two', 'Secret'] : ['Tagged one', 'Tagged two'], name);
        if (!review) assert.ok(!JSON.stringify(v).includes('Secret'));
      }
    }
    if (name !== 'Keep, reword, or retire each behavior') continue;
    await go(t, t.w.user, 'sg_show', r.id);
    const [a, b] = (await view(t, t.w.user, r.id)).content.items.map((x) => x.key);
    await go(t, t.w.user, 'sg_settle', r.id, a, 'keep');
    await go(t, t.w.user, 'sg_settle', r.id, b, 'reword');
    // Unpublished since the run was made: it doesn't go to the board either.
    await t.db.query('update behaviors set is_draft = true where id = $1', [b]);
    assert.equal(await go(t, t.w.user, 'sg_to_board', r.id), 1);
    assert.equal(await t.val('select count(*)::int from board_cards where behavior_id in ($1, $2)', [b, secret]), 0);
  }
  await t.db.query(`insert into behaviors (org_id, number, title, description) values ($1, 4, 'Final one', ''), ($1, 5, 'Gone', '')`, [t.w.org]);
  await t.db.query('update behaviors set archived = true where org_id = $1 and number = 5', [t.w.org]);
  assert.deepEqual((await t.val(`select sg_items($1, '{}')`, [t.w.org])).map((x) => x.title), ['Final one']);
});

test('words still being typed when the room is shown are taken for ten seconds', { skip }, async () => {
  const t = await world({ people: 7 });
  const r = await run(t, [t.w.user, ...t.m], 'Practice on real situations');
  await go(t, t.w.user, 'sg_make', r.id);
  const inGroup = (g) => t.val('select user_id from sg_people where run_id = $1 and grp = $2 limit 1', [r.id, g]);
  const [a, c] = [await inGroup(1), await inGroup(2)];
  const key = (await view(t, a, r.id)).content.items[0].key;
  await go(t, a, 'sg_write', r.id, 0, 'half a', null, null);
  await go(t, t.w.user, 'sg_show', r.id);
  const seq = (await view(t, a, r.id)).seq;
  await go(t, a, 'sg_write', r.id, 0, 'half a sentence, finished', null, null);
  await go(t, c, 'sg_write', r.id, 0, 'first words of another group', null, null);
  const v = await view(t, t.m[0], r.id);
  assert.deepEqual(v.results[0].groups.map((g) => g.body), ['half a sentence, finished', 'first words of another group']);
  assert.ok(v.seq > seq, 'screens read the results again');
  await assert.rejects(go(t, a, 'sg_write', r.id, 0, null, [key], null), /room is shown/);
  await assert.rejects(go(t, a, 'sg_write', r.id, 0, null, null, true), /room is shown/);
  await assert.rejects(go(t, a, 'sg_write', r.id, 0, 'x', [key], null), /room is shown/);
  const late = await member(t.db, t.w.org, 'member');
  await assert.rejects(go(t, late, 'sg_write', r.id, 0, 'not mine', null, null), /can.t open/);
  // Moving on does not close that screen early.
  await go(t, t.w.user, 'sg_step', r.id, 1);
  await go(t, a, 'sg_write', r.id, 0, 'still in time', null, null);
  await t.db.query(`update sg_runs set shown_at = jsonb_build_object('0', clock_timestamp() - interval '11 seconds') where id = $1`, [r.id]);
  await assert.rejects(go(t, a, 'sg_write', r.id, 0, 'too late', null, null), /room is shown/);
});

test('someone who cannot open Survey gets no scores on Still true?', { skip }, async () => {
  const { surveyScores, surveyWord } = await import('../src/lib/surveyScores.js');
  const scores = [{ behavior_id: 'b', avg_score: '4.25', responses: 5 }];
  let asked = 0;
  const get = async () => { asked += 1; return scores; };
  const plain = { canLead: false, org: { id: 'o' } };
  assert.deepEqual(await surveyScores(plain, get), []);
  assert.equal(asked, 0, 'not even asked for');
  assert.equal(surveyWord(plain, scores, 'b'), '');
  assert.equal(surveyWord({ canLead: true }, await surveyScores({ ...plain, canLead: true }, get), 'b'), 'survey 4.3');
  const t = await world();
  await assert.rejects(go(t, t.m[0], 'pulse_results', t.w.org, null), /Only leaders/);
  const r = await run(t, [t.w.user, ...t.m], 'Keep, reword, or retire each behavior', { key: 'culture_refresh' });
  await go(t, t.w.user, 'sg_make', r.id);
  assert.ok(!/score/i.test(JSON.stringify(await view(t, t.m[0], r.id))), 'the run carries none');
});

test('quick taps take turns: two marks, two picks, and Next pressed twice', { skip }, async () => {
  const { tapQueue, roundMark, pick } = await import('../src/lib/sgTaps.js');
  const t = await world({ people: 3, behaviors: 12 });
  /** A screen as one person's: each change, then the run read again. */
  const screen = async (u, id) => {
    let d = await view(t, u, id);
    const sent = [];
    const tap = tapQueue(async (fn, args) => {
      sent.push(fn);
      const rest = fn === 'sg_mark' ? [args.p_key, args.p_mark, args.p_on] : fn === 'sg_write' ? [args.p_at, null, args.p_picks, null] : [args.p_at];
      await go(t, u, fn, id, ...rest);
      d = await view(t, u, id);
      return true;
    }, () => d);
    return { tap, sent, now: () => d };
  };
  const r = await run(t, [t.w.user, ...t.m]);
  await go(t, t.w.user, 'sg_make', r.id);
  const a = await screen(t.m[0], r.id);
  const [x, y] = keysOf(a.now());
  // Both sent before either has come back.
  await Promise.all([a.tap('sg_mark', roundMark(0, x, 'first'), 0), a.tap('sg_mark', roundMark(0, y, 'second'), 0)]);
  assert.deepEqual(a.now().mine.map((m) => [m.slot, m.key]).sort(), [[0, x], [1, y]]);
  // The same mark twice is on, then off, against what the first left.
  await Promise.all([a.tap('sg_mark', roundMark(0, x, 'first'), 0), a.tap('sg_mark', roundMark(0, x, 'first'), 0)]);
  assert.deepEqual(a.now().mine.map((m) => m.slot).sort(), [0, 1]);

  const lead = await screen(t.w.user, r.id);
  await Promise.all([lead.tap('sg_step', { p_at: 1 }), lead.tap('sg_step', { p_at: 1 })]);
  assert.deepEqual([lead.sent, lead.now().at], [['sg_step'], 1]);
  // Tapped on a screen that has since been left: nothing is sent.
  await lead.tap('sg_show', {}, 0);
  assert.deepEqual(lead.sent, ['sg_step']);

  const s = await run(t, [t.w.user, ...t.m], 'Practice on real situations');
  await go(t, t.w.user, 'sg_make', s.id);
  const b = await screen(t.m[1], s.id);
  const [p, q] = b.now().content.items.map((i) => i.key);
  await Promise.all([b.tap('sg_write', pick(0, p), 0), b.tap('sg_write', pick(0, q), 0)]);
  assert.deepEqual([...b.now().box.picks].sort(), [p, q].sort());
});

test('real situations: edited for the run, answers as Group 1 and 2, only after showing', { skip }, async () => {
  const t = await world({ people: 7 });
  const r = await run(t, [t.w.user, ...t.m], 'Practice on real situations');
  let v = await view(t, t.w.user, r.id);
  assert.equal(v.content.situations.length, 3);
  await go(t, t.w.user, 'sg_setup', r.id, JSON.stringify([{ title: 'Ours', text: 'A late order.' }, { title: '', text: '' }]));
  await go(t, t.w.user, 'sg_make', r.id);
  v = await view(t, t.w.user, r.id);
  assert.deepEqual(v.content.situations.map((s) => s.title), ['Ours']);
  const u = (await t.val('select user_id from sg_people where run_id = $1 and grp = 1 limit 1', [r.id]));
  await go(t, u, 'sg_write', r.id, 0, 'Call them.', [v.content.items[0].key, 'not-there'], null);
  assert.deepEqual((await view(t, u, r.id)).box.picks, [v.content.items[0].key]);
  await go(t, t.w.user, 'sg_show', r.id);
  assert.deepEqual((await view(t, t.m[0], r.id)).results[0].groups.map((g) => [g.body, g.picks.length]), [['Call them.', 1]]);
});

test('still true: counts under three hidden, settling changes no behavior, a member cannot archive, and the new board links', { skip }, async () => {
  const t = await world();
  const r = await run(t, [t.w.user, ...t.m], 'Keep, reword, or retire each behavior', { key: 'culture_refresh' });
  await go(t, t.w.user, 'sg_make', r.id);
  const items = (await view(t, t.w.user, r.id)).content.items;
  const [a, b, c] = items.map((x) => x.key);
  for (const u of t.m.slice(0, 3)) await mark(t, u, r.id, a, 'reword');
  await mark(t, t.m[0], r.id, b, 'retire');
  await assert.rejects(go(t, t.w.user, 'sg_settle', r.id, a, 'keep'), /Show the room/);
  await go(t, t.w.user, 'sg_show', r.id);
  const res = (await view(t, t.m[0], r.id)).results;
  assert.deepEqual([res[a], res[b]], [{ keep: 2, reword: 3, retire: 0 }, { keep: 4, reword: 0, retire: 1 }]);   // in a review, those in the room who left one unmarked count as Keep
  const was = await t.all('select id, title, description, archived from behaviors where org_id = $1 order by number', [t.w.org]);
  await assert.rejects(go(t, t.m[0], 'sg_settle', r.id, a, 'keep'), /Only whoever leads/);
  await assert.rejects(go(t, t.w.user, 'sg_to_board', r.id), /Settle one/);
  for (const [k, choice] of [[a, 'reword'], [b, 'retire'], [c, 'keep']]) await go(t, t.w.user, 'sg_settle', r.id, k, choice);
  assert.deepEqual(await t.all('select id, title, description, archived from behaviors where org_id = $1 order by number', [t.w.org]), was);
  await as(t.db, t.m[0], () => t.db.query('update behaviors set archived = true where id = $1', [b])).catch(() => {});
  assert.equal(await t.val('select archived from behaviors where id = $1', [b]), false);
  await assert.rejects(go(t, t.m[0], 'sg_to_board', r.id), /leading/);
  assert.equal(await go(t, t.w.user, 'sg_to_board', r.id), 2);
  const board = await t.val(`select id from boards where org_id = $1 and scope = 'culture' and status = 'open'`, [t.w.org]);
  assert.deepEqual((await t.all('select behavior_id from board_cards where board_id = $1', [board])).map((x) => x.behavior_id).sort(), [a, c].sort());
  assert.equal(await go(t, t.w.user, 'board_drafts', board), 0, 'no second copy');
  const bv = await go(t, t.w.user, 'board_view', board);
  assert.deepEqual([bv.cards.length, bv.notes.every((n) => n.mine === false)], [2, true]);
});

test('the package lists four systems, off hides them and runs stay readable', { skip }, async () => {
  const t = await world();
  const names = async () => (await t.all('select seeded_from k from system_categories where org_id = $1 and not archived and seeded_from like $2 order by 1', [t.w.org, 'culture%'])).map((x) => x.k);
  const four = ['culture_gather', 'culture_launch', 'culture_refine', 'culture_refresh'];
  assert.deepEqual(await names(), four);
  assert.deepEqual(await t.all(`select seeded_from, board_scope from system_categories where org_id = $1 and seeded_from in ('culture_launch', 'culture_refresh') order by 1`, [t.w.org]),
    [{ seeded_from: 'culture_launch', board_scope: null }, { seeded_from: 'culture_refresh', board_scope: null }]);
  assert.equal(await t.val(`select x.settings ->> 'link' from ritual_systems x join rituals r on r.id = x.ritual_id join system_categories s on s.id = x.system_category_id
    where s.org_id = $1 and s.seeded_from = 'culture_launch' and r.name = 'Meeting invite' limit 1`, [t.w.org]) ?? 'behaviors', 'behaviors');
  assert.equal(await t.val(`select count(*)::int from ritual_systems x join system_categories s on s.id = x.system_category_id
    where s.org_id = $1 and s.seeded_from = 'culture_launch' and x.settings ->> 'link' = 'behaviors'`, [t.w.org]), 1);
  assert.equal(await t.val(`select sum(coalesce(x.minutes, r.minutes))::int from ritual_systems x join rituals r on r.id = x.ritual_id join system_categories s on s.id = x.system_category_id
    where s.org_id = $1 and s.seeded_from = 'culture_launch' and x.part = 'meeting'`, [t.w.org]), 135);
  const r = await run(t, [t.w.user, ...t.m]);
  await go(t, t.w.user, 'sg_make', r.id);
  await on(t.db, t.w, ['brainstorm']);
  assert.deepEqual(await names(), []);
  assert.equal(await t.val(`select count(*)::int from rituals where org_id = $1 and filter = 'small_groups' and not archived`, [t.w.org]), 0);
  assert.equal((await view(t, t.w.user, r.id)).content.items.length, 6);
  await on(t.db, t.w, ['brainstorm', 'define_culture']);
  assert.deepEqual(await names(), four);
  // The first turn-on lists all four before making anything.
  const fresh = await makeOrg(t.db, 'Fresh');
  await offer(t.db, fresh);
  const p = await call(t.db, fresh.user, 'rollout_preview', fresh.org, null, ['define_culture']);
  assert.deepEqual(p.systems.map((s) => s.name), ['Gather', 'Refine', 'Launch your culture', 'Culture review']);
  assert.ok(['Keep, reword, or retire each behavior', 'Pick your favorite and your hardest', 'Choose what to practice first'].every((n) => p.new.includes(n)));
  assert.equal(await t.val(`select count(*)::int from system_categories where org_id = $1 and seeded_from like 'culture%'`, [fresh.org]), 0);
});

test('the migration run twice: organizations with it on get the two systems once, others nothing', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const { all, val } = helpers(db);
  const has = await makeOrg(db, 'Has It');
  const not = await makeOrg(db, 'Not');
  await offer(db, has);
  await on(db, has, ['define_culture']);
  const before = await all('select id from system_categories where org_id = $1 order by id', [not.org]);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  const sys = () => all(`select seeded_from from system_categories where org_id = $1 and seeded_from in ('culture_launch', 'culture_refresh')`, [has.org]);
  assert.equal((await sys()).length, 2);
  await db.query(`update system_categories set archived = true where org_id = $1 and seeded_from = 'culture_refresh'`, [has.org]);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  assert.equal((await sys()).length, 2);
  assert.equal(await val(`select archived from system_categories where org_id = $1 and seeded_from = 'culture_refresh'`, [has.org]), true);
  assert.deepEqual(await all('select id from system_categories where org_id = $1 order by id', [not.org]), before);
});

test('Miles gets the behaviors\u2019 wording only, and his answer is checked', { skip }, async () => {
  const { build } = await import('esbuild');
  const out = await build({ entryPoints: [fileURLToPath(new URL('../supabase/functions/ai-coach/situations.ts', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
    plugins: [{ name: 'no-ai', setup(b) {
      b.onResolve({ filter: /_shared\/ai\.ts$/ }, () => ({ path: 'ai', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export class AiError extends Error {}; export const chat = async (p, m, convo) => { globalThis.__sent = convo; return { text: JSON.stringify({ situations: [{ title: " A ", text: "You wait.", extra: 1 }, { title: "a", text: "again" }, { title: "B" }] }) }; }; export const modelFor = async () => ({}); export const recordRun = async () => {};' }));
    } }] });
  const { situationHelp } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
  const rows = [{ title: 'Unpublished one', description: 'SECRET-DRAFT', is_draft: true }, { title: 'Say it early', description: 'Tell them.', is_draft: false, created_by: 'SECRET-NAME', notes: 'SECRET-NOTE' }];
  const asUser = { from: (table) => ({ select: () => ({ eq: () => ({ order: async () => { assert.equal(table, 'behaviors'); return { data: rows, error: null }; } }) }) }) };
  const got = await situationHelp(asUser, {}, 'org', 'user', { list: null });
  assert.deepEqual(got, { situations: [{ title: 'A', text: 'You wait.' }] });
  const sent = JSON.stringify(globalThis.__sent);
  assert.ok(sent.includes('Say it early') && !sent.includes('SECRET'));
  assert.match(sent, /Never point at a real person/);
});
