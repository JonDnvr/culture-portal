// What Miles is told when asked for wordings in the Culture review (R11.33), and what is kept of the answer.
// Plain JavaScript so the tests run it too.

const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// A suggestion not yet made, with nothing typed: Miles offers new ones. Otherwise he rewords what is there.
export const suggesting = (input) => /^new:(value|behavior)$/.test(String(input?.key ?? ''))
  && !str(input?.typed, 1000) && !str(input?.name, 200);

/**
 * What goes with a new or missing value or behavior, from what the person can already see. With a value: its
 * meaning, the behaviors under it, and the titles of the rest, so none is repeated. Without one: everything.
 */
function around(values, behaviors, valueId, kind) {
  const value = kind === 'behavior' ? values.find((x) => x.id === valueId) : null;
  const one = (b) => `- ${str(b.title, 200)}${b.text ? `: ${str(b.text, 400)}` : ''}`;
  const block = (title, rows) => (rows.length ? [`${title}:\n${rows.slice(0, 120).join('\n')}`] : []);
  if (value) {
    const mine = behaviors.filter((b) => b.valueId === value.id);
    return [
      `It shows the value: ${str(value.name, 80)}`,
      ...(value.text ? [`What that value means here: ${str(value.text, 600)}`] : []),
      ...(mine.length ? block('Behaviors already under that value', mine.map(one)) : ['No behaviors are under that value yet.']),
      ...block('Titles of the other behaviors, not to repeat', behaviors.filter((b) => b.valueId !== value.id).map((b) => `- ${str(b.title, 200)}`))
    ];
  }
  return [
    ...block('The values now', values.map((v) => `- ${str(v.name, 80)}${v.text ? `: ${str(v.text, 400)}` : ''}`)),
    ...block('The behaviors now', behaviors.map(one))
  ];
}

/**
 * The one item asked about, from what the review function returned to this person: its words now, what the
 * person typed, and, while settling, the unsigned suggestions and comments for it. Null when there is no such item.
 * `key` is the item's id, 'new:value', or 'new:behavior' (with value_id or without) for a suggestion not yet made.
 */
export function asked(view, input) {
  const settling = input?.phase === 'settle';
  const key = String(input?.key ?? '');
  const typed = str(input?.typed, 1000);
  const name = str(input?.name, 200);
  const values = settling ? view?.values ?? [] : view?.content?.values ?? [];
  const items = settling ? view?.items ?? [] : view?.content?.items ?? [];
  const behaviors = settling
    ? items.filter((x) => x.kind === 'behavior').map((x) => ({ title: x.name, text: x.text, valueId: x.under }))
    : items.map((x) => ({ title: x.title, text: x.text, valueId: x.value_id }));
  const lines = [];
  if (key === 'new:value' || key === 'new:behavior') {
    const kind = key.slice(4);
    lines.push(suggesting(input) ? `SUGGEST NEW ${kind.toUpperCase()}S that are missing.` : `A NEW ${kind.toUpperCase()} someone is suggesting.`);
    if (name) lines.push(`Its name: ${name}`);
    lines.push(...around(values, behaviors, input?.value_id, kind));
  } else {
    let row = null, kind = null, fresh = false;
    if (settling) {
      row = items.find((x) => x.key === key) ?? null;
      if (!row) { row = (view?.new ?? []).find((x) => x.key === key) ?? null; fresh = !!row; }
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
      if (fresh) lines.push('It is new, not yet on the list.', ...around(values, behaviors, row.value_id, kind));
    }
  }
  if (typed) lines.push(`What the person asking has typed so far: ${typed}`);
  return lines.join('\n');
}

/** An answer about the asking ("no text came through"), not a wording. */
const ABOUT_THE_ASK = [
  /^(sorry|unfortunately|as an ai)\b/i,
  /^i (can(no|')t|can’t|am (not|unable|sorry)|do not have|don['’]t have|would need|need (more|the|a|some)|didn['’]t receive|did not receive)/i,
  /^(please (provide|share|send|include|paste|type)|(could|can|would) you (provide|share|send|tell|paste|give|clarify))/i,
  /\bno\b[^.]{0,40}\b(text|wording|input|content|behaviou?r|value|item)\b[^.]{0,30}\b(came through|(was|has been) (provided|given|received|included|shared|typed))/i,
  /\b(isn['’]t|is not) up for review\b/i,
  /^(there (is|was) (no|nothing)|nothing (was|came))\b/i
];

/** At most three, none empty, none twice, and none about the request itself. */
export function checked(out) {
  const seen = new Set();
  const wordings = [];
  for (const w of Array.isArray(out?.wordings) ? out.wordings : []) {
    const t = str(w, 1000);
    if (!t || seen.has(t.toLowerCase()) || ABOUT_THE_ASK.some((re) => re.test(t))) continue;
    seen.add(t.toLowerCase());
    wordings.push(t);
  }
  return { wordings: wordings.slice(0, 3) };
}
