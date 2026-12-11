// supabase/functions/rhythm-emails/index.ts
// R9: the plain emails a rhythm sends. Its system's Before and After rituals
// go out at the days the rhythm sets for each session date: once a morning,
// at the org's send time (each org has its own cron job, set by r9.17), and an
// After at 0 days when the session is saved (a trigger on iterations). Each
// person gets one email per rhythm holding everything due for them, with
// buttons back into the portal. No AI here; that is R9.5.
//
//   supabase functions deploy rhythm-emails --no-verify-jwt
//   supabase secrets set RHYTHM_CRON_SECRET=<a long random string>
//   and the same secret, with this function's address, in Vault (r9.17).
// The jobs post { orgId }, or { orgId, rhythmId, onDate, event: 'session' },
// with the header x-cron-secret; { preview: true } lists and sends nothing.
//
// Called by a signed-in person who runs the rhythm, it is Send now:
//   { rhythmId, ritualId, part: 'before' | 'after', onDate: 'YYYY-MM-DD', test?: true }
// A test goes only to the caller and is not logged.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { occurrences, addDays } from '../_shared/rhythm.js';
import { renderRich } from '../_shared/format.js';
import { cardEmail } from '../_shared/card.ts';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const FROM = Deno.env.get('STORY_FROM_EMAIL') ?? 'Culture Portal <culture@example.com>';
const APP_URL = (Deno.env.get('PUBLIC_APP_URL') ?? '').replace(/\/+$/, '');
const TZ = 'America/Denver';
// Replies by email (R9.5): reply+<token>@dudleywinston.com; staging uses its own prefix.
const REPLY_DOMAIN = Deno.env.get('REPLY_DOMAIN') ?? '';
const REPLY_PREFIX = Deno.env.get('REPLY_PREFIX') ?? 'reply';
const CLOSED = new Set(['done', 'cancelled', 'dropped', 'solved', 'carried']);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const link = (open: string) => `${APP_URL}/?open=${encodeURIComponent(open)}`;
const dayWords = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const hhmm = (t: string | null) => (t ? String(t).slice(0, 5) : null);

/** Now in Mountain time, as 'YYYY-MM-DDTHH:MM', comparable with due times. */
function nowMountain() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}
const plusMinutes = (t: string, m: number) => {
  const [h, mm] = t.split(':').map(Number);
  const x = Math.min(23 * 60 + 59, h * 60 + mm + m);
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
};

// deno-lint-ignore no-explicit-any
type Row = any;

/**
 * When a Before or After ritual goes out for a session date, as Mountain
 * 'YYYY-MM-DDTHH:MM' at the org's send time: Before, 1 day or more ahead;
 * After, so many days later, or 'session' for 0 days (when the session is
 * saved). A Before with no days set is sent by hand only.
 */
function dueAt(slot: Row, date: string, t: string): string | null {
  const days = slot.delay_minutes == null ? null : Math.round(Math.abs(slot.delay_minutes) / 1440);
  if (slot.part === 'before') return days == null ? null : `${addDays(date, -Math.max(1, days))}T${t}`;
  return days ? `${addDays(date, days)}T${t}` : 'session';
}
const sendTime = (org: Row) => String(org.rhythm_email_time ?? '07:30').slice(0, 5);

/** Everyone a rhythm invites for a date, with their email, who hasn't turned meeting emails off. */
async function invitees(r: Row, date: string, all = false) {
  let ids: string[] = [];
  if (r.audience === 'team' && r.team_id) {
    const { data } = await admin.from('team_members').select('user_id, joined_on, left_on').eq('team_id', r.team_id);
    ids = (data ?? []).filter((m: Row) => (!m.joined_on || m.joined_on <= date) && (!m.left_on || m.left_on > date)).map((m: Row) => m.user_id);
  } else if (r.audience === 'org') {
    const { data } = await admin.from('memberships').select('user_id').eq('org_id', r.org_id);
    ids = (data ?? []).map((m: Row) => m.user_id);
  } else {
    const { data } = await admin.from('rhythm_people').select('user_id').eq('rhythm_id', r.id);
    ids = (data ?? []).map((m: Row) => m.user_id);
  }
  if (!ids.length) return [];
  const { data } = await admin.from('memberships').select('user_id, display_name, email, meeting_emails, inactive')
    .eq('org_id', r.org_id).in('user_id', [...new Set(ids)]);
  return (data ?? []).filter((m: Row) => all || (m.email && m.meeting_emails !== false && !m.inactive));
}

/** The people chosen in the Email it dialog: anyone in the org at those addresses, unless they turned meeting emails off. */
async function chosen(r: Row, date: string, emails: string[]) {
  const want = new Set(emails.map((e) => e.toLowerCase()));
  const { data } = await admin.from('memberships').select('user_id, display_name, email, meeting_emails, inactive').eq('org_id', r.org_id);
  return (data ?? []).filter((m: Row) => m.email && want.has(String(m.email).toLowerCase()) && m.meeting_emails !== false && !m.inactive);
}

/** The session run for a rhythm's date, if it has run. */
async function sessionFor(r: Row, date: string) {
  const { data } = await admin.from('iterations').select('id, status, rating_closed_at, held_at')
    .eq('rhythm_id', r.id).eq('scheduled_for', date).is('parent_id', null).eq('is_draft', false)
    .order('held_at', { ascending: false }).limit(1);
  const it = data?.[0];
  return it && it.status !== 'live' ? it : null;
}

const button = (label: string, href: string, ghost = false) =>
  `<a href="${esc(href)}" style="font-family:Arial,sans-serif;font-size:14px;${ghost ? 'color:#3F5951;background:#fff;border:1px solid #3F5951' : 'color:#fff;background:#3F5951;border:1px solid #3F5951'};padding:9px 16px;border-radius:4px;text-decoration:none;display:inline-block;margin:0 6px 8px 0">${esc(label)}</a>`;

type Section = { subject: string; title: string; html: string; ics?: string };

/** One ritual's part of a person's email, or null when there is nothing in it for them. */
async function section(ctx: { r: Row; org: Row; ritual: Row; key: string; date: string; part: string; session: Row | null; labels: Row }, p: Row): Promise<Section | null> {
  const { r, org, ritual, key, date, session, labels } = ctx;
  const when = `${dayWords(date)}${hhmm(r.starts_at) ? `, ${hhmm(r.starts_at)}${hhmm(r.ends_at) ? `–${hhmm(r.ends_at)}` : ''}` : ''}`;
  const name = r.name;
  const practice = ritual.practice ? `<div style="border-left:3px solid #9C7A3C;padding-left:12px;margin:12px 0">${renderRich(ritual.practice)}</div>` : '';
  const st = { ...(ritual.custom?.settings ?? {}), ...(ritual.settings ?? {}) };
  const open = link(`rhythm:${r.id}`);
  const answer = link(`run:${r.id}:${ritual.id}:${date}`);
  // The org's own words for each kind (item_labels holds [one, many]).
  const one = (k: string) => labels?.[k]?.[0] || ({ rock: 'Rock', issue: 'Issue', decision: 'Decision', commitment: 'Commitment' } as Row)[k] || k;
  let subject = `${name}: ${ritual.name}`;
  let body = '';
  let ics: string | undefined;

  if (key === 'invite') {
    subject = `Invitation: ${name}, ${dayWords(date)}`;
    body = `<p>You're invited to <b>${esc(name)}</b>, ${esc(when)}. The invite is attached for your calendar.</p>${practice}<p>${button('Open the rhythm', open)}</p>`;
    ics = icsFor(r, date, org);
  } else if (key === 'rsvp') {
    subject = `Are you coming? ${name}, ${dayWords(date)}`;
    const links = (st.links ?? []).filter((l: Row) => l.url);
    body = `<p>Are you coming to <b>${esc(name)}</b>, ${esc(when)}?</p>${practice}<p>${button("I'm coming", link(`rsvp:${r.id}:${date}:accepted`))}${button("Can't make it", link(`rsvp:${r.id}:${date}:declined`), true)}</p>` +
      (links.length ? `<p>${links.map((l: Row) => `<a href="${esc(l.url)}">${esc(l.label || l.url)}</a>`).join(' · ')}</p>` : '');
  } else if (key === 'status_request') {
    const { data: mine } = await admin.from('items').select('kind, title, due_on, state').eq('org_id', r.org_id).eq('owner_id', p.user_id)
      .in('kind', ['rock', 'commitment']).eq('archived', false);
    const open_ = (mine ?? []).filter((i: Row) => !CLOSED.has(i.state));
    if (!open_.length) return null;
    subject = `Status for ${name}, ${dayWords(date)}`;
    body = `<p>Before ${esc(name)} on ${esc(when)}, please update yours:</p><ul>${open_.map((i: Row) => `<li><b>${esc(one(i.kind))}</b> ${esc(i.title)}${i.due_on ? ` · due ${esc(dayWords(i.due_on))}` : ''}</li>`).join('')}</ul>${practice}<p>${button('Update yours', link('mine'))}</p>`;
  } else if (key === 'items_owned') {
    if (!session) return null;
    const { data: mine } = await admin.from('items').select('id, kind, title, due_on, state').eq('source_iteration_id', session.id).eq('owner_id', p.user_id);
    const open_ = (mine ?? []).filter((i: Row) => i.kind !== 'notice' && !CLOSED.has(i.state));
    if (!open_.length) return null;
    subject = `What you own from ${name}`;
    body = `<p>From ${esc(name)} on ${esc(dayWords(date))}, these are yours now:</p><ul>${open_.map((i: Row) => `<li><b>${esc(one(i.kind))}</b> ${esc(i.title)}${i.due_on ? ` · due ${esc(dayWords(i.due_on))}` : ''}</li>`).join('')}</ul><p>${button('Open your list', link('mine'))}</p>`;
  } else if (key === 'wrap_up') {
    if (!session) return null;
    const { data: raised } = await admin.from('items').select('kind, title, owner_id').eq('source_iteration_id', session.id).neq('kind', 'notice');
    const { data: rates } = session.rating_closed_at ? await admin.from('session_ratings').select('rating').eq('iteration_id', session.id) : { data: [] };
    const avg = rates?.length ? (rates.reduce((a: number, x: Row) => a + x.rating, 0) / rates.length).toFixed(1) : null;
    subject = `Recap: ${name}, ${dayWords(date)}`;
    body = `<p>The recap of <b>${esc(name)}</b> on ${esc(dayWords(date))}.</p>` +
      (raised?.length ? `<ul>${raised.map((i: Row) => `<li><b>${esc(one(i.kind))}</b> ${esc(i.title)}</li>`).join('')}</ul>` : '<p>Nothing was raised in it.</p>') +
      (avg ? `<p>Rated ${avg} on average, from ${rates!.length}.</p>` : '') + `<p>${button('Open the recap', link(`iteration:${session.id}`))}</p>`;
  } else if (ctx.part === 'before') {
    const prompts = key === 'check_in' ? (st.prompts ?? ['Yesterday', 'Today', 'Blocked']).filter(Boolean) : [];
    body = `<p>Before ${esc(name)} on ${esc(when)}: <b>${esc(ritual.name)}</b>.</p>${practice}` +
      (prompts.length ? `<p>${prompts.map((x: string) => `<b>${esc(x)}</b>`).join(' · ')}</p>` : '') +
      `<p>${button(key === 'headlines' ? 'Add your headlines' : key === 'check_in' ? 'Answer in the portal' : 'Open it in the portal', answer)}</p>`;
  } else {
    body = `<p>After ${esc(name)} on ${esc(dayWords(date))}: <b>${esc(ritual.name)}</b>.</p>${practice}<p>${button('Open it in the portal', answer)}</p>`;
  }

  return { subject, title: ritual.name, html: body, ics };
}

/** One person's email for a rhythm: every section due for them, with one greeting and one footer. */
function mailFor(org: Row, r: Row, p: Row, parts: Section[], test: boolean, replyTo: string | null, note: string | null = null) {
  const many = parts.length > 1;
  const subject = (test ? '[Test] ' : '') + (many ? `${r.name}: ${parts.map((x) => x.title).join(', ')}` : parts[0].subject);
  const hi = `<p>Hi ${esc(String(p.display_name ?? '').split(' ')[0] || 'there')},</p>`;
  const body = parts.map((x) => (many ? `<h3 style="font-family:Georgia,serif;font-weight:500;font-size:19px;margin:22px 0 4px">${esc(x.title)}</h3>` : '') + x.html).join('');
  const foot = `<p style="font-family:Arial,sans-serif;font-size:12px;color:#5F6C67;margin-top:24px">You get this because ${esc(org.name)} invites you to ${esc(r.name)}. <a href="${esc(link('emailprefs'))}" style="color:#5F6C67">Email preferences</a> turns meeting emails off.</p>`;
  // The one email design (shared/card.ts), with the sender's note, if any, above everything.
  const said = note ? `<div style="font-style:italic;color:#3E4A46;margin:0 0 12px">${renderRich(note)}</div>` : '';
  const html = cardEmail({
    accent: org.accent, orgName: org.name, kicker: r.name ?? 'Meeting', title: many ? (r.name ?? 'Meeting') : parts[0].subject,
    inner: `<div style="padding:12px 30px 10px;font-size:16px">${said}${hi}${body}</div>`, foot
  });
  const text = html.replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g, '$2: $1').replace(/<li>/g, '\n- ').replace(/<\/p>|<br>|<\/h3>/g, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\n{3,}/g, '\n\n').trim();
  const ics = parts.find((x) => x.ics)?.ics;
  return {
    from: FROM, to: [p.email], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}),
    ...(ics ? { attachments: [{ filename: 'invite.ics', content: btoa(unescape(encodeURIComponent(ics))), content_type: 'text/calendar' }] } : {})
  };
}

/** A calendar file for one session, in Mountain time. */
function icsFor(r: Row, date: string, org: Row) {
  const d = date.replace(/-/g, '');
  const start = hhmm(r.starts_at);
  const end = hhmm(r.ends_at) ?? (start ? plusMinutes(start, 60) : null);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const clean = (s: string) => String(s).replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Horizon Line Group//Culture Portal//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${r.id}-${d}@culture-portal`, `DTSTAMP:${stamp}`,
    ...(start ? [`DTSTART;TZID=${TZ}:${d}T${start.replace(':', '')}00`, `DTEND;TZID=${TZ}:${d}T${end!.replace(':', '')}00`]
      : [`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(date, 1).replace(/-/g, '')}`]),
    `SUMMARY:${clean(r.name)}`, `DESCRIPTION:${clean(`${org.name}. ${link(`rhythm:${r.id}`)}`)}`, `URL:${link(`rhythm:${r.id}`)}`,
    'END:VEVENT', 'END:VCALENDAR'
  ].join('\r\n');
}

type Due = { slot: Row; date: string };

/** Sends through Resend: up to 100 at a time; an email with an attachment goes on its own. */
async function deliver(mails: Row[]) {
  if (mails.length && !RESEND_API_KEY) throw new Error('Email is not set up for this project (RESEND_API_KEY).');
  const plain = mails.filter((m: Row) => !m.attachments);
  const groups = [...mails.filter((m: Row) => m.attachments).map((m) => [m])];
  for (let i = 0; i < plain.length; i += 100) groups.push(plain.slice(i, i + 100));
  for (const g of groups) {
    const res = await fetch(g.length === 1 ? 'https://api.resend.com/emails' : 'https://api.resend.com/emails/batch', {
      method: 'POST', headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(g.length === 1 ? g[0] : g)
    });
    if (!res.ok) throw new Error(`Resend refused it: ${await res.text()}`);
  }
}

/* ------------------------------------------------------------ async runs */

const deadline = (t: string) => new Date(t).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Everyone an async run is for: its rhythm's or team's people, the invited, and whoever opened it. */
async function asyncIds(it: Row) {
  const date = it.scheduled_for ?? nowMountain().slice(0, 10);
  let ids: string[] = [];
  if (it.rhythm_id) {
    const { data: r } = await admin.from('rhythms').select('*').eq('id', it.rhythm_id).maybeSingle();
    if (r) ids = (await invitees(r, date, true)).map((m: Row) => m.user_id);
  } else if (it.team_id) {
    ids = (await invitees({ id: null, org_id: it.org_id, audience: 'team', team_id: it.team_id }, date, true)).map((m: Row) => m.user_id);
  }
  return [...new Set([...ids, ...(it.live_invites ?? []), it.recorded_by].filter(Boolean))];
}

/** Members who get async emails: an address, active, and async emails left on. */
async function asyncMembers(orgId: string, ids: string[] | null, emails: string[] | null = null) {
  let q = admin.from('memberships').select('user_id, display_name, email, async_emails, email_replies, inactive').eq('org_id', orgId);
  if (ids) q = q.in('user_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  const { data } = await q;
  const want = emails ? new Set(emails.map((e) => e.toLowerCase())) : null;
  return (data ?? []).filter((m: Row) => m.email && !m.inactive && (!want || want.has(String(m.email).toLowerCase())));
}

const OWN_KINDS: Row = { rocks: ['rock'], commitments: ['commitment'], issues: ['issue'], status_request: ['rock', 'commitment'] };
// What Miles is asked to help with, by ritual kind; the portal builds the words.
const MILES_KINDS = new Set(['rocks', 'commitments', 'issues', 'measures', 'status_request', 'headlines']);

/** Each person's open rocks, commitments and issues, and the measures they own, with each rock's latest code. */
async function ownedBy(orgId: string, ids: string[]) {
  const by: Row = {};
  if (!ids.length) return by;
  const { data: items } = await admin.from('items').select('id, kind, title, due_on, state, owner_id').eq('org_id', orgId)
    .in('owner_id', ids).in('kind', ['rock', 'commitment', 'issue']).eq('archived', false);
  const open = (items ?? []).filter((i: Row) => !CLOSED.has(i.state));
  const rocks = open.filter((i: Row) => i.kind === 'rock').map((i: Row) => i.id);
  const { data: weeks } = rocks.length ? await admin.from('item_weeks').select('item_id, week_ending, code').in('item_id', rocks).order('week_ending', { ascending: false }) : { data: [] };
  const code: Row = {};
  for (const w of weeks ?? []) code[w.item_id] ??= w.code;
  const { data: measures } = await admin.from('measures').select('id, name, unit, owner_id').eq('org_id', orgId).in('owner_id', ids).eq('active', true);
  for (const id of ids) {
    by[id] = {
      items: open.filter((i: Row) => i.owner_id === id).map((i: Row) => ({ ...i, code: code[i.id] ?? null })),
      measures: (measures ?? []).filter((m: Row) => m.owner_id === id)
    };
  }
  return by;
}

/** The rituals in an async run, in order, with each one's kind (its filter, or its custom filter's base). */
async function asyncRituals(it: Row) {
  const ids = (it.live_blocks ?? []).filter((b: Row) => !b.skipped).map((b: Row) => b.ritual_id);
  if (!ids.length) return [];
  const { data: rituals } = await admin.from('rituals').select('id, name, filter, custom_filter_id, settings, practice').in('id', ids);
  const cids = [...new Set((rituals ?? []).map((r: Row) => r.custom_filter_id).filter(Boolean))];
  const { data: customs } = cids.length ? await admin.from('ritual_filters').select('id, base, settings').in('id', cids) : { data: [] };
  return ids.map((id: string) => {
    const r = (rituals ?? []).find((x: Row) => x.id === id);
    if (!r) return null;
    const c = (customs ?? []).find((x: Row) => x.id === r.custom_filter_id);
    return { ...r, key: c?.base ?? r.filter ?? 'discussion', st: { ...(c?.settings ?? {}), ...(r.settings ?? {}) } };
  }).filter(Boolean) as Row[];
}

const firstPara = (s: string | null) => {
  const t = String(s ?? '').replace(/<[^>]+>/g, ' ').split(/\n\s*\n|\n/).map((x) => x.trim()).find(Boolean) ?? '';
  return t.length > 260 ? `${t.slice(0, 260).trimEnd()}…` : t;
};

/** One ritual's part of one person's async email: what it asks of them, with their own items, and links straight to it. */
function asyncBlock(it: Row, org: Row, ritual: Row, mine: Row, n = 0) {
  const one = (k: string) => org.item_labels?.[k]?.[0] || ({ rock: 'Rock', issue: 'Issue', commitment: 'Commitment' } as Row)[k] || k;
  const many = (k: string) => org.item_labels?.[k]?.[1] || `${one(k)}s`;
  const go = link(`async:${it.id}:${ritual.id}`);
  const miles = link(`async:${it.id}:${ritual.id}:miles`);
  const key = ritual.key;
  const li = (i: Row) => `<li>${i.code ? `<b style="font-family:Arial,sans-serif;font-size:12px;color:${({ G: '#2F6B4F', Y: '#9C7A3C', R: '#8E3B2F', C: '#3F5951' } as Row)[i.code] ?? '#5F6C67'}">${esc(i.code)}</b> ` : ''}${esc(i.title)}${i.due_on ? ` <span style="color:#5F6C67">· due ${esc(dayWords(i.due_on))}</span>` : ''}</li>`;
  const list = (rows: Row[], fmt: (x: Row) => string) => `<ul>${rows.slice(0, 8).map(fmt).join('')}${rows.length > 8 ? `<li>and ${rows.length - 8} more</li>` : ''}</ul>`;
  let body = '';
  if (OWN_KINDS[key] || key === 'measures') {
    const kinds: string[] = OWN_KINDS[key] ?? [];
    const rows = (mine?.items ?? []).filter((i: Row) => kinds.includes(i.kind));
    const ms = key === 'measures' || key === 'status_request' ? (mine?.measures ?? []) : [];
    const what = key === 'status_request' ? 'Update yours before it closes' : key === 'rocks' ? `Give each of your ${many('rock').toLowerCase()} this week's code`
      : key === 'commitments' ? `Say where each of your ${many('commitment').toLowerCase()} stands` : key === 'issues' ? `Update the ${many('issue').toLowerCase()} you own, or raise one`
        : "Enter this week's number for each measure you own";
    body = (rows.length || ms.length)
      ? `<p>${esc(what)}:</p>${rows.length ? list(rows, (i) => (kinds.length > 1 ? li({ ...i, title: `${one(i.kind)}: ${i.title}` }) : li(i))) : ''}${ms.length ? list(ms, (m) => `<li>${esc(m.name)}${m.unit ? ` <span style="color:#5F6C67">(${esc(m.unit)})</span>` : ''}</li>`) : ''}`
      : `<p>You have nothing open here. ${key === 'issues' ? `Raise an ${one('issue').toLowerCase()} if something is in the way.` : 'Open it to see the rest of the group.'}</p>`;
  } else if (key === 'check_in') {
    const prompts = (ritual.st.prompts ?? ['Yesterday', 'Today', 'Blocked']).filter(Boolean);
    body = `<p>Answer: ${prompts.map((x: string) => `<b>${esc(x)}</b>`).join(' · ')}</p>`;
  } else if (key === 'headlines') {
    body = '<p>Share your headlines: short news the group should hear, good or bad.</p>';
  } else if (key === 'wrap_up') {
    body = '<p>When you have answered the rest, rate it 1 to 10 and say what would make it better.</p>';
  } else {
    const p = firstPara(ritual.practice);
    body = p ? `<p style="border-left:3px solid #9C7A3C;padding-left:12px;color:#3E4A46">${esc(p)}</p>` : '';
  }
  const buttons = MILES_KINDS.has(key)
    ? `${button('Update with Miles', miles)}${button('Open it', go, true)}`
    : button(key === 'wrap_up' ? 'Rate it' : 'Answer it', go, key !== 'check_in' && key !== 'discussion');
  return `<h3 style="font-family:Georgia,serif;font-weight:500;font-size:19px;margin:22px 0 4px">${n ? `${n}. ` : ''}${esc(ritual.name)}</h3>${body}<p>${buttons}</p>`;
}

const B32 = 'abcdefghijkmnpqrstuvwxyz23456789';
/** A person's own reply address for an async run, or null when replies by email are off for them. */
async function replyAddress(it: Row, org: Row, p: Row) {
  if (!REPLY_DOMAIN || org.email_replies_enabled === false || p.email_replies === false) return null;
  const until = new Date(new Date(it.async_until ?? Date.now()).getTime() + 3 * 86400000).toISOString();
  const { data: had } = await admin.from('reply_tokens').select('id').eq('kind', 'async').eq('iteration_id', it.id).eq('user_id', p.user_id).maybeSingle();
  let id = had?.id;
  if (id) await admin.from('reply_tokens').update({ expires_at: until }).eq('id', id);
  else {
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => B32[b % 32]).join('');
    const { error } = await admin.from('reply_tokens').insert({ id, org_id: org.id, user_id: p.user_id, kind: 'async', iteration_id: it.id, expires_at: until });
    if (error) { console.error(error); return null; }
  }
  return `${REPLY_PREFIX}+${id}@${REPLY_DOMAIN}`;
}

/**
 * Each person's email for an async run: the note, when it closes, then every
 * ritual in it with what it asks of them and their own items, each with a link
 * straight to that ritual (and Miles, for updates). `to` limits it to those
 * addresses; a reminder goes only to whoever hasn't answered.
 */
async function asyncMails(it: Row, org: Row, opts: { reminder?: boolean; to?: string[] | null; note?: string | null; sender?: Row | null } = {}) {
  const { reminder = false, to = null, note = null } = opts;
  const name = it.rhythm_id ? (await admin.from('rhythms').select('name').eq('id', it.rhythm_id).maybeSingle()).data?.name
    : it.system_category_id ? (await admin.from('system_categories').select('name').eq('id', it.system_category_id).maybeSingle()).data?.name
      : (await admin.from('rituals').select('name').eq('id', it.ritual_id).maybeSingle()).data?.name;
  let people = to ? await asyncMembers(org.id, null, to) : await asyncMembers(org.id, await asyncIds(it));
  const optedOut = people.filter((p) => p.async_emails === false);
  people = people.filter((p) => p.async_emails !== false);
  if (reminder) {
    const { data: a } = await admin.from('session_answers').select('user_id').eq('iteration_id', it.id);
    const { data: p } = await admin.from('session_people').select('user_id').eq('iteration_id', it.id).in('status', ['present', 'late', 'early']);
    const done = new Set([...(a ?? []), ...(p ?? [])].map((x: Row) => x.user_id));
    people = people.filter((x) => !done.has(x.user_id));
  }
  const rituals = await asyncRituals(it);
  const owned = await ownedBy(org.id, people.map((p) => p.user_id));
  const sender = opts.sender ?? (await admin.from('memberships').select('display_name, email').eq('org_id', org.id).eq('user_id', it.recorded_by).maybeSingle()).data;
  const by = sender?.display_name ?? it.recorded_by_name ?? 'Someone';
  const answerable = rituals.filter((r) => r.key !== 'wrap_up').length;
  const rateable = rituals.some((r) => r.key === 'wrap_up');
  const mails = await Promise.all(people.map(async (p) => {
    const replyTo = await replyAddress(it, org, p);
    const byReply = replyTo
      ? `<p style="font-family:Arial,sans-serif;font-size:14px;background:#F4F1EA;border-left:3px solid #9C7A3C;padding:10px 14px;margin:14px 0"><b>Or just reply to this email.</b> ${answerable > 1 ? `Start each answer with its number (1, 2, …) and Miles saves each one as yours` : 'Miles saves what you write as your answer'}${rateable ? ', add “Rating: 8” to rate it,' : ''} and write “done” when you've finished. You get an email back listing what was saved, with an Undo link for each.</p>`
      : '';
    const html = (note ? `<div style="font-style:italic;color:#3E4A46;margin:0 0 12px">${renderRich(note)}</div>` : '') +
      (it.async_note ? `<p style="white-space:pre-wrap">${esc(it.async_note)}</p>` : '') +
      `<p>${reminder ? `<b>${esc(name)}</b> is still open for you` : `${esc(by)} opened <b>${esc(name)}</b> for everyone to answer on their own time`}. It closes ${esc(deadline(it.async_until))}.</p>` +
      `<p>${button(reminder ? 'Answer now' : 'Start answering', link(`async:${it.id}`))}</p>` +
      byReply +
      rituals.map((r, i) => asyncBlock(it, org, r, owned[p.user_id], replyTo ? i + 1 : 0)).join('') +
      `<p style="font-family:Arial,sans-serif;font-size:13px;color:#3E4A46;margin-top:18px">Each link opens the portal right at that ritual. Update with Miles opens Miles there too: tell it what changed, and it proposes the updates for you to save. When you've answered, press I'm done.</p>`;
    const subject = reminder ? `Still open: ${name}, answer by ${deadline(it.async_until)}` : `${name}: please answer by ${deadline(it.async_until)}`;
    const m = mailFor(org, { name }, p, [{ subject, title: name ?? 'Session', html }], false, replyTo ?? sender?.email ?? null);
    // Its own opt-out, not meeting emails.
    m.html = m.html.replace(/You get this because[\s\S]*?turns meeting emails off\./,
      `You get this because ${esc(org.name)} asked for your answers to ${esc(name)}. <a href="${esc(link('emailprefs'))}" style="color:#5F6C67">Email preferences</a> turns these emails off.`);
    m.text = m.text.replace(/You get this because[\s\S]*?turns meeting emails off\./, `You get this because ${org.name} asked for your answers to ${name}. Email preferences turns these emails off: ${link('emailprefs')}`);
    return m;
  }));
  const missing = to ? to.filter((e) => !people.some((p) => String(p.email).toLowerCase() === e.toLowerCase()) && !optedOut.some((p) => String(p.email).toLowerCase() === e.toLowerCase())) : [];
  return { mails, optedOut: optedOut.map((p) => p.display_name ?? p.email), missing };
}

/** The morning run's part for async runs: close those past their deadline; remind those closing within a day. */
async function asyncSweep(org: Row, preview: boolean) {
  const out: string[] = [];
  const { data: open } = await admin.from('iterations').select('*').eq('org_id', org.id).eq('status', 'open');
  for (const it of open ?? []) {
    if (!it.async_until) continue;
    const left = new Date(it.async_until).getTime() - Date.now();
    if (left <= 0) {
      if (!preview) { const { error } = await admin.rpc('close_async', { p_iteration: it.id }); if (error) console.error(error); }
      out.push(`${org.name}: closed an async run past its deadline`);
    } else if (left < 30 * 3600000 && !it.async_reminded_at && org.rhythm_emails_enabled) {
      const { mails } = await asyncMails(it, org, { reminder: true });
      if (!preview) { await deliver(mails); await admin.from('iterations').update({ async_reminded_at: new Date().toISOString() }).eq('id', it.id); }
      out.push(`${org.name}: reminded ${mails.length} about an async run`);
    }
  }
  return out;
}

/**
 * Sends what is due for one rhythm: each person gets one email holding every
 * ritual due for them. Logs each ritual and date sent, unless a test or a
 * preview. Returns how many emails went, and each ritual's count.
 */
async function runRhythm(r: Row, org: Row, due: Due[], opts: { onlyTo?: Row; to?: string[] | null; note?: string | null; replyTo?: string | null; preview?: boolean; sentBy?: string | null } = {}) {
  const byPerson = new Map<string, { p: Row; parts: Section[] }>();
  const counts: { d: Due; n: number; waiting: boolean }[] = [];
  for (const d of due) {
    const { data: ritual } = await admin.from('rituals').select('*').eq('id', d.slot.ritual_id).single();
    let custom = null;
    if (ritual.custom_filter_id) ({ data: custom } = await admin.from('ritual_filters').select('base, settings').eq('id', ritual.custom_filter_id).maybeSingle());
    const key = custom?.base ?? ritual.filter ?? 'discussion';
    const session = d.slot.part === 'after' ? await sessionFor(r, d.date) : null;
    const ctx = { r, org, ritual: { ...ritual, custom }, key, date: d.date, part: d.slot.part, session, labels: org.item_labels ?? null };
    let n = 0;
    for (const p of opts.onlyTo ? [opts.onlyTo] : opts.to ? await chosen(r, d.date, opts.to) : await invitees(r, d.date)) {
      const sec = await section(ctx, p);
      if (!sec) continue;
      const entry = byPerson.get(p.user_id) ?? { p, parts: [] };
      entry.parts.push(sec); byPerson.set(p.user_id, entry); n += 1;
    }
    counts.push({ d, n, waiting: d.slot.part === 'after' && !session && ['items_owned', 'wrap_up'].includes(key) });
  }
  const mails = [...byPerson.values()].map(({ p, parts }) => mailFor(org, r, p, parts, !!opts.onlyTo, opts.replyTo ?? null, opts.note ?? null));
  if (opts.preview) return { sent: 0, counts, preview: mails.map((m: Row) => ({ to: m.to[0], subject: m.subject, html: m.html, ics: !!m.attachments })) };
  await deliver(mails);
  if (!opts.onlyTo) {
    for (const c of counts.filter((x) => !x.waiting)) {
      await admin.from('rhythm_sends').upsert({ org_id: org.id, rhythm_id: r.id, ritual_id: c.d.slot.ritual_id, part: c.d.slot.part, on_date: c.d.date,
        recipients: c.n, sent_by: opts.sentBy ?? null, sent_at: new Date().toISOString() }, { onConflict: 'rhythm_id,ritual_id,part,on_date' });
    }
  }
  return { sent: mails.length, counts };
}

/** A rhythm's Before and After slots, with the rhythm's own day settings. */
async function slotsOf(r: Row) {
  const { data: sys } = await admin.from('ritual_systems').select('ritual_id, part, delay_minutes, rituals!inner ( filter, archived )')
    .eq('system_category_id', r.system_category_id).in('part', ['before', 'after']);
  const { data: own } = await admin.from('rhythm_rituals').select('ritual_id, part, delay_minutes').eq('rhythm_id', r.id);
  return (sys ?? []).filter((x: Row) => !x.rituals?.archived).map((x: Row) => {
    const o = (own ?? []).find((y: Row) => y.ritual_id === x.ritual_id && y.part === x.part);
    return { ritual_id: x.ritual_id, part: x.part, key: x.rituals?.filter, delay_minutes: o ? o.delay_minutes : x.delay_minutes };
  });
}

/**
 * What is due for a rhythm now. The morning run: Before rituals for dates to
 * come that haven't been run, and After rituals whose day has come, up to
 * three days late; an After at 0 days once its session is saved (the save
 * sends it; the morning catches any it missed). A session event: only its
 * date's After rituals at 0 days.
 */
async function dueFor(r: Row, org: Row, now: string, event: { onDate: string } | null) {
  const slots = await slotsOf(r);
  if (!slots.length) return [];
  const today = now.slice(0, 10);
  const t = sendTime(org);
  const { data: logged } = await admin.from('rhythm_sends').select('ritual_id, part, on_date').eq('rhythm_id', r.id).gte('on_date', addDays(today, -30));
  const has = new Set((logged ?? []).map((x: Row) => `${x.ritual_id}|${x.part}|${x.on_date}`));
  const { data: ran } = await admin.from('iterations').select('scheduled_for').eq('rhythm_id', r.id).is('parent_id', null)
    .eq('is_draft', false).neq('status', 'live').not('scheduled_for', 'is', null);
  const runDates = new Set((ran ?? []).map((x: Row) => x.scheduled_for));
  const dates = event ? [event.onDate] : occurrences(r, addDays(today, -14), addDays(today, 15));
  const out: Due[] = [];
  for (const date of dates) {
    for (const slot of slots) {
      if (has.has(`${slot.ritual_id}|${slot.part}|${date}`)) continue;
      const due = dueAt(slot, date, t);
      if (!due) continue;
      if (event) { if (due === 'session' && runDates.has(date)) out.push({ slot, date }); continue; }
      if (due === 'session') { if (runDates.has(date) && date >= addDays(today, -3) && date <= today) out.push({ slot, date }); continue; }
      if (due > now || due < `${addDays(today, -3)}T00:00`) continue;
      if (slot.part === 'before' && (date < today || runDates.has(date))) continue;
      out.push({ slot, date });
    }
  }
  return out;
}

/** The morning run for one org (or every org with rhythm emails on), or a session's save. */
async function sweep(orgId: string | null, event: { rhythmId: string; onDate: string } | null, preview = false, at: string | null = null) {
  // A preview can ask as of another moment, to check what a morning will send.
  const now = preview && at ? at : nowMountain();
  let q = admin.from('organizations').select('*').eq('rhythms_enabled', true);
  if (orgId) q = q.eq('id', orgId);
  if (!preview) q = q.eq('rhythm_emails_enabled', true);
  const { data: orgs } = await q;
  const done: string[] = [];
  for (const org of orgs ?? []) {
    if (!event) done.push(...await asyncSweep(org, preview));
    let rq = admin.from('rhythms').select('*').eq('org_id', org.id).eq('archived', false).is('paused_at', null);
    if (event) rq = rq.eq('id', event.rhythmId);
    const { data: rhythms } = await rq;
    for (const r of rhythms ?? []) {
      const due = await dueFor(r, org, now, event ? { onDate: event.onDate } : null);
      if (!due.length) continue;
      const replyTo = r.facilitator_id ? (await admin.from('memberships').select('email').eq('org_id', org.id).eq('user_id', r.facilitator_id).maybeSingle()).data?.email : null;
      try {
        const res = await runRhythm(r, org, due, { replyTo, preview });
        done.push(`${org.name} · ${r.name}: ${res.preview?.length ?? res.sent} ${preview ? 'would go' : 'sent'} · ${res.counts.map((c: Row) => `${c.d.slot.part} ${c.d.slot.key} ${c.d.date} (${c.n}${c.waiting ? ', waiting for the session' : ''})`).join('; ')}`);
      } catch (e) { console.error(org.name, r.name, e); done.push(`${org.name} · ${r.name}: failed, ${e instanceof Error ? e.message : e}`); }
    }
  }
  return done;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const cron = req.headers.get('x-cron-secret');
  if (cron !== null) {
    const secret = Deno.env.get('RHYTHM_CRON_SECRET');
    if (!secret || cron !== secret) return new Response('Forbidden', { status: 403 });
    const body = await req.json().catch(() => ({}));
    const event = body.event === 'session' && body.rhythmId && body.onDate ? { rhythmId: body.rhythmId, onDate: body.onDate } : null;
    // A save is followed by its items being tied to the session; give that a moment.
    if (event && !body.preview) await new Promise((ok) => setTimeout(ok, 20000));
    return json({ now: nowMountain(), preview: !!body.preview, sent: await sweep(body.orgId ?? null, event, !!body.preview, body.at ?? null) });
  }

  // Send now, by someone who runs the rhythm.
  const auth = req.headers.get('Authorization') ?? '';
  const asUser = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: 'Sign in first.' }, 401);
  const { rhythmId, ritualId, part, onDate, test, preview, asyncId, to: sendTo, note, recipients } = await req.json().catch(() => ({}));
  if (asyncId) {
    // Sent by hand, as a story is: to the addresses chosen, each email made for its person.
    const { data: may } = await asUser.rpc('can_lead_session', { p_iteration: asyncId });
    if (!may) return json({ error: 'Only whoever opened it can email it.' }, 403);
    const { data: it } = await admin.from('iterations').select('*').eq('id', asyncId).single();
    const { data: org } = await admin.from('organizations').select('*').eq('id', it.org_id).single();
    if (it.status !== 'open') return json({ error: 'It is not open any more.' }, 400);
    const list = Array.isArray(sendTo) ? sendTo.map((e: unknown) => String(e).trim()).filter(Boolean).slice(0, 500) : null;
    if (!list?.length) return json({ error: 'Add at least one email address.' }, 400);
    const { data: me } = await admin.from('memberships').select('display_name, email').eq('org_id', it.org_id).eq('user_id', user.id).maybeSingle();
    try {
      const res = await asyncMails(it, org, { to: list, note: typeof note === 'string' && note.trim() ? note.trim().slice(0, 4000) : null, sender: me });
      if (preview) return json({ preview: true, mails: res.mails.map((m: Row) => ({ to: m.to[0], subject: m.subject, html: m.html })), optedOut: res.optedOut, missing: res.missing });
      await deliver(res.mails);
      await admin.from('iterations').update({ async_emailed_at: new Date().toISOString(), async_emailed: res.mails.length }).eq('id', it.id);
      return json({ sent: res.mails.length, optedOut: res.optedOut, missing: res.missing });
    } catch (e) { return json({ error: e instanceof Error ? e.message : String(e) }, 500); }
  }
  if (!rhythmId || !ritualId || !['before', 'after'].includes(part) || !/^\d{4}-\d{2}-\d{2}$/.test(onDate ?? '')) return json({ error: 'Say which rhythm, ritual, part and date.' }, 400);
  const { data: may } = await asUser.rpc('can_run_rhythm', { r: rhythmId });
  if (!may) return json({ error: 'Only whoever runs this rhythm can send it.' }, 403);
  const { data: r } = await admin.from('rhythms').select('*').eq('id', rhythmId).single();
  const { data: org } = await admin.from('organizations').select('*').eq('id', r.org_id).single();
  // Pressed by hand, as a story's email is: it doesn't wait for the org's Rhythm emails switch.
  if (recipients) {
    const { data: inv } = await admin.from('rhythms').select('*').eq('id', rhythmId).single();
    const list = await invitees(inv, onDate);
    return json({ recipients: list.map((m: Row) => ({ userId: m.user_id, email: m.email, name: m.display_name })) });
  }
  const slot = (await slotsOf(r)).find((s: Row) => s.ritual_id === ritualId && s.part === part);
  if (!slot) return json({ error: "That ritual isn't in this rhythm's Before or After." }, 400);
  const { data: me } = await admin.from('memberships').select('user_id, display_name, email').eq('org_id', r.org_id).eq('user_id', user.id).maybeSingle();
  const to = test ? (me ?? { user_id: user.id, display_name: user.user_metadata?.display_name, email: user.email }) : undefined;
  try {
    const pick = Array.isArray(sendTo) ? sendTo.map((e: unknown) => String(e).trim()).filter(Boolean).slice(0, 500) : null;
    const said = typeof note === 'string' && note.trim() ? note.trim().slice(0, 4000) : null;
    const res = await runRhythm(r, org, [{ slot, date: onDate }], { onlyTo: to, to: to ? null : pick, note: said, replyTo: me?.email ?? null, preview: !!preview, sentBy: user.id });
    return json({ ...res, test: !!test, needsSession: res.counts.some((c: Row) => c.waiting) });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
