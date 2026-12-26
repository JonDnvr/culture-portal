import React from 'react';

/*
 * The Idea board's own settings (R11.13): the questions a Collect ritual asks,
 * the areas Check for gaps uses and the gap question. A ritual holds its own;
 * a system's agenda can say otherwise; a running board can change its questions.
 */

/** Rows of two boxes, with add and remove. */
function Rows({ id, list, a, b, max, addWord, onChange }) {
  const set = (i, k, v) => onChange(list.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <div>
      {list.map((x, i) => (
        <div key={i} className="wb-row wb-set">
          <input type="text" className="field wb-short" aria-label={`${a.label} ${i + 1}`} placeholder={a.hint} maxLength={40} value={x[a.key] ?? ''} onChange={(e) => set(i, a.key, e.target.value)} />
          <input type="text" id={i ? undefined : id} className="field wb-grow" aria-label={`${b.label} ${i + 1}`} placeholder={b.hint} maxLength={300} value={x[b.key] ?? ''} onChange={(e) => set(i, b.key, e.target.value)} />
          <button type="button" className="btn ghost small" aria-label={`Remove ${b.label.toLowerCase()} ${i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      {list.length < max && <button type="button" className="capadd" onClick={() => onChange([...list, {}])}>{addWord}</button>}
    </div>
  );
}

export const QuestionRows = ({ id, list, onChange }) => (
  <Rows id={id} list={list} max={8} addWord="+ Question" onChange={onChange}
    a={{ key: 'label', label: 'Short label', hint: 'Short label, optional' }} b={{ key: 'question', label: 'Question', hint: 'The question' }} />
);

export const AreaRows = ({ id, list, onChange }) => (
  <>
    <Rows id={id} list={list} max={8} addWord="+ Area" onChange={onChange}
      a={{ key: 'name', label: 'Area', hint: 'Area' }} b={{ key: 'question', label: 'Question about area', hint: 'A question about it' }} />
    <p className="meta">Two to eight areas.</p>
  </>
);

/** The fields for one board step. `own` is what is set here, `base` what applies without it. */
export default function BoardSettings({ id, own, base = {}, set }) {
  const step = own.step ?? base.step ?? 'collect';
  if (step === 'collect' || step === 'prework') {
    return <>
      <label className="fl" htmlFor={`${id}-q`}>{step === 'prework' ? 'Questions, when no Collect ritual asks any' : 'Questions'}</label>
      <QuestionRows id={`${id}-q`} list={own.questions ?? base.questions ?? []} onChange={(v) => set('questions', v)} />
      {step === 'prework' && <>
        <label className="fl" htmlFor={`${id}-gap`}>A private question for leaders, optional</label>
        <input id={`${id}-gap`} type="text" className="field" maxLength={300} value={own.gap ?? base.gap ?? ''} onChange={(e) => set('gap', e.target.value)} />
      </>}
    </>;
  }
  if (step === 'cover') {
    return <>
      <label className="fl" htmlFor={`${id}-a`}>Areas</label>
      <AreaRows id={`${id}-a`} list={own.areas ?? base.areas ?? []} onChange={(v) => set('areas', v)} />
    </>;
  }
  return null;
}

/** Without the rows left empty; an emptied list falls back to what applies without it. */
export function cleanBoard(settings) {
  const { questions, areas, gap, ...rest } = settings;
  const q = (questions ?? []).filter((x) => x.question?.trim());
  const a = (areas ?? []).filter((x) => x.name?.trim());
  return { ...rest, ...(q.length ? { questions: q } : {}), ...(a.length ? { areas: a } : {}), ...(gap?.trim() ? { gap: gap.trim() } : {}) };
}
