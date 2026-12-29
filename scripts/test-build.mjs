// R11.24 Part D: the new ritual texts, Build your culture as a system, its plan, and Launch in the 30 days. The
// database tests need PGlite, like test-bundles.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { renderRich } from '../supabase/functions/_shared/format.js';
import { nextStep, optionalStep, stepList, tipFor } from '../supabase/functions/_shared/trialTips.js';
import { BUNDLES, ANNUAL_EXTRAS } from '../supabase/functions/_shared/bundles.js';
import { FEATURE, offFeatures } from '../src/lib/off.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-12-r11.24-build.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';
const SQL = readFileSync(`${repo}/supabase/migrations/${NAME}`, 'utf8');
/** The new texts, read back out of the migration: (key, name, practice). */
const NEW = [...SQL.matchAll(/^ {2}\(\$t\$(\w+)\$t\$, \$t\$([^$]*)\$t\$, \$t\$([\s\S]*?)\$t\$\),?;?$/gm)].map((m) => ({ key: m[1], name: m[2], practice: m[3].replace(/\r/g, '') }));

const all = async (db, sql, args) => (await db.query(sql, args)).rows;
const val = async (db, sql, args) => Object.values((await all(db, sql, args))[0] ?? { v: null })[0];
async function q(db, user, sql, args) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await all(db, sql, args); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const call = async (db, user, fn, ...args) => (await q(db, user, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args))[0].v;

async function member(db, org, role) {
  const email = `${role}${Math.random().toString(36).slice(2, 9)}@x.test`;
  const user = await val(db, 'insert into auth.users (email) values ($1) returning id', [email]);
  await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $4)', [org, user, role, email]);
  return user;
}
async function world(db, bundle = 'practice') {
  const org = await val(db, `insert into organizations (slug, name, plan, paid_through, billing_cycle)
    values ($1, $1, 'unlimited', portal_today() + 30, 'monthly') returning id`, [`o${Math.random().toString(36).slice(2, 8)}`]);
  const w = { org };
  for (const role of ['champion', 'admin', 'leader', 'member']) w[role] = await member(db, org, role);
  await db.query('insert into org_billing (org_id) values ($1) on conflict (org_id) do nothing', [org]);
  if (bundle) await db.query('update org_billing set bundle = $2 where org_id = $1', [org, bundle]);
  return w;
}
const sys = (db, w, k) => val(db, 'select id from system_categories where org_id = $1 and seeded_from = $2 and not archived', [w.org, k]);
// A session of a system, or of one ritual run on its own.
const session = (db, w, id, col = 'system_category_id') => db.query(`insert into iterations (org_id, ${col}, held_at, recorded_by)
  values ($1, $2, now() - interval '1 minute', $3)`, [w.org, id, w.champion]);

test('every new text is in the migration, word for word, and formats cleanly', () => {
  assert.ok(NEW.length >= 33);
  // The brief's file is kept outside the repository: checked word for word where it is at hand.
  const file = ['docs', '../../../docs'].map((d) => join(repo, d, 'r11.24-ritual-texts.json')).find((f) => existsSync(f));
  if (file) {
    for (const [key, v] of Object.entries(JSON.parse(readFileSync(file, 'utf8')))) {
      assert.deepEqual(NEW.find((n) => n.key === key), { key, name: v.name, practice: v.practice }, key);
    }
  }
  for (const n of NEW) assert.doesNotMatch(renderRich(n.practice), /\*\*|(<p>|<br>)\s*(\d\.|-) /, `${n.key} leaves marks showing`);
  const list = renderRich('**Start.**\n\n1. One\n2. **Two**\n\n- Not this');
  assert.equal(list, '<p><strong>Start.</strong></p><ol><li>One</li><li><strong>Two</strong></li></ol><ul><li>Not this</li></ul>');
  assert.match(renderRich('3. Three\n4. Four'), /^<ol start="3">/);
  assert.match(renderRich('2027 was the year.'), /^<p>/);
});

test('the plans agree: Gather and Refine for everyone, Launch and the review as before', () => {
  assert.equal(BUNDLES[0].adds[0], 'Build your culture');
  assert.doesNotMatch(ANNUAL_EXTRAS, /Build your culture/);
  assert.deepEqual([FEATURE.build.rank, FEATURE.launch.rank, FEATURE.review.rank], [1, 4, 4]);
});

test('Launch is week three, optional while held, and never in the way', () => {
  assert.deepEqual(stepList().map((s) => [s[0], s[2]]), [['gather', 1], ['survey', 1], ['refine', 2], ['launch', 3], ['practice', 4], ['recognize', 4], ['decide', 4]]);
  const f = { gather: true, surveyed: true, published: 1, launch_held: true, launch: false, role: 'champion', real: true, dismissed: {}, left: 20 };
  assert.ok(optionalStep(f, 'launch'));
  assert.equal(nextStep(f), 'practice');
  assert.equal(tipFor(f).id, 'practice');
  assert.equal(nextStep({ ...f, launch_held: false }), 'launch');
  assert.equal(tipFor({ ...f, launch_held: false, launch_system: 'abc' }).path, '?open=system:abc');
});

test('renamed and reworded only where still standard, and never made twice', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const w = await world(db, null);
  await db.query(`select seed_system($1, 'culture_gather')`, [w.org]);
  await db.query(`select seed_system($1, 'strategy_refresh')`, [w.org]);
  const set = (name, col, v) => db.query(`update rituals set ${col} = $3 where org_id = $1 and name = $2`, [w.org, name, v]);
  const lib = async (key) => (await all(db, 'select name, practice from ritual_library where key = $1', [key]))[0];
  const old = { values: await lib('dyc_values'), survey: await lib('dyc_survey'), trust: await lib('dyc_trust') };
  await set(old.values.name, 'name', 'Our own name');            // theirs: name kept, text follows
  await set(old.survey.name, 'practice', 'Our own words.');      // theirs: text kept, name follows
  await db.query(`update ritual_systems set settings = '{"practice": "Ours for this agenda."}'
    where ritual_id = (select id from rituals where org_id = $1 and name = $2)`, [w.org, old.trust.name]);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  const got = async (key) => all(db, 'select name, practice from rituals where org_id = $1 and library_key = $2', [w.org, key]);
  const n = (key) => NEW.find((x) => x.key === key);
  assert.deepEqual((await got('dyc_values'))[0], { name: 'Our own name', practice: n('dyc_values').practice });
  assert.deepEqual((await got('dyc_survey'))[0], { name: n('dyc_survey').name, practice: 'Our own words.' });
  assert.deepEqual((await got('dyc_trust'))[0], { name: n('dyc_trust').name, practice: n('dyc_trust').practice });
  assert.equal(await val(db, `select x.settings ->> 'practice' from ritual_systems x join rituals r on r.id = x.ritual_id where r.org_id = $1 and r.library_key = 'dyc_trust'`, [w.org]), 'Ours for this agenda.');
  assert.match(await val(db, `select x.settings ->> 'practice' from ritual_systems x join rituals r on r.id = x.ritual_id where r.org_id = $1 and r.library_key = 'bs_prework'`, [w.org]), /^About 30 minutes/);
  assert.match(await val(db, `select board_slot('culture_gather', 'bs_prework') ->> 'practice'`), /^About 30 minutes/);
  const before = await val(db, 'select count(*)::int from rituals where org_id = $1', [w.org]);
  await db.query(`delete from system_categories where org_id = $1`, [w.org]);
  await db.query(`select seed_system($1, 'culture_gather')`, [w.org]);
  await db.query(`select seed_system($1, 'strategy_refresh')`, [w.org]);
  assert.equal(await val(db, 'select count(*)::int from rituals where org_id = $1', [w.org]), before, 'a renamed ritual is reused');
  // A new organization gets the new ones.
  const fresh = await world(db, null);
  await db.query(`select seed_system($1, 'culture_gather')`, [fresh.org]);
  assert.equal(await val(db, `select practice from rituals where org_id = $1 and library_key = 'dyc_best'`, [fresh.org]), n('dyc_best').practice);
});

test('Essentials adds Build your culture: three systems by admins, leaders once it is on, Launch with the offer', { skip }, async () => {
  const db = await replay(PGlite, repo);
  assert.deepEqual(await all(db, `select system_rank(k) r from unnest('{culture_gather,culture_refine,culture_launch,culture_refresh,brainstorm,build_culture}'::text[]) with ordinality t(k, n) order by n`),
    [1, 1, 4, 4, 4, 1].map((r) => ({ r })));
  const w = await world(db);
  await assert.rejects(call(db, w.leader, 'seed_system', w.org, 'build_culture'), /Ask your culture champion or an admin/);
  await assert.rejects(call(db, w.member, 'seed_system', w.org, 'build_culture'), /Only leaders/);
  await call(db, w.champion, 'seed_system', w.org, 'build_culture');
  assert.ok(await sys(db, w, 'build_culture') && await sys(db, w, 'culture_gather') && await sys(db, w, 'culture_refine'));
  assert.ok(!(await sys(db, w, 'culture_launch')), 'Launch is not on Essentials, billed monthly');
  await call(db, w.leader, 'seed_system', w.org, 'build_culture');   // on now, so a leader may
  // The idea board steps stay, though Brainstorm is off.
  assert.equal(await val(db, `select count(*)::int from rituals where org_id = $1 and filter = 'workshop_board' and archived and library_key like 'bs%'`, [w.org]), 0);
  assert.equal(await val(db, 'select board_off($1, $2)', [w.org, await sys(db, w, 'culture_gather')]), null);
  // A live session of Gather starts on Essentials.
  await q(db, w.champion, `insert into iterations (org_id, system_category_id, status, held_at, recorded_by) values ($1, $2, 'live', now(), $3)`, [w.org, await sys(db, w, 'culture_gather'), w.champion]);
  const s = await call(db, w.champion, 'off_state', w.org);
  assert.ok(!offFeatures(s).some((f) => f.key === 'build'));
  assert.ok(offFeatures(s).some((f) => f.key === 'launch'));
});

test('offered where it was not, and refused where a super user refuses it', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await db.query('select rollout_row($1)', [w.org]);
  assert.equal(await val(db, `select 'define_culture' = any (not_offered) from rollouts where org_id = $1`, [w.org]), false);
  await db.query(`update org_billing set features = '{"define_culture": false}' where org_id = $1`, [w.org]);
  await assert.rejects(call(db, w.champion, 'seed_system', w.org, 'build_culture'), /isn't offered/);
});

test('a round starts when someone starts it, and nothing old is deleted', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await assert.rejects(call(db, w.leader, 'start_culture_round', w.org), /Add Build your culture first/);
  await call(db, w.champion, 'seed_system', w.org, 'build_culture');
  await session(db, w, await sys(db, w, 'culture_gather'));
  await db.query(`insert into behaviors (org_id, number, title, description) values ($1, 1, 'Keep commitments', 'x')`, [w.org]);
  let f = await call(db, w.member, 'culture_program', w.org);
  assert.deepEqual([f.round, f.gather, f.refine, f.input, f.launch, f.launch_held], [1, true, true, false, false, true]);
  await session(db, w, await sys(db, w, 'culture_refine'));
  await session(db, w, f.input_ritual, 'ritual_id');
  assert.equal((await call(db, w.member, 'culture_program', w.org)).input, true);
  await assert.rejects(call(db, w.member, 'start_culture_round', w.org), /Only leaders/);
  await db.exec(`update iterations set held_at = held_at - interval '1 hour'`);
  await call(db, w.leader, 'start_culture_round', w.org);
  f = await call(db, w.member, 'culture_program', w.org);
  assert.deepEqual([f.round, f.gather, f.refine, f.input], [2, false, false, false]);
  assert.equal(await val(db, 'select count(*)::int from iterations where org_id = $1', [w.org]), 3);
  await assert.rejects(q(db, w.leader, 'delete from culture_rounds'), /permission denied/);
  const other = await world(db);
  await assert.rejects(call(db, other.member, 'culture_program', w.org), /Not a member/);
});

test('after a trial Gather and Refine stay usable; Launch is view only', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, 'complete');
  await call(db, w.champion, 'seed_system', w.org, 'build_culture');
  const gather = await sys(db, w, 'culture_gather');
  const launch = await sys(db, w, 'culture_launch');
  assert.ok(launch, 'Complete brings Launch');
  await db.query(`update organizations set paid_through = null, billing_cycle = null, trial_ends_at = portal_today() - 1, trial_used = true where id = $1`, [w.org]);
  await db.query('update org_billing set bundle = null where org_id = $1', [w.org]);
  assert.equal(await val(db, 'select access_status($1)', [w.org]), 'trial_ended');
  const view = (k) => val(db, 'select session_view($1, $2, null)', [w.org, k]);
  assert.deepEqual([await view(gather), await view(launch)], [false, true]);
  assert.equal(await val(db, 'select board_locked($1, $2)', [w.org, gather]), false);
  assert.equal(await val(db, 'select board_locked($1, null)', [w.org]), true);
});

test('the trial facts know Launch', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db, null);
  await db.query(`update organizations set paid_through = null, billing_cycle = null, trial_ends_at = portal_today() + 20, trial_used = true where id = $1`, [w.org]);
  await db.query(`insert into rollouts (org_id, stage, addons, trial_path) values ($1, 4, array(select key from packages where kind = 'addon'), true)
    on conflict (org_id) do update set trial_path = true, addons = excluded.addons, not_offered = '{}'`, [w.org]);
  const f = await val(db, 'select trial_facts($1, $2)', [w.org, w.champion]);
  assert.deepEqual([f.launch, f.launch_held], [false, true]);
});
