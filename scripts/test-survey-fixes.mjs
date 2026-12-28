// The survey fixes: the code box on /team-culture, the home page's two changes, the order under a result, a result
// kept through "Forgot password", and the menu's links. The database test needs PGlite, like test-packages.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay } from './db-chain.mjs';
import { cleanCode, useCode } from '../src/landing/surveyCode.js';
import { KEPT_FOR, dropExpired, forgetKept, holdResult, saveKept, savedFromKept } from '../src/checks/kept.js';
import { CHECK_PAGES } from '../src/lib/checkPages.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const source = (f) => readFileSync(join(repo, f), 'utf8').replace(/\r\n/g, '\n');
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

/* ------------------------------------------------------------ the code box */

test('every kind of survey code on /team-culture opens /checks with it', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const one = async (sql, args) => Object.values((await db.query(sql, args)).rows[0] ?? { v: null })[0];
  const owner = await one(`insert into auth.users (email) values ('o@x.test') returning id`);
  await db.query(`select set_config('test.uid', $1, false)`, [owner]);
  await db.exec('set role authenticated');
  for (const kind of ['team', 'culture', 'inspire', 'maturity']) await one(`select check_create(p_label => 'S', p_code => $1, p_base => $3, p_kind => $2) v`,
    [`my-${kind}`, kind, kind === 'inspire' ? Array(18).fill(3) : kind === 'maturity' ? Array(10).fill(3) : null]);
  await one(`select check_create(p_label => 'S', p_code => 'shut') v`);
  await one(`select check_close('shut', true) v`);
  await db.exec('reset role');
  await db.query(`select set_config('test.uid', '', false)`);
  await db.exec('set role anon');
  const lookup = (code) => one('select check_info($1) v', [code]);

  for (const kind of ['team', 'culture', 'inspire', 'maturity']) {
    assert.deepEqual(await useCode(lookup, `  MY ${kind.toUpperCase()} `), { go: `/checks?code=my-${kind}` }, kind);
    assert.equal((await lookup(`my-${kind}`)).kind, kind);
  }
  assert.deepEqual(await useCode(lookup, 'nope'), { error: 'That survey code was not found. Check it with the person who sent it.' });
  assert.match((await useCode(lookup, 'shut')).error, /survey is closed/);
  assert.match((await useCode(lookup, '  ')).error, /Enter your survey code/);
  assert.match((await useCode(async () => { throw new Error('offline'); }, 'x')).error, /couldn’t reach/);
  assert.equal(cleanCode(' Sales Q1! '), 'sales-q1');
});

test('/checks hands a leader’s code on to the leader check’s own screens', () => {
  // main.js opens the team screens for a code with no ?check=; they send another kind to its own address,
  const team = source('src/checks/team.js');
  assert.match(team, /if\(i\.kind!==def\.kind\)\{[^\n]*window\.location\.replace\(CHECK_URL\[i\.kind\]\+'&code='\+encodeURIComponent\(i\.code\)/);
  for (const kind of ['inspire', 'maturity']) { const c = CHECK_PAGES.find((x) => x.kind === kind); assert.equal(c.run ?? c.href, `/checks?check=${kind}`); }
  // and there a code starts someone answering.
  assert.match(source('src/checks/main.js'), /\['inspire', 'maturity'\]\.includes\(kind\)/);
  assert.match(source('src/checks/leader.js'), /S\.rater\.code=fb;[^\n]*S\.screen='rIntro';[\s\S]{0,300}S\.screen='rSurvey'; render\(\)/);
});

test('the survey page has the code box and no Supabase library', () => {
  const html = source('team-culture.html');
  assert.match(html, /Take the free survey<\/a>[\s\S]*<label for="survey-code">Have a survey code\? Rate your team or a leader\.<\/label>[\s\S]*>Use code<\/button>/);
  assert.match(html, /src="\/src\/landing\/teamCulture\.js"/);
  const script = source('src/landing/teamCulture.js');
  assert.match(script, /rest\/v1\/rpc\/check_info/);
  assert.doesNotMatch(script, /supabase-js|lib\/api|client\.js/);
});

/* ---------------------------------------------------------------- the home */

test('"Forgot password?" sits by the Password label, carries the email and promises a link', () => {
  const home = source('src/views/SignIn.jsx');
  assert.match(home, /<PasswordField label="Password" aside=\{forgot\}/);
  assert.match(home, /onForgot\(email\.trim\(\)\)\}>Forgot password\?/);
  assert.match(home, /role="alert">\{err\} \{forgot\}/);
  assert.match(home, /<ForgotPassword initial=\{typed\}/);
  assert.match(home, /We'll email you a link to set a new password\./);
  assert.match(home, /'Email me a link'/);
  assert.match(home, /says the same thing either way/);
  assert.doesNotMatch(home, /six digit|Send the code|label="Code"/);
});

/* ------------------------------------------------------------- the results */

const body = (file) => { const s = source(file); const a = s.indexOf('function renderResults(body){'); return s.slice(a, s.indexOf('\n  }\n', a)); };
const inOrder = (text, parts) => {
  const at = parts.map((p) => text.indexOf(p));
  assert.ok(at.every((n) => n >= 0), `${parts} ${at}`);
  assert.deepEqual(at, [...at].sort((a, b) => a - b), parts.join(' then '));
};

test('under a result: the report, save, the trial, invite, stay in touch, retake', () => {
  inOrder(body('src/checks/team.js'), ['renderReport(', 'printBtn()', 'saveBox(en)', 'offerBox(', 'inviteBox(en)', 'optinBox(', 'Retake the check']);
  inOrder(body('src/checks/leader.js'), ['renderReport(', 'renderCompare(', 'printBtn()', 'saveBox()', 'offerBox(', 'invite, optinBox(', 'Retake the check']);
  assert.match(body('src/checks/team.js'), /en\.respondent\?null:offerBox/);
  assert.doesNotMatch(source('src/checks/team.js'), /Ask my team|ownNext/);
});

/* ---------------------------------------------------- an email with an account */

test('every sign-in window moves to Sign in when the email has an account', () => {
  const core = source('src/checks/core.js');
  assert.match(core, /if \(r\?\.exists\) return haveOne\(email, !!kept\);/);
  assert.match(core, /mode = 'signin'; o\.onMode\?\.\(mode\); paint\(\);\n    form\.querySelector\('#hs_email'\)\.value = email;/);
  assert.match(core, /You already have an account with this email\. \$\{kept \? 'Sign in and your result is saved there\.'/);
  assert.match(core, /form\.querySelector\('#hs_pw'\)\.focus\(\)/);
  // Every window is this one panel, and each that can create also has Sign in.
  for (const f of ['src/checks/core.js', 'src/checks/team.js', 'src/checks/leader.js']) {
    for (const [, modes] of source(f).matchAll(/modes:\[([^\]]+)\]|modes: \[([^\]]+)\]/g)) if (modes?.includes('create')) assert.ok(modes.includes('signin'), f);
    assert.doesNotMatch(source(f), /action: 'create-account'[\s\S]*action: 'create-account'/);
  }
  assert.match(core, /\.\.\.\(create \? kept \?\? \{\} : \{ reset: true \}\)/);
  assert.match(core, /const here = !create \|\| !!r\?\.quiet;\n {8}if \(here && kept\) holdResult\(email, kept\);/);
});

/* --------------------------------------------------------- the kept result */

const memory = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const RESULT = { id: 1700, kind: 'culture', answers: [1, 2, 3], comment: 'a private note', mix: undefined };
const all = (s) => [...s.m.values()].join(' ');

test('a kept result is saved once, only for its own email, and then cleared', async () => {
  const s = memory(); const saved = [];
  const insert = async (r) => { saved.push(r); };
  holdResult(' Ann@X.test ', RESULT, s, 1000);
  assert.equal(await saveKept('bob@x.test', insert, s, 2000), false);
  assert.match(all(s), /private note/, 'still held for its owner');
  // Two sign-in events at once, then another later.
  await Promise.all([saveKept('ann@x.test', insert, s, 2000), saveKept('ann@x.test', insert, s, 2000)]);
  await saveKept('ann@x.test', insert, s, 3000);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].comment, 'a private note');
  assert.doesNotMatch(all(s), /private note|ann@x/);
  assert.equal(savedFromKept(RESULT.id, s), true, 'so the screen still showing it saves no second copy');
  assert.equal(savedFromKept(1701, s), false);
});

test('a kept result lasts 4 days; a failed save keeps it; the screen’s own save drops it', async () => {
  const s = memory(); let n = 0;
  holdResult('ann@x.test', RESULT, s, 0);
  assert.equal(await saveKept('ann@x.test', async () => { throw new Error('down'); }, s, 1), false);
  assert.match(all(s), /private note/);
  assert.equal(savedFromKept(RESULT.id, s), false);
  assert.equal(await saveKept('ann@x.test', async () => { n++; }, s, KEPT_FOR + 1), false);
  assert.deepEqual([n, s.m.has('hlg_kept_result')], [0, false]);

  holdResult('ann@x.test', RESULT, s, 0);
  dropExpired(s, KEPT_FOR - 1);
  forgetKept(RESULT.id, 'bob@x.test', s);
  forgetKept(99, 'ann@x.test', s);
  assert.match(all(s), /private note/);
  forgetKept(RESULT.id, 'Ann@x.test', s);
  assert.doesNotMatch(all(s), /private note/);
  assert.equal(KEPT_FOR, 4 * 86400000);
});

test('both checks skip a result the kept copy already saved, and sign-in saves it before any screen', () => {
  assert.match(source('src/checks/team.js'), /if\(savedFromKept\(en\.ts\)\) return Promise\.resolve\(\);[\s\S]{0,400}forgetKept\(en\.ts,/);
  assert.match(source('src/checks/leader.js'), /if\(savedFromKept\(result\.ts\)\)[\s\S]{0,500}forgetKept\(result\.ts,S\.email\)/);
  const core = source('src/checks/core.js');
  assert.ok(core.indexOf('await saveKept(u.email, insertKept)') < core.indexOf('listeners.forEach'));
});

/* ---------------------------------------------------------------- the menu */

test('the portal’s menu opens the checks in the same tab, except during a live session', () => {
  const app = source('src/App.jsx');
  assert.match(app, /inSession=\{!!\(liveId \|\| liveAt\?\.draft\)\}/);
  assert.match(app, /const beside = inSession \? \{ target: '_blank', rel: 'noopener' \} : \{\};/);
  for (const name of ['My surveys']) {
    const link = app.match(new RegExp(`<a className="mi"[^\\n]*>${name}</a>`))[0];
    assert.match(link, /\{\.\.\.beside\}/, name);
    assert.doesNotMatch(link, /_blank/, name);
  }
});
