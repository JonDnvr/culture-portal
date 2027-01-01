/**
 * Item names, states and counts: the small part of items that the app shell
 * needs on every page. The forms and lists live in components/items.jsx.
 */

// Each org can rename every kind, as it renames behaviors (Admin → Names).
import { denverDay } from './dates.js';

export const DEFAULT_LABELS = {
  theme: ['Theme', 'Themes'], initiative: ['Initiative', 'Initiatives'], outcome: ['Outcome', 'Outcomes'],
  measure: ['Measure', 'Measures'],
  goal: ['Goal', 'Goals'], rock: ['Rock', 'Rocks'], issue: ['Issue', 'Issues'],
  commitment: ['Commitment', 'Commitments'], decision: ['Decision', 'Decisions'],
  notice: ['Notice', 'Notices']
};
export const KIND_ORDER = ['rock', 'issue', 'decision', 'commitment'];

/** Does the org keep this kind? With Execute off, only action items. */
export const keepsKind = (org, kind) => !!org?.execute_enabled || kind === 'commitment';

export function labelsFor(org) {
  const custom = org?.item_labels ?? {};
  const out = {};
  for (const [k, [one, many]] of Object.entries(DEFAULT_LABELS)) {
    const c = custom[k];
    out[k] = { one: (c?.[0] || one).trim(), many: (c?.[1] || many).trim() };
  }
  return out;
}

/**
 * Fixed text that names a kind ("Issues", "a commitment") said in the org's
 * own words from Admin: plural first, then singular, capitalized or not.
 */
export function relabel(text, labels) {
  if (!text || !labels) return text;
  let out = text;
  for (const [k, [one, many]] of Object.entries(DEFAULT_LABELS)) {
    const L = labels[k];
    if (!L || (L.one === one && L.many === many)) continue;
    for (const [from, to] of [[many, L.many], [one, L.one]]) {
      out = out.replace(new RegExp(String.raw`\b${from}\b`, 'g'), to)
        .replace(new RegExp(String.raw`\b${from.toLowerCase()}\b`, 'g'), to.toLowerCase());
      // "a commitment" becomes "an action item", and back.
      const vowel = /^[aeiou]/i.test(to);
      out = out.replace(new RegExp(String.raw`\b(a|an|A|An) (${to}|${to.toLowerCase()})\b`, 'g'),
        (m, art, word) => `${art[0]}${vowel ? 'n' : ''} ${word}`);
    }
  }
  return out;
}

/** "a rock", "an action item": the word with its article. */
export const aAn = (word) => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;

export const STATES = {
  goal: [['open', 'Open'], ['done', 'Hit'], ['dropped', 'Dropped']],
  rock: [['open', 'Open'], ['done', 'Done'], ['dropped', 'Dropped'], ['carried', 'Carried forward']],
  issue: [['open', 'Open'], ['working', 'Working'], ['solved', 'Solved'], ['dropped', 'Dropped']],
  commitment: [['open', 'Open'], ['working', 'Working'], ['done', 'Done'], ['cancelled', 'Cancelled']],
  decision: [['open', 'Active'], ['dropped', 'Undone']]
};
// Issue priority, stored 1 to 3.
export { DECISION_RIGHTS, rightName, unscored } from '../../supabase/functions/_shared/decisionRights.js';
/** Who may change who decides: whoever may change the item, and the other person on one kept between two. */
export const canSetRight = (ctx, i) => !!(ctx.canEdit || i.owner_id === ctx.userId || i.created_by === ctx.userId || (i.level === 'person' && i.requested_by === ctx.userId));
export const PRIORITY = { 1: 'H', 2: 'M', 3: 'L' };
// What sort of issue it is.
export const ISSUE_TYPE = { blocker: 'Blocker', idea: 'Idea', insight: 'Insight' };
export const CLOSED = new Set(['done', 'cancelled', 'dropped', 'solved', 'carried']);
export const isOpen = (i) => !CLOSED.has(i.state) && !i.archived;

export const tomorrow = () => new Date(Date.parse(`${denverDay(Date.now())}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);

/** Is a decision's check due? Once checked, it's due again only on a later date. Matches check_due() in the database. */
export const checkDue = (i) => i?.kind === 'decision' && i.state === 'open' && !i.archived && !i.is_draft && !!i.check_on && i.check_on <= denverDay(Date.now())
  && (!i.checked_at || denverDay(i.checked_at) < i.check_on);
export const CHECK_RESULT = { keep: 'Kept', adjust: 'Adjusted', undo: 'Undone' };

/** What you owe now: your open commitments due within a week or overdue. */
export function owedCount(items, userId) {
  const soon = denverDay(Date.now() + 7 * 86400000);
  return (items ?? []).filter((i) => i.kind === 'commitment' && i.owner_id === userId && isOpen(i) && !i.is_draft
    && i.due_on && i.due_on <= soon).length;
}

/** A one-to-one item is also the other person's to change once its owner or maker has left (can_change_item). */
export const keptFor = (ctx, i) => {
  const here = (id) => !!id && (ctx.people ?? []).some((p) => p.user_id === id && p.in_org !== false);
  return i.level === 'person' && i.requested_by === ctx.userId && !(here(i.owner_id) && here(i.created_by));
};

export function personName(ctx, userId) {
  if (!userId) return '';
  const p = (ctx.people ?? []).find((x) => x.user_id === userId);
  return p?.display_name || p?.name || 'Someone';
}

/**
 * Home's due notices (R11.29): one for each kind with something due, in the organization's words. A kind with one
 * item gives that `item`, to name; with more, `mine` ("7 of your commitments") and the `rest` of the sentence.
 */
export function dueNotices(due, labels) {
  return ['commitment', 'rock', 'issue'].map((kind) => {
    const of = due.filter((x) => x.kind === kind);
    if (!of.length) return null;
    if (of.length === 1) return { kind, item: of[0] };
    const late = of.filter((x) => x.late).length;
    const over = !late ? '' : `, ${late === of.length ? 'all' : late} of them overdue`;
    return { kind, mine: `${of.length} of your ${labels[kind].many.toLowerCase()}`, rest: ` are due by Sunday${over}` };
  }).filter(Boolean);
}
