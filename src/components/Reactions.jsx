import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { react } from '../lib/api.js';
import { useToast, useOnScreen } from './ui.jsx';

// Reactions on comments, records and list rows. One picker: Agree, Thanks, Insightful.

export const REACTIONS = [
  { k: 'agree', label: 'Agree', color: '#3F6E8C', path: 'M7 11v9H4v-9z M7 11l4-7c1.3 0 2.2 1 2 2.3L12.5 10H18a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7' },
  { k: 'thanks', label: 'Thanks', color: '#C2412F', path: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z' },
  { k: 'insightful', label: 'Insightful', color: '#A87A16', path: 'M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1' }
];
const RX = Object.fromEntries(REACTIONS.map((r) => [r.k, r]));

function RxIcon({ r, size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={r.path} />
    </svg>
  );
}

/** The kinds of reaction a record has, as small coloured dots, and how many. */
export function RxStack({ sum }) {
  const used = REACTIONS.filter((r) => sum?.[r.k] > 0);
  return <span className="threadrx" aria-hidden="true">{used.map((r) => <i key={r.k} style={{ background: r.color }}><RxIcon r={r} size={10} /></i>)}</span>;
}

/** React: one click is Agree (or takes yours back); hover for Thanks and Insightful. `row` is the icon alone, on lists. */
export function ReactButton({ rec, comment = null, sum, reload, bar = false, row = false }) {
  const toast = useToast();
  const mine = sum?.mine ?? null;
  // The picker shows on hover or focus; from then on it is kept on the screen.
  const [near, setNear] = useState(0);
  const pick = useOnScreen(near);
  const show = () => setNear((n) => n + 1);
  const go = async (k) => {
    try { await react(rec.kind, rec.id, comment?.id ?? null, k); reload(); } catch (e) { toast(e.message); }
  };
  const r = mine ? RX[mine] : REACTIONS[0];
  if (row) return <RowReact mine={mine} go={go} />;
  return (
    <span className="threadrw" onMouseEnter={show} onFocus={show} onClick={show}>
      <button type="button" className={bar ? 'threadact' : 'threadib'} aria-pressed={!!mine} onClick={() => go(mine ?? 'agree')} title="React: Agree, Thanks, or Insightful. Reactions are for people; they never count toward scores.">
        <RxIcon r={r} size={bar ? 18 : 15} /> {mine ? r.label : 'React'}
      </button>
      <span ref={pick} className="threadpick" role="group" aria-label="Pick a reaction">
        {REACTIONS.map((x) => (
          <button key={x.k} type="button" style={{ background: x.color }} aria-label={x.label} title={x.label} onClick={() => go(x.k)}><RxIcon r={x} size={16} /></button>
        ))}
      </span>
    </span>
  );
}

const PICK_W = 118, PICK_H = 44;
const noHover = () => typeof window !== 'undefined' && window.matchMedia?.('(hover: none)').matches;

/**
 * The row's React: the same picker, drawn on the page itself so no row or scrolling list can cut it off. With a mouse, a
 * click is Agree (or takes yours back) and hovering offers the others; where there is no hover, a tap opens the picker.
 * Nothing here opens the row.
 */
function RowReact({ mine, go }) {
  const [at, setAt] = useState(null);
  const btn = useRef(null);
  const pick = useRef(null);
  const leaving = useRef(0);
  const stay = () => clearTimeout(leaving.current);
  const shut = () => { stay(); setAt(null); };
  const leave = () => { stay(); leaving.current = setTimeout(() => setAt(null), 250); };
  const open = () => {
    stay();
    const b = btn.current?.getBoundingClientRect();
    if (!b) return;
    const under = Math.max(0, document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0);
    const vw = document.documentElement.clientWidth;
    setAt({ left: Math.max(8, Math.min(b.left + b.width / 2 - PICK_W / 2, vw - PICK_W - 8)), top: b.top - PICK_H >= under ? b.top - PICK_H : b.bottom + 2 });
  };
  useEffect(() => () => clearTimeout(leaving.current), []);
  useEffect(() => {
    if (!at) return undefined;
    const away = (e) => { if (!btn.current?.contains(e.target) && !pick.current?.contains(e.target)) shut(); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); shut(); btn.current?.focus({ preventScroll: true }); } };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('scroll', shut, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('scroll', shut, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [!!at]);
  const halt = (e) => e.stopPropagation();
  const choose = (k) => { shut(); go(k); };
  const label = mine ? `React (yours: ${RX[mine].label})` : 'React';
  // The picker is at the end of the page, so Tab is walked into it and back.
  const tab = (e) => {
    if (e.key !== 'Tab' || !at) return;
    const all = [...(pick.current?.querySelectorAll('button') ?? [])];
    const i = all.indexOf(e.target);
    if (i < 0 && !e.shiftKey) { e.preventDefault(); all[0]?.focus(); }
    else if (i === 0 && e.shiftKey) { e.preventDefault(); btn.current?.focus(); }
    else if (i === all.length - 1 && !e.shiftKey) { btn.current?.focus(); shut(); }
  };
  return (
    <span className="rowreact" onMouseEnter={() => { if (!noHover()) open(); }} onMouseLeave={() => { if (!noHover()) leave(); }} onClick={halt} onKeyDown={(e) => { tab(e); if (e.key === 'Enter' || e.key === ' ') halt(e); }}>
      <button ref={btn} type="button" className="rowqb" aria-label={label} title={label} aria-pressed={!!mine || undefined} aria-expanded={!!at}
        onFocus={(e) => { if (!noHover() && e.target.matches(':focus-visible')) open(); }}
        onClick={(e) => { e.stopPropagation(); if (noHover()) { if (at) shut(); else open(); } else choose(mine ?? 'agree'); }}>
        <RxIcon r={mine ? RX[mine] : REACTIONS[0]} />
      </button>
      {at && createPortal(
        <span ref={pick} className="threadpick rowpick" role="group" aria-label="Pick a reaction" style={{ left: at.left, top: at.top }} onMouseEnter={stay} onMouseLeave={leave}>
          {REACTIONS.map((x) => (
            <button key={x.k} type="button" style={{ background: x.color }} aria-label={x.label} title={x.label} aria-pressed={mine === x.k} onClick={(e) => { e.stopPropagation(); choose(x.k); }}><RxIcon r={x} size={16} /></button>
          ))}
        </span>, document.body)}
    </span>
  );
}
