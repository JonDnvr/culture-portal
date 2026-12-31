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
  const byId = async (id) => {
    const u = (await one('select * from auth.users where id::text = $1', [id]))[0];
    return u ? { ...u, user_metadata: u.raw_user_meta_data ?? {} } : null;
  };
  const byEmail = async (e) => (await one('select * from auth.users where lower(email) = $1', [e.toLowerCase()]))[0] ?? null;
  const session = (u) => ({ access_token: `token-${u.id}`, user: u });
  const caller = opts?.global?.headers?.Authorization;
  const auth = {
    verifyOtp: async ({ token_hash }) => {
      const id = world.links.get(token_hash);
      world.links.delete(token_hash);
      return { data: { session: id ? { ...session(await byId(id)), amr: 'otp' } : null }, error: null };
    },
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
      updateUserById: async (id, { password, email_confirm }) => {
        await one('update auth.users set encrypted_password = $2, email_confirmed_at = coalesce(email_confirmed_at, case when $3 then now() end) where id = $1', [id, password, !!email_confirm]);
        return { error: null };
      },
      generateLink: async ({ type, email }) => {
        const u = await byEmail(email);
        const hashed_token = `h${world.links.size + 1}`;
        world.links.set(hashed_token, u.id);
        return { data: { user: u, properties: { hashed_token } }, error: null };
      }
    }
  };
  return { from, rpc, auth };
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
  world.mail.push({ to: [m.to].flat()[0], subject: m.subject, text: m.text ?? m.html, html: m.html, replyTo: m.reply_to ?? null, url: m.text?.match(/https:\/\/portal\.test\S+/)?.[0] });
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
const tokenOf = (mail) => new URL(mail.url).searchParams.get('verify');
const nothingYet = async (val) => [await val('select count(*)::int from auth.users'), await val('select count(*)::int from organizations where name = $1', ['Acme']), await val(`select count(*)::int from campaign_events where kind = 'trial'`)];
const HEADING = 'Confirm your email for your Culture Portal account with Horizon Line Group';
/** The one look every confirmation email has. */
const wording = (mail, heading, org) => {
  assert.equal(mail.subject, heading);
  assert.ok(mail.html.indexOf(`>${heading}</h1>`) > 0 && mail.html.indexOf(`>${heading}</h1>`) < mail.html.indexOf('>Confirm my email</a>'), 'heading right above the button');
  assert.ok(mail.html.indexOf('>Confirm my email</a>') < mail.html.indexOf('lasts 4 days'), 'explanation below');
  assert.ok(mail.html.includes(`word-break:break-all">${mail.url}</a>`), 'plain link under it');
  if (org) assert.ok(mail.text.includes(org));
};
const age = (q) => q(`update email_links set expires_at = now() - interval '1 minute'`);

/* ------------------------------------------------------------ trials */

test('a plan chosen on /pricing travels with the emailed link, and the portal opens on its plan screen', { skip }, async () => {
  const { q, val, call } = await fresh();
  await call('signup', { ...FORM, choice: { plan: 'execute', people: 'large', billing: 'yearly', price: 1 } });
  assert.deepEqual(await val(`select details->'choice' from email_links`), { plan: 'execute', people: 'large', billing: 'yearly' }, 'only the three known values are kept');
  // Nothing but the link is needed, so it works on another device.
  const opened = await call('signup', { action: 'link-open', token: tokenOf(world.mail[0]), password: 'chosen-pass' });
  assert.equal(opened.next, '/?open=billing:execute:large:yearly', opened.error);
  assert.equal(await val(`select count(*)::int from organizations where name = 'Acme' and trial_ends_at is not null`), 1, 'still the free trial');
  assert.equal((await q(`select * from organizations where name = 'Acme'`))[0].stripe_subscription_id ?? null, null, 'nothing is charged or started');
});

test('More than 75 travels with the emailed link too', { skip }, async () => {
  const { call } = await fresh();
  await call('signup', { ...FORM, choice: { plan: 'complete', people: 'over', billing: 'monthly' } });
  const opened = await call('signup', { action: 'link-open', token: tokenOf(world.mail[0]), password: 'chosen-pass' });
  assert.equal(opened.next, '/?open=billing:complete:over:monthly', opened.error);
});

test('an unknown plan is ignored on the server', { skip }, async () => {
  const { val, call } = await fresh();
  await call('signup', { ...FORM, choice: { plan: 'platinum', people: 'large', billing: 'yearly' } });
  assert.equal(await val(`select details ? 'choice' from email_links`), false);
  const opened = await call('signup', { action: 'link-open', token: tokenOf(world.mail[0]), password: 'chosen-pass' });
  assert.equal(opened.next, '/', opened.error);
});

test('a trial opens only from the emailed link, and its 30 days start then', { skip }, async () => {
  const { q, val, call, signIn } = await fresh();
  const asked = await call('signup', { ...FORM, password: 'not-kept-1' });
  assert.deepEqual([asked.status, asked.session, world.mail.length], ['check-email', undefined, 1]);
  assert.deepEqual(await nothingYet(val), [0, 0, 0], 'no account, organization or count yet');
  const token = tokenOf(world.mail[0]);
  assert.doesNotMatch(JSON.stringify(await q('select * from email_links')), new RegExp(`not-kept-1|${token}`), 'no password, and only a hash of the token');
  wording(world.mail[0], HEADING, 'Acme');
  assert.equal(await val(`select round(extract(epoch from expires_at - created_at) / 86400)::int from email_links`), 4);

  const info = await call('signup', { action: 'link-info', token });
  assert.deepEqual([info.state, info.orgName, info.email], ['live', 'Acme', 'cleo@acme.test'], 'reading it uses nothing up');
  assert.match((await call('signup', { action: 'link-open', token, password: 'short' })).error, /eight/);

  // Asked three days ago: still good, and the trial runs from today.
  await q(`update email_links set created_at = now() - interval '3 days', expires_at = now() + interval '1 day'`);
  const opened = await call('signup', { action: 'link-open', token, password: 'chosen-pass' });
  assert.deepEqual([opened.session?.amr, opened.next], ['otp', '/'], opened.error);
  assert.equal(await val('select trial_ends_at::text from organizations where name = $1', ['Acme']), new Date(Date.now() + 29 * 86400000).toISOString().slice(0, 10));
  assert.equal(await val(`select role::text from memberships where email = 'cleo@acme.test'`), 'champion');
  assert.equal(await val(`select utm_source from campaign_events where kind = 'trial'`), 'mail', 'the source came with the request, not the device');
  assert.ok(await signIn('cleo@acme.test', 'chosen-pass'));

  // Used once, and the page says to sign in.
  const used = await call('signup', { action: 'link-info', token });
  assert.deepEqual([used.state, /Sign in/.test(used.message), used.email], ['used', true, undefined]);
  assert.equal((await call('signup', { action: 'link-open', token, password: 'other-pass' })).status, 410);
  assert.equal((await call('signup', { action: 'link-renew', token })).status, 410);
  assert.equal(await val(`select count(*)::int from campaign_events where kind = 'trial'`), 1);
  assert.equal(world.mail.filter((m) => m.url).length, 1);
});

test('an expired link can be renewed to the same address, with the same details', { skip }, async () => {
  const { q, val, call } = await fresh();
  await call('signup', FORM);
  const first = tokenOf(world.mail[0]);
  assert.equal((await call('signup', { action: 'link-renew', token: first })).status, 410, 'a live link is not replaced');
  await age(q);
  assert.equal((await call('signup', { action: 'link-info', token: first })).state, 'expired');
  assert.equal((await call('signup', { action: 'link-open', token: first, password: 'chosen-pass' })).status, 410);

  world.mailDown = true;
  const down = await call('signup', { action: 'link-renew', token: first });
  assert.deepEqual([down.status, down.token], [502, undefined]);
  assert.equal((await call('signup', { action: 'link-info', token: first })).state, 'expired', 'they can ask again');
  world.mailDown = false;

  const renewed = await call('signup', { action: 'link-renew', token: first, email: 'thief@x.test' });
  assert.deepEqual(Object.keys(renewed).sort(), ['ok', 'status']);
  assert.equal(world.mail.at(-1).to, 'cleo@acme.test');
  wording(world.mail.at(-1), HEADING, 'Acme');
  assert.equal((await call('signup', { action: 'link-info', token: first })).state, 'unknown', 'the old one is replaced');
  assert.ok((await call('signup', { action: 'link-open', token: tokenOf(world.mail.at(-1)), password: 'chosen-pass' })).session);
  assert.equal(await val(`select utm_source from campaign_events where kind = 'trial'`), 'mail');
  assert.deepEqual((await nothingYet(val)).slice(1), [1, 1]);
});

test('renewing and sending are limited; a failed email says so', { skip }, async () => {
  const { q, val, call } = await fresh();
  world.mailDown = true;
  const down = await call('signup', FORM);
  assert.deepEqual([down.status, /could not send/.test(down.error)], [502, true]);
  world.mailDown = false;
  await call('signup', FORM);
  let token = tokenOf(world.mail.at(-1));
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    await age(q);
    statuses.push((await call('signup', { action: 'link-renew', token })).status);
    token = tokenOf(world.mail.at(-1));
  }
  assert.deepEqual(statuses.slice(-1), [429]);
  await call('signup', FORM);
  await call('signup', FORM);
  assert.equal((await call('signup', FORM)).status, 429);
  assert.deepEqual(await nothingYet(val), [0, 0, 0]);
});

test('a free account confirms by email and goes where it was headed', { skip }, async () => {
  const { q, call, signIn } = await fresh();
  await call('signup', { action: 'create-account', email: 'free@x.test', name: 'Fran', next: 'checks', check: 'inspire' });
  const account = world.mail.at(-1);
  wording(account, HEADING);
  assert.ok(!(await signIn('free@x.test', 'chosen-pass')));
  await age(q);
  await call('signup', { action: 'link-renew', token: tokenOf(account) });
  const made = await call('signup', { action: 'link-open', token: tokenOf(world.mail.at(-1)), password: 'chosen-pass' });
  assert.equal(made.next, '/checks?check=inspire&account=1');
  assert.ok(await signIn('free@x.test', 'chosen-pass'));
});

/* R11.24: nobody asks to join any more. */
test('there is no asking to join: the server, the functions and the table all refuse', { skip }, async () => {
  const { q, val, call } = await fresh();
  const { champ } = await org(q, val);
  assert.equal((await call('signup', { action: 'request-access', name: 'Fay', email: 'fay@acme.test', orgName: 'Acme' })).error, 'Unknown action');
  assert.equal((await call('manage-users', { action: 'approve-request', requestId: champ, role: 'member' }, champ)).error, 'Unknown action');
  assert.equal(await val('select count(*)::int from access_requests'), 0);
  assert.equal(world.mail.length, 0);
  for (const role of ['anon', 'authenticated']) {
    await world.db.query(`select set_config('test.uid', $1, false)`, [role === 'anon' ? '' : champ]);
    await world.db.exec(`set role ${role}`);
    for (const sql of ['select * from organization_names()', 'select cancel_my_request()', 'select * from access_requests', `update access_requests set status = 'approved'`]) {
      await assert.rejects(q(sql), /permission denied/, `${role}: ${sql}`);
    }
    await world.db.exec('reset role');
  }
});

test('a link from an old request to join still finishes the account, and says to ask for an invitation', { skip }, async () => {
  const { q, val, call, signIn } = await fresh();
  const { o } = await org(q, val);
  const fay = await val(`insert into auth.users (email) values ('fay@acme.test') returning id`);
  await q(`insert into access_requests (org_id, name, email, user_id, status) values ($1, 'Fay', 'fay@acme.test', $2, 'pending')`, [o, fay]);
  const { sendLink } = await import('../supabase/functions/_shared/accounts.ts');
  const { sendConfirm } = await import('../supabase/functions/_shared/send.ts');
  await sendLink({ admin: createClient(), appUrl: 'https://portal.test', sendConfirm }, 'join', { email: 'fay@acme.test', userId: fay, orgId: o, details: { name: 'Fay', orgName: 'Acme', next: 'portal' } });
  const mail = world.mail.at(-1);
  wording(mail, HEADING, 'Acme');
  assert.match(mail.text, /ask your culture champion at Acme to invite you/);
  assert.doesNotMatch(mail.text, /request/);
  assert.ok((await call('signup', { action: 'link-open', token: tokenOf(mail), password: 'chosen-pass' })).session);
  assert.ok(await signIn('fay@acme.test', 'chosen-pass'));
  assert.equal(await val('select count(*)::int from memberships where user_id = $1', [fay]), 0);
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
  assert.ok((await call('signup', { action: 'link-open', token: proven.token, password: 'chosen-pass' })).session);

  // Signed in: the account is theirs already, so the portal opens at once, as before.
  const here = await call('signup', { action: 'create-portal', orgName: 'Second', championName: 'Ola' }, owner);
  assert.ok(here.org, here.error);
  assert.equal(world.mail.filter((m) => m.url?.includes('verify=')).length, 0);
  assert.equal(await val(`select count(*)::int from campaign_events where kind = 'trial'`), 2);
  // An address that has an account is told so, as before.
  assert.match((await call('signup', { ...FORM, championEmail: 'o@x.test' })).error, /already has an account/);
});

test('pressing the button while signed in as someone else opens the portal for the address in the link', { skip }, async () => {
  const { val, call } = await fresh();
  const other = await val(`insert into auth.users (email, email_confirmed_at) values ('o@x.test', now()) returning id`);
  await call('signup', FORM);
  await call('signup', { action: 'link-open', token: tokenOf(world.mail[0]), password: 'chosen-pass' }, other);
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
  await q(`update memberships set display_name = 'Robin Vale' where user_id = $1`, [champ]);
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

  wording(mail, 'You’re invited to the Acme Culture Portal', 'Acme');
  assert.match(mail.text, /Robin Vale added you to Acme on the Culture Portal as an admin\./);
  assert.equal(mail.replyTo, 'champ@acme.test');

  // Resend: a new link, and the old one is dead.
  const again = await call('manage-users', { action: 'send-welcome', userId: added.id }, champ);
  assert.ok(again.unconfirmed && again.welcome.sent);
  assert.match(world.mail.at(-1).text, /Robin Vale added you to Acme/, 'sent again, it still names them');
  assert.equal((await call('signup', { action: 'link-open', token: tokenOf(mail), password: 'their-pass-1' })).status, 410);
  // Expired, and renewed from its own page without an admin.
  await age(q);
  await call('signup', { action: 'link-renew', token: tokenOf(world.mail.at(-1)) });
  wording(world.mail.at(-1), 'You’re invited to the Acme Culture Portal', 'Acme');
  assert.match(world.mail.at(-1).text, /as an admin/);
  assert.ok((await call('signup', { action: 'link-open', token: tokenOf(world.mail.at(-1)), password: 'their-pass-1' })).session);
  assert.ok(await signIn('dana@acme.test', 'their-pass-1'));
  assert.equal(await val('select role::text from memberships where user_id = $1 and org_id = $2', [added.id, o]), 'admin');
  assert.equal((await world.db.query('select unconfirmed_emails() e')).rows.length, 0);
  assert.equal((await call('signup', { action: 'link-info', token: tokenOf(world.mail.at(-1)) })).state, 'used');
});

test('an invitation an admin has removed can be neither used nor renewed', { skip }, async () => {
  const { q, val, call } = await fresh();
  const { o, champ } = await org(q, val);
  const added = await call('manage-users', { action: 'create', orgId: o, email: 'gone@acme.test', name: 'Gus', role: 'member' }, champ);
  const token = tokenOf(world.mail.at(-1));
  assert.ok((await call('manage-users', { action: 'remove', userId: added.id }, champ)).ok);
  assert.equal((await call('signup', { action: 'link-info', token })).state, 'removed');
  assert.equal((await call('signup', { action: 'link-open', token, password: 'their-pass-1' })).status, 410);
  await age(q);
  world.mail.length = 0;
  assert.equal((await call('signup', { action: 'link-renew', token })).status, 410);
  assert.equal(world.mail.length, 0);
});

test('added without an email, they still have to use a link', { skip }, async () => {
  const { q, val, call } = await fresh();
  const { o, champ } = await org(q, val);
  const quiet = await call('manage-users', { action: 'create', orgId: o, email: 'eli@acme.test', name: 'Eli', role: 'member', sendWelcome: false }, champ);
  assert.deepEqual([quiet.welcome.reason, world.mail.length], ['not requested', 0]);
  await call('manage-users', { action: 'send-welcome', userId: quiet.id }, champ);
  assert.match(world.mail[0].url, /\/\?verify=/);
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

/* ------------------------------------------------- an email that has an account */

test('making an account for an email that has one says so and sends nothing', { skip }, async () => {
  const { q, val, call } = await fresh();
  await q(`insert into auth.users (email, encrypted_password, email_confirmed_at) values ('has@x.test', 'pw', now())`);
  const body = { action: 'create-account', email: ' Has@X.test ', name: 'Hal', next: 'checks', check: 'culture', kind: 'culture', answers: Array(24).fill(3) };
  assert.deepEqual(await call('signup', body), { status: 200, exists: true });
  assert.equal(world.mail.length, 0, 'no email');
  assert.equal(await val('select count(*)::int from email_links'), 0);
  assert.equal(await val('select count(*)::int from check_results'), 0, 'nothing is written into the account');

  // Forgot password, and the portal, still email the link and answer as before.
  for (const extra of [{ reset: true, name: '' }, { next: 'portal' }]) {
    assert.deepEqual(await call('signup', { ...body, ...extra }), { status: 200, ok: true });
    assert.deepEqual([world.mail.at(-1).subject, world.mail.at(-1).to], ['You already have an account', 'has@x.test']);
  }
  assert.equal(world.mail.length, 2);

  // New and unconfirmed addresses are as they were.
  for (const i of [1, 2]) assert.deepEqual(await call('signup', { ...body, email: 'new@x.test' }), { status: 200, ok: true }, `try ${i}`);
  assert.equal(world.mail.length, 4);
});

test('asking whether an email has an account is limited for each email and each address', { skip }, async () => {
  const { q, call } = await fresh();
  await q(`insert into auth.users (email, email_confirmed_at) select 'p' || i || '@x.test', now() from generate_series(1, 31) i`);
  const ask = (email) => call('signup', { action: 'create-account', email, name: 'P', next: 'checks' });
  for (let i = 0; i < 5; i++) assert.equal((await ask('p1@x.test')).status, 200);
  assert.equal((await ask('p1@x.test')).status, 429, 'one email, 5 an hour');
  for (let i = 2; i <= 26; i++) await ask(`p${i}@x.test`);
  assert.equal((await ask('p27@x.test')).status, 429, 'one address, 30 an hour');
  assert.equal(world.mail.length, 0);
});

test('past 60 �you already have an account� answers an hour, new and existing emails are answered alike', { skip }, async () => {
  const { q, val, call } = await fresh();
  await q(`insert into auth.users (email, encrypted_password, email_confirmed_at) values ('has@x.test', 'pw', now()), ('late@x.test', 'pw', now())`);
  await q(`insert into rate_hits (key) select 'exists' from generate_series(1, 59)`);
  const ask = (email) => call('signup', { action: 'create-account', email, name: 'P', next: 'checks', check: 'culture', kind: 'culture', answers: Array(24).fill(3) });
  assert.deepEqual(await ask('has@x.test'), { status: 200, exists: true }, 'the 60th is still said');
  const before = world.mail.length;
  // A new caller address doesn't help: the count is everyone's.
  const known = await ask('late@x.test');
  const stranger = await ask('brand-new@x.test');
  assert.deepEqual(known, { status: 200, ok: true, quiet: true });
  assert.deepEqual(stranger, known);
  assert.deepEqual(world.mail.slice(before).map((m) => [m.to, m.subject === 'You already have an account']), [['late@x.test', true], ['brand-new@x.test', false]]);
  assert.equal(await val('select count(*)::int from check_results'), 0, 'nothing is kept for either');
  assert.equal(await val(`select count(*)::int from rate_hits where key = 'exists'`), 60);
  // Forgot password and the portal answer as they always have.
  assert.deepEqual(await call('signup', { action: 'create-account', email: 'has@x.test', reset: true, next: 'checks' }), { status: 200, ok: true });
  assert.equal(await val(`select has_function_privilege('anon', 'limit_reached(text, int, interval)', 'execute')`), false);
});

test('both invitations name who sent them, the super admin included, and a reply reaches them', { skip }, async () => {
  const { q, val, call } = await fresh();
  const { o, champ } = await org(q, val);
  const boss = await val(`insert into auth.users (email, encrypted_password, email_confirmed_at, raw_user_meta_data) values ('boss@x.test', 'pw', now(), '{"display_name":"Robin Vale"}') returning id`);
  await q('insert into platform_admins (user_id) values ($1)', [boss]);
  let n = 0;
  // One invitation to someone new and one to someone who has an account, sent by `who`.
  const both = async (who) => {
    n += 1;
    await q(`insert into auth.users (email, encrypted_password, email_confirmed_at) values ($1, 'pw', now())`, [`has${n}@x.test`]);
    const out = [];
    for (const email of [`new${n}@x.test`, `has${n}@x.test`]) {
      const r = await call('manage-users', { action: 'create', orgId: o, email, name: 'Sam', role: 'member' }, who);
      assert.ok(r.welcome.sent, r.error);
      out.push(world.mail.at(-1));
    }
    return out;
  };
  const line = /The Culture Portal is where Acme keeps its values and behaviors, and practices them\./;

  const [fromBoss, hadBoss] = await both(boss);
  assert.match(fromBoss.text, /Robin Vale added you to Acme on the Culture Portal as a member\./);
  assert.match(hadBoss.text, /^Robin Vale invited you to join Acme on the Culture Portal\.\n\nThe Culture Portal is where[^\n]+\n\nYou already have an account/);
  assert.match(hadBoss.text, /See the invitation: https:\/\/portal\.test\/\?join=\S+\n\nThe invitation works for 30 days\./);
  assert.equal(hadBoss.subject, 'Join the Acme Culture Portal');
  assert.deepEqual([fromBoss.replyTo, hadBoss.replyTo], ['boss@x.test', 'boss@x.test']);

  await q(`update memberships set display_name = $2 where user_id = $1`, [champ, "Di O'Neil & <Co>"]);
  const [, odd] = await both(champ);
  assert.match(odd.text, /Di O'Neil & <Co> invited you to join Acme/);
  assert.match(odd.html, /Di O&#39;Neil &amp; &lt;Co&gt; invited you/);
  assert.equal(odd.replyTo, 'champ@acme.test');

  for (const name of ['', 'champ@acme.com']) {
    await q(`update memberships set display_name = $2 where user_id = $1`, [champ, name]);
    const [fresh, had] = await both(champ);
    assert.match(had.text, /^You’ve been invited to join Acme on the Culture Portal\.\n/);
    assert.match(had.text, line);
    assert.match(fresh.text, /Sam, you’ve been added to Acme/);
    assert.deepEqual([fresh.replyTo, had.replyTo], [null, null]);
  }

  // Other notes go as they did.
  const { sendNote } = await import('../supabase/functions/_shared/send.ts');
  await sendNote('a@x.test', 'S', ['L'], { label: 'B', url: 'https://portal.test' });
  assert.equal(world.mail.at(-1).replyTo, null);
});

test('the buttons take the organization’s color, or navy without one', { skip }, async () => {
  const { q, val, call } = await fresh();
  const { o, champ, old } = await org(q, val);
  await q(`insert into auth.users (email, encrypted_password, email_confirmed_at) values ('has@x.test', 'pw', now())`);
  const color = () => world.mail.at(-1).html.match(/background:(#[0-9a-fA-F]{6})[;"][^>]*>(?:<a|[^<]*<\/a>)/)?.[1];
  // Each way manage-users writes to someone: a new person, one with an account, a welcome, and a new invitation link.
  const colors = async (tag) => {
    const got = [];
    const added = await call('manage-users', { action: 'create', orgId: o, email: `new-${tag}@x.test`, name: 'Sam', role: 'member' }, champ);
    got.push(color());
    await call('manage-users', { action: 'send-welcome', userId: added.id }, champ);
    got.push(color());
    await q(`delete from org_invites`);
    await call('manage-users', { action: 'create', orgId: o, email: 'has@x.test', name: 'Has', role: 'member' }, champ);
    got.push(color());
    await call('manage-users', { action: 'send-welcome', userId: old }, champ);
    got.push(color());
    return got;
  };
  await q(`update organizations set accent = null where id = $1`, [o]);
  assert.deepEqual(await colors('a'), Array(4).fill('#0E3A52'));
  await q(`update organizations set accent = '#1f3a93' where id = $1`, [o]);
  assert.deepEqual(await colors('b'), Array(4).fill('#1f3a93'));
  // A password email to someone who belongs to an organization, asked for on the sign-in page.
  await call('signup', { action: 'create-account', email: 'old@acme.test', name: 'Old', next: 'portal', reset: true });
  assert.equal(color(), '#1f3a93');
});
