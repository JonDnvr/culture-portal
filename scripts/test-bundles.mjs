// R11.18: bundles, the price past 75, Miles credits. The database tests need
// PGlite, like test-packages.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
// Stripe is a fake here; nothing leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { readFileSync } from 'node:fs';
import { BUNDLES, DEFAULT_BUNDLE_PRICES, priceAt, mergePrices, changeKind, turnsOff } from '../supabase/functions/_shared/bundles.js';
import { money } from '../supabase/functions/_shared/billing.js';
import { livePrices, plans, sizeLabelsFor, validPrices } from '../src/landing/prices.js';
import { sizeFor, sizeChoices, sizePrice, disabledNote, previewNote, boxed, dollars, pastLine } from '../src/lib/sizes.js';
import * as subs from '../supabase/functions/_shared/subscriptions.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-01-31-r11.18-bundles.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const all = async (db, sql, args) => (await db.query(sql, args)).rows;
const val = async (db, sql, args) => Object.values((await all(db, sql, args))[0] ?? { v: null })[0];
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const q = (db, user, sql, args) => as(db, user, () => all(db, sql, args));
const call = async (db, user, fn, ...args) => (await q(db, user, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args))[0].v;

async function member(db, org, role) {
  const email = `${role}${Math.random().toString(36).slice(2, 9)}@x.test`;
  const user = await val(db, 'insert into auth.users (email) values ($1) returning id', [email]);
  await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $4)', [org, user, role, email]);
  return user;
}
async function makeOrg(db, name, { trial = true } = {}) {
  const org = await val(db, `insert into organizations (slug, name, plan, trial_ends_at, trial_used, paid_through)
    values ($1, $1, 'unlimited', case when $2 then portal_today() + 29 end, $2, case when not $2 then portal_today() + 30 end) returning id`, [name, trial]);
  const champion = await member(db, org, 'champion');
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  await db.query('select seed_r9_systems($1)', [org]);
  return { org, champion };
}
const set = (db, w, table, fields) => db.query(`update ${table} set ${Object.keys(fields).map((k, i) => `${k} = $${i + 2}`).join(', ')} where ${table === 'organizations' ? 'id' : 'org_id'} = $1`, [w.org, ...Object.values(fields)]);
const paid = (db, w, fields = {}) => set(db, w, 'organizations', { trial_ends_at: null, paid_through: '2999-01-01', billing_cycle: 'monthly', ...fields });
async function choose(db, w, bundle) {
  await db.query('insert into org_billing (org_id) values ($1) on conflict (org_id) do nothing', [w.org]);
  await set(db, w, 'org_billing', { bundle });
}
const SYSTEMS = ['standup', 'light_check_in', 'pact', 'thinking_time', 'leadership_team', 'strategy_refresh', 'strategy_annual',
  'leadership_council', 'team_council', 'same_page', 'brainstorm', 'culture_gather', 'culture_refine', 'culture_launch', 'culture_refresh'];
const off = async (db, w) => (await val(db, 'select bundle_off($1)', [w.org])).filter((k) => SYSTEMS.includes(k)).sort();
const without = (...have) => SYSTEMS.filter((k) => !have.includes(k)).sort();
const RHYTHM = ['standup', 'light_check_in', 'pact', 'thinking_time'];
const EXECUTE = [...RHYTHM, 'leadership_team', 'strategy_refresh'];
const CULTURE = ['culture_gather', 'culture_refine', 'culture_launch', 'culture_refresh'];

/* -------------------------------------------------------------- the prices */

test('two sizes, each person past 75, and a year at ten months', () => {
  const p = DEFAULT_BUNDLE_PRICES;
  assert.equal(priceAt(p, 'practice', 'monthly', 9), 15);
  assert.equal(priceAt(p, 'practice', 'monthly', 10), 49);
  assert.equal(priceAt(p, 'practice', 'monthly', 75), 49);
  assert.equal(priceAt(p, 'practice', 'monthly', 76), 50.5);
  assert.equal(priceAt(p, 'complete', 'yearly', 76), 3005);
  for (const b of ['practice', 'rhythm', 'execute', 'complete']) {
    for (const s of ['small', 'large']) assert.equal(p[b][`${s}_yearly`], 10 * p[b][`${s}_monthly`]);
  }
  assert.equal(priceAt(mergePrices(p, { execute: { large_monthly: 100 }, included: 100, extra_monthly: 1 }), 'execute', 'monthly', 101), 101);
});

test('the People choice: the size that fits, the ones too small, and each price', () => {
  const p = DEFAULT_BUNDLE_PRICES;
  const off = (n) => sizeChoices(p, n).filter((c) => c.disabled).map((c) => c.id);
  for (const [people, fit, disabled] of [[1, 'small', []], [9, 'small', []], [10, 'large', ['small']], [75, 'large', ['small']], [76, 'over', ['small', 'large']]]) {
    assert.equal(sizeFor(p, people), fit, `${people}`);
    assert.deepEqual(off(people), disabled, `${people}`);
    for (const cycle of ['monthly', 'yearly']) {
      assert.equal(sizePrice(p, 'rhythm', cycle, fit, people).total, priceAt(p, 'rhythm', cycle, people), `${people} ${cycle}`);
    }
  }
  for (const [cycle, small, large, extra] of [['monthly', 15, 49, 1.5], ['yearly', 150, 490, 15]]) {
    assert.equal(sizePrice(p, 'practice', cycle, 'small', 1).total, small);
    assert.equal(sizePrice(p, 'practice', cycle, 'large', 1).total, large);
    const over = sizePrice(p, 'practice', cycle, 'over', 1);
    assert.deepEqual([over.total, over.extra, over.extraCount], [large, extra, 0]);
    assert.equal(sizePrice(p, 'practice', cycle, 'over', 76).total, large + extra);
  }
  assert.equal(disabledNote(p, 9), null);
  assert.equal(disabledNote(p, 24), 'You have 24 people, so Up to 9 doesn\u2019t apply.');
  assert.equal(disabledNote(p, 76), 'You have 76 people, so Up to 9 and Up to 75 don\u2019t apply.');
  assert.equal(previewNote(p, 5, 'small'), null);
  assert.equal(previewNote(p, 5, 'large'), 'You have 5 people, so you\u2019d pay the Up to 9 price now. This is the price once you pass 9.');
  assert.equal(previewNote(p, 1, 'over'), 'You have 1 person, so you\u2019d pay the Up to 9 price now. This is the price once you pass 75.');
  assert.equal(previewNote(p, 75, 'over'), 'You have 75 people, so you\u2019d pay the Up to 75 price now. This is the price once you pass 75.');
  assert.equal(previewNote(p, 76, 'over'), null);
  assert.deepEqual(sizeChoices(mergePrices(p, { included: 100 }), 80).map((c) => c.label), ['Up to 9 people', 'Up to 100', 'More than 100']);
});

test('what applies now and what waits for the period end', () => {
  const at = (bundle, cycle = 'monthly') => ({ bundle, cycle });
  assert.equal(changeKind(at('rhythm'), at('execute')), 'now');
  assert.equal(changeKind(at('rhythm'), at('rhythm', 'yearly')), 'now');
  assert.equal(changeKind(at('execute'), at('rhythm')), 'period_end');
  assert.equal(changeKind(at('execute', 'yearly'), at('complete')), 'period_end');
  assert.equal(changeKind(at(null), at('practice')), 'period_end');
  assert.equal(changeKind(at(null), at('complete')), 'now');
  assert.ok(turnsOff(at('execute'), at('practice')).includes('Standup'));
});

/* ------------------------------------------------------------ the database */

test('each bundle has its own features, and the annual extras', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'b', { trial: false });
  const expect = { practice: [], rhythm: RHYTHM, execute: EXECUTE, complete: SYSTEMS };
  for (const [bundle, have] of Object.entries(expect)) {
    await choose(db, w, bundle);
    await paid(db, w);
    assert.deepEqual(await off(db, w), without(...have), bundle);
    assert.equal(Number(await val(db, 'select miles_monthly($1)', [w.org])), { practice: 1.5, rhythm: 3, execute: 6, complete: 9 }[bundle], bundle);
    assert.equal(await val(db, 'select execute_enabled from organizations where id = $1', [w.org]), ['execute', 'complete'].includes(bundle), bundle);
    assert.equal(await val(db, 'select context_off($1)', [w.org]), bundle !== 'complete', bundle);
    await paid(db, w, { billing_cycle: 'yearly' });
    assert.deepEqual(await off(db, w), without(...have, ...CULTURE), `${bundle} yearly`);
  }
});

test('a downgrade hides without deleting, and an upgrade brings it back', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'b', { trial: false });
  await choose(db, w, 'practice');
  await choose(db, w, 'complete');
  const sys = (k) => all(db, 'select id, archived from system_categories where org_id = $1 and seeded_from = $2', [w.org, k]);
  const [annual] = await sys('strategy_annual');
  assert.equal(annual.archived, false, 'the step up turns it on');
  assert.equal((await sys('culture_launch'))[0].archived, false);
  const context = () => val(db, `select archived from rituals where org_id = $1 and filter = 'context_review' limit 1`, [w.org]);
  assert.equal(await context(), false);

  await choose(db, w, 'execute');
  assert.equal((await sys('strategy_annual'))[0].archived, true, 'the annual refresh comes with Complete');
  assert.equal(await context(), true, 'without its context step');
  await choose(db, w, 'practice');
  assert.equal((await sys('strategy_annual'))[0].archived, true);
  const listed = (await call(db, w.champion, 'rollout_status', w.org)).packages.find((p) => p.key === 'strategy');
  assert.deepEqual([listed.on, listed.bundle], [false, 'Execute']);
  await assert.rejects(q(db, w.champion, `insert into items (org_id, kind, title, level) values ($1, 'issue', 'x', 'org')`, [w.org]), /Execute plan/);
  await assert.rejects(q(db, w.champion, `insert into rhythms (org_id, system_category_id, name, starts_at, ends_at) values ($1, $2, 'R', '09:00', '10:00')`, [w.org, annual.id]), /Complete plan/);
  await choose(db, w, 'complete');
  assert.deepEqual(await sys('strategy_annual'), [annual]);
  assert.equal(await context(), false);
});

test('a year on a smaller bundle can run Build your culture, but not general boards', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'y', { trial: false });
  await choose(db, w, 'complete');
  await choose(db, w, 'practice');
  await paid(db, w, { billing_cycle: 'yearly' });
  const sys = (k) => val(db, 'select id from system_categories where org_id = $1 and seeded_from = $2 and not archived', [w.org, k]);
  const run = (system, ritual = null) => q(db, w.champion, `insert into iterations (org_id, system_category_id, ritual_id, held_at, status, is_draft, recorded_by, recorded_by_name)
    values ($1, $2, $3, now(), 'live', false, $4, 'x') returning id`, [w.org, system, ritual, w.champion]);
  for (const k of CULTURE) {
    assert.ok(await sys(k), k);
    await run(await sys(k));
    assert.equal(await val(db, 'select board_off($1, $2)', [w.org, await sys(k)]), null, k);
  }
  const board = await val(db, `select id from rituals where org_id = $1 and filter = 'workshop_board' and seeded_from like 'culture%' and not archived limit 1`, [w.org]);
  assert.ok(board);
  await run(null, board);
  assert.equal(await sys('brainstorm'), null);
  const general = await val(db, `insert into rituals (org_id, name, filter) values ($1, 'My board', 'workshop_board') returning id`, [w.org]);
  await assert.rejects(run(null, general), /Brainstorm is off/);
  // Monthly has neither.
  await paid(db, w, { billing_cycle: 'monthly' });
  await assert.rejects(run(null, board), /Brainstorm is off|plan/);
});

test('a trial has everything whatever is picked; an ended one has no Miles', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 't');
  await choose(db, w, 'practice');
  assert.deepEqual(await off(db, w), []);
  assert.equal(Number(await val(db, 'select miles_monthly($1)', [w.org])), 2.5);
  assert.equal(await val(db, 'select launch_held($1)', [w.org]), true);
  await set(db, w, 'organizations', { trial_ends_at: '2000-01-01' });
  assert.equal(Number(await val(db, 'select miles_monthly($1)', [w.org])), 0);
  assert.equal(await val(db, 'select ai_org_room($1)', [w.org]), false);
  await paid(db, w);
  assert.equal(Number(await val(db, 'select miles_monthly($1)', [w.org])), 1.5);
  assert.ok((await off(db, w)).includes('culture_launch'));
  await paid(db, w, { billing_cycle: 'yearly' });
  assert.equal(await val(db, 'select launch_held($1)', [w.org]), false);
});

test('organizations already here are unchanged', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const a = await makeOrg(db, 'paid', { trial: false });
  const b = await makeOrg(db, 'running');
  for (let i = 0; i < 3; i += 1) await member(db, a.org, 'member');
  const snap = async () => Promise.all(['organizations', 'rollouts', 'system_categories', 'rituals', 'rhythms', 'memberships']
    .map(async (t) => (await all(db, `select to_jsonb(x)::text j from ${t} x order by 1`))));
  const before = await snap();
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  await applyFile(db, `${repo}/supabase/migrations/${NAME}`);
  assert.deepEqual(await snap(), before);
  assert.deepEqual((await all(db, 'select legacy, bundle from org_billing')).map((r) => [r.legacy, r.bundle]), [[true, null], [true, null]]);
  assert.equal(Number(await val(db, 'select miles_monthly($1)', [a.org])), 5);
  assert.equal(Number(await val(db, 'select miles_monthly($1)', [b.org])), 5);
  for (let i = 0; i < 80; i += 1) await member(db, a.org, 'member');   // unlimited, and nothing asks
  const later = await makeOrg(db, 'later');
  assert.equal(await val(db, 'select legacy from org_billing where org_id = $1', [later.org]), null);
});

test('person 76 is not added until the champion agrees to the price', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'p', { trial: false });
  for (let i = 0; i < 8; i += 1) await member(db, w.org, 'member');
  await choose(db, w, 'practice');
  await set(db, w, 'org_billing', { approved_people: 9 });
  await assert.rejects(member(db, w.org, 'member'), /from \$15 to \$49 a month/);
  const admin = await val(db, `select user_id from memberships where org_id = $1 and role = 'member' limit 1`, [w.org]);
  await db.query(`update memberships set role = 'admin' where user_id = $1`, [admin]);
  await assert.rejects(call(db, admin, 'approve_people', w.org, 75), /champion/);
  await call(db, w.champion, 'approve_people', w.org, 75);
  for (let i = 9; i < 75; i += 1) await member(db, w.org, 'member');
  const quoted = await call(db, w.champion, 'seat_quote', w.org, 1);
  assert.deepEqual([quoted.raises, Number(quoted.was), Number(quoted.now)], [true, 49, 50.5]);
  await assert.rejects(member(db, w.org, 'member'), /to \$50\.50 a month/);
  await call(db, w.champion, 'approve_people', w.org, 76);
  const extra = await member(db, w.org, 'member');
  // Leaving takes the agreement down, so coming back asks again.
  await db.query('delete from memberships where user_id = $1', [extra]);
  assert.equal(await val(db, 'select approved_people from org_billing where org_id = $1', [w.org]), 75);
  await assert.rejects(member(db, w.org, 'member'), /to \$50\.50 a month/);
  // Invoiced outside Stripe: nothing to agree to.
  await set(db, w, 'organizations', { override_kind: 'invoiced', override_until: '2999-01-01' });
  await member(db, w.org, 'member');
});

test('every super user override wins, and is logged', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'o', { trial: false });
  await choose(db, w, 'practice');
  await paid(db, w);
  const boss = await val(db, `insert into auth.users (email) values ('boss@x.test') returning id`);
  await db.query('insert into platform_admins (user_id) values ($1)', [boss]);
  await assert.rejects(call(db, w.champion, 'super_set_bundle', w.org, { bundle: 'complete' }), /Only Horizon Line/);
  await assert.rejects(q(db, w.champion, `update org_billing set bundle = 'complete'`), /permission denied/);
  const put = (p) => call(db, boss, 'super_set_bundle', w.org, p);

  await put({ bundle: 'execute' });
  assert.deepEqual(await off(db, w), without(...EXECUTE));
  assert.equal(await val(db, 'select execute_enabled from organizations where id = $1', [w.org]), true);
  await put({ features: { councils: true, thinking_time: false } });
  assert.deepEqual(await off(db, w), without(...EXECUTE.filter((k) => k !== 'thinking_time'), 'leadership_council', 'team_council'));
  assert.equal(await val(db, `select archived from system_categories where org_id = $1 and seeded_from = 'leadership_council'`, [w.org]), false);
  await put({ miles_allowance: 25 });
  assert.equal(Number(await val(db, 'select miles_monthly($1)', [w.org])), 25);
  await put({ prices: { practice: { small_monthly: 1 }, extra_monthly: 9, included: 100 } });
  const prices = await val(db, 'select bundle_prices($1)', [w.org]);
  assert.equal(Number(await val(db, `select price_at($1, 'practice', 'monthly', 9)`, [prices])), 1);
  assert.equal(Number(await val(db, `select price_at($1, 'practice', 'monthly', 101)`, [prices])), 58);
  // Global prices, and the arrangement's dates, still apply.
  await q(db, boss, `update platform_settings set bundles = jsonb_set(bundles, '{rhythm,small_monthly}', '31') where id = 1`);
  assert.equal((await val(db, 'select bundle_prices($1)', [w.org])).rhythm.small_monthly, 31);
  await set(db, w, 'organizations', { paid_through: '2000-01-01', override_kind: 'extension', override_until: '2999-01-01' });
  assert.equal(Number(await val(db, 'select miles_monthly($1)', [w.org])), 25);
  await put({ bundle: null, features: {}, miles_allowance: null, prices: {} });
  assert.deepEqual(await off(db, w), without());
  // Taking a super user's bundle off an older plan gives the switches back.
  const old = await makeOrg(db, 'older', { trial: false });
  await db.query('insert into org_billing (org_id, legacy) values ($1, true) on conflict (org_id) do nothing', [old.org]);
  const execute = () => val(db, 'select execute_enabled from organizations where id = $1', [old.org]);
  await db.query('update organizations set execute_enabled = true where id = $1', [old.org]);
  await call(db, boss, 'super_set_bundle', old.org, { bundle: 'practice' });
  assert.equal(await execute(), false);
  await call(db, boss, 'super_set_bundle', old.org, { bundle: null });
  assert.equal(await execute(), true);
  assert.ok(await val(db, 'select count(*)::int from billing_changes where by = $1', [boss]) >= 5);
});

test('Miles: the month first, then bought credit, which carries over', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'm', { trial: false });
  await choose(db, w, 'practice');
  await paid(db, w);
  const spend = (usd) => db.query(`insert into ai_runs (org_id, job, provider, model, cost_usd) values ($1, 'coach', 'p', 'm', $2)`, [w.org, usd]);
  const credit = async () => Number(await val(db, 'select miles_credit($1)', [w.org]));
  const room = () => val(db, 'select ai_org_room($1)', [w.org]);
  await db.query(`insert into miles_purchases (id, org_id, pack_usd, paid_usd, multiplier, credit_usd) values ('cs_1', $1, 10, 10, 2, 5)`, [w.org]);
  await spend(1);
  assert.equal(await credit(), 5);
  await spend(1);          // 0.50 past the 1.50
  assert.equal(await credit(), 4.5);
  let s = await call(db, w.champion, 'bundle_status', w.org);
  assert.equal(Number(s.credit_left), 9);       // in the dollars paid
  let u = await call(db, w.champion, 'ai_usage', w.org);
  assert.equal(Number(u.allowance) - Number(u.spent), 4.5);
  await db.query(`update ai_runs set at = at - interval '40 days'`);
  u = await call(db, w.champion, 'ai_usage', w.org);
  assert.equal(Number(u.allowance) - Number(u.spent), 6, 'a new month, and the credit carried');
  await spend(7);
  assert.equal(await credit(), 0);
  assert.equal(await room(), false);
  // Kept, unusable, when lapsed.
  await db.query(`insert into miles_purchases (id, org_id, pack_usd, paid_usd, multiplier, credit_usd) values ('cs_2', $1, 5, 5, 2, 2.5)`, [w.org]);
  await set(db, w, 'organizations', { paid_through: '2000-01-01' });
  assert.equal(await room(), false);
  assert.equal(await credit(), 2.5);
});

/* ----------------------------------------------------------------- Stripe */

const DAY = 86400;
/** Just enough of Stripe, remembering what it was asked. */
function fakeStripe(now) {
  const prices = [];
  const subsById = {};
  const calls = [];
  const expand = (items) => items.map((i, n) => ({ id: i.id ?? `si_${n}_${i.price}`, quantity: i.quantity, price: prices.find((p) => p.id === i.price) }));
  const state = { fail: false, preview: 1234 };
  const stripe = {
    products: { retrieve: async (id) => ({ id }), create: async (p) => p },
    prices: {
      list: async ({ lookup_keys }) => ({ data: prices.filter((p) => p.lookup_key === lookup_keys[0]) }),
      create: async (p) => { const made = { ...p, id: `price_${prices.length}` }; prices.push(made); return made; }
    },
    customers: { create: async () => ({ id: 'cus_1' }) },
    checkout: { sessions: { create: async (p) => { calls.push(['checkout', p]); return { url: 'https://checkout.test' }; } } },
    invoices: { retrieveUpcoming: async (p) => { calls.push(['preview', p]); return { amount_due: state.preview, tax: 34 }; } },
    subscriptions: {
      retrieve: async (id) => structuredClone(subsById[id]),
      update: async (id, p) => {
        calls.push(['update', p]);
        const sub = subsById[id];
        if (state.fail && p.items) return { ...sub, pending_update: {}, latest_invoice: { hosted_invoice_url: 'https://pay.test' } };
        if (p.items) {
          let items = sub.items.data.map((i) => ({ id: i.id, price: i.price.id, quantity: i.quantity }));
          for (const u of p.items) {
            if (u.deleted) items = items.filter((i) => i.id !== u.id);
            else if (u.id) Object.assign(items.find((i) => i.id === u.id), u);
            else items.push(u);
          }
          sub.items.data = expand(items);
        }
        if (p.cancel_at_period_end !== undefined) sub.cancel_at_period_end = p.cancel_at_period_end;
        return structuredClone(sub);
      }
    },
    subscriptionSchedules: {
      create: async ({ from_subscription }) => { subsById[from_subscription].schedule = 'sched_1'; return { id: 'sched_1', phases: [{ start_date: now - DAY }] }; },
      update: async (id, p) => { calls.push(['schedule', p]); return { id }; },
      release: async () => { calls.push(['release']); for (const s of Object.values(subsById)) s.schedule = null; }
    }
  };
  const subscribe = (id, lines, status = 'active') => {
    subsById[id] = { id, status, items: { data: expand(lines) }, current_period_end: now + 20 * DAY, schedule: null, cancel_at_period_end: false };
    return subsById[id];
  };
  return { stripe, calls, state, subsById, subscribe, prices };
}

/** The store subscriptions.js uses, straight onto the local database. */
function pgStore(db) {
  const update = async (table, key, id, f) => {
    const keys = Object.keys(f);
    await db.query(`update ${table} set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} where ${key} = $1`,
      [id, ...keys.map((k) => (f[k] && typeof f[k] === 'object' && k !== 'rates' ? JSON.stringify(f[k]) : f[k]))]);
  };
  const one = async (sql, args) => (await all(db, sql, args))[0] ?? null;
  return {
    org: (id) => one('select *, paid_through::text paid_through, trial_ends_at::text trial_ends_at, override_until::text override_until from organizations where id = $1', [id]),
    updateOrg: (id, f) => update('organizations', 'id', id, f),
    billing: (id) => one('select * from org_billing where org_id = $1', [id]),
    updateBilling: async (id, f) => {
      await db.query('insert into org_billing (org_id) values ($1) on conflict (org_id) do nothing', [id]);
      await update('org_billing', 'org_id', id, f);
    },
    globalPrices: () => val(db, 'select bundles from platform_settings where id = 1'),
    people: (id) => val(db, 'select billable_people($1)', [id]),
    log: (org, kind, detail) => db.query('insert into billing_events (org_id, kind, detail) values ($1, $2, $3)', [org, kind, JSON.stringify(detail)]),
    rates: (on) => all(db, 'select * from ai_prices where effective_on <= $1', [on]),
    addPurchase: async (row) => (await db.query(`insert into miles_purchases (${Object.keys(row).join()}) values (${Object.keys(row).map((_, i) => `$${i + 1}`).join()})
      on conflict (id) do nothing returning id`, Object.values(row).map((v) => (Array.isArray(v) ? JSON.stringify(v) : v)))).rows.length > 0,
    purchaseByIntent: (i) => one('select * from miles_purchases where payment_intent = $1', [i]),
    updatePurchase: (id, f) => update('miles_purchases', 'id', id, f)
  };
}

async function world(people = 5) {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 's', { trial: false });
  for (let i = 1; i < people; i += 1) await member(db, w.org, 'member');
  await set(db, w, 'organizations', { paid_through: null, plan: 'free' });
  const now = Math.floor(Date.now() / 1000);
  const f = fakeStripe(now);
  const cfg = { stripe: f.stripe, store: pgStore(db), taxCode: 't', today: await val(db, 'select portal_today()::text'), now: () => now * 1000 };
  const billing = () => cfg.store.billing(w.org);
  /** As checkout and the webhook leave a new subscription. */
  const subscribe = async (bundle, cycle = 'monthly') => {
    await subs.change(cfg, w.org, { bundle, cycle });
    const lines = await subs.linesFor(cfg, w.org, DEFAULT_BUNDLE_PRICES, bundle, cycle, await cfg.store.people(w.org));
    const sub = f.subscribe('sub_1', lines);
    await set(db, w, 'organizations', { stripe_subscription_id: 'sub_1', stripe_customer_id: 'cus_1', subscription_status: 'active', paid_through: '2999-01-01' });
    await subs.applyBundleSubscription(cfg, w.org, sub);
    f.calls.length = 0;
    return sub;
  };
  const items = () => f.subsById.sub_1.items.data.map((i) => `${i.price.metadata.bundle}:${i.price.unit_amount / 100}x${i.quantity}`);
  return { db, w, f, cfg, billing, subscribe, items };
}

test('an upgrade is quoted by Stripe, charged, and on at once', { skip }, async () => {
  const t = await world();
  await t.subscribe('rhythm');
  const q1 = await subs.quote(t.cfg, t.w.org, { bundle: 'execute', cycle: 'monthly' });
  assert.deepEqual([q1.when, q1.due, q1.price], ['now', 12.34, 69]);
  t.f.state.fail = true;
  assert.equal((await subs.change(t.cfg, t.w.org, { bundle: 'execute', cycle: 'monthly' })).when, 'payment');
  assert.equal((await t.billing()).bundle, 'rhythm', 'unpaid changes nothing');
  t.f.state.fail = false;
  assert.equal((await subs.change(t.cfg, t.w.org, { bundle: 'execute', cycle: 'monthly', proration_date: q1.proration_date })).when, 'now');
  assert.equal((await t.billing()).bundle, 'execute');
  assert.deepEqual(t.items(), ['execute:69x1']);
  assert.ok((await off(t.db, t.w)).includes('same_page') && !(await off(t.db, t.w)).includes('leadership_team'));
});

test('a downgrade waits for the period end, then applies', { skip }, async () => {
  const t = await world();
  await t.subscribe('complete');
  const r = await subs.change(t.cfg, t.w.org, { bundle: 'practice', cycle: 'monthly' });
  assert.equal(r.when, 'period_end');
  const [, sched] = t.f.calls.find((c) => c[0] === 'schedule');
  assert.equal(sched.phases.length, 2);
  assert.equal(sched.phases[0].end_date, t.f.subsById.sub_1.current_period_end);
  assert.equal(sched.end_behavior, 'release');
  let b = await t.billing();
  assert.deepEqual([b.bundle, b.pending_bundle], ['complete', 'practice']);
  assert.deepEqual(await off(t.db, t.w), []);
  // The period turns over.
  const lines = sched.phases[1].items;
  await subs.applyBundleSubscription(t.cfg, t.w.org, t.f.subscribe('sub_1', lines));
  b = await t.billing();
  assert.deepEqual([b.bundle, b.pending_bundle], ['practice', null]);
  assert.ok((await off(t.db, t.w)).includes('leadership_team'));
});

test('Stripe follows the head count: charged when added, credited when removed', { skip }, async () => {
  const t = await world(75);
  await t.subscribe('practice');
  await set(t.db, t.w, 'org_billing', { approved_people: 75, billed_people: 75 });
  await call(t.db, t.w.champion, 'approve_people', t.w.org, 76);
  const extra = await member(t.db, t.w.org, 'member');
  await subs.syncPeople(t.cfg, t.w.org);
  assert.deepEqual(t.items(), ['practice:49x1', 'practice:1.5x1']);
  assert.equal(t.f.calls.at(-1)[1].proration_behavior, 'always_invoice');
  t.f.calls.length = 0;
  assert.equal((await subs.syncPeople(t.cfg, t.w.org)).changed, false);
  assert.equal(t.f.calls.length, 0);
  await t.db.query('delete from memberships where user_id = $1', [extra]);
  await subs.syncPeople(t.cfg, t.w.org);
  assert.deepEqual(t.items(), ['practice:49x1']);
  assert.equal(t.f.calls.at(-1)[1].proration_behavior, 'create_prorations');
});

test('credit is added once per payment, and taken back on refund or dispute', { skip }, async () => {
  const t = await world();
  await t.subscribe('practice');
  await subs.milesCheckout(t.cfg, t.w.org, { pack: 10, email: 'c@x.test', returnUrl: 'https://p.test' });
  const [, asked] = t.f.calls.at(-1);
  assert.equal(asked.mode, 'payment');
  assert.equal(asked.line_items[0].price_data.unit_amount, 1000);
  await assert.rejects(subs.milesCheckout(t.cfg, t.w.org, { pack: 7 }), /packs/);
  const session = { id: 'cs_9', metadata: asked.metadata, payment_status: 'unpaid', payment_intent: 'pi_1' };
  assert.equal(await subs.addCredit(t.cfg, session), false);
  assert.equal(await subs.addCredit(t.cfg, { ...session, payment_status: 'paid' }), true);
  assert.equal(await subs.addCredit(t.cfg, { ...session, payment_status: 'paid' }), false);
  const credit = async () => Number(await val(t.db, 'select miles_credit($1)', [t.w.org]));
  assert.equal(await credit(), 5);
  const bought = await t.cfg.store.purchaseByIntent('pi_1');
  assert.equal(Number(bought.multiplier), 2);
  assert.ok(bought.rates.length);
  const charge = { id: 'ch_1', payment_intent: 'pi_1', amount: 1080, amount_refunded: 540 };
  await subs.reverseCredit(t.cfg, charge);
  await subs.reverseCredit(t.cfg, charge);
  assert.equal(await credit(), 2.5);
  await subs.reverseCredit(t.cfg, charge, { disputed: true });
  assert.equal(await credit(), 0);
  await subs.reverseCredit(t.cfg, charge, { disputed: false });
  assert.equal(await credit(), 2.5);
  assert.equal(await subs.reverseCredit(t.cfg, { payment_intent: 'pi_other' }), false);
  await assert.rejects(subs.reverseCredit(t.cfg, { payment_intent: 'pi_2', metadata: { kind: 'miles' } }), /not recorded/);
});

/* ------------------------------------------------- R11.24: plans and prices */

const PLANS = '2027-02-09-r11.24-plans.sql';
const num = async (db, sql, args) => Number(await val(db, sql, args));
const monthly = (db, w) => num(db, 'select miles_monthly($1)', [w.org]);
const crowd = async (db, w, n) => { for (let i = 0; i < n; i += 1) await member(db, w.org, 'member'); };
const spend = (db, w, usd) => db.query(`insert into ai_runs (org_id, job, provider, model, cost_usd) values ($1, 'coach', 'p', 'm', $2)`, [w.org, usd]);
const bundlesNow = (db) => val(db, 'select bundles from platform_settings where id = 1');
const boss = async (db) => {
  const id = await val(db, `insert into auth.users (email) values ('boss@x.test') returning id`);
  await db.query('insert into platform_admins (user_id) values ($1)', [id]);
  return id;
};

test('money is never "$1.5", and the price per person is written one way', () => {
  assert.equal(dollars(1.5), '$1.50');
  assert.equal(dollars(15), '$15');
  assert.equal(dollars(1990), '$1,990');
  assert.equal(money(50.5), '$50.50');
  assert.equal(boxed(1.5), '1.50');
  assert.equal(boxed(3), 3);
  assert.equal(boxed(1.505), 1.505);
  assert.equal(pastLine({ included: 75 }, 1.5, 'monthly'), '$1.50/mo per user after 75');
  assert.equal(pastLine({ included: 100 }, 15, 'yearly'), '$15/yr per user after 100');
  assert.equal(BUNDLES[0].adds.includes('Practice culture rituals'), true);
});

test('/pricing takes the live prices, and the ones in code when they are late, broken, or missing', async () => {
  const live = { ...DEFAULT_BUNDLE_PRICES, extra_monthly: 2.25, included: 60, practice: { small_monthly: 17, large_monthly: 51, small_yearly: 170, large_yearly: 510 } };
  const answer = (body, ok = true) => async (url, opts) => {
    assert.equal(url, 'https://x.test/rest/v1/rpc/get_bundle_pricing');
    assert.equal(opts.headers.apikey, 'k');
    return { ok, json: async () => body };
  };
  const ask = (fetchFn, more) => livePrices({ url: 'https://x.test', key: 'k', fetchFn, ...more });
  const got = await ask(answer(live));
  assert.equal(got, live);
  assert.equal(plans('small', 'monthly', got)[0].price, '$17');
  assert.equal(plans('over', 'monthly', got)[0].past, '$2.25/mo per user after 60');
  assert.equal(sizeLabelsFor(got).large, 'Up to 60');
  for (const bad of [null, {}, { ...live, practice: {} }, { ...live, included: '75' }, { ...live, extra_yearly: -1 }]) assert.equal(validPrices(bad), null);
  assert.equal(await ask(answer({})), DEFAULT_BUNDLE_PRICES);
  assert.equal(await ask(answer(live, false)), DEFAULT_BUNDLE_PRICES);
  assert.equal(await ask(async () => { throw new Error('offline'); }), DEFAULT_BUNDLE_PRICES);
  assert.equal(await ask(() => new Promise(() => {}), { timeout: 20 }), DEFAULT_BUNDLE_PRICES);
  assert.equal(await livePrices({}), DEFAULT_BUNDLE_PRICES);
});

test('the server refuses the older plans, and sends no list price from code', () => {
  const read = (f) => readFileSync(`${repo}/supabase/functions/${f}`, 'utf8');
  assert.match(read('billing/index.ts'), /action === 'choose-plan' \|\| action === 'start-trial'\) return json\(\{ error: 'Pick one of the four plans\.' \}, 400\)/);
  assert.doesNotMatch(read('billing/index.ts'), /rate_|priceFor\(org/);
  assert.doesNotMatch(read('signup/index.ts'), /rate_small|platform_settings'\)\.select\('rates'\)/);
  assert.match(read('billing-notices/index.ts'), /plans_from = priceAt\(mergePrices\(global, own\)/);
});

test('the migration: the new person price, organizations arranged once, legacy features kept', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < PLANS);
  const file = `${repo}/supabase/migrations/${PLANS}`;
  const old = await makeOrg(db, 'old', { trial: false });
  const noted = await makeOrg(db, 'noted');
  const later = await makeOrg(db, 'later');
  await db.query(`update organizations set created_at = '2026-06-01' where id in ($1, $2)`, [old.org, noted.org]);
  await db.query(`update organizations set created_at = '2026-12-29' where id = $1`, [later.org]);
  await set(db, noted, 'organizations', { override_note: 'Invoice 7' });
  await db.query('insert into org_billing (org_id, legacy) values ($1, true) on conflict (org_id) do nothing', [old.org]);
  const features = () => Promise.all(['select bundle_off($1) v', 'select systems_off($1) v', 'select execute_enabled v from organizations where id = $1', 'select rhythms_enabled v from organizations where id = $1']
    .map((s) => val(db, s, [old.org])));
  const had = await features();
  await applyFile(db, file);
  let p = await bundlesNow(db);
  assert.deepEqual([p.extra_monthly, p.extra_yearly, p.miles_large_multiplier], [1.5, 15, 2]);
  const arranged = (w) => all(db, 'select override_kind k, override_plan p, override_until::text u, override_note n from organizations where id = $1', [w.org]).then((r) => r[0]);
  assert.deepEqual(await arranged(old), { k: 'invoiced', p: 'unlimited', u: '2027-12-12', n: null });
  assert.equal((await arranged(noted)).n, 'Invoice 7');
  assert.equal((await arranged(later)).k, null);
  const events = () => num(db, `select count(*) from billing_events where kind = 'override-set'`);
  assert.equal(await events(), 2);
  assert.deepEqual(await features(), had);
  // Twice is once: nothing set since is touched.
  await set(db, old, 'organizations', { override_kind: null, override_until: null, override_plan: null });
  await db.query(`update platform_settings set bundles = bundles || '{"extra_monthly": 4, "extra_yearly": 40, "miles_large_multiplier": 3}' where id = 1`);
  await applyFile(db, file);
  p = await bundlesNow(db);
  assert.deepEqual([p.extra_monthly, p.extra_yearly, p.miles_large_multiplier], [4, 40, 3]);
  assert.equal((await arranged(old)).k, null);
  assert.equal(await events(), 2);
  // When the arrangement ends, the standard plans are what there is to choose.
  const status = await call(db, old.champion, 'bundle_status', old.org);
  assert.equal(status.offer.practice.small_monthly, 15);
});

test('the public prices: readable signed out, without our Miles factors; the older plans’ are gone', { skip }, async () => {
  const db = await replay(PGlite, repo);
  await db.exec('set role anon');
  const p = await val(db, 'select get_bundle_pricing()');
  await db.exec('reset role');
  assert.equal(p.extra_monthly, 1.5);
  assert.equal(p.credit_multiplier, undefined);
  assert.equal(p.miles_large_multiplier, undefined);
  assert.ok(validPrices(p));
  assert.equal(await val(db, `select count(*)::int from pg_proc where proname = 'get_platform_pricing'`), 0);
});

test('Miles double past 9 people, never a trial, never an allowance set for one organization', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'd');
  await choose(db, w, 'practice');
  await set(db, w, 'org_billing', { approved_people: 999 });
  await crowd(db, w, 8);
  assert.equal(await monthly(db, w), 2.5);
  await crowd(db, w, 1);
  assert.equal(await monthly(db, w), 2.5, 'a trial is one amount at any size');
  await paid(db, w);
  for (const [bundle, usd] of [['practice', 3], ['rhythm', 6], ['execute', 12], ['complete', 18]]) {
    await set(db, w, 'org_billing', { bundle });
    assert.equal(await monthly(db, w), usd, bundle);
  }
  await db.query(`delete from memberships where id = (select id from memberships where org_id = $1 and role = 'member' limit 1)`, [w.org]);
  assert.equal(await monthly(db, w), 9, '9 people is not large');
  // The arrangement's size says, not the head count.
  await set(db, w, 'organizations', { override_kind: 'invoiced', override_until: '2999-01-01', override_plan: 'large' });
  assert.equal(await monthly(db, w), 18);
  await set(db, w, 'organizations', { override_plan: 'unlimited' });
  assert.equal(await monthly(db, w), 18);
  await crowd(db, w, 5);
  await set(db, w, 'organizations', { override_plan: 'small' });
  assert.equal(await monthly(db, w), 9);
  await set(db, w, 'organizations', { override_plan: 'large' });
  await db.query(`update platform_settings set bundles = jsonb_set(bundles, '{miles_large_multiplier}', '3') where id = 1`);
  assert.equal(await monthly(db, w), 27);
  await set(db, w, 'org_billing', { miles_allowance: 4 });
  assert.equal(await monthly(db, w), 4);
});

test('Miles: plan credit ends with the month, bought and added credit behave', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'c', { trial: false });
  await choose(db, w, 'practice');
  await paid(db, w);
  const credit = () => num(db, 'select miles_credit($1)', [w.org]);
  const left = async () => { const u = await call(db, w.champion, 'ai_usage', w.org); return Math.round((u.allowance - u.spent) * 100) / 100; };
  const nextMonth = () => db.query(`update ai_runs set at = at - interval '40 days'`);
  await db.query(`insert into miles_purchases (id, org_id, pack_usd, paid_usd, multiplier, credit_usd) values ('cs_1', $1, 10, 10, 2, 5)`, [w.org]);
  await db.query(`insert into ai_settings (org_id, addon_usd, addon_month) values ($1, 2, date_trunc('month', now())::date)
    on conflict (org_id) do update set addon_usd = 2, addon_month = excluded.addon_month`, [w.org]);
  assert.equal(await monthly(db, w), 3.5);
  await spend(db, w, 1);
  assert.equal(await credit(), 5, 'bought credit waits while the plan has some');
  assert.equal(await left(), 7.5);
  // The 1st: what the plan and the added amount left unused is gone.
  await nextMonth();
  await db.query(`update ai_settings set addon_month = (date_trunc('month', now()) - interval '1 month')::date where org_id = $1`, [w.org]);
  assert.equal(await monthly(db, w), 1.5);
  assert.equal(await left(), 6.5);
  assert.equal(await credit(), 5);
  await spend(db, w, 2);
  assert.equal(await credit(), 4.5, 'only what went past the plan');
  await nextMonth();
  assert.equal(await credit(), 4.5);
  assert.equal(await left(), 6);
});

test('Up to 75 people: 75 fit, the 76th is refused, and Miles has an allowance', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'l', { trial: false });
  await set(db, w, 'organizations', { paid_through: null, override_kind: 'invoiced', override_until: '2999-01-01', override_plan: 'large' });
  assert.equal(await val(db, 'select effective_plan($1)', [w.org]), 'large');
  assert.equal(await num(db, `select plan_seats('large')`), 75);
  assert.equal((await call(db, w.champion, 'billing_status', w.org)).seats_allowed, 75);
  assert.ok(await monthly(db, w) > 0);
  await crowd(db, w, 74);
  await db.query(`select set_config('test.uid', $1, false)`, [w.champion]);
  await assert.rejects(member(db, w.org, 'member'), /covers 75 people and 75 are in use/);
  await db.query(`select set_config('test.uid', '', false)`);
  await assert.rejects(set(db, w, 'organizations', { override_plan: 'huge' }), /override_plan_check/);
  await assert.rejects(q(db, w.champion, `update organizations set override_plan = 'unlimited' where id = $1`, [w.org]), /Billing is set/);
});

test('Standard Plans are what Stripe is sent; an organization’s own wins; a subscriber keeps their price', { skip }, async () => {
  const t = await world(12);
  const su = await boss(t.db);
  const price = (path, v) => q(t.db, su, `update platform_settings set bundles = jsonb_set(bundles, $1, $2) where id = 1`, [path, JSON.stringify(v)]);
  await price(['rhythm', 'large_monthly'], 111);
  await price(['execute', 'large_monthly'], 222);
  await subs.change(t.cfg, t.w.org, { bundle: 'rhythm', cycle: 'monthly' });
  // Checkout: the Standard Plans, what was locked, then their own.
  const checkout = async () => {
    const b = await t.billing();
    const prices = mergePrices(await t.cfg.store.globalPrices(), b.locked_prices, b.prices);
    const lines = await subs.linesFor(t.cfg, t.w.org, prices, 'rhythm', 'monthly', 12);
    return lines.map((l) => t.f.prices.find((p) => p.id === l.price).unit_amount / 100);
  };
  assert.deepEqual(await checkout(), [111]);
  assert.equal((await subs.quote(t.cfg, t.w.org, { bundle: 'execute', cycle: 'monthly' })).price, 222);
  const sub = t.f.subscribe('sub_1', await subs.linesFor(t.cfg, t.w.org, await t.cfg.store.globalPrices(), 'rhythm', 'monthly', 12));
  await set(t.db, t.w, 'organizations', { stripe_subscription_id: 'sub_1', stripe_customer_id: 'cus_1', subscription_status: 'active', paid_through: '2999-01-01' });
  await set(t.db, t.w, 'org_billing', { approved_people: 12, billed_people: 12 });
  // Renewal and the head count: what they locked in, whatever is standard now.
  await price(['rhythm', 'large_monthly'], 999);
  assert.equal((await subs.syncPeople(t.cfg, t.w.org)).changed, false);
  assert.deepEqual(t.items(), ['rhythm:111x1']);
  assert.equal((await val(t.db, 'select bundle_prices($1)', [t.w.org])).rhythm.large_monthly, 111);
  // A change takes today's, and their own wins over it.
  await subs.change(t.cfg, t.w.org, { bundle: 'execute', cycle: 'monthly' });
  assert.deepEqual(t.items(), ['execute:222x1']);
  await call(t.db, su, 'super_set_bundle', t.w.org, { prices: { complete: { large_monthly: 77 } } });
  await subs.change(t.cfg, t.w.org, { bundle: 'complete', cycle: 'monthly' });
  assert.deepEqual(t.items(), ['complete:77x1']);
  assert.ok(sub);
  // A Miles pack's factor is the Standard Plans' too.
  await price(['credit_multiplier'], 4);
  await subs.milesCheckout(t.cfg, t.w.org, { pack: 10, email: 'a@x.test', returnUrl: 'https://x.test' });
  assert.equal(t.f.calls.at(-1)[1].metadata.multiplier, '4');
});

test('a seat approval is priced from Standard Plans', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await makeOrg(db, 'seat', { trial: false });
  await db.query(`update platform_settings set bundles = bundles || '{"included": 10, "extra_monthly": 2.5}' where id = 1`);
  await choose(db, w, 'practice');
  await set(db, w, 'org_billing', { approved_people: 10 });
  await crowd(db, w, 9);
  const s = await call(db, w.champion, 'seat_quote', w.org, 1);
  assert.deepEqual([Number(s.was), Number(s.now)], [49, 51.5]);
  await assert.rejects(member(db, w.org, 'member'), /from \$49 to \$51\.50 a month/);
});
