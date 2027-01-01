import React, { useState, useEffect, useCallback } from 'react';
import { getInbox, inboxRead, setFollow } from '../lib/api.js';
import { updateLine, updatesTitle, updateOpen } from '../../supabase/functions/_shared/behaviorUpdates.js';
import { fmtDayTime } from '../lib/dates.js';
import { PARTS } from '../lib/ideas.js';
import { openReview } from './reviewEvent.js';
import { ownColor } from '../../supabase/functions/_shared/button.js';
import { useToast } from './ui.jsx';

/**
 * The Inbox (R10.7): mentions of you and replies to you, on a page of its own
 * that the top bar opens. "Following" holds the rest of the activity on records you follow.
 */

const WORD = { mention: 'mentioned you', reply: 'replied to you', activity: 'wrote', asked: 'asked for your view' };
/** What happened, between the name and the record's title. */
function did(i) {
  const idea = PARTS[i.part]?.one;
  if (i.kind === 'dri') return 'made you the DRI of';
  if (i.kind === 'owner') return 'made you the owner of';
  if (i.kind === 'idea_added') return `added your ${idea ?? 'idea'} to the list on`;
  if (i.kind === 'final') return 'made final:';
  if (i.kind === 'declined') return 'turned down your proposal on';
  if (i.kind === 'invite') return 'invites your ideas, starting with';
  if (idea && i.kind === 'activity') return `added a ${idea} to`;
  if (idea && i.kind === 'mention') return `mentioned you in a ${idea} on`;
  return `${WORD[i.kind] ?? 'wrote'} on`;
}

// The top bar's count and the page show the same list: whichever loads it tells the other.
const NONE = { unread: 0, items: [] };
let last = { org: null, data: NONE };
let lastTab = 'you';   // Back from a record returns to the tab you were on
function useInbox(orgId) {
  const [data, setData] = useState(() => (last.org === orgId ? last.data : NONE));
  const [ready, setReady] = useState(last.org === orgId);
  const load = useCallback(() => getInbox(orgId).then((d) => {
    last = { org: orgId, data: d };
    window.dispatchEvent(new Event('cp-inbox'));
  }).catch(() => setReady(true)), [orgId]);
  useEffect(() => {
    const take = () => { if (last.org === orgId) { setData(last.data); setReady(true); } else setData(NONE); };
    take();
    window.addEventListener('cp-inbox', take);
    load();
    return () => window.removeEventListener('cp-inbox', take);
  }, [orgId, load]);
  return { data, load, ready };
}

/** The top bar's Inbox: its unread count, and the way to the page. */
export function InboxButton({ ctx, current }) {
  const { data, load } = useInbox(ctx.org.id);
  // Fresh every minute while the page is showing, and when you come back to it.
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) load(); }, 60000);
    const vis = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [load]);
  return (
    <button className="topbtn" aria-current={current ? 'page' : undefined} onClick={() => ctx.goto('inbox')} title="Mentions of you and replies to you">
      <span className="navicon" aria-hidden="true" style={{ color: ownColor(ctx.org?.accent) || 'var(--accent)' }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 13l2-7h12l2 7v5H4z" /><path d="M4 13h4l1 2h6l1-2h4" /></svg>
      </span>
      <span className="tlabel">Inbox</span>
      {data.unread > 0 && <span className="countchip" aria-label={`${data.unread} unread`}>{data.unread}</span>}
    </button>
  );
}

/** The day's changes on the behaviors you follow: the first five, then the rest in place. */
function Updates({ ctx, i, onLine, onUnfollow }) {
  const [all, setAll] = useState(false);
  const lines = i.lines ?? [];
  const shown = all ? lines : lines.slice(0, 5);
  return (
    <div className={`inboxrow updates${i.read ? '' : ' unread'}`}>
      {lines.length > 1 && <span className="t"><b>{updatesTitle(lines, ctx.org.behavior_label_plural)}</b></span>}
      {shown.map((l) => (
        <span className="updateline" key={`${l.behavior_id}-${l.part}-${l.source_id}`}>
          <button type="button" className="linkbtn" onClick={() => onLine(i, l)}>{updateLine(l)}</button>
          <button type="button" className="linkbtn meta" aria-label={`Unfollow ${l.number}. ${l.title}`} onClick={() => onUnfollow(l)}>Unfollow</button>
        </span>
      ))}
      {lines.length > shown.length && <button type="button" className="linkbtn" onClick={() => setAll(true)}>See all {lines.length}</button>}
      <span className="meta">{fmtDayTime(i.at)}{!i.read && ' · Unread'}</span>
    </div>
  );
}

export function InboxPage({ ctx }) {
  const toast = useToast();
  const { data, load, ready } = useInbox(ctx.org.id);
  const [tab, setTabNow] = useState(lastTab);
  const setTab = (t) => { lastTab = t; setTabNow(t); };

  const mine = data.items.filter((i) => i.kind !== 'activity');
  const rest = data.items.filter((i) => i.kind === 'activity');
  const shown = tab === 'you' ? mine : tab === 'following' ? rest : [];
  // Your drafts live here too (R10.8): stories, recognitions, session notes and awards you have not posted.
  const DRAFT_KIND = { stories: ['story', 'Story'], recognitions: ['recognition', 'Recognition'], iterations: ['iteration', 'Session'], grants: ['award', 'Award'] };
  const drafts = Object.entries(DRAFT_KIND).flatMap(([k, [kind, word]]) => (ctx.drafts?.[k] ?? []).map((r) => ({
    kind, word, id: r.id, at: r.updated_at ?? r.created_at,
    title: r.title || r.recipient || r.award?.name || r.ritual?.name || String(r.body ?? r.notes ?? '').replace(/<[^>]+>/g, ' ').trim().slice(0, 70) || 'Untitled'
  })));
  function openDraft(d) { window.dispatchEvent(new CustomEvent('cp-drafts', { detail: { kind: d.kind, id: d.id } })); }

  function go(i) {
    if (!i.read) { inboxRead(ctx.org.id, [i.id]).then(load).catch(() => {}); }
    if (i.kind === 'weekly' || i.kind === 'weekly_preview') { ctx.openRecord(i.kind === 'weekly' ? 'weekly' : 'weeklydesk', i.record_id); return; }
    if (i.kind === 'feature_ask') { ctx.openOff?.(i.record_kind.split(':')[1]); return; }
    if (i.kind === 'recommend') { window.dispatchEvent(new CustomEvent('cp-target', { detail: 'recommend' })); return; }
    if (i.kind === 'review_open') { ctx.openLive(i.record_id); return; }
    if (i.kind === 'review_recap') { openReview('recap', i.record_id); return; }
    // Opens the record at the comment it is about (R10.10).
    const action = i.comment_id ? `comment:${i.comment_id}` : ['asked', 'miles_added', 'declined'].includes(i.kind) ? 'proposals' : null;
    if (i.record_kind === 'behavior') { if (action) window.__cpPending = { kind: 'behavior', id: i.record_id, action }; ctx.openBehavior?.(i.record_id); }
    else window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind: i.record_kind, id: i.record_id, action } }));
  }
  // One of the day's lines about a behavior you follow (R11.30).
  function goLine(i, l) {
    if (!i.read) { inboxRead(ctx.org.id, [i.id]).then(load).catch(() => {}); }
    const [kind, id] = updateOpen(l).split(':');
    if (kind !== 'behavior') { ctx.openRecord(kind, id); return; }
    window.__cpPractice = { id, part: l.part };
    ctx.openBehavior?.(id);
  }
  async function unfollow(l) {
    try { await setFollow('behavior', l.behavior_id, false); toast(`You no longer follow ${l.number}. ${l.title}.`); load(); }
    catch (e) { toast(e.message); }
  }
  async function all() { await inboxRead(ctx.org.id, null).catch(() => {}); load(); }

  const unreadMine = mine.filter((i) => !i.read).length;
  return (
    <>
      <div className="dateline">Mentions, replies, activity, and drafts</div>
      <div className="detailhead">
        <h1 className="pagetitle">Inbox</h1>
        {data.unread > 0 && <div className="btnrow" style={{ marginTop: 0 }}><button type="button" className="btn ghost small" onClick={all}>Mark all read</button></div>}
      </div>
      <p className="lede">What needs your eye, newest first.</p>
      <div className="tabs" role="group" aria-label="Inbox view">
        <button type="button" className="tab" aria-pressed={tab === 'you'} onClick={() => setTab('you')}>For you{unreadMine ? ` (${unreadMine})` : ''}</button>
        <button type="button" className="tab" aria-pressed={tab === 'following'} onClick={() => setTab('following')}>Following</button>
        <button type="button" className="tab" aria-pressed={tab === 'drafts'} onClick={() => setTab('drafts')}>Drafts{drafts.length ? ` (${drafts.length})` : ''}</button>
      </div>
      {tab === 'drafts' && !drafts.length && <div className="empty">No drafts. Anything you save as a draft waits here until you post it.</div>}
      {tab === 'drafts' && drafts.length > 0 && (
        <>
          <div className="inboxlist">
            {drafts.map((d) => (
              <button key={`${d.kind}-${d.id}`} type="button" className="inboxrow" onClick={() => openDraft(d)}>
                <span className="t"><b>{d.word}</b> · {d.title}</span>
                {d.at && <span className="meta">{fmtDayTime(d.at)}</span>}
              </button>
            ))}
          </div>
          <div className="btnrow"><button type="button" className="btn ghost small" onClick={() => window.dispatchEvent(new Event('cp-drafts'))}>Open all drafts</button></div>
        </>
      )}
      {tab !== 'drafts' && !shown.length && <div className="empty">{!ready ? 'Loading…' : tab === 'you' ? 'Nothing for you. Mentions and replies show up here.' : 'No activity on what you follow yet.'}</div>}
      {tab !== 'drafts' && shown.length > 0 && (
        <div className="inboxlist">
          {shown.map((i) => (i.kind === 'behaviors' ? <Updates key={i.id} ctx={ctx} i={i} onLine={goLine} onUnfollow={unfollow} /> : (
            <button key={i.id} type="button" className={`inboxrow${i.read ? '' : ' unread'}`} onClick={() => go(i)}>
              <span className="t">{i.kind === 'weekly' ? <><b>Your weekly email</b> · {i.title}</>
                : i.kind === 'weekly_preview' ? <><b>To look over</b> · {i.title}</>
                  : i.kind === 'recommend' || i.kind === 'feature_ask' ? <b>{i.title}</b>
                  : i.kind === 'review_open' || i.kind === 'review_recap' ? <b>{i.text}</b>
                  : i.kind === 'miles_added' ? <><b>Miles</b> added to your proposal on {i.title || 'a record'}</>
                  : <><b>{i.mine ? 'You' : i.name ?? 'Someone'}</b> {did(i)} {i.title || 'a record'}</>}</span>
              {i.text && !i.kind.startsWith('review_') && <span className="meta inboxtext">{i.text}</span>}
              <span className="meta">{fmtDayTime(i.at)}{!i.read && ' · Unread'}</span>
            </button>
          )))}
        </div>
      )}
    </>
  );
}
