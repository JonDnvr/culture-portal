import React, { useEffect, useRef, useState } from 'react';
import { useSessionRun } from '../lib/sessionRun.js';
import { labelsFor } from '../lib/itemCore.js';
import { fmtDay } from '../lib/dates.js';
import {
  QUESTIONS, NOTE_MAX, noteKey, mergeNotes, pulseRows, rowTitle, sessionTeam, themeWork, groupNotes, noteIncoming, keepBoth, dayOf
} from '../lib/council.js';
import { listCouncilNotes, saveCouncilNote, watchCouncilNotes } from '../lib/councilData.js';
import Section from './Section.jsx';
import { showToast } from './ui.jsx';
import './council.css';

const nameOf = (ctx, id) => (ctx.people ?? []).find((p) => p.user_id === id)?.display_name ?? 'Someone';

/** A session's notes, kept current: what's there, then each change as it comes. */
function useNotes(iterationId) {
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

/**
 * One note. It saves when you leave it, or when the session moves on. If
 * someone else changed it meanwhile, both are shown and you choose.
 */
function NoteBox({ ctx, q, about, id, holdKey, row, editable, said, save }) {
  const was = held.get(holdKey);
  const box = useRef({ text: was?.text ?? row?.body ?? '', base: was?.base ?? row?.body ?? '', sending: null });
  const [text, setText] = useState(box.current.text);
  const [theirs, setTheirs] = useState(null);   // the note as it stands, when a save was refused
  const [error, setError] = useState(was && was.text !== was.base ? 'Your words are still here.' : '');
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
    if (theirs || (held.has(holdKey) && row.body !== base && row.body !== mine)) setTheirs(row);
  }, [row?.body, row?.updated_at]);

  // One save at a time, so a second one knows what the first left there.
  const put = () => {
    queue.current = queue.current.then(async () => {
      const { text: mine, base } = box.current;
      const { save: send, holdKey: key, about: on } = now.current;
      if (mine === base) { held.delete(key); if (here.current) setError(''); return; }
      box.current.sending = mine;
      if (here.current) { setBusy(true); setError(''); }
      try {
        const r = await send(mine, base);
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
        held.set(key, { text: box.current.text, base });
        if (here.current) setError(e.message);
        else showToast(`Your note on ${on} isn't saved. ${e.message}`, 8000);
      }
      box.current.sending = null;
      if (here.current) setBusy(false);
    });
  };
  useEffect(() => { here.current = true; return () => { here.current = false; put(); }; }, []);

  const keepTheirs = () => { held.delete(holdKey); set({ text: theirs.body, base: theirs.body }); setTheirs(null); setError(''); };
  const useMine = () => { set({ base: theirs.body }); setTheirs(null); put(); };
  const useBoth = () => { set({ base: theirs.body, text: keepBoth(theirs.body, box.current.text) }); setTheirs(null); put(); };

  const writer = row?.updated_by ? (row.updated_by === ctx.userId ? 'you' : nameOf(ctx, row.updated_by)) : null;
  return (
    <div className="cpnote">
      <label className="fl" htmlFor={id}>{q.label}<span className="srword">, {about}</span></label>
      <p className="cpask" id={`${id}-ask`}>{q.ask}</p>
      {editable ? (
        <textarea id={id} rows={3} maxLength={NOTE_MAX} value={text} aria-describedby={`${id}-ask`}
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

/** "+ Issue", "+ Insight", "+ Idea": a title, and it's raised on the theme. */
function Raise({ ctx, run, theme, about }) {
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
      await run.raise({ kind: 'issue', issue_type: type, title: title.trim(), theme_id: theme?.id ?? null, level: 'org', owner_id: ctx.userId, behavior_ids: [] });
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
          <input type="text" autoFocus value={title} maxLength={300} aria-label={`${word} on ${about}`} placeholder={`The ${word.toLowerCase()}, in a sentence`}
            onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setType(null); }} />
          <button type="submit" className="btn small" disabled={busy || !title.trim()}>{busy ? 'Adding…' : 'Add'}</button>
          <button type="button" className="btn ghost small" onClick={() => setType(null)}>Cancel</button>
        </form>
      )}
    </>
  );
}

/** What sits under a theme, to talk with in view. */
function Context({ ctx, row, work }) {
  const labels = labelsFor(ctx.org);
  const t = row.theme;
  const outcomes = (ctx.strategy?.outcomes ?? []).filter((o) => t && o.theme_id === t.id);
  if (!t?.description && !t?.success_outcome && !outcomes.length && !work.initiatives.length && !work.rocks.length) return null;
  return (
    <aside className="cpcontext" aria-label={`Context for ${rowTitle(row.id, t, labels.theme.one)}`}>
      {t?.description && <p>{t.description}</p>}
      {t?.success_outcome && <><div className="partlabel">Success looks like</div><p>{t.success_outcome}</p></>}
      {outcomes.length > 0 && <><div className="partlabel">{labels.outcome.many}</div><ul>{outcomes.map((o) => <li key={o.id}>{o.title}</li>)}</ul></>}
      {work.initiatives.length > 0 && <><div className="partlabel">{labels.initiative.many}</div><ul>{work.initiatives.map((i) => <li key={i.id}>{i.title}</li>)}</ul></>}
      {work.rocks.length > 0 && (
        <>
          <div className="partlabel">Open {labels.rock.many.toLowerCase()}</div>
          <ul>{work.rocks.map((r) => <li key={r.id}>{r.title} <span className="meta">{r.owner_id ? nameOf(ctx, r.owner_id) : 'No owner'}</span></li>)}</ul>
        </>
      )}
    </aside>
  );
}

/**
 * Progress, relevance and mood (R12.0): for each theme, three questions talked
 * through together, with one shared note each. No scores.
 */
export default function CouncilPulse({ ctx, live = null }) {
  const run = useSessionRun();
  const execute = !!ctx.org.execute_enabled;
  const labels = labelsFor(ctx.org);
  const [ready, setReady] = useState(!execute || !ctx.ensure);
  useEffect(() => {
    if (ready) return;
    Promise.resolve(ctx.ensure('strategy')).catch(() => {}).then(() => setReady(true));
  }, []);
  const { rows: notes, put, error } = useNotes(run?.id ?? null);
  const runNow = useRef(run);
  runNow.current = run;

  if (!ready) return <p className="meta">Loading…</p>;
  const rows = pulseRows({ execute, themes: ctx.strategy?.themes, notes: Object.values(notes) });
  const teamId = sessionTeam(live?.it, ctx.rhythms);
  const today = dayOf(Date.now());
  const editable = !!run && run.running !== false;

  const save = (themeId, question) => async (body, was) => {
    const iterationId = await runNow.current.ensure();
    const r = await saveCouncilNote({ iterationId, themeId, question, body, was });
    if (r.note) put([r.note]);
    return r;
  };

  return (
    <div className="cpulse">
      {!run && <p className="meta">Talk these through. Notes are written while it runs in a session.</p>}
      {error && <p className="err" role="alert">The notes didn't load. {error}</p>}
      {rows.map((row) => {
        const about = rowTitle(row.id, row.theme, labels.theme.one);
        const work = execute ? themeWork(row.id, { initiatives: ctx.strategy?.initiatives, items: ctx.items, teamId, teamMembers: ctx.teamMembers, today }) : { initiatives: [], rocks: [] };
        const raised = run?.id && execute ? (ctx.items ?? []).filter((i) => i.kind === 'issue' && i.source_iteration_id === run.id && (i.theme_id ?? null) === row.id && !i.archived) : [];
        return (
          <section key={row.id ?? 'general'} className="cptheme" aria-label={about}>
            <div className="cphead">
              <h4>{about}</h4>
              {editable && execute && <Raise ctx={ctx} run={run} theme={row.theme} about={about} />}
            </div>
            {raised.length > 0 && (
              <ul className="plainlist cpraised">
                {raised.map((i) => <li key={i.id}><span className="kindtag k-issue">{{ blocker: labels.issue.one, insight: 'Insight', idea: 'Idea' }[i.issue_type ?? 'blocker']}</span> {i.title}</li>)}
              </ul>
            )}
            <div className="cpcols">
              <div className="cpnotes">
                {QUESTIONS.map((q) => (
                  <NoteBox key={q.key} ctx={ctx} q={q} about={about} editable={editable} said={!!run} id={`cp-${row.id ?? 'general'}-${q.key}`}
                    holdKey={`${ctx.org.id}|${ctx.userId}|${run?.id ?? 'new'}|${noteKey(row.id, q.key)}`}
                    row={notes[noteKey(row.id, q.key)]} save={save(row.id, q.key)} />
                ))}
              </div>
              {execute && <Context ctx={ctx} row={row} work={work} />}
            </div>
          </section>
        );
      })}
      {editable && <p className="meta">Everyone here sees what's written. A note saves when you leave its box.</p>}
    </div>
  );
}

/** A session's progress, relevance and mood notes, to read: on its recap. */
export function CouncilNotes({ ctx, iterationId }) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    let on = true;
    ctx.ensure?.('strategy')?.catch?.(() => {});
    listCouncilNotes([iterationId]).then((l) => on && setRows(l)).catch(() => on && setRows([]));
    return () => { on = false; };
  }, [iterationId]);
  const word = labelsFor(ctx.org).theme.one;
  const groups = groupNotes(rows, { sessions: [{ id: iterationId }], themes: ctx.strategy?.themes, word });
  if (!groups.length) return null;
  return (
    <Section k="session.council" title="Progress, relevance and mood">
      <div className="crecaps">
        {groups.map((g) => (
          <div key={g.id ?? 'general'} className="crtheme">
            {(groups.length > 1 || g.id) && <h5>{g.title}</h5>}
            {g.questions.map((q) => (
              <div key={q.key}>
                <div className="partlabel">{q.label}</div>
                {q.entries.map(({ note }) => (
                  <p key={note.id} className="cpsaid">{note.body}
                    {note.updated_by && <span className="meta"> · {nameOf(ctx, note.updated_by)}, {fmtDay(note.updated_at)}</span>}
                  </p>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
    </Section>
  );
}
