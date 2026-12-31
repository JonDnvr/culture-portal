// The welcome note to someone who can already sign in: from manage-users (an
// admin sends it again) and from signup (a new trial's champion).

import { buttonColors } from './button.js';
import { htmlDoc, htmlToText, oneLine } from './html-text.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** `rituals` is the Practice line; `password` adds how to sign in without one yet. */
export function welcomeMail({ orgName, to, name, role, appUrl, password = false, rituals = 'the weekly practice session, the rotation, the rituals, and the systems.', accent = null }) {
  const c = buttonColors(accent);
  const org = esc(oneLine(orgName));
  const subject = `Welcome to the ${oneLine(orgName)} culture portal`;
  const body = `
<div style="font-family:Georgia,serif;max-width:600px;line-height:1.55;color:#151A18">
  <h2 style="font-size:21px">${esc(oneLine(name))}, welcome to the ${org} culture portal.</h2>
  <p>You have been added as a ${esc(role)}.</p>
  <p style="font-family:Arial,sans-serif;font-size:13px;color:#3E4A46">
    <strong>Signing in</strong><br>
    Email: ${esc(to)}<br>
    ${password ? 'Use your existing password. If you do not have one, choose Forgot password on the sign-in page to set it.<br>' : ''}
    ${appUrl ? `<a href="${esc(appUrl)}" style="display:inline-block;margin:8px 0;font-size:14px;color:${c.text};background:${c.fill};padding:10px 18px;border-radius:4px;text-decoration:none">Open the portal</a><br>` : ''}
  </p>
  <p><strong>What you will find</strong></p>
  <ul style="font-size:15px;color:#3E4A46">
    <li><strong>Home</strong>: the purpose, the values, and the behavior being practiced this week.</li>
    <li><strong>Name</strong>: every behavior, with coaching tips, teaching points, and discussion questions.</li>
    <li><strong>Practice</strong>: ${esc(rituals)}</li>
    <li><strong>Recognize</strong>: recognize someone by name, and add stories of the behaviors happening.</li>
  </ul>
  <p style="font-size:15px;color:#3E4A46">
    When you sign in you will be asked to rate a couple of behaviors. It takes about thirty
    seconds, and it is how the team sees where the culture is strong and where it is thin.
  </p>
  <p style="font-family:Arial,sans-serif;font-size:12px;color:#5F6C67">— ${org}</p>
</div>`;
  const html = htmlDoc(subject, body);
  return { subject, html, text: htmlToText(html) };
}
