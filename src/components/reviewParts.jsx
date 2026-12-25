import React, { useState } from 'react';
import { KIND_LABEL, todayISO } from '../lib/periods.js';
import { versionName, EMPTY_DATA } from '../lib/versions.js';
import { ended } from '../lib/reviews.js';
import { useSessionRun } from '../lib/sessionRun.js';
import { fmtDay } from '../lib/dates.js';
import { usePeriodData } from './PeriodBar.jsx';
import { Loading } from './ui.jsx';

/** A review's frame: one tab per horizon, then `children` once the numbers are in. */
export function ReviewFrame({ ctx, horizons, what, children }) {
  const [tab, setTab] = useState(null);
  const kind = horizons.includes(tab) ? tab : horizons[0];
  const run = useSessionRun();
  const [data, reload, failed] = usePeriodData(ctx.org.id, { live: !!run?.running });
  return (
    <div className="rv">
      {horizons.length > 1 && (
        <div className="tabs sub rv-tabs" role="group" aria-label="Horizon">
          {horizons.map((h) => <button key={h} type="button" className="tab" aria-pressed={h === kind} onClick={() => setTab(h)}>{KIND_LABEL[h]}</button>)}
        </div>
      )}
      {data === EMPTY_DATA
        ? (failed
          ? <p className="quiet">Couldn't load {what}. <button type="button" className="xlink" onClick={() => reload(true)}>Try again</button></p>
          : <Loading />)
        : children({ kind, data, reload, run })}
    </div>
  );
}

/** Which period is under review, and whether it is closed, ended or under way. */
export function PeriodPick({ ctx, id, kind, list, v, onPick, children }) {
  return (
    <div className="rv-head">
      <label className="meta" htmlFor={id}>{KIND_LABEL[kind]}</label>
      <select id={id} className="field inline" value={v.id} onChange={(e) => onPick(e.target.value)}>
        {list.map((x) => (
          <option key={x.id} value={x.id}>
            {versionName(x, ctx.org, null, { withDate: false })}
            {x.status === 'closed' ? ` (closed ${fmtDay(x.ends_on)})` : ended(x, ctx.org, todayISO()) ? ' (ended, not closed)' : ' (under way)'}
          </option>
        ))}
      </select>
      {children}
    </div>
  );
}
