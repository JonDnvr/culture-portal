import React, { useEffect, useId, useState } from 'react';

/**
 * A part of a record's page that opens and closes. Every visit starts with them
 * closed, apart from those marked `startsOpen`. What someone opens or closes is
 * kept per kind of section (`k`) for that browser session only: it holds from
 * one record to the next and through a reload, and is dropped on sign-out.
 * Closed, a section's content isn't drawn or loaded.
 */
const key = (k) => `cp.sec2.${k}`;
const WHO = 'cp.secwho';   // whose choices these are

// Choices used to be kept for good: clear those out.
try { Object.keys(localStorage).filter((k) => /^cp\.sec2?\./.test(k)).forEach((k) => localStorage.removeItem(k)); } catch { /* private window */ }

/** Called with the signed-in person, or null: signing out, or someone else signing in, starts fresh. */
export function foldsBelongTo(userId) {
  try {
    if (userId && sessionStorage.getItem(WHO) === userId) return;
    Object.keys(sessionStorage).filter((k) => k.startsWith('cp.sec2.')).forEach((k) => sessionStorage.removeItem(k));
    if (userId) sessionStorage.setItem(WHO, userId); else sessionStorage.removeItem(WHO);
  } catch { /* private window */ }
}

/** Open a section someone is being taken to. Opening it this way isn't remembered as their choice. */
export const openSection = (id) => window.dispatchEvent(new CustomEvent('cp-section', { detail: id }));

function useFold(k, initial = false) {
  const [open, setOpen] = useState(() => {
    try { const v = sessionStorage.getItem(key(k)); return v == null ? initial : v === '1'; } catch { return initial; }
  });
  const set = (next) => { setOpen(next); try { sessionStorage.setItem(key(k), next ? '1' : '0'); } catch { /* private window */ } };
  return [open, () => set(!open), () => setOpen(true)];
}

export default function Section({ k, title, level = 3, actions = null, className = '', id, startsOpen = false, children }) {
  const [open, toggle, show] = useFold(k, startsOpen);
  useEffect(() => {
    if (!id) return undefined;
    const on = (e) => { if (e.detail === id) show(); };
    window.addEventListener('cp-section', on);
    return () => window.removeEventListener('cp-section', on);
  }, [id]);
  const body = useId();
  const H = `h${level}`;
  return (
    <section className={`fold${className ? ` ${className}` : ''}`} id={id}>
      <div className="foldhead">
        <H>
          <button type="button" className="foldbtn" aria-expanded={open} aria-controls={body} onClick={toggle}>
            <span className="foldmark" aria-hidden="true">▸</span><span>{title}</span>
          </button>
        </H>
        {/* A button up here may open a form inside, so it opens the section too. */}
        {actions && <span className="note" onClickCapture={(e) => { if (!open && e.target.closest('button')) show(); }}>{actions}</span>}
      </div>
      <div id={body} className="foldbody" hidden={!open}>{open ? children : null}</div>
    </section>
  );
}
