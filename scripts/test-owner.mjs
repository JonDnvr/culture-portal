// R11.30: a behavior has one owner. A leader may claim one nobody owns; only a champion or admin changes it after.
// The typed owner on placements is retired in two steps. The database cases need PGlite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { replay, applyFile } from './db-chain.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-22-r11.30e-owner.sql';
const DROP = '2027-02-23-r11.30f-drop-placement-owner.sql';
const file = (n) => join(repo, 'supabase', 'migrations', n);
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

async function world(db) {
  const org = await val(db, `insert into organizations (slug, name, plan, paid_through, billing_cycle)
    values ('own', 'own', 'unlimited', portal_today() + 30, 'yearly') returning id`);
  const w = { org };
  for (const [key, role] of [['champion', 'champion'], ['admin', 'admin'], ['lead', 'leader'], ['lead2', 'leader'], ['member', 'member']]) {
    w[key] = await val(db, 'insert into auth.users (email) values ($1) returning id', [`${key}@own.test`]);
    await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3, $4, $5)', [org, w[key], role, key, `${key}@own.test`]);
  }
  await db.query(`insert into org_billing (org_id, bundle) values ($1, 'complete') on conflict (org_id) do update set bundle = 'complete'`, [org]);
  w.b = await val(db, `insert into behaviors (org_id, number, title, description) values ($1, 1, 'One', 'Do it.') returning id`, [org]);
  w.sys = await val(db, `insert into system_categories (org_id, name) values ($1, 'Hiring') returning id`, [org]);
  await db.query(`insert into placements (org_id, behavior_id, system_category_id, owner, cadence, artifact) values ($1, $2, $3, 'Chair', 'Weekly', 'A form')`, [org, w.b, w.sys]);
  return w;
}
const owner = (db, w) => val(db, 'select owner_id from behaviors where id = $1', [w.b]);
const notices = async (db, user) => (await all(db, `select kind from notifications where user_id = $1 and kind = 'owner'`, [user])).length;

test('claiming, changing, and what an owner may do', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < '2027-02-22');
  const w = await world(db);
  await applyFile(db, file(NAME));
  await applyFile(db, file(NAME));
  await applyFile(db, file('2027-02-24-r11.30g-nobody.sql'));

  await assert.rejects(call(db, w.member, 'claim_behavior', w.b), /Only a leader/);
  await call(db, w.lead, 'claim_behavior', w.b);
  assert.equal(await owner(db, w), w.lead);
  assert.equal(await notices(db, w.lead), 0, 'no notice for claiming it yourself');
  // The second claim, as when two press at once: the row lock makes it see the first.
  await assert.rejects(call(db, w.lead2, 'claim_behavior', w.b), /lead already owns this/);

  // A leader can't write the row at all, so clearing or replacing changes nothing.
  for (const [who, to] of [[w.lead, null], [w.lead2, w.lead2], [w.member, w.member]]) {
    await q(db, who, 'update behaviors set owner_id = $1 where id = $2 returning id', [to, w.b]);
    assert.equal(await owner(db, w), w.lead);
  }
  // And were a leader ever allowed to write behaviors, the trigger still refuses.
  await db.exec('create policy test_leaders on behaviors for update using (can_lead(org_id)) with check (can_lead(org_id))');
  for (const [who, to] of [[w.lead, null], [w.lead2, w.lead2], [w.lead, w.member]]) {
    await assert.rejects(q(db, who, 'update behaviors set owner_id = $1 where id = $2', [to, w.b]), /champion or admin/);
  }
  await db.exec('drop policy test_leaders on behaviors');

  await q(db, w.champion, 'update behaviors set owner_id = $1 where id = $2', [w.member, w.b]);
  assert.equal(await notices(db, w.member), 1);
  await q(db, w.admin, 'update behaviors set owner_id = $1 where id = $2', [w.lead2, w.b]);
  await assert.rejects(q(db, w.admin, 'update behaviors set owner_id = null where id = $1', [w.b]), /not removed/);
  await db.query('update behaviors set owner_id = null where id = $1', [w.b]);   // maintenance, with no signed-in person
  await call(db, w.lead, 'claim_behavior', w.b);
  await q(db, w.champion, 'update behaviors set owner_id = $1 where id = $2', [w.member, w.b]);
  assert.ok((await all(db, `select 1 from record_events where record_id = $1 and field = 'owner_id'`, [w.b])).length);
  assert.ok((await all(db, `select 1 from record_follows where record_id = $1 and user_id = $2`, [w.b, w.member])).length);

  // The owner writes its practice content, and nothing else.
  await call(db, w.member, 'approve_practice', w.b, '{"quick_tip":"Ask first."}');
  await q(db, w.member, `update behaviors set title = 'Mine now', quick_tip = 'x' where id = $1`, [w.b]);
  assert.deepEqual((await all(db, 'select title, quick_tip from behaviors where id = $1', [w.b]))[0], { title: 'One', quick_tip: 'Ask first.' });
  await assert.rejects(call(db, w.lead, 'approve_practice', w.b, '{"quick_tip":"y"}'), /can.t write/);
  const idea = (await q(db, w.lead, `insert into record_comments (org_id, kind, record_id, user_id, body, part) values ($1, 'behavior', $2, $3, 'Try it daily', 'tip') returning id`, [w.org, w.b, w.lead]))[0].id;
  await assert.rejects(call(db, w.lead2, 'add_idea', idea, null), /admin or champion/);
  await call(db, w.member, 'add_idea', idea, null);

  await db.query('update behaviors set archived = true where id = $1', [w.b]);
  await assert.rejects(call(db, w.member, 'approve_practice', w.b, '{"quick_tip":"z"}'), /can.t write/);
  await db.query('update behaviors set archived = false where id = $1', [w.b]);

  // Leaving the organization leaves it unowned.
  await db.query('select leave_org($1, $2)', [w.org, w.member]);
  assert.equal(await owner(db, w), null);
});

test('the typed owner: not required after the first step, gone after the second', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < '2027-02-22');
  const w = await world(db);
  await applyFile(db, file(NAME));
  const add = async (n) => {
    const b = await val(db, `insert into behaviors (org_id, number, title, description) values ($1, $2, 'B', 'D') returning id`, [w.org, n]);
    await q(db, w.champion, `insert into placements (org_id, behavior_id, system_category_id, cadence, artifact) values ($1, $2, $3, 'Weekly', 'A form')`, [w.org, b, w.sys]);
  };
  const reads = () => q(db, w.member, 'select behavior_id, placement_count from behavior_coverage where org_id = $1', [w.org]);
  await add(2);
  assert.equal((await reads()).length, 2);
  assert.deepEqual((await all(db, `select proname from pg_proc where prosrc ~ 'placements' and prosrc ~ '\\mp\\.owner\\M'`)), []);
  await applyFile(db, file(DROP));
  await applyFile(db, file(DROP));
  await add(3);
  assert.equal((await reads()).length, 3);
  await call(db, w.lead, 'claim_behavior', w.b);
});

test('a set owner can’t be emptied by a signed-in person; leaving and deleting an account still empty it', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f !== DROP);
  const w = await world(db);
  const system = async (name) => val(db, 'insert into system_categories (org_id, name, owner_id) values ($1, $2, $3) returning id', [w.org, name, w.lead]);
  const theme = await val(db, `insert into themes (org_id, title, owner_id) values ($1, 'T', $2) returning id`, [w.org, w.lead]);
  const made = async (who) => {
    const one = (sql, args) => val(db, sql, args);
    return {
      items: await one(`insert into items (org_id, kind, title, owner_id, level, state) values ($1, 'issue', 'I', $2, 'org', 'open') returning id`, [w.org, who]),
      measures: await one(`insert into measures (org_id, name, owner_id) values ($1, 'M' || random(), $2) returning id`, [w.org, who]),
      themes: await one(`insert into themes (org_id, title, owner_id) values ($1, 'T2', $2) returning id`, [w.org, who]),
      initiatives: await one(`insert into initiatives (org_id, theme_id, year, title, owner_id) values ($1, $2, 2027, 'N', $3) returning id`, [w.org, theme, who]),
      rituals: await one(`insert into rituals (org_id, name, applies_to_all, cadence, owner, owner_id) values ($1, 'R' || random(), true, 'Weekly', 'Everyone', $2) returning id`, [w.org, who]),
      system_categories: await one(`insert into system_categories (org_id, name, owner_id) values ($1, 'S' || random(), $2) returning id`, [w.org, who]),
      rhythms: await one(`insert into rhythms (org_id, system_category_id, name, owner_id) values ($1, $2, 'R', $3) returning id`, [w.org, await system('H' + Math.random()), who]),
      behaviors: await one(`insert into behaviors (org_id, number, title, description, owner_id) values ($1, (random() * 100000)::int + 10, 'B', 'D', $2) returning id`, [w.org, who])
    };
  };
  const owners = async (ids) => Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([t, id]) => [t, await val(db, `select owner_id from ${t} where id = $1`, [id])])));
  const empty = (ids) => Object.fromEntries(Object.keys(ids).map((t) => [t, null]));

  const theirs = await made(w.lead2);
  for (const [t, id] of Object.entries(theirs)) {
    await db.query(`select set_config('test.uid', $1, false)`, [w.champion]);
    await assert.rejects(db.query(`update ${t} set owner_id = null where id = $1`, [id]), /not removed/, t);
    await db.query(`update ${t} set owner_id = $1 where id = $2`, [w.member, id]);
    await db.query(`select set_config('test.uid', '', false)`);
  }
  await db.query('select leave_org($1, $2)', [w.org, w.member]);   // leaving and being removed
  assert.deepEqual(await owners(theirs), empty(theirs));

  const gone = await made(w.lead2);
  await db.query('delete from memberships where user_id = $1', [w.lead2]);
  await db.query('delete from auth.users where id = $1', [w.lead2]);
  assert.deepEqual(await owners(gone), empty(gone));
});

test('a draft can be claimed and owned; a real example can’t; a hidden draft stays hidden', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f !== DROP);
  const w = await world(db);
  const flagged = await val(db, `insert into behaviors (org_id, number, title, description, is_example) values ($1, 50, 'F', 'D', true) returning id`, [w.org]);
  const unpublished = await val(db, `insert into behaviors (org_id, number, title, description, is_draft) values ($1, 51, 'U', 'D', true) returning id`, [w.org]);
  await db.query('update organizations set has_example_content = true where id = $1', [w.org]);
  await assert.rejects(q(db, w.lead, 'select claim_behavior($1)', [flagged]), /can’t be owned/);
  await db.query('update organizations set has_example_content = false where id = $1', [w.org]);
  await q(db, w.lead, 'select claim_behavior($1)', [flagged]);
  assert.equal(await val(db, 'select owner_id from behaviors where id = $1', [flagged]), w.lead);
  await q(db, w.champion, 'update behaviors set owner_id = $1 where id = $2', [w.lead2, flagged]);
  assert.equal(await val(db, `select count(*)::int from notifications where user_id = $1 and kind = 'owner' and record_id = $2`, [w.lead2, flagged]), 1);
  await assert.rejects(q(db, w.lead, 'select claim_behavior($1)', [unpublished]), /no longer there/);
});
