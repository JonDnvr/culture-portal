// The opt-in's confirmation email: the button first and unmissable, the explanation under it.

export const CONFIRM_SUBJECT = 'Confirm your email for team culture tips from Horizon Line Group';
const BELOW = [
  'You’re getting this because someone, probably you, asked Horizon Line Group to email this address occasional tips on building team culture, after a free check on our site.',
  'Press the button, then confirm on the page. Until you do, you won’t be on the list.',
  'The link lasts 4 days and works once. If it has expired, open it anyway and you can ask for a new one.',
  'If you didn’t ask for this, ignore this email and we won’t send you the tips.'
];
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function confirmEmail(url) {
  const u = esc(url);
  const font = 'font-family:Arial,Helvetica,sans-serif';
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>@media (prefers-color-scheme: dark){ .bg{background:#10171D !important} .tx{color:#F2F5F7 !important} .sub{color:#C3CDD5 !important} a.ln{color:#9FD0F0 !important} }</style></head>
<body class="bg" style="margin:0;padding:0;background:#FFFFFF">
<div class="bg" style="background:#FFFFFF;padding:24px 16px">
<div style="max-width:520px;margin:0 auto;${font}">
<h1 class="tx" style="margin:0 0 20px;font-size:23px;line-height:1.3;color:#10202C">${esc(CONFIRM_SUBJECT)}</h1>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="#F2B01E" style="background:#F2B01E;border-radius:8px">
<a href="${u}" style="display:block;padding:20px 24px;${font};font-size:21px;line-height:1.2;font-weight:700;color:#111111;text-decoration:none">Confirm my email</a>
</td></tr></table>
<p class="sub" style="margin:14px 0 26px;font-size:13px;line-height:1.5;color:#4A5964">If the button doesn’t work, open this link:<br><a class="ln" href="${u}" style="color:#14587F;word-break:break-all">${u}</a></p>
${BELOW.map((l) => `<p class="tx" style="margin:0 0 12px;font-size:15px;line-height:1.55;color:#1F2A37">${esc(l)}</p>`).join('\n')}
<p class="sub" style="margin:20px 0 0;font-size:12px;color:#4A5964">Horizon Line Group</p>
</div></div></body></html>`;
  const text = `${CONFIRM_SUBJECT}\n\nConfirm my email: ${url}\n\n${BELOW.join('\n\n')}\n\nHorizon Line Group`;
  return { subject: CONFIRM_SUBJECT, html, text };
}
