import React, { useEffect, useState } from 'react';
import { checkDecision, decisionMeasure } from '../lib/api.js';
import { labelsFor, tomorrow } from '../lib/itemCore.js';
import { fmtDay } from '../lib/dates.js';
import { CheckOption, showToast } from './ui.jsx';

/**
 * Did it work? (R11.3). On the date set, whoever decided keeps it, adjusts it
 * or undoes it, with the measure it was meant to move, before and after.
 */
export function DecisionCheck({ ctx, item, parent = null, onDone, onCancel = null }) {
  const L = labelsFor(ctx.org);
  const [m, setM] = useState(null);
  const [pick, setPick] = useState(null);
  const [note, setNote] = useState('');
  const [again, setAgain] = useState('');
  const [reopen, setReopen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { let on = true; decisionMeasure(item.id).then((x) => on && setM(x)).catch(() => {}); return () => { on = false; }; }, [item.id]);
  const canReopen = parent?.kind === 'issue' && ['solved', 'dropped'].includes(parent.state);
  async function save() {
    if (pick === 'adjust' && !note.trim()) return setErr('Say what changes.');
    setBusy(true); setErr('');
    try {
      const r = await checkDecision(item.id, pick, { note, again: pick === 'undo' ? null : again, reopen: pick === 'undo' && canReopen && reopen });
      showToast(pick === 'undo' ? (r?.reopened ? `Undone. The ${L.issue.one.toLowerCase()} is open again.` : 'Undone.') : again ? `Saved. You'll be asked again ${fmtDay(again)}.` : 'Saved.');
      const now = new Date().toISOString();
      const day = tomorrow();
      await onDone({ check_result: pick, check_note: note.trim() || null, checked_at: now, checked_by: ctx.userId, state: pick === 'undo' ? 'dropped' : item.state,
        check_on: pick !== 'undo' && again ? again : item.check_on && item.check_on < day ? item.check_on : null });
    } catch (e) { setErr(e.message); setBusy(false); }
  }
  const unit = m?.unit ? ` ${m.unit}` : '';
  return (
    <section className="didwork" aria-label="Did it work?">
      <h4>Did it work?</h4>
      <p className="meta">Decided {fmtDay(item.created_at)}{item.check_on ? `. You asked to check it ${fmtDay(item.check_on)}` : ''}.</p>
      {m && (m.before != null || m.after != null) && (
        <p>{m.name}: {m.before != null ? <><b>{Number(m.before)}{unit}</b> on average in the four weeks before</> : 'no numbers before'}, {m.after != null ? <><b>{Number(m.after)}{unit}</b> in the last four</> : 'none since'}.</p>
      )}
      <div className="btnrow" role="group" aria-label="What to do with it">
        {[['keep', 'Keep it'], ['adjust', 'Adjust it'], ['undo', 'Undo it']].map(([k, t]) => (
          <button key={k} type="button" className={`btn small${pick === k ? '' : ' ghost'}`} aria-pressed={pick === k} onClick={() => { setPick(k); setErr(''); }}>{t}</button>
        ))}
        {onCancel && <button type="button" className="xlink" onClick={onCancel}>Not now</button>}
      </div>
      {pick && (
        <>
          <label className="fl" htmlFor="dw-note">{pick === 'adjust' ? 'What changes?' : pick === 'keep' ? 'What did you see? Optional' : 'Why? Optional'}</label>
          <textarea id="dw-note" className="field" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          {pick !== 'undo' && (<><label className="fl" htmlFor="dw-again">Check again on, optional</label>
            <input id="dw-again" type="date" className="field" min={tomorrow()} value={again} onChange={(e) => setAgain(e.target.value)} /></>)}
          {pick === 'undo' && canReopen && <CheckOption on={reopen} set={setReopen}>Reopen the {L.issue.one.toLowerCase()} it solved, {parent.title}</CheckOption>}
          {err && <p className="err" role="alert">{err}</p>}
          <div className="btnrow"><button type="button" className="btn small" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button><span className="meta">It goes in Activity, and people following hear it.</span></div>
        </>
      )}
    </section>
  );
}
