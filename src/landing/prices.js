// The price table on /build-your-culture, read from the bundles themselves. These are the list prices;
// a change saved in Admin isn't read here, because the page has no database client.
import { ANNUAL_EXTRAS, BUNDLES, DEFAULT_BUNDLE_PRICES } from '../../supabase/functions/_shared/bundles.js';
import { includedIn, sizeChoices, sizePrice } from '../lib/sizes.js';

const P = DEFAULT_BUNDLE_PRICES;
const usd = (n) => `$${n.toLocaleString('en-US')}`;

export const sizes = sizeChoices(P);
export const terms = [{ id: 'monthly', label: 'Monthly' }, { id: 'yearly', label: 'Annual, 2 months free' }];

export const rows = (size, cycle) => BUNDLES.map((b) => {
  const { total, extra } = sizePrice(P, b.id, cycle, size);
  const more = size === 'over' ? `, plus ${usd(extra)} a person past ${includedIn(P)}` : '';
  return { name: b.name, price: `${usd(total)} a ${cycle === 'yearly' ? 'year' : 'month'}${more}`, adds: b.adds.join('. ') };
});

export const note = `Each plan includes the ones before it. Any annual plan, and Complete, includes ${ANNUAL_EXTRAS}.`;
