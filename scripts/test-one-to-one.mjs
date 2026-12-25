// R11.11.1: Lightweight check-in, Decision rights, and what counts as a
// one-to-one. The database tests need PGlite, like test-library.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { ONE_TO_ONE_SYSTEMS, ONE_TO_ONE_RITUALS, isOneToOne, captureOn, oneToOneWithoutRhythm } from '../supabase/functions/_shared/oneToOne.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-01-22-r11.11.1-one-to-one-rituals.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const OLD = 'Weekly, about 50 minutes. The direct report leads.';
const NEW = 'Weekly, about 55 minutes. The direct report leads.';
const PACT = ['Topics', 'People first', 'Accountability', 'Decision rights', 'Coaching', 'Transparent feedback'];
const LIGHT = 'Lightweight check-in';

const helpers = (db) => {
  const all = async (sql, args) => (await db.query(sql, args)).rows;
  const one = async (sql, args) => (await all(sql, args))[0];
  const val = async (sql, args) => Object.values((await one(sql, args)) ?? { v: null })[0];
  return { all, one, val };
};
const insert = async (db, table, row) => {
  const keys = Object.keys(row);
  const v = keys.map((k) => (Array.isArray(row[k]) && k === 'live_blocks' ? JSON.stringify(row[k]) : row[k]));
  return (await db.query(`insert into ${table} (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, v)).rows[0];
};

async function makeOrg(db, name) {
  const { val } = helpers(db);
  const org = await val('insert into organizations (slug, name) values ($1, $2) returning id', [name.toLowerCase().replace(/\W+/g, '-'), name]);
  const user = await val('insert into auth.users (email) values ($1) returning id', [`champion@${org}.test`]);
  await db.query(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'champion', 'Champion', $3)`, [org, user, `champion@${org}.test`]);
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  await db.query('select seed_r9_systems($1)', [org]);
  const sys = (k) => val('select id from system_categories where org_id = $1 and seeded_from = $2', [org, k]);
  const rit = (n) => val('select id from rituals where org_id = $1 and name = $2', [org, n]);
  return { org, user, sys, rit };
}
const agenda = async (db, system) => (await db.query(
  `select r.name from ritual_systems rs join rituals r on r.id = rs.ritual_id where rs.system_category_id = $1 and rs.part = 'meeting' order by rs.position`, [system])).rows.map((x) => x.name);
const SNAPSHOT = ['ritual_library', 'rituals', 'ritual_systems', 'system_categories', 'record_events', 'iterations', 'rhythms', 'data_marks'];
const snapshot = async (db) => Object.fromEntries(await Promise.all(SNAPSHOT.map(async (t) =>
  [t, (await db.query(`select to_jsonb(x)::text j from ${t} x order by 1`)).rows.map((r) => r.j)])));

test('a new organization has both', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { one, val } = helpers(db);
  const { org, sys, rit } = await makeOrg(db, 'New Org');
  assert.deepEqual(await agenda(db, await sys('pact')), PACT);
  assert.equal(await val('select description from system_categories where id = $1', [await sys('pact')]), NEW);
  const light = await one('select name, description from system_categories where id = $1', [await sys('light_check_in')]);
  assert.deepEqual(light, { name: LIGHT, description: 'Weekly, 15 minutes. A manager and one team member.' });
  assert.deepEqual(await agenda(db, await sys('light_check_in')), [LIGHT]);
  const check = await one('select filter, minutes, settings, practice_shows, practice, seeded_from from rituals where id = $1', [await rit(LIGHT)]);
  assert.deepEqual([check.filter, check.minutes, check.practice_shows, check.seeded_from], ['discussion', 15, 'open', 'light_check_in']);
  assert.deepEqual(check.settings.prompts, ['How are you, really?', 'How do you feel about last week?', 'What are you doing this week?', 'How can I help?']);
  assert.match(check.practice, /Marcus Buckingham's book \*Love \+ Work\*\.$/);
  const rights = await one('select filter, minutes, settings, practice_shows, practice from rituals where org_id = $1 and name = $2', [org, 'Decision rights']);
  assert.deepEqual([rights.filter, rights.minutes, rights.practice_shows, rights.settings.prompts.length], ['discussion', 5, 'open', 3]);
  assert.match(rights.practice, /\n1\. \*\*Decide and act\.\*\*/);
  assert.equal(await val(`select sum(coalesce(rs.minutes, r.minutes))::int from ritual_systems rs join rituals r on r.id = rs.ritual_id
                           where rs.system_category_id = $1 and rs.part = 'meeting'`, [await sys('pact')]), 55);
  const once = await snapshot(db);
  await db.query('select seed_r9_systems($1)', [org]);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  assert.deepEqual(await snapshot(db), once);
});

test('organizations already here get both once, keeping what they changed', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const { val, all } = helpers(db);
  const plain = await makeOrg(db, 'Plain');
  const changed = await makeOrg(db, 'Changed');
  const moved = await makeOrg(db, 'No Accountability');
  const archived = await makeOrg(db, 'Archived');
  const own = await makeOrg(db, 'Own');
  // Changed: Accountability renamed and moved to the end, a ritual of their own, their own description.
  const pact = await changed.sys('pact');
  await db.query(`update rituals set name = 'Promises' where id = $1`, [await changed.rit('Accountability')]);
  await db.query(`update ritual_systems set position = 9 where system_category_id = $1 and ritual_id = $2`, [pact, await changed.rit('Promises')]);
  await db.query(`update system_categories set description = 'Ours.' where id = $1`, [pact]);
  await db.query('delete from ritual_systems where system_category_id = $1 and ritual_id = $2', [await moved.sys('pact'), await moved.rit('Accountability')]);
  await db.query('update system_categories set archived = true where id = $1', [await archived.sys('pact')]);
  await insert(db, 'rituals', { org_id: own.org, name: 'decision rights', filter: 'discussion' });
  await insert(db, 'system_categories', { org_id: own.org, name: LIGHT, description: 'Theirs.' });
  // A session running now, and a rhythm with its own times.
  const blocks = (await all(`select ritual_id from ritual_systems where system_category_id = $1 and part = 'meeting' order by position`, [await plain.sys('pact')]))
    .map((x) => ({ ritual_id: x.ritual_id, min: 10 }));
  await insert(db, 'rhythms', { org_id: plain.org, system_category_id: await plain.sys('pact'), name: 'Us', starts_at: '09:00', ends_at: '09:50' });
  await insert(db, 'iterations', { org_id: plain.org, system_category_id: await plain.sys('pact'), recorded_by: plain.user, status: 'live', live_blocks: blocks, current_block: blocks[0].ritual_id });
  const running = await snapshot(db);

  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);

  const after = await snapshot(db);
  assert.deepEqual(after.iterations, running.iterations);
  assert.deepEqual(after.rhythms, running.rhythms);
  assert.deepEqual(await agenda(db, await plain.sys('pact')), PACT);
  assert.deepEqual(await agenda(db, await plain.sys('light_check_in')), [LIGHT]);
  assert.equal(await val('select description from system_categories where id = $1', [await plain.sys('pact')]), NEW);
  assert.deepEqual(await agenda(db, pact), ['Topics', 'People first', 'Coaching', 'Transparent feedback', 'Promises', 'Decision rights']);
  assert.equal(await val('select description from system_categories where id = $1', [pact]), 'Ours.');
  assert.deepEqual(await agenda(db, await moved.sys('pact')), ['Topics', 'People first', 'Coaching', 'Transparent feedback', 'Decision rights']);
  assert.ok(!(await agenda(db, await archived.sys('pact'))).includes('Decision rights'));
  assert.equal(await val('select description from system_categories where id = $1', [await archived.sys('pact')]), OLD);
  assert.ok(await archived.rit('Decision rights'), 'there to add where they like');
  assert.equal(await val(`select count(*)::int from rituals where org_id = $1 and lower(name) = 'decision rights'`, [own.org]), 1);
  assert.ok(!(await agenda(db, await own.sys('pact'))).some((n) => /decision/i.test(n)));
  assert.equal(await own.sys('light_check_in'), null, 'their system of that name stays theirs');
  assert.ok(await own.rit(LIGHT));
  assert.deepEqual(await all(`select distinct via, by from record_events where via = 'migration'`), [{ via: 'migration', by: null }]);

  // Archived, renamed and edited since: a second run adds nothing and undoes nothing.
  await db.query(`update rituals set archived = true where id = $1`, [await plain.rit('Decision rights')]);
  await db.query(`update rituals set name = 'Monday hello', practice = 'Ours.' where id = $1`, [await plain.rit(LIGHT)]);
  await db.query(`update system_categories set archived = true, name = 'Hello' where id = $1`, [await plain.sys('light_check_in')]);
  await db.query('delete from ritual_systems where ritual_id = $1', [await moved.rit('Decision rights')]);
  const once = await snapshot(db);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  assert.deepEqual(await snapshot(db), once);
});

test('the client, the functions and the database agree on what a one-to-one is', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val } = helpers(db);
  for (const k of [...ONE_TO_ONE_SYSTEMS, ...ONE_TO_ONE_RITUALS, 'leadership_team', 'standup', null]) {
    assert.equal(await val('select is_one_to_one($1)', [k]), isOneToOne({ seeded_from: k }), `system ${k}`);
    assert.equal(await val('select is_one_to_one(null, $1)', [k]), isOneToOne(null, { seeded_from: k }), `ritual alone ${k}`);
  }
});

test('Miles and the weekly email never see the check-in, as a system or run alone', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val } = helpers(db);
  const w = await makeOrg(db, 'Private');
  const held_at = new Date(Date.now() - 3 * 864e5).toISOString();
  const meeting = async (f) => (await insert(db, 'iterations', { org_id: w.org, recorded_by: w.user, held_at, status: 'closed', ...f })).id;
  const system = await w.sys('light_check_in');
  const inSystem = await meeting({ system_category_id: system });
  const alone = await meeting({ ritual_id: await w.rit(LIGHT) });
  const other = await meeting({ ritual_id: await w.rit('People first') });
  const open = (id) => val('select miles_run_open($1, $2)', [w.org, id]);
  assert.deepEqual([await open(inSystem), await open(alone), await open(other)], [false, false, true]);
  assert.equal(await val(`select miles_record($1, 'system', $2)`, [w.org, system]), null);

  await db.query('update organizations set execute_enabled = true where id = $1', [w.org]);
  const behavior = (await insert(db, 'behaviors', { org_id: w.org, number: 1, title: 'Listen', description: 'Listen first.' })).id;
  const raise = (source, f) => insert(db, 'items', { org_id: w.org, kind: 'issue', created_by: w.user, behavior_ids: [behavior], source_iteration_id: source, title: 'LEAK', ...f });
  const three = async (sources, f) => { for (const [n, source] of sources.entries()) await raise(source, { created_at: new Date(Date.now() - (3 + n) * 864e5).toISOString(), ...f }); };
  // Even shared with the organization, an issue from one is no evidence.
  await three([inSystem, alone, inSystem], { level: 'org' });
  const signals = () => val('select miles_signals($1)', [w.org]);
  assert.deepEqual(await signals(), []);
  await three([other, other, other], { level: 'org', title: 'Fine' });
  const seen = JSON.stringify(await signals());
  assert.match(seen, /Fine/);
  assert.doesNotMatch(seen, /LEAK/);

  // What one makes starts out between the two, so the weekly email has none of it.
  for (const source of [inSystem, alone]) await raise(source, { kind: 'decision', level: 'person', owner_id: w.user });
  const from = new Date(Date.now() - 7 * 864e5).toISOString(), to = new Date(Date.now() + 864e5).toISOString();
  const facts = await val('select weekly_org_facts($1, $2, $3)', [w.org, from, to]);
  assert.equal(facts.filter((f) => f.kind === 'decision').length, 0);
});

/** The few calls captureOn and oneToOneWithoutRhythm make. */
const fake = (tables) => ({ from: (t) => {
  let rows = tables[t] ?? [];
  const q = {
    select: () => q,
    eq: (k, v) => { rows = rows.filter((r) => r[k] === v); return q; },
    is: (k, v) => q.eq(k, v),
    maybeSingle: async () => ({ data: rows[0] ?? null }),
    then: (done) => done({ data: rows })
  };
  return q;
} });

test('Capture needs both people’s yes, and a rhythm to hold them', async () => {
  const db = fake({
    system_categories: [{ id: 'light', seeded_from: 'light_check_in' }, { id: 'team', seeded_from: 'leadership_team' }],
    rituals: [{ id: 'check', seeded_from: 'light_check_in' }, { id: 'first', seeded_from: 'pact' }],
    rhythm_people: [{ rhythm_id: 'r', user_id: 'a' }, { rhythm_id: 'r', user_id: 'b' }]
  });
  const r = (x) => ({ id: 'r', capture: true, system_category_id: 'light', ...x });
  assert.equal(await captureOn(db, r({ capture_ok: ['a'] })), false);
  assert.equal(await captureOn(db, r({ capture_ok: ['a', 'b'] })), true);
  assert.equal(await captureOn(db, r({ capture: false, capture_ok: ['a', 'b'] })), false);
  assert.equal(await captureOn(db, r({ system_category_id: 'team', capture_ok: [] })), true);
  assert.equal(await oneToOneWithoutRhythm(db, { system_category_id: 'light' }), true);
  assert.equal(await oneToOneWithoutRhythm(db, { ritual_id: 'check' }), true);
  assert.equal(await oneToOneWithoutRhythm(db, { ritual_id: 'first' }), false);
  assert.equal(await oneToOneWithoutRhythm(db, { system_category_id: 'team', ritual_id: 'check' }), false);
  assert.equal(await oneToOneWithoutRhythm(db, { rhythm_id: 'r', ritual_id: 'check' }), false);
});
