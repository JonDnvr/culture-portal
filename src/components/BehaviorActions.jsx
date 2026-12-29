import React from 'react';
import { RunMenu } from './ui.jsx';
import { practiceWays } from '../lib/socialActions.js';

/** Practice it, and the whole behavior: the buttons under the behavior of the week, on Home and on Practice. */
export default function BehaviorActions({ ctx, behavior, children }) {
  return (
    <div className="btnrow">
      <RunMenu small={false} label="Practice It" {...practiceWays(behavior.id, ctx.canLead)} />
      <button className="btn ghost" onClick={() => ctx.openBehavior(behavior.id)}>Full {ctx.term.one}</button>
      {children}
    </div>
  );
}
