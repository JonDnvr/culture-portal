// The price table on /build-your-culture, read from the bundles themselves. These are the list prices;
// a change saved in Admin isn't read here, because the page has no database client.
import { ANNUAL_EXTRAS, BUNDLES, DEFAULT_BUNDLE_PRICES, SMALL_SIZE } from '../../supabase/functions/_shared/bundles.js';

const P = DEFAULT_BUNDLE_PRICES;

export const heads = { small: `Up to ${SMALL_SIZE} people`, large: `Up to ${P.included}` };
export const rows = () => BUNDLES.map((b) => ({ name: b.name, small: `$${P[b.id].small_monthly}`, large: `$${P[b.id].large_monthly}`, adds: b.adds.join('. ') }));
export const note = `Each plan includes the ones before it. A year costs ten months. Any annual plan, and Complete, includes ${ANNUAL_EXTRAS}. Past ${P.included} people, $${P.extra_monthly} a person each month.`;
