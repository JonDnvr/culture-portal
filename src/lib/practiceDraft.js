/** What the "how to practice" boxes hold, and how a Miles draft joins what is already in them. */
import { PRACTICE_PARTS, linesOf, newOnly, startChoice } from '../../supabase/functions/_shared/practice.js';

/** The six parts as the boxes hold them: lists one line each. */
export const formOf = (row) => Object.fromEntries(PRACTICE_PARTS.map((p) => [p.field, p.list ? (row?.[p.field] ?? []).join('\n') : row?.[p.field] ?? '']));
/** What is sent to the database. */
export const partsOf = (form) => Object.fromEntries(PRACTICE_PARTS.map((p) => [p.field, p.list ? linesOf(form[p.field]) : form[p.field].trim()]));

const addLines = (have, more) => [...linesOf(have), ...newOnly(linesOf(have), more)].join('\n');

/** A Miles card over what is in the boxes: empty parts are filled, lists added to, and other new wording only offered. */
export function fromCard(b, card, typed = null) {
  const values = { ...(typed ?? formOf(b)) };
  const suggested = {};
  for (const p of card.parts ?? []) {
    if (p.list) values[p.field] = addLines(values[p.field], p.proposed ?? []);
    else if (!values[p.field].trim()) values[p.field] = p.proposed ?? '';
    else suggested[p.field] = p.proposed ?? '';
  }
  return { values, suggested, sources: card.sources ?? [] };
}

/** What someone chose on a Miles card, put into the boxes: lists added to, other parts replaced. */
export function withChosen(form, parts) {
  const out = { ...form };
  for (const p of parts) {
    const { use, text } = startChoice(p);
    if (use && text.trim()) out[p.field] = p.list ? addLines(out[p.field], linesOf(text)) : text.trim();
  }
  return out;
}

/** A draft arriving over boxes typed in since it was made from `base`: what was typed stays. */
export function overTyped(now, base, next) {
  return Object.fromEntries(PRACTICE_PARTS.map(({ field, list }) => {
    if (now[field] === base[field]) return [field, next[field] ?? now[field]];
    if (list) return [field, addLines(now[field], newOnly(linesOf(base[field]), linesOf(next[field] ?? '')))];
    return [field, now[field].trim() ? now[field] : next[field] ?? now[field]];
  }));
}
