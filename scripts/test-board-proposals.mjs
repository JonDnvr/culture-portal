// R11.13b: ideas between Idea boards and proposals, and the first-time confirm.
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-01-26-r11.13b-board-proposals.sql';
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
/** What an org sees: systems, rituals with their places, rhythms. */
async function visible(db, org) {
  const { all } = helpers(db);
  return {
    systems: await all('select id, name, position, description from system_categories where org_id = $1 and not archived order by name', [org]),
    rituals: await all('select id, name, practice, minutes from rituals where org_id = $1 and not archived order by name', [org]),
    places: await all('select ritual_id, system_category_id, part, position from ritual_systems rs join rituals r on r.id = rs.ritual_id where r.org_id = $1 and not r.archived and system_category_id in (select id from system_categories where not archived) order by 2, 3, 4, 1', [org])
  };
}
const on = (db, w, list) => call(db, w.user, 'set_rollout', w.org, null, list, null);
const addons = async (db, w) => (await call(db, w.user, 'rollout_status', w.org)).addons;
const pack = async (db, w, key) => (await call(db, w.user, 'rollout_status', w.org)).packages.find((p) => p.key === key);
/** What a platform admin's two boxes do. */
const offer = (db, w) => db.query(`insert into rollouts (org_id, stage, addons, not_offered) values ($1, 4, array(select key from packages where kind = 'addon' and not starts_off), '{}')
  on conflict (org_id) do update set not_offered = '{}'`, [w.org]);
async function platformAdmin(db) {
  const { val } = helpers(db);
  const boss = await val(`insert into auth.users (email) values ('boss@x.test') returning id`);
  await db.query('insert into platform_admins (user_id) values ($1)', [boss]);
  return boss;
}

test('the first time an add-on is turned on, the confirm lists what it will make, and makes nothing', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { val, all } = helpers(db);
  const w = await makeOrg(db, 'First Time');
  await offer(db, w);
  const count = () => val(`select (select count(*) from system_categories where org_id = $1) + 1000 * (select count(*) from rituals where org_id = $1)
    + 1000000 * (select count(*) from ritual_systems x join rituals r on r.id = x.ritual_id where r.org_id = $1) + 0`, [w.org]);
  const before = [await count(), await addons(db, w)];
  const p = await call(db, w.user, 'rollout_preview', w.org, null, ['define_culture']);
  assert.deepEqual(p.systems.map((s) => s.name), ['Brainstorm', 'Gather', 'Refine']);
  assert.ok(p.systems.every((s) => s.id === null && s.key));
  assert.ok(p.new.includes('Collect ideas') && p.new.includes('From values to behaviors'));
  assert.deepEqual([await count(), await addons(db, w)], before, 'nothing was made');
  await on(db, w, ['define_culture']);
  const made = await all(`select name from system_categories where org_id = $1 and seeded_from in ('brainstorm', 'culture_gather', 'culture_refine') order by name`, [w.org]);
  assert.deepEqual(made.map((s) => s.name), ['Brainstorm', 'Gather', 'Refine']);
  const rituals = (await all('select name from rituals where org_id = $1', [w.org])).map((r) => r.name);
  assert.ok(p.new.every((n) => rituals.includes(n)), 'every ritual listed is now there');
});
