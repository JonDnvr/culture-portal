// R11.22: the new front pages. Routes and links, the old trial address, the sign-up form's outcomes, the plan choice,
// plan names, and the two survey fixes. The database tests need PGlite, like test-packages.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { BUNDLES, ANNUAL_EXTRAS } from '../supabase/functions/_shared/bundles.js';
import { planChoice, choiceFrom, planScreen } from '../supabase/functions/_shared/planChoice.js';
import { startAddress, signedInAddress, signInNext } from '../src/lib/startLink.js';
import { startsAtQuestions, SURVEY_START } from '../src/checks/direct.js';
import { submitTrial } from '../src/landing/trialForm.js';
import { plans } from '../src/landing/prices.js';
import { sizeFor, sizeChoices, previewNote, billed, TERMS } from '../src/lib/sizes.js';
import { DEFAULT_BUNDLE_PRICES } from '../supabase/functions/_shared/bundles.js';
import { cultureRadar } from '../src/checks/cultureRadar.js';
import { matrixSVG } from '../src/checks/matrix.js';
import { CULTURE_SURVEY, score } from '../src/checks/cultureSurvey.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const source = (f) => readFileSync(join(repo, f), 'utf8').replace(/\r\n/g, '\n');
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

/* ---------------------------------------------------------- routes, links */

test('every public page has the shared menu, with itself marked', () => {
  const MENU = [['/team-culture', 'Free team survey'], ['/build-your-culture', 'Build your culture'], ['/pricing', 'Pricing'], ['/', 'Sign in']];
  for (const p of ['team-culture', 'build-your-culture', 'start', 'pricing']) {
    const nav = source(`${p}.html`).match(/<nav[\s\S]*?<\/nav>/)[0];
    assert.deepEqual([...nav.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]), MENU, p);
    assert.deepEqual([...nav.matchAll(/href="([^"]+)" aria-current="page"/g)].map((m) => m[1]), p === 'start' ? [] : [`/${p}`], p);
    assert.match(source(`${p}.html`), /class="fp-mark" href="https:\/\/horizonlinegroup\.com\/"/);
  }
  const home = source('src/views/SignIn.jsx');
  for (const [href, text] of MENU.slice(0, 3)) assert.ok(home.includes(`<a href="${href}" target={TOP}>${text}</a>`), text);
  assert.match(home, /className="fp-phone" href="#signin"/);
});

test('the portal’s bare element rules are undone on these pages, and text links add no height', () => {
  const css = source('src/landing/front-pages.css');
  // styles.css styles these bare elements for the signed-in screens, and the home page loads it.
  for (const el of ['nav', 'main', 'section']) {
    assert.match(source('src/styles.css'), new RegExp(`^\\s*${el}\\{`, 'm'), el);
    assert.match(css, new RegExp(`\\.fp :where\\(${el}\\)\\{[^}]*margin:0`), el);
  }
  assert.match(css, /:where\(nav\)\{[^}]*flex-direction:row[^}]*gap:0[^}]*overflow:visible[^}]*padding:0/);
  assert.match(css, /:where\(main\)\{[^}]*padding:0/);
  assert.match(css, /\.fp button,\.fp input,\.fp select\{font-family:inherit\}/);
  assert.doesNotMatch(css, /\.fp-(inline|acts a|link)[^{}]*\{[^}]*min-height:44px/);
  assert.match(css, /\.fp \.fp-btn\{[^}]*min-height:44px/);
  assert.match(css, /\.fp-nav a\{[^}]*min-height:44px/);
});

test('the buttons go where the designs say', () => {
  const home = source('src/views/SignIn.jsx');
  assert.ok(home.includes('<a className="fp-btn gold" href="/team-culture" target={TOP}>Take the free survey</a>'));
  assert.doesNotMatch(home, /What it measures|SURVEY_START/);
  for (const h of ['href="/start"', 'href="/build-your-culture"']) assert.ok(home.includes(h), h);
  assert.equal(SURVEY_START, '/checks?check=culture&start=1');
  assert.match(source('team-culture.html'), /href="\/checks\?check=culture&amp;start=1">Take the free survey/);
  assert.equal(source('build-your-culture.html').match(/href="\/start">Start your free trial/g).length, 2);
  for (const f of ['src/checks/core.js', 'src/checks/team.js', 'src/views/SignIn.jsx', 'team-culture.html', 'build-your-culture.html']) {
    assert.doesNotMatch(source(f), /mode=create/, f);
  }
});

test('the old trial address lands on /start with its query kept', () => {
  assert.equal(startAddress('?mode=create'), '/start');
  assert.equal(startAddress('?mode=create&source=board&utm_source=mail&utm_campaign=a%20b'), '/start?source=board&utm_source=mail&utm_campaign=a+b');
  assert.equal(startAddress('?mode=signin'), null);
  assert.equal(startAddress(''), null);
  // Signed in, /start goes back to the portal, which keeps today's behavior there.
  assert.equal(signedInAddress('?utm_source=mail'), '/?utm_source=mail&mode=create');
  assert.match(source('src/App.jsx'), /if \(!session && window\.self === window\.top && startAddress\(/);
});

test('?start=1 skips the front page, and leaves codes, password and account links alone', () => {
  assert.equal(startsAtQuestions('?check=culture&start=1'), true);
  for (const s of ['?check=culture', '?start=1&code=abc', '?start=1&k=abc', '?start=1&results=abc', '?start=1&account=1', '?start=1&team=x']) {
    assert.equal(startsAtQuestions(s), false, s);
  }
});

test('the new pages are built, listed and never cached', () => {
  for (const p of ['start', 'pricing']) {
    assert.ok(source('vite.config.js').includes(`${p}: '${p}.html'`), p);
    assert.ok(source('public/_headers').includes(`\n/${p}\n  Cache-Control: public, max-age=0, must-revalidate`), p);
    assert.ok(source('scripts/smoke.mjs').includes(`'/${p}'`), p);
  }
});

/* ------------------------------------------------------------ the sign-up */

test('the sign-up button handles every answer createPortal gives', async () => {
  const fields = { orgName: 'Acme', championName: 'Cleo', championEmail: 'cleo@acme.test' };
  let sent;
  const answer = (res) => async (f) => { sent = f; return res; };
  assert.deepEqual(await submitTrial(answer({ status: 'check-email', email: 'cleo@acme.test' }), fields, null), { sent: 'cleo@acme.test' });
  assert.deepEqual(sent, { subtitle: '', ...fields });
  assert.deepEqual(await submitTrial(answer({ status: 'confirm', token: 't1' }), fields, { plan: 'execute' }), { go: '/?verify=t1' });
  assert.deepEqual(sent.choice, { plan: 'execute' });
  assert.deepEqual(await submitTrial(answer({}), fields, null), {});
  assert.deepEqual(await submitTrial(async () => { throw new Error('Too many tries.'); }, fields, null), { error: 'Too many tries.' });
});

test('the plan choice is checked, and anything unknown is dropped', () => {
  assert.deepEqual(choiceFrom('?plan=rhythm&people=small&billing=monthly'), { plan: 'rhythm', people: 'small', billing: 'monthly' });
  assert.deepEqual(choiceFrom('?plan=complete&people=many&billing=weekly'), { plan: 'complete' });
  for (const x of [null, {}, { plan: 'gold' }, { plan: 'constructor' }, { plan: ['execute'] }, { people: 'small' }]) assert.equal(planChoice(x), null);
  assert.equal(planScreen({ plan: 'practice', billing: 'yearly' }), '/?open=billing:practice::yearly');
  assert.equal(planScreen({ plan: 'nope' }), '/');
  assert.equal(signInNext('/?open=billing:execute:large:yearly'), '/?mode=signin&open=billing:execute:large:yearly');
  assert.equal(signInNext('/'), '/?mode=signin');
  // Every button on /pricing carries a choice the server takes.
  for (const size of ['small', 'large', 'over']) for (const cycle of ['monthly', 'yearly']) for (const p of plans(size, cycle)) {
    assert.deepEqual(choiceFrom(p.href.slice(p.href.indexOf('?'))), { plan: p.id, people: size, billing: cycle });
  }
});

test('the plan screen is preselected, and no screen starts checkout by itself', () => {
  assert.match(source('src/App.jsx'), /window\.__cpPlanPick = pick;\n\s+ctx\.goto\('admin', \{ tab: 'billing' \}\)/);
  const plansScreen = source('src/views/Bundles.jsx');
  assert.match(plansScreen, /want\?\.plan === x\.id/);
  assert.doesNotMatch(plansScreen, /useEffect\([^\n]*(choose|checkout|subscribe)/i);
});

test('the People and Billing buttons start on the carried choice, else on the real size and cycle', () => {
  const screen = source('src/views/Bundles.jsx');
  assert.match(screen, /useState\(want\?\.billing \?\? billing\.cycle \?\? 'monthly'\)/);
  assert.match(screen, /useState\(want\?\.people \?\? null\)/);
  assert.match(screen, /sizes\.some\(\(s\) => s\.id === picked && !s\.disabled\) \? picked : sizeFor\(b\.offer, b\.people\)/);
  // The same rule, on the real choices: every size and term /pricing can carry is a button here.
  const shown = (want, people) => (sizeChoices(DEFAULT_BUNDLE_PRICES, people).some((s) => s.id === want && !s.disabled) ? want : sizeFor(DEFAULT_BUNDLE_PRICES, people));
  assert.equal(shown('large', 1), 'large', 'a carried larger size is previewed');
  assert.equal(shown('small', 24), 'large', 'one too small for them is not');
  assert.equal(shown(undefined, 1), 'small');
  for (const size of ['small', 'large', 'over']) for (const cycle of ['monthly', 'yearly']) {
    const c = choiceFrom(plans(size, cycle)[0].href.split('?')[1]);
    assert.ok(sizeChoices(DEFAULT_BUNDLE_PRICES, 1).some((s) => s.id === c.people));
    assert.ok(TERMS.some((t) => t.id === c.billing));
  }
  assert.doesNotMatch(screen, /useEffect\([^\n]*pick\(/, 'nothing is bought by itself');
});

test('More than 75 is carried as over, previews only, and no people count goes to checkout', () => {
  assert.deepEqual(choiceFrom('?plan=execute&people=over&billing=yearly'), { plan: 'execute', people: 'over', billing: 'yearly' });
  assert.equal(planScreen({ plan: 'execute', people: 'over', billing: 'yearly' }), '/?open=billing:execute:over:yearly');
  assert.equal(plans('over', 'monthly')[2].href, '/start?plan=execute&people=over&billing=monthly');
  assert.match(previewNote(DEFAULT_BUNDLE_PRICES, 5, 'over'), /pay the Up to 9 price now.*once you pass 75/);
  const screen = source('src/views/Bundles.jsx');
  assert.match(screen, /quoteBundle\(org\.id, id, cycle\)/);
  assert.match(screen, /chooseBundle\(org\.id, \{ bundle: id, cycle, proration_date: q\.proration_date \}\)/);
});

test('plan screens say annual, and the annual sentence stands out only when Annual is chosen', () => {
  const screen = source('src/views/Bundles.jsx');
  assert.match(screen, /<p className=\{cycle === 'yearly' \? 'meta annualnote' : 'meta'\}>Every annual plan also includes /);
  assert.match(source('src/styles.css'), /\.meta\.annualnote\{[^}]*border:1px solid var\(--gold-bright\)[^}]*font-weight:700/);
  assert.equal(billed('yearly'), 'annually');
  assert.equal(billed('monthly'), 'monthly');
  for (const f of ['src/views/Bundles.jsx', 'src/views/Billing.jsx', 'supabase/functions/_shared/bundles.js']) {
    assert.doesNotMatch(source(f), /Every yearly|>Yearly, |billed \$?\{(b\.pending_cycle|billing\.cycle|cycle)\}/, f);
  }
});

/* ------------------------------------------------- the graphs, member runs */

test('the spider graph and the Stalled zone don’t call a member who runs a survey the leader', () => {
  const mine = score(Array(24).fill(2)), team = score(Array(24).fill(3));
  // The labels team.js hands the graph when the runner's own answer is shown beside the team's.
  const radar = cultureRadar([{ label: 'My result', of: mine, color: '#1B3A5C' }, { label: 'Latest average (3)', of: team, color: '#A1742C' }], String);
  const matrix = matrixSVG(CULTURE_SURVEY.QUAD, String, [], { heart: 3, head: 3 }, 'Decline', true, mine, null, CULTURE_SURVEY.matrixLabels);
  assert.match(matrix, />Stalled<\/text>/);
  for (const text of [radar.html, radar.note, matrix]) assert.doesNotMatch(text, /leader(?!ship)/i);
  const js = source('src/checks/team.js');
  assert.match(js, /shapes\.push\(\{label:team\?\(ctx\.opts\.leader\?'Latest average':ctx\.OL\)/);
  assert.doesNotMatch(source('src/checks/cultureRadar.js').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), /\bleader\b/i);
});

/* ------------------------------------------------------------- plan names */

test('the plans are shown as Essentials, Practice, Execute and Complete, with the same ids', () => {
  assert.deepEqual(BUNDLES.map((b) => [b.id, b.name]), [['practice', 'Essentials'], ['rhythm', 'Practice'], ['execute', 'Execute'], ['complete', 'Complete']]);
  assert.equal(BUNDLES[1].adds[0], 'Running interactive sessions, live or async');
  assert.match(ANNUAL_EXTRAS, /annual culture review/);
  assert.equal(plans('large', 'monthly')[1].bullets[0], 'Everything in Essentials');
});

test('the database says the same names', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { rows } = await db.query('select bundle_name(r) n from generate_series(1, 4) r order by r');
  assert.deepEqual(rows.map((r) => r.n), BUNDLES.map((b) => b.name));
});

/* ----------------------------------------------------------- survey fixes */

const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] ?? { v: null })[0];
/** Runs signed in as a user (or as a visitor with no account), under RLS. */
async function call(db, user, fn, ...args) {
  await db.query(`select set_config('test.uid', $1, false)`, [user ?? '']);
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`);
  try { return await val(db, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args); }
  finally { await db.exec('reset role'); await db.query(`select set_config('test.uid', '', false)`); }
}
const account = (db, name) => val(db, 'insert into auth.users (email) values ($1) returning id', [`${name}@x.test`]);
async function organization(db, name, members) {
  const org = await val(db, 'insert into organizations (slug, name) values ($1, $1) returning id', [name]);
  for (const [user, role] of members) {
    await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $3::text || $4)', [org, user, role, `.${name}@x.test`]);
  }
  return org;
}

test('a survey run by a member doesn’t call them the leader; a leader’s reads as before', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const [leader, member, outsider] = [await account(db, 'lee'), await account(db, 'mel'), await account(db, 'nobody')];
  await organization(db, 'acme', [[leader, 'leader'], [member, 'member']]);
  for (const [user, code] of [[leader, 'by-leader'], [member, 'by-member'], [outsider, 'by-nobody']]) await call(db, user, 'check_create', 'Survey', code);
  const info = (code) => call(db, null, 'check_info', code);
  assert.equal((await info('by-leader')).member, false);
  assert.equal((await info('by-nobody')).member, false, 'someone in no organization is as before');
  const m = await info('by-member');
  assert.equal(m.member, true);
  assert.doesNotMatch(m.leader, /lead/i);
  const team = source('src/checks/team.js');
  assert.match(team, /if\(S\.code && !S\.asLeader && !S\.runnerMember\)\{/, 'no one-to-one question about a member');
  assert.match(team, /S\.leaderFirst\|\|'the team leader'/, 'a leader’s question keeps its wording');
  assert.match(source('supabase/functions/checks/index.ts'), /'The person running this survey' : 'Your team leader'/);
});

test('whoever carries a survey into a new portal is on the team made for it, once', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const owner = await account(db, 'owner');
  const other = await account(db, 'other');
  for (const code of ['one-1', 'two-2']) await call(db, owner, 'check_create', 'Survey', code);
  await call(db, owner, 'check_carry', 'one-1');
  const org = await organization(db, 'fresh', [[owner, 'champion'], [other, 'leader']]);
  assert.equal(await call(db, other, 'check_claim', org), 0, 'only the champion who ran it');
  assert.equal(await call(db, owner, 'check_claim', org), 1);
  const members = async () => (await db.query('select user_id from team_members where org_id = $1 and left_on is null', [org])).rows.map((r) => r.user_id);
  assert.deepEqual(await members(), [owner]);

  // The team is there now: a later claim leaves its people as they are.
  await db.query('update team_members set left_on = current_date where org_id = $1', [org]);
  await db.query(`update check_surveys set carry_at = now() - interval '1 day' where code = 'two-2'`);
  await db.query(`update organizations set created_at = now() where id = $1`, [org]);
  assert.equal(await call(db, owner, 'check_claim', org), 1);
  assert.deepEqual(await members(), []);
  assert.equal(await val(db, 'select count(*)::int from teams where org_id = $1', [org]), 1);
  assert.equal(await val(db, `select has_function_privilege('anon', 'check_claim(uuid)', 'execute')`), false);
});

/* R11.24: the company's full name, and Cheer asked a new way. */

test('every public header names Horizon Line Business Systems', () => {
  for (const f of ['build-your-culture.html', 'team-culture.html', 'pricing.html', 'start.html', 'inspirational-leadership.html', 'leadership-maturity.html', 'src/checks/nav.js', 'src/views/SignIn.jsx']) {
    assert.ok(source(f).includes('<span>Horizon Line Business Systems</span>'), f);
    assert.doesNotMatch(source(f), /Horizon Line Group<\/span>/, f);
  }
});

test('the team survey page has a way to sign in to your surveys, and no page offers to request access', () => {
  assert.match(source('team-culture.html'), /Already have an account\? <a class="fp-inline" href="\/checks\?account=1">Sign in<\/a>/);
  for (const f of ['src/views/SignIn.jsx', 'src/views/NoOrg.jsx', 'src/views/Admin.jsx', 'src/lib/api.js', 'src/lib/supabase.js']) assert.doesNotMatch(source(f), /requestAccess|Request access|organization_names|access_requests|mode=request|'request'/, f);
});

test('the old Cheer question is changed wherever it is still exactly that, and nowhere else', { skip }, async () => {
  const OLD = 'What brings us joy?', NEW = 'How do we celebrate and recharge?';
  for (const f of ['src/checks/six.js', 'src/checks/cultureSurvey.js', 'team-culture.html', 'inspirational-leadership.html']) assert.doesNotMatch(source(f), /brings us joy/, f);
  const db = await replay(PGlite, repo, (f) => f < '2027-02-10');
  const one = async (sql, args) => Object.values((await db.query(sql, args)).rows[0])[0];
  const org = await one(`insert into organizations (name, slug, plan) values ('Acme', 'acme', 'unlimited') returning id`);
  const areas = (q) => JSON.stringify([{ name: 'Cheer', question: q }]);
  const board = (scope, status, q) => one('insert into boards (org_id, scope, status, areas) values ($1, $2, $3, $4) returning id', [org, scope, status, areas(q)]);
  const open = await board('a', 'open', OLD), closed = await board('b', 'closed', OLD), own = await board('c', 'open', `${OLD} Ours.`);
  const ritual = await one(`insert into rituals (org_id, name, cadence, owner, settings) values ($1, 'Gaps', 'Weekly', 'Champion', $2) returning id`, [org, JSON.stringify({ areas: JSON.parse(areas(OLD)) })]);

  const file = join(repo, 'supabase', 'migrations', '2027-02-10-r11.24-words.sql');
  await applyFile(db, file);
  await applyFile(db, file);
  const asked = (table, id, at = 'areas') => one(`select ${at} -> 0 ->> 'question' from ${table} where id = $1`, [id]);
  assert.equal(await asked('boards', open), NEW);
  assert.equal(await asked('boards', closed), OLD);
  assert.equal(await asked('boards', own), `${OLD} Ours.`);
  assert.equal(await asked('rituals', ritual, `settings -> 'areas'`), NEW);
  assert.equal(await one(`select question from categories where name = 'Cheer'`), NEW);

  // With every migration in: what a new system is given says it the new way too.
  const all = await replay(PGlite, repo);
  const given = (await all.query(`select board_slot('culture_refine', 'bs_gaps') -> 'areas' a`)).rows[0].a;
  assert.equal(given.find((a) => a.name === 'Cheer').question, NEW);
});
