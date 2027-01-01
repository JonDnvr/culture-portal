// What Miles is told when asked for wordings in the Culture review (R11.33), and what is kept of the answer.
// Plain JavaScript so the tests run it too.

const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * The one item asked about, from what the review function returned to this person: its words now, what the
 * person typed, and, while settling, the unsigned suggestions and comments for it. Null when there is no such item.
 * `key` is the item's id, 'new:value', or 'new:behavior' (with value_id) for a suggestion not yet made.
 */
export function asked(view, input) {
  const settling = input?.phase === 'settle';
  const key = String(input?.key ?? '');
  const typed = str(input?.typed, 1000);
  const name = str(input?.name, 200);
  const values = settling ? view?.values ?? [] : view?.content?.values ?? [];
  const items = settling ? view?.items ?? [] : view?.content?.items ?? [];
  const valueName = (id) => str(values.find((x) => x.id === id)?.name, 80);
  const lines = [];
  if (key === 'new:value' || key === 'new:behavior') {
    const kind = key.slice(4);
    lines.push(`A NEW ${kind.toUpperCase()} someone is suggesting.`);
    if (name) lines.push(`Its name: ${name}`);
    if (valueName(input?.value_id)) lines.push(`It shows the value: ${valueName(input.value_id)}`);
    if (values.length) lines.push(`The values now: ${values.map((x) => str(x.name, 80)).join(', ')}`);
    if (!typed && !name && !valueName(input?.value_id)) return null;
  } else {
    let row = null, kind = null;
    if (settling) {
      row = items.find((x) => x.key === key) ?? (view?.new ?? []).find((x) => x.key === key) ?? null;
      kind = row?.kind;
    } else {
      row = values.find((x) => x.id === key);
      kind = row ? 'value' : 'behavior';
      row ??= items.find((x) => x.id === key) ?? null;
    }
    if (!row) return null;
    lines.push(`THE ${String(kind).toUpperCase()}: ${str(row.name ?? row.title, 200)}`);
    if (row.text) lines.push(`Its wording now: ${str(row.text, 1000)}`);
    if (settling) {
      const list = (title, xs) => { const s = xs.map((x) => str(x, 600)).filter(Boolean).slice(0, 30); if (s.length) lines.push(`${title}:\n${s.map((x) => `- ${x}`).join('\n')}`); };
      list('Suggested wordings', (row.words ?? []).map((x) => x.w));
      list('Suggested names', row.names ?? []);
      list('Comments', row.comments ?? []);
    }
  }
  if (typed) lines.push(`What the person asking has typed so far: ${typed}`);
  return lines.join('\n');
}

/** At most three, none empty, none twice. */
export function checked(out) {
  const seen = new Set();
  const wordings = [];
  for (const w of Array.isArray(out?.wordings) ? out.wordings : []) {
    const t = str(w, 1000);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    wordings.push(t);
  }
  return { wordings: wordings.slice(0, 3) };
}
