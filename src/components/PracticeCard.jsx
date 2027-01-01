import React, { useId, useState } from 'react';
import { savePractice, undoPractice, boardCall } from '../lib/api.js';
import { formOf, withChosen } from '../lib/practiceDraft.js';
import { isFinal } from '../lib/ideas.js';
import { openHowto } from './reviewEvent.js';
import { partOf, startChoice } from '../../supabase/functions/_shared/practice.js';

/*
 * Miles' draft of "How to practice it" (R11.8.5): one card, a part per field.
 * Each part is kept, edited or left out, and Save writes only what was chosen.
 */

const label = (field) => partOf(field)?.label ?? field;
const Lines = ({ items, kind = 'pnow' }) => <ul className={kind}>{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;

function Part({ part, choice, set }) {
  const group = useId();
  const name = label(part.field);
  const box = (
    <textarea rows={part.list ? 6 : 3} value={choice.text} aria-label={part.list ? `New lines for ${name}, one per line` : `New wording for ${name}`}
      onChange={(e) => set({ use: true, text: e.target.value })} />
  );
  // Text already there stays unless the person picks the new wording.
  if (!part.list && part.current.trim()) {
    return (
      <fieldset className={`ppart${choice.use ? '' : ' off'}`}>
        <legend className="phead">{name}</legend>
        <label className="popt"><input type="radio" name={group} checked={!choice.use} onChange={() => set({ ...choice, use: false })} />
          <span>Keep current<span className="pnow" style={{ display: 'block' }}>{part.current}</span></span></label>
        <label className="popt"><input type="radio" name={group} checked={choice.use} onChange={() => set({ ...choice, use: true })} />
          <span>Use the new wording</span></label>
        {box}
      </fieldset>
    );
  }
  return (
    <div className={`ppart${choice.use ? '' : ' off'}`}>
      <label className="phead"><input type="checkbox" checked={choice.use} onChange={(e) => set({ ...choice, use: e.target.checked })} />{name}</label>
      {part.list && part.current.length > 0 && <>
        <div className="meta">Already there, and staying:</div>
        <Lines items={part.current} />
        <div className="meta">Add these, one per line:</div>
      </>}
      {box}
    </div>
  );
}

export default function PracticeCard({ ctx, action: a, onChange }) {
  const [choices, setChoices] = useState(() => Object.fromEntries(a.parts.map((p) => [p.field, startChoice(p)])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const open = a.status === 'proposed';
  const chosen = a.parts.map((p) => ({ ...p, ...choices[p.field] }));

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const b = [...ctx.behaviors, ...(ctx.draftBehaviors ?? [])].find((x) => x.id === a.id);
      // Wording not final (R11.33): nothing goes on the behavior. It is kept with what is being written ahead.
      if (b && !isFinal(b)) {
        const state = (await boardCall('practice_state', { o: ctx.org.id }))[b.id];
        const r = await boardCall('save_practice_draft', {
          p_behavior: b.id, p_seen: state?.at ?? 'none',
          p_parts: { ...state?.draft, values: withChosen(state?.draft?.values ?? formOf(b), chosen), sources: a.sources }
        });
        if (r?.saved === false) setErr(`${r.by ?? 'Someone'} just saved this one, so nothing was saved. Press Save again to add yours to theirs.`);
        else onChange({ ...a, parts: chosen, writes: null, kept: true, status: 'saved' });
        return;
      }
      const { writes, conflicts } = await savePractice(ctx.org.id, a.id, chosen);
      if (conflicts.length) {
        // Show the wording as it is now, and leave it unless they choose the new one again.
        const now = new Map(conflicts.map((c) => [c.field, c.now]));
        setChoices((c) => Object.fromEntries(Object.entries(c).map(([f, v]) => [f, now.has(f) ? { ...v, use: false } : v])));
        onChange({ ...a, parts: a.parts.map((p) => (now.has(p.field) ? { ...p, current: now.get(p.field) } : p)) });
        setErr(`${conflicts.map((c) => label(c.field)).join(', ')} changed since this draft was made, so nothing was saved. Check the current wording, choose again, and press Save.`);
      } else if (!writes.length) {
        setErr('Nothing to save: what you chose is already there.');
      } else {
        await ctx.reload();
        onChange({ ...a, parts: chosen, writes, status: 'saved' });
      }
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const undo = async () => {
    setBusy(true); setErr('');
    try {
      const { left } = await undoPractice(ctx.org.id, a.id, a.writes);
      await ctx.reload();
      onChange({ ...a, status: 'undone', left });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  // After a decision the card reads as a record: what was saved, or what was offered.
  const shown = a.writes
    ? a.writes.map((w) => ({ field: w.field, value: w.added ?? w.after }))
    : a.parts.map((p) => ({ field: p.field, value: p.proposed }));

  return (
    <div className={`mcard pcard s-${a.status}`}>
      <div className="mcardhead">{a.label} · How to practice it</div>
      {open && a.parts.map((p) => (
        <Part key={p.field} part={p} choice={choices[p.field]}
          set={(next) => setChoices((c) => ({ ...c, [p.field]: next }))} />
      ))}
      {!open && shown.map((s) => (
        <div key={s.field} className="ppart">
          <div className="phead">{label(s.field)}</div>
          {Array.isArray(s.value) ? <Lines items={s.value} kind="mchanges plines" /> : <p className="mcomment">{s.value}</p>}
        </div>
      ))}
      <div className="ppart">
        {!a.lookedUp && <p className="meta">Nothing was looked up on the web. Check any name or fact before saving.</p>}
        {a.lookedUp && a.sources.length === 0 && <p className="meta">{ctx.term?.One ?? 'Behavior'} drafted after a web search, with no page listed as a source. Check any name or fact.</p>}
        {a.sources.length > 0 && <>
          <div className="meta">Sources</div>
          <ul className="psources">
            {a.sources.filter((s) => /^https:\/\//i.test(s.url)).map((s) => (
              <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a></li>
            ))}
          </ul>
        </>}
      </div>
      {err && <p className="milesErr" role="alert">{err}</p>}
      <div className="mcardbtns">
        {open && <>
          <button className="btn small" onClick={save} disabled={busy || !chosen.some((p) => p.use)}>{busy ? 'Saving…' : 'Save'}</button>
          <button className="btn ghost small" onClick={() => onChange({ ...a, status: 'declined' })} disabled={busy}>Not now</button>
        </>}
        {a.status === 'saved' && !a.kept && <><span className="mstatus ok">Saved</span><button className="btn ghost small" onClick={undo} disabled={busy}>Undo</button></>}
        {a.kept && <><span className="mstatus ok">Saved, to approve once its wording is final</span><button className="btn ghost small" onClick={() => openHowto(a.id)}>Open it</button></>}
        {a.status === 'undone' && <span className="mstatus">Undone{a.left?.length ? `. ${a.left.map(label).join(', ')} had been rewritten since, so it was left as it is.` : ''}</span>}
        {a.status === 'declined' && <span className="mstatus">Not saved</span>}
      </div>
    </div>
  );
}
