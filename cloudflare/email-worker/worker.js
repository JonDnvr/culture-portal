// Cloudflare email worker for replies by email (R9.5).
// Email Routing's catch-all on dudleywinston.com hands every message here.
// reply+<token>@ goes to production, staging+<token>@ to staging; the
// Supabase email-inbound function does the rest. Anything else is refused.
//
//   cd cloudflare/email-worker
//   npx wrangler deploy
//   npx wrangler secret put PROD_SECRET      (production's INBOUND_SECRET)
//   npx wrangler secret put STAGING_SECRET   (staging's INBOUND_SECRET)

export default {
  async email(message, env) {
    const to = String(message.to || '').toLowerCase();
    const prefix = to.split('@')[0].split('+')[0];
    const target = prefix === 'reply' ? env.PROD_URL : prefix === 'staging' ? env.STAGING_URL : null;
    const secret = prefix === 'reply' ? env.PROD_SECRET : env.STAGING_SECRET;
    if (!target || !secret || !to.includes('+')) { message.setReject('There is no mailbox at this address.'); return; }
    const raw = await new Response(message.raw).arrayBuffer();
    const res = await fetch(target, {
      method: 'POST',
      headers: { 'content-type': 'message/rfc822', 'x-inbound-secret': secret, 'x-envelope-to': message.to, 'x-envelope-from': message.from },
      body: raw
    });
    if (!res.ok) message.setReject(`The portal could not take this reply right now (${res.status}). Please answer in the portal.`);
  }
};
