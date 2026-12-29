/**
 * The four bundles (R11.18): what each adds, what it costs and how a change
 * between them behaves. The database (2027-01-31-r11.18-bundles.sql) enforces
 * the same rules; if one changes, change both.
 */

export const BUNDLES = [
  { id: 'practice', rank: 1, name: 'Essentials',
    adds: ['Behavior of the week, commitments, and recognition', 'Stories, awards, highlights, and tracking', 'Practice culture rituals', 'Run It Here: sessions on one screen'] },
  { id: 'rhythm', rank: 2, name: 'Practice', adds: ['Running interactive meetings, live or async', 'Standup', 'One-to-ones', 'Thinking time'] },
  { id: 'execute', rank: 3, name: 'Execute',
    adds: ['Rocks, measures, issues, and decisions', 'Leadership Team Meeting', 'Quarterly Strategy Refresh'] },
  { id: 'complete', rank: 4, name: 'Complete',
    adds: ['Brainstorm and Councils', 'Three-year context', 'Same Page Meeting', 'Annual Strategy Refresh', 'Launch your culture and the annual culture review'] }
];
export const BUNDLE = Object.fromEntries(BUNDLES.map((b) => [b.id, b]));
export const ANNUAL_EXTRAS = 'Build your culture, Launch your culture, and the annual culture review';

export const MILES_PACKS = [5, 10, 25];
export const SMALL_SIZE = 9;

export const DEFAULT_BUNDLE_PRICES = {
  practice: { small_monthly: 15, large_monthly: 49, small_yearly: 150, large_yearly: 490 },
  rhythm: { small_monthly: 29, large_monthly: 99, small_yearly: 290, large_yearly: 990 },
  execute: { small_monthly: 69, large_monthly: 199, small_yearly: 690, large_yearly: 1990 },
  complete: { small_monthly: 99, large_monthly: 299, small_yearly: 990, large_yearly: 2990 },
  extra_monthly: 1.5, extra_yearly: 15, included: 75, credit_multiplier: 2, miles_large_multiplier: 2
};

/** Layers of prices, later ones winning, key by key inside a bundle. */
export function mergePrices(...layers) {
  const out = {};
  for (const layer of layers) {
    for (const [k, v] of Object.entries(layer ?? {})) {
      out[k] = v && typeof v === 'object' ? { ...(out[k] ?? {}), ...v } : v;
    }
  }
  return out;
}

/** What `people` cost on a bundle for a term: the size's price, and each person past the included. */
export function priceParts(prices, bundle, cycle, people) {
  const size = people <= SMALL_SIZE ? 'small' : 'large';
  const base = Number(prices?.[bundle]?.[`${size}_${cycle}`] ?? 0);
  const included = Math.max(Number(prices?.included ?? 75), SMALL_SIZE);
  const extraCount = Math.max(0, people - included);
  const extra = Number(prices?.[`extra_${cycle}`] ?? 0);
  return { size, base, extraCount, extra, total: base + extraCount * extra };
}
export const priceAt = (prices, bundle, cycle, people) => priceParts(prices, bundle, cycle, people).total;

/** When a change applies: now, or at the end of what was paid for. */
export function changeKind(current, next) {
  const was = BUNDLE[current.bundle]?.rank ?? 4;       // a legacy plan has everything
  const to = BUNDLE[next.bundle].rank;
  if (current.bundle === next.bundle && current.cycle === next.cycle) return 'same';
  if (to < was || (current.cycle === 'yearly' && next.cycle === 'monthly')) return 'period_end';
  return 'now';
}

/** What a move turns off, for the confirmation. */
export function turnsOff(current, next) {
  const was = BUNDLE[current.bundle]?.rank ?? 4;
  const to = BUNDLE[next.bundle].rank;
  const out = BUNDLES.filter((b) => b.rank > to && b.rank <= was).flatMap((b) => b.adds);
  if (current.cycle === 'yearly' && next.cycle === 'monthly' && to < 4) out.push(`What comes with a year: ${ANNUAL_EXTRAS}`);
  return out;
}
