/**
 * The one copy: the rhythm-emails function and the portal (src/lib/rhythm.js) both read it.
 *
 * R9 rhythms: when a rhythm's sessions fall, who is scribe next, and its Held
 * streak. Dates are 'YYYY-MM-DD' strings in the portal's own time zone.
 */
const DAY = 86400000;
const toDate = (s) => new Date(`${s}T00:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(toDate(s).getTime() + n * DAY));
export const todayISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
const dow = (s) => toDate(s).getUTCDay();
const lastDayOf = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const monthDay = (y, m, d) => iso(new Date(Date.UTC(y, m, Math.min(d, lastDayOf(y, m)))));

export const REPEATS = [
  ['daily', 'Daily'], ['weekdays', 'Weekdays'], ['weekly', 'Weekly'], ['biweekly', 'Every 2 weeks'],
  ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly'], ['none', 'No schedule']
];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const paused = (r, d) => (r.paused_at && d >= r.paused_at)
  || (r.pauses ?? []).some((p) => d >= p.from && (!p.to || d < p.to));

/** Every session date from `from` to `to`, inclusive, skipping pauses. */
export function occurrences(r, from, to) {
  if (!r || r.repeats === 'none') return [];
  const start = r.starts_on ?? from;
  const out = [];
  const push = (d) => { if (d >= from && d <= to && d >= start && !paused(r, d)) out.push(d); };
  const lo = from > start ? from : start;
  if (['daily', 'weekdays', 'weekly', 'biweekly'].includes(r.repeats)) {
    // The first session on or after the start, for weekly and every 2 weeks.
    const want = r.on_day ?? dow(start);
    const first = addDays(start, (want - dow(start) + 7) % 7);
    for (let d = lo; d <= to; d = addDays(d, 1)) {
      const wd = dow(d);
      if (r.repeats === 'daily') push(d);
      else if (r.repeats === 'weekdays') { if (wd >= 1 && wd <= 5) push(d); }
      else if (wd === want) {
        if (r.repeats === 'weekly') push(d);
        else if (Math.round((toDate(d) - toDate(first)) / DAY) % 14 === 0) push(d);
      }
    }
    return out;
  }
  const s = toDate(start);
  const step = r.repeats === 'monthly' ? 1 : r.repeats === 'quarterly' ? 3 : 12;
  const day = r.on_day ?? s.getUTCDate();
  const nth = r.repeats !== 'yearly' && r.on_week ? Number(r.on_week) : null;
  for (let i = 0; i < 600; i += 1) {
    const total = s.getUTCMonth() + i * step;
    const y = s.getUTCFullYear() + Math.floor(total / 12);
    const d = nth ? nthWeekday(y, total % 12, Number(r.on_day ?? 2), nth) : monthDay(y, total % 12, day);
    if (d && d > to) break;
    if (d) push(d);
  }
  return out;
}

/** The nth weekday of a month (n 1 to 4, or -1 for the last), as 'YYYY-MM-DD'. */
function nthWeekday(y, m, wd, n) {
  if (n === -1) {
    const last = lastDayOf(y, m);
    const lastDow = new Date(Date.UTC(y, m, last)).getUTCDay();
    return iso(new Date(Date.UTC(y, m, last - ((lastDow - wd + 7) % 7))));
  }
  const firstDow = new Date(Date.UTC(y, m, 1)).getUTCDay();
  const day = 1 + ((wd - firstDow + 7) % 7) + (n - 1) * 7;
  return day > lastDayOf(y, m) ? null : iso(new Date(Date.UTC(y, m, day)));
}

/** First, second, third, fourth or last, for "the 2nd Tuesday of each month". */
export const WEEK_OF_MONTH = [[1, 'First'], [2, 'Second'], [3, 'Third'], [4, 'Fourth'], [-1, 'Last']];

/** The next session date, today included; with sessions, the next one not yet run. */
export function nextOccurrence(r, from = todayISO(), sessions = null) {
  if (!r || r.repeats === 'none') return null;
  const run = sessions ? new Set(sessions.filter((s) => s.rhythm_id === r.id && !s.parent_id && s.scheduled_for).map((s) => s.scheduled_for)) : null;
  return occurrences(r, from, addDays(from, 400)).find((d) => !run?.has(d)) ?? null;
}

/** A time of day as people say it: '14:05' is "2:05 PM". '' for nothing. */
export function clock(t) {
  if (!t) return '';
  const [h, m] = String(t).split(':');
  return `${Number(h) % 12 || 12}:${m} ${Number(h) < 12 ? 'AM' : 'PM'}`;
}

/** From one time to another: "9:00–10:30 AM", or "11:00 AM–12:30 PM" across noon. */
export function clockRange(from, to) {
  if (!from || !to) return clock(from);
  const [a, b] = [clock(from), clock(to)];
  return `${a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a}–${b}`;
}

/** Plain words for a rhythm's schedule: "Tuesdays 10:00–11:30 AM". */
export function scheduleWords(r) {
  const t = r.starts_at ? ` ${clockRange(r.starts_at, r.ends_at)}` : '';
  const ordinal = (n) => `${n}${[, 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th'}`;
  switch (r.repeats) {
    case 'daily': return `Daily${t}`;
    case 'weekdays': return `Weekdays${t}`;
    case 'weekly': return `${WEEKDAYS[r.on_day ?? 1]}s${t}`;
    case 'biweekly': return `Every other ${WEEKDAYS[r.on_day ?? 1]}${t}`;
    case 'monthly':
    case 'quarterly': {
      const every = r.repeats === 'monthly' ? 'Monthly' : 'Quarterly';
      if (r.on_week) {
        const which = WEEK_OF_MONTH.find(([n]) => n === Number(r.on_week))?.[1]?.toLowerCase() ?? '';
        return `${every} on the ${which} ${WEEKDAYS[r.on_day ?? 2]}${t}`;
      }
      return `${every} on the ${ordinal(r.on_day ?? 1)}${t}`;
    }
    case 'yearly': return `Yearly${t}`;
    default: return 'No schedule';
  }
}

/** The session dates a run counts for: its scheduled date, or the day it was held. */
const sessionDay = (it) => it.scheduled_for ?? String(it.held_at ?? '').slice(0, 10);

/**
 * Held: sessions in a row on the rhythm's own schedule, newest first. Today's
 * session not yet run doesn't break it, and a pause skips its dates.
 */
export function heldStreak(r, sessions) {
  if (!r || r.repeats === 'none') return 0;
  const today = todayISO();
  // An async run counts once at least half the people it was for responded.
  const held = new Set(sessions.filter((s) => s.rhythm_id === r.id && !s.parent_id && s.system_category_id && s.status !== 'open'
    && !(s.async_invited && (s.async_responded ?? 0) * 2 < s.async_invited)).map(sessionDay));
  const from = r.starts_on ?? today;
  const dates = occurrences(r, from, today).reverse();
  let n = 0;
  for (const d of dates) {
    if (held.has(d)) n += 1;
    else if (d === today) continue;
    else break;
  }
  return n;
}

/**
 * How often a rhythm was held lately: of its last `n` dates up to today (today
 * only once held), how many were held, with a mark per date, oldest first,
 * and the unit its schedule counts in (week, month, quarter, day).
 */
export function heldOf(r, sessions, n = 8) {
  const unit = { daily: 'day', weekdays: 'day', weekly: 'week', biweekly: 'week', monthly: 'month', quarterly: 'quarter' }[r?.repeats] ?? 'week';
  if (!r || r.repeats === 'none') return { count: 0, of: 0, marks: [], unit };
  const today = todayISO();
  const held = new Set(sessions.filter((s) => s.rhythm_id === r.id && !s.parent_id && s.system_category_id && s.status !== 'open'
    && !(s.async_invited && (s.async_responded ?? 0) * 2 < s.async_invited)).map(sessionDay));
  const from = r.starts_on ?? addDays(today, -400);
  const dates = occurrences(r, from, today).filter((d) => d < today || held.has(d)).slice(-n);
  const marks = dates.map((d) => held.has(d));
  return { count: marks.filter(Boolean).length, of: marks.length, marks, unit };
}

/** Who scribes next: a fixed person, the facilitator, or the next attendee in turn. */
export function nextScribe(r, sessions) {
  if (r.scribe === 'fixed') return r.scribe_id ?? null;
  if (r.scribe === 'facilitator') return r.facilitator_id ?? null;
  const people = [...(r.people ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  if (!people.length) return null;
  const done = sessions.filter((s) => s.rhythm_id === r.id && !s.parent_id && s.system_category_id).length;
  return people[done % people.length].user_id;
}

export { addDays, sessionDay };

/**
 * Attendance marks, in the order the grid's legend shows them. The first six
 * are set on a session that was run; the RSVPs on a date still to come.
 */
export const ATTEND = {
  present: 'Attended',
  accepted: 'RSVP accepted',
  late: 'Arrived late',
  early: 'Left early',
  declined: 'RSVP declined',
  absent_notice: 'Absent, told us',
  absent: 'Absent',
  norsvp: 'No RSVP',
  invited: 'Not marked',
  notinvited: 'Not invited',
  notheld: 'Not held'
};
/** In the room: here, late, or left early. */
export const IN_ROOM = ['present', 'late', 'early'];
