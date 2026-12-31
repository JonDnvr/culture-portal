// The one-click unsubscribe on member emails, and the subjects that say who is
// asking. The real rhythm-emails and unsubscribe functions run against a small
// pretend database; nothing touches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { signUnsubscribe, readUnsubscribe, optOut, withUnsubscribe, PREFS } from '../supabase/functions/_shared/unsubscribe.js';

const root = fileURLToPath(new URL('../supabase/functions/', import.meta.url));
const KEY = 'service-role-test-key';
const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: KEY, RESEND_API_KEY: 're_test', PUBLIC_APP_URL: 'https://app.test' };

/* ---------------- a pretend database, mail service, and Deno ---------------- */

let tables = {}, rpcs = {}, writes = [], posts = [], handler;
function from(name) {
  let rows = [...(tables[name] ?? [])], one = false, wrote = false;
  const where = (col, ok) => { rows = rows.filter((r) => !(col in r) || ok(r[col])); };
  const q = new Proxy({}, {
    get: (_, k) => {
      // After a write, later filters leave its answer alone.
      if (k === 'then') return (done, fail) => Promise.resolve({ data: one ? rows[0] ?? null : rows, error: null }).then(done, fail);
      return (a, b) => {
        if (wrote && k !== 'then') return q;
        if (k === 'eq') where(a, (v) => v === b);
        if (k === 'in') where(a, (v) => b.includes(v));
        if (k === 'single' || k === 'maybeSingle') one = true;
        if (['insert', 'update', 'upsert'].includes(k)) { writes.push([name, k, a]); rows = [{ id: 'new' }]; wrote = true; }
        return q;
      };
    }
  });
  return q;
}
globalThis.__db = { from, rpc: async (name, args) => ({ data: rpcs[name]?.(args) ?? null, error: null }) };
globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => { handler = h; } };
globalThis.fetch = async (url, init) => { posts.push({ url, body: JSON.parse(init.body) }); return new Response('{}'); };

/** The real function, with the database and Miles stubbed, and its inner senders exported. */
async function load(entry, exports = []) {
  const out = await build({
    entryPoints: [root + entry], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
    plugins: [{
      name: 'stubs',
      setup(b) {
        b.onResolve({ filter: /^https:|_shared\/ai\.ts$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({
          contents: a.path.startsWith('https:') ? 'export const createClient = () => globalThis.__db;'
            : "export const chat = async () => ({ text: '- One thing is due.' }); export const modelFor = async () => ({}); export const recordRun = async () => {};"
        }));
        if (exports.length) b.onLoad({ filter: /rhythm-emails[\\/]index\.ts$/ }, (a) => ({ contents: `${readFileSync(a.path, 'utf8')}\nexport { ${exports.join(', ')} };`, loader: 'ts' }));
      }
    }]
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

const fn = await load('rhythm-emails/index.ts', ['asyncMails', 'recapMails', 'runRhythm', 'brief', 'reminders', 'digest', 'commentNotice', 'ideasInvite', 'captureNotice', 'decidedMails', 'aboutReady', 'deliver']);
const cron = handler;

/* ------------------------------------------------------------------ fixtures */

const org = { id: 'org-1', name: "O'Brien Co", digest_enabled: true, digest_since: null, rhythm_email_time: '07:00', execute_enabled: true, rhythms_enabled: true };
const jon = { org_id: 'org-1', user_id: 'u-jon', display_name: 'Jon Smith', email: 'jon@x.test', inactive: false, reminders: true, role: 'champion' };
const ann = { org_id: 'org-1', user_id: 'u-ann', display_name: 'Ann Lee', email: 'ann@x.test', inactive: false, reminders: true, role: 'member' };
const rhythm = { id: 'r-1', org_id: 'org-1', name: 'Weekly', audience: 'people', system_category_id: null };
const run = { id: 'it-1', org_id: 'org-1', rhythm_id: 'r-1', recorded_by: 'u-jon', async_until: '2027-01-08T23:00:00Z', live_invites: ['u-ann'], status: 'open' };
function world(extra = {}) {
  posts = []; writes = [];
  tables = { organizations: [org], memberships: [jon, ann], rhythms: [rhythm], rhythm_people: [{ rhythm_id: 'r-1', user_id: 'u-ann' }], ...extra };
  rpcs = { unconfirmed_emails: () => [], ai_room_for: () => true };
}
const sent = () => posts.flatMap((p) => [p.body].flat());
/** The preference each email's one-click link turns off, by address; null without a header. */
async function prefs(mails) {
  const out = {};
  for (const m of mails) {
    assert.equal('unsub' in m, false, 'the mark is not sent to Resend');
    const url = m.headers?.['List-Unsubscribe']?.match(/^<(.*)>$/)[1];
    if (url) {
      assert.equal(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
      assert.ok(url.startsWith('https://db.test/functions/v1/unsubscribe?p='));
      assert.ok(!url.includes(KEY));
      const t = await readUnsubscribe(KEY, new URL(url).searchParams.get('p'));
      assert.equal(t.org, 'org-1');
      assert.equal(tables.memberships.find((x) => x.user_id === t.user).email, [m.to].flat()[0], 'the link is for whoever got it');
      out[[m.to].flat()[0]] = t.pref;
    } else out[[m.to].flat()[0]] = null;
  }
  return out;
}
const deliver = async (mails) => { await fn.deliver(mails); return prefs(sent()); };

/* --------------------------------------------------------------------- token */

test('a token reads back, and any change to it is refused', async () => {
  const t = await signUnsubscribe(KEY, 'org-1', 'u-ann', 'async_emails');
  assert.deepEqual(await readUnsubscribe(KEY, t), { org: 'org-1', user: 'u-ann', pref: 'async_emails', value: false });
  const [o, u, p, s] = t.split('.');
  const flip = `${s[0] === 'A' ? 'B' : 'A'}${s.slice(1)}`;
  for (const bad of [['org-2', u, p, s], [o, 'u-jon', p, s], [o, u, 'week_emails', s], [o, u, p, flip], [o, u, p, ''], [o, u, p, s, 'x']]) assert.equal(await readUnsubscribe(KEY, bad.join('.')), null, bad.join('.'));
  assert.equal(await readUnsubscribe('another-key', t), null);
  assert.equal(await readUnsubscribe(KEY, ''), null);
  assert.equal(PREFS.email_opt_out, true);
});

test('a preference outside the list is refused', async () => {
  for (const pref of ['role', 'inactive', 'constructor', '__proto__']) {
    await assert.rejects(signUnsubscribe(KEY, 'org-1', 'u-ann', pref), (e) => !e.message.includes(KEY));
    assert.equal(await readUnsubscribe(KEY, `org-1.u-ann.${pref}.${'A'.repeat(43)}`), null);
  }
});

test('headers are added to marked emails only, and both Resend calls keep them', async () => {
  const [a, b] = await withUnsubscribe([optOut({ to: ['a'] }, 'o', 'u', 'reminders'), optOut({ to: ['b'] }, 'o', null, 'reminders')], 'https://db.test', KEY);
  assert.ok(a.headers['List-Unsubscribe']);
  assert.deepEqual(b, { to: ['b'] });
  world();
  await fn.deliver([optOut({ to: [ann.email] }, 'org-1', 'u-ann', 'reminders')]);
  await fn.deliver([jon, ann].map((p) => optOut({ to: [p.email] }, 'org-1', p.user_id, 'reminders')));
  assert.deepEqual(posts.map((p) => p.url), ['https://api.resend.com/emails', 'https://api.resend.com/emails/batch']);
  assert.equal(sent().filter((m) => m.headers['List-Unsubscribe-Post']).length, 3);
});

/* ------------------------------------------------- the emails and subjects */

test('a session to answer: who is asking, in the ask and the reminder', async () => {
  world();
  const { mails } = await fn.asyncMails(run, org, {});
  const m = mails.find((x) => x.to[0] === ann.email);
  assert.equal(m.subject, "Jon at O'Brien Co asks for your answers: Weekly");
  assert.match(m.html, /Your answers are wanted/);
  assert.match(m.text, /closes Fri, Jan 8/);
  assert.equal((await deliver(mails))[ann.email], 'async_emails');
  world();
  const again = await fn.asyncMails(run, org, { reminder: true });
  assert.match(again.mails[0].subject, /^Still open: Weekly at O'Brien Co, answer by Fri, Jan 8/);
  world({ memberships: [{ ...jon, display_name: null }, ann], rhythms: [{ ...rhythm, name: 'Week\r\nBcc: x' }] });
  const bare = await fn.asyncMails(run, org, {});
  assert.equal(bare.mails[0].subject, "O'Brien Co asks for your answers: Week Bcc: x");
});

test('a Culture review: the ask, the reminder, and the recap', async () => {
  const review = { culture_reviews: [{ iteration_id: 'it-1' }] };
  world(review);
  const { mails } = await fn.asyncMails(run, org, {});
  assert.equal(mails[0].subject, "Jon at O'Brien Co asks for your Culture review");
  assert.match(mails[0].html, /Your answers are wanted/);
  assert.equal((await deliver(mails))[ann.email], 'async_emails');
  world(review);
  assert.match((await fn.asyncMails(run, org, { reminder: true })).mails[0].subject, /^Still open: O'Brien Co's Culture review, answer by Fri, Jan 8/);
  world({ ...review, memberships: [{ ...jon, display_name: '' }, ann] });
  assert.equal((await fn.asyncMails(run, org, {})).mails[0].subject, "O'Brien Co asks for your Culture review");
  world();
  rpcs.review_answered = () => ['u-ann'];
  const recap = await fn.recapMails(org, 'it-1', {});
  assert.equal(recap[0].subject, "What O'Brien Co decided in its Culture review");
  assert.deepEqual(await deliver(recap), { [ann.email]: 'async_emails' });
});

test('weigh-ins carry async_emails; the owner’s and the decision emails check no preference', async () => {
  const item = { id: 'i-1', org_id: 'org-1', kind: 'issue', title: 'Parking', owner_id: 'u-jon', state: 'open' };
  const about = { ...run, rhythm_id: null, about_id: 'i-1', about_kind: 'item' };
  world({ items: [item], iterations: [about] });
  const { mails } = await fn.asyncMails(about, org, {});
  assert.ok(mails.length);
  assert.match(mails.find((m) => m.to[0] === ann.email).subject, /^Weigh in by /);
  assert.ok(Object.values(await deliver(mails)).every((p) => p === 'async_emails'));
  world({ items: [item], iterations: [about] });
  await fn.aboutReady('it-1', 'deadline');
  assert.deepEqual(await prefs(sent()), { [jon.email]: null });
  world({ items: [item] });
  const decided = await fn.decidedMails(about, item, org, 'u-jon');
  assert.deepEqual(await deliver(decided), { [ann.email]: null });
});

test('meeting emails and the brief each carry their own; a test send has no header', async () => {
  const due = [{ slot: { ritual_id: 'x', part: 'before', key: 'discussion' }, date: '2027-01-08' }];
  const ritual = { id: 'x', name: 'Talk', title: 'Talk', filter: 'discussion', description: 'Bring one topic.' };
  world({ rituals: [ritual] });
  await fn.runRhythm(rhythm, org, due);
  assert.deepEqual(await prefs(sent()), { [ann.email]: 'meeting_emails' });
  world({ rituals: [ritual] });
  await fn.runRhythm(rhythm, org, due, { onlyTo: jon });
  assert.deepEqual(await prefs(sent()), { [jon.email]: null });
  // Daily, so tomorrow is always one of its dates.
  world();
  await fn.brief({ ...rhythm, repeats: 'daily', starts_on: '2026-01-01' }, org, '2027-01-07T09:00', false);
  assert.deepEqual(await prefs(sent()), { [ann.email]: 'brief_emails' });
});

test('reminders, the digest, comment notices, and the ideas invite', async () => {
  world({ items: [{ id: 'c', org_id: 'org-1', owner_id: 'u-ann', kind: 'commitment', title: 'Call back', due_on: '2027-01-07', state: 'open', archived: false }] });
  await fn.reminders(org, '2027-01-06T08:00', false);
  assert.equal((await prefs(sent()))[ann.email], 'reminders');
  world({ notifications: [{ id: 'n', org_id: 'org-1', user_id: 'u-ann', actor_id: 'u-jon', record_kind: 'item', record_id: 'i', kind: 'comment', text: 'Hi' }] });
  await fn.digest(org, '2027-01-06T08:00', false);
  assert.deepEqual(await prefs(sent()), { [ann.email]: 'digest_emails' });
  world({ record_comments: [{ id: 'cm', org_id: 'org-1', kind: 'item', record_id: 'i', user_id: 'u-jon', body: 'Hi', parent_id: null, part: null }] });
  rpcs.get_record = () => ({ title: 'Parking', by: [{ id: 'u-ann' }], for: [], comments: [] });
  await fn.commentNotice('cm');
  assert.deepEqual(await prefs(sent()), { [ann.email]: 'email_opt_out' });
  world({ behaviors: [{ id: 'b', org_id: 'org-1', title: 'Listen', description: '' }] });
  await fn.ideasInvite('org-1', 'b', 'u-jon');
  assert.deepEqual(await prefs(sent()), { [ann.email]: 'email_opt_out' });
});

test('the capture notice checks no preference, so it has no header', async () => {
  world({ rhythm_people: [{ user_id: 'u-ann' }] });
  const { mails } = await fn.captureNotice(rhythm, true);
  assert.ok(mails.length);
  assert.doesNotMatch(readFileSync(`${root}_shared/send.ts`, 'utf8') + readFileSync(`${root}_shared/email.ts`, 'utf8'), /List-Unsubscribe|optOut/);
});

/* ----------------------------------------------------------- the link itself */

test('the link: a GET changes nothing, a POST turns off one column, a bad token is refused', async () => {
  await load('unsubscribe/index.ts');
  const unsubscribe = handler;
  handler = cron;
  const ask = (token, method = 'POST') => unsubscribe(new Request(`https://f.test/unsubscribe?p=${token}`, { method }));
  world();
  const good = await signUnsubscribe(KEY, 'org-1', 'u-ann', 'week_emails');
  const got = await ask(good, 'GET');
  assert.equal(got.status, 302);
  assert.equal(got.headers.get('location'), 'https://app.test/?open=emailprefs');
  assert.equal((await ask(`${good}x`)).status, 400);
  assert.equal((await ask('')).status, 400);
  assert.deepEqual(writes, []);
  const ok = await ask(good);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), 'Unsubscribed.');
  await ask(await signUnsubscribe(KEY, 'org-1', 'u-ann', 'email_opt_out'));
  assert.deepEqual(writes, [['memberships', 'update', { week_emails: false }], ['memberships', 'update', { email_opt_out: true }]]);
});
