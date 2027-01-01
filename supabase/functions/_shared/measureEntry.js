/**
 * R11.32: a weekly number stated to Miles. The number as the person wrote it,
 * turned into the plain number in the measure's unit; and the week it goes to.
 * Nothing is guessed: what can't be read for certain is a question back.
 */
import { weekPeriod } from './weekPeriod.js';

const SCALE = { k: 1e3, thousand: 1e3, thousands: 1e3, m: 1e6, mm: 1e6, million: 1e6, millions: 1e6, b: 1e9, billion: 1e9, billions: 1e9 };
const MONEY = /\$|\b(usd|dollars?|revenue|cash|sales)\b/i;

/** The scale a unit is counted in: "$K" and "thousands" are 1000; "min" and "m" (metres) are none. */
const unitScale = (unit) => {
  const u = unit.trim();
  const word = /\b(thousands?|millions?|billions?)\b/i.exec(u);
  if (word) return SCALE[word[1].toLowerCase()];
  const short = /^(?:\$|usd)\s*(k|mm|m|b)$/i.exec(u) ?? /^(k)$/i.exec(u) ?? /^(M|MM)\s*\$$/.exec(u);
  return short ? SCALE[short[1].toLowerCase()] : 1;
};

export function measureNumber(said, unit = '') {
  const text = String(said ?? '').trim();
  const ask = (why) => { throw new Error(`${why} Ask for the number; don't guess it.`); };
  const m = /^([-−])?\s*(\$)?\s*([-−])?(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?\s*(k|mm|m|b|thousand|million|billion)?\s*(%)?$/i.exec(text);
  if (!m || (!m[4] && !m[5])) ask(`“${text}” isn't one plain number.`);
  const [, minus, dollar, minus2, whole = '', cents = '', suffix, percent] = m;
  const u = String(unit ?? '').trim();
  if (percent && u && !/%|percent|pct/i.test(u)) ask(`“${text}” is a percent, and this measure counts ${u}.`);
  if (dollar && u && !MONEY.test(u) && unitScale(u) === 1) ask(`“${text}” is money, and this measure counts ${u}.`);
  const value = Number(`${whole.replaceAll(',', '')}${cents}`) * (minus || minus2 ? -1 : 1);
  if (!suffix) return value;
  const s = suffix.toLowerCase();
  // "12m" may be minutes, metres or millions; only money or a scaled unit settles it.
  if ((s === 'm' || s === 'b') && !dollar && !MONEY.test(u) && unitScale(u) === 1) ask(`In “${text}” it isn't clear what “${suffix}” means.`);
  return Number((value * SCALE[s] / unitScale(u)).toPrecision(12));
}

/** A quarter's name as the portal gives it: its own, or "Q4 2026" / "Q2 FY27". */
export function quarterName(v, fiscalYearStart = 1) {
  if (v.name) return v.name;
  const fy = Number(fiscalYearStart) || 1;
  const y = Number(v.fiscal_start.slice(0, 4)), month = Number(v.fiscal_start.slice(5, 7));
  const q = Math.floor(((month - fy + 12) % 12) / 3) + 1;
  if (fy === 1) return `Q${q} ${y}`;
  return `Q${q} FY${String(month >= fy ? y + 1 : y).slice(-2)}`;
}

/**
 * The quarter a week's number goes to, or why it can't be entered. `versions`
 * are the measures quarters, `thisWeek` the current week-ending Friday.
 */
export function measureWeek(measure, week, versions, thisWeek) {
  const no = (why) => { throw new Error(why); };
  if (week > thisWeek) no(`The week ending ${week} hasn't come yet.`);
  if (!(versions ?? []).length) return null;
  const { version, editable } = weekPeriod(versions, week);
  if (!version) no(`No period holds the week ending ${week}: it is before the first one on the Measures screen.`);
  if (!editable) no(`The period holding the week ending ${week} is archived. Restoring it on the Measures screen opens its weeks again.`);
  if (measure.active === false && version.status !== 'closed') no(`${measure.name} is archived, so it takes numbers only for weeks of a closed period.`);
  return version;
}
