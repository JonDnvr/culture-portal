/**
 * A calendar invite (.ics, from Google Calendar or Outlook) read into a
 * rhythm's fields: day, time, length, how often, who is invited, and the
 * series id (UID) so transcripts and summaries can be matched to it later.
 */

const DAYS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/** Unfold lines and read the first event's properties. */
function readEvent(text) {
  const lines = String(text).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const ev = {};
  let inside = false;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { inside = true; continue; }
    if (line === 'END:VEVENT') { if (ev.DTSTART) break; continue; }
    if (!inside) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(';');
    const value = line.slice(i + 1);
    const p = Object.fromEntries(params.map((x) => x.split('=')));
    if (name === 'ATTENDEE' || name === 'ORGANIZER') (ev[name] ??= []).push({ value, ...p });
    else if (!(name in ev)) ev[name] = { value, ...p };
  }
  return ev;
}

/** A DTSTART/DTEND value as local wall time: { date: 'YYYY-MM-DD', time: 'HH:MM' }. */
function when(v) {
  if (!v) return null;
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v.value.trim());
  if (!m) return null;
  if (m[7]) {
    // UTC: shown in this browser's time zone.
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
    const pad = (n) => String(n).padStart(2, '0');
    return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}`, at: d };
  }
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4]}:${m[5]}` : null, at: new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)) };
}

function minutesOf(dur) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(String(dur ?? '').trim());
  return m ? (+(m[1] ?? 0)) * 1440 + (+(m[2] ?? 0)) * 60 + (+(m[3] ?? 0)) : null;
}

/** The fields the rhythm form takes, plus what couldn't be matched. */
export function rhythmFromIcs(text, people = []) {
  const ev = readEvent(text);
  if (!ev.DTSTART) throw new Error("That file has no meeting in it. Save the invite as an .ics file and try again.");
  const start = when(ev.DTSTART);
  const end = when(ev.DTEND);
  const length = end ? Math.round((end.at - start.at) / 60000) : minutesOf(ev.DURATION?.value);
  const pad = (n) => String(n).padStart(2, '0');
  const endsAt = start.time && length ? (() => { const t = new Date(start.at.getTime() + length * 60000); return `${pad(t.getHours())}:${pad(t.getMinutes())}`; })() : null;
  const rule = Object.fromEntries(String(ev.RRULE?.value ?? '').split(';').filter(Boolean).map((x) => x.split('=')));
  const interval = Number(rule.INTERVAL ?? 1);
  const byday = String(rule.BYDAY ?? '').split(',').filter(Boolean);
  const out = { starts_on: start.date, starts_at: start.time, ends_at: endsAt, calendar_uid: ev.UID?.value ?? null };
  const dayOf = (code) => DAYS[code.replace(/^[-+]?\d+/, '')];
  if (!rule.FREQ) out.repeats = 'none';
  else if (rule.FREQ === 'DAILY') out.repeats = 'daily';
  else if (rule.FREQ === 'WEEKLY' && byday.length === 5 && ['MO', 'TU', 'WE', 'TH', 'FR'].every((d) => byday.includes(d))) out.repeats = 'weekdays';
  else if (rule.FREQ === 'WEEKLY') { out.repeats = interval === 2 ? 'biweekly' : 'weekly'; out.on_day = byday.length ? dayOf(byday[0]) : start.at.getDay(); }
  else if (rule.FREQ === 'MONTHLY') {
    out.repeats = interval === 3 ? 'quarterly' : 'monthly';
    const nth = byday[0] && /^([-+]?\d+)/.exec(byday[0]);
    const pos = nth ? Number(nth[1]) : rule.BYSETPOS ? Number(rule.BYSETPOS) : null;
    if (byday.length && pos) { out.on_day = dayOf(byday[0]); out.on_week = pos; }
    else out.on_week = null;
  } else if (rule.FREQ === 'YEARLY') out.repeats = 'yearly';
  if (out.repeats === 'none') out.on_day = start.at.getDay();
  const unescape = (s) => String(s ?? '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
  if (ev.SUMMARY?.value) out.name = unescape(ev.SUMMARY.value).slice(0, 120);
  const emails = [...(ev.ATTENDEE ?? []), ...(ev.ORGANIZER ?? [])]
    .map((a) => a.value.replace(/^mailto:/i, '').trim().toLowerCase()).filter((x) => x.includes('@'));
  const found = people.filter((p) => p.email && emails.includes(p.email.toLowerCase()));
  out.people = [...new Set(found.map((p) => p.user_id))];
  out.unmatched = emails.filter((e) => !found.some((p) => p.email.toLowerCase() === e));
  out.length = length;
  return out;
}
