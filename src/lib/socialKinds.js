/**
 * What every record shows and offers (R10.8): one table, so rows, cards and
 * pages stay the same. `sub` is an item's own kind (issue, rock, decision...).
 *
 *   counts   reactions, comments, proposals, following, round, seen, issues
 *   actions  react, comment, propose, story, recognize, follow, send,
 *            practice (a behavior), run (a ritual, system or rhythm),
 *            raise (an issue from a session), revisit (a decision),
 *            done (an action item), tostory (a recognition)
 */
import { keepsKind } from './itemCore.js';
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
const RUNNABLE = offers(['react', 'comment', 'propose', 'run', 'follow', 'send']);
const KINDS = {
  behavior: offers(['react', 'comment', 'propose', 'practice', 'story', 'recognize', 'follow', 'send'], ['seen']),
  value: PROPOSABLE,
  ritual: RUNNABLE,
  iteration: offers(['react', 'comment', 'raise', 'follow', 'send'], ['issues']),
  recognition: offers(['react', 'comment', 'tostory', 'follow', 'send']),
  measure: PLANNED,
  theme: PLANNED,
  system: RUNNABLE,
  rhythm: RUNNABLE
};

// With Execute off, nothing offers to raise an issue or revisit a decision. App sets this for the org on screen.
let noIssues = false;
export const setSocialOrg = (org) => { noIssues = !keepsKind(org, 'issue'); };

export function socialFor(kind, sub = null) {
  const s = socialOf(kind, sub);
  return noIssues ? { ...s, actions: s.actions.filter((a) => a !== 'raise' && a !== 'revisit') } : s;
}

function socialOf(kind, sub) {
  return kind === 'item' ? ITEM[sub] ?? PROPOSABLE : KINDS[kind] ?? PLAIN; // story, award
}

export const has = (kind, sub, what) => {
  const s = socialFor(kind, sub);
  return s.actions.includes(what) || s.counts.includes(what);
};

/** What a round is about, as { kind, id }: an item, theme, measure, behavior, ritual, system or rhythm. Null for a session. */
export const roundAbout = (it) => (it?.about_id ? { kind: it.about_kind, id: it.about_id } : null);

/** Records changed by adopting a proposal; the rest are decided or taken on with an action item. */
export const PRACTICE_KINDS = ['behavior', 'ritual', 'system', 'rhythm'];

/** A record's address: opens it wherever the link lands. */
/** Opens a record (item, theme, measure or any other) at an Activity action: 'proposals', 'propose', 'choose'... */
export const openThread = (kind, id, action = null) => window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind, id, action } }));

export const recordLink = (kind, id) => `${window.location.origin}/?open=${kind}:${id}`;
