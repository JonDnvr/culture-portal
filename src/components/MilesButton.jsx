import React from 'react';
import { MilesAsk } from './MilesAskButton.jsx';

/** Miles's button at the far right of the top bar. The panel itself loads on first open. */
export function MilesButton({ open, onToggle, name = 'Miles' }) {
  return (
    <MilesAsk className="milesbtn" label={<span className="tlabel">{name}</span>} aria-expanded={open} aria-controls="miles-panel" onClick={onToggle}
      title={`Ask ${name}, your culture coach`} />
  );
}
