import React, { useEffect, useState } from 'react';
import { listTeamChecks } from '../lib/api.js';
import { keepsKind } from '../lib/itemCore.js';
import { beforeOf } from '../lib/teamChecks.js';
import { Areas, Lowest, itemsOf, issueFrom } from '../components/teamCheckParts.jsx';
import { fmtDay } from '../lib/dates.js';
import { Loading } from '../components/ui.jsx';

/**
 * Combined results of the Team Culture Check, which runs in the surveys app at /checks. Leaders and admins see
 * averages for a team once 3 people have answered. Single answers and comments never reach the portal.
 */
const HOME = '/checks';

export default function TeamChecks({ ctx }) {
  const { org, role, teams } = ctx;
  const leads = role !== 'member';
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [team, setTeam] = useState('');
  useEffect(() => {
    if (!leads) return undefined;
    let on = true;
    listTeamChecks(org.id).then((r) => on && setRows(r ?? [])).catch((e) => on && setErr(e.message));
    return () => { on = false; };
  }, [org.id, leads]);

  const start = (
    <div className="panel">
      <p>The Team Culture Check is 24 questions on how a team works together, about 8 minutes. It opens in the surveys app with your same sign-in.</p>
      <div className="btnrow">
        {leads && (
          <select className="field" style={{ width: 'auto' }} aria-label="Team to survey" value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">Choose a team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        {leads && (team
          ? <a className="btn" href={`${HOME}?team=${team}`}>Set up the survey</a>
          : <button className="btn" disabled>Set up the survey</button>)}
        <a className="btn ghost" href={`${HOME}?check=culture`}>Take it yourself</a>
      </div>
      <p className="meta">Your own results stay private to you.</p>
    </div>
  );

  return (
    <section className="teamchecks">
      <div className="sectionhead"><h2>Team Culture Check</h2></div>
      {start}
      {!leads && <p className="meta">Leaders and admins see a team's combined scores here.</p>}
      {err && <p className="err" role="alert">{err}</p>}
      {leads && !err && rows == null && <Loading />}
      {rows?.length === 0 && <div className="empty">No team results yet. They show here once 3 people on a team have answered.</div>}
      {rows?.map((r, i) => <Result key={r.id} r={r} canRaise={keepsKind(ctx.org, 'issue')} before={beforeOf(rows, i)} />)}
    </section>
  );
}

function Result({ r, before, canRaise }) {
  const res = r.result;
  const apart = [...itemsOf(res)].sort((a, b) => b.spread - a.spread).filter((x) => x.spread > 0).slice(0, 3);
  const raise = (x) => window.dispatchEvent(new CustomEvent('cp-new-item', { detail: { seed: issueFrom(r, x) } }));
  return (
    <div className="panel">
      <div className="sectionhead">
        <h3>{r.teamName} · {r.label}</h3>
        <span className="note">{r.closed ? 'Closed' : 'Open, started'} {fmtDay(r.on)} · run by {r.by}</span>
      </div>
      <p className="meta">{r.responses} {r.responses === 1 ? 'person has' : 'people have'} answered{r.asked ? `, ${r.asked} invited by email` : ''}.
        {res && res.n < r.responses ? ` Scores are from the first ${res.n}. New answers count 3 at a time until it closes.` : ''}</p>
      {!res ? <div className="empty">Scores show once 3 people have answered.</div> : (
        <>
          <Areas result={res} before={before} />
          <h4>Lowest rated</h4>
          <Lowest result={res} action={canRaise ? (x) => <button type="button" className="btn ghost small" onClick={() => raise(x)}>Raise an issue</button> : null} />
          {apart.length > 0 && <p className="meta">People see these most differently: {apart.map((x) => x.t).join(', ')}.</p>}
        </>
      )}
      {r.code && <div className="btnrow"><a className="btn ghost small" href={`${HOME}?results=${encodeURIComponent(r.code)}`}>{res ? 'Open the full result' : 'Open the survey'}</a></div>}
    </div>
  );
}
