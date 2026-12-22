/**
 * What every record shows and offers (R10.8): one table, so rows, cards and
 * pages stay the same. `sub` is an item's own kind (issue, rock, decision...).
 *
 *   counts   reactions, comments, proposals, following, round, seen, issues
 *   actions  react, comment, propose, story, recognize, follow, send,
 *            raise (an issue from a session), revisit (a decision),
 *            done (an action item), tostory (a recognition)
 */
// What each action is counted as, so a list shows the count for everything it offers.
const COUNTED = { react: ['reactions'], comment: ['comments'], propose: ['proposals', 'round'], follow: ['following'] };
const offers = (actions, also = []) => ({ actions, counts: [...actions.flatMap((a) => COUNTED[a] ?? []), ...also] });

const PLAIN = offers(['react', 'comment', 'follow', 'send']);
// Themes and measures take proposals like items (R10.9): one thread for solutions.
const PLANNED = offers(['react', 'comment', 'propose', 'raise', 'follow', 'send']);
const ITEM = {
  decision: offers(['react', 'comment', 'revisit', 'follow', 'send']),
  commitment: offers(['comment', 'done', 'follow', 'send']),
  rock: PLANNED
};
const PROPOSABLE = offers(['react', 'comment', 'propose', 'follow', 'send']);
const KINDS = {
  behavior: offers(['react', 'comment', 'propose', 'practice', 'story', 'recognize', 'follow', 'send'], ['seen']),
  ritual: PROPOSABLE,
  iteration: offers(['react', 'comment', 'raise', 'follow', 'send'], ['issues']),
  recognition: offers(['react', 'comment', 'tostory', 'follow', 'send']),
  measure: PLANNED,
  theme: PLANNED
};

export function socialFor(kind, sub = null) {
  return kind === 'item' ? ITEM[sub] ?? PROPOSABLE : KINDS[kind] ?? PLAIN; // story, award, system, rhythm
}

export const has = (kind, sub, what) => {
  const s = socialFor(kind, sub);
  return s.actions.includes(what) || s.counts.includes(what);
};

/** A record's address: opens it wherever the link lands. */
/** Opens a record (item, theme, measure or any other) at an Activity action: 'proposals', 'propose', 'choose'... */
export const openThread = (kind, id, action = null) => window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind, id, action } }));

export const recordLink = (kind, id) => `${window.location.origin}/?open=${kind}:${id}`;
