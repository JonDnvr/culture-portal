// What /pricing shows. The prices are the Standard Plans, read live from the database's public function with a plain
// fetch (the page has no database client); the ones in code stand in when it can't be reached.
import { ANNUAL_EXTRAS, BUNDLES, DEFAULT_BUNDLE_PRICES, SMALL_SIZE } from '../../supabase/functions/_shared/bundles.js';
import { TERMS, dollars, pastLine, sizeChoices, sizePrice } from '../lib/sizes.js';

const P = DEFAULT_BUNDLE_PRICES;

export const sizeLabelsFor = (prices) => Object.fromEntries(sizeChoices(prices).map((c) => [c.id, c.short]));
export const sizeLabels = sizeLabelsFor(P);
export const termLabels = Object.fromEntries(TERMS.map((t) => [t.id, t.label]));
export const ledeFor = (prices) => `One price for the whole team, up to ${prices.included} people. Every plan includes Miles, your AI culture coach.`;
export const lede = ledeFor(P);
export const yearlyNote = `Every annual plan includes ${ANNUAL_EXTRAS.replace('Build your culture, ', '').replace(', and', ' and')}.`;

/** The four plans for a size (small, large or over) and a billing cycle (monthly or yearly). */
export function plans(size, cycle, prices = P) {
  return BUNDLES.map((b, i) => {
    const { total, extra } = sizePrice(prices, b.id, cycle, size);
    return {
    id: b.id,
    name: b.name,
    price: dollars(total),
    per: cycle === 'yearly' ? 'a year' : 'a month',
    bullets: [...(i ? [`Everything in ${BUNDLES[i - 1].name}`] : []), ...b.adds],
    past: size === 'over' ? pastLine(prices, extra, cycle) : null,
    href: `/start?plan=${b.id}&people=${size}&billing=${cycle}`
    };
  });
}

const amount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** The answer only if it is whole: every plan's four prices, the person price, and the number included. */
export function validPrices(x) {
  const whole = x && BUNDLES.every((b) => ['small_monthly', 'large_monthly', 'small_yearly', 'large_yearly']
    .every((k) => amount(x[b.id]?.[k]) && x[b.id][k] > 0));
  return whole && amount(x.extra_monthly) && amount(x.extra_yearly) && Number.isInteger(x.included) && x.included >= SMALL_SIZE ? x : null;
}

/** The Standard Plans, or after `timeout` milliseconds (or anything wrong) the prices in code. */
export async function livePrices({ url, key, fetchFn = globalThis.fetch, timeout = 2500 }) {
  const stop = new AbortController();
  let timer;
  const late = new Promise((done) => { timer = setTimeout(() => { stop.abort(); done(null); }, timeout); });
  const asked = (async () => {
    if (!url || !key) return null;
    const res = await fetchFn(`${url}/rest/v1/rpc/get_bundle_pricing`, { headers: { apikey: key }, signal: stop.signal });
    return res.ok ? validPrices(await res.json()) : null;
  })().catch(() => null);
  const got = await Promise.race([asked, late]);
  clearTimeout(timer);
  return got ?? P;
}
