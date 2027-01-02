import React, { useEffect, useState } from 'react';
import { listTeamChecks, listMyTeamChecks } from '../lib/api.js';
import { keepsKind } from '../lib/itemCore.js';
import { beforeOf, checkLinks, PRIVATE_CHECK } from '../lib/teamChecks.js';
import { Areas, Lowest, itemsOf, issueFrom } from '../components/teamCheckParts.jsx';
import { fmtDay } from '../lib/dates.js';
import { Loading } from '../components/ui.jsx';
import SearchPick from '../components/SearchPick.jsx';

/**
 * The Team Culture Check, which runs in the surveys app at /checks: take it, run it for a team, and read combined
 * results once 3 people have answered. Leaders and admins see every team's; a member sees the surveys they run. Single
 * answers and comments never reach the portal.
 */
const HOME = '/checks';

export default function TeamChecks({ ctx }) {
  const { org, role, teams, myTeams } = ctx;
  const leads = role !== 'member';
  const choices = (leads ? teams : myTeams) ?? [];
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState([]);   // surveys my teams have open
  const [err, setErr] = useState('');
  const [team, setTeam] = useState('');
  useEffect(() => {
    let on = true;
    listTeamChecks(org.id).then((r) => on && setRows(r ?? [])).catch((e) => on && setErr(e.message));
    // Without it, taking it privately is still there.
    listMyTeamChecks(org.id).then((r) => on && setOpen(checkLinks(r).teams)).catch(() => {});
    return () => { on = false; };
  }, [org.id]);

  return (
    <section className="teamchecks">
      <div className="sectionhead"><h2>Team Culture Check</h2></div>
      <div className="panel">
        <p>The Team Culture Check is 24 questions on how a team works together, about 8 minutes. It opens in the surveys app with your same sign-in.</p>
        {open.map((s) => (
          <div key={s.href} className="btnrow">
            <span><b>{s.team}</b> has a survey open. Answer once.</span>
            <a className="btn" href={s.href}>Take it</a>
          </div>
        ))}
        <div className="btnrow"><a className="btn ghost" href={PRIVATE_CHECK}>Take it yourself</a><a className="btn ghost" href="/checks?account=1">My surveys</a></div>
        <p className="meta">A private result is yours alone. It isn't added to a team. Your personal surveys are in My surveys.</p>
      </div>
      <div className="panel">
        <h3>Run it for a team</h3>
        {choices.length ? (
          <>
            <p className="meta">{leads ? 'Leaders and admins' : 'You and your leaders'} see combined scores once 3 people have answered. Where fewer than 3 people were asked, as soon as one answers.</p>
            <div className="btnrow">
              <SearchPick value={team} onChange={setTeam} label="Team to survey" placeholder="Choose a team" items={choices.map((t) => ({ id: t.id, name: t.name }))} />
              {team
                ? <a className="btn" href={`${HOME}?team=${team}`}>Set up the survey</a>
                : <button className="btn" disabled>Set up the survey</button>}
            </div>
          </>
        ) : <p className="meta">{leads ? 'There are no teams yet.' : 'Join a team from My teams to run it for one.'}</p>}
        {/* The surveys app's own setup, with no team chosen. */}
        <p className="meta"><a className="xlink" href={`${HOME}?team=none`}>Run one for another group</a></p>
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      {!err && rows == null && <Loading />}
      {leads && rows?.length === 0 && <div className="empty">No team results yet. They show here once 3 people on a team have answered, or one where fewer than 3 were asked.</div>}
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
      {!res ? <div className="empty">{r.small ? 'Scores show as soon as someone answers.' : 'Scores show once 3 people have answered.'}</div> : (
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
