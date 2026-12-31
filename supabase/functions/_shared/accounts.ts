// Opening accounts only for addresses shown to be their owner's: new trials, requests to join and free check accounts
// (the signup function) and people an admin adds (manage-users). Each gets one of our own links (the email_links
// table). Everything outside is passed in, so the tests run these rules as they are.

import { confirmMail } from './confirm-mail.js';
import { planChoice, planScreen } from './planChoice.js';

export type Reply = { status: number; body: Record<string, unknown> };
type Mail = { sent: boolean; reason?: string };
export type Kind = 'trial' | 'invite' | 'join' | 'account';

// deno-lint-ignore no-explicit-any
type Any = any;
const reply = (body: Record<string, unknown>, status = 200): Reply => ({ status, body });

export const HAVE_ONE = 'That email already has an account. Sign in with it first, or choose Forgot password.';
export const NOT_CONFIRMED = 'They haven’t confirmed their email yet, so there is no password to set. Send the invitation again instead.';
export const NOT_SENT = 'We could not send the email. Try again in a few minutes.';
/** What the page says when a link can't be used, by its state. */
export const DEAD: Record<string, string> = {
  used: 'This link was already used. Sign in with your email and password.',
  removed: 'This invitation has been withdrawn, so it can’t be renewed. Ask an admin in the organization if you still need it.',
  expired: 'This link has expired. Links last 4 days.',
  unknown: 'This link no longer works. If you asked for another, use the newest email.'
};

/** The last day of a trial that opens at this moment: today and 29 more. */
export const trialEndsOn = (now: number) => new Date(now + 29 * 86400000).toISOString().slice(0, 10);

export type MailDeps = {
  admin: Any;
  appUrl: string;
  ip?: string;
  sendConfirm: (to: string, mail: ReturnType<typeof confirmMail>, url: string, accent?: string | null) => Promise<Mail>;
};
export type LinkDeps = MailDeps & {
  ip: string;
  /** Creates the account, organization and everything in it. The 30 days start when this runs. */
  open: (f: { email: string; password: string; orgName: string; subtitle: string; championName: string; source: unknown }) => Promise<{ org?: Any; error?: string }>;
  /** A session begun from an emailed link, as these all are. */
  signIn: (email: string) => Promise<unknown>;
};

type Details = { name?: string; role?: string; orgName?: string; subtitle?: string; source?: unknown; next?: string; check?: string; choice?: unknown; inviter?: Inviter };
type Inviter = { name: string; email: string };

/** The organization's color as it is now, for an email's button; none without an organization. */
export async function accentOf(admin: Any, orgId?: string | null): Promise<string | null> {
  if (!orgId) return null;
  return (await admin.from('organizations').select('accent').eq('id', orgId).maybeSingle()).data?.accent ?? null;
}

const send = async (d: MailDeps, kind: Kind, email: string, token: string, details: Details, orgId?: string | null) =>
  d.sendConfirm(email, confirmMail(kind, details), `${d.appUrl}/?verify=${token}`, await accentOf(d.admin, orgId));

/** Makes a new link (the earlier one of its kind stops working) and emails it. */
export async function sendLink(d: MailDeps, kind: Kind, o: { email: string; userId?: string | null; orgId?: string | null; details: Details }): Promise<Mail> {
  const { data, error } = await d.admin.rpc('link_hold', { p_kind: kind, p_email: o.email, p_user: o.userId ?? null, p_org: o.orgId ?? null, p_details: o.details });
  if (error) return { sent: false, reason: error.message };
  return send(d, kind, o.email, data.token, o.details, o.orgId);
}

/** An account nobody can sign in to yet: no password, address unconfirmed. */
export async function unconfirmedUser(d: { admin: Any }, email: string, name: string): Promise<string> {
  const { data, error } = await d.admin.auth.admin.createUser({ email, email_confirm: false, user_metadata: { display_name: name || email.split('@')[0] } });
  if (error) throw new Error(error.message);
  return data.user.id;
}

/* ------------------------------------------------------------ a new trial */

/** The form, for someone not signed in. Also "send it again". */
export async function startTrial(d: LinkDeps, f: { email: string; orgName: string; subtitle?: string; championName: string; source?: unknown; invite?: string; choice?: unknown }): Promise<Reply> {
  const has = ((await d.admin.rpc('account_by_email', { p_email: f.email })).data ?? [])[0];
  if (has) return reply({ error: HAVE_ONE }, 400);
  const source = f.source && typeof f.source === 'object' && JSON.stringify(f.source).length <= 1000 ? f.source : {};
  const details = { name: f.championName.slice(0, 200), orgName: f.orgName.slice(0, 200), subtitle: String(f.subtitle ?? '').slice(0, 200), source, ...(planChoice(f.choice) ? { choice: planChoice(f.choice) } : {}) };
  const { data, error } = await d.admin.rpc('link_hold', { p_kind: 'trial', p_email: f.email, p_details: details, p_invite: f.invite ? String(f.invite) : null, p_ip: d.ip });
  if (error) return reply({ error: error.message }, /Too many/.test(error.message) ? 429 : 400);
  // They came through our own email to this address: nothing more to prove.
  if (data.proven) return reply({ status: 'confirm', token: data.token });
  if (!(await send(d, 'trial', f.email, data.token, details)).sent) return reply({ error: NOT_SENT }, 502);
  return reply({ status: 'check-email', email: f.email });
}

/* ------------------------------------------------------ the page behind a link */

export async function linkInfo(d: LinkDeps, token: string): Promise<Reply> {
  const { data, error } = await d.admin.rpc('link_state', { p_token: token });
  if (error) return reply({ error: error.message }, 400);
  // A link that can't be used says nothing about whose it was.
  if (data.state !== 'live') return reply({ state: data.state, message: DEAD[data.state] ?? DEAD.unknown });
  return reply({ state: 'live', kind: data.kind, email: data.email, name: data.details.name ?? '', orgName: data.org_name });
}

/** The button on that page. */
export async function openLink(d: LinkDeps, token: string, password: string): Promise<Reply> {
  if (password.length < 8) return reply({ error: 'Choose a password of at least eight characters' }, 400);
  const { data: l, error } = await d.admin.rpc('link_claim', { p_token: token });
  if (error) return reply({ error: error.message }, 400);
  if (l.state !== 'live') return reply({ error: DEAD[l.state] ?? DEAD.unknown, state: l.state }, 410);
  const x: Details = l.details;
  let done: { org?: Any; error?: string };
  try {
    if (l.kind === 'trial') {
      const has = ((await d.admin.rpc('account_by_email', { p_email: l.email })).data ?? [])[0];
      done = has ? { error: HAVE_ONE }
        : await d.open({ email: l.email, password, orgName: x.orgName!, subtitle: x.subtitle ?? '', championName: x.name!, source: x.source });
    } else {
      const r = await d.admin.auth.admin.updateUserById(l.user_id, { password, email_confirm: true });
      done = r.error ? { error: r.error.message } : {};
    }
  } catch (e) { done = { error: e instanceof Error ? e.message : String(e) }; }
  await d.admin.rpc('link_settle', { p_token: token, p_done: !done.error });
  if (done.error) return reply({ error: done.error }, 400);
  const next = x.next === 'checks' ? (['team', 'culture', 'inspire', 'maturity'].includes(x.check ?? '') ? `/checks?check=${x.check}&account=1` : '/checks?account=1') : planScreen(x.choice);
  return reply({ org: done.org, next, session: await d.signIn(l.email) });
}

/** "Send me a new link", from the page an expired one opens. It only ever goes to the original address. */
export async function renewLink(d: LinkDeps, token: string): Promise<Reply> {
  const { data, error } = await d.admin.rpc('link_renew', { p_token: token, p_ip: d.ip });
  if (error) return reply({ error: error.message }, /Too many/.test(error.message) ? 429 : 400);
  if (data.state !== 'renewed') return reply({ error: DEAD[data.state] ?? DEAD.unknown, state: data.state }, 410);
  // The renewed link's answer names no organization; its row does.
  const row = (await d.admin.from('email_links').select('org_id').eq('email', data.email).eq('kind', data.kind).maybeSingle()).data;
  const mail = await send(d, data.kind, data.email, data.token, { ...data.details, orgName: data.org_name }, row?.org_id);
  // The new token never goes to the browser: only the inbox gets it.
  if (!mail.sent) {
    await d.admin.rpc('link_restore', { p_old: token, p_new: data.token });
    return reply({ error: NOT_SENT }, 502);
  }
  return reply({ ok: true });
}

/* ------------------------------------------------------ an admin's people */

export type Invite = { email: string; userId: string; orgId: string; name: string; orgName: string; role: string; inviter?: Inviter };

export const sendInvite = (d: MailDeps, o: Invite): Promise<Mail> =>
  sendLink(d, 'invite', { email: o.email, userId: o.userId, orgId: o.orgId, details: { name: o.name, orgName: o.orgName, role: o.role, ...(o.inviter ? { inviter: o.inviter } : {}) } });

export async function isConfirmed(d: { admin: Any }, userId: string): Promise<boolean> {
  const { data, error } = await d.admin.auth.admin.getUserById(userId);
  if (error) throw new Error(error.message);
  return !!data.user?.email_confirmed_at;
}

/**
 * Someone new to the portal, in the organization with their role at once but unable to sign in. userId is an account
 * left unconfirmed earlier, if there is one.
 */
export async function addPerson(d: MailDeps, o: { orgId: string; orgName: string; email: string; name: string; role: string; send: boolean; userId?: string | null; inviter?: Inviter }): Promise<Reply> {
  let id = o.userId ?? null;
  if (!id) {
    try { id = await unconfirmedUser(d, o.email, o.name); } catch (e) { return reply({ error: e instanceof Error ? e.message : String(e) }, 400); }
  }
  const { error: memErr } = await d.admin.from('memberships').insert({ org_id: o.orgId, user_id: id, role: o.role, display_name: o.name, email: o.email });
  if (memErr) {
    if (!o.userId) await d.admin.auth.admin.deleteUser(id);
    return reply({ error: memErr.message }, 400);
  }
  const welcome = o.send ? await sendInvite(d, { ...o, userId: id! }) : { sent: false, reason: 'not requested' };
  return reply({ id, email: o.email, role: o.role, unconfirmed: true, welcome });
}
