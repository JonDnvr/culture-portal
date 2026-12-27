/**
 * Bundles in Stripe: the subscription's items, upgrades with their prorated
 * charge, downgrades scheduled for the end of the period, the head count, and
 * Miles credits. Stripe and the store are handed in, so tests run it against
 * fakes and a local database. billing, stripe-webhook and billing-notices use it.
 *
 * A subscription has a "base" item (the bundle at the small or large size) and,
 * past the included people, an "extra" item with one quantity per person. Both
 * prices carry the bundle in their metadata, which is what says which bundle
 * was paid for.
 */
import { BUNDLE, MILES_PACKS, mergePrices, priceParts, priceAt, changeKind } from './bundles.js';
import { isoDay, addDays } from './billing.js';

const RUNNING = ['active', 'trialing', 'past_due'];
const day = (unix) => isoDay(unix * 1000);
const cycleOf = (price) => (price?.recurring?.interval === 'year' ? 'yearly' : 'monthly');
const idOf = (x) => (typeof x === 'string' ? x : x?.id);

/* ------------------------------------------------------------------ prices */

async function productFor(cfg, key, name) {
  const id = `culture-portal-${key}`;
  try { return await cfg.stripe.products.retrieve(id); }
  catch { return await cfg.stripe.products.create({ id, name: `Culture Portal, ${name}`, tax_code: cfg.taxCode }); }
}

/** An organization's recurring price, found by lookup key or made once. */
async function priceFor(cfg, orgId, bundle, cycle, kind, size, amount) {
  if (!amount) throw new Error('No price is set for that bundle. Ask Horizon Line to set one.');
  const cents = Math.round(amount * 100);
  const lookup_key = `cp_${orgId}_${bundle}_${kind}_${size}_${cycle}_${cents}`;
  const found = await cfg.stripe.prices.list({ lookup_keys: [lookup_key], limit: 1 });
  if (found.data[0]) return found.data[0];
  const product = kind === 'extra'
    ? await productFor(cfg, `${bundle}-extra`, `${BUNDLE[bundle].name}, each added person`)
    : await productFor(cfg, bundle, BUNDLE[bundle].name);
  return await cfg.stripe.prices.create({
    product: product.id, currency: 'usd', unit_amount: cents, lookup_key, tax_behavior: 'exclusive',
    recurring: { interval: cycle === 'yearly' ? 'year' : 'month' },
    metadata: { org_id: orgId, bundle, kind, size, cycle }
  });
}

/** The lines a bundle needs for this many people: [{ price, quantity }]. */
export async function linesFor(cfg, orgId, prices, bundle, cycle, people) {
  const p = priceParts(prices, bundle, cycle, people);
  const out = [{ price: (await priceFor(cfg, orgId, bundle, cycle, 'base', p.size, p.base)).id, quantity: 1 }];
  if (p.extraCount) out.push({ price: (await priceFor(cfg, orgId, bundle, cycle, 'extra', 'any', p.extra)).id, quantity: p.extraCount });
  return out;
}

const extraItem = (sub) => sub.items.data.find((i) => i.price?.metadata?.kind === 'extra');
const baseItem = (sub) => sub.items.data.find((i) => i.price?.metadata?.kind !== 'extra') ?? sub.items.data[0];

/** The same lines as changes to a running subscription's items. */
function itemUpdates(sub, lines) {
  const base = baseItem(sub);
  const extra = extraItem(sub);
  const out = [{ id: base.id, price: lines[0].price, quantity: 1 }];
  if (lines[1]) out.push(extra ? { id: extra.id, price: lines[1].price, quantity: lines[1].quantity } : lines[1]);
  else if (extra) out.push({ id: extra.id, deleted: true });
  return out;
}

const differs = (sub, lines) => {
  const now = sub.items.data.map((i) => `${i.price.id}x${i.quantity ?? 1}`).sort().join();
  return now !== lines.map((l) => `${l.price}x${l.quantity}`).sort().join();
};

/* ----------------------------------------------------------------- reading */

/** Everything a change needs to know about an organization. */
async function load(cfg, orgId) {
  const { store } = cfg;
  const org = await store.org(orgId);
  if (!org) throw new Error('No such organization');
  const billing = (await store.billing(orgId)) ?? { org_id: orgId, prices: {}, locked_prices: {} };
  const global = await store.globalPrices();
  const people = await store.people(orgId);
  const sub = org.stripe_subscription_id && RUNNING.includes(org.subscription_status ?? '')
    ? await cfg.stripe.subscriptions.retrieve(org.stripe_subscription_id, { expand: ['items.data.price'] })
    : null;
  return { org, billing, global, people, sub };
}

async function releaseSchedule(cfg, sub) {
  if (sub?.schedule) await cfg.stripe.subscriptionSchedules.release(idOf(sub.schedule));
}

/** Keeps the current items to the period end, then moves to the new lines. */
async function schedule(cfg, sub, lines, metadata) {
  const made = await cfg.stripe.subscriptionSchedules.create({ from_subscription: sub.id });
  await cfg.stripe.subscriptionSchedules.update(made.id, {
    end_behavior: 'release',
    phases: [
      {
        items: sub.items.data.map((i) => ({ price: i.price.id, quantity: i.quantity ?? 1 })),
        start_date: made.phases[0].start_date, end_date: sub.current_period_end, proration_behavior: 'none'
      },
      { items: lines, iterations: 1, proration_behavior: 'none', metadata }
    ]
  });
}

/** What the champion is choosing between, priced for their people today. */
function planFor(ctx, bundle, cycle) {
  const { org, billing, global } = ctx;
  if (!BUNDLE[bundle]) throw new Error('Pick one of the four bundles.');
  if (!['monthly', 'yearly'].includes(cycle)) throw new Error('Pick monthly or yearly.');
  const prices = mergePrices(global, billing.prices);
  // A legacy plan counts as everything; a new organization has no bundle yet.
  const current = billing.bundle ? { bundle: billing.bundle, cycle: org.billing_cycle } : { bundle: null, cycle: org.billing_cycle };
  const kind = billing.bundle || billing.legacy ? changeKind(current, { bundle, cycle }) : 'now';
  return { prices, kind };
}

function refuseArranged(org, today) {
  if (org.override_kind === 'invoiced' && org.override_until >= today) {
    throw new Error('Your plan is arranged with Horizon Line, so there is nothing to change here.');
  }
}

/* ---------------------------------------------------------------- the quote */

/** The exact charge for a change, from Stripe, before anyone agrees to it. */
export async function quote(cfg, orgId, { bundle, cycle }) {
  const ctx = await load(cfg, orgId);
  const { org, sub, people } = ctx;
  const { prices, kind } = planFor(ctx, bundle, cycle);
  const price = priceAt(prices, bundle, cycle, people);
  const out = { bundle, cycle, people, price, due: 0, tax: 0 };
  if (kind === 'same') return { ...out, when: 'same' };
  if (!sub) return { ...out, when: 'checkout', first_charge: org.trial_ends_at && org.trial_ends_at >= cfg.today ? addDays(org.trial_ends_at, 1) : cfg.today };
  if (sub.status === 'trialing') return { ...out, when: 'now', first_charge: day(sub.trial_end) };
  if (kind === 'period_end') return { ...out, when: 'period_end', on: day(sub.current_period_end) };
  const at = Math.floor(cfg.now() / 1000);
  const lines = await linesFor(cfg, orgId, prices, bundle, cycle, people);
  const preview = await cfg.stripe.invoices.retrieveUpcoming({
    customer: org.stripe_customer_id, subscription: sub.id, subscription_items: itemUpdates(sub, lines),
    subscription_proration_behavior: 'always_invoice', subscription_proration_date: at
  });
  return { ...out, when: 'now', due: preview.amount_due / 100, tax: (preview.tax ?? 0) / 100, proration_date: at };
}

/* --------------------------------------------------------------- the change */

/**
 * Applies what was quoted. `expect` is the amount the person saw: if Stripe's
 * figure has moved by more than the seconds since, they are asked again.
 */
export async function change(cfg, orgId, { bundle, cycle, proration_date, by }) {
  const ctx = await load(cfg, orgId);
  const { org, billing, sub, people } = ctx;
  refuseArranged(org, cfg.today);
  const { prices, kind } = planFor(ctx, bundle, cycle);
  if (kind === 'same') throw new Error('That is already your plan.');
  const { store } = cfg;
  const locked = ctx.global;
  const metadata = { org_id: orgId, bundle, cycle, plan: '' };

  if (org.subscription_status === 'past_due') throw new Error('A payment is overdue. Update the card first, then change the plan.');

  if (!sub) {
    if (org.paid_through && org.paid_through >= cfg.today) {
      throw new Error('This plan is billed outside Stripe. Ask Horizon Line to change it.');
    }
    await store.updateOrg(orgId, { plan: 'unlimited', billing_cycle: cycle, cancel_at_period_end: false });
    await store.updateBilling(orgId, {
      bundle, locked_prices: locked, approved_people: people, pending_bundle: null, pending_cycle: null, pending_on: null, pending_prices: null
    });
    await store.log(orgId, 'bundle-chosen', { bundle, cycle, by });
    return { when: 'checkout' };
  }

  if (kind === 'period_end' && sub.status !== 'trialing') {
    await releaseSchedule(cfg, sub);
    const lines = await linesFor(cfg, orgId, prices, bundle, cycle, people);
    await schedule(cfg, { ...sub, schedule: null }, lines, metadata);
    if (sub.cancel_at_period_end) await cfg.stripe.subscriptions.update(sub.id, { cancel_at_period_end: false });
    const on = day(sub.current_period_end);
    await store.updateBilling(orgId, { pending_bundle: bundle, pending_cycle: cycle, pending_on: on, pending_prices: locked });
    await store.log(orgId, 'downgrade-scheduled', { bundle, cycle, on, by });
    return { when: 'period_end', on };
  }

  await releaseSchedule(cfg, sub);
  const lines = await linesFor(cfg, orgId, prices, bundle, cycle, people);
  // pending_if_incomplete: nothing changes unless the charge goes through.
  const updated = await cfg.stripe.subscriptions.update(sub.id, {
    items: itemUpdates(sub, lines),
    proration_behavior: 'always_invoice',
    payment_behavior: 'pending_if_incomplete',
    ...(proration_date ? { proration_date } : {}),
    expand: ['items.data.price', 'latest_invoice']
  });
  if (updated.pending_update) {
    return { when: 'payment', url: updated.latest_invoice?.hosted_invoice_url ?? null };
  }
  await cfg.stripe.subscriptions.update(sub.id, { metadata, cancel_at_period_end: false });
  await store.updateOrg(orgId, { plan: 'unlimited', billing_cycle: cycle, cancel_at_period_end: false });
  await store.updateBilling(orgId, {
    bundle, locked_prices: locked, approved_people: people, billed_people: people,
    pending_bundle: null, pending_cycle: null, pending_on: null, pending_prices: null
  });
  await store.log(orgId, 'bundle-changed', { bundle, cycle, by });
  return { when: 'now' };
}

/** Drops a scheduled downgrade: the plan stays as it is. */
export async function keepPlan(cfg, orgId, { by }) {
  const { sub } = await load(cfg, orgId);
  await releaseSchedule(cfg, sub);
  await cfg.store.updateBilling(orgId, { pending_bundle: null, pending_cycle: null, pending_on: null, pending_prices: null });
  await cfg.store.log(orgId, 'downgrade-dropped', { by });
  return { ok: true };
}

/* --------------------------------------------------------------- head count */

/** What adding people is charged today, by Stripe, for the confirmation. */
export async function peopleQuote(cfg, orgId, adding) {
  const { org, billing, global, sub, people } = await load(cfg, orgId);
  if (!billing.bundle) return { due: 0 };
  const prices = mergePrices(global, billing.locked_prices, billing.prices);
  if (!sub || sub.status !== 'active') return { due: 0 };
  const lines = await linesFor(cfg, orgId, prices, billing.bundle, org.billing_cycle, people + adding);
  if (!differs(sub, lines)) return { due: 0 };
  const preview = await cfg.stripe.invoices.retrieveUpcoming({
    customer: org.stripe_customer_id, subscription: sub.id, subscription_items: itemUpdates(sub, lines),
    subscription_proration_behavior: 'always_invoice', subscription_proration_date: Math.floor(cfg.now() / 1000)
  });
  return { due: preview.amount_due / 100 };
}

/**
 * Brings Stripe's items in line with the people there are. More people: the
 * rest of the period is charged now (they agreed to it). Fewer: the unused part
 * is credited on the next invoice. Same people, new price: from the next charge.
 */
export async function syncPeople(cfg, orgId) {
  const { org, billing, global, sub, people } = await load(cfg, orgId);
  if (!billing.bundle || !sub) return { changed: false };
  const prices = mergePrices(global, billing.locked_prices, billing.prices);
  const lines = await linesFor(cfg, orgId, prices, billing.bundle, org.billing_cycle, people);
  let changed = false;
  if (differs(sub, lines)) {
    // Never charge for more than was agreed to.
    if (people > (billing.approved_people ?? 0)
        && priceAt(prices, billing.bundle, org.billing_cycle, people) > priceAt(prices, billing.bundle, org.billing_cycle, billing.billed_people ?? people)) {
      return { changed: false, needs_approval: true };
    }
    const was = billing.billed_people ?? people;
    await releaseSchedule(cfg, sub);
    await cfg.stripe.subscriptions.update(sub.id, {
      items: itemUpdates(sub, lines),
      proration_behavior: people > was ? 'always_invoice' : people < was ? 'create_prorations' : 'none'
    });
    changed = true;
    if (billing.pending_bundle) {
      const next = mergePrices(billing.pending_prices ?? global, billing.prices);
      const fresh = await cfg.stripe.subscriptions.retrieve(sub.id, { expand: ['items.data.price'] });
      await schedule(cfg, fresh, await linesFor(cfg, orgId, next, billing.pending_bundle, billing.pending_cycle, people),
        { org_id: orgId, bundle: billing.pending_bundle, cycle: billing.pending_cycle, plan: '' });
    }
    await cfg.store.log(orgId, 'people-billed', { people, was });
  }
  if (billing.billed_people !== people) await cfg.store.updateBilling(orgId, { billed_people: people });
  return { changed };
}

/* ------------------------------------------------- what the webhook writes */

/** The bundle and term a subscription's items say, or null for a legacy one. */
export function bundleOfSubscription(sub) {
  const price = baseItem(sub)?.price;
  const bundle = price?.metadata?.bundle;
  return BUNDLE[bundle] ? { bundle, cycle: cycleOf(price) } : null;
}

/** Records a bundle Stripe reports as paid for. A super user override is never touched. */
export async function applyBundleSubscription(cfg, orgId, sub) {
  const found = bundleOfSubscription(sub);
  if (!found || !['active', 'trialing'].includes(sub.status)) return found;
  const { store } = cfg;
  const billing = await store.billing(orgId);
  const org = await store.org(orgId);
  const arrived = billing?.pending_bundle === found.bundle && billing?.pending_cycle === found.cycle;
  const changed = billing?.bundle !== found.bundle || org.billing_cycle !== found.cycle;
  await store.updateOrg(orgId, { plan: 'unlimited', billing_cycle: found.cycle });
  await store.updateBilling(orgId, {
    bundle: found.bundle,
    ...(arrived ? { locked_prices: billing.pending_prices ?? billing.locked_prices, pending_bundle: null, pending_cycle: null, pending_on: null, pending_prices: null } : {}),
    ...(changed && !arrived && !Object.keys(billing?.locked_prices ?? {}).length ? { locked_prices: await store.globalPrices() } : {}),
    ...(billing?.billed_people == null ? { billed_people: await store.people(orgId) } : {})
  });
  return found;
}

/* ------------------------------------------------------------ Miles credits */

export async function milesCheckout(cfg, orgId, { pack, email, returnUrl }) {
  if (!MILES_PACKS.includes(Number(pack))) throw new Error('Pick one of the packs.');
  const org = await cfg.store.org(orgId);
  let customer = org.stripe_customer_id;
  if (!customer) {
    customer = (await cfg.stripe.customers.create({ name: org.name, email, metadata: { org_id: orgId } })).id;
    await cfg.store.updateOrg(orgId, { stripe_customer_id: customer });
  }
  const multiplier = Number((await cfg.store.globalPrices()).credit_multiplier ?? 2);
  const product = await productFor(cfg, 'miles', 'extra Miles');
  const metadata = { org_id: orgId, kind: 'miles', pack: String(pack), multiplier: String(multiplier) };
  const session = await cfg.stripe.checkout.sessions.create({
    mode: 'payment', customer,
    customer_update: { address: 'auto', name: 'auto' },
    billing_address_collection: 'required',
    automatic_tax: { enabled: true },
    line_items: [{ quantity: 1, price_data: { currency: 'usd', product: product.id, unit_amount: Number(pack) * 100, tax_behavior: 'exclusive' } }],
    payment_intent_data: { metadata },
    metadata,
    success_url: `${returnUrl}?billing=miles`,
    cancel_url: `${returnUrl}?billing=cancelled`
  });
  return { url: session.url };
}

/** A paid Checkout session adds its credit, once. */
export async function addCredit(cfg, session) {
  const m = session.metadata ?? {};
  if (m.kind !== 'miles' || session.payment_status !== 'paid') return false;
  const pack = Number(m.pack);
  const multiplier = Number(m.multiplier) || 2;
  const added = await cfg.store.addPurchase({
    id: session.id, org_id: m.org_id, pack_usd: pack, paid_usd: pack, multiplier, credit_usd: pack / multiplier,
    rates: await cfg.store.rates(day(session.created ?? Math.floor(cfg.now() / 1000))),
    payment_intent: idOf(session.payment_intent) ?? null
  });
  if (added) await cfg.store.log(m.org_id, 'miles-bought', { amount: pack }, session.id);
  return added;
}

/** A refund or dispute takes back its share of the credit. Returns false when it isn't ours. */
export async function reverseCredit(cfg, charge, { disputed } = {}) {
  const intent = idOf(charge.payment_intent);
  const bought = intent ? await cfg.store.purchaseByIntent(intent) : null;
  if (!bought) {
    // The refund can arrive first: fail, so Stripe sends it again.
    if (charge.metadata?.kind === 'miles') throw new Error('That purchase is not recorded yet.');
    return false;
  }
  const share = charge.amount ? (charge.amount_refunded ?? 0) / charge.amount : 0;
  const reversed = Math.max(Number(bought.reversed_usd ?? 0), Number(bought.credit_usd) * share);
  await cfg.store.updatePurchase(bought.id, { reversed_usd: reversed, ...(disputed === undefined ? {} : { disputed }) });
  await cfg.store.log(bought.org_id, disputed === undefined ? 'miles-refunded' : disputed ? 'miles-disputed' : 'miles-dispute-won', {}, charge.id);
  return true;
}
