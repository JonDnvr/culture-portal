import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { dragOf, dropOn } from './dragGroups.js';
import { boardCall, getPulse, setWeeklyBehavior, subscribeSg, updateBehavior } from '../lib/api.js';
import { saveQueue } from '../lib/saveQueue.js';
import { useSessionRun } from '../lib/sessionRun.js';
import { surveyScores, surveyWord } from '../lib/surveyScores.js';
import { pick, ready as readyArgs, roundMark, settle, stillMark, tapQueue } from '../lib/sgTaps.js';
import { itemPractice, practicedByBehavior, recognitionPractice, sessionRitualId } from '../lib/gamify.js';
import { Loading, confirmAction, useToast, Grow } from './ui.jsx';
import { SaveLine } from './FilterView.jsx';
import { ItemDialog } from './items.jsx';
import { SituationRows, cleanGroups } from './GroupSettings.jsx';
import { SMALL_NOTE } from '../lib/smallNote.js';
import './smallgroups.css';
import SearchPick from './SearchPick.jsx';
import { numbered, byNumber } from '../lib/sgNumbers.js';
import { openReview } from './reviewEvent.js';

/*
 * Small groups (R11.14): one filter, three ways. A few at a time with two quiet
 * marks, real situations, and the yearly "Still true?". Every change goes
 * through a database function, which checks who is asking and bumps the run so
 * everyone's screen reads it again.
 */

const PostForm = React.lazy(() => import('../views/Connection.jsx').then((m) => ({ default: m.PostForm })));
const pl = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;
/** A round's place in the run's list. */
const roundOf = (c, at) => c.items.slice(at ? c.cuts[at - 1] : 0, c.cuts[at]);

/** The run on this screen: the session's, for this ritual. */
function useRun(ctx, ritual, live, given) {
  const org = ctx.org.id;
  const it = live?.it?.id ?? null;
  const unsaved = !given && !!live && !it;
  const session = useSessionRun();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useRef(given ?? null);
  const latest = useRef(null);
  const read = useCallback(async () => {
    const v = await boardCall('sg_view', { p_run: id.current });
    if (!(latest.current?.id === v.id && latest.current.seq > v.seq)) latest.current = v;
    setData((was) => (was && was.id === v.id && was.seq > v.seq ? was : v));
  }, []);

  useEffect(() => {
    let off = false, tries = 0, timer = null;
    if (unsaved) { session?.ensure().catch((e) => setErr(e.message)); return undefined; }
    if (!given && !it) return undefined;
    const open = async () => {
      if (!given) id.current = await boardCall('sg_open', { p_iteration: it, p_ritual: ritual.id });
      await read();
      setErr('');
    };
    const first = () => open().catch((e) => {
      if (off) return;
      // Joining the session and opening this happen side by side.
      if (++tries < 4) timer = setTimeout(first, 1200);
      else setErr(e.message);
    });
    first();
    const stop = subscribeSg(org, (row) => { if (id.current && row?.id === id.current) read().catch(() => {}); });
    return () => { off = true; clearTimeout(timer); stop(); };
  }, [it, unsaved, given, org, ritual?.id, read]);

  /** One change, then the run again. */
  const send = useCallback(async (fn, args) => {
    try {
      const out = await boardCall(fn, { p_run: id.current, ...args });
      await read();
      setErr('');
      return out ?? true;
    } catch (e) { setErr(e.message); await read().catch(() => {}); return false; }
  }, [read]);

  /**
   * Buttons take turns rather than greying out, which would drop keyboard focus.
   * `quiet` is the group's box, which saves whatever else is going on.
   */
  const [back, setBack] = useState(null);
  const queue = useRef(null);
  const pending = useRef(0);
  const act = useCallback(async (fn, args = {}, { at, quiet = false } = {}) => {
    if (quiet) return send(fn, args);
    queue.current ??= tapQueue(send, () => latest.current);
    const from = document.activeElement;
    pending.current += 1;
    setBusy(true);
    try { return await queue.current(fn, args, at); } finally {
      pending.current -= 1;
      setBusy(pending.current > 0);
      if (from && from !== document.body) setBack({ el: from, label: from.getAttribute('aria-label'), then: from.dataset.then });
    }
  }, [send]);

  return { data, err, busy, act, back };
}

/** When the pressed control has gone from the screen, focus goes to the nearest thing that does its job. */
function useFocusBack(root, back) {
  useEffect(() => {
    if (!back || !root.current || back.el.isConnected) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const find = (s) => root.current.querySelector(s);
    const same = back.label && [...root.current.querySelectorAll('[aria-label]')].find((e) => e.getAttribute('aria-label') === back.label);
    (same || (back.then !== 'home' && (find('[data-next]') || find('[data-back]'))) || find('[data-home]'))?.focus();
  }, [back, root]);
}

/**
 * What the group's box is saving, kept above the screens: a box that goes away
 * when the room is shown still sends its last words, and words that won't save
 * stay here to copy.
 */
function useBoxes(act, d) {
  const [texts, setTexts] = useState({});
  const [states, setStates] = useState({});
  const queue = useRef(null);
  const get = () => (queue.current ??= saveQueue(async (k, body) => {
    if (!(await act('sg_write', { p_at: Number(k), p_body: body }, { quiet: true }))) throw new Error('not saved');
  }, { wait: 900, onState: (k, s) => setStates((was) => ({ ...was, [k]: s })) }));
  const flush = (at) => get().flush(at === undefined ? undefined : String(at));
  const shown = d?.shown.join() ?? '';
  useEffect(() => { if (shown) flush(); }, [shown]);
  useEffect(() => () => { queue.current?.flush(); }, []);
  return {
    texts, states, flush,
    type: (at, v) => { setTexts((was) => ({ ...was, [at]: v })); get().push(String(at), v); },
    done: async (at) => { if (await flush(at) !== false) setTexts((was) => { const next = { ...was }; delete next[at]; return next; }); }
  };
}

export default function SmallGroups({ ctx, ritual, st, live }) {
  if (st.step === 'keep') return <KeepGoing ctx={ctx} live={live} />;
  return <Run ctx={ctx} ritual={ritual} live={live} />;
}

/** On a session's recap: what each run showed, for people who can see it. */
export function SmallGroupsRecap({ ctx, iterationId }) {
  const [runs, setRuns] = useState([]);
  useEffect(() => { boardCall('sg_list', { p_iteration: iterationId }).then((r) => setRuns(r ?? [])).catch(() => setRuns([])); }, [iterationId]);
  if (!runs.length) return null;
  const rit = (id) => (ctx.allRituals ?? ctx.rituals).find((r) => r.id === id);
  return (
    <div className="recapsec">
      <div className="partlabel">Small groups</div>
      {runs.map((r) => (
        <section key={r.id}>
          <h4>{rit(r.ritual_id)?.name ?? 'Small groups'}</h4>
          <Run ctx={ctx} ritual={rit(r.ritual_id)} runId={r.id} />
        </section>
      ))}
    </div>
  );
}

function Run({ ctx, ritual, live = null, runId = null }) {
  const r = useRun(ctx, ritual, live, runId);
  const root = useRef(null);
  const boxes = useBoxes(r.act, r.data);
  useFocusBack(root, r.back);
  if (!r.data) return r.err ? <p className="meta" role="status">{r.err}</p> : <Loading />;
  const d = r.data;
  const nameOf = (u) => (u === ctx.userId ? 'You' : (ctx.people ?? []).find((p) => p.user_id === u)?.display_name ?? live?.nameOf?.(u) ?? 'Someone');
  const recap = !!runId;
  const p = { ctx, ritual, live, d, c: numbered(d.content, ctx.behaviors, d.running && !recap), act: r.act, boxes, nameOf, recap, lead: d.lead && !recap, running: d.running && !recap };
  // Words that would not save, on a screen whose box has gone.
  const lost = recap ? [] : Object.keys(boxes.texts).filter((at) => boxes.states[at] === 'error' && (d.shown.includes(Number(at)) || d.at !== Number(at)));
  const View = d.step === 'still_true' ? StillTrue : d.step === 'situations' ? Situations : Rounds;
  return (
    <div className="sg" aria-busy={r.busy} ref={root}>
      {!recap && !d.running && <p className="meta">The session has ended. This stays here to read.</p>}
      {recap ? <Recap {...p} View={View} /> : !d.made ? <Setup {...p} /> : <View {...p} />}
      {r.err && <p className="meta sg-warn" role="alert">{r.err}</p>}
      {lost.map((at) => (
        <div key={at} className="sg-box">
          <label className="fl" htmlFor={`sg-lost-${at}`} role="alert">These words didn’t save. Copy them if you want to keep them.</label>
          <textarea id={`sg-lost-${at}`} className="field" rows={3} readOnly value={boxes.texts[at]} />
        </div>
      ))}
    </div>
  );
}

/** Every screen the room has seen, one after another. */
function Recap({ View, ...p }) {
  const { d, c } = p;
  if (!d.shown.length) return <p className="quiet">Nothing was shown to the room.</p>;
  if (d.step === 'still_true') return <View {...p} />;
  return [...d.shown].sort((a, b) => a - b).filter((at) => (d.step === 'rounds' ? at < c.cuts.length : at < c.situations.length))
    .map((at) => <View key={at} {...p} d={{ ...d, at, box: null }} />);
}

/* ------------------------------------------------------------- before */

function Setup({ ctx, ritual, d, c, act, lead, running }) {
  const [own, setOwn] = useState(null);
  const list = own ?? c.situations;
  const n = c.cuts.length;
  const save = () => act('sg_setup', { p_situations: cleanGroups({ situations: own }).situations ?? [] }).then((ok) => { if (ok) setOwn(null); });
  const summary = d.step === 'rounds'
    ? (c.items.length ? `${pl(c.items.length, c.items[0].number ? ctx.term.one : 'thing', c.items[0].number ? ctx.term.many : 'things')} ${c.items.length === 1 ? 'makes' : 'make'} ${pl(n, 'round')}, about ${n * 10} minutes.` : 'There is nothing to talk about yet.')
    : d.step === 'situations' ? `${pl(c.situations.length, 'situation')}, about ${c.situations.length * 20} minutes.`
      : `${pl(c.items.length, ctx.term.one, ctx.term.many)} to look at.`;
  if (!running) return <p className="quiet">This wasn’t started.</p>;
  if (!lead) return <p className="quiet" role="status">{d.step === 'still_true' ? 'Waiting for whoever leads to start.' : 'Waiting for whoever leads to make the groups.'}</p>;
  return (
    <>
      <p>{summary}</p>
      {d.step === 'situations' && (
        <details className="sg-edit">
          <summary>Edit the situations</summary>
          <SituationRows ctx={ctx} ritualId={ritual?.id} id="sg-sit" list={list} onChange={setOwn} />
          {own && <button type="button" className="btn small" data-then="home" onClick={save}>Save the situations</button>}
        </details>
      )}
      <p><button type="button" className="btn" data-then="home" data-home="" disabled={!!own} onClick={() => act('sg_make')}>{d.step === 'still_true' ? 'Start' : 'Make groups'}</button></p>
      {d.step !== 'still_true' && <p className="meta">Groups come from the people marked here. Someone who joins later goes to the smallest group.</p>}
    </>
  );
}

/* ------------------------------------------------------------- shared */

function YourGroup({ d, nameOf }) {
  if (!d.grp) return <p className="meta">You aren’t in a group.</p>;
  const mine = d.groups.find((g) => g.g === d.grp);
  return <p className="meta"><b>Your group:</b> {(mine?.people ?? []).map(nameOf).join(', ')}.</p>;
}

/** Whoever leads: every group, moving one person, shuffling before the first answer. */
function Groups({ d, act, nameOf }) {
  const move = (ids, g) => ids.forEach((u) => { if (!g.people.includes(u)) act('sg_move', { p_user: u, p_grp: g.g }); });
  return (
    <details className="sg-edit">
      <summary>Groups ({d.groups.length})</summary>
      {d.groups.map((g, i) => (
        <div key={g.g} className="sg-group" {...dropOn((ids) => move(ids, g), d.groups.length > 1)}>
          <b>Group {g.g}</b>
          <ul className="plainlist">
            {g.people.map((u) => (
              <li key={u} className={d.groups.length > 1 ? 'sg-row wb-drag' : 'sg-row'} {...dragOf([u], d.groups.length > 1)}>
                <span className="sg-grow">{nameOf(u)}</span>
                {d.groups.length > 1 && (
                  <select className="field inline" value={g.g} aria-label={`Group for ${nameOf(u)}`} onChange={(e) => act('sg_move', { p_user: u, p_grp: Number(e.target.value) })}>
                    {d.groups.map((x) => <option key={x.g} value={x.g}>Group {x.g}</option>)}
                  </select>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {!d.answered && <button type="button" className="btn ghost small" onClick={() => act('sg_make')}>Shuffle</button>}
    </details>
  );
}

/** One box a group: anyone in it types, the last save wins, and it never changes under your cursor. */
function GroupBox({ d, boxes, nameOf, label, id }) {
  const at = d.at;
  const box = d.box?.at === at ? d.box : null;
  const text = boxes.texts[at] ?? null;
  return (
    <>
      <label className="fl" htmlFor={id}>{label}</label>
      <Grow id={id} className="field" maxLength={4000} value={text ?? box?.body ?? ''} onChange={(e) => boxes.type(at, e.target.value)} onBlur={() => boxes.done(at)} />
      <SaveLine state={boxes.states[at] ?? ''} retry={() => boxes.flush(at)} who={text === null && box?.by ? `Last typed by ${nameOf(box.by)}.` : ''} />
    </>
  );
}

/** The bar whoever leads moves everyone with; everyone else marks their group ready. */
function Move({ d, act, lead, running, last, nextWord = 'Next round', after = null }) {
  if (!running) return null;
  const shown = d.shown.includes(d.at);
  const ready = !!d.box?.ready;
  return (
    <div className="sg-act">
      <span className="sg-grow" role="status">{shown ? after : d.count > 0 ? `${d.ready} of ${pl(d.count, 'group')} ${d.ready === 1 ? 'is' : 'are'} ready` : ''}</span>
      {!shown && d.grp && <button type="button" className="btn ghost small" aria-pressed={ready} onClick={() => act('sg_write', readyArgs(d.at), { at: d.at })}>{ready ? '✓ Ready' : 'Ready'}</button>}
      {lead && d.at > 0 && <button type="button" className="btn ghost small" data-back="" onClick={() => act('sg_step', { p_at: d.at - 1 })}>Back</button>}
      {lead && !shown && <button type="button" className="btn small" onClick={() => act('sg_show', {}, { at: d.at })}>Show the room</button>}
      {lead && !last && <button type="button" className={`btn small${shown ? '' : ' ghost'}`} data-next="" onClick={() => act('sg_step', { p_at: d.at + 1 })}>{nextWord}</button>}
    </div>
  );
}

const Bar = ({ n, max, word, second }) => (
  <span className="sg-bar"><i aria-hidden="true" className={second ? 'two' : ''} style={{ width: `${(n / Math.max(1, max)) * 6}em` }} />{n} {word}</span>
);

/* ------------------------------------------------------ a few at a time */

function Rounds(p) {
  const { d, c, act, lead, running, recap, nameOf, boxes } = p;
  const list = roundOf(c, d.at);
  const shown = d.shown.includes(d.at);
  const res = d.results[d.at];
  const values = [...new Set(list.map((x) => x.value).filter(Boolean))];
  const my = (slot) => d.mine.find((m) => m.round === d.at && m.slot === slot)?.key;
  const max = Math.max(1, ...Object.values(res?.first ?? {}), ...Object.values(res?.second ?? {}));
  const [first, second] = c.marks;
  const none = shown && !res?.first && !res?.second;
  return (
    <>
      <div className="sg-row"><h3 className="sg-grow" tabIndex={-1} data-home="">Round {d.at + 1} of {c.cuts.length}</h3>
        {!recap && <span className="sg-tag">{shown ? 'Everyone together, 5 min' : 'In your group, 5 min'}</span>}</div>
      <p>{values.length > 0 && <><b>{values.join(' and ')}.</b> </>}{shown ? !recap && 'What do you notice? Ask one or two groups to say why.' : c.question}</p>
      {!shown && <YourGroup d={d} nameOf={nameOf} />}
      {none && <p className="meta">{d.small ? 'No one marked, so no counts show.' : 'Fewer than three people answered, so no counts show.'}</p>}
      <ul className="sg-list">
        {list.map((x) => (
          <li key={x.key}>
            <div className="sg-grow"><b>{x.title}</b>{x.body && <span className="meta sg-body">{x.body}</span>}</div>
            {shown ? (
              <div className="sg-res">
                {res?.first && <Bar n={res.first[x.key] ?? 0} max={max} word={first.toLowerCase()} />}
                {res?.second && <Bar n={res.second[x.key] ?? 0} max={max} word={second.toLowerCase()} second />}
              </div>
            ) : running && (
              <div className="sg-marks">
                {['first', 'second'].map((m, i) => (
                  <button key={m} type="button" className="pill small" aria-pressed={my(i) === x.key} aria-label={`${c.marks[i]}: ${x.title}`}
                    onClick={() => act('sg_mark', roundMark(d.at, x.key, m), { at: d.at })}>{c.marks[i]}</button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
      {!shown && running && <p className="meta">Your marks are private. {d.small ? SMALL_NOTE : 'The room sees only totals, and only when three or more people marked.'}</p>}
      {shown ? res?.words?.length > 0 && (
        <div className="sg-box">
          <p className="meta">What groups said: {c.follow || `about the ${second.toLowerCase()}`}</p>
          <ul>{res.words.map((w, i) => <li key={i} className="sg-words">{w}</li>)}</ul>
        </div>
      ) : running && d.grp && (
        <>
          <p className="meta">When the room is shown, everyone sees what you write, without your group’s number or names.</p>
          <GroupBox key={d.at} id="sg-why" d={d} boxes={boxes} nameOf={nameOf} label={`${c.follow || 'What your group says'} One person can type for the group.`} />
        </>
      )}
      {!recap && <Move {...p} last={d.at >= c.cuts.length - 1} />}
      {lead && running && <Groups {...p} />}
    </>
  );
}

/* ------------------------------------------------------ real situations */

function Situations(p) {
  const { ctx, d, c, act, lead, running, recap, nameOf, boxes } = p;
  const s = c.situations[d.at];
  const shown = d.shown.includes(d.at);
  const res = d.results[d.at];
  const picks = d.box?.at === d.at ? d.box.picks : [];
  const [example, setExample] = useState(null);
  const toast = useToast();
  const title = (k) => c.items.find((x) => x.key === k)?.title;
  const counts = c.items.map((x) => ({ x, n: (res?.groups ?? []).filter((g) => g.picks.includes(x.key)).length })).filter((y) => y.n).sort((a, b) => b.n - a.n);
  const stories = ctx.behaviors?.some((b) => !b.archived);
  const save = (g) => {
    // The story's words carry no number.
    const used = g.picks.map((k) => c.items.find((x) => x.key === k)?.name).filter(Boolean);
    const first = ctx.behaviors.find((b) => b.id === g.picks.find((k) => ctx.behaviors.some((x) => x.id === k)));
    setExample({ behaviorId: first?.id, body: `${s.title}. ${g.body}${used.length > 1 ? `\n\nAlso used: ${used.slice(1).join(', ')}.` : ''}` });
  };
  return (
    <>
      <div className="sg-row"><h3 className="sg-grow" tabIndex={-1} data-home="">{s.title}</h3>
        {!recap && <span className="sg-tag">Situation {d.at + 1} of {c.situations.length} · {shown ? 'together, 8 min' : 'in your group, 12 min'}</span>}</div>
      <p className="sg-text">{s.text}</p>
      {shown ? (
        <>
          {counts.length > 0 && <>
            <h4>{c.items[0]?.number ? `${ctx.term.Many} the groups used` : 'What the groups picked'}</h4>
            <ul className="sg-list">{counts.map(({ x, n }) => <li key={x.key}><span className="sg-grow">{x.title}</span><div className="sg-res"><Bar n={n} max={counts[0].n} word={n === 1 ? 'group' : 'groups'} /></div></li>)}</ul>
          </>}
          <h4>What we’d do</h4>
          {res?.groups?.length ? (
            <ul className="sg-cards">
              {res.groups.map((g, i) => (
                <li key={g.g}>
                  <p className="sg-words">{g.body || <span className="quiet">Nothing written.</span>}</p>
                  <span className="meta">Group {i + 1}{g.picks.length ? ` · ${g.picks.map(title).filter(Boolean).join(', ')}` : ''}</span>
                  {stories && g.body && <button type="button" className="xlink" onClick={() => save(g)}>Save as an example<span className="srword"> from group {i + 1}</span></button>}
                </li>
              ))}
            </ul>
          ) : <p className="quiet">No group wrote anything.</p>}
          {!recap && <p className="meta">Save as an example opens a story for you to check and post. Nothing posts by itself.</p>}
        </>
      ) : running && (
        <>
          <YourGroup d={d} nameOf={nameOf} />
          {d.grp ? <>
            <p className="meta">When the room is shown, everyone sees what you pick and write, as Group 1, Group 2 and so on.</p>
            <p className="fl" id="sg-help">{c.question || 'What helps here?'}</p>
            <div className="sg-chips" role="group" aria-labelledby="sg-help">
              {byNumber(c.items).map((x) => (
                <button key={x.key} type="button" className="pill small" aria-pressed={picks.includes(x.key)}
                  onClick={() => act('sg_write', pick(d.at, x.key), { at: d.at })}>{x.title}</button>
              ))}
            </div>
            <GroupBox key={d.at} id="sg-do" d={d} boxes={boxes} nameOf={nameOf} label={c.follow || 'What would you do?'} />
          </> : <p>{c.question} {c.follow}</p>}
        </>
      )}
      {!recap && <Move {...p} last={d.at >= c.situations.length - 1} nextWord="Next situation" />}
      {lead && running && <Groups {...p} />}
      {example && <Suspense fallback={<Loading />}><PostForm ctx={ctx} kind="story" seed={example} toast={toast} onClose={() => setExample(null)} onDone={() => setExample(null)} /></Suspense>}
    </>
  );
}

/* ------------------------------------------------------------ still true */

const CHOICES = [['keep', 'Keep'], ['reword', 'Reword'], ['retire', 'Retire']];

/** What the viewer may already see about each: a year of practice and thanks, and the survey score where Survey opens to them. */
function useRecord(ctx) {
  const [pulse, setPulse] = useState([]);
  useEffect(() => { ctx.ensure?.('activity'); }, []);
  useEffect(() => { surveyScores(ctx, getPulse).then(setPulse); }, [ctx.org.id, ctx.canLead]);
  const since = Date.now() - 365 * 86400000;
  const recs = (ctx.activity?.recognitions ?? []).filter((x) => x.behavior_id && !x.is_draft && !x.archived && +new Date(x.created_at) >= since);
  const runs = [...(ctx.activity?.iterations ?? []), ...itemPractice(ctx.items, ctx.people)].filter((x) => !x.is_draft);
  const weeks = practicedByBehavior([...runs, ...recognitionPractice(recs, ctx.people)], ctx.behaviors, sessionRitualId(ctx.rituals), null, 52, new Date());
  return (id) => {
    return [
      ctx.activity ? `practiced or recognized in ${pl(weeks[id]?.count ?? 0, 'week')} of the last 52` : '',
      ctx.activity ? `${pl(recs.filter((x) => x.behavior_id === id).length, 'recognition')}` : '',
      surveyWord(ctx, pulse, id)
    ].filter(Boolean).join(' · ');
  };
}

function StillTrue({ ctx, d, c, act, lead, running, recap, live }) {
  const record = useRecord(ctx);
  const toast = useToast();
  const [done, setDone] = useState('');
  const shown = d.shown.includes(0);
  const mine = (i) => d.mine.find((m) => m.round === i)?.key;
  const current = (id) => ctx.behaviors.find((b) => b.id === id && !b.archived);
  const propose = (id) => window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind: 'behavior', id, action: 'propose' } }));
  // The question takes focus; it goes back to the button that asked.
  const ask = async (question) => {
    const from = document.activeElement;
    const yes = await confirmAction(question);
    await new Promise((r) => setTimeout(r, 0));
    from?.focus();
    return yes;
  };
  const retire = async (x) => {
    const row = document.activeElement?.closest('li');
    if (!(await ask({ title: `Archive “${x.title}”?`, body: 'It comes off the current list. Name’s Archived list can restore it.', action: 'Archive' }))) return;
    try {
      await updateBehavior(x.key, { archived: true }); toast('Archived.'); await ctx.reload?.();
      // The Archive button has gone by now; stay on the same one.
      setTimeout(() => { if (document.activeElement === document.body) row?.querySelector('button')?.focus(); }, 0);
    }
    catch (e) { toast(e.message); }
  };
  // In a Culture review (its items say their kind), words and suggestions go to the review, unsigned (R11.27).
  const itId = live?.it?.id ?? null;
  const review = !!itId && c.items.some((x) => x.kind);
  const [own, setOwn] = useState({});
  const [idea, setIdea] = useState('');
  useEffect(() => { if (review && !recap) boardCall('review_view', { p_iteration: itId }).then((r) => setOwn(r.marks ?? {})).catch(() => {}); }, [itId, review]);
  const write = (key, patch) => setOwn((cur) => ({ ...cur, [key]: { ...cur[key], ...patch } }));
  const saveWords = (key, mark) => boardCall('review_mark', { p_iteration: itId, p_target: key, p_mark: mark, p_words: own[key]?.words ?? null, p_comment: own[key]?.comment ?? null, p_name: own[key]?.name ?? null }).catch((e) => toast(e.message));
  const suggest = async () => {
    if (!idea.trim()) return;
    try { await boardCall('review_suggest', { p_iteration: itId, p_kind: 'behavior', p_value: null, p_name: null, p_body: idea.trim() }); setIdea(''); toast('Thank you. It’s in.'); }
    catch (e) { toast(e.message); }
  };
  // A suggestion typed and not sent goes in when this leaves the screen.
  const unsent = useRef('');
  unsent.current = idea;
  useEffect(() => () => {
    if (itId && unsent.current.trim()) boardCall('review_suggest', { p_iteration: itId, p_kind: 'behavior', p_value: null, p_name: null, p_body: unsent.current.trim() }).catch(() => {});
  }, [itId]);
  const bring = async () => {
    if (!(await ask({ title: 'Start a new board?', body: 'It gets a card for each one you kept or will reword. The board open in Refine now closes and stays readable.', action: 'Start it', danger: false }))) return;
    const n = await act('sg_to_board');
    if (n) setDone(`A new board in Refine has ${pl(n, 'card')}.`);
  };
  const groups = [...new Set(c.items.map((x) => x.value ?? ''))];
  const kept = c.items.some((x) => ['keep', 'reword'].includes(d.settled[x.key]));
  return (
    <>
      <h3 className="srword" tabIndex={-1} data-home="">{shown ? 'The room is shown' : 'Mark each one'}</h3>
      {!shown && running && <p className="meta">Mark each one quietly. {d.small ? SMALL_NOTE : 'The room sees only totals, and only when three or more people marked it.'}{review ? ' Anything you leave unmarked counts as Keep.' : ''}</p>}
      {groups.map((v) => (
        <React.Fragment key={v || 'none'}>
          {v && <h4 className="partlabel">{v}</h4>}
          <ul className="sg-list">
            {c.items.map((x, i) => (x.value ?? '') !== v ? null : (
              <li key={x.key}>
                <div className="sg-grow">
                  <b>{x.title}</b>
                  <span className="sg-body">{x.body}</span>
                  {x.kind !== 'value' && <span className="meta sg-body">{record(x.key)}</span>}
                  {shown && <span className="meta sg-body">{d.results[x.key]
                    ? CHOICES.map(([k, w]) => `${d.results[x.key][k] ?? 0} ${w.toLowerCase()}`).join(' · ')
                    : d.small ? 'No one marked, so no counts show.' : 'Fewer than three people answered, so no counts show.'}</span>}
                </div>
                {!shown && running && (
                  <div className="sg-marks" role="group" aria-label={`Your mark for ${x.title}`}>
                    {CHOICES.map(([k, w]) => <button key={k} type="button" className="pill small" aria-pressed={mine(i) === k} onClick={() => act('sg_mark', stillMark(i, x.key, k))}>{w}</button>)}
                  </div>
                )}
                {shown && (lead ? (
                  <div className="sg-marks" role="group" aria-label={`Settle ${x.title}`}>
                    {CHOICES.map(([k, w]) => <button key={k} type="button" className="pill small" aria-pressed={d.settled[x.key] === k} onClick={() => act('sg_settle', settle(x.key, k))}>{w}</button>)}
                  </div>
                ) : <span className="sg-tag">{CHOICES.find(([k]) => k === d.settled[x.key])?.[1] ?? 'Not settled'}</span>)}
                {review && !shown && running && ['reword', 'retire'].includes(mine(i)) && (
                  <div className="sg-words">
                    {mine(i) === 'reword' && (
                      <label><span className="fl">What would you call it?</span>
                        <Grow oneLine className="field" maxLength={x.kind === 'value' ? 80 : 200} value={own[x.key]?.name ?? x.name ?? ''} onChange={(e) => write(x.key, { name: e.target.value })} onBlur={() => saveWords(x.key, mine(i))} />
                      </label>
                    )}
                    {mine(i) === 'reword' && (
                      <label><span className="fl">How would you say it?</span>
                        <Grow id={`sg-words-${x.key}`} className="field" value={own[x.key]?.words ?? x.body ?? ''} onChange={(e) => write(x.key, { words: e.target.value })} onBlur={() => saveWords(x.key, mine(i))} />
                      </label>
                    )}
                    {mine(i) === 'reword' && (
                      <AskWording ctx={ctx} about={x.title} now={x.body} onUse={(t) => { write(x.key, { words: t }); focusBox(`sg-words-${x.key}`); }}
                        ask={{ iteration_id: itId, phase: 'answer', key: x.key, name: own[x.key]?.name ?? x.name, typed: own[x.key]?.words && own[x.key].words !== x.body ? own[x.key].words : '' }} />
                    )}
                    <label><span className="fl">Comment (optional)</span>
                      <Grow className="field" value={own[x.key]?.comment ?? ''} onChange={(e) => write(x.key, { comment: e.target.value })} onBlur={() => saveWords(x.key, mine(i))} />
                    </label>
                  </div>
                )}
                {!review && shown && !recap && current(x.key) && d.settled[x.key] === 'reword' && <button type="button" className="btn ghost small" onClick={() => propose(x.key)}>Propose new wording<span className="srword"> for {x.title}</span></button>}
                {!review && shown && !recap && d.settled[x.key] === 'retire' && (current(x.key)
                  ? (ctx.canEdit ? <button type="button" className="btn ghost small" onClick={() => retire(x)}>Archive<span className="srword"> {x.title}</span></button> : <span className="meta">A champion or admin can archive it.</span>)
                  : <span className="meta">Archived.</span>)}
              </li>
            ))}
          </ul>
        </React.Fragment>
      ))}
      {review && !recap && running && (
        <div className="sg-words">
          <label className="fl" htmlFor="sg-missing">What’s missing? Suggestions show without names.</label>
          <Grow id="sg-missing" className="field" value={idea} onChange={(e) => setIdea(e.target.value)} onEnter={suggest} />
          <button type="button" className="btn ghost small" disabled={!idea.trim()} onClick={suggest}>Suggest it</button>
          <AskWording ctx={ctx} about="what’s missing" onUse={(t) => { setIdea(t); focusBox('sg-missing'); }}
            ask={{ iteration_id: itId, phase: 'answer', key: 'new:behavior', typed: idea }} />
        </div>
      )}
      {review && shown && !recap && ctx.canEdit && (
        <div className="btnrow"><button type="button" className="btn small" onClick={() => openReview('settle', itId)}>Settle the wording</button></div>
      )}
      {lead && running && (
        <div className="sg-act">
          <span className="sg-grow" role="status">{done}</span>
          {!shown && <button type="button" className="btn small" data-then="home" onClick={() => act('sg_show', {}, { at: d.at })}>Show the room</button>}
          {!review && shown && ctx.canLead && (ctx.systems ?? []).some((s) => s.seeded_from === 'culture_refine' && !s.archived) &&
            <button type="button" className="btn ghost small" disabled={!kept} onClick={bring}>Bring what we have to a new board</button>}
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------ keep it going */

function KeepGoing({ ctx, live }) {
  const it = live?.it;
  const toast = useToast();
  const active = ctx.behaviors.filter((b) => !b.archived && !b.is_draft);
  const final = active.filter((b) => !b.is_example);
  const [hard, setHard] = useState([]);
  useEffect(() => { if (it?.id) boardCall('sg_hardest', { p_iteration: it.id }).then((h) => setHard(h ?? [])).catch(() => {}); }, [it?.id]);
  const rank = (b) => { const i = hard.indexOf(b.id); return i < 0 ? hard.length : i; };
  const list = (final.length ? final : active).slice().sort((a, b) => a.number - b.number);
  const hardFirst = list.slice().sort((a, b) => rank(a) - rank(b) || a.number - b.number);
  const [pick, setPick] = useState('');
  const [what, setWhat] = useState('');
  const [day, setDay] = useState('');
  const [open, setOpen] = useState(false);
  const [added, setAdded] = useState(false);
  const [week, setWeek] = useState('');
  if (!list.length) return <p className="quiet">There are no {ctx.term.many} yet.</p>;
  const mine = pick || list[0].id;
  const first = week || hardFirst[0].id;
  const start = async () => {
    try { await setWeeklyBehavior(ctx.org.id, first); toast(`${ctx.term.One} of the week set.`); await ctx.refreshOrgs?.(); await ctx.reload?.(); }
    catch (e) { toast(e.message); }
  };
  return (
    <div className="sg">
      <p>Each person picks one {ctx.term.one} to practice, and a day to start.</p>
      <div className="sg-box">
        <label className="fl" htmlFor="keep-b">My {ctx.term.one}</label>
        <SearchPick id="keep-b" value={mine} onChange={setPick} label={`My ${ctx.term.one}`} items={list.map((b) => ({ id: b.id, name: `${b.number}. ${b.title}` }))} />
        <label className="fl" htmlFor="keep-w">What I’ll do</label>
        <Grow oneLine id="keep-w" className="field" maxLength={200} placeholder="Every Monday, I’ll…" value={what} onChange={(e) => setWhat(e.target.value)} />
        <label className="fl" htmlFor="keep-d">The day I start</label>
        <input id="keep-d" type="date" className="field" value={day} onChange={(e) => setDay(e.target.value)} />
        <p><button type="button" className="btn small" disabled={!what.trim() || !day} onClick={() => setOpen(true)}>Add it to my action items</button> {added && <span className="sg-tag" role="status">Added to your action items</span>}</p>
      </div>
      {ctx.canEdit && (
        <div className="sg-box">
          <label className="fl" htmlFor="keep-week">{ctx.term.One} of the week, to start with</label>
          <SearchPick id="keep-week" value={first} onChange={setWeek} label={`${ctx.term.One} of the week, to start with`}
            items={hardFirst.map((b) => ({ id: b.id, name: `${b.number}. ${b.title}`, note: hard.includes(b.id) ? 'marked hardest' : null }))} />
          <p className="meta">The ones marked hardest come first.</p>
          <p><button type="button" className="btn ghost small" onClick={start}>Start with this one</button> {ctx.org.weekly_behavior_id === first && <span className="sg-tag">This week’s</span>}</p>
        </div>
      )}
      {open && <ItemDialog ctx={ctx} seed={{ kind: 'commitment', owner_id: ctx.userId, title: what.trim(), due_on: day, behavior_ids: [mine], source_iteration_id: it?.id ?? null }}
        onClose={() => setOpen(false)} onSaved={(x) => { if (x) { setAdded(true); setOpen(false); ctx.refreshItems?.(); } }} />}
    </div>
  );
}
