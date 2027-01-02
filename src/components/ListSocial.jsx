import React, { memo, useEffect, useState, useSyncExternalStore } from 'react';
import { setFollow, listStories, listRecognitions, listTaggedComments } from '../lib/api.js';
import { seenRows, taggedSince } from '../lib/seenRows.js';
import { useToast, RunMenu, Loading, useOnScreen } from './ui.jsx';
import { fmtDay } from '../lib/dates.js';
import { ReactButton } from './Reactions.jsx';
import { socialFor, recordLink, openThread } from '../lib/socialKinds.js';
import { clearPeek } from '../lib/longPress.js';
import { tellStory, practiceWays, runWays, recognizeFor, raiseIssue, revisitDecision, markDone, sendRecord } from '../lib/socialActions.js';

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

// The page knows the row size too, so CSS can hide the social parts on compact rows.
const markRoot = (v) => { if (typeof document !== 'undefined') { clearPeek(); document.documentElement.classList.toggle('rv-compact', v !== 'expanded'); document.documentElement.classList.toggle('rv-expanded', v === 'expanded'); } };
function currentView() {
  if (view === null) { try { view = sessionStorage.getItem(VIEW_KEY) || 'compact'; } catch { view = 'compact'; } markRoot(view); }
  return view;
}
const subscribe = (f) => { listeners.add(f); return () => listeners.delete(f); };

export function useRowView() {
  const v = useSyncExternalStore(subscribe, currentView, currentView);
  const set = (x) => { view = x; markRoot(x); try { sessionStorage.setItem(VIEW_KEY, x); } catch { /* ignore */ } emit(); };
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

/** Click anywhere on a box that is not a link, button or field to open it. Spread onto the box. */
export const clickOpen = (open) => ({
  onClick: (e) => {
    if (e.defaultPrevented || e.target.closest?.('a,button,input,select,textarea,label,summary,[role="button"],[role="link"],[role="menuitem"],.xlink,.rowquick,.rowcounts,.menupop')) return;
    if (window.getSelection?.().toString()) return;
    open();
  },
  style: { cursor: 'pointer' }
});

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
const ThumbIcon = svg(<><path d="M7 11v9H4v-9z" /><path d="M7 11l4-7c1.3 0 2.2 1 2 2.3L12.5 10H18a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7" /></>);
const CommentIcon = svg(<path d="M4 5h16v11H9l-5 4z" />);
const BulbIcon = svg(<><path d="M9 18h6" /><path d="M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" /></>);
const EyeIcon = svg(<><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>);
const BellIcon = svg(<><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.6 2.2H4.4z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></>);
const ClockIcon = svg(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
const SendIcon = svg(<><path d="M21 3 10 14" /><path d="M21 3l-7 18-4-7-7-4z" /></>);
const BookIcon = svg(<><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" /></>);
const LinkIcon = ({ size = 14 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>;
const FlagIcon = svg(<><path d="M5 21V4" /><path d="M5 4h11l-2 4 2 4H5" /></>);
const CheckIcon = svg(<path d="m6 12 4 4 8-8" />);
const RefreshIcon = svg(<><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>);
const PlayIcon = svg(<path d="M8 5.5v13l10.5-6.5z" />);
const RecognizeIcon = svg(<path d="M12 2.6l2.86 5.8 6.4.93-4.63 4.5 1.1 6.37L12 17.2l-5.73 3 1.1-6.37-4.63-4.5 6.4-.93z" />);

/** Counts as icons with numbers, each opening the record at the right place. */
/** What hangs off a record (R10.10): a rock's or issue's own items, a theme's or measure's tied items. */
function tiedCount(ctx, kind, sub, id) {
  const items = (ctx?.items ?? []).filter((i) => !i.archived);
  if (kind === 'item' && ['rock', 'goal', 'issue', 'decision'].includes(sub)) return items.filter((i) => i.parent_id === id).length;
  if (kind === 'theme') return items.filter((i) => i.theme_id === id).length + (ctx.measures ?? []).filter((m) => m.theme_id === id && m.active !== false).length;
  if (kind === 'measure') return items.filter((i) => i.measure_id === id).length;
  return 0;
}

function Counts({ id, c, onOpen = openItem, kind = 'item', sub = null, ctx = null }) {
  const [seenOpen, setSeenOpen] = useState(false);
  const tied = ctx ? tiedCount(ctx, kind, sub, id) : 0;
  if (!c && !tied) return null;
  c = c ?? {};
  const want = socialFor(kind, sub).counts;
  const chip = (n, label, action, icon, hot = false, title = null) => n > 0 && (
    <button type="button" className={`rowcount${hot ? ' hot' : ''}`} onClick={(e) => { e.stopPropagation(); onOpen(id, action); }} title={title ?? `${n} ${label}`} aria-label={`${n} ${label}`}>{icon} {n}</button>
  );
  const seen = (c.stories ?? 0) + (c.recognitions ?? 0) + (c.seen30 ?? 0);
  const split = [c.stories && `${c.stories} ${c.stories === 1 ? 'story' : 'stories'}`, c.recognitions && `${c.recognitions} ${c.recognitions === 1 ? 'recognition' : 'recognitions'}`, c.seen30 && `${c.seen30} tagged ${c.seen30 === 1 ? 'comment' : 'comments'} in the last 30 days`].filter(Boolean).join(' · ');
  return (
    <span className="rowcounts">
      {want.includes('reactions') && c.reactions > 0 && (
        <button type="button" className="rowcount" onClick={(e) => { e.stopPropagation(); onOpen(id, 'comments'); }} title={`${c.reactions} ${c.reactions === 1 ? 'reaction' : 'reactions'}`} aria-label={`${c.reactions} reactions`}>
          <span className="threadrx" aria-hidden="true"><i style={{ background: '#3F6E8C' }}><ThumbIcon size={10} /></i></span> {c.reactions}
        </button>
      )}
      {want.includes('comments') && chip(c.comments, c.comments === 1 ? 'comment' : 'comments', 'comments', <CommentIcon size={14} />)}
      {want.includes('proposals') && chip(c.proposals, c.proposals === 1 ? 'proposal' : 'proposals', 'proposals', <BulbIcon size={14} />, true)}
      {want.includes('seen') && seen > 0 && (
        <span className="threadrw">
          {ctx && kind === 'behavior'
            ? <button type="button" className="rowcount" aria-expanded={seenOpen} onClick={(e) => { e.stopPropagation(); setSeenOpen(!seenOpen); }} title={`Seen in action: ${split}`} aria-label={`${seen} seen in action`}><EyeIcon size={14} /> {seen}</button>
            : chip(seen, 'seen in action', 'seen', <EyeIcon size={14} />, false, `Seen in action: ${split}`)}
          {seenOpen && <SeenList ctx={ctx} behaviorId={id} onClose={() => setSeenOpen(false)} />}
        </span>
      )}
      {want.includes('issues') && chip(c.issues, c.issues === 1 ? 'issue raised' : 'issues raised', null, <FlagIcon size={14} />)}
      {tied > 0 && chip(tied, tied === 1 ? 'item tied to it' : 'items tied to it', 'tied', <LinkIcon size={14} />)}
      {want.includes('following') && chip(c.followers, 'following', null, <BellIcon size={14} />)}
      {want.includes('round') && c.round && <button type="button" className="rowcount hot" onClick={(e) => { e.stopPropagation(); onOpen(id, null); }} title={`Input round: ${c.round.in} of ${c.round.of} in`} aria-label={`${c.round.in} of ${c.round.of} in`}><ClockIcon size={14} /> {c.round.in} of {c.round.of}</button>}
    </span>
  );
}

const LISTS = {
  all: { head: 'Seen in action', none: 'Nothing to list yet.' },
  story: { head: 'Stories', none: 'No stories yet.' },
  recognition: { head: 'Recognition', none: 'No recognition yet.' }
};
const ROW_WORD = { story: 'Story', recognition: 'Recognition', comment: 'Comment' };

/** What a count is made of, newest first: a behavior's stories, its recognition, or everything seen in action. */
export function SeenList({ ctx, behaviorId, only = null, onClose }) {
  const [rows, setRows] = useState(null);
  const pop = useOnScreen(rows ?? true);   // the list grows once loaded
  const { head, none } = LISTS[only ?? 'all'];
  useEffect(() => {
    let live = true;
    Promise.all([
      only === 'recognition' ? [] : listStories(ctx.org.id, { behaviorId }),
      only === 'story' ? [] : listRecognitions(ctx.org.id, { behaviorId }),
      only ? [] : listTaggedComments(ctx.org.id, behaviorId, taggedSince())
    ]).then(([stories, recognitions, comments]) => {
      const named = comments.map((c) => ({ ...c, who: ctx.people?.find((x) => x.user_id === c.user_id)?.display_name ?? 'Someone' }));
      if (live) setRows(seenRows({ stories, recognitions, comments: named }, only));
    }).catch(() => live && setRows(false));
    return () => { live = false; };
  }, [behaviorId, only]);
  // Escape closes it from wherever focus is, and focus goes back to the count that opened it.
  useEffect(() => {
    const from = document.activeElement;
    const k = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); from?.focus?.({ preventScroll: true }); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const plain = (t) => String(t ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
  const open = (x) => { onClose(); if (x.kind === 'comment') openThread(x.on.kind, x.on.id, `comment:${x.id}`); else ctx.openRecord?.(x.kind, x.id); };
  const page = () => { onClose(); ctx.openBehavior?.(behaviorId); sendThread('behavior', behaviorId, 'posts'); };
  return (
    <div ref={pop} className="menupop seenlist" role="dialog" aria-label={head} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <div className="menuhead">{head}</div>
      {rows === null ? <Loading /> : rows === false ? <p className="meta">That didn’t load. Close it and try again.</p> : !rows.length ? <p className="meta">{none}</p> : rows.map((x) => (
        <button key={`${x.kind}-${x.id}`} type="button" className="mi" onClick={() => open(x)}>
          <span className="kindword">{ROW_WORD[x.kind]}</span> <b>{x.who}</b> <span className="meta">{fmtDay(String(x.at).slice(0, 10))}</span>
          <span className="seenlinet">{plain(x.text)}</span>
        </button>
      ))}
      <button type="button" className="mi xlink" onClick={page}>Open the {ctx.term?.one ?? 'behavior'}'s page</button>
    </div>
  );
}

const IconBtn = ({ label, onClick, children, on = false }) => (
  <button type="button" className="rowqb" aria-label={label} title={label} aria-pressed={on || undefined} onClick={(e) => { e.stopPropagation(); onClick(); }}>{children}</button>
);

/** Opens any record, then hands the thread an action (compose, propose, comments...). */
function opener(ctx, kind) {
  if (kind === 'item') return openItem;
  return (id, action = null) => {
    if (kind === 'behavior') ctx.openBehavior?.(id); else ctx.openRecord?.(kind, id);
    if (action) sendThread(kind, id, action);
  };
}

/** Hover actions for any record, from socialFor: icons with tooltips. */
function QuickActions({ ctx, kind, sub = null, id, title = '', onOpen = null, canPropose = true, extra = {} }) {
  const toast = useToast();
  const open = onOpen ?? opener(ctx, kind);
  const c = ctx.counts?.[id];
  const acts = socialFor(kind, sub).actions;
  async function quick(fn, said = null) { try { await fn(); await ctx.refreshCounts?.(); if (said) toast(said); } catch (e) { toast(e.message); } }
  return (
    <span className="rowquick" aria-label="Quick actions">
      {acts.includes('react') && <ReactButton row rec={{ kind, id }} sum={{ mine: c?.mine ?? null }} reload={() => ctx.refreshCounts?.()} />}
      {acts.includes('comment') && <IconBtn label="Comment" onClick={() => open(id, 'compose')}><CommentIcon /></IconBtn>}
      {acts.includes('propose') && canPropose && <IconBtn label="Propose" onClick={() => open(id, 'propose')}><BulbIcon /></IconBtn>}
      {acts.includes('practice') && <RunMenu look="icon" label="Practice It" icon={<PlayIcon />} {...practiceWays(id, ctx.canLead)} />}
      {acts.includes('run') && <RunMenu look="icon" label="Run" icon={<PlayIcon />} {...runWays(ctx, kind, id)} />}
      {acts.includes('story') && <IconBtn label="Tell a story" onClick={() => tellStory(id)}><BookIcon /></IconBtn>}
      {acts.includes('recognize') && <IconBtn label="Recognize someone for this" onClick={() => recognizeFor(id)}><RecognizeIcon /></IconBtn>}
      {acts.includes('raise') && <IconBtn label="Raise an issue" onClick={() => raiseIssue(id, kind, sub)}><FlagIcon /></IconBtn>}
      {acts.includes('revisit') && <IconBtn label="Revisit" onClick={() => revisitDecision({ title, behavior_ids: extra.behavior_ids })}><RefreshIcon /></IconBtn>}
      {acts.includes('done') && !['done', 'cancelled'].includes(extra.state) && <IconBtn label="Mark done" onClick={() => markDone({ id, title, behavior_ids: extra.behavior_ids })}><CheckIcon /></IconBtn>}
      {acts.includes('tostory') && <IconBtn label="Turn into a story" onClick={() => tellStory(extra.behaviorId ?? null, { kind, id }, extra.body ?? '')}><BookIcon /></IconBtn>}
      {acts.includes('follow') && <IconBtn label={c?.following ? 'Unfollow' : 'Follow'} on={!!c?.following} onClick={() => quick(() => setFollow(kind, id, !c?.following))}><BellIcon /></IconBtn>}
      {acts.includes('send') && <IconBtn label="Send" onClick={() => sendRecord(kind, id, title, toast)}><SendIcon /></IconBtn>}
    </span>
  );
}

/** Dot, counts, hover actions and (expanded) the latest comment, for any row or card that is not an item. */
export const ListSocial = memo(function ListSocial({ ctx, kind, sub = null, id, title = '', onOpen = null, extra = {}, more = null }) {
  useRowView(); // re-render when the row size changes
  const c = ctx.counts?.[id];
  const open = onOpen ?? opener(ctx, kind);
  return (
    <span className="rowsocial hasquick">
      {isNew(id, c) && <span className="newdot" role="img" aria-label="New activity" title="New activity since you last opened it" />}
      <Counts id={id} c={c} onOpen={open} kind={kind} sub={sub} ctx={ctx} />
      <QuickActions ctx={ctx} kind={kind} sub={sub} id={id} title={title} onOpen={open} extra={extra} />
      {(c?.latest || more) && (
        <span className="rowmore">
          {more}
          {c?.latest && <span><b>Latest comment, {c.latest.name ?? 'someone'}:</b> {c.latest.body}</span>}
        </span>
      )}
    </span>
  );
}, (a, b) => a.id === b.id && a.title === b.title && a.more === b.more && a.ctx.counts?.[a.id] === b.ctx.counts?.[b.id]);

/** What this person should do next on a row, from the counts. */
function nextStep(ctx, item, c) {
  if (c?.round?.asked && !c.round.mine) return `You were asked to weigh in${c.round.until ? ` by ${fmtDay(c.round.until)}` : ''}`;
  if (c?.round && item.owner_id === ctx.userId) return `You choose after the round closes${c.round.until ? ` on ${fmtDay(c.round.until)}` : ''}`;
  if (c?.proposals > 0 && item.owner_id === ctx.userId && !c.round) return `Review ${c.proposals === 1 ? 'the proposal' : `the ${c.proposals} proposals`} and choose`;
  return null;
}

/** Dot, counts, hover actions and (expanded) the proposals, the latest comment and the next step, for an item row. */
export const RowSocial = memo(function RowSocial({ ctx, item }) {
  useRowView(); // re-render when the row size changes
  const c = ctx.counts?.[item.id];
  const canPropose = item.kind === 'issue' && item.state === 'open' || (['goal', 'rock'].includes(item.kind) && item.state === 'open');
  const next = nextStep(ctx, item, c);
  return (
    <>
      {isNew(item.id, c) && <span className="newdot" role="img" aria-label="New activity" title="New activity since you last opened it" />}
      <Counts id={item.id} c={c} kind="item" sub={item.kind} ctx={ctx} />
      <QuickActions ctx={ctx} kind="item" sub={item.kind} id={item.id} title={item.title} onOpen={openItem} canPropose={canPropose} extra={{ state: item.state, behavior_ids: item.behavior_ids }} />
      {/* Expanded item rows: the next step only; the latest comment and proposal stay on the item. */}
      {next && (
        <span className="rowmore">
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
