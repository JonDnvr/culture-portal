/**
 * The one frame every session screen uses (R11.35), taken from the Culture review: a header card, the parts on the
 * left with the one shown filled, and the work on the right with the next action at the bottom. On a phone the parts
 * fold into one row that opens the list.
 */
import React, { forwardRef, useState } from 'react';
import './sessionframe.css';

/** The page over the portal. `wide` gives boards, groups, and tables the full window. */
export const SessionPage = forwardRef(function SessionPage({ wide = false, className = '', children }, ref) {
  return <div className={`sf-page${wide ? ' wide' : ''}${className ? ` ${className}` : ''}`} ref={ref}>{children}</div>;
});

/** Status, title, one line of facts, and the actions, with Leave last. */
export function SessionHead({ status, title, facts = null, actions }) {
  return (
    <header className="panel sf-head">
      {status}
      <h1>{title}</h1>
      <span className="meta grow">{facts}</span>
      <div className="sf-acts">{actions}</div>
    </header>
  );
}

/** Parts beside the work. `side` is the cards under the parts; on a phone they come after the work. */
export function SessionColumns({ parts, side = null, children }) {
  return (
    <div className="sf-cols">
      {parts}
      <div className="sf-main">{children}</div>
      {side && <div className="sf-side">{side}</div>}
    </div>
  );
}

/**
 * The parts of a session. Each: key, name, meta (progress, or its time), current (the one shown, or the one the room
 * is on), looking (only this person is on it), skipped, disabled, onClick, and extra (a control beside it). `at` is
 * the part on screen, which the folded row names.
 */
export function SessionParts({ parts, at = 0, label = 'In the session', name = label, top = null, children }) {
  const [open, setOpen] = useState(false);
  return (
    <nav className="panel sf-parts" aria-label={name}>
      <div className="partlabel sf-label">{label}</div>
      {parts.length > 0 && (
        <button type="button" className="sf-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>Part {at + 1} of {parts.length}: {parts[at]?.name}</span><span aria-hidden="true">{open ? '▴' : '▾'}</span>
        </button>
      )}
      <div className={open ? 'sf-list open' : 'sf-list'}>
        {top}
        <ol>
          {parts.map((p) => (
            <li key={p.key} className={p.skipped ? 'skip' : undefined}>
              <button type="button" className={p.looking ? 'sf-part looking' : 'sf-part'} aria-current={p.current ? 'step' : undefined} disabled={p.disabled}
                onClick={() => { setOpen(false); p.onClick(); }}>
                <span className="sf-name">{p.name}{p.looking && <span className="sr-only"> (you’re looking at this)</span>}</span>
                <span className="meta">{p.meta === '✓' ? <><span aria-hidden="true">✓</span><span className="sr-only">Answered</span></> : p.meta}</span>
              </button>
              {p.extra}
            </li>
          ))}
        </ol>
        {children}
      </div>
    </nav>
  );
}

// Where someone was, on this device, so leaving and coming back keeps the place.
export function savedPlace(id) { try { return window.localStorage.getItem(`cp-place:${id}`); } catch { return null; } }
export function keepPlace(id, at) { try { window.localStorage.setItem(`cp-place:${id}`, String(at)); } catch { /* private window */ } }
