import React, { useEffect, useRef, useState } from 'react';
import { useSessionRun } from '../lib/sessionRun.js';
import { labelsFor } from '../lib/itemCore.js';
import { fmtDay } from '../lib/dates.js';
import {
  QUESTIONS, CONTEXT_TITLE, noteKey, pulseRows, rowTitle, sessionTeam, themeWork, groupNotes, topicGroups, dayOf
} from '../lib/council.js';
import { listCouncilNotes, saveCouncilNote } from '../lib/councilData.js';
import Section from './Section.jsx';
import { Loading } from './ui.jsx';
import { nameOf, useNotes, NoteBox, Raise, Raised } from './noteParts.jsx';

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

  if (!ready) return <Loading />;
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
            <Raised ctx={ctx} items={raised} />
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

/** A session's shared notes, to read: on its recap. */
export function CouncilNotes({ ctx, iterationId }) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    let on = true;
    ctx.ensure?.('strategy')?.catch?.(() => {});
    listCouncilNotes([iterationId]).then((l) => on && setRows(l)).catch(() => on && setRows([]));
    return () => { on = false; };
  }, [iterationId]);
  const word = labelsFor(ctx.org).theme.one;
  const sessions = [{ id: iterationId }];
  const groups = groupNotes(rows, { sessions, themes: ctx.strategy?.themes, word });
  const context = topicGroups(rows, { sessions });
  return (
    <>
      {groups.length > 0 && (
        <Section k="session.council" title="Progress, relevance, and mood">
          <Written ctx={ctx} groups={groups} headed={(g) => groups.length > 1 || !!g.id} />
        </Section>
      )}
      {context.length > 0 && (
        <Section k="session.context" title={CONTEXT_TITLE}>
          <Written ctx={ctx} groups={context} headed={() => true} />
        </Section>
      )}
    </>
  );
}

function Written({ ctx, groups, headed }) {
  return (
    <div className="crecaps">
      {groups.map((g) => (
        <div key={g.id ?? 'general'} className="crtheme">
          {headed(g) && <h5>{g.title}</h5>}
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
  );
}
