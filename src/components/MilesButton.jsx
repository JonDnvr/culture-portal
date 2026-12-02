import React from 'react';

/** Miles's button at the far right of the top bar. The panel itself loads on first open. */
export function MilesButton({ open, onToggle, name = 'Miles' }) {
  return (
    <button className="topbtn milesbtn" aria-expanded={open} aria-controls="miles-panel" onClick={onToggle}
      title={`Ask ${name}, your culture coach`}>
      <img className="milesmark" src="/miles.webp" alt="" aria-hidden="true" />
      <span className="tlabel">{name}</span>
    </button>
  );
}
