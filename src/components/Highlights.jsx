import Section from './Section.jsx';
import React, { useEffect, useState } from 'react';
import { useSessionRun } from '../lib/sessionRun.js';
import { listHighlights, addHighlight, deleteHighlight, highlightBecame } from '../lib/api.js';
import { labelsFor } from '../lib/itemCore.js';
import { ItemDialog } from './items.jsx';
import { PostForm } from '../views/Connection.jsx';
import { Tag, useToast } from './ui.jsx';

const nameOf = (ctx, id) => (ctx.people ?? []).find((p) => p.user_id === id)?.display_name ?? 'Someone';
const BECAME = { recognition: 'Recognized', story: 'Story told', issue: 'Issue raised', idea: 'Idea raised' };

function Row({ ctx, h, children = null }) {
  return (
    <li>
      <Tag type={h.tone === 'bad' ? 'warn' : 'ritual'}>{h.tone === 'bad' ? 'Bad news' : 'Good news'}</Tag>
      <span className="grow">{h.body} <span className="meta">{nameOf(ctx, h.user_id)}</span></span>
      {h.became_kind && <span className="meta">{BECAME[h.became_kind]}</span>}
      {children}
    </li>
  );
}

/** A session's highlights, to read: on its recap. */
export function HighlightList({ ctx, iterationId }) {
  const [rows, setRows] = useState([]);
  useEffect(() => { listHighlights(iterationId).then(setRows).catch(() => setRows([])); }, [iterationId]);
  if (!rows.length) return null;
  return <Section k="session.highlights" title={`Highlights (${rows.length})`}><ul className="highlights">{rows.map((h) => <Row key={h.id} ctx={ctx} h={h} />)}</ul></Section>;
}

/**
 * Highlights (R11.1): each person names one thing, good news or bad. Most just
 * get noted. Adding more to one is optional: a recognition, a story, an issue
 * or an idea, started from its words.
 */
export default function Highlights({ ctx, onNotes = null }) {
  const run = useSessionRun();
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [tone, setTone] = useState('good');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(null);     // the highlight whose choices are open
  const [form, setForm] = useState(null);     // { h, as }
  const [typed, setTyped] = useState('');
  const load = () => (run?.id ? listHighlights(run.id).then(setRows).catch(() => {}) : null);
  useEffect(() => {
    load();
    window.addEventListener('cp-highlights', load);
    return () => window.removeEventListener('cp-highlights', load);
  }, [run?.id]);
  const labels = labelsFor(ctx.org);

  // Writing up a session already held: they go in its notes.
  if (!run) {
    return (
      <>
        <label className="fl" htmlFor="hl-notes">Highlights, one a line</label>
        <textarea id="hl-notes" rows={4} value={typed} onChange={(e) => { setTyped(e.target.value); onNotes?.(e.target.value.trim() && `Highlights:\n${e.target.value.trim()}`); }} />
      </>
    );
  }
  const add = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try { const id = await run.ensure(); const h = await addHighlight(ctx.org.id, id, tone, text); setRows((r) => [...r.filter((x) => x.id !== h.id), h]); setText(''); }
    catch (e) { toast(e.message); }
    setBusy(false);
  };
  const drop = async (h) => { try { await deleteHighlight(h.id); setRows((r) => r.filter((x) => x.id !== h.id)); } catch (e) { toast(e.message); } };
  const became = async (h, as, ref = null) => {
    setForm(null); setMore(null);
    setRows((r) => r.map((x) => (x.id === h.id ? { ...x, became_kind: as, became_id: ref } : x)));
    try { await highlightBecame(h.id, as, ref); } catch (e) { toast(e.message); }
  };
  const shared = rows.length > 0 && [...run.people].filter((x) => !rows.some((h) => h.user_id === x));
  const seedItem = (h, as) => ({ kind: 'issue', issue_type: as === 'idea' ? 'idea' : 'blocker', title: h.body.slice(0, 120), body: h.body.length > 120 ? h.body : '',
    level: run.pair ? 'person' : 'org', requested_by: run.pair ?? null, behavior_ids: [] });
  return (
    <div className="hlwrap">
      {rows.length > 0 && (
        <ul className="highlights">
          {rows.map((h) => (
            <Row key={h.id} ctx={ctx} h={h}>
              {!h.became_kind && (more === h.id ? (
                <span className="btnrow hlmore">
                  <button type="button" className="capadd" onClick={() => setForm({ h, as: 'recognition' })}>Recognize someone</button>
                  <button type="button" className="capadd" onClick={() => setForm({ h, as: 'story' })}>Tell the story</button>
                  {ctx.org.execute_enabled && <button type="button" className="capadd" onClick={() => setForm({ h, as: 'issue' })}>+ {labels.issue.one}</button>}
                  {ctx.org.execute_enabled && <button type="button" className="capadd" onClick={() => setForm({ h, as: 'idea' })}>+ Idea</button>}
                  <button type="button" className="xlink" onClick={() => setMore(null)}>Leave it noted</button>
                </span>
              ) : <button type="button" className="xlink" onClick={() => setMore(h.id)}>Add to it</button>)}
              {(h.user_id === ctx.userId || run.lead) && !h.became_kind && <button type="button" className="linkbtn2" aria-label={`Take off: ${h.body}`} title="Take it off" onClick={() => drop(h)}>✕</button>}
            </Row>
          ))}
        </ul>
      )}
      <div className="hladd">
        <div className="seg small" role="group" aria-label="Good news or bad">
          <button type="button" aria-pressed={tone === 'good'} onClick={() => setTone('good')}>Good news</button>
          <button type="button" aria-pressed={tone === 'bad'} onClick={() => setTone('bad')}>Bad news</button>
        </div>
        <input type="text" className="field" value={text} aria-label="Your highlight" placeholder="Your highlight, in a sentence" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <button type="button" className="btn small" disabled={busy || !text.trim()} onClick={add}>Add</button>
      </div>
      <p className="meta">Name it, don't solve it. {rows.length > 0 && shared.length > 0 && shared.length <= 8 ? `Still to share: ${shared.map((x) => nameOf(ctx, x)).join(', ')}.` : 'They show on the recap.'}</p>
      {form && ['recognition', 'story'].includes(form.as) && (
        <PostForm ctx={ctx} kind={form.as} seed={{ body: form.h.body }} toast={toast} onClose={() => setForm(null)} onDone={() => became(form.h, form.as)} />
      )}
      {form && ['issue', 'idea'].includes(form.as) && (
        <ItemDialog ctx={ctx} item={null} seed={seedItem(form.h, form.as)} strategy={ctx.strategy} items={ctx.items} onClose={() => setForm(null)}
          onSaved={(saved) => { if (saved?.id) { run.added(saved); became(form.h, form.as, saved.id); } ctx.refreshItems?.(); }} />
      )}
    </div>
  );
}
