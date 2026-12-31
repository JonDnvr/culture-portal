/**
 * The one email design: a white card on a pale ground, the organization's
 * colour along the top, its name and what the email is, a title, then the
 * content and a small footer. Stories, recognition, awards, meeting
 * emails and async runs all use it. It returns a whole HTML document.
 */
import { colorOr } from './button.js';
import { htmlDoc } from './html-text.js';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function cardEmail(o: {
  accent?: string | null; orgName: string; kicker: string; title: string; subtitle?: string | null;
  top?: string; inner: string; foot?: string | null;
}) {
  const accent = colorOr(o.accent);
  return htmlDoc(o.title, `
<div style="background:#EFF1EE;padding:24px 0">
<div style="font-family:Georgia,serif;max-width:600px;margin:0 auto;background:#fff;color:#151A18;line-height:1.55;border-top:4px solid ${esc(accent)}">
  <div style="padding:26px 30px 8px">
    <p style="font-family:Arial,sans-serif;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:${esc(accent)};margin:0 0 8px;font-weight:bold">
      ${esc(o.orgName)} &nbsp;/&nbsp; ${esc(o.kicker)}
    </p>
    <h1 style="font-size:25px;font-weight:normal;margin:0 0 4px">${esc(o.title)}</h1>
    ${o.subtitle ? `<p style="font-size:16px;color:#3E4A46;margin:0 0 6px">${esc(o.subtitle)}</p>` : ''}
    ${o.top ?? ''}
  </div>
  ${o.inner}
  <div style="padding:0 30px 24px;font-family:Arial,sans-serif;font-size:12px;color:#5F6C67">${o.foot ?? ''}<p style="margin:10px 0 0">Sent by Horizon Line Group for ${esc(o.orgName)}.</p></div>
</div>
</div>`, 'margin:0;padding:0;background:#EFF1EE');
}
