import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { SMALL_NOTE } from '../lib/smallNote.js';
import { MilesAsk } from './MilesAskButton.jsx';
import { createPortal } from 'react-dom';
import { MovesSlot } from '../lib/movesSlot.js';
import { STEP_NAMES } from '../lib/filters.js';
import { boardCall, boardHelp, getAiUsage, joinLive, listTeamChecks, subscribeBoard } from '../lib/api.js';
import { lowestCs, newestResult } from '../lib/teamChecks.js';
import { CS } from '../checks/cultureQuestions.js';
import { practicesFor } from '../lib/practices.js';
import { fmtDay } from '../lib/dates.js';
import { saveQueue } from '../lib/saveQueue.js';
import { useSessionRun } from '../lib/sessionRun.js';
import { CheckOption, Loading, Grow } from './ui.jsx';
import { SaveLine } from './FilterView.jsx';
import { AskForm } from './AskForm.jsx';
import { ItemDialog } from './items.jsx';
import { QuestionRows, cleanBoard } from './BoardSettings.jsx';
import { labelsFor } from '../lib/itemCore.js';
import { SendProposals } from './Brainstorm.jsx';
import { openHowto } from './reviewEvent.js';
import './workshop.css';
import { dragged, dragOf, dropOn, tile } from './dragGroups.js';

/*
 * The Idea board (R11.13): one filter, one step per ritual. A session has its
 * own board, unless its system shares one (Gather and Refine do). Every change
 * goes through a database function, which checks who is asking, and bumps the
 * board so everyone's screen reloads.
 */

const CHECKS = ['Someone could see it', 'It’s specific to us', 'It helps when things go wrong'];
const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** What a note's question is called: its label, or the question itself. */
const asked = (n) => n.label ?? n.asked;

export default function WorkshopBoard({ ctx, ritual, st, live }) {
  const step = st.step ?? 'collect';
  // Brainstorm outside a session is writing ahead of one.
  if (step === 'prework' || (step === 'brainstorm' && !live)) return <Prework ctx={ctx} ritual={ritual} live={live} />;
  return <Board ctx={ctx} ritual={ritual} st={st} live={live} step={step} />;
}

/* ------------------------------------------------------------- pre-work */

function Prework({ ctx, ritual, live, inside = false }) {
  const it = live?.it;
  const where = { o: ctx.org.id, p_system: live?.systemId ?? it?.system_category_id ?? null, p_ritual: ritual.id };
  const [form, setForm] = useState(null);
  const [state, setState] = useState({});
  const [err, setErr] = useState('');
  const queue = useRef(null);
  const read = () => boardCall('prework_form', where);

  useEffect(() => {
    read().then(setForm).catch((e) => setErr(e.message));
    // What is typed and not yet saved goes when the screen closes.
    const leave = () => { queue.current?.flush(); };
    window.addEventListener('pagehide', leave);
    return () => { window.removeEventListener('pagehide', leave); leave(); };
  }, [where.o, where.p_system, where.p_ritual]);

  const type = (key, body) => {
    setForm((f) => (key === 'gap' ? { ...f, gap_body: body } : { ...f, questions: f.questions.map((x) => (`${x.ritual}|${x.q}` === key ? { ...x, body } : x)) }));
    queue.current ??= saveQueue(async (k, text) => {
      const [asks, q] = k.split('|');
      await (k === 'gap' ? boardCall('gap_save', { ...where, p_body: text }) : boardCall('prework_save', { ...where, p_asked: asks, p_q: Number(q), p_body: text }));
      // In a run on your own time, having answered counts you as done.
      if (it?.status === 'open') await joinLive(it.id, false).catch(() => {});
      // Only the count and whether the gap question closed; what is being typed stays.
      read().then((f) => setForm((was) => ({ ...was, count: f.count, gap_closed: f.gap_closed }))).catch(() => {});
    }, { onState: (k, v) => setState((x) => ({ ...x, [k]: v })) });
    queue.current.push(key, body);
  };

  if (err) return <p className="meta" role="alert">{err}</p>;
  if (!form) return <Loading />;
  const box = (key, label, text, value, closed = false) => (
    <div key={key} className="wb-q">
      <label className="fl" htmlFor={`pre-${key}`}>{label && <b>{label}</b>}<span className="wb-ask">{text}</span></label>
      <textarea id={`pre-${key}`} className="field" rows={3} value={value} disabled={closed} onChange={(e) => type(key, e.target.value)} onBlur={() => queue.current?.flush(key)} />
      {state[key] && <SaveLine state={state[key]} retry={() => queue.current.flush(key)} />}
    </div>
  );
  const named = form.questions.some((x) => x.named);
  return (
    <div className="wb">
      <p className="meta">{pl(form.count, 'person').replace('persons', 'people')} {form.count === 1 ? 'has' : 'have'} answered.</p>
      {form.questions.map((x) => box(`${x.ritual}|${x.q}`, x.label, x.question, x.body))}
      <p className="meta">{inside
        ? `One idea on each line. Only you see these until the group moves to ${STEP_NAMES.share}. Then each line goes on the board${named ? ', with your name' : ', without your name'}.`
        : <>One idea on each line. Only you see your answers until someone starts a {form.system ? `${form.system} session` : 'session'}. Then each line goes on that session’s board{named ? ', with your name' : ', without your name'}. A team or one-to-one session takes only its own people’s.</>}</p>
      {form.gap && <>
        {box('gap', 'Optional', form.gap, form.gap_body, form.gap_closed)}
        <p className="meta">{form.gap_closed ? 'This question closed when the session started. ' : 'It closes when the session starts. '}It stays off the board. Only leaders, champions, and admins see the answers, without names, once three or more people have answered and the session has started. Where fewer than 3 people are asked, they show as soon as one person answers, and others may be able to tell how you answered.</p>
      </>}
    </div>
  );
}

/* ------------------------------------------------------------ the board */

/** The board this screen is on: the session's, or outside one a shared board. */
function useBoard(ctx, ritual, live) {
  const org = ctx.org.id;
  const it = live?.it?.id ?? null;
  const unsaved = !!live && !it;
  const session = useSessionRun();
  const [data, setData] = useState(null);
  const [totals, setTotals] = useState({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useRef(null);

  const read = useCallback(async () => {
    const [v, links] = await Promise.all([boardCall('board_view', { b: id.current, p_ritual: ritual.id }), boardCall('board_links', { b: id.current })]);
    v.about = links.about;
    v.sent = links.sent;
    v.notes = v.notes.map((n) => (links.from.includes(n.id) ? { ...n, proposed: true } : n));
    if (v.board.vote === 'closed') {
      const rows = await boardCall('board_totals', { b: id.current }).catch(() => []);
      setTotals(Object.fromEntries((rows ?? []).map((r) => [r.card_id, r])));
    } else setTotals({});
    setData((was) => (was && was.board.id === v.board.id && was.board.seq > v.board.seq ? was : v));
  }, [ritual.id]);

  const open = useCallback(async () => {
    id.current = it ? await boardCall('board_join', { p_iteration: it }) : await boardCall('board_open', { o: org, p_ritual: ritual.id });
    await read();
    setErr('');
  }, [it, org, ritual.id, read]);

  useEffect(() => {
    let off = false, tries = 0, timer = null;
    // Run It Here isn't saved until something changes; the board is that change.
    if (unsaved) { session?.ensure().catch((e) => setErr(e.message)); return undefined; }
    const first = () => open().catch((e) => {
      if (off) return;
      // Joining the session and opening the board happen side by side.
      if (++tries < 4) timer = setTimeout(first, 1200);
      else setErr(e.message);
    });
    first();
    const stop = subscribeBoard(org, (row) => {
      if (!id.current || row?.id !== id.current) return;
      (row.status === 'open' ? read() : open()).catch(() => {});
    });
    return () => { off = true; clearTimeout(timer); stop(); };
  }, [it, unsaved, org, open, read]);

  /** One change, then the board again. */
  const act = useCallback(async (fn, args = {}) => {
    setBusy(true);
    try {
      const out = await boardCall(fn, { b: id.current, ...args });
      if (fn === 'board_new') id.current = out;
      await read();
      setErr('');
      return out ?? true;
    } catch (e) { setErr(e.message); return false; } finally { setBusy(false); }
  }, [read]);

  return { data, totals, err, setErr, busy, act, read };
}

function Board({ ctx, ritual, st, live, step }) {
  const b = useBoard(ctx, ritual, live);
  const session = useSessionRun();
  const [coach, setCoach] = useState(null);
  // A step looked at without moving the group.
  const [look, setLook] = useState(null);
  const whole = step === 'brainstorm';
  useEffect(() => {
    getAiUsage(ctx.org.id).then((u) => setCoach(u?.enabled && u.allowance > 0 ? u.coach_name || 'Miles' : null)).catch(() => {});
  }, [ctx.org.id]);
  const on = whole ? b.data?.board.step ?? null : null;
  const was = useRef(on);
  useEffect(() => {
    const left = was.current === 'write' && on && on !== 'write';
    was.current = on;
    if (!left || !live?.it?.id) return undefined;
    // A line still being saved as the group moved on is picked up a moment later.
    const t = setTimeout(() => { boardCall('board_join', { p_iteration: live.it.id }).then(() => b.read()).catch(() => {}); }, 2000);
    return () => clearTimeout(t);
  }, [on]);

  if (!b.data) return b.err ? <p className="meta" role="status">{b.err}</p> : <Loading />;
  const { board, notes, cards } = b.data;
  const { lead, records } = b.data;
  const nameOf = (u) => (u === ctx.userId ? 'You' : (ctx.people ?? []).find((p) => p.user_id === u)?.display_name ?? live?.nameOf?.(u) ?? 'Someone');
  const byCard = new Map(cards.map((c) => [c.id, []]));
  for (const n of notes) byCard.get(n.card)?.push(n);
  const label = (c) => c.draft_title ?? c.title ?? byCard.get(c.id)?.[0]?.body ?? '';
  const closed = board.status !== 'open';
  const shown = whole ? look ?? on : step;
  const p = { ctx, ritual, st, live, ...b, board, notes, cards, byCard, label, nameOf, lead, records, coach, closed, still: closed, whole, session, running: !!session?.running, about: b.data.about, sent: b.data.sent };
  // Behaviors and values are only made on a Build your culture board.
  const View = whole ? WHOLE[shown] : !board.culture && CULTURE_STEPS.includes(step) ? NotHere : STEPS[step] ?? Collect;
  // Whoever leads moves everyone; anyone else just looks.
  const go = (k) => {
    if (lead && !closed) { setLook(null); b.act('board_step', { p_step: k }); } else setLook(k === on ? null : k);
  };
  return (
    <div className="wb" aria-busy={b.busy}>
      {whole && <Steps shown={shown} on={on} go={go} />}
      {whole && look && look !== on && <p className="wb-row"><span className="meta">The group is on {STEP_NAMES[on]}.</span><button type="button" className="btn ghost small" onClick={() => setLook(null)}>Back to the group</button></p>}
      {closed && <p className="meta">This board is closed. It stays here to read.</p>}
      {b.data.last && ['collect', 'share'].includes(shown) && <p><button type="button" className="btn ghost small" onClick={() => b.act('board_bring')}>Bring in the last board</button></p>}
      {b.data.about && <p className="meta">About {b.data.about.name}</p>}
      {lead && !closed && board.culture && ['collect', 'cover', 'group'].includes(step) && <BringProposals act={b.act} />}
      <View {...p} />
      {!closed && ['group', 'vote', 'choose'].includes(shown) && <div><p className="partlabel">Add an idea</p><Add label="A new idea" onAdd={(t) => b.act('board_add', { p_body: t })} /></div>}
      <p className="sr-only" role="status">{b.data.moves[0] ? `${nameOf(b.data.moves[0].by)} ${b.data.moves[0].what}` : ''}</p>
      {b.err && <p className="milesErr" role="alert">{b.err}</p>}
      {lead && !closed && ['collect', 'share'].includes(shown) && notes.length > 0 && <NewBoard act={b.act} />}
    </div>
  );
}

const ORDER = ['write', 'share', 'group', 'vote', 'choose'];

/** The five steps. It scrolls sideways on a narrow screen, with the one shown in view. */
function Steps({ shown, on, go }) {
  const row = useRef(null);
  useEffect(() => {
    const el = row.current?.querySelector('[aria-current="step"]');
    if (el) row.current.scrollLeft = el.offsetLeft - (row.current.clientWidth - el.offsetWidth) / 2;
  }, [shown]);
  return (
    <div className="wb-steps" ref={row} role="group" aria-label="Brainstorm steps">
      {ORDER.map((k) => (
        <button key={k} type="button" className="wb-stepbtn" aria-current={shown === k ? 'step' : undefined} onClick={() => go(k)}>
          {STEP_NAMES[k]}{on === k && shown !== k && <span className="wb-here" title="The group is here"> ●</span>}
        </button>
      ))}
    </div>
  );
}

/** Quiet writing, then straight onto the board once the group has moved on. */
function WriteStep({ ctx, ritual, live, board, notes, act, closed }) {
  if (board.step === 'write' && !closed) return <Prework ctx={ctx} ritual={ritual} live={live} inside />;
  const mine = notes.filter((n) => n.mine);
  return (
    <>
      {!closed && <><p className="meta">Quiet writing is over, so a new idea goes straight onto the board.</p>
        <Add label="A new idea" onAdd={(t) => act('board_add', { p_body: t })} /></>}
      <p className="partlabel">Your ideas · {mine.length}</p>
      <ul className="wb-cards">{mine.slice().reverse().map((n) => <li key={n.id} className="wb-note">{n.body}{!closed && <span className="meta"><Rename text={n.body} save={(t) => act('board_rename', { p_note: n.id, p_body: t })} /></span>}</li>)}</ul>
    </>
  );
}

/** A small "Rename" that opens into a box. It keeps its clicks to itself, so a tile around it isn't picked. */
function Rename({ text, save, word = 'Rename', start }) {
  const [t, setT] = useState(null);
  const keep = (e) => e.stopPropagation();
  if (t === null) return <button type="button" className="xlink" aria-label={`${word}: ${text}`} onClick={(e) => { keep(e); setT(start ?? text); }}>{word}</button>;
  const send = async (e) => { e.preventDefault(); if (t.trim() && await save(t.trim())) setT(null); };
  return (
    <form className="wb-row wb-rename" onSubmit={send} onClick={keep} onKeyDown={keep}>
      <Grow oneLine className="field wb-grow" value={t} maxLength={500} autoFocus aria-label={`${word}: ${text}`} onChange={(e) => setT(e.target.value)} />
      <button type="submit" className="btn small" disabled={!t.trim()}>Save</button>
      <button type="button" className="btn ghost small" onClick={() => setT(null)}>Cancel</button>
    </form>
  );
}

const NotHere = () => <p className="meta">This step is part of Build your culture. It works in a Refine session.</p>;
const CULTURE_STEPS = ['write', 'values', 'review', 'practice'];

function NewBoard({ act }) {
  const [sure, setSure] = useState(false);
  return sure
    ? <p className="wb-row"><span>Close this board and start an empty one? This one stays readable.</span>
      <button type="button" className="btn small" onClick={() => { setSure(false); act('board_new'); }}>Start a new board</button>
      <button type="button" className="btn ghost small" onClick={() => setSure(false)}>Keep it</button></p>
    : <p><button type="button" className="xlink" onClick={() => setSure(true)}>Start a new board</button></p>;
}

/** Build your culture: the open proposals on behaviors and values, as notes. */
function BringProposals({ act }) {
  const [said, setSaid] = useState('');
  return (
    <p className="wb-row">
      <button type="button" className="btn ghost small" onClick={() => act('board_bring_proposals').then((n) => n !== false && setSaid(Number(n) > 0 ? `${pl(Number(n), 'proposal')} brought in.` : 'No other open proposals to bring in.'))}>Bring in proposals</button>
      <span className="meta" role="status">{said}</span>
    </p>
  );
}

/** An add box for one idea. */
function Add({ onAdd, label, disabled }) {
  const [text, setText] = useState('');
  const send = async (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText('');
    if (!(await onAdd(t))) setText(t);
  };
  return (
    <form className="wb-row" onSubmit={send}>
      <Grow oneLine className="field wb-grow" value={text} maxLength={500} aria-label={label} placeholder="One idea at a time" onChange={(e) => setText(e.target.value)} disabled={disabled} />
      <button type="submit" className="btn small" disabled={disabled || !text.trim()}>Add</button>
    </form>
  );
}

/** A card's notes, folded until asked for. */
function Notes({ list, open, toggle, names, nameOf, head = null }) {
  // A category of one idea shows the idea under its name.
  if (list.length < 2) return head && list[0] && list[0].body !== head ? <span className="meta">{list[0].body}</span> : null;
  return (
    <>
      <button type="button" className="xlink wb-fold" aria-expanded={open} onClick={toggle}>{open ? '▾' : '▸'} {list.length} notes grouped</button>
      {open && <ul className="wb-plain">{list.map((n) => <li key={n.id}>{n.body}{names && n.by && <span className="meta"> · {nameOf(n.by)}</span>}</li>)}</ul>}
    </>
  );
}
const useFolds = () => {
  const [open, setOpen] = useState(() => new Set());
  return {
    has: (id) => open.has(id),
    toggle: (id) => setOpen((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }),
    all: (ids) => setOpen((s) => (ids.every((i) => s.has(i)) ? new Set() : new Set(ids)))
  };
};

/** One Miles request at a time, with its answer held until a person decides. */
function useMiles(ctx, board, setErr) {
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState(null);
  const ask = async (kind, cardId) => {
    setBusy(true); setErr('');
    try { setGot(await boardHelp(ctx.org.id, board.id, kind, cardId)); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return { busy, got, setGot, ask };
}

function Collect({ ritual, data, notes, act, nameOf, still, lead, whole }) {
  const [editing, setEditing] = useState(null);
  const questions = data.questions;
  const mine = (i, text) => notes.filter((n) => n.ritual === ritual.id && n.q === i && n.asked === text);
  const shown = new Set(questions.flatMap((x, i) => mine(i, x.question).map((n) => n.id)));
  // Notes on a question this ritual no longer asks here stay in sight, in its old words.
  const earlier = notes.filter((n) => n.ritual === ritual.id && !shown.has(n.id));
  // Notes brought in from proposals answer no question.
  const proposed = notes.filter((n) => n.proposed && n.ritual !== ritual.id);
  const list = (here) => <NoteList here={here} nameOf={nameOf} act={act} still={still} lead={lead} />;
  // Ideas added from a later step answer no question.
  const later = whole ? notes.filter((n) => !n.proposed && n.ritual !== ritual.id) : [];
  const save = async () => { if (await act('board_ask', { p_ritual: ritual.id, p_questions: cleanBoard({ questions: editing }).questions ?? [] })) setEditing(null); };
  return (
    <>
      {proposed.length > 0 && <section className="wb-collect"><p className="partlabel">From proposals</p>{list(proposed)}</section>}
      {questions.map((x, i) => (
        <section key={`${i}-${x.question}`} className="wb-collect">
          {x.label && <p className="partlabel">{x.label}</p>}
          <p className="wb-question">{x.question}</p>
          {!still && <Add label={x.label ? `Your note on ${x.label}` : 'Your note'} onAdd={(t) => act('board_add', { p_body: t, p_ritual: ritual.id, p_q: i })} />}
          {list(mine(i, x.question))}
        </section>
      ))}
      {later.length > 0 && <section className="wb-collect"><p className="partlabel">Added since</p>{list(later)}</section>}
      {earlier.length > 0 && <section><p className="partlabel">Earlier questions</p>{[...new Set(earlier.map((n) => n.asked))].map((q) => <div key={q}><p className="meta">{q}</p>{list(earlier.filter((n) => n.asked === q))}</div>)}</section>}
      <p className="meta">Collect everything. No debate yet. {pl(notes.length, whole ? 'idea' : 'note')} on the board.</p>
      {lead && !still && (editing
        ? <div className="wb-box">
          <QuestionRows id="wb-ask" list={editing} onChange={setEditing} />
          <div className="wb-row"><button type="button" className="btn small" disabled={!editing.some((x) => x.question?.trim())} onClick={save}>Save questions</button>
            <button type="button" className="btn ghost small" onClick={() => setEditing(null)}>Cancel</button></div>
        </div>
        : <p><button type="button" className="xlink" onClick={() => setEditing(questions.length ? questions : [{}])}>Change the questions</button></p>)}
    </>
  );
}

/** Ideas, newest first, each with Rename and Take off for whoever wrote it or leads. */
function NoteList({ here, nameOf, act, still, lead }) {
  return (
    <ul className="wb-cards">
      {here.slice().reverse().map((n) => (
        <li key={n.id} className="wb-note">
          {n.body}
          <span className="meta">{n.by && nameOf(n.by)}
            {!still && (n.mine || lead) && <> <Rename text={n.body} save={(t) => act('board_rename', { p_note: n.id, p_body: t })} /> <button type="button" className="xlink" aria-label={`Take off ${n.body}`} onClick={() => act('board_remove', { p_note: n.id })}>Take off</button></>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Talk({ ritual, act, notes, nameOf, still, lead }) {
  const here = notes.filter((n) => n.ritual === ritual.id);
  // Ideas saved with no ritual (before R11.34, or from a later step) are shown too, so none drop out of sight.
  const loose = notes.filter((n) => !n.ritual && !n.proposed);
  const show = { nameOf, act, still, lead };
  return (
    <>
      <p className="meta">{pl(notes.length, 'note')} on the board. Add anything you hear.</p>
      {!still && <Add label="Your note" onAdd={(t) => act('board_add', { p_body: t, p_ritual: ritual.id })} />}
      {here.length > 0 && <section className="wb-collect"><p className="partlabel">Added here</p><NoteList here={here} {...show} /></section>}
      {loose.length > 0 && <section className="wb-collect"><p className="partlabel">Also added</p><NoteList here={loose} {...show} /></section>}
    </>
  );
}

function Survey({ ctx, records, board, data }) {
  const [gaps, setGaps] = useState(undefined);
  useEffect(() => {
    if (records) boardCall('gap_answers', { b: board.id }).then(setGaps).catch(() => setGaps(null));
  }, [records, board.id, board.seq]);
  return (
    <>
      <SurveyResults ctx={ctx} board={board} />
      {!records ? <p className="meta">A leader, champion, or admin sees the private answers and can share what they said.</p> : <>
        <p className="partlabel">Where is the biggest gap?</p>
        {gaps === undefined ? <Loading /> : gaps
          ? <ul className="wb-cards">{gaps.map((t, i) => <li key={i} className="wb-note">{t}</li>)}</ul>
          : <p className="meta">{data.small ? SMALL_NOTE : 'Answers show once the session has started and three people have written one, without names.'}</p>}
      </>}
    </>
  );
}

/** The two surveys' totals, for everyone in the session. Never who said what. */
function SurveyResults({ ctx, board }) {
  const [got, setGot] = useState(undefined);
  useEffect(() => {
    boardCall('board_survey', { b: board.id }).then(setGot).catch(() => setGot(null));
  }, [board.id, board.seq]);
  if (got === undefined) return <Loading />;
  if (got === null) return <p className="meta" role="status">The survey results didn’t load. They are on the Survey page.</p>;
  const culture = got.culture;
  const low = lowestCs(culture?.result).map((c) => c.key);
  // A new tab, so the session isn't left behind.
  const take = (href, words) => <a className="xlink" href={href} target="_blank" rel="noopener">{words} (new tab)</a>;
  const one = ctx.term.one;
  return (
    <>
      <p className="partlabel">Team Culture Survey</p>
      {culture ? (
        <>
          <p className="meta">{culture.teamName} · {culture.label} · {fmtDay(culture.on)} · {culture.result.n} {culture.result.n === 1 ? 'answer' : 'answers'}</p>
          <ul className="wb-scores">{CS.map((c) => (
            <li key={c.key}><span className="wb-grow">{c.name}</span>{low.includes(c.key) && <span className="wb-low">Lowest</span>}<b>{Number(culture.result[c.key]).toFixed(1)}</b></li>
          ))}</ul>
        </>
      ) : got.surveys > 0
        ? <p className="meta">A survey is set up, but has too few answers to show yet. Results show at 3 answers, so no one can be picked out. Where fewer than 3 people were asked, they show as soon as one person answers.</p>
        : <p className="meta">No Team Culture Survey yet. {take('/survey?check=team', 'Take one on the Survey page')}</p>}
      <p className="partlabel">{ctx.term.One} survey{got.round ? `, round ${got.round}` : ''}</p>
      {got.round ? (
        <ul className="wb-scores">{got.behaviors.map((x) => (
          <li key={x.number}><span className="wb-grow">{x.number}. {x.title}</span><span className="meta">{x.n} {x.n === 1 ? 'answer' : 'answers'}</span><b>{Number(x.avg).toFixed(1)}</b></li>
        ))}</ul>
      ) : got.latest
        ? <p className="meta">Round {got.latest} has answers, but no {one} has 3 yet, so the scores stay hidden to protect who answered.</p>
        : <p className="meta">No one has rated a {one} yet. {take('/survey', 'Open the Survey page')}</p>}
      {got.round && got.latest > got.round && <p className="meta">Round {got.latest} is open. Its scores show once enough people have rated.</p>}
    </>
  );
}

function Cover({ ctx, ritual, board, notes, act, setErr, coach, closed, still, lead }) {
  const miles = useMiles(ctx, board, setErr);
  const [open, setOpen] = useState({});
  // On a Build your culture board, the two Cs the team rated lowest are marked. Leaders and admins get every team's results, a member only their own surveys'.
  const [lowest, setLowest] = useState([]);
  useEffect(() => {
    let live = true;
    if (board.culture) listTeamChecks(ctx.org.id).then((rows) => live && setLowest(lowestCs(newestResult(rows)?.result).map((c) => c.name))).catch(() => {});
    return () => { live = false; };
  }, [ctx.org.id, board.culture]);
  const mark = (c) => lowest.includes(c) && <span className="wb-low">Rated lowest by your team</span>;
  const names = board.areas.map((a) => a.name);
  const cq = Object.fromEntries(board.areas.map((a) => [a.name, a.question]));
  useEffect(() => { if (!board.areas.length && !closed) act('board_use_areas', { p_ritual: ritual.id }); }, [board.id, board.areas.length, closed]);
  const by = Object.fromEntries(names.map((c) => [c, notes.filter((n) => n.category === c)]));
  const un = notes.filter((n) => !n.category);
  const thin = board.thin ?? [];
  const left = thin.filter((c) => !board.fine.includes(c));
  const sorted = Object.keys(miles.got?.sorted ?? {}).length;
  const kind = (n) => (
    <select className="field inline" value={n.category ?? ''} disabled={closed} aria-label={`Which area: ${n.body}`}
      onChange={async (e) => { await act('board_category', { p_note: n.id, p_category: e.target.value || null }); }}>
      <option value="">Not sorted</option>{names.map((c) => <option key={c}>{c}</option>)}
    </select>
  );
  if (!names.length) return <p className="meta">This board has no areas to check.</p>;
  const sortInto = async (ids, to) => {
    for (const id of ids) {
      const n = notes.find((x) => x.id === id);
      if (n && (n.category ?? null) !== to && !(await act('board_category', { p_note: id, p_category: to }))) return;
    }
  };
  const row = (n) => <li key={n.id} className="wb-row wb-drag" {...dragOf([n.id], !closed)}><span className="wb-grow">{n.body}</span>{kind(n)}</li>;
  return (
    <>
      <p>{board.thin
        ? (left.length ? `${pl(left.length, 'area')} ${left.length === 1 ? 'looks' : 'look'} thin, so talk about ${left.length === 1 ? 'that one' : 'those'}.` : 'Nothing left to talk about here.')
        : `${pl(notes.length - un.length, 'note')} sorted into areas.`}</p>
      {!closed && un.length > 0 && coach && !miles.got && (
        <div className="wb-box wb-row">
          <span className="wb-grow"><b>{coach} can sort {pl(un.length, 'note')} into these areas.</b><br /><span className="meta">You check it, and move any that sit wrong. Or sort by hand below.</span></span>
          <MilesAsk label={miles.busy ? 'Sorting…' : `Ask ${coach}`} disabled={miles.busy} onClick={() => miles.ask('sort')} />
        </div>
      )}
      {miles.got && (
        <div className="wb-box wb-row">
          <span className="wb-grow">{sorted ? `${coach} suggests a place for ${pl(sorted, 'note')}.` : `${coach} couldn’t place any of them.`}</span>
          {sorted > 0 && <button type="button" className="btn small" onClick={async () => { if (await act('board_sort', { p_sorted: miles.got.sorted })) miles.setGot(null); }}>Use this sort</button>}
          <button type="button" className="btn ghost small" onClick={() => miles.setGot(null)}>Not now</button>
        </div>
      )}
      {!closed && !board.thin && notes.length > un.length && <p><button type="button" className="btn ghost small" onClick={() => act('board_count')}>Show what looks thin</button></p>}
      {thin.map((c) => (
        <div key={c} className="wb-box" {...dropOn((ids) => sortInto(ids, c), !closed)}>
          <div className="wb-row"><b className="wb-grow">{c} {mark(c)}</b><span className="meta">{pl(by[c].length, 'note')}</span></div>
          <p className="wb-question">{cq[c]}</p>
          {board.fine.includes(c)
            ? <div className="wb-row"><span className="meta">Fine as it is</span>{!closed && <button type="button" className="xlink" onClick={() => act('board_fine', { p_category: c, p_on: false })}>Open it again</button>}</div>
            : still ? null : <>
              <Add label={`Add a note for ${c}`} onAdd={(t) => act('board_add', { p_body: t, p_category: c })} />
              {ctx.org.show_categories !== false && practicesFor(c).length > 0 && (
                <div className="wb-starters">
                  <span className="meta">Starters for {c}:</span>
                  {practicesFor(c).map((t) => (
                    <div key={t} className="wb-row"><span className="wb-grow">{t}</span>
                      {by[c].some((n) => n.body === t) ? <span className="meta">On the board</span>
                        : <button type="button" className="btn ghost small" aria-label={`Add to the board: ${t}`} onClick={() => act('board_add', { p_body: t, p_category: c })}>Add to the board</button>}
                    </div>
                  ))}
                </div>
              )}
              <button type="button" className="btn ghost small" onClick={() => act('board_fine', { p_category: c, p_on: true })}>We’re fine as is</button>
            </>}
        </div>
      ))}
      <p className="partlabel">All areas</p>
      {names.map((c) => (
        <div key={c} {...dropOn((ids) => sortInto(ids, c), !closed)}>
          <button type="button" className="xlink wb-fold" aria-expanded={!!open[c]} onClick={() => setOpen((o) => ({ ...o, [c]: !o[c] }))}>{open[c] ? '▾' : '▸'} {c} · {by[c].length}</button> {mark(c)}
          {open[c] && <ul className="wb-plain">{by[c].map(row)}</ul>}
        </div>
      ))}
      <div className={un.length ? undefined : 'wb-drop'} {...dropOn((ids) => sortInto(ids, null), !closed)}>
        <p className="meta">{un.length ? `${pl(un.length, 'note')} not sorted.` : 'Drop a note here to take it out of its area.'}</p>
        {un.length > 0 && <ul className="wb-plain">{un.map(row)}</ul>}
      </div>
      {lead && !closed && board.thin && <p><button type="button" className="xlink" onClick={() => act('board_count', { p_again: true })}>Count again</button></p>}
    </>
  );
}

/** Latest moves sit after "Add from this block" where the session screen has one, else at the bottom. */
function Moves({ moves, nameOf, undo }) {
  const slot = useContext(MovesSlot);
  if (!moves.length) return null;
  const list = (
    <div className="wb-moves">
      <p className="partlabel">Latest moves</p>
      {moves.map((m, i) => <div key={m.id}><b>{nameOf(m.by)}</b> {m.what}{i === 0 && undo && <> <button type="button" className="xlink" onClick={undo}>Undo</button></>}</div>)}
    </div>
  );
  return slot ? createPortal(<div className="wb">{list}</div>, slot) : list;
}

function Group({ ctx, board, data, notes, cards, byCard, label, nameOf, lead, act, setErr, coach, closed }) {
  const [sel, setSel] = useState([]);
  const [filter, setFilter] = useState(null);
  const sorts = [...new Set(notes.map(asked).filter(Boolean))];
  const miles = useMiles(ctx, board, setErr);
  const mayName = !closed && (data.movers !== 'lead' || lead);
  const locked = !mayName || board.vote === 'open';
  const isGroup = (c) => c.group || byCard.get(c.id).length > 1;
  const groups = cards.filter(isGroup);
  const loose = cards.filter((c) => !isGroup(c) && byCard.get(c.id).length === 1).map((c) => byCard.get(c.id)[0]).filter((n) => !filter || asked(n) === filter);
  // Naming a new category: the ideas going into it.
  const [naming, setNaming] = useState(null);
  const category = async (ids, title = null) => {
    if (locked) return false;
    const ok = await act('board_group', { p_notes: ids, p_title: title });
    if (ok) { setSel([]); setNaming(null); }
    return !!ok;
  };
  const here = new Set(notes.map((n) => n.id));
  const chosen = sel.filter((id) => here.has(id));
  const [said, setSaid] = useState('');
  const shift = async (ids, to = null, title = null) => {
    if (locked) return false;
    const from = new Set(notes.filter((n) => ids.includes(n.id)).map((n) => n.card));
    if (to) from.add(to);
    // Cards that end up empty join the group, and only one draft can stay linked.
    const joined = cards.filter((c) => c.behavior && (c.id === to || byCard.get(c.id).every((n) => ids.includes(n.id))));
    const ok = await act('board_move', { p_notes: ids, p_to: to, p_title: title });
    if (ok) setSaid(joined.length > 1 ? 'Those cards both had drafts. One stays with the group; the other stays in Name.' : '');
    return !!ok;
  };
  const move = async (ids, to, title) => { if (await shift(ids, to, title)) setSel([]); };
  // One ungrouped idea dropped on "New category" is named first, with its words to keep or change, as "Make a category"
  // does. Several make one category at once, and so does an idea pulled out of a group.
  const newCategory = (ids) => {
    const one = ids.length === 1 && loose.find((n) => n.id === ids[0]);
    if (one) setNaming({ ids, title: one.body.slice(0, 300), drop: true }); else category(ids);
  };
  const nameForm = naming && (
    <form className="wb-row wb-rename" onSubmit={(e) => { e.preventDefault(); category(naming.ids, naming.title.trim() || null); }}>
      <input className="field wb-grow" autoFocus maxLength={300} aria-label="New category name" placeholder="Name the category" value={naming.title} onChange={(e) => setNaming({ ...naming, title: e.target.value })} />
      <button type="submit" className="btn small" disabled={!naming.title.trim()}>Make the category</button>
      {naming.drop && <button type="button" className="btn ghost small" onClick={() => setNaming(null)}>Cancel</button>}
    </form>
  );
  const undo = () => act('board_undo', { p_move: data.moves[0].id });
  const chip = (n, inGroup) => (
    <div key={n.id} className="wb-note" {...dragOf(dragged(n.id, chosen), !locked)}
      {...(inGroup ? {} : dropOn((ids) => { if (!ids.includes(n.id)) move([...ids, n.id]); }, !locked))}
      {...tile(() => setSel((s) => (s.includes(n.id) ? s.filter((x) => x !== n.id) : [...s, n.id])), locked, chosen.includes(n.id))}>
      {n.body}
      <span className="meta">{!inGroup && n.by && nameOf(n.by)}{n.moved_by && n.moved_by !== ctx.userId && <span className="wb-tag">{nameOf(n.moved_by)} moved this</span>}</span>
      <span className="meta wb-row">
        {!closed && (n.mine || lead) && <Rename text={n.body} save={(t) => act('board_rename', { p_note: n.id, p_body: t })} />}
        {!inGroup && !locked && <Rename word="Make a category" text={n.body} start={n.body.slice(0, 300)} save={(t) => category([n.id], t)} />}
      </span>
    </div>
  );
  // Suggestions that still name cards on the board.
  const byId = new Map(cards.map((c) => [c.id, c]));
  const sugg = (miles.got?.groups ?? []).filter((g) => g.cards.every((id) => byId.has(id) && byCard.get(id).length === 1) && (!g.to || byId.has(g.to)));
  const take = async (g) => {
    const ids = g.cards.flatMap((id) => byCard.get(id).map((n) => n.id));
    return shift(ids, g.to, g.title || null);
  };
  const drop = (g) => miles.setGot((x) => ({ groups: x.groups.filter((y) => y !== g) }));
  const first = sugg[0];
  return (
    <>
      <p>Put ideas together when they ask for the same thing. One idea can be a category of its own. {data.movers === 'lead' ? 'Whoever leads moves them.' : 'Everyone can move them.'} {pl(cards.length, 'card')} from {pl(notes.length, 'idea')}.</p>
      {board.vote === 'open' && !closed && (
        <div className="wb-box wb-row">
          <span className="wb-grow"><b>Voting is open.</b><br /><span className="meta">{lead ? 'Pause it to move ideas. The votes are kept.' : 'Ideas move once whoever leads goes back to Group Ideas, which pauses the vote.'}</span></span>
          {lead && <button type="button" className="btn ghost small" onClick={() => act('board_vote_set', { p_to: 'pause' })}>Pause the vote</button>}
        </div>
      )}
      {board.vote === 'paused' && !closed && <p className="meta" role="status">The vote is paused. Votes are kept.</p>}
      {board.vote !== 'none' && !closed && <p className="meta">Grouping adds the votes up. An idea taken out of a group leaves its votes with the group.</p>}
      {!locked && coach && !miles.got && (
        <div className="wb-box wb-row">
          <span className="wb-grow"><b>Want a hand with what’s left?</b><br /><span className="meta">Start on your own, and ask at any time.</span></span>
          <MilesAsk label={miles.busy ? 'Looking…' : `Ask ${coach}`} disabled={miles.busy} onClick={() => miles.ask('group')} />
        </div>
      )}
      {!locked && miles.got && (first ? (
        <div className="wb-box">
          <div className="wb-row"><b className="wb-grow">{first.to ? `${coach} thinks this belongs in “${label(byId.get(first.to))}”` : `${coach} thinks these say the same thing`}</b><span className="meta">{pl(sugg.length, 'suggestion')}</span></div>
          <ul className="wb-plain">{first.cards.map((id) => <li key={id}>{label(byId.get(id))}</li>)}</ul>
          <div className="wb-row">
            <button type="button" className="btn small" onClick={async () => { if (await take(first)) drop(first); }}>{first.to ? 'Move' : 'Group them'}</button>
            <button type="button" className="btn ghost small" onClick={() => drop(first)}>Not the same</button>
            {sugg.length > 1 && <button type="button" className="xlink" onClick={async () => { for (const g of sugg) if (!(await take(g))) return; miles.setGot(null); }}>Take all {sugg.length}</button>}
            <button type="button" className="xlink" onClick={() => miles.setGot(null)}>Hide</button>
          </div>
        </div>
      ) : <div className="wb-box wb-row"><span className="wb-grow">{coach} sees nothing else to group.</span><button type="button" className="xlink" onClick={() => miles.setGot(null)}>Hide</button></div>)}
      {said && <p className="meta" role="status">{said}</p>}
      {!locked && <div className="wb-drop wb-newcat" {...dropOn(newCategory)}><span className="meta"><b>New category.</b> Drop an idea here to give it one of its own.</span>{naming?.drop && nameForm}</div>}
      <div className="wb-cards">
        {groups.map((c) => (
          <div key={c.id} className="wb-stack" role="group" aria-label={label(c)} {...dropOn((ids) => move(ids, c.id), !locked)}>
            <Title key={label(c)} value={label(c)} disabled={!mayName} save={(t) => act('board_title', { p_card: c.id, p_title: t })} label="Category name" />
            {byCard.get(c.id).map((n) => chip(n, true))}
          </div>
        ))}
      </div>
      <div className="wb-row">
        <p className="partlabel wb-grow">Not grouped</p>
        {sorts.length > 1 && <div className="tagrow" role="group" aria-label="Show">
          {[null, ...sorts].map((q) => <button key={q ?? ''} type="button" className="pill small wb-pill" aria-pressed={filter === q} onClick={() => setFilter(q)}>{q ?? 'All'}</button>)}
        </div>}
      </div>
      <div className="wb-cards wb-drop" {...dropOn((ids) => move(ids), !locked)}>
        {loose.map((n) => chip(n, false))}
        {!loose.length && <span className="meta">Drop an idea here to take it out of its group.</span>}
      </div>
      {chosen.length > 0 && !locked && (
        <div className="wb-act wb-row">
          <span className="wb-grow">{pl(chosen.length, 'idea')} chosen</span>
          {chosen.length > 1 && <button type="button" className="btn small" onClick={() => move(chosen)}>Group</button>}
          <select className="field inline" value="" aria-label="Move to" onChange={(e) => (e.target.value === 'new'
            ? setNaming({ ids: chosen, title: chosen.length === 1 ? notes.find((n) => n.id === chosen[0]).body.slice(0, 300) : '' })
            : move(chosen, e.target.value === 'none' ? null : e.target.value))}>
            <option value="">Move to…</option><option value="none">Not grouped</option><option value="new">New category</option>
            {groups.map((c) => <option key={c.id} value={c.id}>{label(c)}</option>)}
          </select>
          <button type="button" className="btn ghost small" onClick={() => { setSel([]); setNaming(null); }}>Clear</button>
          {!naming?.drop && nameForm}
        </div>
      )}
      {cards.length > 20 && <p className="wb-warn">{cards.length} cards. Group down to about 20 first.</p>}
      <Moves moves={data.moves} nameOf={nameOf} undo={locked ? null : undo} />
    </>
  );
}

/** Wording saved when you leave the box. */
function Title({ value, save, label, disabled }) {
  const [t, setT] = useState(value);
  return <textarea className="field wb-title" rows={t.length > 22 ? 2 : 1} value={t} aria-label={label} disabled={disabled} maxLength={300}
    onChange={(e) => setT(e.target.value)} onBlur={() => { if (t.trim() && t !== value) save(t.trim()); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

const suggestVotes = (n, people) => (people >= 15 ? (n < 10 ? 2 : 3)
  : n < 10 ? Math.min(3, Math.max(2, Math.round(n * 0.3))) : n <= 20 ? Math.min(5, Math.max(3, Math.round(n * 0.3))) : Math.min(7, Math.max(5, Math.round(n * 0.2))));

function Vote({ data, board, cards, byCard, label, lead, act, closed, whole }) {
  const folds = useFolds();
  const pool = cards.filter((c) => !board.pool || board.pool.includes(c.id));
  const mine = data.mine ?? {};
  const used = Object.values(mine).reduce((a, n) => a + n, 0);
  const suggested = suggestVotes(pool.length, data.people);
  const each = board.each ?? suggested;
  const left = Math.max(0, each - used);
  const grouped = pool.filter((c) => byCard.get(c.id).length > 1).map((c) => c.id);
  if (board.vote === 'none' || board.vote === 'paused') {
    return (
      <>
        <p>{board.vote === 'paused' ? 'The vote is paused. Votes are kept, and can be changed once it opens again.' : `Which of these would change the most here? ${pl(pool.length, 'card')} to vote on.`}</p>
        {pool.length > 20 && <p className="wb-warn">{pool.length} cards. Group down to about 20 first.</p>}
        {lead && !closed ? (
          <div className="wb-box">
            <label className="wb-row"><span>Votes each</span><input type="number" min="1" max="10" className="field inline wb-num" value={each} onChange={(e) => e.target.value && act('board_vote_set', { p_to: 'each', p_each: Number(e.target.value) })} /></label>
            <p className="meta">Suggested for {pl(pool.length, 'card')} and {data.people} people: {suggested}.</p>
            <button type="button" className="btn" disabled={!pool.length} onClick={() => act('board_vote_set', { p_to: 'open', p_each: each })}>{board.vote === 'paused' ? 'Open the vote again' : 'Open the vote'}</button>
          </div>
        ) : <p className="meta">Whoever leads opens the vote.</p>}
      </>
    );
  }
  if (board.vote === 'closed') {
    return (
      <>
        <p>The vote is closed{board.round > 1 ? ` (round ${board.round})` : ''}. The result is in {STEP_NAMES.choose}.</p>
        {lead && !closed && <div className="wb-row">
          {whole && <button type="button" className="btn small" onClick={() => act('board_step', { p_step: 'choose' })}>Go to {STEP_NAMES.choose}</button>}
          <button type="button" className="btn ghost small" onClick={() => act('board_vote_set', { p_to: 'reopen' })}>Reopen voting</button>
        </div>}
      </>
    );
  }
  return (
    <>
      <p>{board.round > 1 ? `Round ${board.round}, on the ${pool.length} cards still open.` : 'Which of these would change the most here?'}</p>
      <div className="wb-box">
        <p><b>{left ? `${pl(left, 'vote')} left` : 'All votes used'}</b> of {each} <span aria-hidden="true" className="wb-dots">{'●'.repeat(Math.min(used, each)) + '○'.repeat(left)}</span></p>
        <p className="meta">Put more than one on a card if you feel strongly.</p>
      </div>
      <p><b>Quiet, please.</b> No talking until everyone is done. <span className="meta">{data.done.n} of {data.people} done. Counts stay hidden until the vote closes.</span></p>
      {data.small && <p className="meta">{SMALL_NOTE}</p>}
      {grouped.length > 0 && <button type="button" className="xlink" onClick={() => folds.all(grouped)}>{grouped.every((i) => folds.has(i)) ? 'Hide all notes' : 'Show all notes'}</button>}
      <ul className="wb-cards">
        {pool.map((c) => {
          const n = mine[c.id] ?? 0;
          return (
            <li key={c.id} className={n ? 'wb-vote has' : 'wb-vote'}>
              <span>{label(c)}</span>
              <Notes list={byCard.get(c.id)} head={label(c)} open={folds.has(c.id)} toggle={() => folds.toggle(c.id)} />
              <Naming c={c} list={byCard.get(c.id)} act={act} lead={lead} movers={data.movers} label={label} />
              <div className="wb-row wb-voter">
                <div className="wb-updown">
                  <button type="button" className="btn ghost small wb-step" disabled={!left || data.done.me} aria-label={`Add a vote to ${label(c)}`} onClick={() => act('board_vote', { p_card: c.id, p_delta: 1 })}>+</button>
                  <button type="button" className="btn ghost small wb-step" disabled={!n || data.done.me} aria-label={`Take a vote back from ${label(c)}`} onClick={() => act('board_vote', { p_card: c.id, p_delta: -1 })}>−</button>
                </div>
                <span className="wb-grow wb-dots" aria-label={pl(n, 'vote')}>{n ? '●'.repeat(n) : <span className="meta">No votes</span>}</span>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="wb-act wb-row">
        <span className="wb-grow">{data.done.me ? 'Waiting for the others' : left ? `${pl(left, 'vote')} left` : 'Ready'}</span>
        <button type="button" className={data.done.me ? 'btn ghost small' : 'btn small'} aria-pressed={data.done.me} onClick={() => act('board_vote_done', { p_on: !data.done.me })}>{data.done.me ? 'Change my votes' : 'I’m done'}</button>
        {lead && <button type="button" className="btn ghost small" onClick={() => act('board_vote_set', { p_to: 'close' })}>Close the vote</button>}
      </div>
    </>
  );
}

/** A chosen card on a general board becomes an action item, an issue or an idea, as a highlight does. */
function Becomes({ ctx, card, text, act, session, closed }) {
  const [open, setOpen] = useState(false);
  const [as, setAs] = useState(null);
  const labels = labelsFor(ctx.org);
  const kinds = [['commitment', labels.commitment.one], ...(ctx.org.execute_enabled ? [['issue', labels.issue.one], ['idea', 'Idea']] : [])];
  const made = { commitment: labels.commitment.one, issue: labels.issue.one, idea: 'Idea' }[card.became];
  if (made) return <span className="wb-tag">{made} made</span>;
  if (closed) return null;
  const seed = { ...(as === 'commitment' ? { kind: 'commitment' } : { kind: 'issue', issue_type: as === 'idea' ? 'idea' : 'blocker' }),
    title: text.slice(0, 120), body: text.length > 120 ? text : '', level: session?.oneToOne ? 'person' : 'org', requested_by: session?.pair ?? null, behavior_ids: [] };
  return (
    <div className="wb-row">
      {open ? <>
        {kinds.map(([k, name]) => <button key={k} type="button" className="capadd" onClick={() => setAs(k)}>+ {name}</button>)}
        <button type="button" className="xlink" onClick={() => setOpen(false)}>Leave it</button>
      </> : <button type="button" className="xlink" aria-label={`Add to it: ${text}`} onClick={() => setOpen(true)}>Add to it</button>}
      {as && <ItemDialog ctx={ctx} item={null} seed={seed} strategy={ctx.strategy} items={ctx.items} onClose={() => setAs(null)}
        onSaved={(saved) => { if (saved?.id) { session?.added(saved); act('board_became', { p_card: card.id, p_kind: as, p_item: saved.id }); } setAs(null); setOpen(false); ctx.refreshItems?.(); }} />}
    </div>
  );
}

/** A category's name, or a single idea's words, changed where the card is shown. */
function Naming({ c, list, act, lead, movers, label }) {
  const alone = list.length === 1 && !c.group;
  if (alone) {
    const n = list[0];
    return n.mine || lead ? <Rename text={n.body} save={(t) => act('board_rename', { p_note: n.id, p_body: t })} /> : null;
  }
  return movers !== 'lead' || lead ? <Rename word="Rename category" text={label(c)} save={(t) => act('board_title', { p_card: c.id, p_title: t })} /> : null;
}

function Choose({ ctx, board, data, totals, cards, byCard, label, lead, records, act, session, closed, about, sent }) {
  const low = board.culture ? 6 : 1;
  if (board.vote === 'open' || board.vote === 'paused') {
    return (
      <>
        <p>{board.vote === 'open' ? 'The vote is still open.' : 'The vote is paused.'} Choose once it closes.</p>
        {lead && !closed && <div className="wb-row">
          {board.vote === 'paused' && <button type="button" className="btn ghost small" onClick={() => act('board_vote_set', { p_to: 'open' })}>Open the vote again</button>}
          <button type="button" className="btn ghost small" onClick={() => act('board_vote_set', { p_to: 'close' })}>Close the vote</button>
        </div>}
      </>
    );
  }
  const counted = board.vote === 'closed';
  const votes = (c) => totals[c.id]?.votes ?? 0;
  const people = (c) => totals[c.id]?.people ?? 0;
  // Most votes first; a tie keeps the order the ideas were written in.
  const ordered = cards.slice().sort((a, c) => votes(c) - votes(a) || people(c) - people(a));
  const of = (s) => ordered.filter((c) => (c.state ?? 'talk') === s);
  const n = of('in').length;
  const talk = of('talk').length;
  const voted = Object.keys(totals).length > 0;
  const rest = talk > Math.max(2, board.aim - n) ? talk : cards.length - n;
  const section = (key, title, about) => (
    <section>
      <h4 className="wb-h">{title} <span className="meta">{of(key).length}</span></h4>
      <p className="meta">{about}</p>
      <ul className="wb-plain">
        {of(key).map((c) => (
          <li key={c.id} className="wb-pick">
            {counted && <span className="wb-count"><b>{votes(c)}</b> {votes(c) === 1 ? 'vote' : 'votes'}</span>}
            <div className="wb-grow">
              <span>{label(c)}</span>
              {counted && people(c) > 0 && <span className="meta">from {people(c) === 1 ? '1 person' : `${people(c)} people`}</span>}
              {(byCard.get(c.id).length > 1 || byCard.get(c.id)[0]?.body !== label(c)) && <ul className="wb-sub">{byCard.get(c.id).map((n) => <li key={n.id}>{n.body}
                {!closed && (n.mine || lead) && <> <Rename text={n.body} save={(t) => act('board_rename', { p_note: n.id, p_body: t })} /></>}</li>)}</ul>}
              {!closed && <Naming c={c} list={byCard.get(c.id)} act={act} lead={lead} movers={data.movers} label={label} />}
              {sent.some((s) => s.card === c.id) && <span className="wb-tag">{sent.some((s) => s.card === c.id && !s.marked) ? 'Sent as a proposal' : 'Marked on its proposal'}</span>}
              {key === 'in' && !board.culture && <Becomes ctx={ctx} card={c} text={label(c)} act={act} session={session} closed={closed} />}
            </div>
            <div className="tagrow" role="group" aria-label={`Where ${label(c)} goes`}>
              {[['in', 'In'], ['talk', 'Talk'], ['no', 'Out']].map(([v, t]) => <button key={v} type="button" className="pill small" aria-pressed={key === v} disabled={closed} onClick={() => act('board_choose', { p_card: c.id, p_state: v })}>{t}</button>)}
            </div>
          </li>
        ))}
        {!of(key).length && <li className="meta">Nothing here.</li>}
      </ul>
    </section>
  );
  return (
    <>
      <p>{counted ? 'Most votes first. Start with Talk, and settle each card together.' : 'There’s no vote yet. Settle each card together.'}</p>
      {lead && !closed && counted && <p><button type="button" className="btn ghost small" onClick={() => act('board_vote_set', { p_to: 'reopen' })}>Reopen voting</button></p>}
      <div className="wb-box">
        <div className="wb-row"><b className="wb-grow">{n} in</b>
          <label className="wb-row"><span className="meta">{board.culture ? 'Behaviors we want' : 'How many we want'}</span><AimBox key={board.aim} aim={board.aim} min={low} disabled={closed} save={(v) => act('board_aim', { p_aim: v })} /></label></div>
        {((board.culture && n < 6) || n > 30) && <p className="wb-warn">{n < low ? `Add at least ${low - n} more` : `Take out ${n - 30}`}</p>}
        <div className="tagrow">
          {board.areas.map(({ name: c }) => {
            const x = of('in').filter((k) => byCard.get(k.id).some((m) => m.category === c)).length;
            return <span key={c} className={x ? 'wb-tag' : 'wb-tag warn'}>{c} {x || 'none yet'}</span>;
          })}
        </div>
      </div>
      {lead && !closed && board.vote === 'closed' && (
        <div className="wb-row">
          {n < board.aim && n < cards.length && <button type="button" className="btn ghost small" onClick={() => act('board_vote_again')}>Vote again on the {rest} left</button>}
          {voted && <button type="button" className="btn ghost small" onClick={() => act('board_take_top')}>Take the top {board.aim}, no discussion</button>}
        </div>
      )}
      {section('talk', 'Talk', 'Someone wants these. Is it in, or out?')}
      {section('in', 'In', `The most supported, up to ${board.aim}, with at least two people behind them. Ties at the cutoff go to Talk.`)}
      {section('no', 'Out', 'Kept on the recap, so you can come back to them.')}
      {board.culture && !closed && <MakeDrafts ctx={ctx} n={n} act={act} cards={cards} records={records} />}
      {lead && of('in').length > 0 && <SendProposals ctx={ctx} board={board} about={about} cards={of('in')} label={label} act={act} />}
    </>
  );
}

function AimBox({ aim, min, save, disabled }) {
  const [v, setV] = useState(aim);
  return <input type="number" min={min} max="30" className="field inline wb-num" value={v} disabled={disabled} onChange={(e) => setV(e.target.value)}
    onBlur={() => { if (Number(v) && Number(v) !== aim) save(Number(v)); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

function MakeDrafts({ ctx, n, act, cards, records }) {
  const made = chosenOf(cards).length;
  const todo = n - made;
  if (!todo) return <p className="meta">{made ? `${pl(made, 'draft')} saved in Name.` : ''}</p>;
  if (!records) return <p className="meta">A leader, champion, or admin makes the drafts.</p>;
  return (
    <div className="wb-act wb-row">
      <span className="wb-grow">{pl(n, 'behavior')}</span>
      <button type="button" className="btn" disabled={n < 6 || n > 30} onClick={() => act('board_drafts').then((ok) => ok && ctx.reload())}>Make {pl(todo, 'draft')}</button>
    </div>
  );
}

const chosenOf = (cards) => cards.filter((c) => c.behavior && c.state === 'in');

function Write({ ctx, board, cards, byCard, records, act, read, setErr, coach, closed }) {
  const list = chosenOf(cards);
  const [at, setAt] = useState(null);
  const [edits, setEdits] = useState({});
  const [state, setState] = useState({});
  const on = useRef({});
  on.current = { board: board.id, read };
  const queue = useRef(null);
  queue.current ??= saveQueue(async (key, text) => {
    const [card, field] = key.split('|');
    // A behavior keeps its title until there is a new one.
    if (field === 'good' || text.trim()) {
      await boardCall('board_write', { b: on.current.board, p_card: card, p_title: field === 'title' ? text : null, p_good: field === 'good' ? text : null, p_checks: null });
      await on.current.read().catch(() => {});
    }
    // Saved: the box follows the board again, so a teammate's change shows.
    setEdits((e) => { if (e[key] !== text) return e; const { [key]: _, ...rest } = e; return rest; });
  }, { onState: (key, v) => setState((s) => ({ ...s, [key]: v })) });
  useEffect(() => {
    const leave = () => { queue.current.flush(); };
    window.addEventListener('pagehide', leave);
    return () => { window.removeEventListener('pagehide', leave); leave(); };
  }, []);
  const c = list.find((x) => x.id === at) ?? list[0];
  const written = list.filter((x) => x.good?.trim()).length;
  const type = (key, text) => { setEdits((e) => ({ ...e, [key]: text })); queue.current.push(key, text); };
  return (
    <>
      {!closed && <MakeDrafts ctx={ctx} n={cards.filter((x) => x.state === 'in').length} act={act} cards={cards} records={records} />}
      {!c ? <p>Choose some behaviors first, then make the drafts.</p> : (
        <>
          <p>Work in pairs and take a few each. {written} of {list.length} written.</p>
          <div className="wb-split">
            <div>
              {list.map((x) => (
                <button key={x.id} type="button" className="wb-note" aria-pressed={x.id === c.id} onClick={() => { queue.current.flush(); setAt(x.id); }}>
                  {x.draft_title}<span className="meta">{x.good?.trim() ? '✓ Written' : 'To write'}</span>
                </button>
              ))}
            </div>
            <Draft key={c.id} ctx={ctx} board={board} c={c} notes={byCard.get(c.id)} act={act} setErr={setErr} coach={coach} closed={closed}
              edits={edits} state={state} type={type} flush={(key) => queue.current.flush(key)} />
          </div>
          <p className="meta">Only the title and what good looks like for now. How to practice it comes later, once the wording is agreed.</p>
        </>
      )}
    </>
  );
}

/** The C a draft carries, from the ideas behind it, changeable here. Optional. */
function DraftC({ board, c, fixed, setErr }) {
  const [cs, setCs] = useState(null);
  useEffect(() => {
    let live = true;
    boardCall('board_card_cs', { b: board.id }).then((r) => live && setCs(r?.[c.id] ?? [])).catch(() => {});
    return () => { live = false; };
  }, [board.id, board.seq, c.id]);
  if (!cs) return null;
  const set = async (v) => {
    const was = cs;
    setCs(v ? [v] : []);
    try { await boardCall('board_card_c', { b: board.id, p_card: c.id, p_category: v || null }); }
    catch (e) { setCs(was); setErr(e.message); }
  };
  return (
    <label className="fl">Which of the 6Cs? (optional)
      <select className="field inline" value={cs.length > 1 ? 'many' : cs[0] ?? ''} disabled={fixed} onChange={(e) => set(e.target.value)}>
        <option value="">None</option>
        {cs.length > 1 && <option value="many" disabled>{cs.join(', ')}</option>}
        {CS.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
      </select>
    </label>
  );
}

function Draft({ ctx, board, c, notes, act, setErr, coach, closed, edits, state, type, flush }) {
  const miles = useMiles(ctx, board, setErr);
  const fixed = closed || (!c.draft && !ctx.canEdit);
  const t = `${c.id}|title`, g = `${c.id}|good`;
  const title = edits[t] ?? c.draft_title ?? '';
  const good = edits[g] ?? c.good ?? '';
  const now = [state[t], state[g]];
  const saving = now.includes('error') ? 'error' : now.includes('saving') ? 'saving' : now.includes('saved') ? 'saved' : null;
  return (
    <div className="wb-box">
      {c.draft && <span className="wb-tag warn">Draft</span>}
      <label className="fl" htmlFor="wb-t">Behavior</label>
      <Grow oneLine id="wb-t" className="field" value={title} disabled={fixed} maxLength={300} onChange={(e) => type(t, e.target.value)} onBlur={() => flush(t)} />
      <label className="fl" htmlFor="wb-d">What good looks like</label>
      <textarea id="wb-d" className="field" rows={3} value={good} disabled={fixed} placeholder="What would you see someone do?" onChange={(e) => type(g, e.target.value)} onBlur={() => flush(g)} />
      {saving && <SaveLine state={saving} retry={() => { flush(t); flush(g); }} who={saving === 'saved' ? 'It is a draft in Name.' : ''} />}
      {coach && !fixed && <MilesAsk label={miles.busy ? 'Writing…' : `Ask ${coach} for wording`} disabled={miles.busy} onClick={() => miles.ask('wording', c.id)} />}
      {miles.got && (
        <div className="wb-box">
          <p><b>{miles.got.title}</b><br />{miles.got.good}</p>
          <div className="wb-row">
            <button type="button" className="btn small" onClick={() => { if (miles.got.title) type(t, miles.got.title); if (miles.got.good) type(g, miles.got.good); miles.setGot(null); }}>Use it</button>
            <button type="button" className="btn ghost small" onClick={() => miles.setGot(null)}>Not now</button>
          </div>
        </div>
      )}
      {ctx.org.show_categories !== false && <DraftC board={board} c={c} fixed={fixed} setErr={setErr} />}
      <p className="meta">From the board</p>
      <ul className="wb-plain">{notes.map((n) => <li key={n.id}>“{n.body}”</li>)}</ul>
      {CHECKS.map((label, i) => (
        <div key={label} className="tagrow"><CheckOption on={c.checks.includes(i)} disabled={fixed} set={(v) => act('board_write', { p_card: c.id, p_title: null, p_good: null, p_checks: v ? [...c.checks, i] : c.checks.filter((x) => x !== i) })}>{label}</CheckOption></div>
      ))}
    </div>
  );
}

function Values({ ctx, board, data, cards, lead, records, act, setErr, coach, nameOf, closed }) {
  const list = chosenOf(cards);
  const [sel, setSel] = useState([]);
  const miles = useMiles(ctx, board, setErr);
  const values = data.values;
  const locked = closed || board.vote === 'open' || (data.movers === 'lead' && !lead);
  const free = list.filter((c) => !c.value);
  const chosen = sel.filter((id) => list.some((c) => c.id === id));
  const place = async (ids, value = null) => { if (!locked && await act('board_place', { p_cards: ids, p_value: value })) setSel([]); };
  // Dropping one unplaced behavior on another starts a value holding both.
  const start = async (ids) => {
    const id = !locked && await act('board_value', { p_id: null, p_name: '' });
    if (id) await place(ids, id);
  };
  const card = (c) => (
    <div key={c.id} className="wb-note" {...dragOf(dragged(c.id, chosen), !locked)}
      {...dropOn((ids) => { if (!ids.includes(c.id)) start([...ids, c.id]); }, !locked && !c.value && values.length < 7)}
      {...tile(() => setSel((s) => (s.includes(c.id) ? s.filter((x) => x !== c.id) : [...s, c.id])), locked, chosen.includes(c.id))}>
      {c.draft_title}
      {c.moved_by && c.moved_by !== ctx.userId && <span className="meta"><span className="wb-tag">{nameOf(c.moved_by)} moved this</span></span>}
    </div>
  );
  if (!list.length) return <p>Choose some behaviors first, then make the drafts.</p>;
  const sugg = (miles.got?.values ?? []);
  const take = async () => {
    for (const s of sugg) {
      const id = s.id ?? await act('board_value', { p_id: null, p_name: s.name });
      if (!id || !(await act('board_place', { p_cards: s.cards, p_value: id }))) return;
    }
    miles.setGot(null);
  };
  const used = values.filter((v) => list.some((c) => c.value === v.id));
  const unnamed = used.filter((v) => !v.name.trim()).length;
  // Name reads the new drafts a moment after the board has them.
  const sig = values.map((v) => `${v.id}|${v.name}|${v.saved}`).concat(list.map((c) => `${c.id}|${c.value}`)).join();
  const was = useRef(sig);
  useEffect(() => {
    if (was.current === sig) return undefined;
    was.current = sig;
    const t = setTimeout(() => ctx.reload?.(), 1500);
    return () => clearTimeout(t);
  }, [sig]);
  return (
    <>
      <p>Which behaviors belong together? Name what they have in common, in a word or two. {data.movers === 'lead' ? 'Whoever leads moves cards.' : 'Everyone can move cards.'}</p>
      {!locked && free.length > 0 && coach && !miles.got && (
        <div className="wb-box wb-row">
          <span className="wb-grow"><b>{values.length ? `Want a hand with the ${free.length} left?` : `${coach} can suggest a start`}</b><br /><span className="meta">What you’ve placed stays where it is.</span></span>
          <button type="button" className="btn small" disabled={miles.busy} onClick={() => miles.ask('values')}>{miles.busy ? 'Looking…' : values.length ? 'Suggest places' : 'Suggest values'}</button>
        </div>
      )}
      {miles.got && (
        <div className="wb-box">
          {sugg.length ? <ul className="wb-plain">{sugg.map((s, i) => (
            <li key={i}><b>{s.name || values.find((v) => v.id === s.id)?.name}</b>: {s.cards.map((id) => list.find((c) => c.id === id)?.draft_title).filter(Boolean).join(', ')}</li>
          ))}</ul> : <p>{coach} has nothing to suggest.</p>}
          <div className="wb-row">
            {sugg.length > 0 && <button type="button" className="btn small" onClick={take}>Use these</button>}
            <button type="button" className="btn ghost small" onClick={() => miles.setGot(null)}>Not now</button>
          </div>
        </div>
      )}
      <div className="wb-row">
        <span className="wb-grow meta"><b>{pl(values.length, 'value')}</b>. Stay between 2 and 7.</span>
        {!locked && !values.length && <button type="button" className="btn ghost small" onClick={() => act('board_values_start')}>Start from our values</button>}
        {!locked && <button type="button" className="btn ghost small" disabled={values.length >= 7} onClick={() => act('board_value', { p_id: null, p_name: '' })}>+ Value</button>}
      </div>
      <div className="wb-cards">
        {values.map((v) => {
          const inIt = list.filter((c) => c.value === v.id);
          return (
            <div key={v.id} className="wb-stack" role="group" aria-label={v.name || 'A new value'} {...dropOn((ids) => place(ids, v.id), !locked)}>
              <Title key={v.name} value={v.name} disabled={locked} label="Value name" save={(t) => act('board_value', { p_id: v.id, p_name: t })} />
              <div className="wb-row"><span className="wb-grow meta">{pl(inIt.length, 'behavior')}{inIt.length > 8 ? ' · split it?' : ''}</span>
                {!locked && <button type="button" className="xlink" aria-label={`Remove ${v.name || 'value'}`} onClick={() => act('board_value', { p_id: v.id, p_name: null })}>Remove</button>}</div>
              {inIt.map(card)}
              {!inIt.length && <span className="meta">Drop behaviors here.</span>}
            </div>
          );
        })}
      </div>
      <p className="partlabel">Not placed · {free.length}</p>
      <div className="wb-cards wb-drop" {...dropOn((ids) => place(ids), !locked)}>{free.map(card)}</div>
      <div className="wb-act wb-row">
        <span className="wb-grow">{chosen.length ? `${chosen.length} chosen` : free.length ? `${free.length} to place` : 'All placed'}</span>
        {chosen.length > 0 && !locked && <>
          <select className="field inline" value="" aria-label="Move to" onChange={(e) => place(chosen, e.target.value === 'none' ? null : e.target.value)}>
            <option value="">Move to…</option>
            {values.map((v) => <option key={v.id} value={v.id}>{v.name || 'Unnamed'}</option>)}
            <option value="none">Not placed</option>
          </select>
          <button type="button" className="btn ghost small" onClick={() => setSel([])}>Clear</button>
        </>}
        {!closed && (unnamed ? <span className="meta" role="status">Name {unnamed === 1 ? 'the unnamed value' : `the ${unnamed} unnamed values`} to save {unnamed === 1 ? 'it' : 'them'} to Name.</span>
          : used.some((v) => v.saved) && <span className="meta" role="status">Saved to Name as drafts</span>)}
      </div>
      <Moves moves={data.moves} nameOf={nameOf} undo={locked ? null : () => act('board_undo', { p_move: data.moves[0].id })} />
    </>
  );
}

function Review({ ctx, data, cards, records }) {
  const [asking, setAsking] = useState(false);
  const list = chosenOf(cards);
  // Published drafts nobody has asked about yet, in the board's order.
  const about = new Set((ctx.activity?.iterations ?? []).map((i) => (i.about_kind === 'behavior' ? i.about_id : null)).filter(Boolean));
  const toAsk = records || ctx.canEdit ? list.filter((c) => c.draft && !c.unpublished && !about.has(c.behavior)).map((c) => ({ kind: 'behavior', id: c.behavior, title: c.draft_title })) : [];
  if (!list.length) return <p>Choose some behaviors first, then make the drafts.</p>;
  const sets = [...data.values, { id: null, name: 'No value yet' }].map((v) => ({ ...v, list: list.filter((c) => (c.value ?? null) === v.id) })).filter((v) => v.list.length);
  return (
    <>
      <p>{pl(list.length, 'behavior')} under {pl(data.values.length, 'value')}.</p>
      <p className="meta">Ask the team before the wording is agreed. One week, on their own time: they comment, suggest wording, and say which would matter most and which would be hardest. Open a draft and choose Ask for proposals, or ask about them together.</p>
      {toAsk.length > 0 && (asking
        ? <AskForm ctx={ctx} rec={toAsk[0]} recs={toAsk} onCancel={() => setAsking(false)} onDone={() => setAsking(false)} />
        : <button type="button" className="btn small" onClick={() => setAsking(true)}>Ask for proposals on {pl(toAsk.length, 'draft')}</button>)}
      {list.some((c) => c.unpublished) && <p className="meta">A draft that isn’t published yet can’t be asked about until it is published.</p>}
      {sets.map((v) => (
        <section key={v.id ?? 'none'}>
          <h4 className="wb-h">{v.name}</h4>
          <ul className="wb-plain">{v.list.map((c) => (
            <li key={c.id} className="wb-pick">
              <div className="wb-grow"><b>{c.draft_title}</b>{c.draft && <span className="wb-tag warn">Draft</span>}{c.good && <div className="meta">{c.good}</div>}</div>
              <button type="button" className="btn ghost small" aria-label={`Open ${c.draft_title}`} onClick={() => window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind: 'behavior', id: c.behavior } }))}>Open</button>
            </li>
          ))}</ul>
        </section>
      ))}
    </>
  );
}

/** Writing how to practice each one has its own screen (R11.30); a past session's step leads there. */
function Practice({ ctx }) {
  return (
    <>
      <p>The wording is agreed, so now fill in how to live each {ctx.term.one}.</p>
      <div className="btnrow"><button type="button" className="btn small" onClick={() => openHowto()}>Open how to practice</button></div>
    </>
  );
}

const STEPS = { survey: Survey, collect: Collect, talk: Talk, cover: Cover, group: Group, vote: Vote, choose: Choose, write: Write, values: Values, review: Review, practice: Practice };
// Brainstorm's own five. Its Write is quiet writing; Build your culture's "write" drafts behaviors.
const WHOLE = { write: WriteStep, share: Collect, group: Group, vote: Vote, choose: Choose };
