import React, { useEffect, useId, useState } from 'react';

/**
 * A part of a record's page that opens and closes. The choice is kept in this
 * browser per kind of section (`k`), so it holds from one record to the next.
 * Closed, its content isn't drawn or loaded.
 */
// Sections start closed (R12); choices saved before then were made when they started open.
const key = (k) => `cp.sec2.${k}`;

/** Open a section someone is being taken to. Opening it this way isn't remembered as their choice. */
export const openSection = (id) => window.dispatchEvent(new CustomEvent('cp-section', { detail: id }));

export function useFold(k, initial = false) {
  const [open, setOpen] = useState(() => {
    try { const v = localStorage.getItem(key(k)); return v == null ? initial : v === '1'; } catch { return initial; }
  });
  const set = (next) => { setOpen(next); try { localStorage.setItem(key(k), next ? '1' : '0'); } catch { /* private window */ } };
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
