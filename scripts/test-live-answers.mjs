// R11.12.1: what is typed into a live session is saved. The database tests need
// PGlite, like test-library.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { saveQueue } from '../src/lib/saveQueue.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-01-24-r11.12.1-live-check-ins.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const insert = async (db, table, row) => {
  const keys = Object.keys(row);
  return (await db.query(`insert into ${table} (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, keys.map((k) => row[k]))).rows[0];
};
const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] ?? { v: null })[0];

/** Runs fn signed in as a user (or anonymous), under RLS. */
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user ?? '']);
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`);
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}

/** One database for all of these, the migration run a second time over it. */
let made;
const world = () => (made ??= (async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  const org = await val(db, `insert into organizations (slug, name, plan, paid_through, execute_enabled) values ('live', 'Live', 'unlimited', current_date + 30, true) returning id`);
  const person = async (name, role = 'member', o = org) => {
    const id = await val(db, 'insert into auth.users (email) values ($1) returning id', [`${name}@x.test`]);
    await insert(db, 'memberships', { org_id: o, user_id: id, role, display_name: name, email: `${name}@x.test` });
    return id;
  };
  const champion = await person('champion', 'champion');
  const [ana, ben, cal, dee, admin] = [await person('ana'), await person('ben'), await person('cal'), await person('dee'), await person('admin', 'admin')];
  const elsewhere = await val(db, `insert into organizations (slug, name) values ('elsewhere', 'Elsewhere') returning id`);
  const stranger = await person('stranger', 'admin', elsewhere);
  await db.query('select seed_r9_systems($1)', [org]);
  await as(db, champion, () => db.query('select set_rollout($1, 4, $2, null)', [org, ['one_to_ones', 'councils', 'thinking_time']]));
  const sys = (k) => val(db, 'select id from system_categories where org_id = $1 and seeded_from = $2', [org, k]);
  const ritual = (await insert(db, 'rituals', { org_id: org, name: 'Ours', filter: 'check_in' })).id;
  await insert(db, 'ritual_systems', { ritual_id: ritual, system_category_id: await sys('pact'), part: 'meeting', position: 9 });
  const rhythm = async (k, people) => {
    const r = await insert(db, 'rhythms', { org_id: org, system_category_id: await sys(k), name: k, starts_at: '09:00', ends_at: '09:50', visibility: 'org' });
    for (const user_id of people) await insert(db, 'rhythm_people', { rhythm_id: r.id, user_id });
    return r.id;
  };
  /** A session, recorded and run by one person. */
  const session = async (k, by, extra = {}) => (await insert(db, 'iterations', {
    org_id: org, system_category_id: await sys(k), recorded_by: by, run_by: by, held_at: new Date().toISOString(), status: 'live', ...extra
  })).id;
  return { db, org, champion, ana, ben, cal, dee, admin, stranger, ritual, rhythm, session, sys };
})());

const write = (w, user, it, answer = 'Words', whose = user) => as(w.db, user, () => w.db.query(
  `insert into session_answers (iteration_id, ritual_id, user_id, answer) values ($1, $2, $3, $4)
   on conflict (iteration_id, ritual_id, user_id) do update set answer = excluded.answer`, [it, w.ritual, whose, answer]));
/** Whose answers this person reads. */
const reads = (w, user, it) => as(w.db, user, async () =>
  (await w.db.query('select user_id from session_answers where iteration_id = $1', [it])).rows.map((r) => r.user_id).sort());
const join = (w, user, it) => as(w.db, user, () => w.db.query(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'late')`, [it, user]));
const end = (w, it, ago) => w.db.query(`update iterations set status = 'closed', ended_at = now() - $2::interval where id = $1`, [it, ago]);
const sorted = (...ids) => ids.sort();
const RLS = /row-level security/;

test('saved while live, and for two minutes after it ends', { skip }, async () => {
  const w = await world();
  const it = await w.session('standup', w.ana);
  await write(w, w.ben, it, 'first');
  await write(w, w.ben, it, 'second');
  assert.deepEqual(await reads(w, w.cal, it), [w.ben], 'an ordinary session is read by members');
  await end(w, it, '1 minute');
  await write(w, w.ben, it, 'last words');
  await write(w, w.cal, it);
  await end(w, it, '3 minutes');
  await assert.rejects(write(w, w.dee, it), RLS);
  await assert.rejects(write(w, w.ben, it, 'too late'), RLS);
  assert.equal(await val(w.db, 'select answer from session_answers where iteration_id = $1 and user_id = $2', [it, w.ben]), 'last words');
});

test('nobody writes another person’s row, and a non-member neither reads nor writes', { skip }, async () => {
  const w = await world();
  const it = await w.session('standup', w.ana);
  await write(w, w.ben, it, 'mine');
  await assert.rejects(write(w, w.cal, it, 'forged', w.ben), RLS);
  await assert.rejects(write(w, w.cal, it, 'forged', w.dee), RLS);
  await as(w.db, w.cal, () => w.db.query('delete from session_answers where iteration_id = $1', [it]));
  assert.deepEqual(await reads(w, w.ben, it), [w.ben]);
  assert.deepEqual(await reads(w, w.stranger, it), []);
  await assert.rejects(write(w, w.stranger, it), RLS);
  await assert.rejects(as(w.db, null, () => w.db.query('select session_pair_sees($1)', [it])), /permission denied/);
});

test('a one-to-one is read by its two people alone', { skip }, async () => {
  const w = await world();
  const h = await w.rhythm('pact', [w.ana, w.ben]);
  const it = await w.session('pact', w.ana, { rhythm_id: h });
  await write(w, w.ana, it);
  await write(w, w.ben, it);
  const two = sorted(w.ana, w.ben);
  assert.deepEqual(await reads(w, w.ana, it), two);
  assert.deepEqual(await reads(w, w.ben, it), two);
  for (const user of [w.cal, w.admin, w.champion]) {
    assert.equal(await as(w.db, user, () => val(w.db, 'select count(*)::int from iterations where id = $1', [it])), 1, 'they can open the session');
    assert.deepEqual(await reads(w, user, it), []);
  }
  await join(w, w.cal, it);
  assert.deepEqual(await reads(w, w.cal, it), [], 'walking in opens nothing');
  await write(w, w.cal, it);
  assert.deepEqual(await reads(w, w.cal, it), [w.cal]);
  // A ritual's own run inside it goes by the session it is part of.
  const child = await w.session('pact', w.cal, { parent_id: it, system_category_id: null, ritual_id: w.ritual, status: 'closed' });
  assert.equal(await as(w.db, w.ben, () => val(w.db, 'select session_pair_sees($1)', [child])), true);
  assert.equal(await as(w.db, w.cal, () => val(w.db, 'select session_pair_sees($1)', [child])), false);
  await end(w, it, '1 day');
  assert.deepEqual((await reads(w, w.admin, it)), []);
});

test('without a rhythm, who came in counts only while that makes two', { skip }, async () => {
  const w = await world();
  const it = await w.session('pact', w.ana);
  await write(w, w.ana, it);
  await join(w, w.ben, it);
  assert.deepEqual(await reads(w, w.ben, it), [w.ana]);
  await join(w, w.cal, it);
  assert.deepEqual(await reads(w, w.cal, it), []);
  assert.deepEqual(await reads(w, w.ana, it), [w.ana]);

  const asked = await w.session('pact', w.ana, { live_invites: [w.ben] });
  await write(w, w.ana, asked);
  await join(w, w.cal, asked);
  assert.deepEqual(await reads(w, w.ben, asked), [w.ana]);
  assert.deepEqual(await reads(w, w.cal, asked), []);
});

test('Thinking time stays one person’s', { skip }, async () => {
  const w = await world();
  const it = await w.session('thinking_time', w.ana);
  await write(w, w.ana, it);
  assert.deepEqual(await reads(w, w.ana, it), [w.ana]);
  for (const user of [w.ben, w.admin]) {
    assert.deepEqual(await reads(w, user, it), []);
    await assert.rejects(write(w, user, it), RLS);
  }
});

test('Run Async is as it was', { skip }, async () => {
  const w = await world();
  const until = new Date(Date.now() + 86400000).toISOString();
  const it = await w.session('standup', w.ana, { status: 'open', async_until: until });
  await write(w, w.ben, it);
  assert.deepEqual(await reads(w, w.cal, it), [w.ben]);
  await w.db.query(`update iterations set status = 'closed', ended_at = now() where id = $1`, [it]);
  await assert.rejects(write(w, w.ben, it, 'after it closed'), RLS);
});

test('typing is saved after a pause, the newest words last', async () => {
  const written = [], states = [];
  const q = saveQueue(async (k, t) => { written.push([k, t]); }, { wait: 5, onState: (k, s) => states.push(s) });
  q.push('a', 'H');
  q.push('a', 'Hello');
  q.push('b', 'Other');
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(written, [['a', 'Hello'], ['b', 'Other']]);
  assert.equal(states.at(-1), 'saved');
});

test('one write at a time; flush waits and writes what came meanwhile', async () => {
  const written = [], gates = [];
  const q = saveQueue((k, t) => new Promise((done) => gates.push(() => { written.push(t); done(); })), { wait: 10000 });
  q.push('a', 'old');
  const first = q.flush();
  q.push('a', 'new');
  const second = q.flush('a');
  assert.equal(gates.length, 1);
  gates[0]();
  await new Promise((r) => setTimeout(r, 5));
  gates[1]();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.deepEqual(written, ['old', 'new']);
});

test('words that fail are kept for a retry', async () => {
  let down = true;
  const written = [], states = [];
  const q = saveQueue(async (k, t) => { if (down) throw new Error('offline'); written.push(t); }, { wait: 10000, onState: (k, s) => states.push(s) });
  q.push('a', 'kept');
  assert.equal(await q.flush(), false);
  assert.equal(states.at(-1), 'error');
  down = false;
  assert.equal(await q.flush('a'), true);
  assert.deepEqual(written, ['kept']);
});

test('discard writes nothing more, and waits for the write on its way', async () => {
  const written = [];
  let finish;
  const q = saveQueue((k, t) => new Promise((done) => { written.push(t); finish = done; }), { wait: 5 });
  q.push('a', 'on its way');
  q.flush();
  q.push('b', 'never');
  let over = false;
  const gone = q.discard().then(() => { over = true; });
  q.push('a', 'nor this');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(over, false);
  finish();
  await gone;
  await q.flush();
  assert.deepEqual(written, ['on its way']);
});
