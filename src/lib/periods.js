/**
 * Periods (quarter, year, 3-year), weeks, and the measure scale.
 *
 * Dates are 'YYYY-MM-DD' strings throughout, worked in UTC so a time zone
 * never moves a day. Quarters and years follow the org's fiscal_year_start;
 * 3-year periods run from its three_year_start. Weeks end on Friday.
 */

export const KINDS = ['quarter', 'year', 'three_year'];
export const KIND_LABEL = { quarter: 'Quarter', year: 'Year', three_year: '3-year' };
const MONTHS = { quarter: 3, year: 12, three_year: 36 };

const toD = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const toS = (d) => d.toISOString().slice(0, 10);
const addMonths = (s, n) => { const d = toD(s); return toS(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1))); };
export const addDays = (s, n) => { const d = toD(s); d.setUTCDate(d.getUTCDate() + n); return toS(d); };

export const todayISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' });

const fyOf = (org) => Number(org?.fiscal_year_start) || 1;

function startOf(kind, date, org) {
  const d = toD(date);
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const fy = fyOf(org) - 1;
  if (kind === 'quarter') {
    const off = (((m - fy) % 3) + 3) % 3;
    return toS(new Date(Date.UTC(y, m - off, 1)));
  }
  if (kind === 'year') return toS(new Date(Date.UTC(m >= fy ? y : y - 1, fy, 1)));
  const anchor = org?.three_year_start || toS(new Date(Date.UTC(2026, fy, 1)));
  const a = toD(anchor);
  const months = (y - a.getUTCFullYear()) * 12 + (m - a.getUTCMonth());
  return addMonths(anchor, Math.floor(months / 36) * 36);
}

/** The period of this kind that holds the date. */
export function periodOf(kind, date, org) {
  const start = startOf(kind, date, org);
  return describe(kind, start, org);
}

export function describe(kind, start, org) {
  const end = addDays(addMonths(start, MONTHS[kind]), -1);
  const fy = fyOf(org);
  const sy = Number(start.slice(0, 4)), ey = Number(end.slice(0, 4));
  let label;
  if (kind === 'quarter') {
    const qn = Math.floor(((((Number(start.slice(5, 7)) - fy) % 12) + 12) % 12) / 3) + 1;
    const fyEnd = Number(addDays(addMonths(startOf('year', start, org), 12), -1).slice(0, 4));
    label = fy === 1 ? `Q${qn} ${sy}` : `Q${qn} FY${String(fyEnd).slice(-2)}`;
  } else if (kind === 'year') {
    label = fy === 1 ? String(sy) : `FY${ey}`;
  } else {
    label = `${sy}–${ey}`;
  }
  return { kind, start, end, label, short: kind === 'quarter' ? label.replace(/ (\d\d)(\d\d)$/, " '$2") : label };
}

export const shift = (p, n, org) => describe(p.kind, addMonths(p.start, MONTHS[p.kind] * n), org);

/** The periods of `kind` that make up `p`, newest first: quarters of a year, years of a 3-year. */
export function parts(p, org) {
  const kind = p.kind === 'three_year' ? 'year' : 'quarter';
  const out = [];
  for (let s = p.start; s <= p.end; s = addMonths(s, MONTHS[kind])) out.push(describe(kind, s, org));
  return out.reverse();
}

/** Week-ending Fridays inside the period, newest first. */
export function weeksIn(p) {
  const out = [];
  const d = toD(p.start);
  d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7));
  for (let s = toS(d); s <= p.end; s = addDays(s, 7)) out.push(s);
  return out.reverse();
}

/** The Friday that ends the week holding the date. */
export function weekEnding(date) {
  const d = toD(date);
  d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7));
  return toS(d);
}

export const fmtWeek = (s) => `${s.slice(5, 7)}/${s.slice(8, 10)}`;

/* ------------------------------------------------------------ the scale */

export const ZONES = {
  unacceptable: { label: 'Unacceptable', tone: 'bad' },
  satisfactory: { label: 'Satisfactory', tone: 'warn' },
  good: { label: 'Good', tone: 'good' },
  outstanding: { label: 'Outstanding', tone: 'best' }
};

const num = (x) => (x === null || x === undefined || x === '' ? null : Number(x));

/**
 * 0 to 10: threshold scores 3.33, target 6.67, stretch 10. Below threshold it
 * scales toward zero; above stretch it keeps climbing at the target-to-stretch
 * slope. Lower-is-better measures mirror, so every measure reads on one scale.
 */
export function score(value, g, direction = 'up') {
  const v = num(value), t = num(g?.threshold), m = num(g?.target), s = num(g?.stretch);
  if (v === null || t === null || m === null || s === null) return null;
  const down = direction === 'down';
  const [V, T, M, S] = down ? [-v, -t, -m, -s] : [v, t, m, s];
  if (!(T < M && M < S)) return null;
  let r;
  if (V < T) r = down ? (v > 0 ? (10 / 3) * (t / v) : 0) : (t > 0 ? (10 / 3) * (v / t) : 0);
  else if (V < M) r = 10 / 3 + (10 / 3) * (V - T) / (M - T);
  else if (V < S) r = 20 / 3 + (10 / 3) * (V - M) / (S - M);
  else r = 10 + (10 / 3) * (V - S) / (S - M);
  return Math.max(0, Math.round(r * 10) / 10);
}

export function zone(value, g, direction = 'up') {
  const v = num(value), t = num(g?.threshold), m = num(g?.target), s = num(g?.stretch);
  if (v === null || t === null || m === null || s === null) return null;
  const better = (a, b) => (direction === 'down' ? a <= b : a >= b);
  if (better(v, s)) return 'outstanding';
  if (better(v, m)) return 'good';
  if (better(v, t)) return 'satisfactory';
  return 'unacceptable';
}

/** Bands that make sense: threshold, target, stretch in the direction that is better. */
export function bandsValid(g, direction = 'up') {
  const t = num(g?.threshold), m = num(g?.target), s = num(g?.stretch);
  if (t === null || m === null || s === null) return false;
  return direction === 'down' ? t > m && m > s : t < m && m < s;
}

/** The latest weekly value inside a period, with its date. */
export function closeValue(values, p) {
  let best = null;
  for (const v of values ?? []) {
    if (v.week_ending >= p.start && v.week_ending <= p.end && (!best || v.week_ending > best.week_ending)) best = v;
  }
  return best;
}

export function trend(now, prior, direction = 'up') {
  const a = num(now), b = num(prior);
  if (a === null || b === null || a === b) return a === null || b === null ? null : 'flat';
  return (direction === 'down' ? a < b : a > b) ? 'improving' : 'declining';
}

export const fmtNum = (x) => {
  const v = num(x);
  if (v === null) return '';
  return Math.abs(v) >= 1000 ? v.toLocaleString() : String(Math.round(v * 100) / 100);
};

/* ------------------------------------------------------------ rock codes */

export const CODES = {
  G: { label: 'On sched', tone: 'good' },
  Y: { label: 'At risk', tone: 'warn' },
  R: { label: 'Blocked', tone: 'bad' },
  C: { label: 'Complete', tone: 'done' },
  D: { label: 'Dropped', tone: 'muted' }
};
export const CODE_ORDER = ['G', 'Y', 'R', 'C', 'D'];

/**
 * An initiative's status, from the rocks under it this quarter. Any R is off
 * track; any Y, or a rock with no weekly report yet, is at risk; otherwise on
 * track. Rocks all complete for the quarter are still on track: Complete is
 * only for an initiative closed as done. Dropped rocks don't count.
 */
const codeOf = (r) => r.status_code ?? (r.state === 'done' ? 'C' : null);
export function initiativeStatus(rocks) {
  const codes = rocks.map(codeOf).filter((c) => c !== 'D');
  if (!codes.length) return 'none';
  if (codes.includes('R')) return 'off';
  if (codes.includes('Y') || codes.includes(null)) return 'risk';
  return 'on';
}
/** Every rock (not dropped) is complete: a close can suggest closing the initiative as done. */
export const allComplete = (rocks) => { const c = rocks.map(codeOf).filter((x) => x !== 'D'); return c.length > 0 && c.every((x) => x === 'C'); };
export const INIT_STATUS = {
  none: { label: 'No rocks', tone: 'muted' }, off: { label: 'Off track', tone: 'bad' },
  risk: { label: 'At risk', tone: 'warn' }, on: { label: 'On track', tone: 'good' }, done: { label: 'Complete', tone: 'done' }
};
