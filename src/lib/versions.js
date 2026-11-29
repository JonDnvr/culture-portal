/**
 * Period versions (R8.4). Rocks and measures each run one version at a time
 * per horizon: the closed ones, then one current, then at most one ahead for
 * planning. A version can close on any date; the close date sets its end and
 * the fiscal period it counts as.
 */
import { describe, periodOf, shift, addDays, todayISO, weeksIn, weekEnding, closeValue } from './periods.js';

const ORDER = { closed: 0, current: 1, ahead: 2 };

/** One scope and horizon's versions, oldest first: closed, current, ahead. */
export function versionsOf(data, scope, kind) {
  return (data.versions ?? [])
    .filter((v) => v.scope === scope && v.kind === kind)
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || String(a.starts_on).localeCompare(String(b.starts_on))
      || String(a.closed_at).localeCompare(String(b.closed_at)));
}

export const currentOf = (data, scope, kind) => versionsOf(data, scope, kind).find((v) => v.status === 'current') ?? null;

/** The fiscal period a version counts as. */
export const fiscalOf = (v, org) => describe(v.kind, v.fiscal_start, org);

/**
 * Its name: the one given, or the fiscal label. Two closes that count as the
 * same fiscal period, neither renamed, read "Q4 2026" and "Q4 2026 (2)".
 */
export function versionName(v, org, all = []) {
  if (!v) return '';
  if (v.name) return v.name;
  const label = fiscalOf(v, org).label;
  if (v.status !== 'closed') return label;
  const twins = all.filter((x) => x.status === 'closed' && !x.name && x.kind === v.kind && x.scope === v.scope && x.fiscal_start === v.fiscal_start)
    .sort((a, b) => String(a.closed_at).localeCompare(String(b.closed_at)));
  const n = twins.findIndex((x) => x.id === v.id);
  return n > 0 ? `${label} (${n + 1})` : label;
}

/**
 * The dates a version covers: a closed one, start to its close date; the
 * current one, start to today; one ahead, its planned fiscal period.
 */
export function windowOf(v, org) {
  const f = fiscalOf(v, org);
  if (v.status === 'closed') return { kind: v.kind, start: v.starts_on, end: v.ends_on };
  if (v.status === 'ahead') return { kind: v.kind, start: v.starts_on, end: f.end };
  return { kind: v.kind, start: v.starts_on, end: todayISO() > f.end ? todayISO() : f.end };
}

/** Week-ending Fridays in a version that can hold a value or code, newest first. */
export function versionWeeks(v, org) {
  if (v.status === 'ahead') return [];
  const w = windowOf(v, org);
  const last = v.status === 'closed' ? w.end : weekEnding(todayISO());
  return weeksIn({ start: w.start, end: last > w.end ? w.end : last }).filter((x) => x <= last);
}

/** The planned end has passed: suggest a close, don't require one. */
export const overdue = (v, org) => v?.status === 'current' && fiscalOf(v, org).end < todayISO();

/** The version closed just before this one, for the prior column and the trend. */
export function priorOf(data, v) {
  if (!v) return null;
  const closed = versionsOf(data, v.scope, v.kind).filter((x) => x.status === 'closed' && x.id !== v.id
    && (v.status !== 'closed' || String(x.ends_on) < String(v.ends_on) || (x.ends_on === v.ends_on && String(x.closed_at) < String(v.closed_at))));
  return closed[closed.length - 1] ?? null;
}

/**
 * The fiscal period a close date counts as, by default: the one holding the
 * date, unless the date is early in a period (a late close of the last one).
 */
export function fiscalForClose(kind, closeDate, org) {
  const grace = { quarter: 30, year: 90, three_year: 180 }[kind];
  return periodOf(kind, addDays(closeDate, -grace), org);
}

/**
 * The trailing closes of a smaller horizon for a Year or 3-year view: the
 * last n fiscal quarters (or years), newest first, each with the close that
 * counts as it (the most recently closed when there are two), or none.
 */
export function trailingCloses(data, scope, v, n, org) {
  const sub = v.kind === 'three_year' ? 'year' : 'quarter';
  const anchor = v.status === 'closed'
    ? fiscalOf(v, org).end
    : addDays((currentOf(data, scope, sub) ?? { fiscal_start: todayISO() }).fiscal_start, -1);
  let p = periodOf(sub, anchor, org);
  const out = [];
  const all = versionsOf(data, scope, sub);
  for (let i = 0; i < n; i += 1) {
    const closes = all.filter((x) => x.status === 'closed' && x.fiscal_start === p.start)
      .sort((a, b) => String(b.closed_at).localeCompare(String(a.closed_at)));
    out.push({ period: p, version: closes[0] ?? null, label: closes[0] ? versionName(closes[0], org, all) : p.short });
    p = shift(p, -1, org);
  }
  return out;
}

/** A measure's latest number in a version: its final value once closed. */
export function latestIn(v, measureId, values, org) {
  if (!v) return null;
  if (v.status === 'closed') {
    const f = v.final?.measures?.[measureId];
    return f && f.value !== null && f.value !== undefined && f.value !== '' ? { value: Number(f.value), week_ending: v.ends_on, final: true } : null;
  }
  if (v.status === 'ahead') return null;
  return closeValue(values, windowOf(v, org));
}
