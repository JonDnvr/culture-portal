// R11.19: the landing pages, carrying a team survey into a new portal, and 6C tags off for new organizations.
// The database tests need PGlite, like test-packages.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { BUNDLES, DEFAULT_BUNDLE_PRICES as P } from '../supabase/functions/_shared/bundles.js';
import { lede, plans, sizeLabels, yearlyNote } from '../src/landing/prices.js';
import { CHECK_PAGES } from '../src/lib/checkPages.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-01-r11.19-landing.sql';
const PAGES = ['team-culture', 'build-your-culture', 'inspirational-leadership', 'leadership-maturity', 'start', 'pricing'];
const EVERY = ['small', 'large', 'over'].flatMap((s) => ['monthly', 'yearly'].map((c) => [s, c]));
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';
const source = (f) => readFileSync(join(repo, f), 'utf8');

/* --------------------------------------------------------------- the pages */

test('the prices are the bundles, and no price is typed into a page', () => {
  const amount = (text) => Number(text.replace(/[$,]/g, ''));
  for (const [size, cycle] of EVERY) {
    const key = `${size === 'small' ? 'small' : 'large'}_${cycle}`;
    assert.deepEqual(plans(size, cycle).map((p) => [p.name, amount(p.price)]), BUNDLES.map((b) => [b.name, P[b.id][key]]), `${size} ${cycle}`);
  }
  assert.equal(plans('over', 'monthly')[0].past, `Plus $${P.extra_monthly} a month for each person past ${P.included}`);
  assert.equal(plans('over', 'yearly')[0].past, `Plus $${P.extra_yearly} a year for each person past ${P.included}`);
  assert.equal(sizeLabels.large, `Up to ${P.included}`);
  for (const p of PAGES) assert.doesNotMatch(source(`${p}.html`), /\$\s?\d/, p);
  for (const f of ['src/landing/pricing.js', 'src/landing/start.js', 'src/views/SignIn.jsx']) assert.doesNotMatch(source(f), /\$\d/, f);
});

test('the new pages say neither PACT nor 6Cs', () => {
  for (const p of ['team-culture', 'build-your-culture', 'start', 'pricing']) assert.doesNotMatch(source(`${p}.html`), /PACT|6Cs|six Cs/i, p);
  assert.doesNotMatch(JSON.stringify([EVERY.map(([s, c]) => plans(s, c)), lede, yearlyNote]), /PACT|6Cs|six Cs/i);
});

test('each page has its own title and descriptions, no inline script, and the no-cache rule', () => {
  const titles = new Set();
  for (const p of PAGES) {
    const html = source(`${p}.html`);
    titles.add(html.match(/<title>(.+?)<\/title>/)[1]);
    for (const tag of ['name="description"', 'property="og:title"', 'property="og:description"']) assert.ok(html.includes(tag), `${p} ${tag}`);
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/, p);
    assert.match(source('public/_headers').replace(/\r/g, ''), new RegExp(`\n/${p}\n  Cache-Control: public, max-age=0, must-revalidate`));
  }
  assert.equal(titles.size, PAGES.length);
});

test('the leadership check is promoted by its page and still taken at /checks', () => {
  const inspire = CHECK_PAGES.find((c) => c.kind === 'inspire');
  assert.equal(inspire.href, '/inspirational-leadership');
  assert.equal(inspire.run, '/checks?check=inspire');
});

test('the built pages exist and load no React; only the sign-up page loads the database client', { timeout: 180000 }, async () => {
  const { build } = await import('vite');
  const out = mkdtempSync(join(tmpdir(), 'cp-landing-'));
  try {
    await build({ root: repo, configFile: join(repo, 'vite.config.js'), logLevel: 'error', build: { outDir: out, emptyOutDir: true } });
    for (const p of PAGES) {
      assert.ok(existsSync(join(out, `${p}.html`)), p);
      const html = readFileSync(join(out, `${p}.html`), 'utf8');
      const queue = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
      assert.ok(queue.length, p);
      const seen = new Set();
      while (queue.length) {
        const file = queue.pop();
        if (seen.has(file)) continue;
        seen.add(file);
        const no = p === 'start' ? /react/ : /supabase|react/;
        assert.doesNotMatch(file, no, `${p} loads ${file}`);
        const js = readFileSync(join(out, file), 'utf8');
        assert.doesNotMatch(js, p === 'start' ? /react-dom/ : /GoTrueClient|PostgrestClient|react-dom/, `${p} loads ${file}`);
        for (const m of js.matchAll(/(?:from|import)\s*\(?\s*["'](\.\/[^"']+\.js)["']/g)) queue.push(posix.join('assets', m[1]));
      }
    }
  } finally { rmSync(out, { recursive: true, force: true }); }
});

/* ------------------------------------------------- from a survey to a portal */

const all = async (db, sql, args) => (await db.query(sql, args)).rows;
const val = async (db, sql, args) => Object.values((await all(db, sql, args))[0] ?? { v: null })[0];
/** Runs signed in as a user, under RLS. */
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const call = (db, user, fn, ...args) => as(db, user, () => val(db, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args));

const account = (db, name) => val(db, 'insert into auth.users (email) values ($1) returning id', [`${name}@x.test`]);
async function organization(db, name, members) {
  const org = await val(db, 'insert into organizations (slug, name) values ($1, $1) returning id', [name]);
  for (const [user, role] of members) {
    await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $3::text || $4)', [org, user, role, `.${name}@x.test`]);
  }
  return org;
}
async function survey(db, owner, code, answers) {
  await call(db, owner, 'check_create', 'Our survey', code);
  for (let i = 0; i < answers; i++) await db.query('select check_submit($1, $2)', [code, Array(24).fill(3)]);
}
const row = (db, code) => all(db, 'select org_id, team_id, carry_at from check_surveys where code = $1', [code]).then((r) => r[0]);

test('a carried survey joins the portal its owner starts: theirs only, once, and results after 3 answers', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const owner = await account(db, 'owner');
  const other = await account(db, 'other');
  const earlier = await organization(db, 'earlier', [[owner, 'champion']]);
  await db.query(`update organizations set created_at = now() - interval '1 day' where id = $1`, [earlier]);
  const leave = () => db.query('delete from memberships where user_id = $1', [owner]);
  await leave();
  await survey(db, owner, 'mine-1', 3);
  await survey(db, owner, 'mine-2', 2);
  await survey(db, owner, 'not-asked', 3);

  await assert.rejects(call(db, other, 'check_carry', 'mine-1'), /not found in your account/);
  await call(db, owner, 'check_carry', 'mine-1');
  await call(db, owner, 'check_carry', 'mine-2');

  // An organization that was already there when they asked gets nothing.
  await db.query(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'champion', 'o', 'o@x.test')`, [earlier, owner]);
  assert.equal(await call(db, owner, 'check_claim', earlier), 0);
  await leave();

  const org = await organization(db, 'fresh', [[owner, 'champion'], [other, 'leader']]);
  // Nobody else can claim it, not even a leader of the new organization.
  assert.equal(await call(db, other, 'check_claim', org), 0);
  assert.equal(await call(db, owner, 'check_claim', org), 2);
  const first = await row(db, 'mine-1');
  assert.equal(first.org_id, org);
  assert.equal(first.carry_at, null);
  assert.equal((await row(db, 'mine-2')).team_id, first.team_id);
  assert.equal((await row(db, 'not-asked')).org_id, null);
  assert.equal(await call(db, owner, 'check_claim', org), 0);
  assert.equal(await val(db, 'select count(*)::int from teams where org_id = $1', [org]), 1);

  const shown = await call(db, owner, 'team_checks', org);
  assert.equal(shown.find((s) => s.code === 'mine-1').result.n, 3);
  assert.equal(shown.find((s) => s.code === 'mine-2').result, null);
});

test('sharing by hand drops an older mark, and visitors with no account can\u2019t call either function', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const owner = await account(db, 'owner');
  await survey(db, owner, 'mine-1', 0);
  await call(db, owner, 'check_carry', 'mine-1');
  await call(db, owner, 'check_share', 'mine-1', null);
  assert.equal((await row(db, 'mine-1')).carry_at, null);
  for (const f of ['check_carry(text)', 'check_claim(uuid)']) {
    assert.equal(await val(db, `select has_function_privilege('anon', '${f}', 'execute')`), false, f);
  }
});

test('new organizations start with 6C tags off; existing ones are not changed', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  await db.exec('alter table organizations alter column show_categories set default true');   // as it is live
  const old = await organization(db, 'old', []);
  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));
  const fresh = await organization(db, 'fresh', []);
  const tags = (id) => val(db, 'select show_categories from organizations where id = $1', [id]);
  assert.equal(await tags(old), true);
  assert.equal(await tags(fresh), false);
  // Nothing that makes an organization sets it.
  assert.doesNotMatch(source('supabase/functions/signup/index.ts'), /show_categories/);
});
