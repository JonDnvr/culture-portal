// R11.23: My surveys, the two headers, the invite form's rules, landing redirects, and bringing the invited people to a
// new portal. The database tests need PGlite:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { headerHTML, headerKind, TABS } from '../src/checks/nav.js';
import { landingFor } from '../src/checks/direct.js';
import { autoCode, cards, holdInvite, makeEnsure, parseEmails, resultLine, surveyFor, takeInvite, trialSurvey } from '../src/checks/surveys.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const source = (f) => readFileSync(join(repo, f), 'utf8').replace(/\r/g, '');
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

/* ------------------------------------------------------------------ headers */

const member = { email: 'pat@x.test', name: 'Pat Example', hasOrg: true, portal: { name: 'Summit Works', initials: 'SW' } };
const outsider = { email: 'pat@x.test', name: 'Pat', hasOrg: false };
const head = (user, answering) => headerHTML({ user, answering, here: 'inspire', logo: 'l', home: 'h' });

test('each kind of visitor sees its own header', () => {
  assert.deepEqual([headerKind(member), headerKind(outsider), headerKind(null), headerKind(member, true)], ['portal', 'in', 'out', 'simple']);
  assert.match(head(member), /Summit Works[\s\S]*Back to the portal[\s\S]*My surveys[\s\S]*Sign out/);
  assert.doesNotMatch(head(member), /Pricing/);
  assert.match(head(outsider), /Build your culture[\s\S]*Pricing[\s\S]*Pat[\s\S]*Sign out[\s\S]*chk-tabs/);
  assert.doesNotMatch(head(outsider), /Back to the portal/);
  assert.match(head(null), /data-signin/);
  assert.doesNotMatch(head(null), /chk-tabs/);
  for (const u of [member, outsider, null]) assert.doesNotMatch(head(u, true), /chk-tabs|Pricing|Sign|chk-bar/);
  assert.doesNotMatch(head(member) + head(outsider), /_blank/);
  assert.match(head(member), /aria-current="page">Inspirational Leadership/);
});

test('a tab opens the saved result, else the start screen; nobody with a result is asked to start over', () => {
  assert.deepEqual(TABS.map((t) => t.href), ['/checks?account=1', '/checks?check=culture&result=latest', '/checks?check=inspire&result=latest', '/checks?check=maturity&result=latest']);
  for (const f of ['src/checks/team.js', 'src/checks/leader.js']) assert.match(source(f), /qsParam\('result'\)==='latest'/);
  assert.match(source('src/checks/team.js'), /if\(rows\.length\)\{ S\.entry=\{[^}]*saved:true[^}]*\}; S\.screen='results'; \}\n {6}else \{ S\.fromHistory=false; S\.screen='intro'; \}/);
  assert.match(source('src/checks/leader.js'), /if\(!rows\.length\)\{ S\.fromHistory=false; return; \}/);
});

test('signed out, a bare survey address goes to its landing page', () => {
  const store = (v) => ({ getItem: () => v });
  assert.equal(landingFor('?check=culture', store(null)), '/team-culture');
  assert.equal(landingFor('?check=inspire', store(null)), '/inspirational-leadership');
  assert.equal(landingFor('?check=maturity', store('{"answers":[0,0]}')), '/leadership-maturity');
  assert.equal(landingFor('?check=maturity', store('{"answers":[3,0]}')), null, 'a half-finished survey stays');
  for (const q of ['?check=culture&start=1', '?check=culture&code=x', '?check=maturity&account=1', '?check=all', '?check=team', '?code=x', '']) assert.equal(landingFor(q, store(null)), null, q);
});

/* ----------------------------------------------------------- the invite form */

test('pressing twice makes one survey, and a result that has one gets people added to it', async () => {
  let made = 0; const have = [];
  const ensure = makeEnsure({ list: async () => have, create: async (kind, answers) => { made++; const s = { code: `c${made}`, kind, base: answers }; have.unshift(s); return s; } });
  const [a, b] = await Promise.all([ensure('culture', [1, 2]), ensure('culture', [1, 2])]);
  assert.equal(a, b);
  assert.equal(made, 1);
  assert.equal((await makeEnsure({ list: async () => have, create: async () => assert.fail('already there') })('culture', [1, 2])).code, 'c1');
  assert.equal(surveyFor([{ kind: 'culture', base: [1, 2], closed: true }], 'culture', [1, 2]), null, 'a closed one takes nobody');
  // A failure is not remembered.
  let tries = 0;
  const flaky = makeEnsure({ list: async () => [], create: async () => { if (!tries++) throw new Error('down'); return { code: 'ok' }; } });
  await assert.rejects(flaky('culture', [1]));
  assert.equal((await flaky('culture', [1])).code, 'ok');
  assert.match(autoCode('Team survey Dec 2026'), /^team-survey-dec-2026-[a-z0-9]{4}$/);
});

test('nothing is sent without pressing send', () => {
  const form = source('src/checks/invite.js');
  assert.equal(form.match(/action: 'invite'/g).length, 1);
  assert.match(form, /const send = \(\) => \{[\s\S]{0,700}action: 'invite'/);
  // send() runs from the button, or after signing in while the window the button opened is still up.
  assert.deepEqual(form.match(/[^.\w]send\(\)/g), [' send()']);
  assert.match(form, /waiting\?\.key === key && waiting\.window\.isConnected\) \{[\s\S]{0,120}if \(then === 'send'\) send\(\);/);
  assert.match(form, /return needAccount\('send'\)/);
  // What storage holds only fills the box.
  assert.doesNotMatch(form.slice(form.indexOf('const p = takeInvite')), /send\(|copy\(/);
});

test('typed addresses wait a day, and only for the account they were typed for', () => {
  const m = new Map(); const s = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  holdInvite({ kind: 'culture', emails: 'a@x.test', to: 'me@x.test' }, s, 0);
  assert.equal(takeInvite('other@x.test', 'culture', s, 1), null);
  assert.equal(takeInvite('me@x.test', 'culture', s, 1).emails, 'a@x.test');
  assert.equal(takeInvite('me@x.test', 'culture', s, 2), null, 'once');
  holdInvite({ kind: 'culture', emails: 'a@x.test', to: 'me@x.test' }, s, 0);
  assert.equal(takeInvite('me@x.test', 'culture', s, 86400000), null);
  assert.equal(m.size, 0);
  assert.deepEqual(parseEmails('A@x.test, a@x.test; nope'), { valid: ['a@x.test'], invalid: ['nope'] });
});

/* --------------------------------------------------------------- My surveys */

test('cards, result lines, and the one survey the trial offer sits on', () => {
  assert.deepEqual(cards([], []).map((c) => c.kind), ['culture', 'inspire', 'maturity']);
  assert.equal(cards([{ kind: 'team', taken_at: '2026-01-01' }], []).length, 4);
  assert.deepEqual(resultLine('maturity', Array(10).fill(3)), { pill: 'Managing', tone: 'managing', text: '3.0 of 5' });
  assert.equal(resultLine('inspire', Array(18).fill(4)).text, 'Centeredness 4.0 of 5');
  assert.equal(resultLine('culture', Array(24).fill(4)).text, 'Heart 4.0, Head 4.0');
  const s = (kind, responses, created) => ({ kind, responses, created, code: `${kind}-${created}` });
  assert.equal(trialSurvey([s('culture', 2, '5'), s('inspire', 3, '4'), s('team', 3, '1'), s('culture', 5, '2')]).code, 'culture-2');
  assert.equal(trialSurvey([s('culture', 2, '5'), s('maturity', 3, '1'), s('inspire', 4, '2')]).code, 'inspire-2');
  assert.equal(trialSurvey([s('culture', 2, '5')]), null);
});

test('the menus: My surveys in the portal and on the Survey screen', () => {
  const app = source('src/App.jsx');
  assert.match(app, /href="\/checks\?account=1" \{\.\.\.beside\}[^\n]*>My surveys<\/a>/);
  assert.doesNotMatch(app, />Team Culture Check<\/a>|>Leadership Maturity<\/a>/);
  assert.match(source('src/views/TeamChecks.jsx'), /Take it yourself<\/a><a className="btn ghost" href="\/checks\?account=1">My surveys<\/a>/);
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
const account = (db, email) => val(db, 'insert into auth.users (email) values ($1) returning id', [email]);
async function organization(db, name, champion, email) {
  const org = await val(db, 'insert into organizations (slug, name) values ($1, $1) returning id', [name]);
  await db.query(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'champion', 'C', $3)`, [org, champion, email]);
  return org;
}
const invite = (db, code, email, responded = false) => db.query(`insert into check_invites (survey_id, email, responded) select id, $2, $3 from check_surveys where code = $1`, [code, email, responded]);

test('a new portal is offered the invited people; a leader check is never shared', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, join(repo, 'supabase', 'migrations', '2027-02-05-r11.23-my-surveys.sql'));   // safe to run twice
  const owner = await account(db, 'champ@x.test');
  const other = await account(db, 'other@x.test');
  await call(db, owner, 'check_create', 'Mine', 'mine-1', null, null, 'culture');
  await call(db, owner, 'check_create', 'Me', 'lead-1', Array(18).fill(3), null, 'inspire');
  await call(db, owner, 'check_create', 'Not carried', 'stay-1', null, null, 'culture');
  await call(db, other, 'check_create', 'Theirs', 'theirs-1', null, null, 'culture');
  for (const [code, email, done] of [['mine-1', 'ann@x.test', true], ['mine-1', 'champ@x.test'], ['mine-1', 'member@x.test'], ['lead-1', 'Bob@x.test'], ['lead-1', 'ann@x.test'], ['stay-1', 'no@x.test'], ['theirs-1', 'secret@x.test']]) await invite(db, code, email, done);

  assert.deepEqual((await call(db, owner, 'my_checks', null)).find((s) => s.code === 'lead-1').base, Array(18).fill(3));
  await call(db, owner, 'check_carry', 'mine-1');
  await call(db, owner, 'check_carry', 'lead-1');
  await assert.rejects(call(db, other, 'check_carry', 'mine-1'));
  const org = await organization(db, 'fresh', owner, 'champ@x.test');
  const member = await account(db, 'member@x.test');
  await db.query(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'member', 'M', 'member@x.test')`, [org, member]);
  assert.equal(await call(db, owner, 'check_claim', org), 1);
  const lead = (await db.query(`select org_id, team_id, carry_at from check_surveys where code = 'lead-1'`)).rows[0];
  assert.deepEqual(lead, { org_id: null, team_id: null, carry_at: null });
  const shown = JSON.stringify(await call(db, owner, 'team_checks', org));
  assert.doesNotMatch(shown, /lead-1/);
  assert.equal(await val(db, `select org_id from check_surveys where code = 'stay-1'`), null);

  // Everyone invited, answered or not, as bare addresses; not the champion, a member, or anyone else's list.
  assert.deepEqual(await call(db, owner, 'check_invited', org), ['ann@x.test', 'bob@x.test']);
  assert.deepEqual(await call(db, member, 'check_invited', org), []);
  assert.deepEqual(await call(db, other, 'check_invited', org), []);
  await db.query(`insert into org_invites (org_id, email, created_by) values ($1, 'ann@x.test', $2)`, [org, owner]);
  assert.deepEqual(await call(db, owner, 'check_invited', org), ['bob@x.test']);
  for (const f of ['check_invited(uuid)', 'check_carry(text)', 'check_claim(uuid)', 'my_checks(text)']) assert.equal(await val(db, `select has_function_privilege('anon', '${f}', 'execute')`), false, f);
});

test('the portal sends nothing to them until the champion presses Send', () => {
  const list = source('src/components/SurveyPeople.jsx');
  assert.equal(list.match(/createUser\(/g).length, 1);
  assert.match(list, /const send = async \(\) => \{[\s\S]*createUser\(/);
  assert.match(list, /onClick=\{send\}/);
  assert.doesNotMatch(list.match(/useEffect\([\s\S]*?\}, \[org\.id\]\);/)[0], /createUser|send/);
});
