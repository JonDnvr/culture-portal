import React, { useEffect, useRef, useState } from 'react';
import { ReactButton } from './Activity.jsx';
import { useToast } from './ui.jsx';
import { personName } from './items.jsx';
import { addComment, addIdea } from '../lib/api.js';
import { PARTS, isFinal } from '../lib/ideas.js';

/*
 * Practice ideas (R11.8.2). An idea is a comment with a label, so it shows in
 * Activity too, with the same reactions and replies.
 */

const nameOf = (ctx, c) => c.name ?? personName(ctx, c.user_id) ?? 'Someone';

/** A box to write one idea. With no part given, it asks which kind. */
function IdeaForm({ ctx, rec, reload, part = null, onClose }) {
  const toast = useToast();
  const [kind, setKind] = useState(part ?? 'tip');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  async function post() {
    if (!text.trim() || busy) return;
    setBusy(true);
    try { await addComment(ctx.org.id, 'behavior', rec.id, text, null, null, kind); reload(); onClose(); }
    catch (e) { toast(e.message); setBusy(false); }
  }
  return (
    <div className="ideaform">
      {!part && (
        <div className="seg small" role="group" aria-label="Kind of idea">
          {Object.entries(PARTS).map(([k, p]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{p.label}</button>)}
        </div>
      )}
      <textarea rows={2} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={PARTS[kind].placeholder} aria-label={`Your ${PARTS[kind].one}`}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) post(); if (e.key === 'Escape') onClose(); }} />
      <div className="btnrow">
        <button type="button" className="btn small" disabled={busy || !text.trim()} onClick={post}>Add</button>
        <button type="button" className="btn ghost small" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/** "Add an idea" from the home card or an email: a box at the top of the guide. */
export function IdeaOpener({ ctx, b, rec, reload }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    const on = (ev) => {
      if (ev.detail?.id !== b.id) return;
      setOpen(true);
      setTimeout(() => box.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 80);
    };
    window.addEventListener('cp-idea', on);
    return () => window.removeEventListener('cp-idea', on);
  }, [b.id]);
  if (!open || !rec || !isFinal(b)) return null;
  return (
    <div ref={box} className="block ideaopener">
      <h4>Add an idea</h4>
      <IdeaForm ctx={ctx} rec={rec} reload={reload} onClose={() => setOpen(false)} />
    </div>
  );
}

/** One idea under its list: who, what, reactions, replies, and for admins the way onto the list. */
function Idea({ ctx, rec, reload, c }) {
  const toast = useToast();
  const p = PARTS[c.part];
  const replies = (rec.comments ?? []).filter((x) => x.parent_id === c.id);
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState('');
  const [words, setWords] = useState(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!reply.trim() || busy) return;
    setBusy(true);
    try { await addComment(ctx.org.id, 'behavior', rec.id, reply, c.id); setReply(''); reload(); }
    catch (e) { toast(e.message); }
    setBusy(false);
  }
  async function add() {
    setBusy(true);
    try { await addIdea(c.id, words); toast(`Added to ${p.list}.`); await ctx.reload?.(); reload(); setWords(null); }
    catch (e) { toast(e.message); }
    setBusy(false);
  }
  const count = replies.length;
  const noun = c.part === 'question' ? ['answer', 'answers'] : ['reply', 'replies'];
  return (
    <li className="idea">
      <div className="ideabody">{c.body}</div>
      <div className="meta">{nameOf(ctx, c)}</div>
      <div className="threadrow">
        <ReactButton rec={rec} comment={c} sum={c.rx} reload={reload} />
        {c.rx?.total > 0 && <span className="meta">{c.rx.total}</span>}
        <button type="button" className="threadib" aria-expanded={open} onClick={() => setOpen(!open)}>
          {count ? `${count} ${noun[count === 1 ? 0 : 1]}` : c.part === 'question' ? 'Answer' : 'Reply'}
        </button>
        {(ctx.canEdit || (ctx.behaviors ?? []).find((b) => b.id === rec.id)?.owner_id === ctx.userId) && words === null && <button type="button" className="threadib" onClick={() => setWords(c.body)}>Add to {p.list}</button>}
      </div>
      {words !== null && (
        <div className="ideaform">
          <textarea rows={2} autoFocus value={words} onChange={(e) => setWords(e.target.value)} aria-label="Words for the list" />
          <div className="btnrow">
            <button type="button" className="btn small" disabled={busy || !words.trim()} onClick={add}>Add to {p.list}</button>
            <button type="button" className="btn ghost small" onClick={() => setWords(null)}>Cancel</button>
          </div>
        </div>
      )}
      {open && (
        <div className="ideareplies">
          {replies.map((r) => <p key={r.id}><b>{nameOf(ctx, r)}</b> {r.body}</p>)}
          <div className="ideaform">
            <textarea rows={2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={c.part === 'question' ? 'Your answer' : `Reply to ${nameOf(ctx, c)}`} aria-label="Reply"
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); }} />
            <div className="btnrow"><button type="button" className="btn small" disabled={busy || !reply.trim()} onClick={send}>{c.part === 'question' ? 'Answer' : 'Reply'}</button></div>
          </div>
        </div>
      )}
    </li>
  );
}

/** One list in "How to practice it", with the team's ideas under it once the wording is final. */
/** `bare`: the screen already shows the lines, so only the team's ideas and the link to add one. */
export function PracticeList({ ctx, b, rec, reload, part, bare = false }) {
  const p = PARTS[part];
  const items = b[p.field] ?? [];
  const [adding, setAdding] = useState(false);
  const open = !!rec && isFinal(b);
  const mine = (rec?.comments ?? []).filter((c) => c.part === part && !c.parent_id);
  const waiting = mine.filter((c) => !c.added_at);
  // A line that came from an idea says whose it was, while it still reads the same.
  const from = new Map(mine.filter((c) => c.added_at).map((c) => [c.added_text, c]));
  const show = (c) => window.dispatchEvent(new CustomEvent('cp-thread', { detail: { kind: 'behavior', id: b.id, action: `comment:${c.id}` } }));
  if ((bare || !items.length) && !waiting.length && !open) return null;
  return (
    <div className="block">
      {!bare && <h4>{p.title}</h4>}
      {!bare && items.length > 0 && (
        <ul>{items.map((x, i) => {
          const c = from.get(x);
          const n = c ? (rec.comments ?? []).filter((r) => r.parent_id === c.id).length : 0;
          return <li key={i}>{x}{c && <> <button type="button" className="xlink ideafrom" onClick={() => show(c)}>from {nameOf(ctx, c)}{n ? ` · ${n} ${n === 1 ? 'reply' : 'replies'}` : ''}</button></>}</li>;
        })}</ul>
      )}
      {waiting.length > 0 && (
        <div className="teamideas">
          <div className="meta">From the team</div>
          <ul>{waiting.map((c) => <Idea key={c.id} ctx={ctx} rec={rec} reload={reload} c={c} />)}</ul>
        </div>
      )}
      {open && (adding
        ? <IdeaForm ctx={ctx} rec={rec} reload={reload} part={part} onClose={() => setAdding(false)} />
        : <button type="button" className="xlink ideaadd" onClick={() => setAdding(true)}>{p.add}</button>)}
    </div>
  );
}
