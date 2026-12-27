// Campaign source and email opt-in: what the browser and the database agree on.
// The database cleans and checks the same way (2027-01-28 migration); scripts/test-campaign.mjs holds them together.

export const SOURCE_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'ref'];
const MAX = { utm_source: 60, utm_medium: 60, utm_campaign: 60, ref: 40 };

/** Only the four source keys, lower case, with letters, numbers, dot, dash and underscore. Nothing else is ever read. */
export function cleanSource(from) {
  const out = {};
  for (const key of SOURCE_KEYS) {
    const value = String(from?.[key] ?? '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, MAX[key]);
    if (value) out[key] = value;
  }
  return out;
}

/** The words someone agrees to. Changing them means adding the new ones to campaign_optin in a migration. */
export const OPTIN_WORDING = 'Email me occasional tips on building team culture from Horizon Line Group. I can unsubscribe at any time.';

/**
 * The unsubscribe links for one address on the list. Every tips email shows `link` in its text and sends `headers`,
 * which give mail apps their own one-click button.
 */
export function unsubscribeLinks(appUrl, supabaseUrl, token) {
  const t = encodeURIComponent(token);
  const link = `${appUrl}/checks?unsubscribe=${t}`;
  const oneClick = `${supabaseUrl}/functions/v1/unsubscribe?t=${t}`;
  return { link, oneClick, headers: { 'List-Unsubscribe': `<${oneClick}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
}
