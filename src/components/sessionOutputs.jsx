/**
 * What a session produced, at the top of "What came out of it" (R11.34): one entry per thing that can run, each saying
 * whether it ran and showing its output. A later ritual adds an entry here; the record page needs no other change.
 */
import React, { Suspense, lazy, useEffect, useState } from 'react';
import BoardRecap from './BoardRecap.jsx';
import { filterOf } from './FilterView.jsx';
import { openReview, openHowto } from './reviewEvent.js';

const SmallGroupsRecap = lazy(() => import('./SmallGroups.jsx').then((m) => ({ default: m.SmallGroupsRecap })));
const ReviewRecap = lazy(() => import('./CultureReview.jsx').then((m) => ({ default: m.Recap })));

const systemOf = (ctx, it) => (ctx.allSystems ?? ctx.systems ?? []).find((x) => x.id === (it.system_category_id ?? it.live_blocks?.[0]?.system_id));
export const isReview = (ctx, it) => systemOf(ctx, it)?.seeded_from === 'culture_refresh';
export const isHowto = (it) => it?.made?.kind === 'howto';

/** Bumps when a review or how-to screen closes, so its output is read again. */
function useClosed() {
  const [n, setN] = useState(0);
  useEffect(() => { const f = () => setN((x) => x + 1); window.addEventListener('cp-screen-closed', f); return () => window.removeEventListener('cp-screen-closed', f); }, []);
  return n;
}

/** The Culture review: the recap everyone saw when it closed, or what still has to happen. */
function ReviewOutput({ ctx, iteration }) {
  const n = useClosed();
  const open = iteration.status === 'live' || (iteration.status === 'open' && new Date(iteration.async_until) > new Date());
  const unsettled = (
    <div className="panel rvcard">
      <p>{open ? 'The review is still open. What was decided shows here once it’s settled.' : 'This review isn’t settled yet. What was decided shows here once it is.'}</p>
      {!open && ctx.canEdit && <div className="btnrow"><button type="button" className="btn small" onClick={() => openReview('settle', iteration.id)}>Settle the review</button></div>}
    </div>
  );
  return (
    <div className="rvpage rvrecord">
      <Suspense fallback={null}><ReviewRecap key={n} ctx={ctx} id={iteration.id} bare unsettled={unsettled} onChange={() => openReview('settle', iteration.id)} /></Suspense>
    </div>
  );
}

/** "Write how to practice": each behavior, its owner, and whether it is approved, as it stood when finished. */
export function HowtoOutput({ ctx, iteration }) {
  const rows = iteration.made?.rows;
  const again = <div className="btnrow"><button type="button" className="btn ghost small" onClick={() => openHowto()}>Open how to practice</button></div>;
  if (!rows) return <div className="howtorecap"><p className="quiet">Not finished yet.</p>{again}</div>;
  const left = rows.filter((r) => !r.approved);
  return (
    <div className="howtorecap">
      <h5>How to practice · {rows.length - left.length} of {rows.length} approved</h5>
      <ul className="plainlist">
        {rows.map((r) => (
          <li key={r.id}><button type="button" className="linkbtn" onClick={() => ctx.openBehavior(r.id)}>{r.number}. {r.title}</button>
            <span className="meta"> · Owner: {r.owner ?? 'None'} · {r.approved ? 'Approved' : 'Not approved'}</span></li>
        ))}
      </ul>
      <h5>Still to do</h5>
      {left.length ? <p>Approve {left.map((r) => `${r.number}. ${r.title}`).join('; ')}.</p> : <p className="quiet">None</p>}
      {again}
    </div>
  );
}

export const SESSION_OUTPUTS = [
  { key: 'review', ran: isReview, Output: ReviewOutput },
  { key: 'howto', ran: (ctx, it) => isHowto(it), Output: HowtoOutput },
  // Shows nothing where the session touched no board.
  { key: 'board', ran: () => true, Output: BoardRecap },
  { key: 'small_groups', ran: (ctx, it) => (it.live_blocks ?? []).some((b) => filterOf(ctx, (ctx.allRituals ?? ctx.rituals).find((r) => r.id === b.ritual_id))?.key === 'small_groups'),
    Output: ({ ctx, iteration }) => <Suspense fallback={null}><SmallGroupsRecap ctx={ctx} iterationId={iteration.id} /></Suspense> }
];

export default function SessionOutputs({ ctx, iteration }) {
  return SESSION_OUTPUTS.filter((o) => o.ran(ctx, iteration)).map(({ key, Output }) => <Output key={`${key}-${iteration.id}`} ctx={ctx} iteration={iteration} />);
}
