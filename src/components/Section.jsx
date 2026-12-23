import React, { useId, useState } from 'react';

/**
 * A part of a record's page that opens and closes. The choice is kept in this
 * browser per kind of section (`k`), so it holds from one record to the next.
 * Closed, its content isn't drawn or loaded.
 */
const key = (k) => `cp.sec.${k}`;

export function useFold(k, initial = true) {
  const [open, setOpen] = useState(() => {
    try { const v = localStorage.getItem(key(k)); return v == null ? initial : v === '1'; } catch { return initial; }
  });
  const set = (next) => { setOpen(next); try { localStorage.setItem(key(k), next ? '1' : '0'); } catch { /* private window */ } };
  return [open, () => set(!open)];
}

export default function Section({ k, title, level = 3, actions = null, className = '', id, children }) {
  const [open, toggle] = useFold(k);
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
        {actions && <span className="note">{actions}</span>}
      </div>
      <div id={body} className="foldbody" hidden={!open}>{open ? children : null}</div>
    </section>
  );
}
