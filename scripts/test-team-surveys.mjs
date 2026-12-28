// R11.21: the original team check is retired from menus, a link to take the check opens the survey your own team has
// open, and any member can run one for their team. The database tests need PGlite, like test-culture-check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { CHECK_PAGES } from '../src/lib/checkPages.js';
import { checkLinks, menuCheckHref, PRIVATE_CHECK } from '../src/lib/teamChecks.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-03-r11.21-team-surveys.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';
const source = (f) => readFileSync(join(repo, f), 'utf8');

test('the home page and the menus list the current team check, and the original only on its own pages', () => {
  const home = source('src/views/SignIn.jsx');   // the current check by name; the original is nowhere on it
  assert.match(home, /href="\/team-culture" target=\{TOP\}>Take the free survey/);
  assert.doesNotMatch(home, /check=team/);
  assert.deepEqual(CHECK_PAGES.filter((c) => !c.hidden).map((c) => c.kind), ['culture', 'inspire', 'maturity']);
  assert.equal(CHECK_PAGES.find((c) => c.kind === 'team').hidden, true);
  const core = source('src/checks/core.js');
  assert.match(core, /here === 'team' \? c\.kind === 'culture' \|\| c\.kind === 'team' : !c\.hidden/);
  assert.match(core, /CHECK_PAGES\.filter\(\(c\) => !c\.hidden\)\.map/);
  // Still looked up by kind, so its links keep working.
  assert.match(core, /CHECK_URL = Object\.fromEntries\(CHECK_PAGES\.map/);
});

test('an old code opens its own kind; nobody else is sent to the original', () => {
  const main = source('src/checks/main.js');
  assert.match(main, /if \(info\?\.kind === 'team' \|\| info\?\.kind === 'culture'\) return info\.kind;/);
  assert.match(main, /if \(kind === 'team' \|\| kind === 'culture'\) return kind;\r?\n  \} catch/);
  assert.doesNotMatch(main, /return 'team'|check_results/);
  assert.match(main, /which === 'team'\) document\.head\.append[^\n]*noindex/);
});

test('the link to take the check: one open survey, none, or one for each team', () => {
  assert.deepEqual(checkLinks([]), { href: PRIVATE_CHECK, teams: [] });
  assert.equal(checkLinks(null).href, '/checks?check=culture');
  assert.equal(checkLinks([{ code: 'sales-q1', team: 1, teamName: 'Sales' }]).href, '/checks?code=sales-q1');
  const several = checkLinks([{ code: 'sales-new', team: 1, teamName: 'Sales' }, { code: 'ops', team: 2, teamName: 'Operations' }, { code: 'sales-old', team: 1, teamName: 'Sales' }]);
  assert.equal(several.href, null);
  assert.deepEqual(several.teams, [{ team: 'Operations', href: '/checks?code=ops' }, { team: 'Sales', href: '/checks?code=sales-new' }]);
});

test('the menu links to a survey only when one team has one open', () => {
  const tab = '/survey?check=team';
  const sales = { code: 'sales-q1', team: 1, teamName: 'Sales' };
  assert.equal(menuCheckHref([sales]), '/checks?code=sales-q1');
  assert.equal(menuCheckHref([sales, { ...sales, code: 'older' }]), '/checks?code=sales-q1');
  for (const open of [[], null, undefined, [sales, { code: 'ops', team: 2, teamName: 'Operations' }]]) assert.equal(menuCheckHref(open), tab);
});

/* ----------------------------------------------------------- the database */

const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] ?? { v: null })[0];
async function call(db, user, fn, ...args) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await val(db, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const account = (db, name) => val(db, 'insert into auth.users (email) values ($1) returning id', [`${name}@x.test`]);
async function organization(db, name, members) {
  const org = await val(db, 'insert into organizations (slug, name) values ($1, $1) returning id', [name]);
  await db.query(`update organizations set plan = 'unlimited', trial_ends_at = portal_today() + 29 where id = $1`, [org]);
  for (const [user, role] of members) {
    await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $2::uuid::text || $4)', [org, user, role, '@x.test']);
  }
  return org;
}
async function team(db, org, name, members = []) {
  const id = await val(db, 'insert into teams (org_id, name) values ($1, $2) returning id', [org, name]);
  for (const user of members) await db.query('insert into team_members (team_id, org_id, user_id) values ($1, $2, $3)', [id, org, user]);
  return id;
}
const run = (db, user, code, t) => call(db, user, 'check_create', 'Our survey', code, null, t, 'culture');
const answer = (db, code) => db.query('select check_submit($1, $2)', [code, Array(24).fill(4)]);
const codes = (rows) => (rows ?? []).map((r) => r.code).sort();
const REFUSED = /team you are on/;

async function world() {
  const db = await replay(PGlite, repo);
  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));   // safe to run twice
  const [champion, leader, ana, ben, outsider] = await Promise.all(['champion', 'leader', 'ana', 'ben', 'outsider'].map((n) => account(db, n)));
  const org = await organization(db, 'acme', [[champion, 'champion'], [leader, 'leader'], [ana, 'member'], [ben, 'member']]);
  const other = await organization(db, 'other', [[outsider, 'member']]);
  return { db, champion, leader, ana, ben, outsider, org, other,
    sales: await team(db, org, 'Sales', [ana, ben]), ops: await team(db, org, 'Ops'), far: await team(db, other, 'Far', [outsider]) };
}

test('a member runs a check for their own team, not another team or organization', { skip }, async () => {
  const w = await world();
  await run(w.db, w.ana, 'ana-sales', w.sales);
  await assert.rejects(run(w.db, w.ana, 'ana-ops', w.ops), REFUSED);
  await assert.rejects(run(w.db, w.ana, 'ana-far', w.far), REFUSED);
  await run(w.db, w.ana, 'ana-own', null);
  await assert.rejects(call(w.db, w.ana, 'check_share', 'ana-own', w.ops), REFUSED);
  await call(w.db, w.ana, 'check_share', 'ana-own', w.sales);
  // Leaders keep any team they can see, on it or not.
  await run(w.db, w.leader, 'lead-ops', w.ops);
  await assert.rejects(run(w.db, w.leader, 'lead-far', w.far), REFUSED);
});

test('an inactive, departed or paused member cannot run or see one', { skip }, async () => {
  const w = await world();
  await run(w.db, w.ana, 'ana-sales', w.sales);
  const gone = async (code) => {
    await assert.rejects(run(w.db, w.ana, code, w.sales), REFUSED);
    assert.equal(await call(w.db, w.ana, 'team_checks', w.org), null);
    assert.equal(await call(w.db, w.ana, 'my_team_checks', w.org), null);
  };
  await w.db.query('update memberships set inactive = true where user_id = $1', [w.ana]);
  await gone('inactive-1');
  await w.db.query('update memberships set inactive = false where user_id = $1', [w.ana]);
  await w.db.query(`update organizations set plan = 'free', trial_ends_at = null where id = $1`, [w.org]);
  await gone('paused-1');
  await w.db.query(`update organizations set plan = 'unlimited', trial_ends_at = portal_today() + 29 where id = $1`, [w.org]);
  await w.db.query('update team_members set left_on = joined_on where user_id = $1', [w.ana]);
  await assert.rejects(run(w.db, w.ana, 'left-1', w.sales), REFUSED);
  assert.deepEqual(await call(w.db, w.ana, 'my_team_checks', w.org), []);
});

test('a member sees only the surveys they run, leaders see all, and nothing shows below 3 answers', { skip }, async () => {
  const w = await world();
  await run(w.db, w.ana, 'ana-sales', w.sales);
  await run(w.db, w.leader, 'lead-sales', w.sales);
  for (const code of ['ana-sales', 'lead-sales']) { await answer(w.db, code); await answer(w.db, code); }
  for (const user of [w.ana, w.leader, w.champion]) {
    for (const r of await call(w.db, user, 'team_checks', w.org)) assert.equal(r.result, null);
  }
  await answer(w.db, 'ana-sales');
  const mine = await call(w.db, w.ana, 'team_checks', w.org);
  assert.deepEqual(codes(mine), ['ana-sales']);
  assert.equal(mine[0].result.n, 3);
  assert.ok(!JSON.stringify(mine).includes('comment'));
  assert.deepEqual(await call(w.db, w.ben, 'team_checks', w.org), []);
  assert.equal((await call(w.db, w.leader, 'team_checks', w.org)).length, 2);
  assert.equal((await call(w.db, w.champion, 'team_checks', w.org)).length, 2);
  assert.equal(await call(w.db, w.outsider, 'team_checks', w.org), null);
});

test('the open surveys of your own teams, newest first', { skip }, async () => {
  const w = await world();
  await run(w.db, w.leader, 'lead-sales', w.sales);
  await run(w.db, w.ana, 'ana-sales', w.sales);
  await run(w.db, w.leader, 'lead-ops', w.ops);
  await run(w.db, w.leader, 'closed-1', w.sales);
  await call(w.db, w.leader, 'check_close', 'closed-1', true);
  await w.db.query(`update check_surveys set created_at = now() - interval '1 day' where code = 'lead-sales'`);
  const open = await call(w.db, w.ben, 'my_team_checks', w.org);
  assert.deepEqual(open.map((r) => r.code), ['ana-sales', 'lead-sales']);
  assert.deepEqual(Object.keys(open[0]).sort(), ['code', 'kind', 'label', 'on', 'team', 'teamName']);
  assert.equal(await call(w.db, w.outsider, 'my_team_checks', w.org), null);
  assert.deepEqual(await call(w.db, w.champion, 'my_team_checks', w.org), []);
  await w.db.query('update teams set archived = true where id = $1', [w.sales]);
  assert.deepEqual(await call(w.db, w.ben, 'my_team_checks', w.org), []);
  assert.equal(await val(w.db, `select has_function_privilege('anon', 'my_team_checks(uuid)', 'execute')`), false);
  assert.equal(await val(w.db, `select has_function_privilege('authenticated', 'check_team_org(uuid)', 'execute')`), false);
});
