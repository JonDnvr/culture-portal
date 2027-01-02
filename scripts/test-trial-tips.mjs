// R11.23: a trial's next-step notices, the leader tips, their emails, and the two trial-ending warnings. The database
// tests need PGlite:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { tipFor, nextStep, planTip, stepList, dismissLabel, TIP_CAP } from '../supabase/functions/_shared/trialTips.js';
import { billingNotices, noticeEmail, noticesDue } from '../supabase/functions/_shared/billing.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const source = (f) => readFileSync(join(repo, f), 'utf8').replace(/\r/g, '');
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const NOW = Date.parse('2027-02-20T12:00:00Z');
const ago = (days) => new Date(NOW - days * 86400000).toISOString();
const fresh = { role: 'champion', launch_held: true, input: null, off: false, example: true, example_word: 'example', real: false, published: 0, drafts: 0, old_drafts: false,
  gather: false, surveyed: false, practice: false, recognized: false, plan: false, left: 29, last_at: ago(0), dismissed: {} };
const tip = (more, opt) => tipFor({ ...fresh, ...more }, { now: NOW, ...opt });
const id = (more, opt) => tip(more, opt)?.id ?? null;
const gone = (...ids) => Object.fromEntries(ids.map((x) => [x, ago(0)]));
const ready = { example: false, real: true, published: 1 };

test('one notice at a time, for the first unmet step, in order', () => {
  assert.equal(id({}), 'content');
  assert.equal(id({ dismissed: gone('content') }), 'source');
  assert.equal(id({ example: false }), 'source');
  const g = tip({ example: false, dismissed: gone('source') });
  assert.deepEqual([g.id, g.third.label], ['gather', 'Take the survey']);
  assert.equal(tip({ example: false, surveyed: true, dismissed: gone('source') }).third, undefined);
  assert.match(tip({ example: false, surveyed: true, dismissed: gone('source') }, { low: ['Cause', 'Cheer'] }).text, /Cause and Cheer/);
  // Survey never comes before Gather is offered, and is skipped when already done.
  assert.equal(id({ example: false, dismissed: gone('source', 'gather') }), 'survey');
  assert.equal(id({ example: false, surveyed: true, dismissed: gone('source', 'gather') }), null);
  const heard = { example: false, gather: true, surveyed: true, dismissed: gone('source') };
  assert.equal(id(heard), 'refine');
  assert.equal(id({ ...heard, real: true, drafts: 2, old_drafts: true }), 'drafts');
  assert.match(tip({ ...heard, real: true, drafts: 2, old_drafts: true }).title, /You have 2 drafts/);
  assert.equal(id({ ...heard, real: true, drafts: 2 }), null, 'drafts under 3 days old wait');
  assert.equal(id({ ...heard, ...ready }), 'practice');
  assert.equal(id({ ...heard, ...ready, practice: true }), 'recognize');
  assert.equal(id({ ...heard, ...ready, practice: true, recognized: true }), null);
  assert.equal(tip({ example_word: 'draft' }).title, 'Your portal starts with draft content');
});

test('some come back after 3 days; the rest are gone for good', () => {
  for (const [key, more] of [['gather', {}], ['drafts', { real: true, gather: true, drafts: 1, old_drafts: true }], ['practice', { ...ready, gather: true }]]) {
    const f = { example: false, surveyed: true, ...more };
    const dismissed = (d) => ({ source: ago(9), [key]: ago(d) });
    assert.notEqual(id({ ...f, dismissed: dismissed(2) }), key);
    assert.equal(id({ ...f, dismissed: dismissed(3) }), key);
    assert.equal(dismissLabel(key), 'Dismiss for 3 days');
  }
  for (const [key, more] of [['content', {}], ['source', { example: false }], ['survey', { example: false, gather: true, real: true }], ['recognize', { ...ready, gather: true, surveyed: true, practice: true }]]) {
    assert.notEqual(id({ ...more, dismissed: { [key]: ago(90) } }), key);
    assert.equal(dismissLabel(key), "Don't show this again");
  }
});

test('no progress for 5 days says to pick up again, except in the last week', () => {
  const idle = { example: false, last_at: ago(5), dismissed: gone('source') };
  const t = tip(idle);
  assert.deepEqual([t.id, t.title, t.miles.label, t.plain.label], ['resume', 'Pick up where you left off', 'Give me a 10-minute start', 'Open Gather']);
  assert.match(t.text, /^Next: Start with Gather\./);
  assert.equal(id({ ...idle, last_at: ago(4) }), 'gather');
  assert.equal(id({ ...idle, left: 7 }), 'gather');
  assert.equal(id({ ...idle, dismissed: { resume: ago(1) } }), null);
  assert.equal(id({ ...idle, dismissed: { source: ago(9), resume: ago(3) } }), 'resume');
});

test('leaders get at most three tips, once something is published; off stops everything', () => {
  const leader = { ...ready, role: 'leader' };
  assert.equal(id({ ...leader, published: 0 }), null);
  assert.equal(id(leader), 'leader-recognize');
  assert.equal(id({ ...leader, recognized: true }), 'leader-practice');
  assert.equal(id({ ...leader, role: 'admin', dismissed: gone('leader-recognize', 'leader-practice') }), 'leader-onetoone');
  assert.equal(id({ ...leader, dismissed: gone('leader-recognize', 'leader-practice', 'leader-onetoone') }), null);
  assert.equal(id({ off: true }), null);
  assert.equal(id({ ...leader, off: true }), null);
  assert.equal(tipFor(null), null);
});

test('the guide marks the same next step, in any order of doing', () => {
  assert.deepEqual(stepList('ways').map((s) => s[0]), ['survey', 'gather', 'refine', 'input', 'settle', 'howto', 'launch', 'practice', 'decide']);
  assert.match(stepList('ways')[2][1], /ways/);
  assert.equal(nextStep(fresh), 'gather');
  assert.equal(nextStep({ ...fresh, surveyed: true, practice: true }), 'gather');
  assert.equal(nextStep({ ...fresh, gather: true, surveyed: true, input: true, published: 2 }), 'settle');
  assert.equal(nextStep({ ...fresh, gather: true, surveyed: true, input: true, settled: true, published: 2 }), 'practice');
  assert.equal(nextStep({ ...fresh, gather: true, surveyed: true, published: 2, old_drafts: true }), 'refine');
  for (const f of ['src/components/TrialGuide.jsx', 'src/components/TrialTips.jsx']) assert.match(source(f), /_shared\/trialTips\.js/);
  assert.doesNotMatch(source('src/components/TrialGuide.jsx'), /Week \d|Next: take the check/);
});

test('tip emails: after a day, once each, within the weekly cap', () => {
  const row = (key, seen, sent = null) => ({ key, seen_at: ago(seen), sent_at: sent == null ? null : ago(sent) });
  const plan = (rows, key, cap = TIP_CAP.champion) => planTip({ rows, id: key, now: NOW, cap });
  assert.deepEqual(plan([], 'gather'), { drop: [], add: true, send: false });
  assert.equal(plan([row('gather', 0.2)], 'gather').send, false);
  assert.equal(plan([row('gather', 1)], 'gather').send, true);
  assert.equal(plan([row('gather', 9, 8)], 'gather').send, false, 'once');
  assert.equal(plan([row('gather', 1), row('a', 9, 2), row('b', 9, 5)], 'gather').send, false, 'champion: 2 a week');
  assert.equal(plan([row('gather', 1), row('a', 9, 2), row('b', 9, 7)], 'gather').send, true);
  assert.equal(plan([row('gather', 1), row('a', 9, 2)], 'gather', TIP_CAP.other).send, false, 'others: 1');
  // Dismissed or done: it stops being "showing", so its day starts again later.
  assert.deepEqual(plan([row('gather', 3)], undefined), { drop: ['gather'], add: false, send: false });
  assert.deepEqual(plan([row('gather', 3), row('a', 9, 2)], 'survey').drop, ['gather']);
  const job = source('supabase/functions/billing-notices/index.ts');
  assert.doesNotMatch(job, /ai\.ts|anthropic|askMiles/i);
  for (const need of [/email_opt_out/, /inactive/, /unsubscribed_at/, /daysLeft <= 7\) continue/, /TIP_CAP/]) assert.match(job, need);
});

/* ------------------------------------------------------------- the warnings */

const org = { name: 'Acme', plan: 'unlimited', trial_ends_at: '2027-02-26', plans_from: 15,
  built: { behaviors: 2, sessions: 0, recognitions: 1, teammates: 4 }, next_step: 'Gather culture ideas' };

test('two warnings, only the latest one due, none once a plan and card are in place', () => {
  const due = (day, more) => noticesDue({ ...org, ...more }, day).map((n) => n.kind);
  assert.deepEqual(due('2027-02-18'), []);
  assert.deepEqual(due('2027-02-19'), ['trial-7']);
  assert.deepEqual(due('2027-02-23'), ['trial-7']);
  assert.deepEqual(due('2027-02-24'), ['trial-2']);
  assert.deepEqual(due('2027-02-26'), ['trial-2']);
  assert.deepEqual(due('2027-02-24', { has_payment_method: true, billing_cycle: 'monthly' }), []);
  assert.deepEqual(due('2027-02-24', { has_payment_method: true }), ['trial-2'], 'a card with no plan picked is not covered');
});

test('what the warnings say', () => {
  const seven = noticeEmail('trial-7', org, '2027-02-19');
  assert.equal(seven.subject, "Acme: 7 days left, here's what you've built");
  assert.match(seven.body, /So far: 2 published behaviors, 1 recognition\./);
  assert.doesNotMatch(seven.body, /0 |practice session/);
  assert.match(seven.body, /can still keep refining the purpose, values, and behaviors, and run and track the behavior of the week[\s\S]*4 teammates lose access[\s\S]*Miles credit ends\. You can still buy more[\s\S]*Plans start at \$15 a month for up to 9 people/);
  const none = noticeEmail('trial-7', { ...org, built: { behaviors: 0, sessions: 0, recognitions: 0, teammates: 1 } }, '2027-02-21');
  assert.match(none.subject, /5 days left/);
  assert.match(none.body, /A good next step: Gather culture ideas\./);
  assert.match(none.body, /1 teammate loses access/);
  const two = noticeEmail('trial-2', org, '2027-02-24');
  assert.equal(two.subject, 'Acme: your trial ends Friday');
  assert.match(two.body, /February 26, 2027[\s\S]*4 teammates lose access\. Nothing is deleted[\s\S]*run and track the behavior of the week/);
  assert.equal(two.action.label, 'Choose a plan');
  for (const [kind, day] of [['trial-7', '2027-02-19'], ['trial-2', '2027-02-24'], ['trial-ended', '2027-02-28']]) {
    const m = noticeEmail(kind, org, day);
    assert.equal(m.also, null);
    assert.doesNotMatch(m.body + billingNotices(org, day)[0].text, /PDF|print|—/i);
  }
  assert.match(noticeEmail('trial-ended', org, '2027-02-28').body, /still buy Miles credit/);
  assert.match(billingNotices(org, '2027-02-24')[0].text, /^2 days left/);
});

/* ------------------------------------------------------------- the database */

const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] ?? { v: null })[0];
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const call = (db, user, fn, ...args) => as(db, user, () => val(db, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args));
async function person(db, org, role) {
  const email = `${role}@x.test`;
  const user = await val(db, 'insert into auth.users (email) values ($1) returning id', [email]);
  await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $4)', [org, user, role, email]);
  return user;
}
async function world(db) {
  const org = await val(db, `insert into organizations (slug, name, plan, trial_ends_at, trial_used, has_example_content)
    values ('t', 't', 'unlimited', portal_today() + 29, true, true) returning id`);
  const champion = await person(db, org, 'champion');
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  await db.query(`insert into values_ (org_id, name, is_example) values ($1, 'Care', true)`, [org]);
  await db.query(`insert into behaviors (org_id, number, title, description, is_example) values ($1, 1, 'Example one', '', true)`, [org]);
  await db.query('select seed_r9_systems($1)', [org]);
  return { org, champion };
}

test('what the database says about each role, and dismissals that restart', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await applyFile(db, join(repo, 'supabase', 'migrations', '2027-02-07-r11.23-trial-notices.sql'));   // safe to run twice
  const w = await world(db);
  const leader = await person(db, w.org, 'leader');
  const member = await person(db, w.org, 'member');
  const facts = (u = w.champion) => call(db, u, 'trial_tips', w.org);
  assert.equal(await facts(member), null);
  let f = await facts();
  assert.deepEqual([f.role, f.day, f.left, f.example, f.example_word, f.real, f.published, f.gather, f.surveyed, f.practice, f.recognized, f.guide, f.off],
    ['champion', 1, 29, true, 'example', false, 0, false, false, false, false, true, false]);
  assert.equal(tipFor(f).id, 'content');
  assert.equal((await facts(leader)).role, 'leader');
  assert.equal(tipFor(await facts(leader)), null);

  // A result from before the portal counts as the survey done.
  await db.query(`insert into check_results (user_id, kind, answers) values ($1, 'culture', array_fill(3, array[24])::smallint[])`, [w.champion]);
  await db.query(`insert into behaviors (org_id, number, title, description, is_draft, created_at) values ($1, 2, 'Drafted', '', true, now() - interval '4 days')`, [w.org]);
  f = await facts();
  assert.deepEqual([f.surveyed, f.real, f.drafts, f.old_drafts, f.published], [true, true, 1, true, 0]);
  await db.query('update behaviors set is_draft = false where org_id = $1 and number = 2', [w.org]);
  const recognition = await val(db, 'select id from behaviors where org_id = $1 and number = 2', [w.org]);
  await db.query(`insert into recognitions (org_id, behavior_id, author_id, author_name, recipient, body, is_example) values ($1, $2, $3, 'x', 'y', 'z', true)`, [w.org, recognition, w.champion]);
  f = await facts();
  assert.deepEqual([f.published, f.recognized, f.behavior], [1, false, recognition]);
  assert.deepEqual(await val(db, 'select trial_built($1)', [w.org]), { behaviors: 1, sessions: 0, recognitions: 0, teammates: 2 });

  const key = `tip:gather:${w.org}`;
  await call(db, w.champion, 'dismiss_notice', key);
  await db.query(`update notice_dismissals set at = now() - interval '5 days' where key = $1`, [key]);
  await call(db, w.champion, 'dismiss_notice', key);
  assert.ok(Date.now() - Date.parse((await facts()).dismissed.gather) < 60000, 'a repeat × starts the 3 days again');
  assert.deepEqual((await facts(leader)).dismissed, {}, 'dismissals are each person’s own');
  await call(db, w.champion, 'dismiss_notice', `trialguide:${w.org}`);
  assert.equal((await facts()).guide, false);
  assert.equal((await facts()).role, 'champion', 'closing the guide keeps the tips');
  await call(db, w.champion, 'dismiss_notice', `tipsoff:${w.org}`);
  assert.equal(tipFor(await facts()), null);
  for (const fn of ['trial_facts(uuid, uuid)', 'trial_built(uuid)']) assert.equal(await val(db, `select has_function_privilege('authenticated', '${fn}', 'execute')`), false, fn);
  assert.equal(await val(db, `select has_function_privilege('anon', 'trial_tips(uuid)', 'execute')`), false);
  await db.query('update organizations set trial_ends_at = portal_today() - 1 where id = $1', [w.org]);
  assert.equal(await facts(), null, 'trial only');
});

test('after a trial the champion can still edit their culture', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const value = await val(db, 'select id from values_ where org_id = $1', [w.org]);
  const behavior = await val(db, 'select id from behaviors where org_id = $1', [w.org]);
  await db.query('update organizations set trial_ends_at = portal_today() - 1 where id = $1', [w.org]);
  assert.equal(await val(db, 'select access_status($1)', [w.org]), 'trial_ended');
  const changed = (sql, args) => as(db, w.champion, async () => (await db.query(`${sql} returning 1`, args)).rows.length);
  assert.equal(await changed(`update organizations set mission = 'm', vision = 'v' where id = $1`, [w.org]), 1, 'purpose');
  assert.equal(await changed(`update values_ set description = 'd' where id = $1`, [value]), 1, 'values');
  assert.equal(await changed(`update behaviors set description = 'd' where id = $1`, [behavior]), 1, 'behaviors');
  assert.equal(await changed(`update rituals set name = 'Ours' where org_id = $1 and name = 'Behavior of the Week'`, [w.org]), 1, 'rituals');
  assert.equal(await changed(`insert into stories (org_id, behavior_id, author_id, author_name, body) values ($1, $2, $3, 'C', 'A story')`, [w.org, behavior, w.champion]), 1, 'stories');
});
