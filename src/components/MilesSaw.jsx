import React from 'react';
import { fmtDay } from '../lib/dates.js';

/** Opens a cited record: "item:<id>", "iteration:<id>" or "behavior:<id>". */
export function openCited(link) {
  const [kind, id] = String(link).split(':');
  window.dispatchEvent(new CustomEvent(kind === 'item' ? 'cp-item' : 'cp-open', { detail: kind === 'item' ? { id } : { kind, id } }));
}

/** "What Miles saw" (R11.11): their words and the records they cite. A record no longer open to everyone isn't here. */
export function MilesSaw({ seen }) {
  if (!seen?.length) return null;
  return (
    <div className="milessaw">
      <div className="hlabel"><img className="milesmark" src="/miles.webp" alt="" /> What Miles saw</div>
      {seen.map((s) => (
        <div key={s.at}>
          {s.words && <p>{s.words}</p>}
          <ul>
            {s.cites.map((c, i) => (
              <li key={i}><button type="button" className="xlink" onClick={() => openCited(c.link)}>{c.text}</button> <span className="meta">{fmtDay(c.date)}</span></li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Turning one proposal down: a reason, optional, that its author and Miles are given. */
export function TurnDown({ id, value, onChange, onConfirm, onCancel, person }) {
  return (
    <div className="threadchoose">
      <label className="fl" htmlFor={`td-${id}`}>Why not, optional</label>
      <textarea id={`td-${id}`} rows={2} maxLength={500} autoFocus value={value} onChange={(e) => onChange(e.target.value)} />
      <p className="meta">{person ? 'They are thanked and told, with your reason.' : 'Miles is given your reason, and leaves this alone for at least two months.'}</p>
      <div className="btnrow">
        <button type="button" className="btn small" onClick={onConfirm}>Turn it down</button>
        <button type="button" className="btn ghost small" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
