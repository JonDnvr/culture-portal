import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  getPulse, getPulseSheets, getCoverage, listPulseRounds, applyRitual
} from '../lib/api.js';
import { pad, N, NumList, PulseBar, CategoryBadge, Tag, BehaviorTag, Avatar, findPerson, useToast, Modal, Loading } from '../components/ui.jsx';
import { inCategory } from '../lib/categories.js';
import { fmtDay } from '../lib/dates.js';
import { practicedByBehavior, itemPractice, recognitionPractice, sessionRitualId } from '../lib/gamify.js';
import { aAn } from '../lib/itemCore.js';
// The run window lives with Practice; it loads when a run is recorded from here.
const TeamChecks = lazy(() => import('./TeamChecks.jsx'));
const RecordIteration = lazy(() => import('./Cadence.jsx').then((m) => ({ default: m.RecordIteration })));

export default function Conviction({ ctx }) {
  // A link from a plan opens the Team Culture Check tab.
  const [tab, setTab] = useState(() => window.__cpSurveyTab ?? (new URLSearchParams(window.location.search).get('check') === 'team' ? 'team' : 'summary'));
  useEffect(() => { window.__cpSurveyTab = null; }, []);
  // Pulse rounds, newest first, and the one the score tabs show. The open
  // round when nothing is picked.
  const [rounds, setRounds] = useState([]);
  const [roundNo, setRoundNo] = useState(null);
  useEffect(() => {
    listPulseRounds(ctx.org.id).then(setRounds).catch(() => setRounds([]));
  }, [ctx.org.id]);
  const round = rounds.find((r) => r.round === roundNo) ?? rounds[0] ?? null;
  const pick = { rounds, round, onPick: setRoundNo };

  return (
    <>
      <div className="dateline">Does it hold when it costs something?</div>
      <h1 className="pagetitle">Survey</h1>
      <p className="lede">Are {ctx.term.many} and rhythm building culture.</p>
      <div className="tabs">
        <button className="tab" aria-pressed={tab === 'summary'} onClick={() => setTab('summary')}>Summary ratings</button>
        <button className="tab" aria-pressed={tab === 'detail'} onClick={() => setTab('detail')}>Detail scores</button>
        <button className="tab" aria-pressed={tab === 'answers'} onClick={() => setTab('answers')}>Individual answers</button>
        <button className="tab" aria-pressed={tab === 'saydo'} onClick={() => setTab('saydo')}>Say and do</button>
        <button className="tab" aria-pressed={tab === 'rounds'} onClick={() => setTab('rounds')}>Survey rounds</button>
        <button className="tab" aria-pressed={tab === 'rhythm'} onClick={() => setTab('rhythm')}>Recent Sessions</button>
        <button className="tab" aria-pressed={tab === 'coverage'} onClick={() => setTab('coverage')}>Coverage</button>
        <button className="tab" aria-pressed={tab === 'team'} onClick={() => setTab('team')}>Team Culture Check</button>
      </div>
      {tab === 'summary' && <Summary ctx={ctx} {...pick} />}
      {tab === 'detail' && <DetailScores ctx={ctx} {...pick} />}
      {tab === 'rounds' && <PulseRounds ctx={ctx} rounds={rounds}
        onOpen={(n) => { setRoundNo(n); setTab('detail'); }} />}
      {tab === 'rhythm' && <RhythmIterations ctx={ctx} />}
      {tab === 'saydo' && <SayAndDo ctx={ctx} {...pick} />}
      {tab === 'answers' && <Answers ctx={ctx} {...pick} />}
      {tab === 'coverage' && <Coverage ctx={ctx} />}
      {tab === 'team' && <Suspense fallback={<Loading />}><TeamChecks ctx={ctx} /></Suspense>}
    </>
  );
}

/* ------------------------------------------------------------- pulse rounds */

/** The fewest people a score is made from. The database holds back the rest. */
const MIN = 3;

const day = (iso) => (iso ? fmtDay(iso) : '');
const roundLabel = (r) => (r.is_open ? `Round ${r.round}, open now` : `Round ${r.round}, closed ${day(r.closed_at)}`);

/** Which round the scores below are for. */
function RoundPicker({ rounds, round, onPick }) {
  if (!round) return null;
  return (
    <div className="btnrow" style={{ marginBottom: 12 }}>
      <label className="fl" htmlFor="roundPick" style={{ margin: 0 }}>Showing</label>
      <select id="roundPick" className="field" style={{ width: 'auto' }} value={round.round}
        onChange={(e) => onPick(Number(e.target.value))}>
        {rounds.map((r) => <option key={r.round} value={r.round}>{roundLabel(r)}</option>)}
      </select>
    </div>
  );
}

/** How a round ended, in a few words. */
function howClosed(r) {
  if (r.is_open) return 'Open';
  if (r.reason === 'manual') return `Closed by ${r.closed_by_name ?? 'an admin'}`;
  return r.close_pct ? `Reached ${r.close_pct}%` : 'Reached the target';
}

/** Participation: people who rated everything, of the active members then. */
const participation = (r) => (r.finished != null && r.members
  ? `${r.finished} of ${r.members} (${Math.round((100 * r.finished) / r.members)}%)` : '—');

/** Every round, open and closed, with what came in. */
function PulseRounds({ ctx, rounds, onOpen }) {
  if (!rounds.length) return <section><div className="empty">No survey rounds yet. The first one starts when people rate the {ctx.term.many} as they sign in.</div></section>;
  return (
    <section>
      <div className="sectionhead">
        <h2>Survey rounds</h2>
        <span className="note">A round is dated when it closes. Scores need answers from {MIN} people.</span>
      </div>
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Round</th><th>Closed</th><th>How</th>
              <th>Rated every {ctx.term.one}</th><th>People who answered</th><th>Answers</th>
              <th>Average</th><th>Spread</th><th></th>
            </tr>
          </thead>
          <tbody>
            {rounds.map((r) => (
              <tr key={r.round}>
                <td className="name">Round {r.round}</td>
                <td>{r.is_open ? <Tag>open now</Tag> : day(r.closed_at)}</td>
                <td className="meta">{howClosed(r)}</td>
                <td>{participation(r)}</td>
                <td>{r.raters}</td>
                <td>{r.responses}</td>
                <td>{r.avg_score != null ? Number(r.avg_score).toFixed(1) : '—'}</td>
                <td>{r.spread != null && r.responses ? Number(r.spread).toFixed(1) : '—'}</td>
                <td><button className="btn ghost small" onClick={() => onOpen(r.round)} disabled={!r.responses}>See scores</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Each behavior's score in one survey round. */
function useRoundScores(orgId, round) {
  const [pulse, setPulse] = useState([]);
  useEffect(() => {
    if (!round) return;
    getPulse(orgId, round.round).then(setPulse).catch(() => setPulse([]));
  }, [orgId, round?.round]);
  return pulse;
}

/* --------------------------------------------------------- summary ratings */

function Summary({ ctx, rounds, round, onPick }) {
  const { org, behaviors, values, categories, term } = ctx;
  const pulse = useRoundScores(org.id, round);

  const scored = pulse.filter((p) => p.responses > 0);
  const avg = scored.length
    ? (scored.reduce((s, p) => s + Number(p.avg_score), 0) / scored.length).toFixed(1) : null;
  const widest = [...scored].sort((a, b) => b.spread - a.spread)[0];

  const rollup = (ids) => {
    const rows = scored.filter((p) => ids.includes(p.behavior_id));
    if (!rows.length) return null;
    return (rows.reduce((s, r) => s + Number(r.avg_score), 0) / rows.length).toFixed(1);
  };

  // People who rated every behavior, against the active members: for the open
  // round, now; for a closed one, when it closed. Rounds closed before that
  // was recorded show how many people answered instead.
  const known = round && round.finished != null && round.members;
  const people = !round ? null : known
    ? { n: `${round.finished}/${round.members}`,
        l: round.is_open
          ? `People have rated every ${term.one} in round ${round.round}. It closes at ${round.close_pct}%.`
          : `People had rated every ${term.one} when round ${round.round} closed` }
    : { n: String(round.raters), l: `People answered in round ${round.round}` };

  return (
    <>
      <RoundPicker rounds={rounds} round={round} onPick={onPick} />
      <section>
        <div className="metrics">
          <div className="metric"><div className="n">{avg ?? '—'}</div><div className="l">Average, out of 5</div></div>
          <div className="metric">
            <div className="n">{widest ? Number(widest.spread).toFixed(1) : '—'}</div>
            <div className="l">{widest ? <>Widest split: <N n={widest.number} /> {widest.title}</> : `Shows once ${MIN} people rate a ${term.one}`}</div>
          </div>
          <div className="metric">
            <div className="n">{people?.n ?? '—'}</div>
            <div className="l">{people?.l ?? 'Survey not started'}</div>
          </div>
        </div>
      </section>

      <section>
        <div className="sectionhead"><h2>By value</h2><span className="note">Which values are actually being lived</span></div>
        <div className="metrics">
          {values.map((v) => {
            const ids = behaviors.filter((b) => b.values.some((x) => x.id === v.id)).map((b) => b.id);
            const score = rollup(ids);
            return (
              <div key={v.id} className="metric">
                <div className="n">{score ?? '—'}</div>
                <div className="l">{v.name} ({ctx.term.count(ids.length)})</div>
                {score && <PulseBar score={Number(score)} spread={0} />}
              </div>
            );
          })}
        </div>
      </section>

{ctx.showCats && (
      <section>
        <div className="sectionhead">
          <h2>Categories</h2>
          <span className="note">Where the {ctx.term.many} cluster, and where they are thin</span>
        </div>
        <div className="tablewrap">
          <table className="ctable">
            <tbody>
              {categories.map((c) => {
                const ids = behaviors.filter((b) => inCategory(b, c.name)).map((b) => b.id);
                const score = rollup(ids);
                return (
                  <tr key={c.name}>
                    <td><CategoryBadge name={c.name} /></td>
                    <td>{c.question}</td>
                    <td className="meta">{ctx.term.Many} ({ids.length})</td>
                    <td className="meta">{score ? `${score} avg` : 'not scored'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      )}
    </>
  );
}

/* ----------------------------------------------------------- detail scores */

function DetailScores({ ctx, rounds, round, onPick }) {
  const { org, openBehavior, term } = ctx;
  const pulse = useRoundScores(org.id, round);

  const scored = pulse.filter((p) => p.responses > 0).sort((a, b) => a.avg_score - b.avg_score);
  const unscored = pulse.filter((p) => !p.responses);
  const some = pulse.some((p) => p.answers > 0);
  const perSignin = org.pulse_per_signin ?? 2;

  return (
    <section>
      <RoundPicker rounds={rounds} round={round} onPick={onPick} />
      <div className="sectionhead">
        <h2>{term.One} scores</h2>
        <span className="note">The gold band is the spread of answers, not the average</span>
      </div>
      {scored.length ? scored.map((p) => (
        <div key={p.behavior_id} className="pulserow">
          <div className="pulsetop">
            <span className="nm btn2" onClick={() => openBehavior(p.behavior_id)}>
              <span className="bnum">{pad(p.number)}.</span> {p.title}
            </span>
            <span className="sc">{Number(p.avg_score).toFixed(1)} avg / {Number(p.spread).toFixed(1)} spread / {p.responses} response{p.responses === 1 ? '' : 's'}</span>
          </div>
          <PulseBar score={Number(p.avg_score)} spread={Number(p.spread)} />
        </div>
      )) : (
        <div className="empty">
          {some ? `Not enough answers yet. A score shows once ${MIN} people have rated a ${term.one}.`
            : round && !round.is_open ? `No responses in round ${round.round}.`
            : `No responses yet. Each person is asked about ${term.count(perSignin)} when they sign in, so the
               first numbers arrive as people come through.`}
        </div>
      )}

      {round?.is_open && scored.length > 0 && (
        <p className="meta">While a round is open, a score updates each time {MIN} more people have answered. That way no one can work out a single person's answer.</p>
      )}

      {unscored.length > 0 && scored.length > 0 && (
        <div className="notice">
          Fewer than {MIN} people have rated: <NumList items={unscored} />.
        </div>
      )}
    </section>
  );
}

/* -------------------------------------------------------------- say and do */

const WEEKS = 12;
/** What the two numbers say together: rated high is 4 or more, low under 3.5; on record is a share of the weeks. */
function reading(score, share) {
  const high = score >= 4;
  const low = score < 3.5;
  if (high && share <= 0.25) return { order: 0, tone: 'gap', text: 'People rate this high, but little is recorded. Is it happening off the record, or does it need a ritual?', act: true };
  if (low && share >= 0.5) return { order: 1, tone: 'gap', text: "It's on record most weeks, but people don't rate it high. Is the practice doing what it should?" };
  if (low && share <= 0.25) return { order: 2, tone: 'gap', text: 'Rated low, and little is recorded. A ritual is a good place to start.', act: true };
  if (high && share >= 0.5) return { order: 4, tone: 'good', text: 'People say it, and the record shows it.' };
  return { order: 3, tone: '', text: 'No big gap between the two.' };
}

/**
 * What people said in a round beside what the record shows for the twelve
 * weeks before it closed. It fills in by itself each time a round closes. For
 * the whole organization only, never a person or a team.
 */
function SayAndDo({ ctx, rounds, round, onPick }) {
  const { org, behaviors, rituals, people, openBehavior, term, canEdit } = ctx;
  const closed = rounds.filter((r) => !r.is_open);
  const shown = closed.find((r) => r.round === round?.round) ?? closed[0] ?? null;
  const [pulse, setPulse] = useState(null);
  const [link, setLink] = useState(null);
  const [record, setRecord] = useState(null);
  const toast = useToast();
  useEffect(() => { ctx.ensure?.('activity'); }, []);
  useEffect(() => {
    if (!shown) return undefined;
    let on = true;
    setPulse(null);
    getPulse(org.id, shown.round).then((p) => on && setPulse(p)).catch(() => on && setPulse([]));
    return () => { on = false; };
  }, [org.id, shown?.round]);

  if (!shown) {
    return (
      <section>
        <div className="sectionhead"><h2>Say and do</h2></div>
        <div className="empty">What people say, beside what they do, fills in here each time a survey round closes. {canEdit ? 'You can close the open round in Admin.' : 'An admin can close the open round.'}</div>
      </section>
    );
  }

  const end = new Date(shown.closed_at);
  // A portal younger than twelve weeks is judged on the weeks it has had.
  const runs = [...(ctx.activity?.iterations ?? []), ...itemPractice(ctx.items, people)].filter((x) => !x.is_draft && new Date(x.held_at) <= end);
  const recs = (ctx.activity?.recognitions ?? []).filter((x) => x.behavior_id && new Date(x.created_at) <= end);
  const first = Math.min(...runs.map((x) => +new Date(x.held_at)), ...recs.map((x) => +new Date(x.created_at)), +end);
  const of = Math.max(1, Math.min(WEEKS, Math.ceil((+end - first) / (7 * 86400000)) || 1));
  const from = +end - of * 7 * 86400000;
  const asRuns = recognitionPractice(recs, people);
  const weeks = practicedByBehavior([...runs, ...asRuns], behaviors, sessionRitualId(rituals), null, of, end);
  const thanked = (id) => recs.filter((x) => x.behavior_id === id && +new Date(x.created_at) > from).length;
  const rows = (pulse ?? []).filter((p) => p.responses > 0 && weeks[p.behavior_id])
    .map((p) => { const w = weeks[p.behavior_id]; return { ...p, count: w.count, n: thanked(p.behavior_id), read: reading(Number(p.avg_score), w.count / w.of) }; })
    .sort((a, b) => a.read.order - b.read.order || b.avg_score - a.avg_score);
  const known = (id) => behaviors.find((b) => b.id === id);
  const already = (b) => {
    const mine = (b.rituals ?? []).map((r) => rituals.find((x) => x.id === r.id)).filter((r) => r && !r.archived);
    if (!mine.length) { toast(canEdit ? 'Add it to a ritual first, then record it there.' : 'It has no ritual to record it in yet. Propose one.'); return; }
    if (mine.length === 1) setRecord({ b, ritual: mine[0] }); else setLink({ b, record: true, list: mine });
  };

  return (
    <section>
      <RoundPicker rounds={closed} round={shown} onPick={onPick} />
      <div className="sectionhead">
        <h2>Say and do</h2>
      </div>
      <p className="meta">What people said in round {shown.round}, beside what was recorded in the {of === 1 ? 'week' : `${of} weeks`} before it closed. It fills in each time a round closes.</p>
      {pulse === null ? <Loading page /> : !rows.length ? (
        <div className="empty">Fewer than {MIN} people answered in round {shown.round}, so there is no score to compare.</div>
      ) : (
        <div className="saydo">
          {rows.map((p) => (
            <article key={p.behavior_id} className={`saydocard${p.read.tone ? ` sd-${p.read.tone}` : ''}`}>
              <button type="button" className="xlink strong saydoname" onClick={() => openBehavior(p.behavior_id)}><span className="bnum">{pad(p.number)}.</span> {p.title}</button>
              <div className="saydopair">
                <div><span className="shelllabel">What people say</span><b>{Number(p.avg_score).toFixed(1)}</b><span className="meta">average of {p.responses} answers</span></div>
                <div><span className="shelllabel">What the record shows</span><b>{p.count} of {of}</b><span className="meta">{of === 1 ? 'week' : 'weeks'} with it practiced or recognized{p.n ? ` · ${p.n} ${p.n === 1 ? 'recognition' : 'recognitions'}` : ''}</span></div>
              </div>
              <p>{p.read.text}</p>
              {p.read.act && known(p.behavior_id) && (
                <div className="btnrow">
                  {canEdit
                    ? <button type="button" className="btn small" onClick={() => setLink({ b: known(p.behavior_id) })}>Add it to a ritual</button>
                    : <button type="button" className="btn small" onClick={() => window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind: 'behavior', id: p.behavior_id, action: 'propose' } }))}>Ask for proposals</button>}
                  <button type="button" className="btn ghost small" onClick={() => already(known(p.behavior_id))}>We do this already</button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      <p className="meta">This compares the organization with itself, never a person or a team.</p>
      {link && (
        <RitualPick title={link.record ? 'Which ritual was it in?' : `Add ${aAn(term.one)} to a ritual`} b={link.b}
          list={link.list ?? rituals.filter((r) => !r.archived && !r.applies_to_all && !(link.b.rituals ?? []).some((x) => x.id === r.id))}
          onClose={() => setLink(null)}
          onPick={async (r) => {
            if (link.record) { setRecord({ b: link.b, ritual: r }); setLink(null); return; }
            try { await applyRitual(link.b.id, r.id); toast(`${r.name} now practices it. Running it counts.`); setLink(null); await ctx.reload?.(); } catch (e) { toast(e.message); }
          }} />
      )}
      {record && (
        <Suspense fallback={null}><RecordIteration ctx={ctx} toast={toast} ritual={record.ritual} record preselect={[record.b.id]} readFor={[]}
          onClose={() => setRecord(null)} onDone={() => { setRecord(null); ctx.refreshActivity(); }} /></Suspense>
      )}
    </section>
  );
}

function RitualPick({ title, b, list, onPick, onClose }) {
  return (
    <Modal title={title} onClose={onClose} footer={<button className="btn ghost" onClick={onClose}>Cancel</button>}>
      <p className="confirmbody"><N n={b.number} /> {b.title}</p>
      {list.length ? (
        <div className="rowlist">
          {list.map((r) => (
            <div key={r.id} className="row"><div><div className="t">{r.name}</div>{r.cadence && <div className="s">{r.cadence}</div>}</div>
              <button type="button" className="btn small" onClick={() => onPick(r)}>Choose</button></div>
          ))}
        </div>
      ) : <div className="empty">Every ritual already has it.</div>}
    </Modal>
  );
}

/* ------------------------------------------------------ individual answers */

/** A cell a spreadsheet reads as text, never as a formula. */
const csvCell = (v) => `"${String(v ?? '').replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;

/**
 * Each person's answers in one closed round, side by side and without names.
 * The columns are ordered by the answers themselves, so a column says nothing
 * about who it is, and isn't the same person from one round to the next.
 */
function Answers({ ctx, rounds, round, onPick }) {
  const { org, behaviors, openBehavior, term } = ctx;
  const closed = rounds.filter((r) => !r.is_open);
  const shown = closed.find((r) => r.round === round?.round) ?? closed[0] ?? null;
  const [rows, setRows] = useState(null);
  const [titles, setTitles] = useState([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!shown) return undefined;
    let on = true;
    setRows(null); setErr('');
    // The titles come with the scores, so a behavior archived since still has its name.
    Promise.all([getPulseSheets(org.id, shown.round), getPulse(org.id, shown.round)])
      .then(([a, p]) => { if (on) { setRows(a); setTitles(p); } })
      .catch((e) => { if (on) setErr(e.message); });
    return () => { on = false; };
  }, [org.id, shown?.round]);

  const privacy = 'No names, times or teams are shown with these. In a small group, someone may still guess, so please don\u2019t try to work out who said what.';
  if (!shown) {
    return (
      <section>
        <div className="sectionhead"><h2>Individual answers</h2></div>
        <div className="empty">Each person's answers show here, without names, once a round closes. {ctx.canEdit ? 'You can close the open round in Admin.' : 'An admin can close the open round.'}</div>
      </section>
    );
  }

  const sheets = [...new Set((rows ?? []).map((r) => r.sheet))].sort((a, b) => a - b);
  const at = new Map((rows ?? []).map((r) => [`${r.behavior_id}:${r.sheet}`, r.score]));
  const list = titles.filter((p) => p.responses > 0);
  const held = titles.filter((p) => !p.responses && p.answers > 0);
  const known = new Set(behaviors.map((b) => b.id));

  function download() {
    const lines = [['#', term.One, 'Average', 'Spread', ...sheets.map((n) => `Person ${n}`)],
      ...list.map((p) => [p.number, p.title, p.avg_score, p.spread, ...sheets.map((n) => at.get(`${p.behavior_id}:${n}`) ?? '')])];
    const url = URL.createObjectURL(new Blob(['\ufeff', lines.map((l) => l.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `survey-round-${shown.round}-answers.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section>
      <RoundPicker rounds={closed} round={shown} onPick={onPick} />
      <div className="sectionhead">
        <h2>Individual answers</h2>
        <span className="note">One column per person, lowest average first</span>
        {sheets.length > 0 && <button className="btn ghost small" onClick={download}>Download CSV</button>}
      </div>
      <p className="meta">{privacy} A person's column number changes from round to round.</p>
      {err ? <div className="empty">{err}</div> : !rows ? <Loading /> : !sheets.length ? (
        <div className="empty">Fewer than {MIN} people rated any one {term.one} in round {shown.round}, so its answers stay hidden.</div>
      ) : (
        <div className="tablewrap">
          <table className="answers">
            <thead>
              <tr><th>#</th><th>{term.One}</th><th>Average</th><th>Spread</th>
                {sheets.map((n) => <th key={n} className="ccell" title={`Person ${n}`}>{n}</th>)}</tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.behavior_id}>
                  <td className="name"><span className="bnum">{pad(p.number)}</span></td>
                  <td className="name">{known.has(p.behavior_id)
                    ? <button className="linkbtn" onClick={() => openBehavior(p.behavior_id)}>{p.title}</button> : p.title}</td>
                  <td>{Number(p.avg_score).toFixed(1)}</td>
                  <td>{Number(p.spread).toFixed(1)}</td>
                  {sheets.map((n) => {
                    const s = at.get(`${p.behavior_id}:${n}`);
                    return <td key={n} className={`ccell${s ? ` ans${s}` : ''}`}>{s ?? <span className="gap">&mdash;</span>}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {held.length > 0 && sheets.length > 0 && (
        <div className="notice">Left out, with fewer than {MIN} answers: <NumList items={held} />.</div>
      )}
    </section>
  );
}

/* ------------------------------------------------------- rhythm iterations */

function RhythmIterations({ ctx }) {
  const { org, rituals, behaviors, systems, openRecord } = ctx;
  const runs = ctx.activity?.iterations ?? [];
  // The ritual or system whose name was clicked, to record a run of it.
  const [recording, setRecording] = useState(null);
  const toast = useToast();
  const days = org.recent_days ?? 45;

  useEffect(() => { ctx.refreshActivity({ ifStale: true }); }, [org.id]);

  const cutoff = Date.now() - days * 86400000;
  // Rituals and systems side by side: a system run is recorded the same way.
  const rowFor = (item, kind, match) => {
    const mine = runs.filter(match);
    const recent = mine.filter((x) => new Date(x.held_at).getTime() >= cutoff);
    return { ritual: item, kind, total: mine.length, recent: recent.length, last: mine[0] ?? null };
  };
  const summary = [
    ...rituals.map((r) => rowFor(r, 'Ritual', (x) => x.ritual_id === r.id)),
    ...systems.map((sy) => rowFor({ ...sy, cadence: 'System' }, 'System', (x) => x.system_category_id === sy.id))
  ].sort((a, b) => (b.last ? new Date(b.last.held_at) : 0) - (a.last ? new Date(a.last.held_at) : 0));

  return (
    <>
      <section>
        <div className="sectionhead">
          <h2>Rituals and systems, by recency</h2>
          <span className="note">Recent means the last {days} days</span>
        </div>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Ritual or system</th><th>Cadence</th><th>Last run</th><th>Recent</th><th>All time</th></tr></thead>
            <tbody>
              {summary.map(({ ritual, kind, total, recent, last }) => (
                <tr key={`${kind}-${ritual.id}`} className={last ? '' : 'flagged'}>
                  <td className="name">
                    <button className="linkbtn" title={`Record a run of ${ritual.name}`}
                      onClick={() => setRecording({ kind, item: ritual })}>{ritual.name}</button>
                  </td>
                  <td className="meta">{ritual.cadence}</td>
                  <td>{last ? fmtDay(last.held_at) : <span className="gap">never</span>}</td>
                  <td>{recent || <span className="gap">0</span>}</td>
                  <td>{total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div className="sectionhead"><h2>Every session</h2><span className="note">Recorded ({runs.length})</span></div>
        <div className="rowlist">
          {runs.slice(0, 40).map((r) => (
            <div key={r.id} className="row">
              <div>
                <div className="t">
                  {r.ritual?.name ?? r.system?.name ?? 'Run'}{r.system ? ' (system)' : ''}
                  {r.parent_id ? ` (in ${r.parentSystem?.name ?? 'a system session'})` : ''}
                </div>
                <div className="s who2">
                  <Avatar person={findPerson(ctx.people, { id: r.recorded_by, name: r.recorded_by_name })} name={r.recorded_by_name} size={18} />
                  {fmtDay(r.held_at)} / {r.recorded_by_name}
                  {ctx.teams.find((t) => t.id === r.team_id) ? ` / ${ctx.teams.find((t) => t.id === r.team_id).name}` : ''}
                </div>
                {r.behaviors?.length > 0 && (
                  <div className="tagrow">
                    {r.behaviors.map((b) => <BehaviorTag key={b.id} behavior={b} />)}
                  </div>
                )}
              </div>
              <button className="btn small" onClick={() => openRecord('iteration', r.id)}>Open</button>
            </div>
          ))}
          {!runs.length && <div className="row"><div className="s">Nothing recorded yet. On Practice, Run on any ritual or system records its first session.</div></div>}
        </div>
      </section>

      {recording && (
        <Suspense fallback={null}><RecordIteration ctx={ctx} toast={toast}
          ritual={recording.kind === 'Ritual' ? recording.item : undefined}
          system={recording.kind === 'System' ? systems.find((s) => s.id === recording.item.id) : undefined}
          onClose={() => setRecording(null)}
          onDone={() => { setRecording(null); ctx.refreshActivity(); }} /></Suspense>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- coverage */

function Coverage({ ctx }) {
  const { org, behaviors, systems, rituals, openBehavior, openRecord, categories, showCats } = ctx;
  const [coverage, setCoverage] = useState([]);
  const runs = ctx.activity?.iterations ?? [];
  const [view, setView] = useState('system');

  useEffect(() => {
    getCoverage(org.id).then(setCoverage).catch(() => setCoverage([]));
  }, [org.id]);

  const gaps = coverage.filter((c) => c.is_gap);
  const lastRunFor = (behaviorId, ritualId) => {
    const hit = runs.find((r) => r.ritual_id === ritualId && (r.behavior_ids ?? []).includes(behaviorId));
    return hit ? fmtDay(hit.held_at) : null;
  };

  return (
    <>
      <div className="tabs sub">
        <button className="tab" aria-pressed={view === 'system'} onClick={() => setView('system')}>By system</button>
        <button className="tab" aria-pressed={view === 'rhythm'} onClick={() => setView('rhythm')}>By ritual</button>
        {showCats && (
          <button className="tab" aria-pressed={view === 'category'} onClick={() => setView('category')}>By category</button>
        )}
      </div>

      {view === 'category' && showCats ? (
        <CategoryCoverage ctx={ctx} categories={categories} behaviors={behaviors} openBehavior={openBehavior} />
      ) : (<>
      {gaps.length > 0 && (
        <div className="notice flagnotice">
          {ctx.term.count(gaps.length)} reinforced in fewer than two systems: <NumList items={gaps} />.
        </div>
      )}

      <section>
        {view === 'system' ? (
          <div className="tablewrap">
            <table>
              <thead>
                <tr><th>#</th><th>{ctx.term.One}</th>{systems.map((s) => <th key={s.id}>{s.name}</th>)}<th>Status</th></tr>
              </thead>
              <tbody>
                {behaviors.map((b) => {
                  const gap = b.placements.length < 2;
                  return (
                    <tr key={b.id} className={gap ? 'flagged' : ''}>
                      <td className="name"><span className="bnum">{pad(b.number)}</span></td>
                      <td className="name btn2" onClick={() => openBehavior(b.id)}>{b.title}</td>
                      {systems.map((s) => {
                        const p = b.placements.find((x) => x.systemId === s.id);
                        return (
                          <td key={s.id}>
                            {p ? (
                              <button className="linkbtn" title={`${s.name} for ${b.title}: open the details`}
                                onClick={() => openRecord('placement', p.id)}>
                                <span className="mark">{p.cadence}</span><span className="s" style={{ display: 'block' }}>{p.owner}</span>
                              </button>
                            ) : <span className="gap">&mdash;</span>}
                          </td>
                        );
                      })}
                      <td>{gap ? <Tag type="warn">Gap</Tag> : <Tag type="system">Held</Tag>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="tablewrap">
            <table>
              <thead>
                <tr><th>#</th><th>{ctx.term.One}</th>{rituals.map((r) => (
                  <th key={r.id}>
                    <button className="linkbtn" title={`Open ${r.name}`} onClick={() => openRecord('ritual', r.id)}>{r.name}</button>
                  </th>
                ))}</tr>
              </thead>
              <tbody>
                {behaviors.map((b) => (
                  <tr key={b.id} className={b.rituals.length ? '' : 'flagged'}>
                    <td className="name"><span className="bnum">{pad(b.number)}</span></td>
                    <td className="name btn2" onClick={() => openBehavior(b.id)}>{b.title}</td>
                    {rituals.map((r) => {
                      const applied = r.applies_to_all || b.rituals.some((x) => x.id === r.id);
                      const last = applied ? lastRunFor(b.id, r.id) : null;
                      return (
                        <td key={r.id}>
                          {applied ? (
                            <button className="linkbtn" title={`${r.name} for ${b.title}: open the details`}
                              onClick={() => openRecord('ritual', r.id)}>
                              {last ? <span className="mark">{last}</span> : <Tag type="warn">not run</Tag>}
                            </button>
                          ) : <span className="gap">&mdash;</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </>)}
    </>
  );
}

/**
 * Which of the 6C categories each behavior sits in, and how many land in
 * each. A category with none, or only one, is where the culture is thin.
 */
function CategoryCoverage({ ctx, categories, behaviors, openBehavior }) {
  // A behavior counts in its own category and in each of its values' categories.
  const counts = Object.fromEntries(categories.map((c) => [c.name, behaviors.filter((b) => inCategory(b, c.name)).length]));
  const thin = categories.filter((c) => counts[c.name] < 2);
  const none = behaviors.filter((b) => !categories.some((c) => inCategory(b, c.name)));
  return (
    <>
      {thin.length > 0 && (
        <div className="notice flagnotice">
          Thin coverage: {thin.map((c) => `${c.name} (${counts[c.name]})`).join(', ')}. A category with
          fewer than two {ctx.term.many} leaves that side of the culture to chance.
        </div>
      )}
      <section>
        <div className="tablewrap">
          <table>
            <thead>
              <tr><th>#</th><th>{ctx.term.One}</th>{categories.map((c) => <th key={c.name} className="cbox">{c.name}</th>)}</tr>
            </thead>
            <tbody>
              {behaviors.map((b) => (
                <tr key={b.id} className={categories.some((c) => inCategory(b, c.name)) ? '' : 'flagged'}>
                  <td className="name"><span className="bnum">{pad(b.number)}</span></td>
                  <td className="name btn2" onClick={() => openBehavior(b.id)}>{b.title}</td>
                  {categories.map((c) => (
                    <td key={c.name} className="ccell">
                      {inCategory(b, c.name) ? <Tag type="category">{c.name}</Tag> : <span className="gap">&mdash;</span>}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="ctotal">
                <td /><td>{ctx.term.Many} per category</td>
                {categories.map((c) => (
                  <td key={c.name} className="ccell">
                    {counts[c.name] < 2 ? <Tag type="warn">{counts[c.name]}</Tag> : counts[c.name]}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        {none.length > 0 && (
          <p className="meta">{ctx.term.count(none.length)} without a category. Set one on the {ctx.term.one}'s edit form.</p>
        )}
      </section>
    </>
  );
}
