// What /pricing shows, read from the bundles themselves. These are the list prices; a change saved in Admin isn't
// read here, because the page has no database client.
import { ANNUAL_EXTRAS, BUNDLES, DEFAULT_BUNDLE_PRICES, SMALL_SIZE } from '../../supabase/functions/_shared/bundles.js';

const P = DEFAULT_BUNDLE_PRICES;
const money = (n) => `$${n.toLocaleString('en-US')}`;

export const sizeLabels = { small: `Up to ${SMALL_SIZE}`, large: `Up to ${P.included}`, over: `More than ${P.included}` };
export const lede = `One price for the whole team, up to ${P.included} people. Every plan includes Miles, your AI culture coach.`;
export const yearlyNote = `Every annual plan includes ${ANNUAL_EXTRAS.replace('Build your culture, ', '')}.`;

/** The four plans for a size (small, large or over) and a billing cycle (monthly or yearly). */
export function plans(size, cycle) {
  const people = size === 'small' ? 'small' : 'large';
  const past = size === 'over' ? `, plus ${money(cycle === 'yearly' ? P.extra_yearly : P.extra_monthly)} a person past ${P.included}` : '';
  return BUNDLES.map((b, i) => ({
    id: b.id,
    name: b.name,
    price: money(P[b.id][`${people}_${cycle}`]),
    per: `${cycle === 'yearly' ? 'a year' : 'a month'}${past}`,
    bullets: [...(i ? [`Everything in ${BUNDLES[i - 1].name}`] : []), ...b.adds],
    href: `/start?plan=${b.id}&people=${people}&billing=${cycle}`
  }));
}
