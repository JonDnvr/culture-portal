import React, { useMemo, useRef, useState } from 'react';
import { MilesAsk } from './MilesAskButton.jsx';
import { Modal, Tag, useToast, confirmAction, Grow } from './ui.jsx';
import { draftFromDocument, saveImportedBehaviors, createRitual, setRitualBehaviors, recordIteration, setCultureStep } from '../lib/api.js';
import { importInstructions, parseImport, looksLike, inSource, WANTS, FIELD_NAMES, BEHAVIOR_KEYS } from '../../supabase/functions/_shared/importLayout.js';
import { transcriptText } from '../../supabase/functions/_shared/transcript.js';
import SearchPick from './SearchPick.jsx';

/**
 * Start from a document, or your own AI (R11.2). Both end in the same review:
 * every suggestion with the words it came from, ready to edit, turn into an
 * update of a behavior you already have, or leave out. Behaviors are saved as
 * drafts; publishing each one is a separate step. The document isn't kept.
 */

const LISTS = ['coaching_tips', 'teaching_points', 'questions'];
const KIND = { new: 'New', update: 'Update', ritual: 'Ritual', session: 'Session' };
const lines = (t) => String(t ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
const pad = (n) => String(n).padStart(2, '0');

const toBase64 = (file) => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] ?? '');
  r.onerror = () => no(new Error("That file couldn't be read."));
  r.readAsDataURL(file);
});

const copyText = async (t) => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };

/** Suggestions from an answer, matched to this organization's own record. */
function prepare(text, ctx, source) {
  const { behaviors, values = [], categories = [], rituals = [], systems = [] } = ctx;
  const { list } = parseImport(text);
  const byNumber = (n) => behaviors.find((b) => Number(b.number) === Number(n)) ?? null;
  return list.map((s) => {
    const x = { ...s, keep: true, unknown: [] };
    if (source) x.quoteFound = s.source ? inSource(s.source, source) : false;
    if (s.kind === 'new' || s.kind === 'update') {
      const pick = (names, all) => names.map((n) => all.find((v) => v.name.toLowerCase() === n.toLowerCase()) ?? (x.unknown.push(n), null)).filter(Boolean);
      x.value_ids = pick(s.valueNames, values).map((v) => v.id);
      x.categories = ctx.showCats ? pick(s.categoryNames, categories).map((c) => c.name) : [];
      if (s.kind === 'update') {
        x.behavior_id = byNumber(s.number)?.id ?? null;
        if (!x.behavior_id) x.keep = false;
      } else x.like = looksLike(s, behaviors)?.id ?? null;
    } else {
      x.behavior_ids = s.behaviorNumbers.map(byNumber).filter(Boolean).map((b) => b.id);
      x.unknown = s.behaviorNumbers.filter((n) => !byNumber(n)).map((n) => `behavior ${n}`);
      if (s.kind === 'session') {
        const t = s.title.toLowerCase();
        const r = rituals.find((q) => q.name.toLowerCase() === t), sy = systems.find((q) => q.name.toLowerCase() === t);
        x.on = r ? `r:${r.id}` : sy ? `s:${sy.id}` : '';
      } else if (rituals.some((q) => q.name.toLowerCase() === s.title.toLowerCase())) { x.exists = true; x.keep = false; }
    }
    return x;
  });
}

/** What a kept update changes: only the fields it says something different about. */
function changesOf(s, b) {
  const f = {};
  if (!b) return f;
  for (const k of BEHAVIOR_KEYS) {
    const v = s[k];
    if (LISTS.includes(k) ? v?.length && !same(v, b[k] ?? []) : v && v !== (b[k] ?? '')) f[k] = v;
  }
  const had = (b.values ?? []).map((v) => v.id);
  if (s.value_ids.length && !same([...s.value_ids].sort(), [...had].sort())) f.value_ids = s.value_ids;
  if (s.categories.length && !same([...s.categories].sort(), [...(b.categories ?? [])].sort())) f.categories = s.categories;
  return f;
}

/** Why a suggestion can't be saved yet, or null. */
function missing(s, ctx) {
  if (s.kind === 'new') return !s.title.trim() ? 'Needs a title.' : !s.description.trim() ? 'Needs a description.' : null;
  if (s.kind === 'update') {
    const b = ctx.behaviors.find((x) => x.id === s.behavior_id);
    return !b ? `Choose which ${ctx.term.one} this updates.` : !Object.keys(changesOf(s, b)).length ? 'Nothing here is different from what you have.' : null;
  }
  if (s.kind === 'ritual') return s.title.trim() ? null : 'Needs a name.';
  return !s.on ? 'Choose the ritual or system it was.' : !s.date ? 'Needs a date.' : !s.notes.trim() ? 'Needs notes.' : null;
}

export default function ImportBehaviors({ ctx, build = false, onClose }) {
  const toast = useToast();
  const { term, org } = ctx;
  const [how, setHow] = useState('document');
  const [want, setWant] = useState(['new', 'update']);
  const [file, setFile] = useState(null);
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(null);   // 'read' | 'save'
  const [list, setList] = useState(null);
  const [cut, setCut] = useState(false);
  const [problem, setProblem] = useState(null);
  const closed = useRef(false);
  const done = useRef(new Set());
  const wantName = (k, t) => (k === 'new' ? `New ${term.many}` : t);
  const practices = [...(ctx.rituals ?? []), ...(ctx.systems ?? [])].map((x) => x.name);
  const instructions = useMemo(() => importInstructions({ org: org.name, behaviors: ctx.behaviors, values: ctx.values, categories: ctx.showCats ? ctx.categories : [], practices, want }), [want, ctx.behaviors]);

  function review(t, source, wasCut) {
    const l = prepare(t, ctx, source);
    setCut(!!wasCut);
    setProblem(l.length ? null : how === 'document'
      ? 'Miles found nothing there to suggest. Try another part, or tick more to look for.'
      : "None of that is in the layout. Copy the instructions again, and paste the AI's whole answer.");
    if (l.length) setList(l);
  }
  async function pickFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    setProblem(null);
    if (!f) return;
    if (!/\.(pdf|docx|txt|md)$/i.test(f.name)) return setProblem('Use a Word (.docx), PDF or text file.');
    if (f.size > 5e6 && /\.pdf$/i.test(f.name)) return setProblem('That PDF is over 5 MB. Try a smaller one, or paste the pages you need.');
    try {
      if (/\.pdf$/i.test(f.name)) setFile({ name: f.name, pdf: await toBase64(f) });
      else {
        const t = await transcriptText(f.name, new Uint8Array(await f.arrayBuffer()));
        if (!t.trim()) return setProblem('There is no text in that file.');
        setFile({ name: f.name, text: t });
      }
    } catch (err) { setProblem(err.message); }
  }
  async function read() {
    setBusy('read'); setProblem(null);
    const source = file?.pdf ? null : file?.text ?? text;
    try {
      const r = await draftFromDocument(org.id, { text: source, pdf: file?.pdf ?? null, want });
      if (!closed.current) review(r.text, source, r.cut);
    } catch (e) { if (!closed.current) setProblem(e.message); } finally { setBusy(null); }
  }
  const set = (key, patch) => setList((l) => l.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const kept = (list ?? []).filter((x) => x.keep);
  const stuck = kept.filter((x) => missing(x, ctx));

  async function save() {
    setBusy('save'); setProblem(null);
    const tally = { b: 0, r: 0, s: 0 };
    try {
      // Behaviors go together, all or none; each ritual and session is its own save, never repeated on a retry.
      const rows = kept.filter((x) => (x.kind === 'new' || x.kind === 'update') && !done.current.has(x.key));
      if (rows.length) {
        await saveImportedBehaviors(org.id, rows.map((s) => (s.kind === 'new'
          ? { source: s.source, fields: { ...Object.fromEntries(BEHAVIOR_KEYS.map((k) => [k, s[k]])), value_ids: s.value_ids, categories: s.categories } }
          : { source: s.source, behavior_id: s.behavior_id, fields: changesOf(s, ctx.behaviors.find((b) => b.id === s.behavior_id)) })));
        rows.forEach((x) => done.current.add(x.key));
      }
      for (const s of kept.filter((x) => (x.kind === 'ritual' || x.kind === 'session') && !done.current.has(x.key))) {
        if (s.kind === 'ritual') {
          const r = await createRitual(org.id, { name: s.title.trim(), cadence: s.cadence || null, description: s.description || null, practice: s.practice || null, ...(s.minutes ? { minutes: s.minutes } : {}) });
          done.current.add(s.key);
          if (s.behavior_ids.length) await setRitualBehaviors(r.id, s.behavior_ids);
        } else {
          const [k, id] = [s.on[0], s.on.slice(2)];
          await recordIteration(org.id, { ritualId: k === 'r' ? id : null, systemId: k === 's' ? id : null, behaviorIds: s.behavior_ids, heldAt: new Date(`${s.date}T12:00:00`).toISOString(), notes: s.notes.trim(), isDraft: true });
          done.current.add(s.key);
        }
      }
      for (const x of kept) tally[x.kind === 'ritual' ? 'r' : x.kind === 'session' ? 's' : 'b'] += 1;
      const n = (c, one) => (c ? `${c} ${one}${c === 1 ? '' : 's'}` : null);
      toast(`Saved: ${[n(tally.b, 'draft'), n(tally.r, 'ritual'), n(tally.s, 'draft session')].filter(Boolean).join(', ')}.${tally.b ? ' Publish drafts from Name when they are ready.' : ''}`);
      // From Build your culture: drafts from your own document check off Gather and Refine.
      if (build && tally.b) for (const step of ['gather', 'refine']) await setCultureStep(org.id, step, 'document').catch((e) => toast(e.message));
      await ctx.reload();
      if (tally.s) ctx.refreshActivity?.({});
      onClose();
    } catch (e) { setProblem(`${e.message}${done.current.size ? ' What was already saved is kept; Save tries the rest.' : ''}`); setBusy(null); }
  }

  async function leave() {
    if (busy === 'save') return;
    if (list && !(await confirmAction({ title: 'Leave without saving?', body: 'These suggestions are not kept anywhere. Leaving now loses them.', action: 'Leave without saving' }))) return;
    closed.current = true;
    onClose();
  }

  const ready = how === 'document' ? !!(file || text.trim()) && want.length > 0 : !!answer.trim();
  return (
    <Modal wide title={list ? 'Review the suggestions' : 'From your source'} onClose={leave} asksOnLeave={!list}
      footer={list ? <>
        <button type="button" className="btn ghost" disabled={!!busy} onClick={() => { setList(null); setProblem(null); }}>Back</button>
        <button type="button" className="btn" disabled={!!busy || !kept.length || stuck.length > 0} onClick={save}>{busy ? 'Saving…' : `Save ${kept.length}`}</button>
      </> : <>
        <button type="button" className="btn ghost" onClick={leave}>Cancel</button>
        {how === 'document'
          ? <MilesAsk label={busy ? 'Miles is reading…' : 'Suggest from this'} disabled={!!busy || !ready} onClick={read} />
          : <button type="button" className="btn" disabled={!ready} onClick={() => review(answer, null, false)}>Review</button>}
      </>}>
      {!list && (
        <>
          <div className="chips" role="group" aria-label="How">
            {[['document', 'From a document'], ['own', 'With your own AI']].map(([k, t]) => <button key={k} type="button" className="pill" aria-pressed={how === k} disabled={!!busy} onClick={() => { setHow(k); setProblem(null); }}>{t}</button>)}
          </div>
          <div className="impstep">Look for</div>
          <div className="chips" role="group" aria-label="Look for">
            {WANTS.map(([k, t]) => <button key={k} type="button" className="pill" aria-pressed={want.includes(k)} disabled={!!busy}
              onClick={() => setWant(want.includes(k) ? want.filter((x) => x !== k) : [...want, k])}>{wantName(k, t)}</button>)}
          </div>
          {how === 'document' ? (
            <>
              <div className="impstep">The document</div>
              {file
                ? <p className="impfile"><b>{file.name}</b> <button type="button" className="xlink" disabled={!!busy} onClick={() => setFile(null)}>Remove</button></p>
                : <>
                  <label className="btn ghost small impup">Upload Word, PDF, or text<input type="file" accept=".docx,.pdf,.txt,.md" hidden onChange={pickFile} /></label>
                  <textarea rows="7" value={text} disabled={!!busy} onChange={(e) => setText(e.target.value)} placeholder="Or paste text: a handbook page, a values statement, notes" aria-label="Paste text" />
                </>}
              <p className="meta">Miles reads it once and the portal doesn't keep it. It uses your organization's Miles allowance.</p>
            </>
          ) : (
            <>
              <div className="impstep">1. Give your AI these instructions, with whatever you want it to read</div>
              <div className="btnrow">
                <button type="button" className="btn ghost small" disabled={!want.length} onClick={async () => toast((await copyText(instructions)) ? 'Instructions copied.' : 'Copy them from the box below.')}>Copy the instructions</button>
              </div>
              <details className="impinstr"><summary className="meta">See them. They include your {term.many}, values and ritual names.</summary><textarea readOnly rows="10" value={instructions} aria-label="The instructions" /></details>
              <div className="impstep">2. Paste its whole answer</div>
              <textarea rows="8" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="=== NEW BEHAVIOR ===" aria-label="Its answer" />
            </>
          )}
        </>
      )}
      {list && (
        <>
          <p className="meta">Nothing is saved until you press Save. {term.Many} are saved unpublished, for admins only; you publish each one from Name.</p>
          {cut && <p className="formwarn" role="status">There was more than Miles could write at once, so the end may be missing. Save these, then try the rest of the document.</p>}
          {list.map((s) => <Suggestion key={s.key} s={s} ctx={ctx} set={(p) => set(s.key, p)} />)}
        </>
      )}
      {problem && <p className="formwarn" role="alert">{problem}</p>}
      {list && stuck.length > 0 && <p className="meta">{stuck.length} still {stuck.length === 1 ? 'needs' : 'need'} something: fix {stuck.length === 1 ? 'it' : 'them'} or untick {stuck.length === 1 ? 'it' : 'them'}.</p>}
    </Modal>
  );
}

function Suggestion({ s, ctx, set }) {
  const { term, behaviors, values = [], categories = [] } = ctx;
  const [more, setMore] = useState(false);
  const isBeh = s.kind === 'new' || s.kind === 'update';
  const target = behaviors.find((b) => b.id === s.behavior_id);
  const like = s.kind === 'new' && s.like && behaviors.find((b) => b.id === s.like);
  const issue = s.keep ? missing(s, ctx) : null;
  const diff = s.kind === 'update' ? changesOf(s, target) : null;
  const has = (k) => (LISTS.includes(k) ? s[k].length > 0 : !!s[k]);
  // Fields stay open once shown, so clearing one doesn't take the box away mid-edit.
  const [shown] = useState(() => new Set(isBeh ? BEHAVIOR_KEYS.filter((k) => has(k) || (s.kind === 'new' && ['title', 'description'].includes(k))) : []));
  const keys = isBeh ? BEHAVIOR_KEYS.filter((k) => more || shown.has(k)) : [];
  const tog = (k, v) => set({ [k]: s[k].includes(v) ? s[k].filter((x) => x !== v) : [...s[k], v] });
  const was = (k) => {
    if (!target || !diff[k]) return null;
    const v = LISTS.includes(k) ? (target[k] ?? []).join(' · ') : target[k];
    return <span className="impwas">{v ? <>Now: {v}</> : 'Blank now'}</span>;
  };
  const id = (k) => `imp-${s.key}-${k}`;
  const field = (k, name, el) => <div key={k} className="impfield"><label htmlFor={id(k)}>{name}</label>{el}{s.kind === 'update' && was(k)}</div>;
  return (
    <section className={`impcard${s.keep ? '' : ' off'}`}>
      <div className="imphead">
        <label className="checkoption"><input type="checkbox" checked={s.keep} onChange={(e) => set({ keep: e.target.checked })} />
          <span><b>{s.kind === 'update' && target ? `${pad(target.number)}. ${target.title}` : s.title || (s.number ? `${term.One} ${s.number}` : 'Untitled')}</b></span></label>
        <Tag type={s.kind === 'new' ? 'live' : undefined}>{KIND[s.kind]}</Tag>
      </div>
      {like && s.keep && (
        <p className="formwarn">Looks like {pad(like.number)}. {like.title}. <button type="button" className="xlink" onClick={() => set({ kind: 'update', behavior_id: like.id, like: null })}>Make it an update to that</button> · <button type="button" className="xlink" onClick={() => set({ like: null })}>Keep it as new</button></p>
      )}
      {s.kind === 'update' && !target && !s.keep && <p className="meta">{s.number ? `You have no ${term.one} ${s.number}.` : `It doesn't say which ${term.one}.`} Tick it to choose one, or make it new.</p>}
      {s.exists && <p className="meta">You already have a ritual with this name. Tick it to add another.</p>}
      {s.keep && (
        <>
          {s.kind === 'update' && (
            <div className="impfield"><label htmlFor={id('b')}>Updates</label>
              <SearchPick id={id('b')} value={s.behavior_id ?? ''} onChange={(v) => set({ behavior_id: v || null })} noneLabel={`Choose a ${term.one}`} label="Updates"
                items={behaviors.map((b) => ({ id: b.id, name: `${pad(b.number)}. ${b.title}` }))} />
              <button type="button" className="xlink" onClick={() => set({ kind: 'new', behavior_id: null, like: null })}>Make it a new {term.one} instead</button>
            </div>
          )}
          {keys.map((k) => field(k, FIELD_NAMES[k], LISTS.includes(k)
            ? <Lines id={id(k)} value={s[k]} onChange={(v) => set({ [k]: v })} />
            : k === 'title' ? <Grow oneLine id={id(k)} value={s[k]} onChange={(e) => set({ [k]: e.target.value })} />
              : <textarea id={id(k)} rows={k === 'description' ? 3 : 2} value={s[k]} onChange={(e) => set({ [k]: e.target.value })} />))}
          {isBeh && values.length > 0 && (s.kind === 'new' || more || s.value_ids.length > 0) && (
            <div className="impfield"><span className="lab">Values</span><div className="chips" role="group" aria-label="Values">
              {values.map((v) => <button key={v.id} type="button" className="pill" aria-pressed={s.value_ids.includes(v.id)} onClick={() => tog('value_ids', v.id)}>{v.name}</button>)}</div>
              {diff?.value_ids && <span className="impwas">Now: {(target.values ?? []).map((v) => v.name).join(', ') || 'none'}</span>}</div>
          )}
          {isBeh && ctx.showCats && categories.length > 0 && (more || s.categories.length > 0) && (
            <div className="impfield"><span className="lab">6Cs</span><div className="chips" role="group" aria-label="6Cs">
              {categories.map((c) => <button key={c.name} type="button" className="pill" aria-pressed={s.categories.includes(c.name)} onClick={() => tog('categories', c.name)}>{c.name}</button>)}</div></div>
          )}
          {s.kind === 'ritual' && <>
            {field('title', 'Name', <Grow oneLine id={id('title')} value={s.title} onChange={(e) => set({ title: e.target.value })} />)}
            {field('cadence', 'Cadence', <input id={id('cadence')} type="text" value={s.cadence} onChange={(e) => set({ cadence: e.target.value })} />)}
            {field('description', 'Description', <textarea id={id('description')} rows="2" value={s.description} onChange={(e) => set({ description: e.target.value })} />)}
            {field('practice', 'The practice', <textarea id={id('practice')} rows="4" value={s.practice} onChange={(e) => set({ practice: e.target.value })} />)}
          </>}
          {s.kind === 'session' && <>
            {field('on', 'Ritual or system', <SearchPick id={id('on')} value={s.on} onChange={(v) => set({ on: v })} label="Ritual or system" noneLabel={s.title ? `Not found: ${s.title}` : 'Choose one'}
              items={[...(ctx.systems ?? []).map((x) => ({ id: `s:${x.id}`, name: x.name, group: 'Systems' })), ...(ctx.rituals ?? []).map((x) => ({ id: `r:${x.id}`, name: x.name, group: 'Rituals' }))]} />)}
            {field('date', 'Date', <input id={id('date')} type="date" value={s.date ?? ''} onChange={(e) => set({ date: e.target.value || null })} />)}
            {field('notes', 'Notes', <textarea id={id('notes')} rows="5" value={s.notes} onChange={(e) => set({ notes: e.target.value })} />)}
          </>}
          {!isBeh && s.behavior_ids.length > 0 && (
            <div className="impfield"><span className="lab">{term.Many}</span><div className="tagrow">
              {s.behavior_ids.map((bid) => { const b = behaviors.find((x) => x.id === bid); return b && <Tag key={bid} type="behavior" onClick={() => set({ behavior_ids: s.behavior_ids.filter((x) => x !== bid) })} title="Take it off">{pad(b.number)}. {b.title} ×</Tag>; })}</div></div>
          )}
          {isBeh && !more && <button type="button" className="xlink" onClick={() => setMore(true)}>More fields</button>}
          {s.unknown.length > 0 && <p className="meta">Not found here, left out: {s.unknown.join(', ')}.</p>}
          {issue && <p className="formwarn">{issue}</p>}
        </>
      )}
      {s.source
        ? <p className="impsource">“{s.source}”{s.quoteFound === false && <b className="impcheck"> These exact words aren't in the document. Check this one.</b>}</p>
        : s.keep && <p className="impsource meta">No source line came with this one. Check it against the original.</p>}
    </section>
  );
}

/** One per line; what's typed stays as typed, blank lines and all. */
function Lines({ id, value, onChange }) {
  const [t, setT] = useState(value.join('\n'));
  return <textarea id={id} rows={Math.min(6, Math.max(2, value.length + 1))} value={t} placeholder="One per line" onChange={(e) => { setT(e.target.value); onChange(lines(e.target.value)); }} />;
}
