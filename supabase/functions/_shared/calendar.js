import { occurrences } from './rhythm.js';

/**
 * A person's sessions as one calendar feed (R11.3), for Google, Outlook or
 * Apple to subscribe to. Names, times and a link only: no agenda, no notes and
 * nobody else's name. Each session keeps the same id from one read to the
 * next, and the same id as the invite the meeting email carries, so a moved
 * session moves instead of appearing twice.
 */
const TZ = 'America/Denver';
const DAY = 86400000;
const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY));
const hhmm = (t) => (t ? String(t).slice(0, 5).replace(':', '') : null);
const plusHour = (t) => { const h = Math.min(23, Number(t.slice(0, 2)) + 1); return `${String(h).padStart(2, '0')}${h === 23 && t.slice(0, 2) === '23' ? '59' : t.slice(2)}`; };
const clean = (s) => String(s ?? '').replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');

/** A line may hold 75 bytes; the rest goes on the next line after a space. */
export function fold(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0; }
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const ZONE = [
  'BEGIN:VTIMEZONE', `TZID:${TZ}`,
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0700', 'TZOFFSETTO:-0600', 'TZNAME:MDT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:-0600', 'TZOFFSETTO:-0700', 'TZNAME:MST', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
  'END:VTIMEZONE'
];

/**
 * @param o { orgName, rhythms: [{ ...rhythm, mine(date) }], declined: Set('<rhythm>|<date>'), today, stamp, link(rhythmId) }
 */
export function feedFor(o) {
  const from = addDays(o.today, -30);
  const to = addDays(o.today, 180);
  const events = [];
  for (const r of o.rhythms) {
    for (const date of occurrences(r, from, to)) {
      if (o.declined.has(`${r.id}|${date}`) || (r.mine && !r.mine(date))) continue;
      const d = date.replace(/-/g, '');
      const start = hhmm(r.starts_at);
      const end = start ? hhmm(r.ends_at) ?? plusHour(start) : null;
      events.push(
        'BEGIN:VEVENT', `UID:${r.id}-${d}@culture-portal`, `DTSTAMP:${o.stamp}`,
        ...(start ? [`DTSTART;TZID=${TZ}:${d}T${start}00`, `DTEND;TZID=${TZ}:${d}T${end}00`]
          : [`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(date, 1).replace(/-/g, '')}`]),
        `SUMMARY:${clean(r.name)}`, `DESCRIPTION:${clean(`${o.orgName}. Agenda and RSVP: ${o.link(r.id)}`)}`, `URL:${o.link(r.id)}`, 'END:VEVENT'
      );
    }
  }
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Horizon Line Group//Culture Portal//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${clean(`${o.orgName} sessions`)}`, `X-WR-TIMEZONE:${TZ}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H',
    ...ZONE, ...events, 'END:VCALENDAR', ''
  ].map(fold).join('\r\n');
}
