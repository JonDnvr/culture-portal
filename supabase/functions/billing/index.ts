// supabase/functions/billing/index.ts
// Everything the culture champion does with the plan: choose it, add a card
// through Stripe Checkout, open Stripe's customer page, cancel and resume.
//
//   supabase functions deploy billing
//   supabase secrets set STRIPE_SECRET_KEY=sk_test_... STRIPE_WEBHOOK_SECRET=whsec_...
//
// Prices are the Standard Plans, or the organization's own; subscriptions.js
// makes each Stripe price. Stripe Tax works out the tax from the billing
// address Checkout collects.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Stripe from 'https://esm.sh/stripe@14?target=deno';
import { accessState, addDays, isoDay } from '../_shared/billing.js';
import { mergePrices } from '../_shared/bundles.js';
import { supabaseStore } from '../_shared/store.js';
import * as subs from '../_shared/subscriptions.js';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, { apiVersion: '2023-10-16' });

// Stripe's tax code for software as a service, business use. Check it in the
// Stripe dashboard (Product catalog, Tax code) before going live.
const TAX_CODE = Deno.env.get('STRIPE_TAX_CODE') ?? 'txcd_10103001';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } }
);

async function log(orgId: string, kind: string, detail: unknown, stripeId?: string) {
  await admin.from('billing_events').insert({ org_id: orgId, kind, detail, stripe_id: stripeId ?? null });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader) return json({ error: 'Not signed in' }, 401);
    const asUser = createClient(
      Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: 'Not signed in' }, 401);

    const { action, orgId, plan, cycle, returnUrl, bundle, pack, adding, proration_date } = await req.json();
    const cfg = { stripe, store: supabaseStore(admin), taxCode: TAX_CODE, today: isoDay(Date.now()), now: () => Date.now() };

    // Anyone in the organization can have Stripe's head count brought up to
    // date: it only ever bills what was already agreed to.
    if (action === 'sync-people') {
      const { data: mine } = await asUser.rpc('bundle_status', { o: orgId });
      if (!mine) return json({ error: 'Not a member of this organization.' }, 403);
      return json(await subs.syncPeople(cfg, orgId));
    }

    // Only the culture champion of that organization, or the super user.
    const { data: superRow } = await admin.from('platform_admins').select('user_id').eq('user_id', user.id).maybeSingle();
    const { data: membership } = await admin.from('memberships').select('org_id, role, display_name').eq('user_id', user.id).maybeSingle();
    const allowed = !!superRow || (membership?.org_id === orgId && ['champion', 'owner'].includes(membership.role));
    if (!allowed) return json({ error: 'Only the culture champion can change the plan or payment.' }, 403);
    const by = membership?.display_name ?? 'Horizon Line';

    const { data: org } = await admin.from('organizations').select('*').eq('id', orgId).single();
    if (!org) return json({ error: 'No such organization' }, 404);
    const today = isoDay(Date.now());

    /* ------------------------------------------------------ bundles (R11.18) */
    if (action === 'quote') return json(await subs.quote(cfg, orgId, { bundle, cycle }));
    if (action === 'choose-bundle') return json(await subs.change(cfg, orgId, { bundle, cycle, proration_date, by }));
    if (action === 'keep-plan') return json(await subs.keepPlan(cfg, orgId, { by }));
    if (action === 'people-quote') return json(await subs.peopleQuote(cfg, orgId, Number(adding) || 1));
    if (action === 'buy-miles') {
      // Not while lapsed or ended: the credit couldn't be used.
      const { data: usage } = await asUser.rpc('ai_usage', { p_org: orgId });
      if (!usage?.can_buy) return json({ error: 'You can buy Miles credit once your plan is current.' }, 403);
    }
    if (action === 'buy-miles') return json(await subs.milesCheckout(cfg, orgId, { pack, email: user.email, returnUrl }));

    const { data: orgBilling } = await admin.from('org_billing').select('*').eq('org_id', orgId).maybeSingle();

    // The two older plans can't be chosen any more (R11.24).
    if (action === 'choose-plan' || action === 'start-trial') return json({ error: 'Pick one of the four plans.' }, 400);

    /* --------------------------------- add a card: Stripe Checkout, with tax */
    if (action === 'checkout') {
      const chosen = orgBilling?.bundle;
      // A running subscription already has a card; change it on Stripe's page.
      if (org.stripe_subscription_id && ['active', 'trialing', 'past_due'].includes(org.subscription_status ?? '')) {
        const portal = await stripe.billingPortal.sessions.create({ customer: org.stripe_customer_id, return_url: returnUrl });
        return json({ url: portal.url });
      }
      if (!chosen || !org.plan || org.plan === 'free' || !org.billing_cycle) return json({ error: 'Choose a plan first.' }, 400);

      let customerId = org.stripe_customer_id;
      if (!customerId) {
        const customer = await stripe.customers.create({ name: org.name, email: user.email, metadata: { org_id: orgId } });
        customerId = customer.id;
        await admin.from('organizations').update({ stripe_customer_id: customerId }).eq('id', orgId);
      }

      const prices = mergePrices(await cfg.store.globalPrices(), orgBilling.locked_prices, orgBilling.prices);
      const people = await cfg.store.people(orgId);
      const lineItems = await subs.linesFor(cfg, orgId, prices, chosen, org.billing_cycle, people);
      const metadata: Record<string, string> = { org_id: orgId, bundle: chosen, cycle: org.billing_cycle };
      await cfg.store.updateBilling(orgId, { approved_people: people, billed_people: people });
      const state = accessState(org, today);
      // Billing waits for the trial to end. Stripe needs the trial end at
      // least two days out; closer than that, billing starts today.
      const trialEnd = state.status === 'trial'
        ? Math.floor(new Date(addDays(org.trial_ends_at, 1) + 'T06:00:00Z').getTime() / 1000)
        : null;
      const useTrial = trialEnd && trialEnd - Date.now() / 1000 > 49 * 3600;

      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: customerId,
        customer_update: { address: 'auto', name: 'auto' },
        billing_address_collection: 'required',
        tax_id_collection: { enabled: true },
        automatic_tax: { enabled: true },
        payment_method_collection: 'always',
        line_items: lineItems,
        subscription_data: {
          metadata,
          ...(useTrial ? { trial_end: trialEnd } : {})
        },
        metadata,
        success_url: `${returnUrl}?billing=success`,
        cancel_url: `${returnUrl}?billing=cancelled`
      });
      return json({ url: session.url, id: session.id });
    }

    /* ------------------------------------------ Stripe's own customer page */
    if (action === 'portal') {
      if (!org.stripe_customer_id) return json({ error: 'No payment method yet.' }, 400);
      const portal = await stripe.billingPortal.sessions.create({ customer: org.stripe_customer_id, return_url: returnUrl });
      return json({ url: portal.url });
    }

    if (action === 'cancel') {
      if (!org.stripe_subscription_id) return json({ error: 'No active subscription' }, 400);
      // A scheduled change goes first, so the cancellation is what happens.
      const sub = await stripe.subscriptions.retrieve(org.stripe_subscription_id);
      if (sub.schedule) await subs.keepPlan(cfg, orgId, { by });
      // At period end (or trial end), so the organization keeps what it paid for.
      await stripe.subscriptions.update(org.stripe_subscription_id, { cancel_at_period_end: true });
      await admin.from('organizations').update({ cancel_at_period_end: true }).eq('id', orgId);
      await log(orgId, 'cancelled', { until: org.paid_through ?? org.trial_ends_at, by });
      return json({ ok: true, cancel_at_period_end: true, until: org.paid_through ?? org.trial_ends_at });
    }

    if (action === 'resume') {
      if (!org.stripe_subscription_id) return json({ error: 'No active subscription' }, 400);
      await stripe.subscriptions.update(org.stripe_subscription_id, { cancel_at_period_end: false });
      await admin.from('organizations').update({ cancel_at_period_end: false }).eq('id', orgId);
      await log(orgId, 'resumed', { plan: org.plan, cycle: org.billing_cycle, by });
      return json({ ok: true, cancel_at_period_end: false });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});
