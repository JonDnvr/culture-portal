import React, { memo, useSyncExternalStore } from 'react';
import { react, setFollow } from '../lib/api.js';
import { useToast } from './ui.jsx';
import { fmtDay } from '../lib/dates.js';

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

// The record may still be loading when the action is sent, so it is also left
// where the Activity feed finds it when it mounts.
export const sendThread = (kind, id, action) => {
  window.__cpPending = { kind, id, action };
  setTimeout(() => window.dispatchEvent(new CustomEvent('cp-thread', { detail: { kind, id, action } })), 500);
};
const openItem = (id, action = null) => {
  window.dispatchEvent(new CustomEvent('cp-item', { detail: { id } }));
  if (action) sendThread('item', id, action);
};

const svg = (children) => function Icon({ size = 15 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
};
export const ThumbIcon = svg(<><path d="M7 11v9H4v-9z" /><path d="M7 11l4-7c1.3 0 2.2 1 2 2.3L12.5 10H18a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7" /></>);
export const CommentIcon = svg(<path d="M4 5h16v11H9l-5 4z" />);
export const BulbIcon = svg(<><path d="M9 18h6" /><path d="M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" /></>);
export const EyeIcon = svg(<><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>);
export const BellIcon = svg(<><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.6 2.2H4.4z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></>);
export const ClockIcon = svg(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
export const RecognizeIcon = svg(<><circle cx="7.2" cy="7.4" r="3.6" /><circle cx="16.8" cy="16.6" r="3.6" /><path d="M9.7 9.9C11.3 11.2 12.8 12.7 14.3 14.1" /></>);

/** Counts as icons with numbers, each opening the record at the right place. */
export function Counts({ id, c, onOpen = openItem }) {
  if (!c) return null;
  const chip = (n, label, action, icon, hot = false) => n > 0 && (
    <button type="button" className={`rowcount${hot ? ' hot' : ''}`} onClick={() => onOpen(id, action)} title={`${n} ${label}`} aria-label={`${n} ${label}`}>{icon} {n}</button>
  );
  return (
    <span className="rowcounts">
      {c.reactions > 0 && (
        <button type="button" className="rowcount" onClick={() => onOpen(id, 'comments')} title={`${c.reactions} ${c.reactions === 1 ? 'reaction' : 'reactions'}`} aria-label={`${c.reactions} reactions`}>
          <span className="threadrx" aria-hidden="true"><i style={{ background: '#3F6E8C' }}><ThumbIcon size={10} /></i></span> {c.reactions}
        </button>
      )}
      {chip(c.comments, c.comments === 1 ? 'comment' : 'comments', 'comments', <CommentIcon size={14} />)}
      {chip(c.proposals, c.proposals === 1 ? 'proposal' : 'proposals', 'proposals', <BulbIcon size={14} />, true)}
      {c.round && <button type="button" className="rowcount hot" onClick={() => onOpen(id, null)} title={`Input round: ${c.round.in} of ${c.round.of} in`} aria-label={`${c.round.in} of ${c.round.of} in`}><ClockIcon size={14} /> {c.round.in} of {c.round.of}</button>}
    </span>
  );
}

const IconBtn = ({ label, onClick, children, on = false }) => (
  <button type="button" className="rowqb" aria-label={label} title={label} aria-pressed={on || undefined} onClick={(e) => { e.stopPropagation(); onClick(); }}>{children}</button>
);

/** Quick actions on a Name card: Comment, Propose a change, Recognize, React. Shown on hover. */
export function CardActions({ ctx, id, kind = 'behavior', onOpen }) {
  const toast = useToast();
  return (
    <span className="rowquick" aria-label="Quick actions">
      <IconBtn label="Comment" onClick={() => onOpen(id, 'compose')}><CommentIcon /></IconBtn>
      <IconBtn label="Propose a change" onClick={() => onOpen(id, 'propose')}><BulbIcon /></IconBtn>
      <IconBtn label="Recognize someone for this" onClick={() => window.dispatchEvent(new CustomEvent('cp-recognize', { detail: { seed: { behaviorId: id } } }))}><RecognizeIcon /></IconBtn>
      <IconBtn label="React" onClick={() => react(kind, id, null, 'agree').then(() => ctx.refreshCounts?.()).catch((e) => toast(e.message))}><ThumbIcon /></IconBtn>
    </span>
  );
}

/** What this person should do next on a row, from the counts. */
function nextStep(ctx, item, c) {
  if (c?.round?.asked && !c.round.mine) return `You were asked to weigh in${c.round.until ? ` by ${fmtDay(c.round.until)}` : ''}`;
  if (c?.round && item.owner_id === ctx.userId) return `You choose after the round closes${c.round.until ? ` on ${fmtDay(c.round.until)}` : ''}`;
  if (c?.proposals > 0 && item.owner_id === ctx.userId && !c.round) return `Review ${c.proposals === 1 ? 'the proposal' : `the ${c.proposals} proposals`} and choose`;
  return null;
}

/** Dot, counts, hover actions and (expanded) the proposals, the latest comment and the next step, for an item row. */
export const RowSocial = memo(function RowSocial({ ctx, item }) {
  const toast = useToast();
  const [view] = useRowView();
  const c = ctx.counts?.[item.id];
  const canPropose = item.kind === 'issue' && item.state === 'open' || (['goal', 'rock'].includes(item.kind) && item.state === 'open');
  async function quick(fn) { try { await fn(); await ctx.refreshCounts?.(); } catch (e) { toast(e.message); } }
  const next = view === 'expanded' ? nextStep(ctx, item, c) : null;
  const props = c?.decided ? <><b>Decision:</b> {c.decided}</> : c?.lead ? <><b>Leading proposal:</b> {c.lead}</> : c?.newest_proposal ? <><b>Proposal:</b> {c.newest_proposal}</> : null;
  return (
    <>
      {isNew(item.id, c) && <span className="newdot" role="img" aria-label="New activity" title="New activity since you last opened it" />}
      <Counts id={item.id} c={c} />
      <span className="rowquick" aria-label="Quick actions">
        <IconBtn label="React" onClick={() => quick(() => react('item', item.id, null, 'agree'))}><ThumbIcon /></IconBtn>
        <IconBtn label="Comment" onClick={() => openItem(item.id, 'compose')}><CommentIcon /></IconBtn>
        {canPropose && <IconBtn label="Propose" onClick={() => openItem(item.id, 'propose')}><BulbIcon /></IconBtn>}
        <IconBtn label={c?.following ? 'Unfollow' : 'Follow'} on={!!c?.following} onClick={() => quick(() => setFollow('item', item.id, !c?.following))}><BellIcon /></IconBtn>
      </span>
      {view === 'expanded' && (props || c?.latest || next) && (
        <span className="rowmore">
          {props && <span>{props}</span>}
          {c?.latest && <span><b>Latest comment, {c.latest.name ?? 'someone'}:</b> {c.latest.body}</span>}
          {next && <span><b>Next step:</b> {next}</span>}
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
