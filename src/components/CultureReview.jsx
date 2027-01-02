/**
 * The Culture review (R11.27): set it up, answer it, settle it, and read what was decided. Answering sits inside the
 * session screen (views/LiveSession.jsx); the rest opens over the page from a `cp-review` event.
 * Every read and write goes through the review_* functions, which never say who wrote a suggestion or a comment.
 */
import React, { useEffect, useRef, useState } from 'react';
import { boardCall, joinLive, sendRhythmEmail, closeAsync } from '../lib/api.js';
import { agendaOf } from '../lib/agenda.js';
import PersonPicker, { pickableTeams } from './PersonPicker.jsx';
import SessionAdd from './SessionAdd.jsx';
import { CS } from '../checks/cultureQuestions.js';
import AskWording, { focusBox } from './AskWording.jsx';
import { useToast, showToast, confirmAction, Tag, Grow } from './ui.jsx';
import { RemoveExample, useLeftovers, leftoverWords, teamAdded, teamAddedLine } from './examples.jsx';
import { labelsFor } from './items.jsx';
import { openReview } from './reviewEvent.js';
import { SMALL_NOTE } from '../lib/smallNote.js';
import './review.css';

/** The organization's words. */
function words(ctx) {
  const t = ctx.term;
  const v = labelsFor(ctx.org).value;
  return { b: t.one, bs: t.many, B: t.One, v: (v?.one ?? 'value').toLowerCase(), vs: (v?.many ?? 'values').toLowerCase() };
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const long = (d) => new Date(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

const Choice = ({ name, checked, set, label, sub, disabled = false }) => (
  <label className="rvchoice">
    <input type="radio" name={name} checked={checked} onChange={set} disabled={disabled} />
    <span>{label}{sub && <span className="meta">{sub}</span>}</span>
  </label>
);

/** How many values and behaviors a review would hold, by the rule of the database's review_content: all but archived ones. */
export function reviewCounts(values, behaviors) {
  return { nV: reviewHeld(values).length, nB: reviewHeld(behaviors).length };
}
const reviewHeld = (rows) => rows.filter((r) => !r.archived);

/**
 * The note a review's email starts with. It names the kinds in the review that
 * hold a draft, by the database's marks (review_content); with none, as in a
 * yearly review, it doesn't say "draft".
 */
export function reviewNote(ctx, what, behaviors = [...ctx.behaviors, ...(ctx.draftBehaviors ?? [])]) {
  const w = words(ctx);
  const kinds = [
    what !== 'values' && { name: w.bs, rows: reviewHeld(behaviors), draft: (b) => b.is_draft || b.is_example },
    what !== 'behaviors' && { name: w.vs, rows: reviewHeld(ctx.values), draft: (v) => v.is_example }
  ].filter(Boolean);
  const named = (list) => list.map((k) => k.name).join(' and ');
  const drafts = kinds.filter((k) => k.rows.some(k.draft));
  const ask = 'by telling us what fits, what needs better wording, and what’s missing.';
  if (drafts.length) return `Your team has draft ${named(drafts)}. Please help us make them better ${ask}`;
  const there = kinds.filter((k) => k.rows.length);
  return `Please help us make our ${named(there.length ? there : kinds)} better ${ask}`;
}

/** What to review, how, who, until when, and a note. An async review starts by itself. */
export function SetUp({ ctx, onClose }) {
  const toast = useToast();
  const w = words(ctx);
  const [what, setWhat] = useState('both');
  const [how, setHow] = useState('async');
  const [who, setWho] = useState('all');
  const [people, setPeople] = useState([]);
  const [until, setUntil] = useState(() => new Date(Date.now() + 7 * 86400000).toLocaleDateString('en-CA'));
  // Null until they type: the note follows what is being reviewed. Theirs, even emptied, is kept.
  const [typed, setNote] = useState(null);
  const note = typed ?? reviewNote(ctx, what);
  const [busy, setBusy] = useState(false);
  const system = (ctx.allSystems ?? ctx.systems).find((s) => s.seeded_from === 'culture_refresh' && !s.archived);
  const nameOf = (uid) => ctx.people.find((p) => p.user_id === uid)?.display_name ?? 'Someone';
  const add = (...ids) => setPeople((cur) => [...new Set([...cur, ...ids.filter(Boolean)])]);
  const { nV, nB } = reviewCounts(ctx.values, [...ctx.behaviors, ...(ctx.draftBehaviors ?? [])]);
  const holds = [nV && many(nV, w.v, w.vs), nB && many(nB, w.b, w.bs)].filter(Boolean).join(' and ');
  const nothing = what === 'values' ? !nV : what === 'behaviors' ? !nB : !nV && !nB;

  const go = async () => {
    if (!system) return toast('The Culture review isn’t on Systems yet.');
    if (who === 'some' && !people.length) return toast('Choose at least one person.');
    const end = new Date(`${until}T23:59`);
    if (how === 'async' && !(end > new Date())) return toast('Pick a day still to come.');
    setBusy(true);
    try {
      const blocks = agendaOf(ctx, system.id).filter((x) => x.part === 'meeting' && !x.ritual.archived).map((x) => ({ ritual_id: x.ritual.id, min: x.min ?? null }));
      const id = await boardCall('review_start', { o: ctx.org.id, p_what: what, p_how: how, p_blocks: blocks,
        p_until: how === 'async' ? end.toISOString() : null, p_note: how === 'async' ? note : null, p_who: who === 'some' ? people : null, p_team: null });
      ctx.refreshActivity?.({ recent: true });
      // The review opens at once (R11.33). The server works out who is asked and sends behind it.
      if (how === 'async') {
        sendRhythmEmail({ asyncId: id, everyoneAsked: true, note: null })
          .then((r) => showToast(r?.sent ? `The review is open. ${many(r.sent, 'email', 'emails')} sent.` : 'The review is open.'))
          .catch((e) => showToast(`The review is open, but the email didn’t go: ${e.message}`));
      }
      onClose();
      ctx.openLive(id);
    } catch (e) { toast(e.message); setBusy(false); }
    return undefined;
  };

  return (
    <section className="panel rvcard rvnarrow">
      <h1 className="rvtitle">Set up the Culture review</h1>
      <fieldset>
        <legend>What to review</legend>
        <Choice name="what" checked={what === 'both'} set={() => setWhat('both')} label={`${cap(w.vs)} and ${w.bs}`} disabled={!nV && !nB} sub={holds} />
        <Choice name="what" checked={what === 'behaviors'} set={() => setWhat('behaviors')} label={`${cap(w.bs)} only`} disabled={!nB} />
        <Choice name="what" checked={what === 'values'} set={() => setWhat('values')} label={`${cap(w.vs)} only`} disabled={!nV} />
      </fieldset>
      <fieldset>
        <legend>How</legend>
        <Choice name="how" checked={how === 'async'} set={() => setHow('async')} label="On their own time" sub="One Inbox item and one email for each person" />
        <Choice name="how" checked={how === 'live'} set={() => setHow('live')} label="Live, in a session" sub="Everyone marks at once, then you settle them in the room" />
      </fieldset>
      <fieldset>
        <legend>Who responds</legend>
        <Choice name="who" checked={who === 'all'} set={() => setWho('all')} label="Everyone" />
        <Choice name="who" checked={who === 'some'} set={() => setWho('some')} label="Choose people or a team" />
        {who === 'some' && (
          <div>
            <PersonPicker ctx={ctx} exclude={people} onPick={(p) => add(p.user_id)} teams={pickableTeams(ctx)} onTeam={(t) => add(...t.ids)} placeholder="Add someone or a team…" label="Add someone or a team" />
            <div className="btnrow">{people.map((u) => <button key={u} type="button" className="btn ghost small" aria-label={`Take off ${nameOf(u)}`} onClick={() => setPeople(people.filter((x) => x !== u))}>{nameOf(u)} ×</button>)}</div>
          </div>
        )}
      </fieldset>
      {how === 'async' && (
        <>
          <div className="rvuntil">
            <label className="fl" htmlFor="rv-until">Open until</label>
            <input id="rv-until" className="field" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
            <span className="meta">You can change this or close it early.</span>
          </div>
          <div>
            <label className="fl" htmlFor="rv-note">Note to the team (optional)</label>
            <Grow id="rv-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </>
      )}
      <div className="btnrow">
        <button type="button" className="btn" onClick={go} disabled={busy || nothing}>{busy ? 'Opening…' : 'Open the review'}</button>
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      </div>
    </section>
  );
}

/** One thing to mark: Keep, Reword, or Retire, with the words or comment that go with it. */
function MarkRow({ ctx, itId, row, mine, set, save, typed, value, nameMax = 200 }) {
  const m = mine?.mark ?? null;
  const pick = (mark) => {
    const next = m === mark ? null : { ...mine, mark, words: mine?.words ?? row.text ?? '' };
    set(row.id, next);
    save(row.id, next);
  };
  return (
    <div className="rvrow">
      <div className="rvrowtop">
        <div className="grow"><b>{row.title}</b>{row.text && <p>{row.text}</p>}</div>
        {!value?.readOnly && (
          <div role="group" aria-label={`Your mark on ${row.title}`} className="rvmarks">
            {[['keep', 'Keep'], ['reword', 'Reword'], ['retire', 'Retire']].map(([k, label]) => (
              <button key={k} type="button" className={m === k ? 'btn small' : 'btn ghost small'} aria-pressed={m === k} onClick={() => pick(k)}>{label}</button>
            ))}
          </div>
        )}
      </div>
      {m === 'reword' && (
        <label><span className="fl">What would you call it?</span>
          <Grow oneLine className="field" maxLength={nameMax} value={mine.name ?? row.name} onChange={(e) => { typed(row.id); set(row.id, { ...mine, name: e.target.value }); }} onBlur={() => save(row.id, mine)} />
        </label>
      )}
      {m === 'reword' && (
        <label><span className="fl">How would you say it?</span>
          <Grow id={`rv-words-${row.id}`} value={mine.words ?? ''} onChange={(e) => { typed(row.id); set(row.id, { ...mine, words: e.target.value }); }} onBlur={() => save(row.id, mine)} />
        </label>
      )}
      {m === 'reword' && (
        <AskWording ctx={ctx} about={row.title} now={row.text} onUse={(t) => { typed(row.id); set(row.id, { ...mine, words: t }); focusBox(`rv-words-${row.id}`); }}
          ask={{ iteration_id: itId, phase: 'answer', key: row.id, name: mine.name ?? row.name, typed: mine.words && mine.words !== row.text ? mine.words : '' }} />
      )}
      {(m === 'reword' || m === 'retire') && (
        <label><span className="fl">Comment (optional)</span>
          <Grow className="field" value={mine.comment ?? ''} onChange={(e) => { typed(row.id); set(row.id, { ...mine, comment: e.target.value }); }} onBlur={() => save(row.id, mine)} />
        </label>
      )}
    </div>
  );
}

/** A box for one suggestion. */
function Suggest({ id, label, text, setText, onAdd, miles }) {
  return (
    <div className="rvsuggest">
      <Grow id={id} className="field" aria-label={label} placeholder={label} value={text}
        onChange={(e) => setText(e.target.value)} onEnter={onAdd} />
      <button type="button" className="btn ghost small" onClick={onAdd} disabled={!text.trim()}>Suggest it</button>
      {miles && <AskWording about={label} {...miles} onUse={(t) => { setText(t); focusBox(id); }} />}
    </div>
  );
}

/** Answering, one value at a time, then what's missing. Saves as you go, and can change until it closes. */
export function ReviewRespond({ ctx, it, room, isLead, onClose, initial = null }) {
  const toast = useToast();
  const w = words(ctx);
  const [v, setV] = useState(initial);
  const [tab, setTab] = useState(0);
  const [marks, setMarks] = useState(initial?.marks ?? {});
  const [thanks, setThanks] = useState(!!initial?.done);
  const [idea, setIdea] = useState({ value: '', name: '', meaning: '' });
  const [boxes, setBoxes] = useState({});      // suggestions typed and not yet sent: 'gap:<value>' or 'add'
  const dirty = useRef(new Set());             // marks whose words are being typed
  const [err, setErr] = useState(null);
  const top = useRef(null);
  const load = () => boardCall('review_view', { p_iteration: it.id }).then((r) => { setV(r); return r; });
  useEffect(() => { load().then((r) => { setMarks(r.marks ?? {}); setThanks(r.done); }).catch((e) => setErr(e.message)); }, [it.id]);
  // The session screen holds the one live subscription; its room and session changes come down to here.
  useEffect(() => { if (v) load().catch(() => {}); }, [room, it.status, it.async_until]);
  useEffect(() => { top.current?.scrollIntoView?.({ block: 'start' }); }, [tab]);

  const set = (id, m) => setMarks((cur) => { const n = { ...cur }; if (m) n[id] = m; else delete n[id]; return n; });
  const typed = (id) => dirty.current.add(id);
  const save = async (id, m) => {
    dirty.current.delete(id);
    try { await boardCall('review_mark', { p_iteration: it.id, p_target: id, p_mark: m?.mark ?? null, p_words: m?.words ?? null, p_comment: m?.comment ?? null, p_name: m?.name ?? null }); }
    catch (e) { toast(e.message); }
  };
  const suggest = async (kind, value, name, body) => {
    try { await boardCall('review_suggest', { p_iteration: it.id, p_kind: kind, p_value: value, p_name: name, p_body: body }); await load(); toast('Thank you. It’s in.'); return true; }
    catch (e) { toast(e.message); return false; }
  };
  const unsuggest = (id) => boardCall('review_unsuggest', { p_iteration: it.id, p_id: id }).then(load).catch((e) => toast(e.message));
  const box = (key) => ({ text: boxes[key] ?? '', setText: (t) => setBoxes((cur) => ({ ...cur, [key]: t })), onAdd: () => send(key) });
  const send = async (key) => {
    const text = (boxes[key] ?? '').trim();
    if (!text) return true;
    setBoxes((cur) => ({ ...cur, [key]: '' }));
    const ok = await suggest('behavior', key === 'add' ? idea.value || null : key.slice(4), null, text);
    if (!ok) setBoxes((cur) => ({ ...cur, [key]: text }));
    return ok;
  };
  const sendValue = async () => {
    const name = idea.name.trim(), meaning = idea.meaning.trim();
    if (!name && !meaning) return true;
    setIdea((cur) => ({ ...cur, name: '', meaning: '' }));
    const ok = await suggest('value', null, name, meaning);
    if (!ok) setIdea((cur) => ({ ...cur, name, meaning }));
    return ok;
  };
  // Nothing typed is lost: moving on sends what is still in a box, and saves words still being typed.
  const flush = async () => {
    if (!v?.open) return true;
    for (const id of [...dirty.current]) await save(id, marks[id]);
    let ok = await sendValue();
    for (const key of Object.keys(boxes)) ok = (await send(key)) && ok;
    return ok;
  };
  const go = async (i) => { await flush(); setTab(i); };
  const leave = async () => { if (await flush()) onClose(); };
  const done = async () => {
    if (!(await flush())) return;
    try { await joinLive(it.id, false); await load(); setThanks(true); } catch (e) { toast(e.message); }
  };
  const head = (
    <header className="panel rvhead">
      {isLead && v?.open ? (
        <label className="rvdate"><span className="meta">Open until</span>
          <input className="field" type="date" aria-label="Open until" defaultValue={it.async_until ? new Date(it.async_until).toLocaleDateString('en-CA') : ''}
            onChange={async (e) => {
              if (!e.target.value) return;
              try { await boardCall('review_until', { p_iteration: it.id, p_until: new Date(`${e.target.value}T23:59`).toISOString() }); await load(); toast('Date changed.'); }
              catch (er) { toast(er.message); }
            }} />
        </label>
      ) : <span className="tag">{v?.open === false ? 'Closed' : it.async_until ? `Open until ${long(it.async_until)}` : 'Open'}</span>}
      <h1>Culture review</h1>
      <span className="meta grow">{ctx.org.name}{v ? ` · ${v.responded} of ${v.invited} responded` : ''}</span>
      <div className="rvacts">
      {isLead && <button type="button" className="btn ghost small" onClick={() => window.dispatchEvent(new CustomEvent('cp-share', { detail: { kind: 'async', record: it } }))}>Email it</button>}
      {isLead && <button type="button" className="btn ghost small danger" onClick={async () => {
        await flush();
        if (!(await confirmAction({ title: 'Close the review now?', body: 'Nobody can answer after it closes. Then you settle what was said.', action: 'Close it' }))) return;
        try { await closeAsync(it.id); onClose(); openReview('settle', it.id); ctx.refreshActivity?.({ recent: true }); } catch (e) { toast(e.message); }
      }}>Close it now</button>}
      <button type="button" className="btn ghost small" onClick={leave}>Leave</button>
      </div>
    </header>
  );
  if (!v) return <div className="rvpage">{head}<p className="meta">{err ?? 'Opening the review…'}</p></div>;

  const { values, items } = v.content;
  const markValues = v.what !== 'behaviors';
  const markBehaviors = v.what !== 'values';
  const groups = values.map((x) => ({ id: x.id, name: x.name, value: x, items: markBehaviors ? items.filter((b) => b.value_id === x.id) : [] }));
  const loose = markBehaviors ? items.filter((b) => !values.some((x) => x.id === b.value_id)) : [];
  if (loose.length) groups.push({ id: 'loose', name: values.length ? `Other ${w.bs}` : cap(w.bs), value: null, items: loose });
  const targets = (g) => [...(g.value && markValues ? [g.value.id] : []), ...g.items.map((b) => b.id)];
  const count = (g) => { const all = targets(g); const n = all.filter((id) => marks[id]).length; return !all.length ? '' : n === all.length ? '✓' : `${n} of ${all.length}`; };
  const missing = tab >= groups.length;
  const g = groups[Math.min(tab, groups.length - 1)];
  const unmarked = groups.flatMap(targets).filter((id) => !marks[id]).length;

  const mineList = (list) => list.length > 0 && (
    <ul className="plainlist">{list.map((x) => (
      <li key={x.id}>Suggested: {x.name && x.name !== x.body ? <><b>{x.name}</b>: </> : null}{x.body} <button type="button" className="xlink" onClick={() => unsuggest(x.id)}>Take it back</button></li>
    ))}</ul>
  );

  if (!v.open) return <div className="rvpage">{head}<section className="panel rvcard"><h2>This review has closed.</h2><p>You’ll get an email with what was decided.</p></section></div>;
  if (thanks) {
    return (
      <div className="rvpage">{head}
        <section className="panel rvcard">
          <h2>Thank you. Your review is in.</h2>
          <p>You can change it until {it.async_until ? long(it.async_until) : 'it closes'}. After that you’ll get one email with what was decided.</p>
          <div className="btnrow"><button type="button" className="btn ghost" onClick={() => setThanks(false)}>Change my answers</button></div>
        </section>
      </div>
    );
  }
  return (
    <div className="rvpage" ref={top}>
      {head}
      {it.async_note && <p className="rvnote">{it.async_note}</p>}
      <div className="rvcols">
        <nav className="panel rvnav" aria-label="In the session">
          <div className="partlabel">In the session</div>
          {[...groups.map((x) => [x.name, count(x)]), ['What’s missing?', '']].map(([name, n], i) => (
            <button key={name} type="button" aria-current={i === tab ? 'step' : undefined} onClick={() => go(i)}><span>{name}</span><span className="meta">{n}</span></button>
          ))}
          <p className="meta">Anything you leave unmarked counts as Keep. Totals and suggestions are shown without names.{v.small ? ` ${SMALL_NOTE}` : ''}</p>
        </nav>
        <div className="rvmain">
          {!missing && g && (
            <>
              {g.value && (
                <section className="panel rvcard rvvalue">
                  <span className="partlabel">{cap(w.v)}</span>
                  <MarkRow ctx={ctx} itId={it.id} nameMax={80} row={{ id: g.value.id, title: g.value.name, name: g.value.name, text: g.value.text }} mine={marks[g.value.id]} set={set} save={save} typed={typed} value={{ readOnly: !markValues }} />
                </section>
              )}
              {g.items.length > 0 && (
                <section className="panel rvcard">
                  {g.items.map((b) => <MarkRow ctx={ctx} itId={it.id} key={b.id} row={{ id: b.id, title: `${b.number}. ${b.title}`, name: b.title, text: b.text }} mine={marks[b.id]} set={set} save={save} typed={typed} />)}
                </section>
              )}
              {markBehaviors && g.value && (
                <section className="panel rvcard">
                  <h2>{g.items.length < 3 ? `${g.name} has only ${many(g.items.length, w.b, w.bs)}. What else shows it?` : 'Anything missing here?'}</h2>
                  {mineList(v.ideas.filter((x) => x.kind === 'behavior' && x.value_id === g.value.id))}
                  <Suggest id="rv-gap" label={`Suggest a ${w.b} for ${g.name}`} {...box(`gap:${g.value.id}`)}
                    miles={{ ctx, about: `a new ${w.b} for ${g.name}`, ask: { iteration_id: it.id, phase: 'answer', key: 'new:behavior', value_id: g.value.id, typed: boxes[`gap:${g.value.id}`] ?? '' } }} />
                </section>
              )}
            </>
          )}
          {missing && (
            <section className="panel rvcard">
              <h2>What’s missing?</h2>
              <p>Think of someone at their best here last month. Is what they did on this list?</p>
              {markBehaviors && (
                <div>
                  <label className="fl" htmlFor="rv-add">A {w.b} we should add</label>
                  {values.length > 0 && (
                    <select className="field" aria-label={`Which ${w.v} does it show?`} value={idea.value} onChange={(e) => setIdea({ ...idea, value: e.target.value })}>
                      <option value="">Which {w.v} does it show?</option>
                      {values.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      <option value="">None of these</option>
                    </select>
                  )}
                  <Suggest id="rv-add" label={`A ${w.b} we should add`} {...box('add')}
                    miles={{ ctx, about: `a new ${w.b}`, ask: { iteration_id: it.id, phase: 'answer', key: 'new:behavior', value_id: idea.value || null, typed: boxes.add ?? '' } }} />
                </div>
              )}
              {markValues && (
                <div>
                  <label className="fl" htmlFor="rv-vname">A {w.v} we should add</label>
                  <Grow oneLine id="rv-vname" className="field" value={idea.name} onChange={(e) => setIdea({ ...idea, name: e.target.value })} />
                  <label className="fl" htmlFor="rv-vmean">What does it mean here?</label>
                  <Grow id="rv-vmean" value={idea.meaning} onChange={(e) => setIdea({ ...idea, meaning: e.target.value })} />
                  <button type="button" className="btn ghost small" disabled={!idea.name.trim()} onClick={sendValue}>Suggest it</button>
                  <AskWording ctx={ctx} about={idea.name.trim() || `a new ${w.v}`} onUse={(t) => {
                    // With no name yet, what Miles offers is "Name: meaning".
                    const m = idea.name.trim() ? null : /^([^:]{1,80}):\s+(.+)$/.exec(t);
                    setIdea((cur) => ({ ...cur, ...(m ? { name: m[1], meaning: m[2] } : { meaning: t }) }));
                    focusBox('rv-vmean');
                  }}
                    ask={{ iteration_id: it.id, phase: 'answer', key: 'new:value', name: idea.name, typed: idea.meaning }} />
                </div>
              )}
              {mineList(v.ideas.filter((x) => x.kind === 'value' || !values.some((y) => y.id === x.value_id)))}
            </section>
          )}
          <SessionAdd ctx={ctx} session={it.id} />
          <div className="rvfoot">
            <span className="meta grow">{missing ? (unmarked ? `${unmarked} not marked. They count as Keep.` : 'You marked every one.') : 'Saved as you go.'}</span>
            {missing
              ? <button type="button" className="btn" onClick={done}>I’m done</button>
              : <button type="button" className="btn" onClick={() => go(tab + 1)}>Next: {groups[tab + 1]?.name ?? 'What’s missing?'}</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

const TALLY = (c) => (c ? [['keep', c.keep], ['reword', c.reword], ['retire', c.retire]].filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(' · ') : '');

/** One thing to decide: the wording now, every suggested wording, and all the comments, together. */
function DecideCard({ ctx, itId, row, isNew, values, open, onOpen, choose, example, onRemoved, again = false }) {
  const w = words(ctx);
  const c = row.choice;
  const options = isNew ? [] : [{ w: row.text, label: again && !row.edited ? 'Wording at the review' : 'Wording now' }, ...row.words.map((x, i) => ({ ...x, label: `Suggestion ${i + 1}` }))];
  // Starts from the first suggestion, or from what was chosen before; with neither, from the wording now.
  const [from, setFrom] = useState(() => {
    if (!c) return options.length > 1 ? 1 : 0;
    return Math.max(0, options.findIndex((o) => (c.from ? o.proposal === c.from : o.w === (c.from_text ?? c.text))));
  });
  const [name, setName] = useState(c?.name ?? row.name ?? '');
  // Suggested names come apart from the wordings, so neither says who wrote the other.
  const names = isNew || !row.names?.length ? [] : [{ n: row.name, label: again && !row.edited ? 'Name at the review' : 'Name now' }, ...row.names.map((n, i) => ({ n, label: `Suggested name ${i + 1}` }))];
  const [text, setText] = useState(c?.text ?? options[from]?.w ?? row.text ?? '');
  const [valueId, setValueId] = useState(c?.value_id ?? row.value_id ?? '');
  const [six, setSix] = useState(c?.c ?? '');   // the C of a new behavior, optional
  const kind = isNew ? `New ${row.kind === 'value' ? w.v : w.b}` : cap(row.kind === 'value' ? w.v : w.b);
  const valueName = values.find((x) => x.id === row.value_id)?.name;
  const title = isNew ? (row.name || (row.kind === 'behavior' && valueName ? `New ${w.b} for ${valueName}` : kind)) : `${row.number ? `${row.number}. ` : ''}${row.name}`;
  const facts = isNew ? (row.n > 1 ? `Suggested by ${row.n} people` : null) : TALLY(row.counts);
  const renamed = c?.action === 'accept' && !isNew && c.name && c.name !== row.name;
  const result = c && ({ keep: 'Kept as it is', accept: `${renamed ? `New name: ${c.name}. ` : ''}New wording: ${c.text}`, add: `Added: ${c.name ?? c.text}`, refine: 'Goes to a Refine board', not_now: 'Not now', archive: 'Archived' })[c.action];
  const same = !isNew && name.trim() === row.name && text.trim() === (row.text ?? '');
  const pickFrom = (i) => { setFrom(i); setText(options[i].w ?? ''); };
  const act = (action) => choose(row.key, { action, name: name.trim(), text: text.trim(), value_id: valueId || null, c: (isNew && row.kind === 'behavior' && six) || null, from: options[from]?.proposal ?? null, from_text: options[from]?.w ?? null });
  return (
    <section className={`panel rvcard${open ? ' on' : ''}`}>
      <div className="rvrowtop">
        <div className="grow">
          <span className="partlabel">{[kind, facts].filter(Boolean).join(' · ')}</span>
          <h3>{title}{example && <> <Tag type="warn">Example</Tag></>}{row.edited && <> <Tag type="warn">Edited since</Tag></>}</h3>
          {row.edited && <p className="meta">{isNew ? <>It now reads: {row.now?.name}. {row.now?.text}</> : row.archived ? 'Archived since.' : row.text}{isNew && row.now?.archived ? ' Archived since.' : ''}</p>}
          {isNew && !open && row.name !== row.text && <p>{row.text}</p>}
          {c && <p className="rvresult">✓ {result}</p>}
          {c && ['keep', 'accept', 'add'].includes(c.action) && <p className="meta">It becomes final when you {again ? 'save your changes' : 'finish the review'}.</p>}
          {row.own_page && <p className="meta">Change this one on its own page.</p>}
        </div>
        {!open && !row.own_page && <button type="button" className="btn ghost small" onClick={onOpen}>{c ? 'Change' : 'Open'}</button>}
        {!open && example && <RemoveExample ctx={ctx} kind={row.kind} row={example} onDone={onRemoved} />}
      </div>
      {open && !row.own_page && (
        <>
          {isNew ? <p>{row.text}</p> : (
            <fieldset>
              <legend>Start from</legend>
              {options.map((o, i) => (
                <label key={o.label} className={from === i ? 'rvpick on' : 'rvpick'}>
                  <input type="radio" name={`from-${row.key}`} checked={from === i} onChange={() => pickFrom(i)} />
                  <span><span className="meta">{o.label}</span><span className="rvwording">{o.w}</span></span>
                </label>
              ))}
            </fieldset>
          )}
          {names.length > 0 && (
            <fieldset>
              <legend>Which name</legend>
              {names.map((o) => (
                <label key={o.label} className={name === o.n ? 'rvpick on' : 'rvpick'}>
                  <input type="radio" name={`name-${row.key}`} checked={name === o.n} onChange={() => setName(o.n)} />
                  <span><span className="meta">{o.label}</span><span className="rvwording">{o.n}</span></span>
                </label>
              ))}
            </fieldset>
          )}
          {!isNew && row.comments.length > 0 && (
            <div>
              <div className="partlabel">{many(row.comments.length, 'comment', 'comments')}</div>
              <ul className="plainlist">{row.comments.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}
          <label><span className="fl">Name</span><Grow oneLine className="field" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label><span className="fl">Final wording. Edit it as you like.</span><Grow id={`rv-final-${row.key}`} value={text} onChange={(e) => setText(e.target.value)} /></label>
          <AskWording ctx={ctx} about={title} now={isNew ? null : row.text} onUse={(t) => { setText(t); focusBox(`rv-final-${row.key}`); }}
            ask={{ iteration_id: itId, phase: 'settle', key: row.key, name, typed: text !== (row.text ?? '') ? text : '' }} />
          {isNew && row.kind === 'behavior' && ctx.org.show_categories !== false && (
            <label><span className="fl">Which of the 6Cs? (optional)</span>
              <select className="field" value={six} onChange={(e) => setSix(e.target.value)}>
                <option value="">None</option>
                {CS.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
              </select>
            </label>
          )}
          {isNew && row.kind === 'behavior' && values.length > 0 && (
            <label><span className="fl">{cap(w.v)}</span>
              <select className="field" value={valueId ?? ''} onChange={(e) => setValueId(e.target.value)}>
                <option value="">None</option>
                {values.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          )}
          <div className="btnrow">
            <button type="button" className="btn" disabled={!name.trim()} onClick={() => act(isNew ? 'add' : same ? 'keep' : 'accept')}>{isNew ? 'Add it' : same ? 'Keep it as it is' : 'Accept this wording'}</button>
            <button type="button" className="btn ghost" onClick={() => act('refine')}>Take it to Refine</button>
            <button type="button" className="btn ghost" onClick={() => act(isNew ? 'not_now' : 'archive')}>{isNew ? 'Not now' : 'Archive it'}</button>
            {example && <RemoveExample ctx={ctx} kind={row.kind} row={example} onDone={onRemoved} className="btn ghost" />}
          </div>
        </>
      )}
    </section>
  );
}

/** Settle: what needs a decision, what most people kept, and Finish. Choices can change until then. */
export function Decide({ ctx, id, onClose, onFinished, initial = null }) {
  const toast = useToast();
  const w = words(ctx);
  const [v, setV] = useState(initial);
  const [open, setOpen] = useState(undefined);
  const [seeKept, setSeeKept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [clearOthers, setClearOthers] = useState(true);
  const [mailAgain, setMailAgain] = useState(true);
  const leftovers = useLeftovers(ctx);
  const load = () => boardCall('review_settle_view', { p_iteration: id }).then((r) => { setV(r); return r; });
  useEffect(() => { load().then((r) => { if (r.finished) onFinished(); }).catch((e) => setErr(e.message)); }, [id]);
  if (!v) return <section className="panel rvcard"><p className="meta">{err ?? 'Opening…'}</p><div className="btnrow"><button type="button" className="btn ghost" onClick={onClose}>Close</button></div></section>;

  // An example is decided one by one, whatever was said about it.
  const again = !!v.reopened;
  const exampleOf = (x) => (ctx.org.has_example_content && !again
    ? (x.kind === 'value' ? ctx.values : ctx.behaviors).find((r) => r.id === x.key && r.is_example) ?? null : null);
  const talked = (x) => x.words.length || x.comments.length || x.reworded || x.retired || x.edited || !!exampleOf(x) || (again && x.choice && x.choice.action !== 'keep');
  const needs = [...v.items.filter(talked), ...v.new.map((x) => ({ ...x, isNew: true }))];
  const kept = v.items.filter((x) => !talked(x));
  const settled = needs.filter((x) => x.choice).length;
  const current = open === undefined ? needs.find((x) => !x.choice)?.key ?? null : open;
  const choose = async (key, choice) => {
    try {
      await boardCall('review_choose', { p_iteration: id, p_key: key, p_choice: choice });
      const r = await load();
      const rows = [...r.items.filter(talked), ...r.new];
      setOpen(rows.find((x) => !x.choice)?.key ?? null);
    } catch (e) { toast(e.message); }
  };
  const nKept = [kept.filter((x) => x.kind === 'behavior').length, kept.filter((x) => x.kind === 'value').length];
  const allKept = kept.every((x) => x.choice?.action === 'keep');
  const keepAll = async () => {
    setBusy(true);
    try {
      for (const x of kept.filter((y) => !y.choice)) await boardCall('review_choose', { p_iteration: id, p_key: x.key, p_choice: { action: 'keep' } });
      await load();
    } catch (e) { toast(e.message); }
    setBusy(false);
  };
  const examples = needs.filter((x) => !x.isNew && exampleOf(x));
  const { n: others, list: otherList } = leftoverWords(leftovers);
  const removeAll = async () => {
    setBusy(true);
    try {
      const added = teamAddedLine(await teamAdded(ctx, examples.filter((x) => x.kind === 'behavior').map((x) => x.key)));
      if (added && !(await confirmAction({ title: 'Remove all examples?', body: `${added} This cannot be undone.`, action: 'Remove them' }))) { setBusy(false); return; }
      for (const x of examples) await boardCall('remove_example', { p_kind: x.kind, p_id: x.key });
      await ctx.refreshOrgs?.();
      await ctx.reload?.();
      await load();
      toast('Examples removed.');
    } catch (e) { toast(e.message); }
    setBusy(false);
  };
  const finish = async () => {
    setBusy(true);
    try {
      await boardCall('review_finish', { p_iteration: id });
      if (clearOthers && others) await boardCall('remove_other_examples', { o: ctx.org.id }).catch((e) => toast(`Finished, but the examples are still there: ${e.message}`));
      await ctx.refreshOrgs?.();
      sendRhythmEmail({ recapId: id }).catch((e) => toast(`Finished, but the recap email didn’t go: ${e.message}`));
      await ctx.reload?.();
      onFinished();
    } catch (e) { toast(e.message); setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try {
      const r = await boardCall('review_save', { p_iteration: id });
      if (r.changed && mailAgain) sendRhythmEmail({ recapId: id }).catch((e) => toast(`Saved, but the recap email didn’t go: ${e.message}`));
      const left = r.cards_left ?? [];
      toast([r.changed ? 'Saved.' : 'Nothing was changed.', left.length ? `Work has started on the Refine board, so ${left.length === 1 ? 'this card stays' : 'these cards stay'} there: ${left.join(', ')}.` : '',
        r.no_board ? 'Culture Refine is off, so no card was added.' : ''].filter(Boolean).join(' '));
      if (r.changed) await ctx.reload?.();
      onFinished();
    } catch (e) { toast(e.message); setBusy(false); }
  };
  const cancel = async () => {
    setBusy(true);
    try { await boardCall('review_change_cancel', { p_iteration: id }); onFinished(); } catch (e) { toast(e.message); setBusy(false); }
  };
  return (
    <>
      <header className="panel rvhead">
        <span className="tag">{v.closed_at ? `Closed ${long(v.closed_at)}` : 'In the room'}</span>
        <h1>{again ? 'Change what was decided' : 'Settle the review'}</h1>
        <span className="meta grow">{ctx.org.name} · {v.responded} of {v.invited} responded</span>
        <div className="rvacts"><button type="button" className="btn ghost" onClick={onClose}>Leave</button></div>
      </header>
      <SessionAdd ctx={ctx} session={id} />
      <h2>Needs a decision</h2>
      <p className="meta">{!needs.length ? 'Nothing to decide.' : settled === needs.length ? `All ${needs.length} settled.` : `${settled} of ${needs.length} settled. Pick a wording to start from, change it if you like, then accept it.`}</p>
      {examples.length > 1 && <div className="btnrow"><button type="button" className="btn ghost small" disabled={busy} onClick={removeAll}>Remove all examples</button></div>}
      {needs.map((x) => <DecideCard key={x.key} itId={id} ctx={ctx} row={x} isNew={!!x.isNew} values={v.values} open={current === x.key} onOpen={() => setOpen(x.key)} choose={choose} example={x.isNew ? null : exampleOf(x)} onRemoved={load} again={again} />)}
      {kept.length > 0 && (
        <section className="panel rvcard">
          <h2>Most people kept these</h2>
          <p>{[nKept[0] && many(nKept[0], w.b, w.bs), nKept[1] && many(nKept[1], w.v, w.vs)].filter(Boolean).join(' and ')}.</p>
          {seeKept && <ul className="plainlist">{kept.map((x) => <li key={x.key}>{x.number ? `${x.number}. ` : ''}{x.name}{x.counts ? <span className="meta"> · {TALLY(x.counts)}</span> : null}</li>)}</ul>}
          <div className="btnrow">
            <button type="button" className="btn ghost" onClick={() => setSeeKept(!seeKept)}>{seeKept ? 'Hide' : 'See'} the {kept.length}</button>
            <button type="button" className="btn ghost" disabled={busy || allKept} onClick={keepAll}>{allKept ? `✓ All ${kept.length} kept` : `Keep all ${kept.length}`}</button>
          </div>
        </section>
      )}
      {again ? (
        <section className="panel rvcard">
          <h2>Save your changes</h2>
          <p>Nothing changes until you save. Then the recap and your {w.vs} and {w.bs} are updated.</p>
          <label className="checkline"><input type="checkbox" checked={mailAgain} onChange={(e) => setMailAgain(e.target.checked)} />
            <span>Email the updated recap to everyone who answered</span></label>
          <div className="btnrow">
            <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? 'Working…' : 'Save changes'}</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={cancel}>Cancel</button>
          </div>
        </section>
      ) : <section className="panel rvcard">
        <h2>Finish the review</h2>
        <p>What you settled becomes final, and everyone who answered gets the recap by email. Anything not settled stays a draft and won’t show in Launch.</p>
        {others > 0 && (
          <label className="checkline"><input type="checkbox" checked={clearOthers} onChange={(e) => setClearOthers(e.target.checked)} />
            <span>Remove the remaining examples ({others}): {otherList}.</span></label>
        )}
        <div className="btnrow"><button type="button" className="btn" disabled={busy} onClick={finish}>{busy ? 'Working…' : 'Finish and see the recap'}</button></div>
      </section>}
    </>
  );
}

/** What was decided. Empty sections are left out. */
export function Recap({ ctx, id, onClose, initial, onChange, bare = false, unsettled = null }) {
  const w = words(ctx);
  const toast = useToast();
  const [r, setR] = useState(initial);
  const [err, setErr] = useState(null);
  useEffect(() => { boardCall('review_recap', { p_iteration: id }).then(setR).catch((e) => setErr(e.message)); }, [id]);
  const close = <button type="button" className="btn ghost" onClick={onClose}>Close</button>;
  const change = () => boardCall('review_change', { p_iteration: id }).then(onChange).catch((e) => toast(e.message));
  if (bare && r === null) return unsettled;
  if (bare && !r) return <p className="meta">{err ?? 'Opening…'}</p>;
  if (!r) return <section className="panel rvcard"><p className="meta">{err ?? (r === null ? 'This review isn’t finished yet.' : 'Opening…')}</p><div className="btnrow">{close}</div></section>;
  const section = (title, rows, line) => rows?.length > 0 && (
    <section className="panel rvcard" aria-label={title}>
      <h2>{title}</h2>
      {rows.map((x, i) => <div key={i} className="rvrow">{line(x)}</div>)}
    </section>
  );
  const named = (x) => (
    <><b>{x.title}{x.value ? ` (${w.v})` : ''}</b>{x.was && <span className="meta">Renamed from {x.was}</span>}{x.text && <p>{x.text}</p>}{x.note && <span className="meta">{x.note}</span>}</>
  );
  const kept = [r.kept?.behaviors && many(r.kept.behaviors, w.b, w.bs), r.kept?.values && many(r.kept.values, w.v, w.vs)].filter(Boolean).join(' and ');
  return (
    <>
      {bare ? (
        <div className="btnrow rvbare"><span className="meta grow">{r.responded} of {r.invited} responded{r.updated ? ` · Updated ${long(r.updated)}` : ''}</span>
          {r.can_change && <button type="button" className="btn ghost small" onClick={change}>Change decisions</button>}</div>
      ) : <header className="rvrecaphead">
        <p className="meta">Culture review · {long(r.date)} · {r.responded} of {r.invited} responded{r.updated ? ` · Updated ${long(r.updated)}` : ''}</p>
        <h1 className="rvtitle">What was decided</h1>
        <div className="btnrow">{r.can_change && onChange && <button type="button" className="btn ghost" onClick={change}>Change decisions</button>}<button type="button" className="btn ghost" onClick={() => window.print()}>Print</button>{close}</div>
      </header>}
      {section('New wording', r.changed, named)}
      {section('Added', r.added, named)}
      {section('Archived', r.archived, named)}
      {kept && <section className="panel rvcard"><h2>Kept as they were</h2><p>{kept}</p></section>}
      {section('Taken to Refine', r.refine, (x) => <b>{x}</b>)}
      {section(`Suggested ${w.vs}`, r.values, (x) => <><b>{x.title}</b>{x.text && <p>{x.text}</p>}<span className="meta">{x.note === 'Not now' ? 'Not now · Kept here only' : x.note}</span></>)}
      {section(`Other ${w.bs} people suggested`, r.ideas, (x) => <><b>{x.title}</b>{x.value && <span className="meta">{x.value}</span>}</>)}
      {section('Other wording people suggested', r.other, (x) => (
        <>
          <b>For {x.title}{x.value ? ` (${w.v})` : ''}</b>
          {x.lines
            ? <>{x.lines.map((l) => <p key={l}>{l}</p>)}<span className="meta">Kept here only</span></>
            : <p>{many(x.proposals, 'more suggestion, now a proposal', 'more suggestions, now proposals')} on that {w.b}’s page.</p>}
        </>
      ))}
    </>
  );
}

/** The screen over the page: set up, settle, or the recap. */
export default function ReviewScreen({ ctx, mode, id, onClose }) {
  const [now, setNow] = useState(mode);
  useEffect(() => setNow(mode), [mode, id]);
  return (
    <div className="liveoverlay rvoverlay" role="dialog" aria-modal="true" aria-label="Culture review">
      <div className="rvpage">
        {now === 'setup' && <SetUp ctx={ctx} onClose={onClose} />}
        {now === 'settle' && <Decide ctx={ctx} id={id} onClose={onClose} onFinished={() => setNow('recap')} />}
        {now === 'recap' && <Recap ctx={ctx} id={id} onClose={onClose} onChange={() => setNow('settle')} />}
      </div>
    </div>
  );
}
