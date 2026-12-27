// Where someone came from, kept in their own browser until a check is finished, an opt-in is made or a trial starts.
// No third party sees it, and invitation links' tokens and survey codes are never read.
import { cleanSource, SOURCE_KEYS, unsubscribeLinks } from '../../supabase/functions/_shared/campaign.js';

export { OPTIN_WORDING } from '../../supabase/functions/_shared/campaign.js';

/** The booking page for a 20-minute debrief. While it is empty, no debrief button shows. */
export const DEBRIEF_URL = 'https://calendly.com/jon_strickler/meet';

const KEY = 'cp.source';
const KEEP = 90 * 86400000;
const storage = () => { try { return window.localStorage; } catch { return null; } };

/** The list as a spreadsheet file. A cell starting like a formula is quoted so a spreadsheet won't run it. */
export function mailingCsv(rows, appUrl, supabaseUrl) {
  const cell = (v) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  return [['email', 'joined', 'unsubscribe_link', 'one_click_link'], ...rows.map((r) => {
    const l = unsubscribeLinks(appUrl, supabaseUrl, r.token);
    return [r.email, r.joined, l.link, l.oneClick];
  })].map((r) => r.map(cell).join(',')).join('\r\n');
}

/** On arrival: a link with any source on it replaces what was kept. A link with none leaves it alone. */
export function captureSource(search, store = storage(), now = Date.now()) {
  const q = new URLSearchParams(search);
  const source = cleanSource(Object.fromEntries(SOURCE_KEYS.map((k) => [k, q.get(k)])));
  if (!Object.keys(source).length) return;
  try { store.setItem(KEY, JSON.stringify({ at: now, ...source })); } catch { /* private browsing: not counted */ }
}

export function getSource(store = storage(), now = Date.now()) {
  try {
    const kept = JSON.parse(store.getItem(KEY));
    return kept && now - kept.at < KEEP ? cleanSource(kept) : {};
  } catch { return {}; }
}
