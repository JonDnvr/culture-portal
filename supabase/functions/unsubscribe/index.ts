// supabase/functions/unsubscribe/index.ts
// The address in an email's List-Unsubscribe header. For the tips emails (`t`), a mail app's one-click button POSTs here and the address is
// off at once. A GET changes nothing (mail scanners open links): it goes to the page with the button.
//
//   supabase functions deploy unsubscribe --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { APP_URL } from '../_shared/send.ts';
import { readUnsubscribe } from '../_shared/unsubscribe.js';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

// A member's link (`p`) turns off one email preference in one organization.
// A GET changes nothing: mail scanners open links.
async function member(req: Request, signed: string) {
  if (req.method !== 'POST') return Response.redirect(`${APP_URL}/?open=emailprefs`, 302);
  const t = await readUnsubscribe(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, signed);
  if (!t) return new Response('That link is not valid.', { status: 400 });
  const { error } = await admin.from('memberships').update({ [t.pref]: t.value }).eq('org_id', t.org).eq('user_id', t.user);
  return error ? new Response('Try again later.', { status: 500 }) : new Response('Unsubscribed.');
}

Deno.serve(async (req) => {
  const signed = new URL(req.url).searchParams.get('p');
  if (signed !== null) return member(req, signed);
  const token = new URL(req.url).searchParams.get('t') ?? '';
  if (req.method !== 'POST') return Response.redirect(`${APP_URL}/checks?unsubscribe=${encodeURIComponent(token)}`, 302);
  // No address is passed, so a missing token unsubscribes nobody.
  const { error } = await admin.rpc('campaign_unsubscribe', { p_token: token || null });
  return error ? new Response('Try again later.', { status: 500 }) : new Response('Unsubscribed.');
});
