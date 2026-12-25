import React, { useEffect, useState } from 'react';
import { listTeamChecks } from '../lib/api.js';
import { keepsKind, labelsFor } from '../lib/itemCore.js';
import { latestResults } from '../lib/teamChecks.js';
import { useSessionRun } from '../lib/sessionRun.js';
import { fmtDay } from '../lib/dates.js';
import { Areas, Lowest, issueFrom } from './teamCheckParts.jsx';
import { Loading, useToast } from './ui.jsx';

/** Each team's latest Team Culture Check with a result, beside the plan. */
export default function TeamCheckResults({ ctx }) {
  const run = useSessionRun();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [raised, setRaised] = useState({});
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let on = true;
    listTeamChecks(ctx.org.id).then((r) => on && setRows(r ?? [])).catch((e) => on && setErr(e.message));
    return () => { on = false; };
  }, [ctx.org.id]);

  if (err) return <p className="err" role="alert">The results didn't load. {err}</p>;
  if (!rows) return <Loading />;
  const teams = latestResults(rows);
  if (!teams.length) {
    return (
      <p className="meta">No team results yet.{' '}
        {run
          // Leaving the session would stop it for you: the screen opens beside it.
          ? <a className="xlink" href="/survey?check=team" target="_blank" rel="noopener">Open the Survey screen (new tab)</a>
          : <button type="button" className="xlink" onClick={() => { window.__cpSurveyTab = 'team'; ctx.goto('conviction'); }}>Open the Survey screen</button>}
      </p>
    );
  }

  const issue = labelsFor(ctx.org).issue.one.toLowerCase();
  const raise = async (r, x, key) => {
    const seed = issueFrom(r, x);
    // In a session the issue belongs to it; otherwise the form opens, filled in.
    if (!run) { window.dispatchEvent(new CustomEvent('cp-new-item', { detail: { seed } })); return; }
    setBusy(key);
    try {
      await run.raise({ ...seed, issue_type: 'blocker', owner_id: ctx.userId, behavior_ids: [] });
      setRaised((c) => ({ ...c, [key]: true }));
      toast(`Raised: ${seed.title}`);
    } catch (e) { toast(e.message); }
    setBusy('');
  };

  return teams.map(({ r, before }) => (
    <div key={r.id} className="tcteam">
      <p><b>{r.teamName}</b> · {r.label}</p>
      <p className="meta">{r.closed ? 'Closed' : 'Open, started'} {fmtDay(r.on)} · {r.responses} {r.responses === 1 ? 'person has' : 'people have'} answered
        {r.result.n < r.responses ? `. Scores are from the first ${r.result.n}.` : ''}</p>
      <Areas result={r.result} before={before} />
      <div className="partlabel">Lowest rated</div>
      <Lowest result={r.result} action={keepsKind(ctx.org, 'issue') ? (x) => {
        const key = `${r.id}-${x.i}`;
        return raised[key] ? <span className="meta">Raised</span> : (
          <button type="button" className="btn ghost small" disabled={busy === key} aria-label={`Raise an ${issue}: ${r.teamName}, ${x.t}`} onClick={() => raise(r, x, key)}>Raise an {issue}</button>
        );
      } : null} />
    </div>
  ));
}
