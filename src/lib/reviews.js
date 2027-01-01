/**
 * The arithmetic of the goal, rock and theme reviews (R12.0): which period a
 * review opens on, the final each measure starts from, where it stands on its
 * bands, what happens to a rock at a close, and what still sits under a theme.
 * No screens and no server calls, so it can be tested on its own.
 */
import { score, zone, bandsValid, addDays } from './periods.js';
import { versionsOf, fiscalOf, latestIn } from './versions.js';
import { isOpen, unscored } from './itemCore.js';

/** A close counts as "just closed" for six weeks. */
const RECENT_DAYS = 42;

const has = (x) => x !== null && x !== undefined && x !== '';
const newestClose = (a, b) => String(b.ends_on).localeCompare(String(a.ends_on)) || String(b.closed_at).localeCompare(String(a.closed_at));

/* ------------------------------------------------------------ combined rocks */

/** A rock that was combined into another (R11.9.1): it isn't carried, counted or closed again. */
export const combinedAway = (i) => !!(i?.archived && i.combined_into);
/** Can this rock be combined with another? Open, published and not private. */
export const canCombine = (r) => r.kind === 'rock' && isOpen(r) && !r.is_draft && r.level !== 'private';
/** Will combining show `other` to people who can't see it now? True unless everyone already does, or both are seen by the same people. */
export const widerView = (keep, other) => other.level !== 'org' && (keep.level !== other.level || keep.team_id !== other.team_id);
/** Both rocks' "done means", each on its own line. */
export const combinedDone = (a, b) => [a, b].map((x) => String(x?.done_means ?? '').trim()).filter(Boolean).join('\n');
/** The rock still being worked for one that carried: its copy, or what the copy was combined into. */
export function workedRock(items, rock) {
  const copy = (items ?? []).find((x) => x.carried_from === rock.id);
  if (!copy) return rock;
  const now = combinedAway(copy) ? (items ?? []).find((x) => x.id === copy.combined_into) : copy;
  return now && !now.archived ? now : rock;
}

/* ------------------------------------------------------------ periods */

/** What a review can show: the current period, then the closed ones, newest first. */
export function reviewable(data, scope, kind) {
  const all = versionsOf(data, scope, kind);
  return [...all.filter((v) => v.status === 'current'), ...all.filter((v) => v.status === 'closed' && !v.archived).sort(newestClose)];
}

/** Opens on the period just closed, otherwise the one under way (or ended and waiting for a close). */
export function defaultPeriod(list, today) {
  const cutoff = addDays(today, -RECENT_DAYS);
  const recent = list.filter((v) => v.status === 'closed' && v.ends_on >= cutoff).sort(newestClose)[0];
  return recent ?? list.find((v) => v.status === 'current') ?? list[0] ?? null;
}

/** The period after this one: the one planned ahead, or for a closed period whatever followed it. */
export function nextOf(data, v) {
  if (!v) return null;
  const all = versionsOf(data, v.scope, v.kind);
  if (v.status === 'current') return all.find((x) => x.status === 'ahead') ?? null;
  return all.slice(all.findIndex((x) => x.id === v.id) + 1).find((x) => !x.archived) ?? null;
}

/** The planned end of a period still under way has passed. */
export const ended = (v, org, today) => v?.status === 'current' && fiscalOf(v, org).end < today;

/**
 * The year ends with this quarter (or already has) and both are still open, so
 * the year closes first: carried rocks then land on next year's initiative.
 */
export function yearFirst(quarter, year, org) {
  return !!(quarter?.status === 'current' && year?.status === 'current' && fiscalOf(year, org).end <= fiscalOf(quarter, org).end);
}

/* ------------------------------------------------------------ measures */

/** The measures a period is about: a closed one, those it closed with; otherwise the active ones. */
export function measuresIn(measures, v) {
  const fin = v?.status === 'closed' ? v.final?.measures ?? {} : {};
  const closedWith = (measures ?? []).filter((m) => fin[m.id]);
  return closedWith.length ? closedWith : (measures ?? []).filter((m) => m.active !== false);
}

export function bandsOf(data, v, measureId) {
  if (!v) return null;
  const row = (data.goals ?? []).find((g) => g.measure_id === measureId && g.version_id === v.id);
  return row ?? (v.status === 'closed' ? v.final?.measures?.[measureId]?.bands ?? null : null);
}

/**
 * The number a period's final starts from: the latest entered for a quarter;
 * for a year or 3-year, the period's weeks added up by the measure's sum type.
 * A quarter takes a number entered after its planned end (that is often when
 * the quarter-end number arrives); a sum or average stops at the planned end.
 */
export function suggestFinal(measure, v, values, org) {
  const end = v.kind === 'quarter' ? null : fiscalOf(v, org).end;
  const xs = (values ?? [])
    .filter((x) => x.measure_id === measure.id && has(x.value) && x.week_ending >= v.starts_on && (!end || x.week_ending <= end))
    .sort((a, b) => b.week_ending.localeCompare(a.week_ending));
  if (!xs.length) return { value: null, from: null, weeks: 0, week_ending: null };
  const nums = xs.map((x) => Number(x.value));
  const from = v.kind === 'quarter' ? 'latest' : measure.rollup === 'sum' || measure.rollup === 'avg' ? measure.rollup : 'last';
  const total = nums.reduce((a, b) => a + b, 0);
  const value = from === 'sum' ? Math.round(total * 1e6) / 1e6 : from === 'avg' ? Math.round((total / nums.length) * 100) / 100 : nums[0];
  return { value, from, weeks: xs.length, week_ending: xs[0].week_ending };
}

/** The final as it stands: closed with, typed in the review, or suggested. */
export function finalOf(measure, v, values, org) {
  if (v.status === 'closed') {
    const x = v.final?.measures?.[measure.id]?.value;
    return { value: has(x) ? Number(x) : null, source: has(x) ? 'final' : 'none', suggestion: null };
  }
  const suggestion = suggestFinal(measure, v, values, org);
  const typed = v.draft_final?.[measure.id];
  if (has(typed)) return { value: Number(typed), source: 'typed', suggestion };
  return { value: suggestion.value, source: suggestion.value === null ? 'none' : 'suggested', suggestion };
}

// The bar runs from 0 to a score of 12, so there is room past stretch (10).
const BAR_MAX = 12;
export const barAt = (s) => Math.max(0, Math.min(100, (s / BAR_MAX) * 100));
export const BAR_MARKS = { threshold: barAt(10 / 3), target: barAt(20 / 3), stretch: barAt(10) };

/**
 * Where a value stands on its bands. The bar is drawn by score, so a
 * lower-is-better measure reads the same way round as any other.
 */
export function standing(value, bands, direction = 'up') {
  const noValue = !has(value);
  const noBands = !bands || ![bands.threshold, bands.target, bands.stretch].every(has);
  const outOfOrder = !noBands && !bandsValid(bands, direction);
  const ok = !noValue && !noBands && !outOfOrder;
  const s = ok ? score(value, bands, direction) : null;
  return { noValue, noBands, outOfOrder, score: s, zone: ok ? zone(value, bands, direction) : null, at: s === null ? null : barAt(s) };
}

/** How many are at target or better, and how many have no number. */
export function tally(list) {
  return {
    total: list.length,
    atTarget: list.filter((x) => x.zone === 'good' || x.zone === 'outstanding').length,
    noNumber: list.filter((x) => x.noValue).length
  };
}

/* ------------------------------------------------------------ rocks */

/** What a close does with a rock or initiative that nobody has chosen for. */
export function thenFor({ code, state }) {
  if (state === 'done') return 'done';
  if (state === 'dropped' || state === 'cancelled') return 'drop';
  if (state === 'carried') return 'carry';
  return code === 'C' ? 'done' : code === 'D' ? 'drop' : 'carry';
}

/**
 * "Then" after a rock's final status changes (R11.31): Complete closes it as
 * done and Dropped closes it as dropped. Moving away from either carries it
 * again, if that status had set it; any other choice stays.
 */
export function thenAfter(then, from, to) {
  if (to === 'C') return 'done';
  if (to === 'D') return 'drop';
  if ((from === 'C' && then === 'done') || (from === 'D' && then === 'drop')) return 'carry';
  return then;
}

/* ------------------------------------------------------------ closing */

/** The close date a dialog opens on: today, or the period's first day if that is later. */
export const closeDateDefault = (v, today) => (v.starts_on > today ? v.starts_on : today);

/** The day the next period starts: the one after the close. '' until there is a date. */
export const nextStart = (date) => (date ? addDays(date, 1) : '');

/** "January 1, 2027". */
export const longDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/**
 * Was this theme closed during the current period? A period that starts later
 * (R11.31) has been under way since the close before it.
 */
export function closedDuring(data, v, theme, today) {
  if (v.status !== 'current' || !theme.closed_at) return false;
  if (v.starts_on <= today) return String(theme.closed_at).slice(0, 10) >= v.starts_on;
  const last = versionsOf(data, v.scope, v.kind).filter((x) => x.status === 'closed' && x.closed_at)
    .map((x) => Date.parse(x.closed_at)).sort((a, b) => b - a)[0];
  return last === undefined || Date.parse(theme.closed_at) > last;
}

/**
 * What a measures close offers for one measure on a close date (R11.31): the
 * latest number and the suggested final, from weeks ending on or before that
 * date. A final typed in the goal review still wins.
 */
export function measureSuggestion(measure, v, values, org, date) {
  const upTo = (values ?? []).filter((x) => x.measure_id === measure.id && x.week_ending <= date);
  return { latest: latestIn(v, measure.id, upTo, org), value: String(finalOf(measure, v, upTo, org).value ?? '') };
}

/**
 * A rock as it stood on a close date: codes for later weeks belong to the next
 * period, so they don't set its status or finish it.
 */
export function rockAsOf(rock, weeks, date) {
  const mine = (weeks ?? []).filter((w) => w.item_id === rock.id).sort((a, b) => b.week_ending.localeCompare(a.week_ending));
  if (!date || !mine.length || mine[0].week_ending <= date) return rock;
  const code = mine.find((w) => w.week_ending <= date)?.code ?? null;
  const ends = (c) => c === 'C' || c === 'D';
  const reopened = (rock.state === 'done' || rock.state === 'dropped') && ends(mine[0].code) && !ends(code);
  return { ...rock, status_code: code, state: reopened ? 'open' : rock.state };
}

/** The close dialog's measure rows on a new date. A final typed in the dialog stays. */
export const redated = (rows, v, values, org, date) => rows.map((r) => {
  const s = measureSuggestion(r.m, v, values, org, date);
  return { ...r, latest: s.latest, value: r.typed ? r.value : s.value };
});

/** A count per owner, most first. */
export function perOwner(list) {
  const n = new Map();
  for (const x of list) n.set(x.owner_id ?? null, (n.get(x.owner_id ?? null) ?? 0) + 1);
  return [...n].map(([owner_id, count]) => ({ owner_id, count })).sort((a, b) => b.count - a.count || String(a.owner_id).localeCompare(String(b.owner_id)));
}

const HONORED = new Set(['kept', 'kept_moved', 'cancelled_in_time']);

/** Commitments that closed, or fell due, between two days, and how many were honored. */
export function followThrough(items, w, today) {
  const due = !w ? [] : (items ?? []).filter((i) => i.kind === 'commitment' && !i.is_draft && !i.archived && !unscored(i)).filter((i) => {
    const d = (i.closed_at ? String(i.closed_at).slice(0, 10) : null) ?? i.due_on;
    return d && d >= w.start && d <= w.end && (['done', 'cancelled'].includes(i.state) || (i.due_on && i.due_on < today));
  });
  const honored = due.filter((i) => HONORED.has(i.outcome));
  const rate = (xs) => (xs.length ? Math.round((xs.filter((i) => HONORED.has(i.outcome)).length / xs.length) * 100) : null);
  return { due, honored: honored.length, rate: rate(due), rateOf: rate };
}

/* ------------------------------------------------------------ issues and themes */

/** An issue raised from a review starts as a question worth answering. */
export const howTo = (kind, name) => (kind === 'measure' ? `How to get ${name} to target` : `How to get "${name}" back on track`);

export const CLOSED_AS = { achieved: 'Achieved', partly: 'Partly', not_achieved: 'Not achieved' };

/** What still sits under a theme. Closing the theme leaves all of it as it is. */
export function stillUnder(themeId, { items = [], measures = [], initiatives = [] }) {
  return {
    rocks: items.filter((i) => i.kind === 'rock' && i.theme_id === themeId && isOpen(i) && !i.archived),
    measures: measures.filter((m) => m.theme_id === themeId && m.active !== false),
    initiatives: initiatives.filter((i) => i.theme_id === themeId && i.active !== false && !i.is_default && i.state === 'open')
  };
}
