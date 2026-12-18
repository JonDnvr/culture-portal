import React, { memo, useSyncExternalStore } from 'react';
import { react, setFollow } from '../lib/api.js';
import { useToast } from './ui.jsx';

/**
 * What lists show of the thread (R10.7 phase 5): counts on each row, a dot for
 * something new, hover actions, a Compact / Expanded switch, and a banner
 * when you are asked in an open round. The numbers come from one call,
 * record_counts, kept in ctx.counts.
 */

const VIEW_KEY = 'cp.rowview';
const seenKey = (id) => `cp.seen.${id}`;

// One shared copy of what storage holds, so a list of hundreds of rows reads
// storage once, not once per row on every render.
const seenCache = new Map();
let view = null;
const listeners = new Set();
const emit = () => listeners.forEach((f) => f());

export function markSeen(id) {
  const now = new Date().toISOString();
  seenCache.set(id, now);
  try { localStorage.setItem(seenKey(id), now); } catch { /* private mode */ }
  emit();
}
function seenAt(id) {
  if (!seenCache.has(id)) { let v = null; try { v = localStorage.getItem(seenKey(id)); } catch { /* ignore */ } seenCache.set(id, v); }
  return seenCache.get(id);
}
const isNew = (id, c) => !!c?.last && (!seenAt(id) || c.last > seenAt(id));

function currentView() {
  if (view === null) { try { view = localStorage.getItem(VIEW_KEY) || 'compact'; } catch { view = 'compact'; } }
  return view;
}
const subscribe = (f) => { listeners.add(f); return () => listeners.delete(f); };

export function useRowView() {
  const v = useSyncExternalStore(subscribe, currentView, () => 'compact');
  const set = (x) => { view = x; try { localStorage.setItem(VIEW_KEY, x); } catch { /* ignore */ } emit(); };
  return [v, set];
}

export function RowViewSwitch() {
  const [v, set] = useRowView();
  return (
    <div className="seg small" role="group" aria-label="Row size">
      <button type="button" aria-pressed={v === 'compact'} onClick={() => set('compact')}>Compact</button>
      <button type="button" aria-pressed={v === 'expanded'} onClick={() => set('expanded')}>Expanded</button>
    </div>
  );
}

const openItem = (id, action = null) => {
  window.dispatchEvent(new CustomEvent('cp-item', { detail: { id } }));
  if (action) setTimeout(() => window.dispatchEvent(new CustomEvent('cp-thread', { detail: { action } })), 400);
};

/** Counts that open the record at the right place. */
export function Counts({ id, c, onOpen = openItem }) {
  if (!c) return null;
  const chip = (n, label, action, hot = false) => n > 0 && (
    <button type="button" className={`rowcount${hot ? ' hot' : ''}`} onClick={() => onOpen(id, action)} title={`${n} ${label}`}>{n} {label}</button>
  );
  return (
    <span className="rowcounts">
      {chip(c.reactions, c.reactions === 1 ? 'reaction' : 'reactions', 'comments')}
      {chip(c.comments, c.comments === 1 ? 'comment' : 'comments', 'comments')}
      {chip(c.proposals, c.proposals === 1 ? 'proposal' : 'proposals', 'propose', true)}
      {c.round && <button type="button" className="rowcount hot" onClick={() => onOpen(id, null)} title="Input round">{c.round.in} of {c.round.of} in</button>}
    </span>
  );
}

/** Dot, counts, hover actions and (expanded) the latest comment, for an item row. */
export const RowSocial = memo(function RowSocial({ ctx, item }) {
  const toast = useToast();
  const [view] = useRowView();
  const c = ctx.counts?.[item.id];
  const canPropose = item.kind === 'issue' && item.state === 'open' || (['goal', 'rock'].includes(item.kind) && item.state === 'open');
  async function quick(fn) { try { await fn(); await ctx.refreshCounts?.(); } catch (e) { toast(e.message); } }
  return (
    <>
      {isNew(item.id, c) && <span className="newdot" role="img" aria-label="New activity" title="New activity since you last opened it" />}
      <Counts id={item.id} c={c} />
      <span className="rowquick" aria-label="Quick actions">
        <button type="button" onClick={() => quick(() => react('item', item.id, null, 'agree'))} title="Agree">Agree</button>
        <button type="button" onClick={() => openItem(item.id, 'compose')} title="Comment">Comment</button>
        {canPropose && <button type="button" onClick={() => openItem(item.id, 'propose')} title="Propose">Propose</button>}
        <button type="button" onClick={() => quick(() => setFollow('item', item.id, !c?.following))} title="Follow or unfollow">{c?.following ? 'Unfollow' : 'Follow'}</button>
      </span>
      {view === 'expanded' && (c?.latest || c?.newest_proposal) && (
        <span className="rowmore">
          {c.newest_proposal && <span><b>Proposal:</b> {c.newest_proposal}</span>}
          {c.latest && <span><b>{c.latest.name ?? 'Someone'}:</b> {c.latest.body}</span>}
          <button type="button" className="xlink" onClick={() => openItem(item.id)}>Open full page</button>
        </span>
      )}
    </>
  );
}, (a, b) => a.item === b.item && a.ctx.counts?.[a.item.id] === b.ctx.counts?.[b.item.id]);

/** Gold banner: you are asked in a round and have not weighed in. */
export function WaitingOnYou({ ctx }) {
  const asked = Object.entries(ctx.counts ?? {}).filter(([, c]) => c.round?.asked && !c.round.mine)
    .map(([id]) => (ctx.items ?? []).find((i) => i.id === id)).filter(Boolean);
  if (!asked.length) return null;
  return (
    <div className="waitingbanner" role="status">
      <b>Waiting on you:</b>{' '}
      {asked.map((i, n) => (
        <span key={i.id}>{n > 0 && ', '}<button type="button" className="xlink" onClick={() => openItem(i.id)}>{i.title}</button></span>
      ))}
    </div>
  );
}
