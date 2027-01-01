import test from 'node:test';
import assert from 'node:assert/strict';
import { replay } from './db-chain.mjs';
import { keptFor } from '../src/lib/itemCore.js';
import { pathToFileURL, fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const PGlite = process.env.PGLITE ? (await import(pathToFileURL(process.env.PGLITE).href)).PGlite : null;
const skip = !PGlite && 'set PGLITE to run the database tests';

async function world() {
  const db = await replay(PGlite, repo);
  const q = async (s, a) => (await db.query(s, a)).rows;
  const val = async (s, a) => Object.values((await q(s, a))[0] ?? { v: null })[0];
  const as = async (u, fn) => {
    await db.query(`select set_config('test.uid', $1, false)`, [u]);
    await db.exec('set role authenticated');
    try { return await fn(); } finally { await db.exec('reset role'); await db.query(`select set_config('test.uid', '', false)`); }
  };
  const org = await val(`insert into organizations (name, slug, plan, paid_through, billing_cycle) values ('O', 'o', 'unlimited', portal_today() + 30, 'yearly') returning id`);
  const person = async (n) => {
    const u = await val('insert into auth.users (email) values ($1) returning id', [`${n}@example.test`]);
    await q(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'member', $3, $4)`, [org, u, n, `${n}@example.test`]);
    return u;
  };
  const item = (f) => {
    const row = { org_id: org, kind: 'commitment', title: 'T', level: 'person', ...f };
    const k = Object.keys(row);
    return val(`insert into items (${k}) values (${k.map((_, i) => `$${i + 1}`)}) returning id`, k.map((x) => row[x]));
  };
  const leave = (u) => q('select leave_org($1, $2)', [org, u]);
  const sees = (u, id) => as(u, async () => (await q('select 1 from items where id = $1', [id])).length === 1);
  const changes = (u, sql, id, ...a) => as(u, async () => (await q(`${sql} where id = $1 returning id`, [id, ...a])).length === 1);
  return { db, q, val, as, org, person, item, leave, sees, changes };
}

/* What the one who stays can do: see, change, close, take it on. */
async function theirs(w, stayer, id, label) {
  assert.ok(await w.sees(stayer, id), `${label}: sees`);
  assert.ok(await w.changes(stayer, `update items set title = 'Changed'`, id), `${label}: changes`);
  assert.ok(await w.changes(stayer, `update items set state = 'done'`, id), `${label}: closes`);
  assert.ok(await w.changes(stayer, 'update items set owner_id = $2', id, stayer), `${label}: takes it on`);
}

for (const leaves of ['maker', 'other']) {
  test(`when the ${leaves} leaves, the one who stays keeps the item`, { skip }, async () => {
    const w = await world();
    const maker = await w.person('maker'), other = await w.person('other'), third = await w.person('third');
    const gone = leaves === 'maker' ? maker : other, stays = leaves === 'maker' ? other : maker;
    const cases = [];
    // A one-to-one item, owned by either of the two, open and closed.
    for (const owner of [maker, other]) for (const state of ['open', 'done']) {
      cases.push([`one-to-one ${owner === gone ? 'owned by the leaver' : 'owned by the stayer'}, ${state}`,
        await w.item({ owner_id: owner, created_by: maker, requested_by: other, state })]);
    }
    // Private: made by one, owned by the other.
    cases.push(['private, leaver made', await w.item({ level: 'private', created_by: gone, owner_id: stays })]);
    cases.push(['private, leaver owned', await w.item({ level: 'private', created_by: stays, owner_id: gone })]);
    const onlyTheirs = await w.item({ level: 'private', created_by: gone, owner_id: gone });
    await w.leave(gone);
    for (const [label, id] of cases) {
      await theirs(w, stays, id, label);
      assert.equal(await w.sees(third, id), false, `${label}: nobody else`);
    }
    assert.equal(await w.sees(stays, onlyTheirs), false, 'an Only me item of the leaver stays unseen');
  });
}

test('being the one it was for changes nothing while both are still there', { skip }, async () => {
  const w = await world();
  const a = await w.person('a'), b = await w.person('b');
  const id = await w.item({ owner_id: a, created_by: a, requested_by: b });
  assert.equal(await w.changes(b, `update items set title = 'x'`, id), false);
});

test('with nobody named, the other person of the session is named as someone leaves', { skip }, async () => {
  for (const present of [false, true]) {
    const w = await world();
    const a = await w.person('a'), b = await w.person('b'), c = await w.person('c');
    const sys = await w.val(`insert into system_categories (org_id, name, seeded_from) values ($1, 'One-to-one', 'pact') returning id`, [w.org]);
    const rhythm = await w.val(`insert into rhythms (org_id, system_category_id, name, repeats, starts_on, created_by, owner_id) values ($1, $2, 'R', 'weekly', current_date, $3, $3) returning id`, [w.org, sys, a]);
    for (const u of [a, b, c]) await w.q('insert into rhythm_people (rhythm_id, user_id) values ($1, $2)', [rhythm, u]);
    const run = await w.val(`insert into iterations (org_id, rhythm_id, system_category_id, recorded_by) values ($1, $2, $3, $4) returning id`, [w.org, rhythm, sys, a]);
    const id = await w.item({ owner_id: a, created_by: a, source_iteration_id: run });
    assert.equal(await w.val('select requested_by from items where id = $1', [id]), null);
    const unclear = await w.item({ owner_id: a, created_by: a, source_iteration_id: run });
    // Three on the lists and no record of who came: it isn't known, so nobody is named.
    if (present) for (const u of [a, b]) await w.q(`insert into session_people (iteration_id, user_id, status) values ($1, $2, 'present')`, [run, u]);
    else await w.q('delete from rhythm_people where rhythm_id = $1 and user_id = $2', [rhythm, c]);
    await w.leave(a);
    assert.equal(await w.val('select requested_by from items where id = $1', [id]), b);
    assert.equal(await w.val('select requested_by from items where id = $1', [unclear]), b);
    await theirs(w, b, id, present ? 'by who came' : 'by who it is between');
    assert.equal(await w.sees(c, id), false);
  }
});

test('three people and no record of who came names nobody', { skip }, async () => {
  const w = await world();
  const a = await w.person('a'), b = await w.person('b'), c = await w.person('c');
  const sys = await w.val(`insert into system_categories (org_id, name, seeded_from) values ($1, 'One-to-one', 'pact') returning id`, [w.org]);
  const rhythm = await w.val(`insert into rhythms (org_id, system_category_id, name, repeats, starts_on, created_by, owner_id) values ($1, $2, 'R', 'weekly', current_date, $3, $3) returning id`, [w.org, sys, a]);
  for (const u of [a, b, c]) await w.q('insert into rhythm_people (rhythm_id, user_id) values ($1, $2)', [rhythm, u]);
  const run = await w.val(`insert into iterations (org_id, rhythm_id, system_category_id, recorded_by) values ($1, $2, $3, $4) returning id`, [w.org, rhythm, sys, a]);
  const id = await w.item({ owner_id: a, created_by: a, source_iteration_id: run });
  await w.leave(a);
  assert.equal(await w.val('select requested_by from items where id = $1', [id]), null);
  assert.equal(await w.sees(b, id), false);
});

test('the portal offers the same change the database allows', () => {
  const ctx = { userId: 'b', people: [{ user_id: 'b' }, { user_id: 'a', in_org: false }] };
  const i = { level: 'person', requested_by: 'b', owner_id: null, created_by: 'a' };
  assert.equal(keptFor(ctx, i), true);
  assert.equal(keptFor({ ...ctx, people: [{ user_id: 'a' }, { user_id: 'b' }] }, { ...i, owner_id: 'a' }), false);
  assert.equal(keptFor(ctx, { ...i, level: 'org' }), false);
});
