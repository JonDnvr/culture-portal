import React from 'react';
import { practicesFor } from '../lib/practices.js';
import { inCategory } from '../lib/categories.js';
import { MilesAsk } from './MilesAskButton.jsx';

/** What opens under a 6C: its three practices, the behaviors in it, and Miles when there are few. */
export default function CategoryPractices({ ctx, name, question, onLeave, children }) {
  const { term, behaviors = [] } = ctx;
  const has = behaviors.filter((b) => inCategory(b, name));
  const practices = practicesFor(name);
  const ask = () => {
    onLeave?.();
    ctx.openMilesAsk(`Suggest one new ${term.one} for ${name}${question ? ` (${question.replace(/[.?]$/, '')})` : ''}, in our own words. `
      + (has.length ? `We have only one there: “${has[0].title}”. ` : `We have none there yet. `)
      + `Practices that build ${name}: ${practices.map((p) => p.replace(/[.]$/, '')).join('; ')}. Don’t repeat a ${term.one} we already have. Ask me one question first if you need to.`);
  };
  return (
    <>
      {practices.length > 0 && (
        <>
          <label className="fl">Three practices that build it</label>
          <ul className="vlist cpractices">{practices.map((p) => <li key={p}>{p}</li>)}</ul>
        </>
      )}
      <label className="fl">{term.Many} in it ({has.length})</label>
      {children(has)}
      {ctx.canEdit && ctx.openMilesAsk && has.length < 2 && (
        <MilesAsk label="Ask Miles to suggest one" style={{ marginTop: 8 }} onClick={ask} />
      )}
    </>
  );
}
