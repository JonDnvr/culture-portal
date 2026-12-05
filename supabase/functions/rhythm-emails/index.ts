// supabase/functions/rhythm-emails/index.ts
// R9: the plain emails a rhythm sends. Its system's Before and After rituals
// go out at the days the rhythm sets for each session date, one email per
// person, with buttons back into the portal. No AI here; that is R9.5.
//
//   supabase functions deploy rhythm-emails --no-verify-jwt
//   supabase secrets set RHYTHM_CRON_SECRET=<a long random string>
//   A cron job calls it every 5 minutes with the header x-cron-secret.
//
// Called by a signed-in person who runs the rhythm, it is Send now:
//   { rhythmId, ritualId, part: 'before' | 'after', onDate: 'YYYY-MM-DD', test?: true }
// A test goes only to the caller and is not logged.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { occurrences, addDays } from '../_shared/rhythm.js';
import { renderRich } from '../_shared/format.js';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const FROM = Deno.env.get('STORY_FROM_EMAIL') ?? 'Culture Portal <culture@example.com>';
const APP_URL = (Deno.env.get('PUBLIC_APP_URL') ?? '').replace(/\/+$/, '');
const TZ = 'America/Denver';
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
 * When a Before or After ritual goes out for a session date, in Mountain time.
 * Before: 7:00 on the day so many days ahead; an invite with no day set goes
 * two weeks ahead. After: right after the session ends, or 9:00 so many days
 * later. A Before ritual with no day set is sent by hand only.
 */
function dueAt(r: Row, slot: Row, date: string): string | null {
  const delay = slot.delay_minutes;
  if (slot.part === 'before') {
    if (delay == null) return slot.key === 'invite' ? `${addDays(date, -14)}T00:00` : null;
    return `${addDays(date, -Math.round(Math.abs(delay) / 1440))}T07:00`;
  }
  const days = delay == null ? 0 : Math.round(Math.abs(delay) / 1440);
  if (days) return `${addDays(date, days)}T09:00`;
  const end = hhmm(r.ends_at) ?? (hhmm(r.starts_at) ? plusMinutes(hhmm(r.starts_at)!, 60) : '18:00');
  return `${date}T${end}`;
}

/** Everyone a rhythm invites for a date, with their email, who hasn't turned meeting emails off. */
async function invitees(r: Row, date: string) {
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
  return (data ?? []).filter((m: Row) => m.email && m.meeting_emails !== false && !m.inactive);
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

type Mail = { subject: string; html: string; text: string; ics?: string };

/** One email for one person, or null when there is nothing for them. */
async function compose(ctx: { r: Row; org: Row; ritual: Row; key: string; date: string; part: string; session: Row | null; labels: Row }, p: Row): Promise<Mail | null> {
  const { r, org, ritual, key, date, session, labels } = ctx;
  const when = `${dayWords(date)}${hhmm(r.starts_at) ? `, ${hhmm(r.starts_at)}${hhmm(r.ends_at) ? `–${hhmm(r.ends_at)}` : ''}` : ''}`;
  const name = r.name;
  const hi = `<p>Hi ${esc(String(p.display_name ?? '').split(' ')[0] || 'there')},</p>`;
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

  const foot = `<p style="font-family:Arial,sans-serif;font-size:12px;color:#5F6C67;margin-top:24px">You get this because ${esc(org.name)} invites you to ${esc(name)}. <a href="${esc(link('emailprefs'))}" style="color:#5F6C67">Email preferences</a> turns meeting emails off.</p>`;
  const html = `<div style="font-family:Georgia,serif;font-size:16px;line-height:1.55;color:#13262F;max-width:560px">${hi}${body}${foot}</div>`;
  const text = html.replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g, '$2: $1').replace(/<li>/g, '\n- ').replace(/<\/p>|<br>/g, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\n{3,}/g, '\n\n').trim();
  return { subject, html, text, ics };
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

/** Sends one Before or After ritual for one date. Returns how many emails went. */
async function sendSlot(r: Row, org: Row, slot: Row, date: string, opts: { onlyTo?: Row; replyTo?: string | null; preview?: boolean } = {}) {
  const { data: ritual } = await admin.from('rituals').select('*').eq('id', slot.ritual_id).single();
  let custom = null;
  if (ritual.custom_filter_id) ({ data: custom } = await admin.from('ritual_filters').select('base, settings').eq('id', ritual.custom_filter_id).maybeSingle());
  const key = custom?.base ?? ritual.filter ?? 'discussion';
  const session = slot.part === 'after' ? await sessionFor(r, date) : null;
  const people = opts.onlyTo ? [opts.onlyTo] : await invitees(r, date);
  const ctx = { r, org, ritual: { ...ritual, custom }, key, date, part: slot.part, session, labels: org.item_labels ?? null };
  const mails: Row[] = [];
  for (const p of people) {
    const m = await compose(ctx, p);
    if (!m) continue;
    mails.push({
      from: FROM, to: [p.email], subject: opts.onlyTo ? `[Test] ${m.subject}` : m.subject, html: m.html, text: m.text,
      ...(opts.replyTo ? { reply_to: opts.replyTo } : {}),
      ...(m.ics ? { attachments: [{ filename: 'invite.ics', content: btoa(unescape(encodeURIComponent(m.ics))), content_type: 'text/calendar' }] } : {})
    });
  }
  const needsSession = slot.part === 'after' && !session && ['items_owned', 'wrap_up'].includes(key);
  // A preview shows what would go, to whom, and sends nothing.
  if (opts.preview) return { sent: 0, needsSession, preview: mails.map((m) => ({ to: m.to[0], subject: m.subject, html: m.html, ics: !!m.attachments })) };
  if (!RESEND_API_KEY) throw new Error('Email is not set up for this project (RESEND_API_KEY).');
  // Resend takes up to 100 at a time; an attachment means one at a time.
  for (let i = 0; i < mails.length; i += 100) {
    const chunk = mails.slice(i, i + 100);
    const batch = chunk.some((m) => m.attachments) ? chunk.map((m) => [m]) : [chunk];
    for (const b of batch) {
      const res = await fetch(b.length === 1 ? 'https://api.resend.com/emails' : 'https://api.resend.com/emails/batch', {
        method: 'POST', headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(b.length === 1 ? b[0] : b)
      });
      if (!res.ok) throw new Error(`Resend refused it: ${await res.text()}`);
    }
  }
  return { sent: mails.length, needsSession };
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
 * The scheduled sweep: everything due in the last three days and not yet sent.
 * A preview sweep lists what would go, for every org with Practice on, and
 * sends and logs nothing.
 */
async function sweep(preview = false) {
  const now = nowMountain();
  const today = now.slice(0, 10);
  let q = admin.from('organizations').select('*').eq('rhythms_enabled', true);
  if (!preview) q = q.eq('rhythm_emails_enabled', true);
  const { data: orgs } = await q;
  const done: string[] = [];
  for (const org of orgs ?? []) {
    const { data: rhythms } = await admin.from('rhythms').select('*').eq('org_id', org.id).eq('archived', false).is('paused_at', null);
    for (const r of rhythms ?? []) {
      const slots = await slotsOf(r);
      if (!slots.length) continue;
      const { data: logged } = await admin.from('rhythm_sends').select('ritual_id, part, on_date').eq('rhythm_id', r.id).gte('on_date', addDays(today, -30));
      const has = new Set((logged ?? []).map((x: Row) => `${x.ritual_id}|${x.part}|${x.on_date}`));
      // Before a session, only for dates still to come that haven't been run.
      const { data: ran } = await admin.from('iterations').select('scheduled_for').eq('rhythm_id', r.id).is('parent_id', null).not('scheduled_for', 'is', null);
      const runDates = new Set((ran ?? []).map((x: Row) => x.scheduled_for));
      const replyTo = r.facilitator_id ? (await admin.from('memberships').select('email').eq('org_id', org.id).eq('user_id', r.facilitator_id).maybeSingle()).data?.email : null;
      for (const date of occurrences(r, addDays(today, -14), addDays(today, 15))) {
        for (const slot of slots) {
          if (has.has(`${slot.ritual_id}|${slot.part}|${date}`)) continue;
          if (slot.part === 'before' && (date < today || runDates.has(date))) continue;
          const due = dueAt(r, slot, date);
          // Due now, but not more than three days late: nothing old goes out when the switch is turned on.
          if (!due || due > now || due < `${addDays(today, -3)}T00:00`) continue;
          try {
            const res = await sendSlot(r, org, slot, date, { replyTo, preview });
            if (preview) { done.push(`${org.name} · ${r.name} · ${slot.part} ${slot.key} · ${date} (due ${due}): ${res.preview?.length ?? 0}${res.needsSession ? ', waiting for the session' : ''}`); continue; }
            if (res.needsSession && due > `${addDays(today, -1)}T00:00`) continue;   // wait up to a day for the session to close
            await admin.from('rhythm_sends').insert({ org_id: org.id, rhythm_id: r.id, ritual_id: slot.ritual_id, part: slot.part, on_date: date, recipients: res.sent });
            done.push(`${org.name} · ${r.name} · ${slot.part} · ${date}: ${res.sent}`);
          } catch (e) { console.error(r.name, slot.ritual_id, date, e); }
        }
      }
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
    const preview = !!(await req.json().catch(() => ({})))?.preview;
    return json({ now: nowMountain(), preview, sent: await sweep(preview) });
  }

  // Send now, by someone who runs the rhythm.
  const auth = req.headers.get('Authorization') ?? '';
  const asUser = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: 'Sign in first.' }, 401);
  const { rhythmId, ritualId, part, onDate, test, preview } = await req.json().catch(() => ({}));
  if (!rhythmId || !ritualId || !['before', 'after'].includes(part) || !/^\d{4}-\d{2}-\d{2}$/.test(onDate ?? '')) return json({ error: 'Say which rhythm, ritual, part and date.' }, 400);
  const { data: may } = await asUser.rpc('can_run_rhythm', { r: rhythmId });
  if (!may) return json({ error: 'Only whoever runs this rhythm can send it.' }, 403);
  const { data: r } = await admin.from('rhythms').select('*').eq('id', rhythmId).single();
  const { data: org } = await admin.from('organizations').select('*').eq('id', r.org_id).single();
  if (!test && !preview && !org.rhythm_emails_enabled) return json({ error: `Rhythm emails are off for ${org.name}. Send me a test still works.` }, 400);
  const slot = (await slotsOf(r)).find((s: Row) => s.ritual_id === ritualId && s.part === part);
  if (!slot) return json({ error: "That ritual isn't in this rhythm's Before or After." }, 400);
  const { data: me } = await admin.from('memberships').select('user_id, display_name, email').eq('org_id', r.org_id).eq('user_id', user.id).maybeSingle();
  const to = test ? (me ?? { user_id: user.id, display_name: user.user_metadata?.display_name, email: user.email }) : undefined;
  try {
    const res = await sendSlot(r, org, slot, onDate, { onlyTo: to, replyTo: me?.email ?? null, preview: !!preview });
    if (preview) return json(res);
    if (!test) {
      await admin.from('rhythm_sends').upsert({ org_id: org.id, rhythm_id: r.id, ritual_id: ritualId, part, on_date: onDate, recipients: res.sent, sent_by: user.id, sent_at: new Date().toISOString() },
        { onConflict: 'rhythm_id,ritual_id,part,on_date' });
    }
    return json({ sent: res.sent, test: !!test, needsSession: res.needsSession });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
