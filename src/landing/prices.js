// What /pricing shows, read from the bundles themselves. These are the list prices; a change saved in Admin isn't
// read here, because the page has no database client.
import { ANNUAL_EXTRAS, BUNDLES, DEFAULT_BUNDLE_PRICES } from '../../supabase/functions/_shared/bundles.js';
import { TERMS, sizeChoices, sizePrice } from '../lib/sizes.js';

const P = DEFAULT_BUNDLE_PRICES;
const money = (n) => `$${n.toLocaleString('en-US')}`;

export const sizeLabels = Object.fromEntries(sizeChoices(P).map((c) => [c.id, c.short]));
export const termLabels = Object.fromEntries(TERMS.map((t) => [t.id, t.label]));
export const lede = `One price for the whole team, up to ${P.included} people. Every plan includes Miles, your AI culture coach.`;
export const yearlyNote = `Every annual plan includes ${ANNUAL_EXTRAS.replace('Build your culture, ', '')}.`;

/** The four plans for a size (small, large or over) and a billing cycle (monthly or yearly). */
export function plans(size, cycle) {
  const people = size === 'small' ? 'small' : 'large';
  return BUNDLES.map((b, i) => {
    const { total, extra } = sizePrice(P, b.id, cycle, size);
    const past = size === 'over' ? `, plus ${money(extra)} a person past ${P.included}` : '';
    return {
    id: b.id,
    name: b.name,
    price: money(total),
    per: `${cycle === 'yearly' ? 'a year' : 'a month'}${past}`,
    bullets: [...(i ? [`Everything in ${BUNDLES[i - 1].name}`] : []), ...b.adds],
    href: `/start?plan=${b.id}&people=${people}&billing=${cycle}`
    };
  });
}
