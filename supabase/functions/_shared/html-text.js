// What every HTML email needs beside its markup: a whole document around it,
// a plain text version of it, and names kept to one line in a header.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export const htmlDoc = (title, body, bodyStyle = 'margin:0;padding:0') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(oneLine(title))}</title></head>
<body style="${bodyStyle}">${body}</body></html>`;

/** No leading spaces or runs of blank lines, each list item on its own line, each link as "Label: url". */
export function htmlToText(html) {
  return String(html ?? '')
    .replace(/<head[\s\S]*?<\/head>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->|<!doctype[^>]*>/gi, '')
    // Typed line breaks count where the HTML keeps them.
    .replace(/<(p|div|span)\b[^>]*white-space:\s*pre-wrap[^>]*>[\s\S]*?<\/\1>/gi, (m) => m.replace(/\r?\n/g, '<br>'))
    .replace(/\s+/g, ' ')
    .replace(/<\/a>\s*<a\b/gi, '</a> <a')
    .replace(/<a\b[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, url, inner) => {
      const label = inner.replace(/<img\b[^>]*?alt="([^"]*)"[^>]*>/gi, '$1').replace(/<[^>]+>/g, '').trim();
      return !label || label === url ? url : `${label}: ${url}`;
    })
    .replace(/(<li\b[^>]*>)\s*<p\b[^>]*>/gi, '$1')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>|<\/tr>/gi, '\n')
    .replace(/<\/?(p|h[1-6]|ul|ol|div|table)\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&middot;/g, '·').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n')
    // Items of one list sit together.
    .replace(/(\n- [^\n]*)\n\n+(?=- )/g, '$1\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}
