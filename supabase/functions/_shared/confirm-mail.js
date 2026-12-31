// The emails that confirm a new account: one heading (also the subject), one large button right under it, the link in
// plain text below that, then what it is about. Used only by these; other emails keep their own look.
import { buttonColors, contrast } from './button.js';
import { plain } from './plain.js';

export const HEADING = 'Confirm your email for your Culture Portal account with Horizon Line Group';
export const BUTTON = 'Confirm my email';

const expiry = 'This link lasts 4 days and works once. If it has expired, open it anyway and choose “Send me a new link”.';
const article = (w) => (/^[aeiou]/i.test(w) ? 'an' : 'a');

/** An address fit to be a Reply-To header, or null. */
export const replyAddress = (email) => (/^[^\s@<>,;]+@[^\s@<>,;]+$/.test(email ?? '') ? email : null);

/** kind: trial, invite (an admin added them), join (they asked to, before R11.24), account (the free checks). */
export function confirmMail(kind, { name, orgName, role = 'member', inviter } = {}) {
  const who = plain(name), org = plain(orgName);
  // Whoever added them, when we know: their name opens the invitation and a reply reaches them.
  const by = kind === 'invite' ? plain(inviter?.name) : '';
  const replyTo = by ? replyAddress(inviter.email) : null;
  const hi = who ? `${who}, ` : '';
  const up = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const heading = kind === 'invite' ? `You’re invited to the ${org} Culture Portal` : HEADING;
  const lines = {
    trial: [`${up(`${hi}press the button above, then choose a password. That opens the Culture Portal for ${org}.`)}`,
      'Your 30-day free trial starts then, not before. Build your culture in 30 days. Keep it, whether or not you subscribe.'],
    invite: [by ? `${by} added you to ${org} on the Culture Portal as ${article(role)} ${role}.`
      : `${up(`${hi}you’ve been added to ${org} on the Culture Portal as ${article(role)} ${role}.`)}`,
      `The Culture Portal is where ${org} keeps its values and behaviors, and practices them.`,
      'Press the button above and choose your password. Then the portal opens.',
      'Inside, you’ll find the purpose and values, the behavior being practiced this week, every behavior with coaching tips, and a place to recognize people by name.'],
    join: [`${up(`${hi}press the button above and choose a password to finish your account.`)}`,
      `Then ask your culture champion at ${org} to invite you, or start a free trial.`],
    account: [`${up(`${hi}one step left. Press the button above and choose a password to finish your free account with Horizon Line Group.`)}`,
      'One free account works for the surveys and the Culture Portal. It doesn’t open any organization’s portal until someone there adds you.']
  }[kind];
  const ignore = { trial: 'If you didn’t ask for this, ignore this email and nothing is created.',
    invite: 'If you didn’t expect this, ignore this email.', join: 'If you didn’t ask for this, ignore this email.', account: 'If you didn’t ask for this, ignore this email.' }[kind];
  return { subject: heading, heading, button: BUTTON, lines, foot: `${expiry} ${ignore}`, ...(replyTo ? { replyTo } : {}) };
}

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The message itself. Table layout and inline styles, so mail programs keep the button's size and color. */
export function renderConfirm(m, url, accent = null) {
  const u = esc(url);
  const c = buttonColors(accent);
  // On the dark card a dark button keeps its fill and gets a thin light edge, so it is still seen as a button.
  const edge = contrast(c.fill, '#1B222A') < 3 ? ';border:1px solid #B9C4CF!important' : '';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.heading)}</title>
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>@media (prefers-color-scheme: dark){.cm-page{background:#12161B!important}.cm-card{background:#1B222A!important}.cm-text,.cm-text h1,.cm-text p{color:#F2F5F8!important}.cm-quiet,.cm-quiet p,.cm-quiet a{color:#B9C4CF!important}.cm-btn{background:${c.fill}!important${edge}}.cm-btn a{color:${c.text}!important}}</style></head>
<body class="cm-page" style="margin:0;padding:0;background:#F1F4F7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="cm-page" style="background:#F1F4F7"><tr><td align="center" style="padding:16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="cm-card" style="max-width:560px;background:#FFFFFF;border-radius:10px"><tr><td class="cm-text" style="padding:24px 22px;font-family:Arial,sans-serif;color:#14202B;line-height:1.55;font-size:16px">
<h1 style="margin:0 0 20px;font-size:22px;line-height:1.3;color:#14202B">${esc(m.heading)}</h1>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="cm-btn" align="center" bgcolor="${c.fill}" style="background:${c.fill};border-radius:8px"><a href="${u}" style="display:block;padding:18px 24px;font-size:20px;font-weight:bold;color:${c.text};text-decoration:none">${esc(m.button)}</a></td></tr></table>
<div class="cm-quiet" style="color:#4A5866;font-size:13px"><p style="margin:12px 0 22px">Button not working? Copy this link into your browser:<br><a href="${u}" style="color:#0B4F8A;word-break:break-all">${u}</a></p></div>
${m.lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join('\n')}
<div class="cm-quiet" style="color:#4A5866;font-size:13px"><p style="margin:18px 0 6px">${esc(m.foot)}</p><p style="margin:0">Horizon Line Group</p></div>
</td></tr></table></td></tr></table></body></html>`;
  const text = `${m.heading}\n\n${m.button}: ${url}\n\n${m.lines.join('\n\n')}\n\n${m.foot}\n\nHorizon Line Group`;
  return { subject: m.subject, html, text, ...(m.replyTo ? { reply_to: m.replyTo } : {}) };
}
