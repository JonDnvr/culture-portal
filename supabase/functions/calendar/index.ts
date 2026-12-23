// supabase/functions/calendar/index.ts
// R11.3 A person's sessions as a calendar feed. Google, Outlook and Apple read
// it every few hours from the private link the portal made for them:
//   GET /functions/v1/calendar/<48 characters>.ics
// The link is the only key, so it carries very little: session names, times
// and a link to the portal, for that one person. Only the link's fingerprint
// is stored, and turning the link off in Email preferences stops it at once.
//
//   supabase functions deploy calendar --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { feedFor } from '../_shared/calendar.js';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const APP_URL = (Deno.env.get('PUBLIC_APP_URL') ?? '').replace(/\/+$/, '');
// deno-lint-ignore no-explicit-any
type Row = any;

const gone = () => new Response('This calendar link no longer works. Open the portal to make a new one.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
const sha = async (t: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');

Deno.serve(async (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Not allowed', { status: 405 });
  const token = new URL(req.url).pathname.match(/\/([0-9a-f]{48})(?:\.ics)?$/)?.[1];
  if (!token) return gone();
  const { data: l } = await admin.from('calendar_links').select('id, org_id, user_id').eq('token_hash', await sha(token)).maybeSingle();
  if (!l) return gone();
  const [{ data: m }, { data: org }] = await Promise.all([
    admin.from('memberships').select('inactive').eq('org_id', l.org_id).eq('user_id', l.user_id).maybeSingle(),
    admin.from('organizations').select('name, rhythms_enabled').eq('id', l.org_id).single()
  ]);
  if (!m || m.inactive) return gone();

  const [{ data: rhythms }, { data: inTeams }, { data: named }, { data: rsvps }] = await Promise.all([
    org.rhythms_enabled ? admin.from('rhythms').select('*').eq('org_id', l.org_id).eq('archived', false) : Promise.resolve({ data: [] as Row[] }),
    admin.from('team_members').select('team_id, joined_on, left_on').eq('user_id', l.user_id).eq('org_id', l.org_id),
    admin.from('rhythm_people').select('rhythm_id').eq('user_id', l.user_id),
    admin.from('rhythm_rsvps').select('rhythm_id, on_date').eq('user_id', l.user_id).eq('response', 'declined')
  ]);
  const byName = new Set((named ?? []).map((x: Row) => x.rhythm_id));
  const mine = (rhythms ?? []).map((r: Row) => {
    if (r.facilitator_id === l.user_id || r.audience === 'org') return { ...r, mine: () => true };
    if (r.audience === 'team') {
      const spans = (inTeams ?? []).filter((t: Row) => t.team_id === r.team_id);
      return spans.length ? { ...r, mine: (d: string) => spans.some((t: Row) => (!t.joined_on || t.joined_on <= d) && (!t.left_on || t.left_on > d)) } : null;
    }
    return byName.has(r.id) ? { ...r, mine: () => true } : null;
  }).filter(Boolean);

  const body = feedFor({
    orgName: org.name, rhythms: mine, declined: new Set((rsvps ?? []).map((x: Row) => `${x.rhythm_id}|${x.on_date}`)),
    today: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' }),
    stamp: new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''),
    link: (id: string) => `${APP_URL}/record/rhythm/${id}`
  });
  // Read once, the link is on a calendar: the portal stops offering it.
  await admin.from('calendar_links').update({ last_read_at: new Date().toISOString() }).eq('id', l.id);
  return new Response(req.method === 'HEAD' ? null : body, {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="sessions.ics"', 'Cache-Control': 'private, no-cache', 'X-Robots-Tag': 'noindex' }
  });
});
