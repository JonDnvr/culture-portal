/** What subscriptions.js reads and writes, over a service-role Supabase client. */
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

export function supabaseStore(admin) {
  return {
    org: async (id) => must(await admin.from('organizations').select('*').eq('id', id).maybeSingle()),
    updateOrg: async (id, fields) => must(await admin.from('organizations').update(fields).eq('id', id)),
    billing: async (id) => must(await admin.from('org_billing').select('*').eq('org_id', id).maybeSingle()),
    updateBilling: async (id, fields) => must(await admin.from('org_billing').upsert({ org_id: id, ...fields }, { onConflict: 'org_id' })),
    globalPrices: async () => must(await admin.from('platform_settings').select('bundles').eq('id', 1).maybeSingle())?.bundles ?? {},
    people: async (id) => must(await admin.rpc('billable_people', { o: id })),
    log: async (orgId, kind, detail, stripeId = null) => must(await admin.from('billing_events').insert({ org_id: orgId, kind, detail, stripe_id: stripeId })),
    rates: async (on) => must(await admin.from('ai_prices').select('*').lte('effective_on', on)),
    addPurchase: async (row) => !!must(await admin.from('miles_purchases').upsert(row, { onConflict: 'id', ignoreDuplicates: true }).select('id'))?.length,
    purchaseByIntent: async (intent) => must(await admin.from('miles_purchases').select('*').eq('payment_intent', intent).maybeSingle()),
    updatePurchase: async (id, fields) => must(await admin.from('miles_purchases').update(fields).eq('id', id)),
    /** True the first time an event id is seen. */
    claimEvent: async (id) => !!must(await admin.from('stripe_events').upsert({ id }, { onConflict: 'id', ignoreDuplicates: true }).select('id'))?.length,
    releaseEvent: async (id) => must(await admin.from('stripe_events').delete().eq('id', id))
  };
}
