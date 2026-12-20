/**
 * What every record shows and offers (R10.8): one table, so rows, cards and
 * pages stay the same. `sub` is an item's own kind (issue, rock, decision...).
 *
 *   counts   reactions, comments, proposals, following, round, seen, issues
 *   actions  react, comment, propose, story, recognize, follow, send,
 *            raise (an issue from a session), revisit (a decision),
 *            done (an action item), tostory (a recognition)
 */
const BASE = { counts: ['reactions', 'comments', 'following'], actions: ['react', 'comment', 'follow', 'send'] };

export function socialFor(kind, sub = null) {
  if (kind === 'item') {
    if (sub === 'decision') return { counts: BASE.counts, actions: ['react', 'comment', 'revisit', 'follow', 'send'] };
    if (sub === 'rock') return { counts: ['reactions', 'comments', 'following'], actions: ['react', 'comment', 'raise', 'follow', 'send'] };
    if (sub === 'commitment') return { counts: ['comments', 'following'], actions: ['comment', 'done', 'follow', 'send'] };
    return { counts: ['reactions', 'comments', 'proposals', 'following', 'round'], actions: ['react', 'comment', 'propose', 'follow', 'send'] };
  }
  if (kind === 'behavior') return { counts: ['reactions', 'comments', 'proposals', 'seen'], actions: ['react', 'comment', 'propose', 'practice', 'story', 'recognize', 'follow', 'send'] };
  if (kind === 'ritual') return { counts: ['reactions', 'comments', 'proposals', 'following'], actions: ['react', 'comment', 'propose', 'follow', 'send'] };
  if (kind === 'iteration') return { counts: ['reactions', 'comments', 'following', 'issues'], actions: ['react', 'comment', 'raise', 'follow', 'send'] };
  if (kind === 'recognition') return { counts: BASE.counts, actions: ['react', 'comment', 'tostory', 'follow', 'send'] };
  if (kind === 'award') return { counts: ['reactions', 'comments'], actions: ['react', 'comment', 'follow', 'send'] };
  if (kind === 'measure') return { counts: BASE.counts, actions: ['react', 'comment', 'raise', 'follow', 'send'] };
  return BASE; // theme, story
}

export const has = (kind, sub, what) => {
  const s = socialFor(kind, sub);
  return s.actions.includes(what) || s.counts.includes(what);
};

/** A record's address: opens it wherever the link lands. */
export const recordLink = (kind, id) => `${window.location.origin}/?open=${kind}:${id}`;
