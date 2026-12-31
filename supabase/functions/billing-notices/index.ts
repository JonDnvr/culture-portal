// supabase/functions/billing-notices/index.ts
// Runs once a day. For every organization it works out which notices are
// due (trial ending, trial ended, renewal coming, cancellation ending,
// payment overdue, access narrowed) with the same rules the portal shows,
// emails the culture champion with a copy to Horizon Line, and records each
// one so it goes out once.
//
//   supabase functions deploy billing-notices --no-verify-jwt
//   supabase secrets set CRON_SECRET=<any long random string>
//   Then schedule it daily (DEPLOY-R4.md, step 5).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { noticesDue, noticeEmail, isoDay, accessState } from '../_shared/billing.js';
import { tipFor, planTip, nextStep, stepList, TIP_CAP } from '../_shared/trialTips.js';
import { sendBillingEmail, championEmail } from '../_shared/email.ts';
import Stripe from 'https://esm.sh/stripe@14?target=deno';
import { BUNDLE, mergePrices, priceAt } from '../_shared/bundles.js';
import { supabaseStore } from '../_shared/store.js';
import { syncPeople } from '../_shared/subscriptions.js';

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } }
);

async function forWarning(org: any, global: any, own: any) {
  const { data: built } = await admin.rpc('trial_built', { o: org.id });
  org.built = built ?? undefined;
  const { data: champ } = await admin.from('memberships').select('user_id').eq('org_id', org.id).eq('role', 'champion').maybeSingle();
  const { data: facts } = champ ? await admin.rpc('trial_facts', { o: org.id, u: champ.user_id }) : { data: null };
  const next = facts ? nextStep(facts) : null;
  org.next_step = stepList().find(([k]) => k === next)?.[1];
  org.plans_from = priceAt(mergePrices(global, own), 'practice', 'monthly', 1);
}

/** One person, one notice, at most: trialTips.js decides which and when. Never calls Miles. */
async function sendTips(org: any) {
  const out: string[] = [];
  const { data: people } = await admin.from('memberships').select('user_id, email, role, inactive, email_opt_out')
    .eq('org_id', org.id).in('role', ['champion', 'admin', 'leader']);
  const to = (people ?? []).filter((p: any) => p.email && !p.inactive && !p.email_opt_out);
  if (!to.length) return out;
  const { data: left } = await admin.from('marketing_optins').select('email').not('unsubscribed_at', 'is', null)
    .in('email', to.map((p: any) => p.email.toLowerCase()));
  const gone = new Set((left ?? []).map((x: any) => x.email));
  for (const p of to.filter((x: any) => !gone.has(x.email.toLowerCase()))) {
    const { data: facts, error } = await admin.rpc('trial_facts', { o: org.id, u: p.user_id });
    if (error) throw error;
    const now = Date.now();
    const tip = tipFor(facts, { now });
    const mine = () => admin.from('trial_tip_sends');
    const { data: rows } = await mine().select('key, seen_at, sent_at').eq('org_id', org.id).eq('user_id', p.user_id);
    const plan = planTip({ rows: rows ?? [], id: tip?.id, now, cap: p.role === 'champion' ? TIP_CAP.champion : TIP_CAP.other });
    if (plan.drop.length) await mine().delete().eq('org_id', org.id).eq('user_id', p.user_id).in('key', plan.drop);
    if (plan.add) await mine().insert({ org_id: org.id, user_id: p.user_id, key: tip!.id });
    if (!plan.send) continue;
    // Marked first: a failure loses one tip rather than sending it twice.
    await mine().update({ sent_at: new Date(now).toISOString() }).eq('org_id', org.id).eq('user_id', p.user_id).eq('key', tip!.id);
    await sendBillingEmail([p.email], `${org.name}: ${tip!.title}`,
      `${tip!.text}\n\nTo stop these emails, choose "Turn off trial tips" in the portal.\n\nHorizon Line Group`,
      { label: tip!.plain.label, path: tip!.path }, null, false, org.accent);
    out.push(`${org.name}: tip ${tip!.id}`);
  }
  return out;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) return new Response('Forbidden', { status: 403 });

  // Mountain time decides what "today" is for everyone.
  const today = isoDay(Date.now() - 6 * 3600 * 1000);
  const { data: orgs, error } = await admin.from('organizations').select('*');
  if (error) return new Response(error.message, { status: 500 });

  const key = Deno.env.get('STRIPE_SECRET_KEY');
  const store = supabaseStore(admin);
  const global = await store.globalPrices();
  const sent: string[] = [];
  for (const org of orgs ?? []) {
    // Bundle organizations: match features to today's status, keep Stripe's
    // head count in step, and price the notices.
    try {
      const b = await store.billing(org.id);
      if (b) {
        await admin.rpc('apply_bundle', { o: org.id });
        org.bundles = !b.legacy || !!b.bundle;
        if (b.bundle) {
          if (key) {
            await syncPeople({
              stripe: new Stripe(key, { apiVersion: '2023-10-16' }), store, today, now: () => Date.now(),
              taxCode: Deno.env.get('STRIPE_TAX_CODE') ?? 'txcd_10103001'
            }, org.id);
          }
          org.bundle_name = BUNDLE[b.bundle].name;
          org.bundle_price = priceAt(mergePrices(global, b.locked_prices, b.prices), b.bundle, org.billing_cycle ?? 'monthly', await store.people(org.id));
        }
      } else org.bundles = true;
    } catch (e) { console.error(org.name, 'bundle', e); }
    for (const n of noticesDue(org, today)) {
      const { data: already } = await admin.from('billing_notices').select('id')
        .eq('org_id', org.id).eq('notice_key', n.key).maybeSingle();
      if (already) continue;
      const to = await championEmail(admin, org.id);
      // The trial warnings say what has been built, the next step, and the lowest price.
      if (n.kind === 'trial-7' || n.kind === 'trial-2') await forWarning(org, global, (await store.billing(org.id))?.prices);
      const m = noticeEmail(n.kind, org, today);
      try {
        if (to) await sendBillingEmail([to], m.subject, m.body, m.action, m.also, true, org.accent);
        await admin.from('billing_notices').insert({ org_id: org.id, notice_key: n.key, kind: n.kind, sent_to: to });
        await admin.from('billing_events').insert({ org_id: org.id, kind: 'notice', detail: { kind: n.kind, subject: m.subject } });
        sent.push(`${org.name}: ${n.kind}`);
      } catch (e) {
        console.error(org.name, n.kind, e);
      }
    }
  }
  // Trial tips: not in a trial's last 7 days, where the warnings speak.
  for (const org of orgs ?? []) {
    const s = accessState(org, today);
    if (s.status !== 'trial' || s.daysLeft <= 7) continue;
    try { sent.push(...await sendTips(org)); } catch (e) { console.error(org.name, 'tips', e); }
  }
  return new Response(JSON.stringify({ today, sent }), { headers: { 'Content-Type': 'application/json' } });
});
