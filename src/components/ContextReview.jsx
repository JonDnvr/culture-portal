import React, { useRef, useState } from 'react';
import { useSessionRun } from '../lib/sessionRun.js';
import { TOPICS, TOPIC_QUESTIONS, noteKey, contextFrom } from '../lib/council.js';
import { saveCouncilNote } from '../lib/councilData.js';
import { useNotes, NoteBox, Raise, Raised } from './noteParts.jsx';

/**
 * The three-year context (R11.9.1): employees, customers, suppliers and
 * competitors, one group at a time, with three shared notes each.
 */
export default function ContextReview({ ctx }) {
  const run = useSessionRun();
  const execute = !!ctx.org.execute_enabled;
  const [topic, setTopic] = useState(TOPICS[0].key);
  const { rows: notes, put, error } = useNotes(run?.id ?? null);
  const runNow = useRef(run);
  runNow.current = run;
  const editable = !!run && run.running !== false;

  const group = TOPICS.find((t) => t.key === topic);
  const from = contextFrom(group.label);
  const raised = run?.id && execute
    ? (ctx.items ?? []).filter((i) => i.kind === 'issue' && !i.archived && i.source_iteration_id === run.id && String(i.body ?? '').startsWith(from)) : [];
  const written = (key) => TOPIC_QUESTIONS.some((q) => notes[noteKey(null, q.key, key)]?.body?.trim());

  const save = (key, question) => async (body, was) => {
    const iterationId = await runNow.current.ensure();
    const r = await saveCouncilNote({ iterationId, themeId: null, topic: key, question, body, was });
    if (r.note) put([r.note]);
    return r;
  };

  return (
    <div className="cpulse">
      {!run && <p className="meta">Talk these through. Notes are written while it runs in a session.</p>}
      {error && <p className="err" role="alert">The notes didn't load. {error}</p>}
      <div className="seg cxgroups" role="group" aria-label="Group">
        {TOPICS.map((t) => (
          <button key={t.key} type="button" aria-pressed={t.key === topic} onClick={() => setTopic(t.key)}>
            {t.label}{written(t.key) && <><span className="cxmark" aria-hidden="true" /><span className="srword">, has notes</span></>}
          </button>
        ))}
      </div>
      <section className="cptheme" aria-label={group.label}>
        <div className="cphead">
          <h4>{group.label}</h4>
          {editable && execute && <Raise key={topic} ctx={ctx} run={run} about={group.label} body={from} />}
        </div>
        <Raised ctx={ctx} items={raised} />
        <div className="cpnotes">
          {TOPIC_QUESTIONS.map((q) => (
            <NoteBox key={`${topic}-${q.key}`} ctx={ctx} q={q} about={group.label} editable={editable} said={!!run} id={`cx-${topic}-${q.key}`}
              holdKey={`${ctx.org.id}|${ctx.userId}|${run?.id ?? 'new'}|${noteKey(null, q.key, topic)}`}
              row={notes[noteKey(null, q.key, topic)]} save={save(topic, q.key)} />
          ))}
        </div>
      </section>
      {editable && <p className="meta">Everyone here sees what's written. A note saves when you leave its box.</p>}
    </div>
  );
}
