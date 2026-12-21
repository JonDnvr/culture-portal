import React, { useState, useEffect, useRef, useCallback } from 'react';
import { getInbox, inboxRead } from '../lib/api.js';
import { fmtDayTime } from '../lib/dates.js';

/**
 * The Inbox (R10.7): mentions of you and replies to you, at once, in the top
 * bar. "Following" holds the rest of the activity on records you follow.
 */

const WORD = { mention: 'mentioned you', reply: 'replied to you', activity: 'wrote', asked: 'asked for your view' };

export function InboxButton({ ctx }) {
  const [data, setData] = useState({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('you');
  const box = useRef(null);
  const load = useCallback(() => getInbox(ctx.org.id).then(setData).catch(() => {}), [ctx.org.id]);

  // Fresh on load, every minute while the page is showing, and when you come back to it.
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 60000);
    const vis = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [load]);
  useEffect(() => {
    if (!open) return undefined;
    load();
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [open, load]);

  const mine = data.items.filter((i) => i.kind !== 'activity');
  const rest = data.items.filter((i) => i.kind === 'activity');
  const shown = tab === 'you' ? mine : tab === 'following' ? rest : [];
  // Your drafts live here too (R10.8): stories, recognitions, session notes and awards you have not posted.
  const DRAFT_KIND = { stories: ['story', 'Story'], recognitions: ['recognition', 'Recognition'], iterations: ['iteration', 'Session'], grants: ['award', 'Award'] };
  const drafts = Object.entries(DRAFT_KIND).flatMap(([k, [kind, word]]) => (ctx.drafts?.[k] ?? []).map((r) => ({
    kind, word, id: r.id, at: r.updated_at ?? r.created_at,
    title: r.title || r.recipient || r.award?.name || r.ritual?.name || String(r.body ?? r.notes ?? '').replace(/<[^>]+>/g, ' ').trim().slice(0, 70) || 'Untitled'
  })));
  function openDraft(d) { setOpen(false); window.dispatchEvent(new CustomEvent('cp-drafts', { detail: { kind: d.kind, id: d.id } })); }

  function go(i) {
    setOpen(false);
    if (!i.read) { inboxRead(ctx.org.id, [i.id]).then(load).catch(() => {}); }
    // Opens the record at the comment it is about (R10.10).
    const action = i.comment_id ? `comment:${i.comment_id}` : i.kind === 'asked' ? 'proposals' : null;
    if (i.record_kind === 'behavior') { if (action) window.__cpPending = { kind: 'behavior', id: i.record_id, action }; ctx.openBehavior?.(i.record_id); }
    else window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind: i.record_kind, id: i.record_id, action } }));
  }
  async function all() { await inboxRead(ctx.org.id, null).catch(() => {}); load(); }

  return (
    <div className="memenu inboxwrap" ref={box}>
      <button className="topbtn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} title="Mentions of you and replies to you">
        <span className="navicon" aria-hidden="true" style={{ color: ctx.org?.accent || 'var(--accent)' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 13l2-7h12l2 7v5H4z" /><path d="M4 13h4l1 2h6l1-2h4" /></svg>
        </span>
        <span className="tlabel">Inbox</span>
        {data.unread > 0 && <span className="countchip" aria-label={`${data.unread} unread`}>{data.unread}</span>}
      </button>
      {open && (
        <div className="menupop inboxpop" role="dialog" aria-label="Inbox">
          <div className="inboxhead">
            <div className="seg small" role="group" aria-label="Inbox view">
              <button type="button" aria-pressed={tab === 'you'} onClick={() => setTab('you')}>For you ({mine.filter((i) => !i.read).length})</button>
              <button type="button" aria-pressed={tab === 'following'} onClick={() => setTab('following')}>Following</button>
              <button type="button" aria-pressed={tab === 'drafts'} onClick={() => setTab('drafts')}>Drafts{drafts.length ? ` (${drafts.length})` : ''}</button>
            </div>
            {data.unread > 0 && <button type="button" className="xlink" onClick={all}>Mark all read</button>}
          </div>
          {tab === 'drafts' && (
            <div className="inboxlist">
              {!drafts.length && <p className="quiet inboxempty">No drafts. Anything you save as a draft waits here until you post it.</p>}
              {drafts.map((d) => (
                <button key={`${d.kind}-${d.id}`} type="button" className="inboxrow" onClick={() => openDraft(d)}>
                  <span className="t"><b>{d.word}</b> · {d.title}</span>
                  {d.at && <span className="meta">{fmtDayTime(d.at)}</span>}
                </button>
              ))}
              {drafts.length > 0 && <button type="button" className="xlink" style={{ margin: '8px 10px' }} onClick={() => { setOpen(false); window.dispatchEvent(new Event('cp-drafts')); }}>Open all drafts</button>}
            </div>
          )}
          {tab !== 'drafts' && !shown.length && <p className="quiet inboxempty">{tab === 'you' ? 'Nothing for you. Mentions and replies show up here.' : 'No activity on what you follow yet.'}</p>}
          <div className="inboxlist">
            {shown.map((i) => (
              <button key={i.id} type="button" className={`inboxrow${i.read ? '' : ' unread'}`} onClick={() => go(i)}>
                <span className="t"><b>{i.mine ? 'You' : i.name ?? 'Someone'}</b> {WORD[i.kind]} on {i.title || 'a record'}</span>
                {i.text && <span className="meta inboxtext">{i.text}</span>}
                <span className="meta">{fmtDayTime(i.at)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
