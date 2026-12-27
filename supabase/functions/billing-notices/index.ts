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
import { noticesDue, noticeEmail, isoDay } from '../_shared/billing.js';
import { sendBillingEmail, championEmail } from '../_shared/email.ts';
import Stripe from 'https://esm.sh/stripe@14?target=deno';
import { BUNDLE, mergePrices, priceAt } from '../_shared/bundles.js';
import { supabaseStore } from '../_shared/store.js';
import { syncPeople } from '../_shared/subscriptions.js';

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } }
);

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
      const m = noticeEmail(n.kind, org, today);
      try {
        if (to) await sendBillingEmail([to], m.subject, m.body, m.action, m.also);
        await admin.from('billing_notices').insert({ org_id: org.id, notice_key: n.key, kind: n.kind, sent_to: to });
        await admin.from('billing_events').insert({ org_id: org.id, kind: 'notice', detail: { kind: n.kind, subject: m.subject } });
        sent.push(`${org.name}: ${n.kind}`);
      } catch (e) {
        console.error(org.name, n.kind, e);
      }
    }
  }
  return new Response(JSON.stringify({ today, sent }), { headers: { 'Content-Type': 'application/json' } });
});
