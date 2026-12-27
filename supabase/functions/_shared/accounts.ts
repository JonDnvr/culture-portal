// Opening accounts only for addresses shown to be their owner's: new trials (the signup function) and people an admin
// adds (manage-users). Everything outside is passed in, so the tests run these rules as they are.

import { plain } from './plain.js';

export type Reply = { status: number; body: Record<string, unknown> };
type Mail = { sent: boolean; reason?: string };

// deno-lint-ignore no-explicit-any
type Any = any;
const reply = (body: Record<string, unknown>, status = 200): Reply => ({ status, body });

export const HAVE_ONE = 'That email already has an account. Sign in with it first, or choose Forgot password.';
export const LINK_GONE = 'This link no longer works. It was already used, replaced by a newer one, or has expired.';
export const NOT_CONFIRMED = 'They haven’t confirmed their email yet, so there is no password to set. Send the invitation again instead.';

/* ------------------------------------------------------------ a new trial */

/** The last day of a trial that opens at this moment: today and 29 more. */
export const trialEndsOn = (now: number) => new Date(now + 29 * 86400000).toISOString().slice(0, 10);

export type TrialDeps = {
  admin: Any;
  appUrl: string;
  ip: string;
  send: (to: string, subject: string, lines: string[], button: { label: string; url: string }, foot: string) => Promise<Mail>;
  /** Creates the account, organization and everything in it. The 30 days start when this runs. */
  open: (f: { email: string; password: string; orgName: string; subtitle: string; championName: string; source: unknown }) => Promise<{ org?: Any; error?: string }>;
  signIn: (email: string, password: string) => Promise<unknown>;
};

export function trialMail(name: string, orgName: string) {
  return {
    subject: 'Confirm your email to start your Culture Portal trial',
    lines: [`${plain(name)}, one step left before ${plain(orgName)} has its Culture Portal.`,
      'Press the button, then choose your password on the page. Your 30-day free trial starts then, not before.',
      'Build your culture in 30 days. Keep it, whether or not you subscribe.'],
    button: 'Confirm and open my portal',
    foot: 'The link works once, for 3 days. If you didn’t ask for this, ignore this email and nothing is created.'
  };
}

/** The form, for someone not signed in. Also "send it again": the newest link replaces the earlier one. */
export async function startTrial(d: TrialDeps, f: { email: string; orgName: string; subtitle?: string; championName: string; source?: unknown; invite?: string }): Promise<Reply> {
  const has = ((await d.admin.rpc('account_by_email', { p_email: f.email })).data ?? [])[0];
  if (has) return reply({ error: HAVE_ONE }, 400);
  const { data, error } = await d.admin.rpc('signup_hold', {
    p_email: f.email, p_org: f.orgName.slice(0, 200), p_subtitle: String(f.subtitle ?? '').slice(0, 200), p_name: f.championName.slice(0, 200),
    p_source: f.source ?? {}, p_invite: f.invite ? String(f.invite) : null, p_ip: d.ip
  });
  if (error) return reply({ error: error.message }, /Too many/.test(error.message) ? 429 : 400);
  // They came through our own email to this address: nothing more to prove.
  if (data.proven) return reply({ status: 'confirm', token: data.token });
  const m = trialMail(f.championName, f.orgName);
  const mail = await d.send(f.email, m.subject, m.lines, { label: m.button, url: `${d.appUrl}/?trial=${data.token}` }, m.foot);
  if (!mail.sent) return reply({ error: 'We could not send the email. Try again in a few minutes.' }, 502);
  return reply({ status: 'check-email', email: f.email });
}

/** For the page behind the link. */
export async function trialInfo(d: TrialDeps, token: string): Promise<Reply> {
  const { data, error } = await d.admin.rpc('signup_peek', { p_token: token });
  if (error) return reply({ error: error.message }, 400);
  return data ? reply({ email: data.email, orgName: data.org_name, championName: data.champion_name }) : reply({ error: LINK_GONE }, 410);
}

/** The button on that page. */
export async function openTrial(d: TrialDeps, token: string, password: string): Promise<Reply> {
  if (password.length < 8) return reply({ error: 'Choose a password of at least eight characters' }, 400);
  const { data: p, error } = await d.admin.rpc('signup_claim', { p_token: token });
  if (error) return reply({ error: error.message }, 400);
  if (!p) return reply({ error: LINK_GONE }, 410);
  let opened: { org?: Any; error?: string };
  try {
    const has = ((await d.admin.rpc('account_by_email', { p_email: p.email })).data ?? [])[0];
    opened = has ? { error: HAVE_ONE }
      : await d.open({ email: p.email, password, orgName: p.org_name, subtitle: p.subtitle, championName: p.champion_name, source: p.source });
  } catch (e) { opened = { error: e instanceof Error ? e.message : String(e) }; }
  await d.admin.rpc('signup_settle', { p_token: token, p_opened: !opened.error });
  if (opened.error) return reply({ error: opened.error }, 400);
  return reply({ org: opened.org, session: await d.signIn(p.email, password) });
}

/* ------------------------------------------------------ an admin's people */

export type InviteDeps = {
  admin: Any;
  passwordLink: (o: { email: string; name: string; existing: boolean; next: 'portal'; subject: string; lines: string[]; button: string; foot: string }) => Promise<{ id: string | null; mail: Mail }>;
};

export function inviteMail(name: string, orgName: string, role: string) {
  return {
    subject: `You’re invited to the ${plain(orgName)} Culture Portal`,
    lines: [`${plain(name)}, you’ve been added to ${plain(orgName)} on the Culture Portal as ${/^[aeiou]/i.test(role) ? 'an' : 'a'} ${role}.`,
      'Confirm this is your email by choosing your password. Then the portal opens.',
      'Inside, you’ll find the purpose and values, the behavior being practiced this week, every behavior with coaching tips, and a place to recognize people by name.'],
    button: 'Choose a password',
    foot: 'The link works once, for about an hour. If it has expired, choose Forgot password on the sign-in page, or ask your admin to send it again. If you didn’t expect this, ignore it.'
  };
}

/** The link that both proves the address and lets its owner choose the password. */
export async function sendInvite(d: InviteDeps, o: { email: string; name: string; orgName: string; role: string }): Promise<Mail> {
  const m = inviteMail(o.name, o.orgName, o.role);
  return (await d.passwordLink({ email: o.email, name: o.name, existing: false, next: 'portal', subject: m.subject, lines: m.lines, button: m.button, foot: m.foot })).mail;
}

export async function isConfirmed(d: InviteDeps, userId: string): Promise<boolean> {
  const { data, error } = await d.admin.auth.admin.getUserById(userId);
  if (error) throw new Error(error.message);
  return !!data.user?.email_confirmed_at;
}

/**
 * Someone new to the portal: an account nobody can sign in to yet (no password, address unconfirmed), in the
 * organization with their role at once. userId is an account left unconfirmed earlier, if there is one.
 */
export async function addPerson(d: InviteDeps, o: { orgId: string; orgName: string; email: string; name: string; role: string; send: boolean; userId?: string | null }): Promise<Reply> {
  let id = o.userId ?? null;
  if (!id) {
    const { data, error } = await d.admin.auth.admin.createUser({ email: o.email, email_confirm: false, user_metadata: { display_name: o.name } });
    if (error) return reply({ error: error.message }, 400);
    id = data.user.id;
  }
  const { error: memErr } = await d.admin.from('memberships').insert({ org_id: o.orgId, user_id: id, role: o.role, display_name: o.name, email: o.email });
  if (memErr) {
    if (!o.userId) await d.admin.auth.admin.deleteUser(id);
    return reply({ error: memErr.message }, 400);
  }
  const welcome = o.send ? await sendInvite(d, o) : { sent: false, reason: 'not requested' };
  return reply({ id, email: o.email, role: o.role, unconfirmed: true, welcome });
}
