// One short email with a button, through Resend, for account links and invitations.
import { buttonColors } from './button.js';
import { plain } from './plain.js';
import { htmlDoc, oneLine } from './html-text.js';
import { renderConfirm } from './confirm-mail.js';

export const APP_URL = (Deno.env.get('PUBLIC_APP_URL') ?? 'https://culture-portal.horizonlinegroup.com').replace(/\/+$/, '');

const esc = (t: unknown) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export { plain };

export async function sendNote(to: string, subject: string, lines: string[], button: { label: string; url: string }, foot = '', replyTo: string | null = null, accent: string | null = null): Promise<{ sent: boolean; reason?: string }> {
  const c = buttonColors(accent);
  const key = Deno.env.get('RESEND_API_KEY'); const from = Deno.env.get('STORY_FROM_EMAIL');
  if (!key || !from) return { sent: false, reason: 'Email is not set up' };
  const html = htmlDoc(subject, `<div style="font-family:Arial,sans-serif;max-width:560px;line-height:1.55;color:#1F2A37;font-size:15px">
${lines.map((l) => `<p>${esc(l)}</p>`).join('')}
<p style="margin:22px 0"><a href="${esc(button.url)}" style="background:${c.fill};color:${c.text};text-decoration:none;font-weight:700;padding:12px 22px;border-radius:8px;display:inline-block">${esc(button.label)}</a></p>
${foot ? `<p style="font-size:13px;color:#5B6570">${esc(foot)}</p>` : ''}<p style="font-size:12px;color:#5B6570">Horizon Line Group</p></div>`);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], ...(replyTo ? { reply_to: replyTo } : {}), subject: oneLine(subject), html, text: `${lines.join('\n\n')}\n\n${button.label}: ${button.url}${foot ? `\n\n${foot}` : ''}\n\nHorizon Line Group` })
    });
    if (res.ok) return { sent: true };
    let reason = `The email service refused it (${res.status})`;
    try { reason = (await res.json())?.message ?? reason; } catch { /* keep the status */ }
    return { sent: false, reason };
  } catch (e) { return { sent: false, reason: e instanceof Error ? e.message : String(e) }; }
}

/**
 * An email that proves the address and lets its owner choose a password. The link opens a page of ours and is used
 * only when they press the button there, so a mail scanner that opens links can't use it up.
 */
// deno-lint-ignore no-explicit-any
export async function sendPasswordLink(admin: any, o: { email: string; name?: string; existing: boolean; next?: 'portal' | 'checks'; check?: string; subject: string; lines: string[]; button: string; foot?: string; accent?: string | null }) {
  const type = o.existing ? 'recovery' : 'invite';
  const { data, error } = await admin.auth.admin.generateLink({ type, email: o.email, ...(o.existing ? {} : { options: { data: { display_name: o.name || o.email.split('@')[0] } } }) });
  if (error) return { id: null, mail: { sent: false, reason: error.message } };
  const url = `${APP_URL}/checks?k=${encodeURIComponent(data.properties.hashed_token)}&kt=${type}${o.next === 'portal' ? '&next=portal' : ''}${['team', 'culture', 'inspire', 'maturity'].includes(o.check ?? '') ? `&check=${o.check}` : ''}`;
  const mail = await sendNote(o.email, o.subject, o.lines, { label: o.button, url }, o.foot ?? 'The link works once, for about an hour. If you didn’t ask for this, ignore it.', null, o.accent ?? null);
  return { id: data.user?.id ?? null, mail };
}

/** A link that confirms a new account: see confirm-mail.js for how it looks. */
export async function sendConfirm(to: string, mail: { subject: string; heading: string; button: string; lines: string[]; foot: string; replyTo?: string }, url: string, accent: string | null = null): Promise<{ sent: boolean; reason?: string }> {
  const key = Deno.env.get('RESEND_API_KEY'); const from = Deno.env.get('STORY_FROM_EMAIL');
  if (!key || !from) return { sent: false, reason: 'Email is not set up' };
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], ...renderConfirm(mail, url, accent) })
    });
    if (res.ok) return { sent: true };
    let reason = `The email service refused it (${res.status})`;
    try { reason = (await res.json())?.message ?? reason; } catch { /* keep the status */ }
    return { sent: false, reason };
  } catch (e) { return { sent: false, reason: e instanceof Error ? e.message : String(e) }; }
}
