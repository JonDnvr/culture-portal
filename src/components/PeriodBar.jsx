import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, useToast, Pencil } from './ui.jsx';
import OwnerField from './OwnerField.jsx';
import PersonPicker from './PersonPicker.jsx';
import { listPeriodData, closeVersion, reviseVersion, renameVersion, planAhead, setVersionArchived } from '../lib/api.js';
import {
  KINDS, KIND_LABEL, shift, todayISO, score, zone, fmtNum, fmtWeek, CODES, CODE_ORDER, INIT_STATUS, initiativeStatus, allComplete
} from '../lib/periods.js';
import {
  versionsOf, versionName, fiscalOf, overdue, startsLater, currentOf, EMPTY_DATA
} from '../lib/versions.js';
import { thenFor, thenAfter, combinedAway, measureSuggestion, redated, closeDateDefault, nextStart, longDay, closedDuring, rockAsOf } from '../lib/reviews.js';
import { labelsFor, personName } from './items.jsx';
import { fmtDay } from '../lib/dates.js';
import { numberFrom } from '../lib/calc.js';
import { MilesAsk } from './MilesAskButton.jsx';

const fmtDate = fmtDay;

/** Where a version stands, in a few words. */
function versionState(v, org) {
  if (!v) return { key: 'none', label: '' };
  if (v.status === 'closed' && v.archived) return { key: 'archived', label: `Archived · ${fmtDate(v.ends_on)}` };
  if (v.status === 'closed') return { key: 'closed', label: `Closed ${fmtDate(v.ends_on)}${v.revised_at ? ', revised' : ''}` };
  if (v.status === 'ahead') return { key: 'ahead', label: 'Ahead, for planning' };
  if (startsLater(v)) return { key: 'current', label: `Current from ${fmtDate(v.starts_on)}` };
  return { key: overdue(v, org) ? 'ended' : 'current', label: overdue(v, org) ? `Current; ${fiscalOf(v, org).label} ended ${fmtDate(fiscalOf(v, org).end)}` : `Current since ${fmtDate(v.starts_on)}` };
}

/**
 * Quarter / Year / 3-year, then the version: back through closed ones,
 * forward to the one ahead. Leaders, champions and admins close the current
 * version on any date, plan one ahead, revise a close, and rename any.
 */
/**
 * A rock's weekly code. The open list shows each code with its meaning
 * (R Blocked); the closed box shows only the letter.
 */
export function CodeSelect({ code, onChange, label }) {
  return (
    <span className="codepick">
      <span className={`codesel faux ${code ? `c-${code}` : 'c-none'}`} aria-hidden="true">{code ?? '·'}</span>
      <select value={code ?? ''} onChange={(e) => onChange(e.target.value)} aria-label={label} title={code ? CODES[code].label : 'No code'}>
        <option value="">· No code</option>
        {CODE_ORDER.map((c) => <option key={c} value={c}>{c} {CODES[c].label}</option>)}
      </select>
    </span>
  );
}

/**
 * The same compact picker for any short choice in a list (an issue's
 * priority or status): the box shows the short form, the open list the meaning.
 */
export function PickBox({ value, options, onChange, label, cls = '', plain = false }) {
  const cur = options.find(([v]) => String(v) === String(value ?? ''));
  return (
    <span className="codepick">
      <span className={`codesel faux wide ${cls}`} aria-hidden="true">{cur?.[1] ?? '·'}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} aria-label={label} title={cur?.[2] ?? ''}>
        {options.map(([v, sh, lg]) => <option key={v} value={v} disabled={v === '' && plain}>{plain || sh === lg ? lg : `${sh} ${lg}`}</option>)}
      </select>
    </span>
  );
}

/**
 * An owner, changed right in the list: the box shows the first eight letters
 * of the name, the list shows everyone who can own it.
 */
export function OwnerPick({ ctx, id, canSet, onChange, label = 'Owner' }) {
  if (!canSet) return <Owner8 ctx={ctx} id={id} />;
  return <OwnerField ctx={ctx} compact value={id} onChange={(v) => { if (v !== id) onChange(v); }} label={label} />;
}

/** A due date, changed right in the list. Moving it is how a commitment is moved. */
export function DueCell({ value, canSet, onChange, label = 'Due' }) {
  if (!canSet) return <>{value ? fmtShortDay(value) : <span className="gap">&mdash;</span>}</>;
  return (
    <input type="date" className="field inline duecell" value={value ?? ''} aria-label={label}
      onChange={(e) => { if (e.target.value && e.target.value !== value) onChange(e.target.value); }} />
  );
}
const fmtShortDay = (d) => { const [, m, dd] = String(d).split('-'); return `${Number(m)}/${Number(dd)}`; };

const SHORT_KIND = { quarter: 'Qtr', year: 'Yr', three_year: '3 Yr' };

export function VersionBar({ ctx, scope, kind, setKind, version, setVersionId, data, onChanged, newButton }) {
  const [dialog, setDialog] = useState(null);       // 'close' | 'revise'
  const [renaming, setRenaming] = useState(null);
  const toast = useToast();
  const all = versionsOf(data, scope, kind);
  const at = all.findIndex((v) => v.id === version?.id);
  const st = versionState(version, ctx.org);
  const lead = ctx.canLead;
  const hasAhead = all.some((v) => v.status === 'ahead');
  const closed = all.filter((v) => v.status === 'closed').reverse();

  const ahead = async () => {
    try { const id = await planAhead(ctx.org.id, scope, kind); await onChanged(); setVersionId(id); } catch (e) { toast(e.message); }
  };
  const archive = async () => {
    try { await setVersionArchived(version.id, !version.archived); await onChanged(); } catch (e) { toast(e.message); }
  };
  const rename = async () => {
    try { await renameVersion(version.id, renaming.trim()); setRenaming(null); await onChanged(); } catch (e) { toast(e.message); }
  };

  return (
    <div className="periodbar">
      <div className="periodnav periodrow">
        <div className="tabs sub segtabs" role="group" aria-label="Horizon">
          {KINDS.map((k) => (
            <button key={k} className="tab" aria-pressed={kind === k} title={KIND_LABEL[k]} onClick={() => { setKind(k); setVersionId(null); }}>{SHORT_KIND[k]}</button>
          ))}
        </div>
        {version && <>
          <button className="btn ghost small" disabled={at <= 0} onClick={() => setVersionId(all[at - 1].id)} aria-label="Earlier version">‹</button>
          {renaming !== null
            ? <form className="renameform" onSubmit={(e) => { e.preventDefault(); rename(); }}>
              <input className="field inline" value={renaming} autoFocus aria-label="Version name" placeholder={fiscalOf(version, ctx.org).label}
                onChange={(e) => setRenaming(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)} />
              <button className="btn small">Save</button>
              <button type="button" className="xlink" onClick={() => setRenaming(null)}>Cancel</button>
            </form>
            : <span className="periodlabel">{versionName(version, ctx.org, all, { withDate: false })}
              {lead && <button className="pencil" title="Rename this version" aria-label="Rename this version" onClick={() => setRenaming(version.name ?? '')}><Pencil /></button>}
            </span>}
          <button className="btn ghost small" disabled={at >= all.length - 1} onClick={() => setVersionId(all[at + 1].id)} aria-label="Later version">›</button>
          <span className={`statechip ${st.key === 'archived' ? 'st-archived' : st.key === 'closed' ? 'st-closed' : st.key === 'ended' ? 'st-warn' : st.key === 'current' ? 'st-good' : ''}`}>{st.label}</span>
          {version.status !== 'current' && <button className="xlink" onClick={() => setVersionId(null)}>Back to current</button>}
          {closed.length > 0 && (
            <select className="field inline" aria-label="Closed versions" value="" onChange={(e) => e.target.value && setVersionId(e.target.value)}>
              <option value="">History ({closed.length})</option>
              {closed.map((v) => <option key={v.id} value={v.id}>{versionName(v, ctx.org, all)}{v.archived ? ' (archived)' : ''}</option>)}
            </select>
          )}
          <span className="barbtns">
            {lead && version.status === 'current' && !hasAhead && <button className="btn ghost small" onClick={ahead}>Plan ahead</button>}
            {lead && version.status === 'current' && <button className="btn ghost small" onClick={() => setDialog('close')}>Close period</button>}
            {lead && version.status === 'closed' && <button className="btn ghost small" onClick={() => setDialog('revise')}>Revise close</button>}
            {lead && version.status === 'closed' && (
              <button className="btn ghost small" onClick={archive}
                title={version.archived ? 'Show it again in the trailing closes and to Miles' : 'Keep it in History, but leave it out of the trailing closes on Year and 3-year views and out of what Miles reads'}>
                {version.archived ? 'Restore' : 'Archive'}
              </button>
            )}
            {newButton}
          </span>
        </>}
        {!version && <span className="barbtns">{newButton}</span>}
      </div>
      {version?.status === 'current' && overdue(version, ctx.org) && (
        <p className="meta closehint">{fiscalOf(version, ctx.org).label} ended {fmtDate(fiscalOf(version, ctx.org).end)}. Close it when you're ready{lead ? '' : '; a leader, champion, or admin closes it'}. Nothing is locked until then.</p>
      )}
      {version?.status === 'closed' && version.archived && (
        <p className="meta closehint archivedhint">Archived. It stays here in History, but it is left out of the trailing closes on Year and 3-year views and out of what Miles reads. Restore brings it back.</p>
      )}
      {version?.status === 'ahead' && (
        <p className="meta closehint">Planning only. This goes live when {versionName(currentOf(data, scope, kind), ctx.org, all)} closes.</p>
      )}
      {dialog && <FinalDialog ctx={ctx} mode={dialog} scope={scope} version={version} data={data}
        onClose={() => setDialog(null)} onDone={async () => { setDialog(null); await onChanged(); setVersionId(null); }} />}
    </div>
  );
}

/* ------------------------------------------------------------ closing and revising */

const OPEN = (s) => !['done', 'cancelled', 'dropped', 'solved', 'carried'].includes(s);
const THEME_STATUS = { on: 'On track', risk: 'At risk', off: 'Off track', done: 'Achieved' };

/**
 * What closes with a version, each with its suggested final value or status. A
 * measure starts from the final typed in the goal review, when there is one.
 * `picks` is what a review chose for open rocks or initiatives.
 */
function finalRows(ctx, scope, v, data, picks = {}, date) {
  if (scope === 'measures') {
    const values = data.values ?? [];
    return (ctx.measures ?? []).filter((m) => m.active !== false || v.final?.measures?.[m.id]).map((m) => {
      const prev = v.final?.measures?.[m.id];
      const s = v.status === 'closed' ? null : measureSuggestion(m, v, values, ctx.org, date);
      const g = (data.goals ?? []).find((x) => x.measure_id === m.id && x.version_id === v.id);
      return { id: m.id, m, latest: s?.latest ?? null, bands: g ?? prev?.bands ?? null,
        value: prev ? String(prev.value ?? '') : s?.value ?? '', carry: prev?.carry !== false };
    });
  }
  if (v.kind === 'quarter') {
    return (ctx.items ?? []).filter((i) => i.kind === 'rock' && i.version_id === v.id && !combinedAway(i) && (!i.archived || v.final?.rocks?.[i.id]) && (v.status === 'closed' || i.state !== 'carried' || v.final?.rocks?.[i.id]))
      .map((x) => {
        const r = v.status === 'closed' ? x : rockAsOf(x, data.weeks, date);
        const prev = v.final?.rocks?.[r.id];
        const code = prev?.code ?? r.status_code ?? (r.state === 'done' ? 'C' : '');
        const pick = OPEN(r.state) ? picks[r.id] : undefined;
        return { id: r.id, r, open: OPEN(r.state), code: pick === 'done' ? 'C' : pick === 'drop' ? 'D' : code,
          disposition: pick ?? thenFor({ code, state: 'open' }) };
      });
  }
  if (v.kind === 'year') {
    const q = currentOf(data, 'rocks', 'quarter');
    return (ctx.strategy?.initiatives ?? []).filter((i) => !i.is_default && i.version_id === v.id && (i.active !== false || v.final?.initiatives?.[i.id])).map((ini) => {
      const prev = v.final?.initiatives?.[ini.id];
      const rocks = (ctx.items ?? []).filter((r) => r.kind === 'rock' && !combinedAway(r) && r.initiative_id === ini.id && r.version_id === q?.id && !['carried', 'dropped'].includes(r.state));
      const s = initiativeStatus(rocks);
      const pick = ini.state === 'open' ? picks[ini.id] : undefined;
      return { id: ini.id, ini, open: ini.state === 'open', status: prev?.status ?? (ini.state === 'done' || pick === 'done' ? 'done' : s === 'none' ? '' : s),
        disposition: pick ?? (allComplete(rocks) ? 'done' : 'carry') };
    });
  }
  // A theme closed during this period in the theme review still belongs to its record.
  const closedNow = (t) => closedDuring(data, v, t, todayISO());
  return (ctx.strategy?.themes ?? []).filter((t) => t.active || v.final?.themes?.[t.id] || closedNow(t)).map((t) => {
    const prev = v.final?.themes?.[t.id];
    const how = closedNow(t) ? { achieved: 'done', not_achieved: 'off' }[t.closed_as] : '';
    return { id: t.id, t, status: prev?.status ?? how ?? '', success_outcome: prev?.success_outcome ?? t.success_outcome ?? '' };
  });
}

// A typed value, or a calculation such as =(1+2)/3 (R10.11).
const num = (s) => (s === '' || s == null ? null : numberFrom(s) ?? NaN);

function ThenSelect({ title, value, nextName, onChange }) {
  return (
    <select className="field inline" value={value} aria-label={`${title}: then`} onChange={(e) => onChange(e.target.value)}>
      <option value="carry">Carry into {nextName}</option><option value="done">Close as done</option><option value="drop">Close as dropped</option>
    </select>
  );
}

/**
 * Close the current version (a date, the fiscal period it counts as, a name,
 * and each final value or status, suggested from the latest entered), or
 * revise a closed one's final values and statuses.
 */
export function FinalDialog({ ctx, mode, scope, version: v, data, picks, onClose, onDone }) {
  const labels = labelsFor(ctx.org);
  const closing = mode === 'close';
  const planned = fiscalOf(v, ctx.org);
  const [date, setDate] = useState(() => closeDateDefault(v, todayISO()));
  const [name, setName] = useState(v.name ?? '');
  const [rows, setRows] = useState(() => finalRows(ctx, scope, v, data, picks, date));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (id, k, val) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [k]: val } : r)));
  // The numbers and rock statuses offered follow the close date.
  const changeDate = (d) => {
    setDate(d);
    if (closing && scope === 'measures' && d >= v.starts_on) setRows((rs) => redated(rs, v, data.values, ctx.org, d));
    if (closing && scope === 'rocks' && v.kind === 'quarter' && d >= v.starts_on) {
      setRows((rs) => finalRows(ctx, scope, v, data, picks, d).map((f) => { const old = rs.find((x) => x.id === f.id); return old?.typed ? old : f; }));
    }
  };
  // A rock's final status and what happens to it change together.
  const setCode = (id, code) => setRows((rs) => rs.map((r) => (r.id !== id ? r
    : { ...r, code, typed: true, disposition: closing && r.open ? thenAfter(r.disposition, r.code, code) : r.disposition })));
  const build = () => {
    if (scope === 'measures') {
      const measures = {};
      for (const r of rows) {
        const val = num(r.value);
        if (r.value !== '' && Number.isNaN(val)) throw new Error(`${r.m.name}: the final value must be a number.`);
        measures[r.id] = {
          value: val, bands: r.bands ? { threshold: r.bands.threshold, target: r.bands.target, stretch: r.bands.stretch } : null,
          zone: r.bands && val !== null ? zone(val, r.bands, r.m.direction) : null, score: r.bands && val !== null ? score(val, r.bands, r.m.direction) : null,
          name: r.m.name, unit: r.m.unit, direction: r.m.direction, owner_id: r.m.owner_id, theme_id: r.m.theme_id
        };
        // A close records the choice; a revision keeps what was recorded.
        if (closing || v.final?.measures?.[r.id]?.carry !== undefined) measures[r.id].carry = r.carry;
      }
      return [{ measures }, {}];
    }
    const decisions = {};
    if (v.kind === 'quarter') {
      const rocks = {};
      for (const r of rows) {
        const prev = v.final?.rocks?.[r.id];
        rocks[r.id] = { code: r.code || null, title: r.r.title, owner_id: r.r.owner_id, theme_id: r.r.theme_id, initiative_id: r.r.initiative_id,
          disposition: prev?.disposition ?? (r.open ? r.disposition : r.r.state === 'done' ? 'done' : r.r.state === 'carried' ? 'carry' : 'drop') };
        if (closing && r.open) decisions[r.id] = r.disposition;
      }
      return [{ rocks }, decisions];
    }
    if (v.kind === 'year') {
      const initiatives = {};
      for (const r of rows) {
        const prev = v.final?.initiatives?.[r.id];
        initiatives[r.id] = { status: r.status || null, title: r.ini.title, owner_id: r.ini.owner_id, theme_id: r.ini.theme_id,
          disposition: prev?.disposition ?? (r.open ? r.disposition : r.ini.state) };
        if (closing && r.open) decisions[r.id] = r.disposition;
      }
      return [{ initiatives }, decisions];
    }
    const themes = {};
    for (const r of rows) themes[r.id] = { status: r.status || null, title: r.t.title, owner_id: r.t.owner_id, success_outcome: r.success_outcome };
    return [{ themes }, {}];
  };

  const go = async () => {
    setErr('');
    if (closing && (!date || date < v.starts_on)) { setErr(`The close date can't be before ${fmtDate(v.starts_on)}, when this version started.`); return; }
    let final, decisions;
    try { [final, decisions] = build(); } catch (e) { setErr(e.message); return; }
    setBusy(true);
    try {
      if (closing) {
        await closeVersion(v.id, date, v.fiscal_start, name, final, decisions);
        // A measure not carried forward was archived with the close.
        if (scope === 'measures' && rows.some((r) => !r.carry)) await ctx.refreshItems();
      } else await reviseVersion(v.id, final, name);
      await onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  const what = scope === 'measures' ? labels.measure : v.kind === 'quarter' ? labels.rock : v.kind === 'year' ? labels.initiative : labels.theme;
  const next = closing ? (versionsOf(data, scope, v.kind).find((x) => x.status === 'ahead')) : null;
  const nextName = next ? versionName(next, ctx.org) : describeNext(v, v.fiscal_start, ctx.org);

  return (
    <Modal title={closing ? `Close this period: ${versionName(v, ctx.org, data.versions)}` : `Revise the close of ${versionName(v, ctx.org, data.versions)}`}
      onClose={onClose} wide
      footer={<>
        {err && <p className="err footerr" role="alert">{err}</p>}
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={go} disabled={busy}>{busy ? 'Saving…' : closing ? 'Close this period' : 'Save revision'}</button>
      </>}>
      {closing && (
        <div className="closedate">
          <label className="fl" htmlFor="cl-date">Close date</label>
          <input id="cl-date" type="date" className="field" value={date} min={v.starts_on} aria-describedby="cl-next" onChange={(e) => changeDate(e.target.value)} />
          <p id="cl-next" className="meta" aria-live="polite">
            {date && date >= v.starts_on
              ? `${nextName} starts ${longDay(nextStart(date))}, and becomes current.`
              : `Choose ${longDay(v.starts_on)} or later.`}
          </p>
          {v.kind === 'quarter' && date >= v.starts_on && (
            <p className="meta">Final {scope === 'measures' ? 'values' : 'statuses'} lock now. Weekly {scope === 'measures' ? 'numbers' : 'codes'} through this date can still be edited in this period; later weeks belong to {nextName}.</p>
          )}
        </div>
      )}
      <p className="meta">
        {closing
          ? <>The version stays in History, showing the final {scope === 'measures' ? 'values' : 'statuses'} below.
            {scope === 'measures' && ' Bands copy forward as a starting point.'} Later, only the final {scope === 'measures' ? 'values' : 'statuses'} and the name can be revised.</>
          : <>Only the final {scope === 'measures' ? 'values' : 'statuses'} and the name change. {v.kind === 'quarter' ? `Weekly ${scope === 'measures' ? 'numbers' : 'codes'} are edited in the period itself.` : 'Everything else stays as it closed.'}</>}
      </p>
      <div className="grid2">
        <div>
          <label className="fl" htmlFor="cl-name">Name, optional</label>
          <input id="cl-name" type="text" className="field" value={name} onChange={(e) => setName(e.target.value)}
            placeholder={planned.label} />
        </div>
      </div>

      {!rows.length && <p className="meta">No {what.many.toLowerCase()} in this version.</p>}
      {rows.length > 0 && scope === 'measures' && (
        <>
          <label className="fl">Final values. Each starts as the one typed in the goal review, otherwise {v.kind === 'quarter' ? 'the latest entered' : "the period's weeks by the measure's sum type"}{closing ? ', up to the close date' : ''}; change any that aren't the {v.kind === 'quarter' ? 'quarter' : v.kind === 'year' ? 'year' : 'period'}-end number.</label>
          <div className="tablewrap">
            <table className="mtable ptable closemeasures">
              <thead><tr><th>{labels.measure.one}</th><th className="wideonly">Owner</th>{closing && <th className="wideonly">Latest</th>}<th>Final value</th><th className="wideonly">Zone</th>{closing && <th className="carrycol">Carry forward</th>}</tr></thead>
              <tbody>
                {rows.map((r) => {
                  const val = num(r.value);
                  return (
                    <tr key={r.id}>
                      <td className="name">{r.m.name}{r.m.unit ? <span className="meta"> · {r.m.unit}</span> : null}</td>
                      <td className="wideonly"><Owner8 ctx={ctx} id={r.m.owner_id} /></td>
                      {closing && <td className="wideonly">{r.latest ? `${fmtNum(r.latest.value)} (${fmtWeek(r.latest.week_ending)})` : <span className="gap">&mdash;</span>}</td>}
                      <td><input className="numcell" inputMode="decimal" aria-label={`${r.m.name} final value`} value={r.value}
                        onChange={(e) => { const value = e.target.value; setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, value, typed: true } : x))); }} /></td>
                      <td className="wideonly"><ZoneChip z={r.bands && val !== null && !Number.isNaN(val) ? zone(val, r.bands, r.m.direction) : null}
                        s={r.bands && val !== null && !Number.isNaN(val) ? score(val, r.bands, r.m.direction) : null} /></td>
                      {closing && (
                        <td><select className="field inline" aria-label={`${r.m.name}: carry forward`} value={r.carry ? 'yes' : 'no'}
                          onChange={(e) => set(r.id, 'carry', e.target.value === 'yes')}>
                          <option value="yes">Yes</option><option value="no">No</option>
                        </select></td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {closing && <p className="meta">No archives the {labels.measure.one.toLowerCase()} for every horizon once this period closes. Its history stays, and it can be restored.</p>}
        </>
      )}
      {rows.length > 0 && scope === 'rocks' && v.kind === 'quarter' && (
        <>
          <label className="fl">Final status of each {labels.rock.one.toLowerCase()}, starting from its latest code{closing ? ', and what happens to the open ones' : ''}</label>
          <div className="tablewrap">
            <table className="mtable ptable closethen">
              <thead><tr><th>{labels.rock.one}</th><th className="wideonly">Owner</th><th>Final status</th>{closing && <th>Then</th>}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="name">{r.r.title}</td>
                    <td className="wideonly"><Owner8 ctx={ctx} id={r.r.owner_id} /></td>
                    <td>
                      <select className="field inline" value={r.code} aria-label={`${r.r.title} final status`} onChange={(e) => setCode(r.id, e.target.value)}>
                        <option value="">No status</option>
                        {CODE_ORDER.map((c) => <option key={c} value={c}>{c} · {CODES[c].label}</option>)}
                      </select>
                    </td>
                    {closing && (
                      <td>{r.open
                        ? <ThenSelect title={r.r.title} value={r.disposition} nextName={nextName} onChange={(x) => setRows((rs) => rs.map((y) => (y.id === r.id ? { ...y, disposition: x, typed: true } : y)))} />
                        : <span className="meta">{{ done: 'Done', dropped: 'Dropped', carried: 'Carried' }[r.r.state] ?? r.r.state}</span>}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {rows.length > 0 && scope === 'rocks' && v.kind === 'year' && (
        <>
          <label className="fl">Final status of each {labels.initiative.one.toLowerCase()}, starting from its {labels.rock.many.toLowerCase()}{closing ? ', and what happens to the open ones' : ''}</label>
          <div className="tablewrap">
            <table className="mtable ptable closethen">
              <thead><tr><th>{labels.initiative.one}</th><th className="wideonly">Owner</th><th>Final status</th>{closing && <th>Then</th>}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="name">{r.ini.title}</td>
                    <td className="wideonly"><Owner8 ctx={ctx} id={r.ini.owner_id} /></td>
                    <td>
                      <select className="field inline" value={r.status} aria-label={`${r.ini.title} final status`} onChange={(e) => set(r.id, 'status', e.target.value)}>
                        <option value="">No status</option>
                        {['on', 'risk', 'off', 'done'].map((s) => <option key={s} value={s}>{INIT_STATUS[s].label}</option>)}
                      </select>
                    </td>
                    {closing && (
                      <td>{r.open
                        ? <ThenSelect title={r.ini.title} value={r.disposition} nextName={nextName} onChange={(x) => set(r.id, 'disposition', x)} />
                        : <span className="meta">{r.ini.state}</span>}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {rows.length > 0 && scope === 'rocks' && v.kind === 'three_year' && (
        <>
          <label className="fl">Final status of each {labels.theme.one.toLowerCase()}. Its success outcome is kept as it reads.</label>
          <div className="tablewrap">
            <table className="mtable ptable">
              <thead><tr><th>{labels.theme.one}</th><th>Owner</th><th>Success outcome</th><th>Final status</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="name">{r.t.title}</td>
                    <td><Owner8 ctx={ctx} id={r.t.owner_id} /></td>
                    <td className="s">{r.success_outcome || <span className="gap">&mdash;</span>}</td>
                    <td>
                      <select className="field inline" value={r.status} aria-label={`${r.t.title} final status`} onChange={(e) => set(r.id, 'status', e.target.value)}>
                        <option value="">No status</option>
                        {Object.entries(THEME_STATUS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

function describeNext(v, counted, org) {
  return shift({ kind: v.kind, start: counted }, 1, org).label;
}

export { THEME_STATUS };

/* ------------------------------------------------------------ cells */

/** A number you type into a grid cell. Saves on Enter or leaving the cell. */
export function NumCell({ value, onSave, editable, label, placeholder = '' }) {
  const shown = value === null || value === undefined ? '' : String(Number(value));
  const [v, setV] = useState(shown);
  const [prev, setPrev] = useState(shown);
  if (shown !== prev) { setPrev(shown); setV(shown); }
  if (!editable) return <span className="cellval">{shown || <span className="gap">&mdash;</span>}</span>;
  const commit = () => {
    const t = v.trim();
    if (t.replace(/[,%$]/g, '') === shown) return;
    const n = numberFrom(t);
    if (t !== '' && n === null) { setV(shown); return; }
    setV(n === null ? '' : String(n));
    onSave(n);
  };
  // A calculation shows its answer as you type it.
  const preview = v.trim().startsWith('=') ? numberFrom(v) : null;
  return (
    <input className="numcell" inputMode="decimal" aria-label={label} value={v} placeholder={placeholder}
      title={preview !== null ? `= ${preview}` : 'A number, or a calculation such as =(1+2)/3'}
      onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } if (e.key === 'Escape') { setV(shown); e.currentTarget.blur(); } }} />
  );
}

// Short zone names, wherever the badge shows.
export const ZONE_SHORT = { unacceptable: 'Unacc', satisfactory: 'Sat', good: 'Good', outstanding: 'Great' };

/** Zone and score; with onClick it opens the measure's detail. */
export function ZoneChip({ z, s, onClick, title }) {
  if (!z) return <span className="gap">&mdash;</span>;
  const text = `${ZONE_SHORT[z]}${s !== null && s !== undefined ? ` ${s}` : ''}`;
  return onClick
    ? <button className={`zonechip z-${z} linkchip`} onClick={onClick} title={title ?? 'Open in Measures'}>{text}</button>
    : <span className={`zonechip z-${z}`}>{text}</span>;
}

/**
 * The trend as an arrow: which way the number moved, green when that is
 * better for this measure and red when worse.
 */
export function TrendArrow({ now, prior, direction = 'up' }) {
  const a = now === null || now === undefined || now === '' ? null : Number(now);
  const b = prior === null || prior === undefined || prior === '' ? null : Number(prior);
  if (a === null || b === null) return <span className="gap">&mdash;</span>;
  if (a === b) return <span className="tarrow t-flat" title="No change" aria-label="No change">&#9654;</span>;
  const up = a > b;
  const better = direction === 'down' ? !up : up;
  const word = better ? 'Improving' : 'Declining';
  return <span className={`tarrow ${better ? 't-improving' : 't-declining'}`} title={`${word}: ${fmtNum(b)} to ${fmtNum(a)}`} aria-label={word}>{up ? '▲' : '▼'}</span>;
}

/** An owner's name cut to 8 characters, in full on hover. */
export function Owner8({ ctx, id }) {
  const n = personName(ctx, id);
  if (!n) return <span className="meta">None</span>;
  return <span className="owner8" title={n}>{n.length > 8 ? n.slice(0, 8) : n}</span>;
}

/* ------------------------------------------------------------ shared by the period screens */

// Several rituals in one session can each show measures or rocks; they share
// one fetch of the org's period data for half a minute. A save refetches.
let cached = null;   // { orgId, at, promise }
function fetchPeriodData(orgId, fresh) {
  if (!fresh && cached && cached.orgId === orgId && Date.now() - cached.at < 30000) return cached.promise;
  const promise = listPeriodData(orgId);
  cached = { orgId, at: Date.now(), promise };
  promise.catch(() => { cached = null; });
  return promise;
}

/**
 * The org's period data, how to read it again, and whether the last read
 * failed. `live` rereads every 15 seconds, so what others type in a running
 * session shows up. `reload` resolves to the data, or null when it failed.
 */
export function usePeriodData(orgId, { live = false } = {}) {
  const [data, setData] = useState(EMPTY_DATA);
  const [failed, setFailed] = useState(false);
  const asked = useRef(0);
  const reload = useCallback((fresh = true) => {
    const n = ++asked.current;
    return fetchPeriodData(orgId, fresh)
      .then((d) => { if (n === asked.current) { setData(d); setFailed(false); } return d; })
      .catch(() => { if (n === asked.current) setFailed(true); return null; });
  }, [orgId]);
  useEffect(() => { reload(false); }, [reload]);
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => { if (!document.hidden) reload(true); }, 15000);
    return () => clearInterval(t);
  }, [live, reload]);
  return [data, reload, failed];
}

const NEXT_WORD = { quarter: 'quarter', year: 'year', three_year: '3-year period' };

/** The next period isn't open for planning yet: open it, for whoever may. */
export function OpenNext({ ctx, missing, kind = 'quarter', onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!missing.length) return null;
  const word = NEXT_WORD[kind];
  if (!ctx.canLead) return <p className="meta">Next {word} isn't open yet. A leader opens it for planning.</p>;
  const go = async () => {
    setBusy(true);
    try { for (const scope of missing) await planAhead(ctx.org.id, scope, kind); await onDone(); } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return <div className="opennext"><span>Next {word} isn't open for planning yet.</span> <button type="button" className="btn small" disabled={busy} onClick={go}>{busy ? 'Opening…' : `Open next ${word}`}</button></div>;
}

/** The one way into Miles from the goal and rock reviews. */
export function MilesNext({ ctx, title, about, label, onDraft }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!ctx.openMilesAsk) return null;
  const go = async () => {
    setBusy(true);
    try { await onDraft(); } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return (
    <div className="qrmiles">
      <img className="milesmark" src="/miles.webp" alt="" />
      <div>
        <b>{title}</b>
        <div className="meta">{about}</div>
        <MilesAsk label={busy ? 'Getting ready…' : label} style={{ marginTop: 6 }} disabled={busy} onClick={go} />
      </div>
    </div>
  );
}
