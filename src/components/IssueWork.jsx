import React, { useEffect, useRef, useState } from 'react';
import { useSessionRun } from '../lib/sessionRun.js';
import { isOpen, labelsFor, ISSUE_TYPE } from '../lib/itemCore.js';
import { issueWork, saveItem } from '../lib/api.js';
import { CloseOptions, closeOptionsError } from './CloseOptions.jsx';
import { Proposals } from './Proposals.jsx';
import { useSharedRecord } from './RecordShell.jsx';
import Section from './Section.jsx';
import { Rich } from './RichText.jsx';
import { confirmAction, showToast } from './ui.jsx';

/**
 * One issue at a time, through five steps (R11.1). Any step but the last can be
 * skipped. The steps are kept on the issue, so it opens where it stopped, in the
 * next session or on its own page.
 */
const STEPS = [['how_to', 'How to'], ['clarify', 'Clarify'], ['root', 'Root cause'], ['propose', 'Propose'], ['solve', 'Solve']];
const nameOf = (ctx, id) => (ctx.people ?? []).find((p) => p.user_id === id)?.display_name ?? 'Someone';
const stepName = (k) => STEPS.find(([x]) => x === k)?.[1];

/** Its owner, whoever raised it, an admin or champion; and a leader while it is on their session's list. */
const canWork = (ctx, i, run) => ctx.canEdit || i.owner_id === ctx.userId || i.created_by === ctx.userId || !!(run?.lead && ctx.canLead && run.picks.includes(i.id));

/** A box that saves when you leave it, or when the step moves on without you. */
function SaveText({ id, label, value, onSave, rows = 3, placeholder, line = false }) {
  const [text, setText] = useState(value ?? '');
  const at = useRef({ text: value ?? '', saved: value ?? '', in: false });
  const save = useRef(onSave);
  save.current = onSave;
  useEffect(() => { if (!at.current.in) { setText(value ?? ''); at.current.text = at.current.saved = value ?? ''; } }, [value]);
  const put = () => { const t = at.current.text; if (t !== at.current.saved) { at.current.saved = t; save.current(t); } };
  useEffect(() => () => put(), []);
  const Box = line ? 'input' : 'textarea';
  return (
    <>
      <label className="fl" htmlFor={id}>{label}</label>
      <Box id={id} className="field" {...(line ? { type: 'text' } : { rows })} value={text} placeholder={placeholder}
        onFocus={() => { at.current.in = true; }} onChange={(e) => { at.current.text = e.target.value; setText(e.target.value); }}
        onBlur={() => { at.current.in = false; put(); }} />
    </>
  );
}

/** Questions and answers on an issue: anyone asks, anyone who knows answers. */
function Questions({ ctx, item, act, may, ask, setAsk }) {
  const [answering, setAnswering] = useState(null);   // { id, text }
  const qs = item.work?.questions ?? [];
  const send = async () => { const q = ask.trim(); if (q && await act('ask', { q })) setAsk(''); };
  const answer = async () => { if (await act('answer', { id: answering.id, a: answering.text })) setAnswering(null); };
  return (
    <div className="stepqs">
      {qs.length > 0 && (
        <ul>
          {qs.map((q) => (
            <li key={q.id}>
              <div className="stepq"><b>{q.q}</b> <span className="meta">{nameOf(ctx, q.by)}</span>
                {(may || q.by === ctx.userId) && <button type="button" className="linkbtn2" aria-label={`Take off: ${q.q}`} title="Take it off" onClick={() => act('unask', { id: q.id })}>✕</button>}
              </div>
              {answering?.id === q.id ? (
                <div className="stepanswer">
                  <textarea rows={2} className="field" autoFocus aria-label={`Your answer to: ${q.q}`} value={answering.text} onChange={(e) => setAnswering({ ...answering, text: e.target.value })} />
                  <div className="btnrow"><button type="button" className="btn small" onClick={answer}>Save</button><button type="button" className="btn ghost small" onClick={() => setAnswering(null)}>Cancel</button></div>
                </div>
              ) : q.a ? (
                <div className="stepa">{q.a} <span className="meta">{nameOf(ctx, q.a_by)}</span>
                  {(may || [q.a_by, q.by].includes(ctx.userId)) && <button type="button" className="xlink" onClick={() => setAnswering({ id: q.id, text: q.a })}>Edit</button>}</div>
              ) : <button type="button" className="xlink" onClick={() => setAnswering({ id: q.id, text: '' })}>Answer</button>}
            </li>
          ))}
        </ul>
      )}
      <div className="inlineform">
        <input type="text" className="field" value={ask} aria-label="Ask a question" placeholder="Ask a question" onChange={(e) => setAsk(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} />
        <button type="button" className="btn small" disabled={!ask.trim()} onClick={send}>Ask</button>
      </div>
    </div>
  );
}

/** Propose: say one now, or ask people to add theirs by a date. Votes, concerns and choosing work as they do everywhere. */
function ProposeStep({ ctx, item, page, live }) {
  const openIt = (as) => window.dispatchEvent(new CustomEvent('cp-propose-open', { detail: { kind: 'item', id: item.id, as } }));
  return (
    <>
      <p className="steplead">What could solve it? Put up as many as you have. Talk them through now, or ask people to weigh in by a date.</p>
      <div className="btnrow">
        <button type="button" className="btn small" onClick={() => openIt('solution')}>+ Propose</button>
        <button type="button" className="btn ghost small" onClick={() => openIt()}>Ask people by a date</button>
      </div>
      {!page && <Embedded ctx={ctx} item={item} live={live} />}
    </>
  );
}
function Embedded({ ctx, item, live }) {
  const [rec, reload] = useSharedRecord('item', item.id);
  // Other people's proposals and votes come in while you talk.
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => { if (!document.hidden && !document.querySelector('.stepbody textarea:focus, .stepbody input:focus')) reload(); }, 8000);
    return () => clearInterval(t);
  }, [live, item.id]);
  return rec ? <Proposals ctx={ctx} rec={rec} reload={reload} bare onChosen={() => ctx.refreshItems?.()} /> : null;
}

/** Solve: a decision, an action item, or both; or drop it. */
function SolveStep({ ctx, item, act, may, run }) {
  const labels = labelsFor(ctx.org);
  const on = (ctx.items ?? []).filter((x) => x.parent_id === item.id && ['decision', 'commitment'].includes(x.kind) && !x.archived);
  const [d, setD] = useState({ on: !on.length, title: '' });
  const [a, setA] = useState({ on: false, title: '', owner: item.owner_id ?? ctx.userId, due: '' });
  const [bs, setBs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!may) return <p className="quiet">{nameOf(ctx, item.owner_id)} or whoever leads the session closes it, with what was decided.</p>;
  const solve = async () => {
    const miss = closeOptionsError(ctx, d, a);
    if (miss) return setErr(miss);
    if (!d.on && !a.on && !on.length) return setErr(`Add a ${labels.decision.one.toLowerCase()} or ${labels.commitment.one.toLowerCase()}, or drop it.`);
    setErr(''); setBusy(true);
    try {
      const from = run ? await run.ensure() : null;
      const save = async (x) => {
        // Between two people, both see what came of it.
        const other = [item.owner_id, item.created_by, item.requested_by, run?.pair].find((u) => u && u !== x.owner_id && u !== ctx.userId) ?? null;
        const level = run?.oneToOne ? 'person' : item.level ?? 'org';
        const made = await saveItem(ctx.org.id, { level, team_id: level === 'person' ? null : item.team_id ?? null, parent_id: item.id, state: 'open', behavior_ids: bs,
          ...(from ? { source_iteration_id: from } : {}), ...(level === 'person' ? { requested_by: other } : {}), ...x });
        run?.added(made);
      };
      if (d.on) await save({ kind: 'decision', title: d.title.trim(), owner_id: ctx.userId, check_on: d.check || null, value_ids: d.values ?? [] });
      if (a.on) await save({ kind: 'commitment', title: a.title.trim(), owner_id: a.owner, due_on: a.due });
      const done = await act('close', { state: 'solved' });
      if (done && !run) window.dispatchEvent(new CustomEvent('cp-next', { detail: { item: done } }));
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const drop = async () => {
    if (await confirmAction({ title: `Drop "${item.title}"?`, body: `It closes with nothing decided. You can reopen it from ${labels.issue.many}.`, action: 'Drop it', danger: false })) act('close', { state: 'dropped' });
  };
  return (
    <>
      <p className="steplead">End with a {labels.decision.one.toLowerCase()}, an owner and a date, or drop it.</p>
      {on.length > 0 && <ul className="plainlist">{on.map((x) => <li key={x.id}><span className={`kindtag k-${x.kind}`}>{labels[x.kind].one}</span> {x.title}</li>)}</ul>}
      <CloseOptions ctx={ctx} keepOwner={item.level === 'private'} d={d} setD={setD} a={a} setA={setA} b={bs} setB={setBs} idPrefix={`st-${item.id}`} />
      {err && <p className="err" role="alert">{err}</p>}
      <div className="btnrow">
        <button type="button" className="btn small" disabled={busy} onClick={solve}>{busy ? 'Saving…' : 'Solve it'}</button>
        <button type="button" className="btn ghost small" disabled={busy} onClick={drop}>Drop it</button>
      </div>
    </>
  );
}

/** What was worked out on an issue, to read: its root cause, and the questions with their answers. */
function WorkedOut({ item }) {
  const w = item.work ?? {};
  if (!w.root_cause && !w.questions?.length) return null;
  return (
    <div className="workedout">
      {w.root_cause && <><div className="shelllabel">Root cause</div><p>{w.root_cause}</p></>}
      {w.questions?.length > 0 && <><div className="shelllabel">Questions</div>
        <ul className="plainlist">{w.questions.map((q) => <li key={q.id}><b>{q.q}</b>{q.a ? <> {q.a}</> : <span className="meta"> No answer.</span>}</li>)}</ul></>}
    </div>
  );
}

/**
 * The steps bar and the step it's on. `at` null shows the bar alone. `move`
 * false: someone else moves the steps (a live session's facilitator).
 */
function IssueSteps({ ctx, item: given, at, onStep, move = true, page = false, onChanged = null, after = null }) {
  const run = useSessionRun();
  // What a save returned, until the lists catch up.
  const [mine, setMine] = useState(null);
  const [ask, setAsk] = useState('');
  useEffect(() => { setMine(null); }, [given]);
  const item = mine ?? given;
  const w = item.work ?? {};
  const skipped = w.skipped ?? [];
  const labels = labelsFor(ctx.org);
  const may = canWork(ctx, item, run);
  const owner = nameOf(ctx, item.owner_id);
  const act = async (what, data) => {
    try { const r = await issueWork(item.id, what, data); setMine(r); onChanged?.(r); ctx.refreshItems?.(); return r; }
    catch (e) { showToast(e.message); return null; }
  };
  const n = STEPS.findIndex(([k]) => k === at);
  const go = (k) => { if (may && skipped.includes(k)) act('skip', { step: k, on: false }); onStep(k); };
  const skip = () => { if (may) act('skip', { step: at, on: true }); onStep(STEPS[n + 1][0]); };
  const filled = { how_to: !!item.body || /^(how|i wish)\b/i.test(item.title), clarify: !!w.questions?.length, root: !!w.root_cause };

  if (!isOpen(item)) {
    const made = (ctx.items ?? []).filter((x) => x.parent_id === item.id && ['decision', 'commitment'].includes(x.kind) && !x.archived);
    return (
      <div className="stepdone" role="status">
        <b>{item.state === 'dropped' ? 'Dropped' : 'Solved'}</b>
        {made.length > 0 && <ul className="plainlist">{made.map((x) => <li key={x.id}><span className={`kindtag k-${x.kind}`}>{labels[x.kind].one}</span> {x.title} <span className="meta">{nameOf(ctx, x.owner_id)}</span></li>)}</ul>}
        {after}
      </div>
    );
  }
  return (
    <div className="issuesteps">
      <ol className="stepsbar">
        {STEPS.map(([k, t], i) => (
          <li key={k} className={[k === at ? 'cur' : '', skipped.includes(k) ? 'skip' : '', filled[k] ? 'done' : ''].join(' ').trim()}>
            <button type="button" aria-current={k === at ? 'step' : undefined} onClick={() => go(k)}>
              <span className="n">{filled[k] && k !== at ? '✓' : i + 1}</span><span className="t">{t}</span>{skipped.includes(k) && <span className="srword"> (skipped)</span>}
            </button>
          </li>
        ))}
      </ol>
      {n >= 0 && (
        <div className="stepbody" key={at}>
          {at === 'how_to' && (
            <>
              <p className="steplead">Say what you want to be true, starting with "How to" or "I wish". It should make people ask questions.</p>
              {may ? (
                <>
                  <SaveText id={`hw-${item.id}`} label={labels.issue.one} line value={item.title} onSave={(title) => title.trim() && act('howto', { title })} />
                  <SaveText id={`hb-${item.id}`} label="What people need to know" value={item.body} onSave={(body) => act('howto', { body })} placeholder="What happens now, how often, and what it costs" />
                </>
              ) : (
                <>{item.body ? <Rich text={item.body} /> : <p className="quiet">{owner} hasn't added any background yet.</p>}</>
              )}
              <div className="fl">Questions it raises</div>
              <Questions ctx={ctx} item={item} act={act} may={may} ask={ask} setAsk={setAsk} />
            </>
          )}
          {at === 'clarify' && (
            <>
              <p className="steplead">Question each other until everyone sees the same problem. Anyone can ask, and anyone who knows can answer. {item.owner_id === ctx.userId ? 'You own solving it: answer and give the background when others can\'t.' : `${owner} owns solving it, and answers and gives the background when others can't.`} No solutions yet.</p>
              <Questions ctx={ctx} item={item} act={act} may={may} ask={ask} setAsk={setAsk} />
            </>
          )}
          {at === 'root' && (
            <>
              <p className="steplead">What is really causing it? Keep asking why until you reach something you can change.</p>
              {may
                ? <SaveText id={`rc-${item.id}`} label="Root cause" value={w.root_cause} onSave={(text) => act('root', { text })} placeholder="In a sentence or two" />
                : <p>{w.root_cause || <span className="quiet">Nothing written yet. {owner} or whoever leads the session writes it.</span>}</p>}
            </>
          )}
          {at === 'propose' && <ProposeStep ctx={ctx} item={item} page={page} live={!!run} />}
          {at === 'solve' && <SolveStep ctx={ctx} item={item} act={act} may={may} run={run} />}
          {move && (
            <div className="btnrow stepfoot">
              {n > 0 && <button type="button" className="btn ghost small" onClick={() => go(STEPS[n - 1][0])}>Back</button>}
              {at !== 'solve' && <button type="button" className="btn ghost small" onClick={skip}>Skip this step</button>}
              {at !== 'solve' && <button type="button" className="btn small" onClick={() => go(STEPS[n + 1][0])}>Next: {STEPS[n + 1][1]}</button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The five steps on an issue's own page: open where it stopped. */
export function StepsOnPage({ ctx, item, onChanged }) {
  const [at, setAt] = useState(item.work?.step ?? null);
  if (!isOpen(item) || item.archived) {
    return item.work?.root_cause || item.work?.questions?.length ? <Section k="item.worked" title="Worked out"><WorkedOut item={item} /></Section> : null;
  }
  const step = (k) => {
    setAt(k);
    if (canWork(ctx, item, null)) issueWork(item.id, 'step', { step: k }).then((r) => onChanged?.(r)).catch(() => {});
  };
  return (
    <Section k="item.steps" title="Work it through" actions={<span className="meta">Skip any step but Solve.</span>}>
      <div className="stepbox">
        <IssueSteps ctx={ctx} item={item} at={at} onStep={step} page onChanged={onChanged} />
      </div>
    </Section>
  );
}

/** Highest priority first, then the ones waiting longest. */
const byPriority = (a, b) => (a.priority ?? 9) - (b.priority ?? 9) || String(a.created_at).localeCompare(String(b.created_at));

/**
 * The Issues ritual while it runs: today's picks, worked one at a time, then
 * everything else that is open. Without a session it's the plain list.
 */
export function IssueBoard({ ctx, rows, st, onOpen, table }) {
  const run = useSessionRun();
  const [rest, setRest] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!run) return table;
  const labels = labelsFor(ctx.org);
  const many = labels.issue.many.toLowerCase();
  const items = ctx.items ?? [];
  const picked = run.picks.map((id) => items.find((x) => x.id === id)).filter(Boolean);
  const left = picked.filter(isOpen);
  const limit = Number(st.limit) || null;
  const others = rows.filter((i) => isOpen(i) && !run.picks.includes(i.id)).sort(byPriority);
  const room = limit ? Math.max(0, limit - left.length) : 0;
  const say = (e) => showToast(e.message);
  const pickTop = async () => { setBusy(true); try { for (const i of others.slice(0, room)) await run.pick(i.id, true); } catch (e) { say(e); } setBusy(false); };
  const f = run.focus;

  if (f) {
    const item = items.find((x) => x.id === f.item);
    const next = left.find((x) => x.id !== f.item);
    const nav = run.mayMove && (
      <div className="btnrow">
        {next && <button type="button" className="btn small" onClick={() => run.focusOn(next.id, next.work?.step)}>Next: {next.title}</button>}
        <button type="button" className="btn ghost small" onClick={() => run.focusOn(null)}>Back to the list</button>
      </div>
    );
    return (
      <div className="issuework">
        <div className="issueworkhead">
          <div>
            <h3>{item?.title ?? `An ${labels.issue.one.toLowerCase()} you can't see`}</h3>
            {item && <div className="meta">{ISSUE_TYPE[item.issue_type ?? 'blocker']} · {nameOf(ctx, item.owner_id)} owns solving it{item.priority ? ` · ${{ 1: 'High', 2: 'Medium', 3: 'Low' }[item.priority]}` : ''} · {left.length} left today</div>}
          </div>
          {run.mayMove && isOpen(item ?? {}) && <button type="button" className="btn ghost small" onClick={() => run.focusOn(null)}>Back to the list</button>}
        </div>
        {run.looking && <p className="meta">You're looking on your own. <button type="button" className="xlink" onClick={run.follow}>Follow along</button></p>}
        {item
          ? <IssueSteps key={item.id} ctx={ctx} item={item} at={f.step} onStep={(k) => run.focusOn(item.id, k)} move={run.mayMove || run.looking} after={nav} />
          : <p className="quiet">It is only for the people on it. {run.mayMove ? nav : 'Whoever leads moves on when it is done.'}</p>}
      </div>
    );
  }

  const showRest = rest ?? (st.pick !== 'today' || !picked.length);
  return (
    <>
      <div className="pickedbox">
        <div className="pickedhead">
          <b>Picked for today{picked.length ? ` (${picked.length})` : ''}</b>
          {limit && left.length > limit && <span className="meta">More than the {limit} there is time for.</span>}
          {room > 0 && others.length > 0 && (
            <button type="button" className="btn ghost small" disabled={busy} onClick={pickTop}>Pick the top {Math.min(room, others.length)}</button>
          )}
        </div>
        {picked.length ? (
          <ol className="picklist">
            {picked.map((i) => (
              <li key={i.id} className={isOpen(i) ? '' : 'done'}>
                <div className="grow">
                  <button type="button" className="xlink strong" onClick={() => onOpen(i)}>{i.title}</button>
                  <div className="meta">{nameOf(ctx, i.owner_id)}{isOpen(i) ? (i.work?.step ? ` · at ${stepName(i.work.step)}` : '') : i.state === 'dropped' ? ' · Dropped' : ' · Solved'}</div>
                </div>
                {isOpen(i) && run.mayMove && <button type="button" className="btn small" onClick={() => run.focusOn(i.id, i.work?.step)}>{i.work?.step ? 'Pick up' : 'Start'}</button>}
                {isOpen(i) && <button type="button" className="linkbtn2" aria-label={`Take off today's list: ${i.title}`} title="Take it off today's list" onClick={() => run.pick(i.id, false).catch(say)}>✕</button>}
              </li>
            ))}
          </ol>
        ) : <p className="quiet">Nothing yet. Choose Pick it on any line below{limit ? `, up to ${limit}` : ''}, or as you go through the other blocks.</p>}
        {picked.length < run.picks.length && <p className="meta">{run.picks.length - picked.length} more only the people on {run.picks.length - picked.length === 1 ? 'it' : 'them'} can see.</p>}
      </div>
      {showRest
        ? <>{picked.length > 0 && <div className="pickedhead"><b>Every open one</b>{st.pick === 'today' && <button type="button" className="xlink" onClick={() => setRest(false)}>Hide ▴</button>}</div>}{table}</>
        : others.length > 0 && <button type="button" className="xlink" onClick={() => setRest(true)}>Show the other {others.length} open {many} ▾</button>}
    </>
  );
}
