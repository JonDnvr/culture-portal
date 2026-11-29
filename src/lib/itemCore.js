/**
 * Item names, states and counts: the small part of items that the app shell
 * needs on every page. The forms and lists live in components/items.jsx.
 */

// Each org can rename every kind, as it renames behaviors (Admin → Names).
export const DEFAULT_LABELS = {
  theme: ['Theme', 'Themes'], initiative: ['Initiative', 'Initiatives'], outcome: ['Outcome', 'Outcomes'],
  measure: ['Measure', 'Measures'],
  goal: ['Goal', 'Goals'], rock: ['Rock', 'Rocks'], issue: ['Issue', 'Issues'],
  commitment: ['Commitment', 'Commitments'], decision: ['Decision', 'Decisions']
};
export const KIND_ORDER = ['rock', 'issue', 'commitment', 'decision'];

export function labelsFor(org) {
  const custom = org?.item_labels ?? {};
  const out = {};
  for (const [k, [one, many]] of Object.entries(DEFAULT_LABELS)) {
    const c = custom[k];
    out[k] = { one: (c?.[0] || one).trim(), many: (c?.[1] || many).trim() };
  }
  return out;
}

export const STATES = {
  goal: [['open', 'Open'], ['done', 'Hit'], ['dropped', 'Dropped']],
  rock: [['open', 'Open'], ['done', 'Done'], ['dropped', 'Dropped'], ['carried', 'Carried forward']],
  issue: [['open', 'Open'], ['working', 'Working'], ['solved', 'Solved'], ['dropped', 'Dropped']],
  commitment: [['open', 'Open'], ['done', 'Done'], ['cancelled', 'Cancelled']],
  decision: [['open', 'Stands'], ['dropped', 'Replaced']]
};
// Issue priority, stored 1 to 3.
export const PRIORITY = { 1: 'H', 2: 'M', 3: 'L' };
export const CLOSED = new Set(['done', 'cancelled', 'dropped', 'solved', 'carried']);
export const isOpen = (i) => !CLOSED.has(i.state) && !i.archived;


/** What you owe now: your open commitments due within a week or overdue. */
export function owedCount(items, userId) {
  const soon = new Date(Date.now() + 7 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
  return (items ?? []).filter((i) => i.kind === 'commitment' && i.owner_id === userId && isOpen(i) && !i.is_draft
    && i.due_on && i.due_on <= soon).length;
}
