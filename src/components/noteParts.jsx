// Shared notes written together in a session, and what is raised beside them:
// the council pulse and the three-year context use these.
import React, { useEffect, useRef, useState } from 'react';
import { labelsFor } from '../lib/itemCore.js';
import { NOTE_MAX, mergeNotes, noteIncoming, keepBoth } from '../lib/council.js';
import { listCouncilNotes, watchCouncilNotes } from '../lib/councilData.js';
import { showToast, Grow } from './ui.jsx';
import './council.css';

export const nameOf = (ctx, id) => (ctx.people ?? []).find((p) => p.user_id === id)?.display_name ?? 'Someone';

/** A session's notes, kept current: what's there, then each change as it comes. */
export function useNotes(iterationId) {
  const [rows, setRows] = useState({});
  const [error, setError] = useState('');
  const put = (list) => setRows((cur) => mergeNotes(cur, list));
  useEffect(() => {
    if (!iterationId) return undefined;
    let on = true;
    const load = () => listCouncilNotes([iterationId]).then((l) => { if (on) { setError(''); put(l); } }).catch((e) => on && setError(e.message));
    load();
    const stop = watchCouncilNotes(iterationId, (row) => on && put([row]), load);
    return () => { on = false; stop(); };
  }, [iterationId]);
  return { rows, put, error };
}

// What couldn't be saved, or met someone else's words, outlives the block: it is there when you come back.
const held = new Map();
// What is on its way, for a box that comes back before the save lands.
const flying = new Map();

/**
 * One note. It saves when you leave it, or when the session moves on. If
 * someone else changed it meanwhile, both are shown and you choose.
 */
export function NoteBox({ ctx, q, about, id, holdKey, row, editable, said, save }) {
  const was = held.get(holdKey);
  const [flight] = useState(() => flying.get(holdKey));
  const box = useRef({
    text: flight?.text ?? was?.text ?? row?.body ?? '', base: flight?.base ?? was?.base ?? row?.body ?? '', sending: flight?.text ?? null
  });
  const [text, setText] = useState(box.current.text);
  const [theirs, setTheirs] = useState(null);   // the note as it stands, when a save was refused
  const [error, setError] = useState(!flight && was && was.text !== was.base ? 'Your words are still here.' : '');
  const [busy, setBusy] = useState(false);
  const queue = useRef(Promise.resolve());
  const here = useRef(true);
  // The latest of these, for the save made as the box goes away.
  const now = useRef(null);
  now.current = { save, holdKey, about };
  const set = (next) => { box.current = { ...box.current, ...next }; if ('text' in next && here.current) setText(next.text); };

  useEffect(() => {
    if (!row) return;
    set(noteIncoming(box.current, row.body));
    const { base, text: mine } = box.current;
    // Held from before, and the note has moved on since: ask now.
    if (theirs || (held.has(holdKey) && !flying.has(holdKey) && row.body !== base && row.body !== mine)) setTheirs(row);
  }, [row?.body, row?.updated_at]);

  // One save at a time, so a second one knows what the first left there.
  const put = () => {
    queue.current = queue.current.then(async () => {
      const { text: mine, base } = box.current;
      const { save: send, holdKey: key, about: on } = now.current;
      if (mine === base) { held.delete(key); if (here.current) setError(''); return; }
      box.current.sending = mine;
      if (here.current) { setBusy(true); setError(''); }
      let tell;
      const going = { text: mine, base, done: new Promise((resolve) => { tell = resolve; }) };
      flying.set(key, going);
      let outcome;
      try {
        const r = await send(mine, base);
        outcome = r.conflict ? { theirs: r.note } : { saved: mine };
        // Refused, unless the box has since taken their words.
        if (r.conflict && box.current.text !== r.note.body) {
          held.set(key, { text: box.current.text, base });
          if (here.current) setTheirs(r.note);
          else showToast(`Your note on ${on} isn't saved: someone else changed it. Open it again to choose.`, 8000);
        } else {
          held.delete(key);
          box.current.base = r.conflict ? r.note.body : mine;
          if (here.current) setTheirs(null);
        }
      } catch (e) {
        outcome = { error: e.message };
        held.set(key, { text: box.current.text, base });
        if (here.current) setError(e.message);
        else showToast(`Your note on ${on} isn't saved. ${e.message}`, 8000);
      }
      if (flying.get(key) === going) flying.delete(key);
      tell(outcome);
      box.current.sending = null;
      if (here.current) setBusy(false);
    });
  };
  // How a save that was still going when this box came back turned out.
  const land = (o) => {
    box.current.sending = null;
    if (o.error) setError(o.error);
    else if (!o.theirs) box.current.base = o.saved;
    else if (box.current.text === o.theirs.body) box.current.base = o.theirs.body;
    else setTheirs(o.theirs);
  };
  useEffect(() => {
    here.current = true;
    if (flight) queue.current = flight.done.then(land);
    return () => { here.current = false; put(); };
  }, []);

  const keepTheirs = () => { held.delete(holdKey); set({ text: theirs.body, base: theirs.body }); setTheirs(null); setError(''); };
  const useMine = () => { set({ base: theirs.body }); setTheirs(null); put(); };
  const useBoth = () => { set({ base: theirs.body, text: keepBoth(theirs.body, box.current.text) }); setTheirs(null); put(); };

  const writer = row?.updated_by ? (row.updated_by === ctx.userId ? 'you' : nameOf(ctx, row.updated_by)) : null;
  return (
    <div className="cpnote">
      <label className="fl" htmlFor={id}>{q.label}<span className="srword">, {about}</span></label>
      {q.ask && <p className="cpask" id={`${id}-ask`}>{q.ask}</p>}
      {editable ? (
        <textarea id={id} rows={3} maxLength={NOTE_MAX} value={text} aria-describedby={q.ask ? `${id}-ask` : undefined}
          onChange={(e) => set({ text: e.target.value })} onBlur={put} />
      ) : said && <p className="cpsaid" id={id}>{text || <span className="meta">Nothing written.</span>}</p>}
      {(busy || writer) && <div className="meta">{busy ? 'Saving…' : `Last written by ${writer}`}</div>}
      {theirs && (
        <div className="cpconflict" role="alert">
          <p><b>{theirs.updated_by === ctx.userId ? 'This note changed' : `${nameOf(ctx, theirs.updated_by)} changed this`} while you were typing.</b> Yours isn't saved yet.</p>
          <div className="cpversions">
            <div><div className="partlabel">Theirs</div><p className="cpsaid">{theirs.body || <span className="meta">Cleared.</span>}</p></div>
            <div><div className="partlabel">Yours</div><p className="cpsaid">{text || <span className="meta">Cleared.</span>}</p></div>
          </div>
          <div className="btnrow">
            <button type="button" className="btn ghost small" onMouseDown={(e) => e.preventDefault()} onClick={keepTheirs}>Keep theirs</button>
            <button type="button" className="btn ghost small" onMouseDown={(e) => e.preventDefault()} onClick={useMine}>Use mine</button>
            <button type="button" className="btn small" onMouseDown={(e) => e.preventDefault()} onClick={useBoth}>Keep both</button>
          </div>
        </div>
      )}
      {error && !theirs && <p className="err" role="alert">Not saved. {error} <button type="button" className="xlink" onClick={put}>Try again</button></p>}
    </div>
  );
}

/** "+ Issue", "+ Insight", "+ Idea": a title, and it's raised, on a theme when there is one. */
export function Raise({ ctx, run, theme = null, about, body = null }) {
  const [type, setType] = useState(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const issue = labelsFor(ctx.org).issue.one;
  const kinds = [['blocker', issue], ['insight', 'Insight'], ['idea', 'Idea']];
  const word = kinds.find(([k]) => k === type)?.[1];
  const add = async (e) => {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await run.raise({ kind: 'issue', issue_type: type, title: title.trim(), theme_id: theme?.id ?? null, level: 'org', owner_id: ctx.userId, behavior_ids: [], ...(body ? { body } : {}) });
      setTitle(''); setType(null); showToast(`${word} raised.`);
    } catch (err) { showToast(err.message); }
    setBusy(false);
  };
  return (
    <>
      <span className="cpraise">
        {kinds.map(([k, t]) => (
          <button key={k} type="button" className="capadd" aria-pressed={type === k} aria-label={`Add ${k === 'blocker' ? issue.toLowerCase() : k} on ${about}`}
            onClick={() => setType(type === k ? null : k)}>+ {t}</button>
        ))}
      </span>
      {type && (
        <form className="cpadd" style={{ flexBasis: '100%' }} onSubmit={add}>
          <Grow oneLine autoFocus value={title} maxLength={300} aria-label={`${word} on ${about}`} placeholder={`The ${word.toLowerCase()}, in a sentence`}
            onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setType(null); }} />
          <button type="submit" className="btn small" disabled={busy || !title.trim()}>{busy ? 'Adding…' : 'Add'}</button>
          <button type="button" className="btn ghost small" onClick={() => setType(null)}>Cancel</button>
        </form>
      )}
    </>
  );
}

/** What this session raised, as a short list. */
export function Raised({ ctx, items }) {
  const issue = labelsFor(ctx.org).issue.one;
  if (!items.length) return null;
  return (
    <ul className="plainlist cpraised">
      {items.map((i) => <li key={i.id}><span className="kindtag k-issue">{{ blocker: issue, insight: 'Insight', idea: 'Idea' }[i.issue_type ?? 'blocker']}</span> {i.title}</li>)}
    </ul>
  );
}
