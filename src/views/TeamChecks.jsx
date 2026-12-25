import React, { useEffect, useState } from 'react';
import { listTeamChecks } from '../lib/api.js';
import { keepsKind } from '../lib/itemCore.js';
import { QS, SECS, SEC_ORDER } from '../checks/questions.js';
import { fmtDay } from '../lib/dates.js';
import { Loading } from '../components/ui.jsx';

/**
 * Combined results of the Team Culture Check, which runs in the surveys app at /checks. Leaders and admins see
 * averages for a team once 3 people have answered. Single answers and comments never reach the portal.
 */
const HOME = '/checks';
const one = (v) => (v == null ? '—' : Number(v).toFixed(1));
const PARTS = [['heart', 'Heart'], ['head', 'Head'], ...SEC_ORDER.map((k) => [k, SECS[k].name])];

function Delta({ now, before }) {
  if (now == null || before == null) return null;
  const d = Math.round((now - before) * 10) / 10;
  return <span className="meta"> {d === 0 ? 'no change' : `${d > 0 ? 'up' : 'down'} ${Math.abs(d).toFixed(1)}`}</span>;
}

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
        <a className="btn ghost" href={HOME}>Take it yourself</a>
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
      {rows?.map((r, i) => <Result key={r.id} r={r} canRaise={keepsKind(ctx.org, 'issue')} before={rows.slice(i + 1).find((x) => x.team === r.team && x.result)} />)}
    </section>
  );
}

function Result({ r, before, canRaise }) {
  const res = r.result;
  const items = (res?.items ?? []).map(([avg, spread], i) => ({ avg, spread, t: QS[i].title, i }));
  const low = [...items].sort((a, b) => a.avg - b.avg).slice(0, 3);
  const apart = [...items].sort((a, b) => b.spread - a.spread).filter((x) => x.spread > 0).slice(0, 3);
  const raise = (x) => window.dispatchEvent(new CustomEvent('cp-new-item', { detail: { seed: {
    kind: 'issue', level: 'team', team_id: r.team, title: `${r.teamName}: ${x.t}`.slice(0, 200),
    body: `From the Team Culture Check "${r.label}".` } } }));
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
          <div className="tablewrap"><table>
            <thead><tr><th>Area</th><th>Average out of 5</th></tr></thead>
            <tbody>{PARTS.map(([k, name]) => (
              <tr key={k}><td className="name">{name}</td><td>{one(res[k])}<Delta now={res[k]} before={before?.result?.[k]} /></td></tr>
            ))}</tbody>
          </table></div>
          {before && <p className="meta">Change is since {before.label}.</p>}
          <h4>Lowest rated</h4>
          <ul className="tclow">{low.map((x) => (
            <li key={x.i}><span>{x.t}</span> <strong>{one(x.avg)}</strong> {canRaise && <button type="button" className="btn ghost small" onClick={() => raise(x)}>Raise an issue</button>}</li>
          ))}</ul>
          {apart.length > 0 && <p className="meta">People see these most differently: {apart.map((x) => x.t).join(', ')}.</p>}
        </>
      )}
      {r.code && <div className="btnrow"><a className="btn ghost small" href={`${HOME}?results=${encodeURIComponent(r.code)}`}>{res ? 'Open the full result' : 'Open the survey'}</a></div>}
    </div>
  );
}
