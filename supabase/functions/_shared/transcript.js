/*
 * Meeting transcripts as plain lines, "[00:12:04] Dana: we'll ship Friday", from
 * a WebVTT file (Zoom, Teams, Meet), a Word document (Teams' .docx download) or
 * text. Used by the portal (upload or paste) and by email-inbound (attachments).
 * Runs in the browser and in Deno: a .docx is a zip, read with DecompressionStream.
 */

const clock = (t) => {
  const m = String(t).match(/(?:(\d+):)?(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return `${String(m[1] ?? 0).padStart(2, '0')}:${m[2].padStart(2, '0')}:${m[3]}`;
};

/** WebVTT cues into lines, joining a speaker's back-to-back cues. */
export function vttToText(vtt) {
  const out = [];
  let at = null;
  for (const block of String(vtt).replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l.trim() && !/^WEBVTT|^NOTE\b|^\d+$/.test(l.trim()));
    if (!lines.length) continue;
    const timing = lines.findIndex((l) => l.includes('-->'));
    if (timing >= 0) at = clock(lines[timing].split('-->')[0]);
    const words = lines.slice(timing + 1).join(' ').trim();
    if (!words) continue;
    // <v Dana Smith>words</v>, or "Dana Smith: words"
    const v = words.match(/^<v\s+([^>]+)>([\s\S]*?)(<\/v>)?$/);
    const who = v ? v[1].trim() : (words.match(/^([^:]{2,40}):\s/) ?? [])[1] ?? null;
    const said = (v ? v[2] : who ? words.slice(who.length + 1) : words).replace(/<[^>]+>/g, '').trim();
    const last = out[out.length - 1];
    if (last && last.who === who) last.said += ` ${said}`;
    else out.push({ at, who, said });
  }
  return out.map((l) => `${l.at ? `[${l.at}] ` : ''}${l.who ? `${l.who}: ` : ''}${l.said}`).join('\n');
}

/** The text of a .docx: each paragraph on its own line. */
export async function docxToText(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // The end of the central directory, then each entry's local header.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i -= 1) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('That Word file could not be read.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count; n += 1) {
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== 'word/document.xml') continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const data = buf.subarray(start, start + size);
    let xml;
    if (method === 0) xml = dec.decode(data);
    else {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      xml = await new Response(stream).text();
    }
    return xml.replace(/<w:tab\/>/g, '\t').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
      .replace(/\n{3,}/g, '\n\n').trim();
  }
  throw new Error('That Word file has no text in it.');
}

/** Any of the three, by file name. */
export async function transcriptText(name, bytes) {
  const lower = String(name ?? '').toLowerCase();
  if (lower.endsWith('.docx')) return docxToText(bytes);
  const text = new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  return lower.endsWith('.vtt') || /^WEBVTT/.test(text) ? vttToText(text) : text.replace(/\r\n/g, '\n').trim();
}

/** Whether a file looks like a transcript we can read. */
export const isTranscriptFile = (name) => /\.(vtt|txt|docx|md)$/i.test(String(name ?? ''));
