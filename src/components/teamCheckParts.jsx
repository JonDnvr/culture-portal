// A Team Culture Check result, in pieces: the Survey screen and the panel
// beside a plan use these.
import React from 'react';
import { QS, SECS, SEC_ORDER } from '../checks/questions.js';
import { QS as CULTURE_QS, CS } from '../checks/cultureQuestions.js';

export const one = (v) => (v == null ? '—' : Number(v).toFixed(1));
const HH = [['heart', 'Heart'], ['head', 'Head']];
const PARTS = {
  team: [...HH, ...SEC_ORDER.map((k) => [k, SECS[k].name])],
  culture: [...HH, ...CS.map((c) => [c.key, c.name]), ...['p', 'a', 'c', 't'].map((k) => [k, `PACT: ${SECS[k].name}`])]
};
const isCulture = (result) => result?.kind === 'culture';
export const itemsOf = (result) => (result?.items ?? []).map(([avg, spread], i) => ({ avg, spread, t: (isCulture(result) ? CULTURE_QS : QS)[i].title, i }));
export const lowestOf = (result) => [...itemsOf(result)].sort((a, b) => a.avg - b.avg).slice(0, 3);

/** The issue a low rating starts from. */
export const issueFrom = (r, x) => ({
  kind: 'issue', level: 'team', team_id: r.team, title: `${r.teamName}: ${x.t}`.slice(0, 200),
  body: `From the Team Culture Check "${r.label}".`
});

function Delta({ now, before }) {
  if (now == null || before == null) return null;
  const d = Math.round((now - before) * 10) / 10;
  return <span className="meta"> {d === 0 ? 'no change' : `${d > 0 ? 'up' : 'down'} ${Math.abs(d).toFixed(1)}`}</span>;
}

/** The area averages, each with its change since the survey before. */
export function Areas({ result, before }) {
  return (
    <>
      <div className="tablewrap"><table>
        <thead><tr><th>Area</th><th>Average out of 5</th></tr></thead>
        <tbody>{PARTS[isCulture(result) ? 'culture' : 'team'].map(([k, name]) => (
          <tr key={k}><td className="name">{name}</td><td>{one(result[k])}<Delta now={result[k]} before={before?.result?.[k]} /></td></tr>
        ))}</tbody>
      </table></div>
      {before && <p className="meta">Change is since {before.label}.</p>}
    </>
  );
}

/** The three lowest rated; `action` draws what can be done with each. */
export function Lowest({ result, action = null }) {
  return (
    <ul className="tclow">{lowestOf(result).map((x) => (
      <li key={x.i}><span>{x.t}</span> <strong>{one(x.avg)}</strong> {action?.(x)}</li>
    ))}</ul>
  );
}
