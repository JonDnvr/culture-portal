// supabase/functions/optin/index.ts
// The free checks' email opt-in. An address joins the list only when it is shown to be its owner's: signed in from a
// link emailed to it, a personal invitation sent to it, or the button in the email sent here. It never sees a score, and an invitation's
// token is only passed on to be compared.
//
//   supabase functions deploy optin --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { APP_URL } from '../_shared/send.ts';
import { confirmEmail } from '../_shared/confirmEmail.js';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

/** Its own layout, with the button first, so not the shared one-button note. */
async function sendConfirm(to: string, token: string) {
  const key = Deno.env.get('RESEND_API_KEY'); const from = Deno.env.get('STORY_FROM_EMAIL');
  if (!key || !from) return false;
  try {
    return (await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], ...confirmEmail(`${APP_URL}/checks?confirm=${token}`) })
    })).ok;
  } catch { return false; }
}

/** How a session began. Only read from a token the auth server has just accepted. */
const methods = (token: string) => {
  try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).amr ?? []; } catch { return []; }
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { email, wording, check, source, invite, renew } = await req.json();
    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
    const UNSENT = 'We could not send the email. Try again in a few minutes.';
    // "Send me a new link" on an expired one. It goes to the address on file, which the browser is never told.
    if (renew) {
      const { data, error } = await admin.rpc('campaign_renew', { p_token: String(renew), p_ip: ip });
      if (error) return json({ error: error.message }, 400);
      if (data.status === 'gone') return json({ status: 'gone' });
      if (await sendConfirm(data.email, data.token)) return json({ status: 'check-email' });
      await admin.rpc('campaign_unrenew', { p_new: data.token, p_old: String(renew) });
      return json({ error: UNSENT }, 502);
    }
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
    const { data: { user } } = await admin.auth.getUser(token).catch(() => ({ data: { user: null } }));
    const { data, error } = await admin.rpc('campaign_optin', {
      p_email: String(email ?? ''), p_wording: String(wording ?? ''), p_check: String(check ?? ''), p_source: source ?? {},
      p_invite: invite ? String(invite) : null, p_user: user?.id ?? null, p_amr: user ? methods(token) : [], p_ip: ip
    });
    if (error) return json({ error: error.message }, 400);
    if (data.status === 'joined') return json({ status: 'joined' });
    if (!(await sendConfirm(data.email, data.token))) return json({ error: UNSENT }, 502);
    return json({ status: 'check-email' });
  } catch (e) { return json({ error: e instanceof Error ? e.message : String(e) }, 400); }
});
