// "How to practice it" (R11.8.5): the parts of a behavior Miles drafts, and what
// Save and Undo write. Shared by the server, which builds the card, and the
// portal, which saves it. Nothing here reads or writes a database.

export const PRACTICE_PARTS = [
  { field: 'quick_tip', label: 'Try this', list: false, max: 240 },
  { field: 'hard_rule', label: 'The rule that makes it real', list: false, max: 200 },
  { field: 'failure_state', label: 'When we miss', list: false, max: 420 },
  { field: 'coaching_tips', label: 'Coaching tips', list: true, max: 280, count: 3 },
  { field: 'teaching_points', label: 'Teaching points', list: true, max: 320, count: 3 },
  { field: 'questions', label: 'Questions for discussion', list: true, max: 200, count: 3 }
];
export const partOf = (field) => PRACTICE_PARTS.find((p) => p.field === field);

/** Plain text of at most `max` characters: no tags, citation marks or links. */
export function cleanText(value, max) {
  let s = String(value ?? '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\[([^\]]*)\]\((?:[^)]*)\)/g, '$1')
    .replace(/\(?\bhttps?:\/\/[^\s)]+\)?/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,;:!?])/g, '$1')
    .trim();
  if (s.length <= max) return s;
  s = s.slice(0, max);
  // End on the last whole sentence when there is one far enough in, else the last word.
  const stop = Math.max(s.lastIndexOf('. '), s.lastIndexOf('? '), s.lastIndexOf('! '));
  if (stop > max * 0.5) return s.slice(0, stop + 1);
  return `${s.slice(0, s.lastIndexOf(' ')).replace(/[,;:]$/, '')}…`;
}

const keyOf = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The lines of `add` that aren't in `have`, or earlier in `add`. */
export function newOnly(have, add) {
  const seen = new Set((have ?? []).map(keyOf));
  return (add ?? []).map((x) => String(x ?? '').trim()).filter((x) => {
    const k = keyOf(x);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export const linesOf = (text) => String(text ?? '').split('\n').map((x) => x.replace(/^\s*[-•*]\s+/, '').trim()).filter(Boolean);

/** How a part starts on the card: current wording is kept unless the person picks the new one. */
export function startChoice(part) {
  return {
    use: part.use ?? (part.list || !String(part.current ?? '').trim()),
    text: part.text ?? (part.list ? part.proposed.join('\n') : part.proposed)
  };
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const asText = (v) => String(v ?? '').trim();

/**
 * What Save writes. `parts` carry the person's choice (use, text); `fresh` is
 * the behavior as it is now. A new wording never replaces text that changed
 * since the draft was made: then nothing is written and `conflicts` says what
 * changed. Lists are added to as they are now.
 */
export function planSave(parts, fresh) {
  const writes = [], conflicts = [];
  for (const part of parts) {
    const { use, text } = startChoice(part);
    if (!use) continue;
    const before = fresh[part.field] ?? null;
    if (part.list) {
      const added = newOnly(before ?? [], linesOf(text));
      if (added.length) writes.push({ field: part.field, before, after: [...(before ?? []), ...added], added });
      continue;
    }
    const after = asText(text);
    if (!after || after === asText(before)) continue;
    if (asText(before) !== asText(part.current)) conflicts.push({ field: part.field, now: asText(before) });
    else writes.push({ field: part.field, before, after });
  }
  return conflicts.length ? { writes: [], conflicts } : { writes, conflicts };
}

/**
 * What Undo writes. A part nobody touched since goes back exactly as it was. A
 * list someone added to loses only the lines this card added. Text someone
 * rewrote is left alone and named in `left`.
 */
export function planUndo(writes, fresh) {
  const updates = [], left = [];
  for (const w of writes) {
    const now = fresh[w.field] ?? null;
    if (same(now, w.after)) updates.push({ field: w.field, from: now, to: w.before });
    else if (w.added) {
      const gone = new Set(w.added.map(keyOf));
      const to = (now ?? []).filter((x) => !gone.has(keyOf(x)));
      if (to.length !== (now ?? []).length) updates.push({ field: w.field, from: now, to });
    } else left.push(w.field);
  }
  return { updates, left };
}
