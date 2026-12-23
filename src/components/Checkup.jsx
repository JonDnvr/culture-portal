import React, { useEffect } from 'react';

/** How many of the latest sessions are read, and how few runs say too little. */
const LAST = 12;
const ENOUGH = 3;

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mins = (seconds) => Math.max(1, Math.round(seconds / 60));

/**
 * How often each ritual runs in this rhythm, and its real time against its
 * plan, from the sessions that were run with the clock. `sessions` are the
 * rhythm's own, newest first, and only the ones this person may see.
 */
export default function Checkup({ ctx, sessions, agenda }) {
  const held = sessions.filter((s) => !s.is_draft && !s.archived && s.status !== 'live' && s.status !== 'open').slice(0, LAST);
  // Older sessions arrive without their blocks; ask for the rest.
  const slim = held.some((s) => s.slim);
  useEffect(() => { if (slim) ctx.ensure?.('history').catch(() => {}); }, [slim]);
  if (slim) return <p className="meta">Reading earlier sessions…</p>;

  const timed = held.filter((s) => (s.live_blocks ?? []).some((b) => b.seconds > 0));
  if (!timed.length) return <p className="meta">No timed sessions yet. Start one with Run, and how long each ritual takes shows here.</p>;

  const rituals = ctx.allRituals ?? ctx.rituals ?? [];
  const onAgenda = agenda.filter((x) => x.part === 'meeting');
  const ids = [...new Set([...onAgenda.map((x) => x.ritual.id), ...timed.flatMap((s) => s.live_blocks.map((b) => b.ritual_id))])];
  const rows = ids.map((id) => {
    const listed = timed.map((s) => s.live_blocks.find((b) => b.ritual_id === id)).filter(Boolean);
    // Clicking past a block leaves a few seconds behind; that isn't running it.
    const ran = listed.filter((b) => !b.skipped && b.seconds >= 30);
    const slot = onAgenda.find((x) => x.ritual.id === id);
    const planned = slot?.min ?? (listed.some((b) => b.min) ? median(listed.filter((b) => b.min).map((b) => b.min)) : null);
    return {
      id, name: slot?.ritual.name ?? rituals.find((r) => r.id === id)?.name, planned,
      ran: ran.length, of: listed.length, off: !slot,
      usual: ran.length >= ENOUGH ? mins(median(ran.map((b) => b.seconds))) : null
    };
  }).filter((x) => x.name);

  const lengths = timed.map((s) => s.run_seconds).filter((n) => n > 0);
  const plan = onAgenda.reduce((n, x) => n + (x.min ?? 0), 0);
  return (
    <>
      <p className="meta">
        From the last {timed.length} timed {timed.length === 1 ? 'session' : 'sessions'}.
        {timed.length < ENOUGH ? ` That is too few to say much; ${ENOUGH} or more will.` : lengths.length >= ENOUGH && plan ? ` A session usually runs ${mins(median(lengths))} min, planned ${plan}.` : ''}
      </p>
      <table className="checkup">
        <thead><tr><th scope="col">Ritual</th><th scope="col">Ran</th><th scope="col">Planned</th><th scope="col">Usually takes</th></tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.id}>
              <td>{x.name}{x.off && <span className="meta"> · not on the agenda now</span>}</td>
              <td data-h="Ran">{x.of ? `${x.ran} of ${x.of}` : 'Not yet'}</td>
              <td data-h="Planned">{x.planned ? `${x.planned} min` : 'No time set'}</td>
              <td data-h="Takes">{x.usual == null ? <span className="meta">Too few runs</span> : (
                <>
                  <span className={x.planned && x.usual > x.planned * 1.2 ? 'over' : ''}>{x.usual} min</span>
                  {x.planned && x.usual !== x.planned ? <span className="meta"> · {Math.abs(x.usual - x.planned)} {x.usual > x.planned ? 'over' : 'under'}</span> : null}
                </>
              )}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
