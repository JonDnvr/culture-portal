// supabase/functions/checks/index.ts
// Invitations and reminders for a survey in the surveys app: a team's, or a leader asking for feedback. The person running it is checked with their own
// token; the emails go out in their name, with a personal link that is never tied to the answers.
//
//   supabase functions deploy checks

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { APP_URL, plain, sendNote } from '../_shared/send.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const isEmail = (s: string) => /^[^@\s<>"',;]+@[^@\s<>"',;]+\.[^@\s<>"',;]+$/.test(s) && s.length < 200;
const PER_DAY = 200;

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { data: { user } } = await admin.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer /, ''));
    if (!user) return json({ error: 'Sign in first.' }, 401);
    const { action, code, emails, team } = await req.json();
    const { data: s } = await admin.from('check_surveys').select('*').eq('code', String(code ?? '')).eq('owner_id', user.id).maybeSingle();
    if (!s) return json({ error: 'That survey was not found in your account.' }, 404);
    if (s.closed) return json({ error: 'This survey is closed.' }, 400);

    const { data: name } = await admin.rpc('account_name', { p_user: user.id });
    const { data: runner } = await admin.from('memberships').select('role').eq('user_id', user.id).limit(1).maybeSingle();
    const who = plain(name, 60) || (runner?.role === 'member' ? 'The person running this survey' : 'Your team leader'); const label = plain(s.label, 80) || 'the team';
    const { data: org } = s.org_id ? await admin.from('organizations').select('name, accent').eq('id', s.org_id).maybeSingle() : { data: null };
    const lead = { inspire: { name: 'Inspirational Leadership Check', n: 18, min: 7 }, maturity: { name: 'Leadership Maturity Check', n: 10, min: 4 } }[s.kind as string];
    const first = who.split(' ')[0];
    // Fewer than three asked (R11.34): results show from the first answer, and the email says so. Set before sending.
    let small = (await admin.rpc('check_small', { p_survey: s.id })).data === true;
    const SMALL_NOTE = 'Fewer than 3 people were asked, so results show as soon as one person answers. Others may be able to tell how you answered.';
    const leadMail = (to: string, token: string, again: boolean) => sendNote(to, `${again ? 'Reminder: ' : ''}${who} asked for your feedback`,
      [`${again ? 'A quick reminder. ' : ''}${who} would like to know how you see their leadership. It’s ${lead!.n} questions and takes about ${lead!.min} minutes. You don’t need an account.`,
        `${small ? `${first} sees answers without names. ${SMALL_NOTE}` : `${first} sees answers only once 3 people respond, without names.`} Comments are shown word for word. No one else sees them.`],
      { label: `Give ${first} feedback`, url: `${APP_URL}/checks?check=${s.kind}&code=${encodeURIComponent(s.code)}&t=${token}` }, 'If you don’t know the sender, ignore this email.', null, org?.accent);
    const mail = (to: string, token: string, again: boolean) => lead ? leadMail(to, token, again) : sendNote(to, `${again ? 'Reminder: ' : ''}${who} invited you to the Team Culture Check`,
      [`${again ? 'A quick reminder. ' : ''}${who} is asking everyone on “${label}” to rate how the team works today. It’s 24 questions and takes about 8 minutes. You don’t need an account.`,
        `${small ? `${who} sees answers without names. ${SMALL_NOTE}` : `${who} sees answers only once 3 people respond, without names.`} Comments are shown word for word.${org ? ` Combined scores also show in the ${plain(org.name, 80)} Culture Portal.` : ''}`],
      { label: 'Take the Team Culture Check', url: `${APP_URL}/checks?code=${encodeURIComponent(s.code)}&t=${token}` }, 'If you don’t know the sender, ignore this email.', null, org?.accent);
    // One allowance a day for each account, counting every email.
    const allowed = async () => (await admin.rpc('within_limit', { p_key: `checkmail:${user.id}`, p_max: PER_DAY, p_window: '1 day' })).data === true;
    const state = async () => (await admin.rpc('check_state_by_id', { p_survey: s.id })).data;

    if (action === 'invite') {
      const { data: have } = await admin.from('check_invites').select('email').eq('survey_id', s.id);
      const seen = new Set([...(have ?? []).map((x) => x.email), user.email?.toLowerCase()]);
      let list: string[] = []; let optedOut = 0;
      if (team) {
        // The team in the portal. Whoever runs the survey must still be a leader, or admin there, or on that team.
        const { data: me } = await admin.from('memberships').select('role, inactive').eq('user_id', user.id).eq('org_id', s.org_id ?? '00000000-0000-0000-0000-000000000000').maybeSingle();
        let may = !!me && ['leader', 'admin', 'champion', 'owner'].includes(me.role);
        if (!may && me && !me.inactive && s.team_id) {
          const [{ data: mine }, { data: full }] = await Promise.all([
            admin.from('team_members').select('user_id').eq('team_id', s.team_id).eq('user_id', user.id).is('left_on', null).limit(1),
            admin.rpc('access_full', { p_org: s.org_id })]);
          may = !!mine?.length && full === true;
        }
        if (!s.team_id || !may) return json({ error: 'Only someone on the team, a leader, or an admin can invite the team.' }, 403);
        const { data: on } = await admin.from('team_members').select('user_id').eq('team_id', s.team_id).is('left_on', null);
        const { data: people } = await admin.from('memberships').select('email, inactive, email_opt_out').eq('org_id', s.org_id).in('user_id', (on ?? []).map((x) => x.user_id));
        for (const p of people ?? []) {
          const e = String(p.email ?? '').toLowerCase();
          if (p.inactive || !isEmail(e) || e === user.email?.toLowerCase()) continue;
          if (p.email_opt_out) { optedOut += 1; continue; }
          list.push(e);
        }
      } else list = (Array.isArray(emails) ? emails : []).map((e) => String(e).trim().toLowerCase()).slice(0, PER_DAY);

      // The number this batch brings it to, known before the first email goes. Three or more is recorded at once, so
      // results can't open early if the rest fail to send.
      const fresh = new Set(list.filter((e) => isEmail(e) && !seen.has(e))).size;
      const planned = (have?.length ?? 0) + fresh;
      if (planned >= 3) { small = false; await admin.rpc('note_asked', { p_id: s.id, p_n: planned }); }
      else if (planned > 0) {
        const { data: high } = await admin.from('asked_high').select('n').eq('id', s.id).maybeSingle();
        const { count: answers } = await admin.from('check_answers').select('id', { count: 'exact', head: true }).eq('survey_id', s.id);
        const { count: back } = await admin.from('check_invites').select('id', { count: 'exact', head: true }).eq('survey_id', s.id).eq('responded', true);
        small = (high?.n ?? 0) < 3 && (answers ?? 0) <= (back ?? 0);
      }
      let sent = 0; let reason = ''; const skipped: string[] = [];
      for (const e of list) {
        if (seen.has(e)) continue;
        seen.add(e);
        if (!isEmail(e)) { skipped.push(e); continue; }
        if (!(await allowed())) { reason = `You can send ${PER_DAY} emails a day. The rest weren’t sent.`; break; }
        const { data: row, error } = await admin.from('check_invites').insert({ survey_id: s.id, email: e }).select('id, token').single();
        if (error) { skipped.push(e); continue; }
        const r = await mail(e, row.token, false);
        if (r.sent) sent += 1; else { await admin.from('check_invites').delete().eq('id', row.id); skipped.push(e); reason = r.reason ?? ''; }
      }
      return json({ state: await state(), sent, skipped, optedOut, reason });
    }

    if (action === 'remind') {
      const { data: rows } = await admin.from('check_invites').select('id, email, token, sent_at, reminded_at').eq('survey_id', s.id).eq('responded', false);
      const dayAgo = Date.now() - 20 * 3600 * 1000;
      const due = (rows ?? []).filter((r) => new Date(r.reminded_at ?? r.sent_at).getTime() < dayAgo);
      if (!due.length && rows?.length) return json({ error: 'Everyone still to answer had an email in the last day. Try again tomorrow.' }, 400);
      let count = 0;
      for (const r of due) {
        if (!(await allowed())) break;
        if ((await mail(r.email, r.token, true)).sent) { count += 1; await admin.from('check_invites').update({ reminded_at: new Date().toISOString() }).eq('id', r.id); }
      }
      return json({ state: await state(), count });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) { return json({ error: e instanceof Error ? e.message : String(e) }, 400); }
});
