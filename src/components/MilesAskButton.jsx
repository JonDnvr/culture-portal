import React from 'react';

/**
 * Every "Ask Miles" button, drawn as the one in the "Add from this block" bar (R11.27): a light box, a thin line, and
 * Miles's picture. `label` is what it says.
 */
export function MilesAsk({ label = 'Ask Miles', className = '', ...rest }) {
  return (
    <button type="button" className={`capadd miles ${className}`.trim()} {...rest}>
      <img className="milesmark" src="/miles.webp" alt="" /> {label}
    </button>
  );
}
