// R11.17: nobody gets in until their address is shown to be theirs. These run the signup and manage-users functions
// themselves over PGlite, with Supabase Auth and Resend stood in for (so GoTrue's own behavior is assumed, not tested).
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay } from './db-chain.mjs';
import { withoutUnconfirmed, confirmedOnly } from '../supabase/functions/_shared/confirmed.js';
import { captureInvite, invitedBy } from '../src/lib/invited.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

/* ------------------------------------------------------- the stand-ins */

let world;   // { db, mail, links, mailDown }

/** Just enough of the Supabase client. Sign-in and links behave as GoTrue documents them. */
function createClient(url, key, opts) {
  const one = async (sql, args) => (await world.db.query(sql, args)).rows;
  const fail = (e) => ({ data: null, error: { message: e.message } });
  function from(table) {
    const s = { op: 'select', where: [], args: [], data: null, pick: null };
    const q = {
      select() { return q; }, insert(d) { s.op = 'insert'; s.data = d; return q; }, update(d) { s.op = 'update'; s.data = d; return q; },
      delete() { s.op = 'delete'; return q; },
      eq(c, v) { s.args.push(v); s.where.push(`${c} = $${s.args.length}`); return q; },
      ilike(c, v) { s.args.push(v); s.where.push(`${c} ilike $${s.args.length}`); return q; }, limit() { return q; },
      single() { s.pick = 'one'; return q; }, maybeSingle() { s.pick = 'one'; return q; },
      then(done, bad) { return run().then(done, bad); }
    };
    async function run() {
      try {
        const where = () => (s.where.length ? ` where ${s.where.join(' and ')}` : '');
        let rows;
        if (s.op === 'select') rows = await one(`select to_jsonb(x) j from ${table} x${where()}`, s.args);
        else if (s.op === 'delete') rows = await one(`delete from ${table}${where()} returning to_jsonb(${table}) j`, s.args);
        else {
          const list = [s.data].flat(), cols = Object.keys(list[0]).join(',');
          s.args.push(JSON.stringify(s.op === 'insert' ? list : list[0]));
          const n = `$${s.args.length}`;
          rows = s.op === 'insert'
            ? await one(`insert into ${table} (${cols}) select ${cols} from jsonb_populate_recordset(null::${table}, ${n}) returning to_jsonb(${table}) j`, s.args)
            : await one(`update ${table} set (${cols}) = row(${Object.keys(list[0]).map((c) => `(jsonb_populate_record(null::${table}, ${n})).${c}`)})${where()} returning to_jsonb(${table}) j`, s.args);
        }
        const data = rows.map((r) => r.j);
        return { data: s.pick ? data[0] ?? null : data, error: null };
      } catch (e) { return fail(e); }
    }
    return q;
  }
  const rpc = async (fn, args = {}) => {
    try {
      const names = Object.keys(args);
      const values = names.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
      const [{ set }] = await one('select proretset set from pg_proc where proname = $1 limit 1', [fn]);
      const rows = await one(`select to_jsonb(t) j from ${fn}(${names.map((k, i) => `${k} => $${i + 1}`)}) t`, values);
      return { data: set ? rows.map((r) => r.j) : rows[0]?.j ?? null, error: null };
    } catch (e) { return fail(e); }
  };
  const byId = async (id) => (await one('select * from auth.users where id::text = $1', [id]))[0] ?? null;
  const byEmail = async (e) => (await one('select * from auth.users where lower(email) = $1', [e.toLowerCase()]))[0] ?? null;
  const session = (u) => ({ access_token: `token-${u.id}`, user: u });
  const caller = opts?.global?.headers?.Authorization;
  const auth = {
    getUser: async (token) => ({ data: { user: await byId(String(token ?? caller ?? '').replace(/^(Bearer )?token-/, '')) }, error: null }),
    signInWithPassword: async ({ email, password }) => {
      const u = await byEmail(email);
      if (!u || !u.encrypted_password || u.encrypted_password !== password) return { data: { session: null }, error: { message: 'Invalid login credentials' } };
      if (!u.email_confirmed_at) return { data: { session: null }, error: { message: 'Email not confirmed' } };
      return { data: { session: session(u) }, error: null };
    },
    admin: {
      createUser: async ({ email, password, email_confirm, user_metadata = {}, app_metadata = {} }) => {
        if (await byEmail(email)) return { data: { user: null }, error: { message: 'already registered' } };
        const [u] = await one(`insert into auth.users (email, encrypted_password, email_confirmed_at, raw_user_meta_data, raw_app_meta_data)
          values ($1, $2, case when $3 then now() end, $4, $5) returning *`, [email, password ?? null, !!email_confirm, JSON.stringify(user_metadata), JSON.stringify(app_metadata)]);
        return { data: { user: u }, error: null };
      },
      deleteUser: async (id) => { await one('delete from auth.users where id = $1', [id]); return { error: null }; },
      getUserById: async (id) => ({ data: { user: await byId(id) }, error: null }),
      updateUserById: async (id, { password }) => { await one('update auth.users set encrypted_password = $2 where id = $1', [id, password]); return { error: null }; },
      generateLink: async ({ type, email }) => {
        let u = await byEmail(email);
        if (type === 'invite' && u?.email_confirmed_at) return { data: null, error: { message: 'already registered' } };
        if (!u && type === 'invite') u = (await auth.admin.createUser({ email })).data.user;
        const hashed_token = `h${world.links.size + 1}`;
        for (const [k, v] of world.links) if (v === u.id) world.links.delete(k);   // a newer link replaces the older
        world.links.set(hashed_token, u.id);
        return { data: { user: u, properties: { hashed_token } }, error: null };
      }
    }
  };
  return { from, rpc, auth };
}

/** The button on the page an account link opens (src/checks): proves the address, then sets the password. */
async function useAccountLink(mail, password) {
  const token = new URL(mail.url).searchParams.get('k');
  const id = world.links.get(token);
  if (!id) return false;
  world.links.delete(token);
  await world.db.query('update auth.users set email_confirmed_at = now(), encrypted_password = $2 where id = $1', [id, password]);
  return true;
}

const ENV = { SUPABASE_URL: 'http://db.test', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', RESEND_API_KEY: 'key', STORY_FROM_EMAIL: 'p@test.example', PUBLIC_APP_URL: 'https://portal.test' };
const handlers = {};
let serving = '';
globalThis.Deno = { env: { get: (k) => ENV[k] }, serve: (h) => { handlers[serving] = h; } };
globalThis.__supabase = createClient;
registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith('https://esm.sh/@supabase/') ? { url: 'data:text/javascript,export const createClient = (...a) => globalThis.__supabase(...a);', shortCircuit: true } : next(spec, ctx))
});
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, o) => {
  if (!String(url).startsWith('https://api.resend.com')) return realFetch(url, o);
  if (world.mailDown) return new Response('{"message":"down"}', { status: 500 });
  const m = JSON.parse(o.body);
  world.mail.push({ to: [m.to].flat()[0], subject: m.subject, text: m.text ?? m.html, url: m.text?.match(/https:\/\/portal\.test\S+/)?.[0] });
  return new Response('{}');
};

if (PGlite) {
  for (const name of ['signup', 'manage-users']) { serving = name; await import(`../supabase/functions/${name}/index.ts`); }
}

async function fresh() {
  world = { db: await replay(PGlite, repo), mail: [], links: new Map(), mailDown: false };
  const q = async (sql, args) => (await world.db.query(sql, args)).rows;
  const val = async (sql, args) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
  const call = async (fn, body, user) => {
    const res = await handlers[fn](new Request('http://fn.test', { method: 'POST', headers: user ? { Authorization: `Bearer token-${user}` } : {}, body: JSON.stringify(body) }));
    return { status: res.status, ...(await res.json()) };
  };
  const signIn = async (email, password) => !(await createClient().auth.signInWithPassword({ email, password })).error;
  return { q, val, call, signIn };
}

const FORM = { action: 'create-portal', orgName: 'Acme', championName: 'Cleo', championEmail: 'cleo@acme.test', source: { utm_source: 'mail' } };
const tokenOf = (mail) => new URL(mail.url).searchParams.get('trial');
const nothingYet = async (val) => [await val('select count(*)::int from auth.users'), await val('select count(*)::int from organizations where name = $1', ['Acme']), await val(`select count(*)::int from campaign_events where kind = 'trial'`)];

/* ------------------------------------------------------------ trials */

test('a trial opens only from the emailed link, and its 30 days start then', { skip }, async () => {
  const { q, val, call, signIn } = await fresh();
  const asked = await call('signup', { ...FORM, password: 'not-kept-1' });
  assert.deepEqual([asked.status, asked.session, world.mail.length], ['check-email', undefined, 1]);
  assert.deepEqual(await nothingYet(val), [0, 0, 0], 'no account, organization or count yet');
  assert.doesNotMatch(JSON.stringify(await q('select * from pending_signups')), new RegExp(`not-kept-1|${tokenOf(world.mail[0])}`), 'no password, and only a hash of the token');

  const token = tokenOf(world.mail[0]);
  assert.equal((await call('signup', { action: 'trial-info', token })).orgName, 'Acme');
  assert.equal((await call('signup', { action: 'trial-info', token })).email, 'cleo@acme.test', 'reading it uses nothing up');
  assert.match((await call('signup', { action: 'open-trial', token, password: 'short' })).error, /eight/);

  // Asked two days ago: the trial still runs from today.
  await q(`update pending_signups set asked_at = now() - interval '2 days'`);
  const opened = await call('signup', { action: 'open-trial', token, password: 'chosen-pass' });
  assert.ok(opened.session, opened.error);
  assert.equal(await val('select trial_ends_at::text from organizations where name = $1', ['Acme']), new Date(Date.now() + 29 * 86400000).toISOString().slice(0, 10));
  assert.equal(await val(`select role::text from memberships where email = 'cleo@acme.test'`), 'champion');
  assert.equal(await val(`select utm_source from campaign_events where kind = 'trial'`), 'mail', 'the source came with the request, not the device');
  assert.ok(await signIn('cleo@acme.test', 'chosen-pass'));

  // Used once.
  assert.equal((await call('signup', { action: 'open-trial', token, password: 'other-pass' })).status, 410);
  assert.equal((await call('signup', { action: 'trial-info', token })).status, 410);
  assert.equal(await val(`select count(*)::int from campaign_events where kind = 'trial'`), 1);
});

test('send again replaces the link; links expire; a failed email says so', { skip }, async () => {
  const { q, val, call } = await fresh();
  world.mailDown = true;
  const down = await call('signup', FORM);
  assert.deepEqual([down.status, /could not send/.test(down.error)], [502, true]);
  world.mailDown = false;
  assert.equal((await call('signup', FORM)).status, 'check-email');
  assert.equal((await call('signup', FORM)).status, 'check-email');
  const [first, second] = world.mail.map(tokenOf);
  assert.equal((await call('signup', { action: 'open-trial', token: first, password: 'chosen-pass' })).status, 410);
  await q(`update pending_signups set expires_at = now() - interval '1 minute'`);
  assert.equal((await call('signup', { action: 'open-trial', token: second, password: 'chosen-pass' })).status, 410);
  assert.deepEqual(await nothingYet(val), [0, 0, 0]);
  await call('signup', FORM);
  assert.equal((await call('signup', FORM)).status, 429, 'sending is limited');
});

test('only our own email to that same address skips the step', { skip }, async () => {
  const { q, val, call } = await fresh();
  const owner = await val(`insert into auth.users (email, email_confirmed_at) values ('o@x.test', now()) returning id`);
  const survey = await val(`insert into check_surveys (code, owner_id, label) values ('ABC123', $1, 'Team') returning id`, [owner]);
  await q(`insert into check_invites (survey_id, email, token) values ($1, 'cleo@acme.test', 'personal')`, [survey]);
  for (const body of [{ ...FORM, championEmail: 'other@acme.test', invite: 'personal' }, { ...FORM, invite: 'ABC123' }]) {
    assert.equal((await call('signup', body)).status, 'check-email');
  }
  world.mail.length = 0;
  const proven = await call('signup', { ...FORM, invite: 'personal' });
  assert.deepEqual([proven.status, world.mail.length], ['confirm', 0]);
  assert.ok((await call('signup', { action: 'open-trial', token: proven.token, password: 'chosen-pass' })).session);

  // Signed in: the account is theirs already, so the portal opens at once, as before.
  const here = await call('signup', { action: 'create-portal', orgName: 'Second', championName: 'Ola' }, owner);
  assert.ok(here.org, here.error);
  assert.equal(world.mail.filter((m) => m.url?.includes('trial=')).length, 0);
  assert.equal(await val(`select count(*)::int from campaign_events where kind = 'trial'`), 2);
  // An address that has an account is told so, as before.
  assert.match((await call('signup', { ...FORM, championEmail: 'o@x.test' })).error, /already has an account/);
});

test('pressing the button while signed in as someone else opens the portal for the address in the link', { skip }, async () => {
  const { val, call } = await fresh();
  const other = await val(`insert into auth.users (email, email_confirmed_at) values ('o@x.test', now()) returning id`);
  await call('signup', FORM);
  await call('signup', { action: 'open-trial', token: tokenOf(world.mail[0]), password: 'chosen-pass' }, other);
  assert.equal(await val('select count(*)::int from memberships where user_id = $1', [other]), 0);
  assert.equal(await val(`select count(*)::int from memberships where email = 'cleo@acme.test' and role = 'champion'`), 1);
});

test('the personal link is remembered only from our own surveys page', () => {
  const store = (m = new Map()) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) });
  for (const [from, want] of [['https://p.test/checks?code=A&t=abc', 'abc'], ['https://evil.test/checks?t=abc', undefined], ['https://p.test/?t=abc', undefined], ['https://p.test/checks?code=A', undefined], ['', undefined]]) {
    const s = store(); captureInvite(from, 'https://p.test', s); assert.equal(invitedBy(s), want, from);
  }
});

/* ------------------------------------------------------ an admin's people */

/** An organization with a confirmed champion, made the old way, and an existing member. */
async function org(q, val) {
  const user = (email, pw) => val('insert into auth.users (email, encrypted_password, email_confirmed_at) values ($1, $2, now()) returning id', [email, pw]);
  const o = await val(`insert into organizations (name, slug, plan) values ('Acme', 'acme', 'unlimited') returning id`);
  const champ = await user('champ@acme.test', 'champ-pass');
  const old = await user('old@acme.test', 'old-pass-1');
  for (const [id, email, role] of [[champ, 'champ@acme.test', 'champion'], [old, 'old@acme.test', 'member']])
    await q('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3, $4, $4)', [o, id, role, email]);
  return { o, champ, old };
}

test('a person an admin adds cannot sign in until they open the link, then has their role', { skip }, async () => {
  const { q, val, call, signIn } = await fresh();
  const { o, champ } = await org(q, val);
  const added = await call('manage-users', { action: 'create', orgId: o, email: 'Dana@acme.test', name: 'Dana', role: 'admin', password: 'ignored-pass' }, champ);
  assert.ok(added.id && added.welcome.sent, added.error);
  const mail = world.mail.at(-1);
  assert.doesNotMatch(mail.text, /ignored-pass|Starting password/);
  assert.ok(!(await signIn('dana@acme.test', 'ignored-pass')));
  assert.deepEqual((await world.db.query('select unconfirmed_emails() e')).rows.map((r) => r.e), ['dana@acme.test']);
  await q(`select set_config('test.uid', $1, false)`, [champ]);
  assert.deepEqual((await q('select unconfirmed_members($1) id', [o])).map((r) => r.id), [added.id]);

  // An admin's password reset is no way in.
  assert.match((await call('manage-users', { action: 'reset-password', userId: added.id, password: 'admin-pass-1' }, champ)).error, /haven’t confirmed/);
  assert.equal(await val('select encrypted_password from auth.users where id = $1', [added.id]), null);

  // Resend: a new link, and the old one is dead.
  const again = await call('manage-users', { action: 'send-welcome', userId: added.id }, champ);
  assert.ok(again.unconfirmed && again.welcome.sent);
  assert.ok(!(await useAccountLink(mail, 'their-pass-1')));
  assert.ok(await useAccountLink(world.mail.at(-1), 'their-pass-1'));
  assert.ok(await signIn('dana@acme.test', 'their-pass-1'));
  assert.equal(await val('select role::text from memberships where user_id = $1 and org_id = $2', [added.id, o]), 'admin');
  assert.equal((await world.db.query('select unconfirmed_emails() e')).rows.length, 0);
});

test('added without an email, or approved before confirming, they still have to use a link', { skip }, async () => {
  const { q, val, call } = await fresh();
  const { o, champ } = await org(q, val);
  const quiet = await call('manage-users', { action: 'create', orgId: o, email: 'eli@acme.test', name: 'Eli', role: 'member', sendWelcome: false }, champ);
  assert.deepEqual([quiet.welcome.reason, world.mail.length], ['not requested', 0]);
  await call('manage-users', { action: 'send-welcome', userId: quiet.id }, champ);
  assert.match(world.mail[0].url, /\/checks\?k=.*kt=invite&next=portal/);

  // Someone who asked to join and never opened that link.
  assert.equal((await call('signup', { action: 'request-access', name: 'Fay', email: 'fay@acme.test', orgName: 'Acme' })).org, 'Acme');
  const request = await val(`select id from access_requests where email = 'fay@acme.test'`);
  assert.equal(await val(`select email_confirmed_at from auth.users where email = 'fay@acme.test'`), null);
  world.mail.length = 0;
  await call('manage-users', { action: 'approve-request', requestId: request, role: 'member' }, champ);
  assert.match(world.mail[0].subject, /invited/);
});

test('accounts that already exist are asked for nothing and lose nothing', { skip }, async () => {
  const { q, val, call, signIn } = await fresh();
  const { champ, old } = await org(q, val);
  assert.ok(await signIn('old@acme.test', 'old-pass-1'));
  assert.ok((await call('manage-users', { action: 'reset-password', userId: old, password: 'new-pass-12' }, champ)).ok);
  assert.ok(await signIn('old@acme.test', 'new-pass-12'));
  await call('manage-users', { action: 'send-welcome', userId: old }, champ);
  assert.match(world.mail.at(-1).subject, /Welcome/);
  assert.equal((await world.db.query('select unconfirmed_emails() e')).rows.length, 0);
});

test('portal emails leave out the unconfirmed', () => {
  assert.deepEqual(withoutUnconfirmed(['Dana <DANA@x.test>', 'ok@x.test'], ['dana@x.test']), ['ok@x.test']);
  assert.deepEqual(confirmedOnly([{ to: ['D <d@x.test>'] }, { to: 'e@x.test', s: 1 }], ['d@x.test']), [{ to: ['e@x.test'], s: 1 }]);
  assert.equal(confirmedOnly([{ to: ['d@x.test'] }], null).length, 1, 'if the list cannot be read, mail still goes');
});
