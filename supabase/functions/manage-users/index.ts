// supabase/functions/manage-users/index.ts
// Creates and manages accounts. Account creation needs the service role key,
// which must never reach a browser, so it lives here. Every call re-checks the
// caller's own role with their own token before the service role does anything.
//
//   supabase functions deploy manage-users

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { APP_URL, plain, sendConfirm, sendNote, sendPasswordLink } from '../_shared/send.ts';
import { replyAddress } from '../_shared/confirm-mail.js';
import { welcomeMail } from '../_shared/welcome.js';
import { accentOf, addPerson, isConfirmed, sendInvite, NOT_CONFIRMED, type MailDeps } from '../_shared/accounts.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const isEmail = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);

/** The welcome note, sent whenever someone gains access. */
type Delivery = { sent: boolean; reason?: string };

/**
 * The welcome note, sent whenever someone gains access. Returns what happened
 * rather than failing silently, so the admin who added the person is told
 * when an email did not go out and why.
 */
async function sendWelcome(orgName: string, to: string, name: string, role: string, accent: string | null): Promise<Delivery> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return { sent: false, reason: 'RESEND_API_KEY is not set in Supabase secrets' };
  const from = Deno.env.get('STORY_FROM_EMAIL');
  if (!from) return { sent: false, reason: 'STORY_FROM_EMAIL is not set in Supabase secrets' };
  const mail = welcomeMail({ orgName, to, name, role, appUrl: Deno.env.get('PUBLIC_APP_URL') ?? '', password: true, accent });
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], ...mail })
    });
    if (!res.ok) {
      // Resend explains itself, e.g. "The horizonlinegroup.com domain is not verified".
      let reason = `Resend refused it (${res.status})`;
      try { reason = (await res.json())?.message ?? reason; } catch { /* keep the status */ }
      return { sent: false, reason };
    }
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: `Could not reach Resend: ${e instanceof Error ? e.message : e}` };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader) return json({ error: 'Not signed in' }, 401);

    const asUser = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false } }
    );

    const { data: { user: caller } } = await asUser.auth.getUser();
    if (!caller) return json({ error: 'Not signed in' }, 401);

    const { data: superRow } = await admin
      .from('platform_admins').select('user_id').eq('user_id', caller.id).maybeSingle();
    const isSuper = !!superRow;

    const { data: callerMembership } = await admin
      .from('memberships').select('org_id, role, display_name').eq('user_id', caller.id).maybeSingle();

    /** Champions manage their own organization; the super user manages any. */
    function assertCanManage(orgId: string) {
      if (isSuper) return;
      if (!callerMembership || callerMembership.org_id !== orgId)
        throw new Error('You can only manage your own organization');
      if (!['champion', 'owner'].includes(callerMembership.role))
        throw new Error('Only a culture champion can do that');
    }

    const body = await req.json();
    const { action } = body;
    const invites: MailDeps = { admin, appUrl: APP_URL, sendConfirm };
    // Named in the invitation, and where a reply to it goes. No name, no mention.
    const byName = callerMembership?.display_name ?? caller.user_metadata?.display_name;
    // An address standing in for a name is no name.
    const inviter = byName && !String(byName).includes('@') && caller.email ? { name: String(byName), email: caller.email } : undefined;

    if (action === 'create') {
      const { orgId, email, name, role } = body;
      const wantWelcome = body.sendWelcome !== false;   // defaults to yes
      assertCanManage(orgId);
      if (!isEmail(String(email ?? ''))) return json({ error: 'That email address does not look right' }, 400);
      if (role === 'owner' && !isSuper) return json({ error: 'Only the super user can assign the owner role' }, 403);

      const clean = String(email).trim().toLowerCase();
      // One account works in the portal and the surveys app. Someone who has one is invited, and says yes themselves.
      const has = ((await admin.rpc('account_by_email', { p_email: clean })).data ?? [])[0];
      if (has?.org_id === orgId) return json({ error: 'That person is already in this organization.' }, 400);
      // An account nobody has confirmed, and in no organization, is as good as new: they get the link below.
      if (has && (has.confirmed || has.org_id)) {
        const { data: to } = await admin.from('organizations').select('name, accent').eq('id', orgId).single();
        await admin.from('org_invites').delete().eq('org_id', orgId).eq('email', clean);
        const { data: inv, error: invErr } = await admin.from('org_invites')
          .insert({ org_id: orgId, email: clean, name: plain(name), role: role ?? 'member', team_id: body.teamId || null, created_by: caller.id }).select('token').single();
        if (invErr) return json({ error: invErr.message }, 400);
        const joining = plain(to?.name), by = plain(inviter?.name);
        const mail = await sendNote(clean, `Join the ${joining} Culture Portal`,
          [by ? `${by} invited you to join ${joining} on the Culture Portal.` : `You’ve been invited to join ${joining} on the Culture Portal.`,
            `The Culture Portal is where ${joining} keeps its values and behaviors, and practices them.`,
            'You already have an account with this email, so sign in with it and accept. Your own survey results stay private to you.'],
          { label: 'See the invitation', url: `${APP_URL}/?join=${inv.token}` }, 'The invitation works for 30 days.', by ? replyAddress(inviter!.email) : null, to?.accent);
        return json({ invited: true, email: clean, welcome: mail });
      }
      const { data: org } = await admin.from('organizations').select('name').eq('id', orgId).single();
      // No password is set or sent: the emailed link proves the address and they choose their own.
      const r = await addPerson(invites, { orgId, orgName: org?.name ?? 'your organization', email: clean, name: plain(name) || clean.split('@')[0],
        role: role ?? 'member', send: wantWelcome, userId: has?.id ?? null, inviter });
      return json(r.body, r.status);
    }

    if (action === 'send-welcome') {
      const { userId } = body;
      const { data: target } = await admin
        .from('memberships').select('org_id, role, display_name, email').eq('user_id', userId).maybeSingle();
      if (!target) return json({ error: 'No such person' }, 404);
      assertCanManage(target.org_id);
      const { data: org } = await admin.from('organizations').select('name, accent').eq('id', target.org_id).single();
      const unconfirmed = !(await isConfirmed(invites, userId));
      const welcome = unconfirmed
        ? await sendInvite(invites, { userId, orgId: target.org_id, email: target.email, name: target.display_name, orgName: org?.name ?? 'your organization', role: target.role, inviter })
        : await sendWelcome(org?.name ?? 'the', target.email, target.display_name, target.role, org?.accent ?? null);
      return json({ ok: true, welcome, unconfirmed });
    }

    if (action === 'set-role') {
      const { userId, role } = body;
      const { data: target } = await admin.from('memberships').select('org_id, role').eq('user_id', userId).maybeSingle();
      if (!target) return json({ error: 'No such person' }, 404);
      assertCanManage(target.org_id);
      if (role === 'owner' && !isSuper) return json({ error: 'Only the super user can assign the owner role' }, 403);
      if (userId === caller.id && !isSuper) return json({ error: 'You cannot change your own role' }, 403);

      const { error } = await admin.from('memberships').update({ role }).eq('user_id', userId);
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    if (action === 'reset-password') {
      const { userId, password } = body;
      const { data: target } = await admin.from('memberships').select('org_id, email').eq('user_id', userId).maybeSingle();
      if (!target) return json({ error: 'No such person' }, 404);
      assertCanManage(target.org_id);
      // A password set for them would be a way in for an address nobody has shown is theirs.
      if (!(await isConfirmed(invites, userId))) return json({ error: NOT_CONFIRMED }, 400);
      // Whoever sets a password can sign in with it. Survey results are private, so their owner resets it themselves.
      const { data: priv, error: privErr } = await admin.rpc('has_private_checks', { p_user: userId });
      if (privErr) return json({ error: privErr.message }, 400);
      if (priv && userId !== caller.id) {
        const { mail } = await sendPasswordLink(admin, { email: target.email, accent: await accentOf(admin, target.org_id), existing: true, next: 'portal', subject: 'Choose a new password', button: 'Choose a new password',
          lines: ['An admin in your organization asked us to help you reset your password.', 'Your account also holds your own survey results, so only you can choose the new one.'] });
        return mail.sent ? json({ ok: true, emailed: true }) : json({ error: `We could not send the reset link: ${mail.reason}` }, 502);
      }
      if (!password || String(password).length < 8) return json({ error: 'Use at least eight characters' }, 400);

      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    if (action === 'remove') {
      const { userId } = body;
      if (userId === caller.id) return json({ error: 'You cannot remove your own account' }, 403);
      const { data: target } = await admin.from('memberships').select('org_id').eq('user_id', userId).maybeSingle();
      if (!target) return json({ error: 'No such person' }, 404);
      assertCanManage(target.org_id);

      // They leave this organization and keep their account, which also works in the surveys app.
      const { error } = await admin.rpc('leave_org', { p_org: target.org_id, p_user: userId });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});
