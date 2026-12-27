// supabase/functions/optin/index.ts
// The free checks' email opt-in. An address joins the list only when it is shown to be its owner's: signed in from a
// link emailed to it, a personal invitation sent to it, or the button in the email sent here. It never sees a score, and an invitation's
// token is only passed on to be compared.
//
//   supabase functions deploy optin --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { APP_URL, sendNote } from '../_shared/send.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

/** How a session began. Only read from a token the auth server has just accepted. */
const methods = (token: string) => {
  try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).amr ?? []; } catch { return []; }
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { email, wording, check, source, invite } = await req.json();
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
    const { data: { user } } = await admin.auth.getUser(token).catch(() => ({ data: { user: null } }));
    const { data, error } = await admin.rpc('campaign_optin', {
      p_email: String(email ?? ''), p_wording: String(wording ?? ''), p_check: String(check ?? ''), p_source: source ?? {},
      p_invite: invite ? String(invite) : null, p_user: user?.id ?? null, p_amr: user ? methods(token) : [], p_ip: (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
    });
    if (error) return json({ error: error.message }, 400);
    if (data.status === 'joined') return json({ status: 'joined' });
    const mail = await sendNote(data.email, 'Confirm your email for Horizon Line Group',
      ['You’re getting this because someone, probably you, asked Horizon Line Group to email this address occasional tips on building team culture, after a free check on our site.',
        'Press the button, then confirm on the page. Until you do, you won’t be on the list.'],
      { label: 'Confirm my email', url: `${APP_URL}/checks?confirm=${data.token}` },
      'The link works once, for 7 days. If you didn’t ask for this, ignore this email and we won’t send you the tips.');
    if (!mail.sent) return json({ error: 'We could not send the email. Try again in a few minutes.' }, 502);
    return json({ status: 'check-email' });
  } catch (e) { return json({ error: e instanceof Error ? e.message : String(e) }, 400); }
});
