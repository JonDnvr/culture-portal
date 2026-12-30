import React, { useEffect, useState } from 'react';
import { useSessionRun } from '../lib/sessionRun.js';
import { labelsFor, isOpen, ISSUE_TYPE } from '../lib/itemCore.js';
import { fmtDay } from '../lib/dates.js';
import {
  periodChoices, periodRange, councilSystemIds, councilSessions, sessionName, groupNotes, topicGroups, CONTEXT_TITLE, sessionIssues, milesMessage, issueFromNote, openToEveryone, dayOf
} from '../lib/council.js';
import { listCouncilSessions, listCouncilNotes } from '../lib/councilData.js';
import { askMiles } from '../lib/api.js';
import { Rich } from './RichText.jsx';
import { showToast, confirmAction, Loading } from './ui.jsx';
import './council.css';
import OpenItem from './OpenItem.jsx';
import { MilesAsk } from './MilesAskButton.jsx';

const PRIORITY_WORDS = { 1: 'High', 2: 'Medium', 3: 'Low' };

/**
 * From the Team Councils (R12.0): what they said and raised in a period, above
 * the Leadership Council's topics. Only sessions you can open come back.
 */
export default function CouncilRecaps({ ctx, st = {} }) {
  const run = useSessionRun();
  const days = Number(st.days) > 0 ? Number(st.days) : 31;
  const today = dayOf(Date.now());
  const [kind, setKind] = useState('month');
  const [dates, setDates] = useState(() => periodRange({ kind: 'month', days }, today));
  const range = periodRange({ kind, days, ...dates }, today);
  const systemIds = councilSystemIds(ctx.allSystems ?? ctx.systems);
  const key = `${ctx.org.id}|${range.from}|${range.to}|${systemIds.join()}`;
  const [data, setData] = useState(null);     // { key, sessions, childOf, notes, error }
  const [type, setType] = useState('all');
  const [miles, setMiles] = useState(null);   // { key, busy, text, shortened }
  const [open, setOpen] = useState(null);     // an item, or { seed }
  const [picking, setPicking] = useState(null);

  // Themes for the groups; rhythms to know which sessions everyone can open.
  useEffect(() => { for (const g of ['strategy', 'rhythms']) ctx.ensure?.(g)?.catch?.(() => {}); }, []);
  useEffect(() => {
    let on = true;
    (async () => {
      try {
        const { sessions, childOf } = await listCouncilSessions(ctx.org.id, systemIds, range);
        const held = councilSessions(sessions, { systemIds, ...range });
        const notes = await listCouncilNotes(held.map((s) => s.id));
        if (on) setData({ key, sessions: held, childOf, notes });
      } catch (e) { if (on) setData({ key, sessions: [], childOf: {}, notes: [], error: e.message }); }
    })();
    return () => { on = false; };
  }, [key]);

  if (!ctx.org.execute_enabled) return null;
  const labels = labelsFor(ctx.org);
  const got = data?.key === key ? data : null;
  const sessions = got?.sessions ?? [];
  const nameOfSession = (s) => sessionName(s, { teams: ctx.allTeams ?? ctx.teams, rhythms: ctx.rhythms });
  const personOf = (id) => (ctx.people ?? []).find((p) => p.user_id === id)?.display_name ?? 'No owner';
  // The themes first, then what the three-year context noted on each group.
  const groups = [
    ...groupNotes(got?.notes, { sessions, themes: ctx.strategy?.themes, word: labels.theme.one }),
    ...topicGroups(got?.notes, { sessions, prefix: CONTEXT_TITLE })
  ];

  // Items are yours to see by their own rules; only those from a session you can open are listed.
  const byId = Object.fromEntries(sessions.map((s) => [s.id, s]));
  const sessionOfItem = (i) => byId[i.source_iteration_id] ?? byId[got?.childOf[i.source_iteration_id]];
  const sessionIds = [...sessions.map((s) => s.id), ...Object.keys(got?.childOf ?? {}).filter((id) => byId[got.childOf[id]])];
  const raised = sessionIssues(ctx.items, { sessionIds });
  const issues = type === 'all' ? raised : sessionIssues(ctx.items, { sessionIds, type });
  const count = (k) => raised.filter((i) => (i.issue_type ?? 'blocker') === k).length;

  const summary = miles?.key === key ? miles : null;
  const summarize = async () => {
    const period = `${fmtDay(range.from)} to ${fmtDay(range.to)}`;
    const { text, shortened } = milesMessage(groups, { period, nameOf: nameOfSession });
    setMiles({ key, busy: true });
    try {
      const r = await askMiles({ thread_id: null, message: text, page: { view: 'council' }, org_id: ctx.org.id });
      setMiles({ key, text: r?.message?.content ?? '', thread: r?.thread_id ?? null, shortened });
    } catch (e) { setMiles(null); showToast(e.message); }
  };
  const pick = async (id, on = true) => {
    setPicking(id);
    try { await run.pick(id, on); } catch (e) { showToast(e.message); }
    setPicking(null);
  };
  // A note from a session not everyone can open isn't copied into an issue everyone sees.
  const raiseFrom = async (note, session) => {
    const word = labels.issue.one.toLowerCase();
    if (!openToEveryone(session, ctx.rhythms) && !(await confirmAction({
      title: 'This session was private',
      body: `Everyone in the organization will see the ${word} you write, unless you change who can see it. The note isn't copied into it.`,
      action: `Write the ${word}`, danger: false
    }))) return;
    setOpen({ seed: issueFromNote({ note, session }, ctx.strategy?.themes, ctx.rhythms) });
  };
  const recap = (s) => (run
    // Leaving the session would stop it for you: the recap opens beside it.
    ? <a className="xlink" href={`/?open=iteration:${s.id}`} target="_blank" rel="noopener" aria-label={`Open the recap: ${nameOfSession(s)}, ${fmtDay(s.held_at)} (new tab)`}>Open recap ↗</a>
    : <button type="button" className="xlink" aria-label={`Open the recap: ${nameOfSession(s)}, ${fmtDay(s.held_at)}`} onClick={() => ctx.openRecord('iteration', s.id)}>Open recap</button>);

  return (
    <div className="crecaps">
      <div className="crhead"><h4>From the Team Councils</h4></div>
      <div className="crperiod" role="group" aria-label="Period">
        {periodChoices(days).map(([v, t]) => <button key={v} type="button" className="pill" aria-pressed={kind === v} onClick={() => setKind(v)}>{t}</button>)}
        {kind === 'dates' && (
          <>
            <label>From <input type="date" value={dates.from} onChange={(e) => setDates({ ...dates, from: e.target.value })} /></label>
            <label>To <input type="date" value={dates.to} onChange={(e) => setDates({ ...dates, to: e.target.value })} /></label>
          </>
        )}
      </div>
      <p className="meta">Only sessions you can open show here, so this may not be every Team Council.</p>

      {!got ? <Loading /> : got.error ? <p className="err" role="alert">The Team Councils didn't load. {got.error}</p>
        : !sessions.length ? <p className="quiet">No Team Council you can open was held from {fmtDay(range.from)} to {fmtDay(range.to)}.</p> : (
          <>
            <ul className="crlist">
              {sessions.map((s) => <li key={s.id}><span className="grow"><b>{nameOfSession(s)}</b> <span className="meta">{fmtDay(s.held_at)}</span></span>{recap(s)}</li>)}
            </ul>

            {groups.map((g) => (
              <div key={g.id ?? 'general'} className="crtheme">
                <h5>{g.title}</h5>
                {g.questions.map((q) => (
                  <div key={q.key}>
                    <div className="partlabel">{q.label}</div>
                    <ul className="crlist">
                      {q.entries.map(({ note, session }) => (
                        <li key={note.id}>
                          <span className="grow cpsaid"><b>{nameOfSession(session)}</b> <span className="meta">{fmtDay(session.held_at)}</span><br />{note.body}</span>
                          <button type="button" className="capadd" aria-label={`Add ${labels.issue.one.toLowerCase()} from ${nameOfSession(session)} on ${g.title}, ${q.label.toLowerCase()}`}
                            onClick={() => raiseFrom(note, session)}>+ {labels.issue.one}</button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ))}
            {!groups.length && <p className="quiet">No notes were written in {sessions.length === 1 ? 'it' : 'them'}.</p>}

            {groups.length > 0 && ctx.openMilesAsk && (
              <div className="crmiles">
                <button type="button" className="btn ghost small" disabled={summary?.busy} onClick={summarize}>
                  <img className="milesmini" src="/miles.webp" alt="" /> {summary?.busy ? 'Miles is reading…' : summary ? 'Summarize again' : 'Summarize with Miles'}
                </button>
                {summary && !summary.busy && (
                  <div className="milesanswer" role="status">
                    <div className="meta"><img className="milesmini" src="/miles.webp" alt="" /> <b>Miles's summary</b> of the notes above{summary.shortened ? '. Long notes were cut down to fit' : ''}</div>
                    <Rich text={summary.text || 'No answer came back.'} />
                    {summary.thread && ctx.openMilesThread && <MilesAsk label="Continue in Miles" onClick={() => ctx.openMilesThread(summary.thread)} />}
                  </div>
                )}
              </div>
            )}

            <div className="crtheme">
              <h5>{labels.issue.many} they raised ({raised.length})</h5>
              {raised.length > 0 && (
                <div className="crtypes" role="group" aria-label="Filter by type">
                  {[['all', 'All'], ...Object.entries(ISSUE_TYPE)].map(([k, t]) => (
                    <button key={k} type="button" className="pill small" aria-pressed={type === k} onClick={() => setType(k)}>{t} ({k === 'all' ? raised.length : count(k)})</button>
                  ))}
                </div>
              )}
              {issues.length ? (
                <ul className="crlist">
                  {issues.map((i) => {
                    const picked = !!run?.picks.includes(i.id);
                    const from = sessionOfItem(i);
                    return (
                      <li key={i.id}>
                        <div className="grow">
                          <button type="button" className="xlink strong" onClick={() => setOpen(i)}>{i.title}</button>
                          <div className="meta">
                            {[ISSUE_TYPE[i.issue_type ?? 'blocker'], personOf(i.owner_id), from && nameOfSession(from),
                              isOpen(i) ? PRIORITY_WORDS[i.priority] : i.state === 'dropped' ? 'Dropped' : 'Solved'].filter(Boolean).join(' · ')}
                          </div>
                        </div>
                        {run && isOpen(i) && (picked ? (
                          <span className="crpicked">Picked for today <button type="button" className="linkbtn2" aria-label={`Take off today's list: ${i.title}`} title="Take it off today's list" onClick={() => pick(i.id, false)}>✕</button></span>
                        ) : (
                          <button type="button" className="btn ghost small" disabled={picking === i.id} aria-label={`Pick for today: ${i.title}`} onClick={() => pick(i.id)}>Pick for today</button>
                        ))}
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="quiet">{raised.length ? 'None of that type.' : 'None raised in these sessions.'}</p>}
            </div>
          </>
        )}

      <OpenItem ctx={ctx} open={open} onClose={() => setOpen(null)} onSaved={async (saved) => {
            await ctx.refreshItems?.();
            // A new one from a note goes straight onto today's list.
            if (open.seed && saved?.id && run) await pick(saved.id);
          }} />
    </div>
  );
}
