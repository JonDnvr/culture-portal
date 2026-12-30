import React, { useEffect, useRef, useState } from 'react';
import { suggestSituations } from '../lib/api.js';
import './boardsettings.css';
import { MilesAsk } from './MilesAskButton.jsx';

/*
 * Small groups' own settings (R11.14): what is talked about, how many at a time,
 * the two marks, the questions and the situations. A ritual holds its own; a
 * system's agenda can say otherwise.
 */

const STEPS = [['rounds', 'A few at a time'], ['situations', 'Real situations'], ['still_true', 'Still true?']];

/** One to five situations, each a title and a text. Miles can suggest more; a person picks. */
export function SituationRows({ ctx, ritualId, id, list, list_ = null, onChange }) {
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // A pressed button can leave with its row; focus goes to what took its place.
  const root = useRef(null);
  const next = useRef(null);
  useEffect(() => { next.current?.()?.focus(); next.current = null; }, [list.length]);
  const rows = () => [...root.current.querySelectorAll('.sitrow')];
  const lastTitle = () => rows().at(-1)?.querySelector('input');
  const remove = (i) => {
    next.current = () => (rows()[i] ?? rows().at(-1))?.querySelector('.xlink') ?? root.current.querySelector('.capadd');
    onChange(list.filter((_, j) => j !== i));
  };
  const set = (i, k, v) => onChange(list.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const ask = async () => {
    setBusy(true); setErr('');
    try { setFound((await suggestSituations(ctx.org.id, ritualId, list_)).situations ?? []); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="sitrows" ref={root}>
      {list.map((x, i) => (
        <fieldset key={i} className="sitrow">
          <legend>Situation {i + 1}</legend>
          <input type="text" id={i ? undefined : id} className="field" aria-label={`Title of situation ${i + 1}`} placeholder="A short title" maxLength={120} value={x.title ?? ''} onChange={(e) => set(i, 'title', e.target.value)} />
          <textarea className="field" rows={3} aria-label={`What happens in situation ${i + 1}`} placeholder="What happens. Keep it typical, with no real person or event." maxLength={1000} value={x.text ?? ''} onChange={(e) => set(i, 'text', e.target.value)} />
          <button type="button" className="xlink" onClick={() => remove(i)}>Remove situation {i + 1}</button>
        </fieldset>
      ))}
      <div className="btnrow">
        {list.length < 5 && <button type="button" className="capadd" onClick={() => { if (list.length === 4) next.current = lastTitle; onChange([...list, {}]); }}>+ Situation</button>}
        {ctx && ritualId && list.length < 5 && <MilesAsk label={busy ? 'Asking Miles…' : 'Ask Miles for more'} disabled={busy} onClick={ask} />}
      </div>
      {err && <p className="meta" role="alert">{err}</p>}
      {found && (
        <div className="sitfound" aria-live="polite">
          {found.length ? <p className="meta">Add the ones you want to use.</p> : <p className="meta">Nothing left to add.</p>}
          {found.map((s) => (
            <div key={s.title} className="sitsug">
              <p><b>{s.title}</b> {s.text}</p>
              <button type="button" className="btn ghost small" disabled={list.length >= 5} aria-label={`Add ${s.title}`} onClick={() => { next.current = () => root.current.querySelector('.sitsug button:not([disabled])') ?? lastTitle(); onChange([...list, s]); setFound(found.filter((y) => y !== s)); }}>Add</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The fields for one step. `own` is what is set here, `base` what applies without it. */
export default function GroupSettings({ ctx, ritual = null, id, own, base = {}, set, pickStep = false }) {
  const step = own.step ?? base.step ?? 'rounds';
  const val = (k, d) => own[k] ?? base[k] ?? d;
  const marks = val('marks', ['Favorite', 'Hardest']);
  const source = val('source', 'behaviors');
  const many = ctx?.term?.many ?? 'behaviors';
  return <>
    {pickStep && <>
      <label className="fl" htmlFor={`${id}-step`}>What people do</label>
      <select id={`${id}-step`} className="field" value={step} onChange={(e) => set('step', e.target.value)}>
        {STEPS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        {!STEPS.some(([v]) => v === step) && <option value={step}>Keep it going</option>}
      </select>
    </>}
    {step !== 'keep' && <>
      <label className="fl" htmlFor={`${id}-src`}>{step === 'situations' ? 'What can help' : 'What to talk about'}</label>
      <select id={`${id}-src`} className="field" value={source} onChange={(e) => set('source', e.target.value)}>
        <option value="behaviors">Our {many.toLowerCase()}</option>
        {step !== 'still_true' && <option value="list">A list of our own</option>}
      </select>
      {source === 'list' && <>
        <label className="fl" htmlFor={`${id}-list`}>The list, one a line, up to 30</label>
        <textarea id={`${id}-list`} rows={5} value={val('list', '')} onChange={(e) => set('list', e.target.value)} />
      </>}
    </>}
    {(step === 'rounds' || step === 'situations') && <>
      <label className="fl" htmlFor={`${id}-per`}>People in each group</label>
      <select id={`${id}-per`} className="field" value={Number(val('per', 4)) > 4 ? 6 : 4} onChange={(e) => set('per', Number(e.target.value))}>
        <option value={4}>3 or 4</option><option value={6}>5 or 6</option>
      </select>
    </>}
    {step === 'rounds' && <>
      <label className="fl" htmlFor={`${id}-size`}>How many at a time</label>
      <select id={`${id}-size`} className="field" value={val('size', 5)} onChange={(e) => set('size', Number(e.target.value))}>
        {[3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
      {[0, 1].map((i) => (
        <React.Fragment key={i}>
          <label className="fl" htmlFor={`${id}-mark${i}`}>{i ? 'Second mark' : 'First mark'}</label>
          <input id={`${id}-mark${i}`} type="text" className="field" maxLength={30} value={marks[i] ?? ''} onChange={(e) => set('marks', [0, 1].map((j) => (j === i ? e.target.value : marks[j] ?? '')))} />
        </React.Fragment>
      ))}
    </>}
    {(step === 'rounds' || step === 'situations') && <>
      <label className="fl" htmlFor={`${id}-q`}>The question</label>
      <input id={`${id}-q`} type="text" className="field" maxLength={300} value={val('question', '')} onChange={(e) => set('question', e.target.value)} />
      <label className="fl" htmlFor={`${id}-f`}>What each group writes</label>
      <input id={`${id}-f`} type="text" className="field" maxLength={300} value={val('follow', '')} onChange={(e) => set('follow', e.target.value)} />
    </>}
    {step === 'situations' && <>
      <p className="fl">Situations to try, one to five</p>
      <SituationRows ctx={ctx} ritualId={ritual?.id} id={`${id}-sit`} list={val('situations', [])} onChange={(v) => set('situations', v)} />
    </>}
  </>;
}

/** Without the situations left empty; an emptied list falls back to what applies without it. */
export function cleanGroups(settings) {
  if (!settings.situations) return settings;
  const { situations, ...rest } = settings;
  const s = situations.filter((x) => x.title?.trim() || x.text?.trim());
  return { ...rest, ...(s.length ? { situations: s } : {}) };
}
