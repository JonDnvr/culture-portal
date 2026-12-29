/**
 * The People and Billing choices on the four bundles, in Plan and billing and on
 * /pricing: up to 9, up to the included number, or more. A choice only previews a price; what is paid follows the real number.
 */
import { SMALL_SIZE, priceParts } from '../../supabase/functions/_shared/bundles.js';

export const includedIn = (prices) => Math.max(Number(prices?.included ?? 75), SMALL_SIZE);

/** The two ways to pay, as both sets of Billing buttons name them. */
export const TERMS = [{ id: 'monthly', label: 'Monthly' }, { id: 'yearly', label: 'Annual, 2 months free' }];

/** How a plan's billing reads in a sentence. The stored value stays `yearly`. */
export const billed = (cycle) => (cycle === 'yearly' ? 'annually' : cycle);

/** The size that fits this many people. */
export const sizeFor = (prices, people) => (people <= SMALL_SIZE ? 'small' : people <= includedIn(prices) ? 'large' : 'over');

/** The three choices; one too small for the people there are is disabled. */
export function sizeChoices(prices, people = 0) {
  const included = includedIn(prices);
  return [
    { id: 'small', label: `Up to ${SMALL_SIZE} people`, short: `Up to ${SMALL_SIZE}`, disabled: people > SMALL_SIZE },
    { id: 'large', label: `Up to ${included}`, short: `Up to ${included}`, disabled: people > included },
    { id: 'over', label: `More than ${included}`, short: `More than ${included}`, disabled: false }
  ];
}

/**
 * A bundle's price at a chosen size. `over` with more than the included people
 * counts each of them; otherwise it is the included price, and `extra` is what
 * each person past it adds.
 */
export function sizePrice(prices, bundle, cycle, size, people = 0) {
  const included = includedIn(prices);
  const count = size === 'small' ? SMALL_SIZE : size === 'large' ? included : Math.max(people, included);
  return priceParts(prices, bundle, cycle, count);
}

const persons = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** Why some sizes can't be chosen, or null when all can. */
export function disabledNote(prices, people) {
  const off = sizeChoices(prices, people).filter((c) => c.disabled).map((c) => c.short);
  if (!off.length) return null;
  return `You have ${persons(people)}, so ${off.join(' and ')} ${off.length === 1 ? 'doesn’t' : 'don’t'} apply.`;
}

/** Said when the chosen size is larger than the real one, so it can't read as a change in the charge. */
export function previewNote(prices, people, size) {
  const choices = sizeChoices(prices, people);
  const at = (id) => choices.findIndex((c) => c.id === id);
  const fit = sizeFor(prices, people);
  if (at(size) <= at(fit)) return null;
  const past = size === 'large' ? SMALL_SIZE : includedIn(prices);
  return `You have ${persons(people)}, so you’d pay the ${choices[at(fit)].short} price now. This is the price once you pass ${past}.`;
}

/** Dollars as people read them: "$49", "$1.50", "$1,990". Never "$1.5". */
export const dollars = (n) =>
  `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** A price as an input box shows it: 1.50, not 1.5. Anything finer than cents is left as it is. */
export const boxed = (n) => {
  const x = Number(n);
  return n === null || n === undefined || n === '' || Number.isInteger(x) || Math.round(x * 100) / 100 !== x ? n : x.toFixed(2);
};

/** The bullet of a plan when the team is over the included size. */
export const pastLine = (offer, extra, cycle) =>
  `${dollars(extra)}/${cycle === 'yearly' ? 'yr' : 'mo'} per user after ${offer.included}`;
