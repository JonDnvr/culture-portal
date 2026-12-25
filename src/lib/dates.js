/*
 * Dates, the same way everywhere. A day reads "Sat, Dec 5" in this year and
 * "Dec 5, 2025" in any other; with the time, "Sat, Dec 5, 9:21 PM". Days
 * as 'YYYY-MM-DD' are in the portal's own time zone (America/Denver).
 */
export { todayISO } from './rhythm.js';

/** The day an instant falls on in the portal's time zone, as 'YYYY-MM-DD'. */
export const denverDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Denver' });

// 'YYYY-MM-DD' is a calendar day: read at noon so no time zone moves it.
const toDate = (d) => (d instanceof Date ? d : new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? `${d}T12:00:00` : d));
const thisYear = (x) => x.getFullYear() === new Date().getFullYear();

/** "Sat, Dec 5" this year, "Dec 5, 2025" otherwise; '' for nothing. */
export function fmtDay(d) {
  if (!d) return '';
  const x = toDate(d);
  if (Number.isNaN(x.getTime())) return '';
  return x.toLocaleDateString(undefined, thisYear(x)
    ? { weekday: 'short', month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
}

/** "Sat, Dec 5, 9:21 PM" this year, "Dec 5, 2025, 9:21 PM" otherwise. */
export function fmtDayTime(d) {
  if (!d) return '';
  const x = toDate(d);
  if (Number.isNaN(x.getTime())) return '';
  return x.toLocaleString(undefined, {
    ...(thisYear(x) ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' }),
    hour: 'numeric', minute: '2-digit'
  });
}

/** Seconds as a running clock shows them: 4:05. */
export const fmtClock = (secs) => { const t = Math.max(0, Math.floor(secs)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
