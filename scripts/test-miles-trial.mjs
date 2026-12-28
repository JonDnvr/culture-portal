// R11.23: Miles credit in and after a trial. The database tests need PGlite,
// like test-bundles.mjs:  PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { outOfCredit, outForToday, meterNote, DAY_SHARE, TRIAL_USED, TRIAL_OVER } from '../supabase/functions/_shared/miles.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-06-r11.23-miles-trial.sql';
const MIGRATION = `${repo}/supabase/migrations/${NAME}`;
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] ?? { v: null })[0];
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
async function member(db, org, role) {
  const email = `${role}${Math.random().toString(36).slice(2, 9)}@x.test`;
  const user = await val(db, 'insert into auth.users (email) values ($1) returning id', [email]);
  await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $4)', [org, user, role, email]);
  return user;
}

/** An organization in a trial, as signup leaves it: no billing row. */
async function world(db, { plan = 'unlimited' } = {}) {
  const org = await val(db, `insert into organizations (slug, name, plan, trial_ends_at, trial_used)
    values ($1, 'T', $2, portal_today() + 29, true) returning id`, [`t${Math.random().toString(36).slice(2, 9)}`, plan]);
  const champion = await member(db, org, 'champion');
  const plain = await member(db, org, 'member');
  const w = {
    org, champion, plain,
    set: (fields) => db.query(`update organizations set ${Object.keys(fields).map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [org, ...Object.values(fields)]),
    end: () => w.set({ trial_ends_at: '2000-01-01' }),
    subscribe: () => w.set({ trial_ends_at: null, paid_through: '2999-01-01', billing_cycle: 'monthly' }),
    billing: async (fields) => {
      await db.query('insert into org_billing (org_id) values ($1) on conflict (org_id) do nothing', [org]);
      await db.query(`update org_billing set ${Object.keys(fields).map((k, i) => `${k} = $${i + 2}`).join(', ')} where org_id = $1`, [org, ...Object.values(fields)]);
    },
    spend: (cost, user = champion, ago = '0 seconds') => db.query(`insert into ai_runs (org_id, user_id, job, provider, model, cost_usd, at)
      values ($1, $2, 'coach', 'm', 'm', $3, now() - $4::interval)`, [org, user, cost, ago]),
    /** $10 of Miles is $5 of cost. */
    buy: (usd = 10) => db.query(`insert into miles_purchases (id, org_id, pack_usd, paid_usd, multiplier, credit_usd) values ($1, $2, $3::numeric, $3::numeric, 2, $3::numeric / 2)`,
      [`cs_${Math.random()}`, org, usd]),
    usage: (user = champion) => as(db, user, () => val(db, 'select ai_usage($1)', [org])),
    status: (user = champion) => as(db, user, () => val(db, 'select bundle_status($1)', [org])),
    monthly: async () => Number(await val(db, 'select miles_monthly($1)', [org])),
    spent: async () => Number(await val(db, 'select miles_spent($1)', [org])),
    credit: async () => Number(await val(db, 'select miles_credit($1)', [org])),
    drawn: async () => Number(await val(db, 'select coalesce(sum(credit_usd), 0) from ai_runs where org_id = $1', [org])),
    room: (user) => val(db, 'select ai_room_for($1, $2)', [org, user]),
    scheduled: () => val(db, 'select ai_org_room($1)', [org])
  };
  return w;
}

test('the words, for a trial and after it', () => {
  const u = { coach_name: 'Miles', allowance: 2.5, spent: 2.5, can_buy: true, access: 'trial' };
  assert.equal(outOfCredit(u), `${TRIAL_USED} You can buy more in Admin, Plan and billing.`);
  assert.equal(outOfCredit({ ...u, can_buy: false }), `${TRIAL_USED} Ask your culture champion to buy more.`);
  assert.equal(outOfCredit({ ...u, spent: 1 }), null);
  const over = { ...u, access: 'trial_ended', allowance: 0, spent: 0 };
  assert.equal(outOfCredit(over), `${TRIAL_OVER} You can buy more, or choose a plan.`);
  assert.equal(outOfCredit({ ...over, allowance: 5 }), null);
  assert.equal(meterNote(over), TRIAL_OVER);
  assert.equal(meterNote(u), TRIAL_USED);
  assert.equal(meterNote({ ...over, allowance: 5 }), null);
  assert.doesNotMatch(`${outOfCredit(u)}${outOfCredit(over)}${meterNote(u)}${meterNote(over)}`, /1st|month/);
  const paid = { ...u, access: 'active' };
  assert.match(outOfCredit(paid), /this month's Miles allowance\. It resets on the 1st\./);
  assert.equal(meterNote(paid), "This month's allowance is used up.");
  assert.equal(outOfCredit({ ...paid, allowance: 0 }), 'Your plan has no Miles allowance.');
  assert.equal(meterNote({ ...paid, allowance: 0 }), null);
});

test('the migration is safe to run twice, moves only an untouched trial limit, and opens nothing', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const limit = async () => Number(await val(db, `select monthly_allowance_usd from ai_plan_limits where plan = 'trial'`));
  assert.equal(await limit(), 2.5);
  await db.query(`update ai_plan_limits set monthly_allowance_usd = 4 where plan = 'trial'`);
  await applyFile(db, MIGRATION);
  assert.equal(await limit(), 4);
  for (const f of ['miles_spent(uuid)', 'miles_open(uuid)', 'ai_room_for(uuid, uuid)', 'ai_run_phase()', 'miles_draw()']) {
    for (const role of ['anon', 'authenticated']) assert.equal(await val(db, 'select has_function_privilege($1, $2, $3)', [role, f, 'execute']), false, `${role} ${f}`);
  }
  assert.equal(await val(db, `select has_function_privilege('anon', 'bundle_status(uuid)', 'execute')`), false);
});

test('what a running trial had already spent is marked as the trial\u2019s', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const w = await world(db);
  await w.spend(2);
  await applyFile(db, MIGRATION);
  await applyFile(db, MIGRATION);
  assert.equal(await val(db, 'select phase from ai_runs'), 'trial');
  assert.equal(await w.spent(), 2);
  await w.subscribe();
  assert.equal(await w.spent(), 0);
});

test('a trial that crosses a month gets $2.50 in all, and extending it adds none', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  assert.equal(await w.monthly(), 2.5);
  await w.spend(1.5, w.champion, '35 days');   // last month
  await w.spend(1);
  assert.equal(await w.spent(), 2.5);
  let u = await w.usage();
  assert.deepEqual([u.allowance, u.spent, u.access, u.can_buy, u.month_left_pct], [2.5, 2.5, 'trial', true, 0]);
  assert.equal(await w.scheduled(), false);
  await w.set({ trial_ends_at: '2999-01-01' });
  u = await w.usage();
  assert.deepEqual([u.allowance, u.spent], [2.5, 2.5]);
  assert.equal((await w.usage(w.plain)).can_buy, false);
});

test('their own allowance is a total for the trial, and this month\u2019s add-on is on top', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await w.billing({ miles_allowance: 4 });
  await w.spend(3, w.champion, '35 days');
  assert.deepEqual([await w.monthly(), await w.spent()], [4, 3]);
  await db.query(`insert into ai_settings (org_id, addon_usd, addon_month) values ($1, 1, date_trunc('month', now())::date)`, [w.org]);
  assert.equal(await w.monthly(), 5);
  await w.end();
  assert.equal(await w.monthly(), 0);
});

test('spending to the limit, buying, then using it, with no billing row to start', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await w.spend(2.5);
  await w.buy();
  assert.equal(await val(db, 'select count(*)::int from org_billing where org_id = $1', [w.org]), 0);
  let u = await w.usage();
  assert.deepEqual([u.allowance, u.spent], [7.5, 2.5]);
  assert.equal(await w.scheduled(), true);
  await w.spend(2);
  assert.deepEqual([await w.credit(), await w.drawn()], [3, 2]);
  u = await w.usage();
  assert.deepEqual([u.allowance - u.spent, (await w.status()).credit_left], [3, 6]);
});

test('after a trial with no credit: nothing, and the champion can buy', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await w.spend(1);
  await w.end();
  const u = await w.usage();
  assert.deepEqual([u.allowance, u.spent, u.can_buy, u.access], [0, 0, true, 'trial_ended']);
  assert.match(outOfCredit(u), /trial has ended/);
  assert.equal(await w.scheduled(), false);
  assert.equal(await w.room(w.champion), false);
  const s = await w.status();
  assert.deepEqual([s.can_buy_miles, s.month_left_pct, s.credit_left], [true, 0, 0]);
});

test('after a trial with credit: the champion uses it, nobody else, and nothing on a schedule', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await w.spend(1);
  await w.buy();           // bought during the trial, not used in it
  await w.end();
  let u = await w.usage();
  assert.deepEqual([u.allowance, u.spent, u.has_credit], [5, 0, true]);
  assert.equal(outOfCredit(u), null);
  assert.equal(await w.room(w.champion), true);
  assert.equal(await w.room(w.plain), false);
  assert.equal(await w.room(null), false);
  assert.equal(await w.scheduled(), false, 'Miles writes no scheduled email from it');
  assert.equal(await w.usage(w.plain), null, 'a member can\u2019t open the portal');
  await assert.rejects(w.status(w.plain), /Not a member/);
  await w.spend(2);
  assert.deepEqual([await w.credit(), await w.drawn()], [3, 2]);
  await w.spend(3);
  assert.equal(await w.credit(), 0);
  u = await w.usage();
  assert.ok(u.spent >= u.allowance);
  assert.equal(await w.room(w.champion), false);
});

test('bought after the trial, and left over from it, both work', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await w.spend(2.5);
  await w.buy(5);
  await w.spend(1);
  await w.end();
  assert.equal(await w.credit(), 1.5);
  await w.buy(5);
  await w.spend(3);
  assert.deepEqual([await w.credit(), await w.drawn()], [1, 4]);
});

test('subscribing starts fresh, and credit is neither charged twice nor lost', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await w.spend(2.5);
  await w.buy();
  await w.spend(1);
  await w.subscribe();
  await w.billing({ bundle: 'practice' });
  let u = await w.usage();
  assert.deepEqual([u.spent, u.mine_today, u.allowance, u.access], [0, 0, 5.5, 'active']);
  assert.equal(await w.credit(), 4);
  await w.spend(1.5);
  assert.equal(await w.credit(), 4, 'the month first');
  await w.spend(1);
  assert.equal(await w.credit(), 3);

  // Also when the credit was used between the trial and the subscription.
  const x = await world(db);
  await x.spend(2.5);
  await x.buy();
  await x.end();
  await x.spend(2);
  await x.subscribe();
  await x.billing({ bundle: 'practice' });
  u = await x.usage();
  assert.deepEqual([u.spent, u.mine_today, u.allowance], [0, 0, 4.5]);
  await x.spend(1.5);
  assert.deepEqual([await x.credit(), await x.drawn()], [3, 2]);
});

test('lapsed and ended keep their credit, unused, until the plan is current', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await w.buy();
  for (const fields of [{ paid_through: '2000-01-01' }, { paid_through: '2000-01-01', cancel_at_period_end: true }]) {
    await w.set({ trial_ends_at: null, ...fields });
    const u = await w.usage();
    assert.deepEqual([u.allowance, u.can_buy, u.has_credit], [0, false, false], u.access);
    assert.equal(await w.room(w.champion), false);
    assert.equal(await w.scheduled(), false);
    assert.equal((await w.status()).can_buy_miles, false);
    assert.equal(await w.credit(), 5);
  }
});

test('two asks that both passed the check never use more credit than there is', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  await w.buy(5);
  await w.end();
  assert.equal(await w.room(w.champion), true);
  await Promise.all([w.spend(2), w.spend(2)]);
  assert.deepEqual([await w.credit(), await w.drawn()], [0, 2.5]);
});

/** What Miles would refuse this person, as checkAllowance decides it. */
const refusal = async (w, user) => { const u = await w.usage(user); return outOfCredit(u) ?? outForToday(u); };

test('a daily share for everyone but the champion: 20% in a trial, 30% otherwise', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const others = [];
  for (const role of ['leader', 'member']) {
    const id = await val(db, 'insert into auth.users (email) values ($1) returning id', [`${role}${Math.random()}@x.test`]);
    await db.query(`insert into memberships (org_id, user_id, role, display_name, email) select org_id, $1, $2::member_role, $2::text, $3 from memberships where user_id = $4`, [id, role, `${role}${Math.random()}@x.test`, w.champion]);
    others.push(id);
  }
  const check = async (share, words) => {
    const total = (await w.usage()).allowance;
    // Past the share, well short of the total: only the champion goes on.
    for (const user of [w.champion, ...others]) await w.spend(Number((total * (share + 0.01)).toFixed(4)), user);
    for (const user of others) {
      const u = await w.usage(user);
      assert.equal(Number((u.daily_cap / u.allowance).toFixed(2)), share);
      if (u.spent < u.allowance) assert.match(await refusal(w, user), words);
    }
    const c = await w.usage();
    assert.equal(c.daily_cap, 0);
    assert.equal(outForToday(c), null);
    await db.query('delete from ai_runs where org_id = (select org_id from memberships where user_id = $1)', [w.champion]);
    await w.spend(Number((total * 0.9).toFixed(4)));
    assert.equal(await refusal(w, w.champion), null, 'the champion goes past the share');
    await w.spend(Number((total * 0.11).toFixed(4)));
    assert.ok(outOfCredit(await w.usage()), 'and stops at the total');
    await db.query('delete from ai_runs where org_id = (select org_id from memberships where user_id = $1)', [w.champion]);
  };
  await check(DAY_SHARE.trial, /20% of your organization's trial credit a day/);
  // Spent in the trial today, then subscribed: the new share, the same day.
  await w.spend(0.6, others[0]);
  await w.subscribe();
  await w.billing({ bundle: 'practice' });
  assert.equal((await w.usage(others[0])).mine_today, 0);
  await check(DAY_SHARE.other, /30% of your organization's allowance a day/);
});

test('after a trial the champion has no daily limit, and the shares match the database', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const w = await world(db);
  const org = await val(db, 'select org_id from memberships where user_id = $1', [w.champion]);
  assert.equal(Number(await val(db, 'select miles_day_share($1)', [org])), DAY_SHARE.trial);
  await w.end();
  assert.equal(Number(await val(db, 'select miles_day_share($1)', [org])), DAY_SHARE.other);
  await w.buy();
  await w.spend(4);
  const u = await w.usage();
  assert.equal(u.daily_cap, 0);
  assert.equal(await refusal(w, w.champion), null);
  await w.spend(2);
  assert.ok(outOfCredit(await w.usage()));
});
