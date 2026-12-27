// supabase/functions/unsubscribe/index.ts
// The address in a tips email's List-Unsubscribe header. A mail app's one-click button POSTs here and the address is
// off at once. A GET changes nothing (mail scanners open links): it goes to the page with the button.
//
//   supabase functions deploy unsubscribe --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { APP_URL } from '../_shared/send.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  const token = new URL(req.url).searchParams.get('t') ?? '';
  if (req.method !== 'POST') return Response.redirect(`${APP_URL}/checks?unsubscribe=${encodeURIComponent(token)}`, 302);
  // No address is passed, so a missing token unsubscribes nobody.
  const { error } = await admin.rpc('campaign_unsubscribe', { p_token: token || null });
  return error ? new Response('Try again later.', { status: 500 }) : new Response('Unsubscribed.');
});
