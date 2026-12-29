// R11.11.1: Lightweight check-in, Decision rights, and what counts as a
// one-to-one. The database tests need PGlite, like test-library.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { ONE_TO_ONE_SYSTEMS, ONE_TO_ONE_RITUALS, isOneToOne, captureOn, oneToOneWithoutRhythm, keptBetween, allMayRead } from '../supabase/functions/_shared/oneToOne.js';
import { DECISION_RIGHTS, rightName, unscored } from '../supabase/functions/_shared/decisionRights.js';
import { followThrough } from '../src/lib/reviews.js';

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
const agenda = async (db, system, part = 'meeting') => (await db.query(
  `select r.name from ritual_systems rs join rituals r on r.id = rs.ritual_id where rs.system_category_id = $1 and rs.part = $2 order by rs.position`, [system, part])).rows.map((x) => x.name);
const SNAPSHOT = ['ritual_library', 'rituals', 'ritual_systems', 'system_categories', 'record_events', 'iterations', 'rhythms', 'data_marks'];
const snapshot = async (db) => Object.fromEntries(await Promise.all(SNAPSHOT.map(async (t) =>
  [t, (await db.query(`select to_jsonb(x)::text j from ${t} x order by 1`)).rows.map((r) => r.j)])));

test('a new organization has both', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < '2027-02-12');   // re-running this one would put later wording back
  const { one, val } = helpers(db);
  const { org, sys, rit } = await makeOrg(db, 'New Org');
  assert.deepEqual(await agenda(db, await sys('pact')), PACT);
  assert.equal(await val('select description from system_categories where id = $1', [await sys('pact')]), NEW);
  const light = await one('select name, description from system_categories where id = $1', [await sys('light_check_in')]);
  assert.deepEqual(light, { name: LIGHT, description: 'Weekly, 15 minutes. A manager and one team member.' });
  assert.deepEqual(await agenda(db, await sys('light_check_in')), [LIGHT]);
  assert.deepEqual(await agenda(db, await sys('light_check_in'), 'before'), ['Session invite']);
  assert.deepEqual(await agenda(db, await sys('light_check_in'), 'after'), []);
  const check = await one('select filter, minutes, settings, practice_shows, practice, seeded_from from rituals where id = $1', [await rit(LIGHT)]);
  assert.deepEqual([check.filter, check.minutes, check.practice_shows, check.seeded_from], ['discussion', 15, 'open', 'light_check_in']);
  assert.deepEqual(check.settings.prompts, ['How are you, really?', 'How do you feel about last week?', 'What are you doing this week?', 'How can I help?']);
  assert.match(check.practice, /when you're both ready\.$/);
  assert.doesNotMatch(check.practice, /Buckingham|Love \+ Work/);
  const rights = await one('select filter, minutes, settings, practice_shows, practice from rituals where org_id = $1 and name = $2', [org, 'Decision rights']);
  assert.deepEqual([rights.filter, rights.minutes, rights.practice_shows, rights.settings], ['commitments', 5, 'open', { show: 'outcomes', prompts: ['Where are you ready for more say?'] }]);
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
  assert.deepEqual(await agenda(db, await plain.sys('light_check_in'), 'before'), ['Session invite']);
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
  await three([inSystem, alone, inSystem], {});
  await db.query(`update items set level = 'org' where org_id = $1`, [w.org]);   // even shared on purpose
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

/* ------------------------------------------------ what a one-to-one makes */

const uid = (db, id) => db.query(`select set_config('test.uid', $1, false)`, [id ?? '']);
/** Run as a signed-in person, under row level security. */
async function as(db, user, fn) {
  await uid(db, user);
  await db.exec('set role authenticated');
  try { return await fn(); } finally { await db.exec('reset role'); await uid(db, ''); }
}

/** An organization with two in a one-to-one, a third member and a leader outside it. */
async function pairWorld(db) {
  const { val, one, all } = helpers(db);
  const w = await makeOrg(db, 'Pairs');
  await db.query(`update organizations set execute_enabled = true, rhythms_enabled = true, plan = 'unlimited', trial_ends_at = current_date + 90 where id = $1`, [w.org]);
  const who = {};
  for (const [name, role] of [['boss', 'member'], ['report', 'member'], ['third', 'member'], ['leader', 'leader']]) {
    who[name] = await val('insert into auth.users (email) values ($1) returning id', [`${name}@${w.org}.test`]);
    await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3, $4, $5)', [w.org, who[name], role, name, `${name}@${w.org}.test`]);
  }
  const team = (await insert(db, 'teams', { org_id: w.org, name: 'Ops' })).id;
  for (const u of Object.values(who)) await insert(db, 'team_members', { org_id: w.org, team_id: team, user_id: u });
  const rhythm = async (system, f = {}) => {
    const id = (await insert(db, 'rhythms', { org_id: w.org, system_category_id: system, name: 'R', visibility: 'attendees_only', audience: 'people', ...f })).id;
    if (!f.team_id) for (const [position, u] of [who.boss, who.report].entries()) await insert(db, 'rhythm_people', { rhythm_id: id, user_id: u, position });
    return id;
  };
  const session = async (f) => (await insert(db, 'iterations', { org_id: w.org, recorded_by: who.boss, held_at: new Date().toISOString(), ...f })).id;
  /** A new item as each screen or function sends it, added by the boss. */
  const add = async (f, { by = who.boss, link = false } = {}) => {
    const { source_iteration_id: source, ...row } = { kind: 'commitment', level: 'org', title: 'Do it', owner_id: by, created_by: by, ...f };
    const id = await as(db, by, async () => {
      const keys = Object.keys(row).concat('org_id', link ? [] : 'source_iteration_id');
      const made = (await db.query(`insert into items (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
        [...Object.values(row), w.org, ...(link ? [] : [source])])).rows[0].id;
      // Saved first, tied to the run afterwards (the block's buttons, Miles).
      if (link) await db.query('update items set source_iteration_id = $1 where id = $2', [source, made]);
      return made;
    });
    return one('select * from items where id = $1', [id]);
  };
  const reads = async (id) => {
    const seen = [];
    for (const [name, u] of Object.entries(who)) if (await as(db, u, () => val('select count(*)::int from items where id = $1', [id]))) seen.push(name);
    return seen;
  };
  return { ...w, who, team, rhythm, session, add, reads, val, one, all };
}

test('what a PACT, Same Page or check-in session makes is read by the two alone, however it is saved', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await pairWorld(db);
  const { who, val } = w;
  const cases = {};
  for (const key of ['pact', 'same_page', 'light_check_in']) {
    const system = await w.sys(key);
    cases[key] = await w.session({ system_category_id: system, rhythm_id: await w.rhythm(system) });
    cases[`${key} without a rhythm`] = await w.session({ system_category_id: system, live_invites: `{${who.report}}` });
  }
  cases['check-in run alone'] = await w.session({ ritual_id: await w.rit(LIGHT), live_invites: `{${who.report}}` });
  cases['a ritual block of one'] = await w.session({ ritual_id: await w.rit(LIGHT), parent_id: cases.light_check_in });
  for (const [name, source] of Object.entries(cases)) {
    for (const link of [false, true]) {
      const x = await w.add({ source_iteration_id: source, level: 'team', team_id: w.team }, { link });
      assert.deepEqual([x.level, x.team_id, x.requested_by, x.owner_id], ['person', null, who.report, who.boss], `${name}, linked ${link}`);
      assert.deepEqual(await w.reads(x.id), ['boss', 'report'], name);
    }
    const unowned = await w.add({ source_iteration_id: source, owner_id: null, kind: 'issue' });
    assert.deepEqual([unowned.owner_id, unowned.requested_by], [who.boss, who.report], name);
    // Theirs, to the other: the one who added it and the owner still both read it.
    const theirs = await w.add({ source_iteration_id: source, owner_id: who.report, level: 'person' });
    assert.deepEqual(await w.reads(theirs.id), ['boss', 'report'], name);
    const mine = await w.add({ source_iteration_id: source, level: 'private' });
    assert.equal(mine.level, 'private', 'never widened');
  }
  // Nobody else hears of it: no notice, no follow, nothing in the weekly email.
  assert.equal(await val('select count(*)::int from notifications where user_id = any ($1)', [`{${who.third},${who.leader}}`]), 0);
  assert.equal(await val("select count(*)::int from record_follows where kind = 'item' and user_id = any ($1)", [`{${who.third},${who.leader}}`]), 0);
  const from = new Date(Date.now() - 864e5).toISOString(), to = new Date(Date.now() + 864e5).toISOString();
  for (const sql of ['select weekly_org_facts($1, $2, $3)', 'select weekly_team_facts($1, $2, $3)']) {
    const facts = await val(sql, [sql.includes('team_facts') ? w.team : w.org, from, to]);
    assert.doesNotMatch(JSON.stringify(facts), /Do it/);
  }
  assert.doesNotMatch(JSON.stringify(await val('select miles_signals($1)', [w.org])), /Do it/);
  // The owner may share it afterwards, and it stays shared.
  const x = await w.add({ source_iteration_id: cases.pact });
  await as(db, who.boss, () => db.query(`update items set level = 'org', source_iteration_id = source_iteration_id, title = 'Shared' where id = $1`, [x.id]));
  assert.equal(await val('select level from items where id = $1', [x.id]), 'org');
});

test('a session that is not a two-person one-to-one', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await pairWorld(db);
  const system = await w.sys('leadership_team');
  const leadership = await w.session({ system_category_id: system, rhythm_id: await w.rhythm(system, { audience: 'team', team_id: w.team }) });
  for (const [f, level] of [[{ level: 'org' }, 'org'], [{ level: 'team', team_id: w.team }, 'team'], [{ level: 'person', requested_by: w.who.third }, 'person']]) {
    for (const link of [false, true]) {
      const x = await w.add({ source_iteration_id: leadership, ...f }, { link });
      assert.deepEqual([x.level, x.team_id, x.requested_by], [level, f.team_id ?? null, f.requested_by ?? null]);
    }
  }
  const ritual = await w.session({ ritual_id: await w.rit('People first') });
  assert.equal((await w.add({ source_iteration_id: ritual })).level, 'org', 'a PACT ritual run alone is as before');
  // One-to-one, but who the other is can't be told: still not wider than what it names.
  const alone = await w.session({ ritual_id: await w.rit(LIGHT) });
  const x = await w.add({ source_iteration_id: alone });
  assert.deepEqual([x.level, x.requested_by], ['person', null]);
  const three = await w.session({ ritual_id: await w.rit(LIGHT), live_invites: `{${w.who.report},${w.who.third}}` });
  assert.equal((await w.add({ source_iteration_id: three })).requested_by, null);
});

test('a reply by email: the session’s or the rhythm’s one-to-one keeps a new item between the two', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await pairWorld(db);
  const { who, val } = w;
  const system = await w.sys('light_check_in');
  const source = await w.session({ system_category_id: system, rhythm_id: await w.rhythm(system) });
  const create = (fields) => val(`select email_item_create($1, $2, $3, 'c1')`, [who.report, w.org, JSON.stringify(fields)]);
  const wide = { kind: 'commitment', title: 'By email', due_on: '2027-01-08', level: 'team', team_id: w.team };
  const tied = await create({ ...wide, source_iteration_id: source });
  assert.deepEqual(await w.reads(tied), ['boss', 'report']);
  // No session yet: the function says who.
  const early = await create(keptBetween({ ...wide, source_iteration_id: null }, who.report, [who.boss, who.report]));
  assert.deepEqual(await w.reads(early), ['boss', 'report']);
  await assert.rejects(create({ ...wide, level: 'person', requested_by: '00000000-0000-0000-0000-000000000001' }), /Not a member/);
  assert.equal(await val(`select has_function_privilege('authenticated', 'email_item_create(uuid, uuid, jsonb, text)', 'execute')`), false);
});

test('what a transcript or a rhythm’s page sends, and what a shared email may list', () => {
  const x = keptBetween({ title: 't', owner_id: null, level: 'team', team_id: 'T' }, 'me', ['me', 'you']);
  assert.deepEqual([x.owner_id, x.level, x.team_id, x.requested_by], ['me', 'person', null, 'you']);
  assert.equal(keptBetween({ owner_id: 'you' }, 'me', ['me', 'you']).requested_by, 'you');
  assert.equal(keptBetween({ owner_id: 'a' }, 'boss', ['a', 'b']).requested_by, 'b');
  for (const ids of [[], ['me'], ['me', 'a', 'b']]) assert.deepEqual([keptBetween({}, 'me', ids).level, keptBetween({}, 'me', ids).requested_by], ['person', null]);
  const item = { level: 'person', owner_id: 'a', requested_by: 'b', created_by: 'a' };
  assert.equal(allMayRead(item, ['a', 'b']), true);
  assert.equal(allMayRead(item, ['a', 'b', 'c']), false);
  assert.equal(allMayRead({ ...item, level: 'private', requested_by: null }, ['a', 'b']), false);
  assert.equal(allMayRead({ ...item, level: 'team' }, ['c']), true);
});

/* ------------------------------------------------ decision rights as a list */

test('several outcomes in one session: both change who decides, nobody else sees them', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await pairWorld(db);
  const { who, val, all } = w;
  await db.query('update organizations set execute_enabled = false where id = $1', [w.org]);   // action items still work
  const system = await w.sys('pact');
  const source = await w.session({ system_category_id: system, rhythm_id: await w.rhythm(system) });
  const made = [];
  for (const [title, right, owner] of [['Hiring', 'consult', who.report], ['Budget', 'together', who.report], ['Reviews', 'share', who.boss]]) {
    made.push(await w.add({ source_iteration_id: source, title, decision_right: right, owner_id: owner, done_means: 'Done well' }, { link: true }));
  }
  assert.deepEqual(made.map((x) => [x.level, x.decision_right, x.due_on]), [['person', 'consult', null], ['person', 'together', null], ['person', 'share', null]]);
  for (const x of made) assert.deepEqual(await w.reads(x.id), ['boss', 'report']);
  const set = (user, id, right) => as(db, user, () => db.query('select set_decision_right($1, $2)', [id, right]));
  // Hiring is the report's, added by the boss: either may change who decides.
  await set(who.report, made[0].id, 'share');
  await set(who.boss, made[0].id, 'act');
  // Reviews is the boss's own: the other person may change who decides, and nothing else.
  await set(who.report, made[2].id, 'consult');
  await as(db, who.report, () => db.query(`update items set title = 'Mine now' where id = $1`, [made[2].id]));
  assert.equal(await val('select title from items where id = $1', [made[2].id]), 'Reviews');
  for (const outside of [who.third, who.leader]) await assert.rejects(set(outside, made[0].id, 'act'), /change that item/);
  assert.equal(await val('select decision_right from items where id = $1', [made[0].id]), 'act');
  assert.deepEqual((await all(`select from_val, to_val from item_events where item_id = $1 and kind = 'decision_right' order by at, ctid`, [made[0].id]))
    .map((e) => `${rightName(e.from_val)} → ${rightName(e.to_val)}`), ['Consult, then decide → Decide and share', 'Decide and share → Decide and act']);
  assert.equal(await val(`select has_function_privilege('anon', 'set_decision_right(uuid, text)', 'execute')`), false);
});

test('only commitments take a decision right, one of the four', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await pairWorld(db);
  assert.deepEqual(DECISION_RIGHTS.map(([v]) => v), ['act', 'share', 'consult', 'together']);
  for (const [v] of DECISION_RIGHTS) assert.equal((await w.add({ decision_right: v })).decision_right, v);
  for (const kind of ['issue', 'decision', 'rock']) await assert.rejects(w.add({ kind, decision_right: 'act' }), /items_decision_right/);
  await assert.rejects(w.add({ decision_right: 'veto' }), /items_decision_right/);
  const issue = await w.add({ kind: 'issue' });
  await assert.rejects(as(db, w.who.boss, () => db.query(`select set_decision_right($1, 'act')`, [issue.id])), /change that item/);
});

test('an outcome with no date is never overdue, missed or counted', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await pairWorld(db);
  const { who, val } = w;
  const state = async (id, s) => { await as(db, who.boss, () => db.query('update items set state = $2 where id = $1', [id, s])); return val('select outcome from items where id = $1', [id]); };
  const follow = () => as(db, who.boss, () => val('select my_follow_through($1)', [w.org]));
  const open = await w.add({ decision_right: 'act' });
  const done = await w.add({ decision_right: 'act' });
  const dropped = await w.add({ decision_right: 'act' });
  assert.equal(await state(done.id, 'done'), null);
  assert.equal(await state(dropped.id, 'cancelled'), null);
  const f = await follow();
  assert.deepEqual([f.closed, f.honored, f.broken, f.overdue, f.open], [0, 0, 0, 0, 1]);
  assert.equal(await val('select commitment_broken(i) from items i where id = $1', [open.id]) === true, false);
  // Given a date later, that is its first date, and keeping it counts.
  await as(db, who.boss, () => db.query(`update items set due_on = current_date + 7 where id = $1`, [open.id]));
  assert.equal(await state(open.id, 'done'), 'kept');
  assert.equal((await follow()).honored, 1);
  // An ordinary commitment is as before.
  const plain = await w.add({ due_on: '2099-01-01' });
  assert.equal(await state(plain.id, 'done'), 'kept');

  const item = { kind: 'commitment', state: 'done', closed_at: '2027-01-10T12:00:00Z', decision_right: 'act', due_on: null, outcome: null };
  assert.equal(unscored(item), true);
  assert.equal(followThrough([item], { start: '2027-01-01', end: '2027-01-31' }, '2027-01-31').due.length, 0);
  assert.equal(followThrough([{ ...item, due_on: '2027-01-09', outcome: 'late' }], { start: '2027-01-01', end: '2027-01-31' }, '2027-01-31').due.length, 1);
});
