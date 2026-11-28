import React, { useEffect, useRef, useState } from 'react';
import { Rich } from './RichText.jsx';
import { askMiles, listMilesThreads, getMilesThread, rateMilesMessage, getAiUsage } from '../lib/api.js';

/**
 * Miles, the coach: a button at the far right of the top bar that opens a
 * panel beside any page (full screen on a phone). Conversations are private.
 * Miles starts from the page you're on, so on a behavior you can just ask
 * about "this one".
 */
export function MilesButton({ open, onToggle, name = 'Miles' }) {
  return (
    <button className="topbtn milesbtn" aria-expanded={open} aria-controls="miles-panel" onClick={onToggle}
      title={`Ask ${name}, your culture coach`}>
      <span className="milesmark" aria-hidden="true">M</span>
      <span className="tlabel">{name}</span>
    </button>
  );
}

// [[b:3]] and [[r:R2]] in an answer become links into the portal. They are
// written as links to a placeholder address so the shared formatter keeps
// them, then caught on click.
const REF_HOST = 'https://miles.ref/';

function withLinks(text, ctx) {
  const byNum = new Map((ctx.behaviors ?? []).map((b) => [Number(b.number), b]));
  return String(text ?? '').replace(/\[\[(b|r):\s*([A-Za-z0-9]+)\]\]/g, (m, kind, ref) => {
    if (kind === 'b') {
      const b = byNum.get(Number(ref));
      return b ? `[${String(b.number).padStart(2, '0')} ${b.title}](${REF_HOST}b/${b.id})` : m;
    }
    const r = ref.length >= 6 && (ctx.rituals ?? []).find((x) => String(x.id).startsWith(ref.toLowerCase()));
    return r ? `[${r.name}](${REF_HOST}r/${r.id})` : m;
  });
}

const STARTERS = [
  'Which of our behaviors does the record show we live least?',
  'What matters most for me this week?',
  'Suggest one change to a ritual that would help.',
  'Help us write a new behavior.'
];

export default function MilesPanel({ ctx, page, onClose, name = 'Miles' }) {
  const [threads, setThreads] = useState([]);
  const [threadId, setThreadId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [usage, setUsage] = useState(null);
  const [showPast, setShowPast] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    listMilesThreads().then(setThreads).catch(() => {});
    getAiUsage(ctx.org.id).then(setUsage).catch(() => {});
    inputRef.current?.focus();
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages, busy]);

  const openThread = async (id) => {
    setShowPast(false); setErr('');
    setThreadId(id);
    setMessages(await getMilesThread(id));
  };

  const fresh = () => { setThreadId(null); setMessages([]); setErr(''); setShowPast(false); inputRef.current?.focus(); };

  const send = async (q) => {
    const message = (q ?? text).trim();
    if (!message || busy) return;
    setErr(''); setText(''); setBusy(true);
    setMessages((m) => [...m, { id: `local-${Date.now()}`, role: 'user', content: message }]);
    try {
      const r = await askMiles({ thread_id: threadId, message, page, org_id: ctx.org.id });
      setThreadId(r.thread_id);
      setMessages((m) => [...m, r.message]);
      if (r.usage) setUsage(r.usage);
      if (!threadId) listMilesThreads().then(setThreads).catch(() => {});
    } catch (e) {
      setErr(e.message || String(e));
      setMessages((m) => m.slice(0, -1));
      setText(message);
    } finally {
      setBusy(false);
    }
  };

  const rate = async (msg, rating) => {
    const next = msg.rating === rating ? null : rating;
    setMessages((m) => m.map((x) => (x.id === msg.id ? { ...x, rating: next } : x)));
    try { await rateMilesMessage(msg.id, next); } catch { /* a rating is a nicety */ }
  };

  // Links into the record open the page and leave the panel where it is.
  const follow = (e) => {
    const a = e.target.closest('a');
    if (!a || !a.href.startsWith(REF_HOST)) return;
    e.preventDefault();
    const [kind, id] = a.href.slice(REF_HOST.length).split('/');
    if (kind === 'b') ctx.openBehavior(id);
    if (kind === 'r') ctx.openRecord('ritual', id);
    if (window.matchMedia('(max-width:540px)').matches) onClose();
  };

  const left = usage && usage.allowance > 0 ? Math.max(0, 1 - usage.spent / usage.allowance) : null;

  return (
    <aside id="miles-panel" className="milespanel" aria-label={name}>
      <div className="mileshead">
        <div>
          <div className="milestitle">{name}</div>
          <div className="milessub">Your culture coach · private to you</div>
        </div>
        <div className="milestools">
          {threads.length > 0 && (
            <button className="btn ghost small" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>Past</button>
          )}
          {messages.length > 0 && <button className="btn ghost small" onClick={fresh}>New</button>}
          <button className="btn ghost small" onClick={onClose} aria-label={`Close ${name}`}>✕</button>
        </div>
      </div>

      {showPast && (
        <div className="milespast">
          {threads.map((t) => (
            <button key={t.id} className="mi" aria-current={t.id === threadId ? 'true' : undefined} onClick={() => openThread(t.id)}>
              <span className="pt">{t.title || 'Conversation'}</span>
              <span className="pd">{new Date(t.updated_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
            </button>
          ))}
        </div>
      )}

      <div className="milesbody" onClick={follow}>
        {messages.length === 0 && !busy && (
          <div className="milesintro">
            <p>Ask about your {ctx.term?.many ?? 'behaviors'}, rituals, recognition or the pulse. I read only what you can see, and I talk about teams and patterns, never about other people.</p>
            <div className="milesstarters">
              {STARTERS.map((s) => <button key={s} className="starter" onClick={() => send(s)}>{s}</button>)}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`mmsg ${m.role}`}>
            {m.role === 'assistant' ? <Rich text={withLinks(m.content, ctx)} /> : <p>{m.content}</p>}
            {m.role === 'assistant' && !String(m.id).startsWith('local') && (
              <div className="mrate">
                <button aria-pressed={m.rating === 1} title="Helpful" onClick={() => rate(m, 1)}>👍</button>
                <button aria-pressed={m.rating === -1} title="Not helpful" onClick={() => rate(m, -1)}>👎</button>
              </div>
            )}
          </div>
        ))}
        {busy && <div className="mmsg assistant thinking" aria-live="polite">{name} is thinking…</div>}
        {err && <p className="milesErr" role="alert">{err}</p>}
        <div ref={endRef} />
      </div>

      <form className="milesask" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea ref={inputRef} rows={2} value={text} placeholder={`Ask ${name}…`} aria-label={`Ask ${name}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button className="btn" disabled={busy || !text.trim()}>Ask</button>
      </form>
      {left !== null && left < 0.2 && (
        <p className="milesmeter">{left === 0 ? "This month's allowance is used up." : "Your organization has used most of this month's allowance."}</p>
      )}
    </aside>
  );
}
