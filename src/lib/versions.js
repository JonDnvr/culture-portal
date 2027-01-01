/**
 * Period versions (R8.4). Rocks and measures each run one version at a time
 * per horizon: the closed ones, then one current, then at most one ahead for
 * planning. A version can close on any date; the close date sets its end and
 * the fiscal period it counts as.
 */
import { describe, todayISO, weeksIn, weekEnding, closeValue } from './periods.js';
import { fmtDay } from './dates.js';
import { weekPeriod, weekEditable, codeHome } from '../../supabase/functions/_shared/weekPeriod.js';

export { weekPeriod, weekEditable, codeHome };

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

const fmtClose = fmtDay;

/**
 * Its name: the one given, or the fiscal label it started as. A closed
 * version carries its close date, since closes need not follow the fiscal
 * cycle: "Q4 2026 · Nov 28, 26".
 */
export function versionName(v, org, _all, { withDate = true } = {}) {
  if (!v) return '';
  const base = v.name || fiscalOf(v, org).label;
  return v.status === 'closed' && withDate ? `${base} · ${fmtClose(v.ends_on)}` : base;
}

/**
 * The dates a version covers: a closed one, start to its close date; the
 * current one, start to today; one ahead, its planned fiscal period.
 */
export function windowOf(v, org) {
  const f = fiscalOf(v, org);
  if (v.status === 'closed') return { kind: v.kind, start: v.starts_on, end: v.ends_on };
  if (v.status === 'ahead') return { kind: v.kind, start: v.starts_on, end: f.end };
  // A close can be dated ahead, so the current period may not have started (R11.31).
  return { kind: v.kind, start: v.starts_on, end: [f.end, todayISO(), v.starts_on].sort()[2] };
}

/** Week-ending Fridays in a version that can hold a value or code, newest first. */
export function versionWeeks(v, org) {
  if (v.status === 'ahead') return [];
  const w = windowOf(v, org);
  // A period closed with a date still ahead shows no weeks that haven't come.
  const now = weekEnding(todayISO());
  const last = v.status === 'closed' && w.end < now ? w.end : now;
  return weeksIn({ start: w.start, end: last > w.end ? w.end : last }).filter((x) => x <= last);
}

/** The planned end has passed: suggest a close, don't require one. */
/** What a screen holds before its period data loads. */
export const EMPTY_DATA = { goals: [], values: [], weeks: [], versions: [] };

export const overdue = (v, org) => v?.status === 'current' && !startsLater(v) && fiscalOf(v, org).end < todayISO();

/** Current, but its first day is still ahead (R11.31). */
export const startsLater = (v) => v?.status === 'current' && v.starts_on > todayISO();

/** This week, when it belongs to this closed period: what a review of it asks about. */
export const enterWeek = (v) => (v?.status === 'closed' && weekEditable(v, weekEnding(todayISO())) ? weekEnding(todayISO()) : null);

const monthDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

/**
 * What a current period says before its first week: which closed period this
 * week belongs to (and that period, to open), or else when its own weeks begin.
 */
export function beforeWeeks(data, v, org) {
  const text = noWeeksNote(v, org);
  if (!text) return null;
  const open = versionsOf(data, v.scope, v.kind).find((x) => enterWeek(x)) ?? null;
  if (!open) return { open: null, text };
  const last = weekEnding(new Date(Date.parse(`${open.ends_on}T12:00:00Z`) - 6 * 864e5).toISOString().slice(0, 10));
  return { open, text: `Weeks through ${monthDay(last)} are still open in ${versionName(open, org, null, { withDate: false })}.` };
}

/** What a closed quarter says about its weekly entry. */
export function closedNote(data, v, org) {
  const what = v.scope === 'measures' ? 'numbers' : 'codes';
  const locked = `Final ${v.scope === 'measures' ? 'values' : 'statuses'} are locked.`;
  if (v.archived) return `${locked} This period is archived: restore it to edit its weekly ${what}.`;
  const after = new Date(Date.parse(`${v.ends_on}T12:00:00Z`) + 7 * 864e5).toISOString().slice(0, 10);
  const next = weekPeriod(versionsOf(data, v.scope, v.kind), after).version;
  return `${locked} Weekly ${what} through ${fmtDay(v.ends_on)} can still be edited in this period${next && next.id !== v.id ? `; later weeks belong to ${versionName(next, org, null, { withDate: false })}` : ''}.`;
}

/** What a list of weeks says before the first one begins. */
export const noWeeksNote = (v, org) => (startsLater(v) && !versionWeeks(v, org).length
  ? `No weekly columns yet. This period starts ${fmtDay(v.starts_on)}.` : '');

/** The version closed just before this one, for the prior column and the trend. Archived ones are skipped. */
export function priorOf(data, v) {
  if (!v) return null;
  const closed = versionsOf(data, v.scope, v.kind).filter((x) => x.status === 'closed' && !x.archived && x.id !== v.id
    && (v.status !== 'closed' || String(x.ends_on) < String(v.ends_on) || (x.ends_on === v.ends_on && String(x.closed_at) < String(v.closed_at))));
  return closed[closed.length - 1] ?? null;
}

/**
 * The trailing closes of a smaller horizon for a Year or 3-year view: the
 * last n closed quarters (or years), newest first, in the order they closed.
 * Closes need not follow the fiscal cycle and two can fall in one period;
 * each shows with its close date. Archived ones are left out. For a closed
 * Year or 3-year version, only closes up to its own close date count.
 */
export function trailingCloses(data, scope, v, n, org) {
  const sub = v.kind === 'three_year' ? 'year' : 'quarter';
  return versionsOf(data, scope, sub)
    .filter((x) => x.status === 'closed' && !x.archived && (v.status !== 'closed' || String(x.ends_on) <= String(v.ends_on)))
    .sort((a, b) => String(b.ends_on).localeCompare(String(a.ends_on)) || String(b.closed_at).localeCompare(String(a.closed_at)))
    .slice(0, n)
    .map((x) => ({ key: x.id, version: x, label: versionName(x, org, null, { withDate: false }), date: fmtClose(x.ends_on) }));
}

/** A measure's latest number in a version: its final value once closed. */
/**
 * The two numbers a trend arrow compares: the newest number in the version and
 * the one before it, which may be an earlier week of the same version or the
 * newest number before it started. Null when there are fewer than two.
 */
export function trendPair(v, measureId, values, org) {
  if (!v) return null;
  const w = windowOf(v, org);
  const xs = values.filter((x) => x.measure_id === measureId && x.value !== null && x.value !== '' && x.week_ending <= w.end)
    .sort((a, b) => b.week_ending.localeCompare(a.week_ending));
  const now = latestIn(v, measureId, values, org);
  if (!now) return null;
  const before = xs.find((x) => x.week_ending < now.week_ending);
  return before ? { now: Number(now.value), before: Number(before.value) } : null;
}

export function latestIn(v, measureId, values, org) {
  if (!v) return null;
  if (v.status === 'closed') {
    const f = v.final?.measures?.[measureId];
    return f && f.value !== null && f.value !== undefined && f.value !== '' ? { value: Number(f.value), week_ending: v.ends_on, final: true } : null;
  }
  if (v.status === 'ahead') return null;
  return closeValue(values, windowOf(v, org));
}
