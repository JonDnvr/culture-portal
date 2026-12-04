import React, { useState } from 'react';
import { Modal, useToast } from './ui.jsx';
import { closeVersion, reviseVersion, renameVersion, planAhead, setVersionArchived } from '../lib/api.js';
import {
  KINDS, KIND_LABEL, shift, todayISO, score, zone, fmtNum, fmtWeek, CODES, CODE_ORDER, INIT_STATUS, initiativeStatus, allComplete
} from '../lib/periods.js';
import {
  versionsOf, versionName, fiscalOf, overdue, latestIn, currentOf
} from '../lib/versions.js';
import { labelsFor, personName } from './items.jsx';

const fmtDate = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: '2-digit' }) : '');

/** Where a version stands, in a few words. */
export function versionState(v, org) {
  if (!v) return { key: 'none', label: '' };
  if (v.status === 'closed' && v.archived) return { key: 'archived', label: `Archived · ${fmtDate(v.ends_on)}` };
  if (v.status === 'closed') return { key: 'closed', label: `Closed ${fmtDate(v.ends_on)}${v.revised_at ? ', revised' : ''}` };
  if (v.status === 'ahead') return { key: 'ahead', label: 'Ahead, for planning' };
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
  const people = [...(ctx.people ?? [])].filter((p) => p.in_org !== false && p.user_id)
    .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name)));
  const short = (n) => (n.length > 8 ? n.slice(0, 8) : n);
  const opts = [
    ...(people.some((p) => p.user_id === id) ? [] : [['', id ? short(personName(ctx, id)) : '·', 'Choose an owner…']]),
    ...people.map((p) => [p.user_id, short(p.display_name), p.display_name])
  ];
  return <PickBox value={people.some((p) => p.user_id === id) ? id : ''} options={opts} plain cls="ownerbox" label={label}
    onChange={(v) => { if (v && v !== id) onChange(v); }} />;
}

/** A due date, changed right in the list. Moving it is how a commitment is moved. */
export function DueCell({ value, canSet, onChange, label = 'Due' }) {
  if (!canSet) return <>{value ? fmtShortDay(value) : <span className="gap">&mdash;</span>}</>;
  return (
    <input type="date" className="field inline duecell" value={value ?? ''} aria-label={label}
      onChange={(e) => { if (e.target.value && e.target.value !== value) onChange(e.target.value); }} />
  );
}
const fmtShortDay = (d) => { const [y, m, dd] = String(d).split('-'); return `${Number(m)}/${Number(dd)}`; };

const SHORT_KIND = { quarter: 'Qtr', year: 'Yr', three_year: '3 Yr' };

export function VersionBar({ ctx, scope, kind, setKind, version, setVersionId, data, onChanged, newButton }) {
  const labels = labelsFor(ctx.org);
  const [dialog, setDialog] = useState(null);       // 'close' | 'revise'
  const [renaming, setRenaming] = useState(null);
  const toast = useToast();
  const all = versionsOf(data, scope, kind);
  const at = all.findIndex((v) => v.id === version?.id);
  const st = versionState(version, ctx.org);
  const lead = ctx.canLead;
  const hasAhead = all.some((v) => v.status === 'ahead');
  const what = (scope === 'rocks' ? (kind === 'quarter' ? labels.rock : kind === 'year' ? labels.initiative : labels.theme) : labels.measure).many.toLowerCase();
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
                {version.archived ? 'Unarchive' : 'Archive'}
              </button>
            )}
            {newButton}
          </span>
        </>}
        {!version && <span className="barbtns">{newButton}</span>}
      </div>
      {version?.status === 'current' && overdue(version, ctx.org) && (
        <p className="meta closehint">{fiscalOf(version, ctx.org).label} ended {fmtDate(fiscalOf(version, ctx.org).end)}. Close it when you're ready{lead ? '' : '; a leader, champion or admin closes it'}. Nothing is locked until then.</p>
      )}
      {version?.status === 'closed' && version.archived && (
        <p className="meta closehint archivedhint">Archived. It stays here in History, but it is left out of the trailing closes on Year and 3-year views and out of what Miles reads. Unarchive brings it back.</p>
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

/** What closes with a version, each with its suggested final value or status. */
function finalRows(ctx, scope, v, data) {
  if (scope === 'measures') {
    const values = data.values ?? [];
    return (ctx.measures ?? []).filter((m) => m.active !== false || v.final?.measures?.[m.id]).map((m) => {
      const prev = v.final?.measures?.[m.id];
      const l = v.status === 'closed' ? null : latestIn(v, m.id, values.filter((x) => x.measure_id === m.id), ctx.org);
      const g = (data.goals ?? []).find((x) => x.measure_id === m.id && x.version_id === v.id);
      return { id: m.id, m, latest: l, bands: g ?? prev?.bands ?? null,
        value: prev ? String(prev.value ?? '') : (l ? String(Number(l.value)) : '') };
    });
  }
  if (v.kind === 'quarter') {
    return (ctx.items ?? []).filter((i) => i.kind === 'rock' && i.version_id === v.id && (v.status === 'closed' || i.state !== 'carried' || v.final?.rocks?.[i.id]))
      .map((r) => {
        const prev = v.final?.rocks?.[r.id];
        const code = prev?.code ?? r.status_code ?? (r.state === 'done' ? 'C' : '');
        return { id: r.id, r, open: OPEN(r.state), code, disposition: code === 'C' ? 'done' : code === 'D' ? 'drop' : 'carry' };
      });
  }
  if (v.kind === 'year') {
    const q = currentOf(data, 'rocks', 'quarter');
    return (ctx.strategy?.initiatives ?? []).filter((i) => !i.is_default && i.version_id === v.id).map((ini) => {
      const prev = v.final?.initiatives?.[ini.id];
      const rocks = (ctx.items ?? []).filter((r) => r.kind === 'rock' && r.initiative_id === ini.id && r.version_id === q?.id && !['carried', 'dropped'].includes(r.state));
      const s = initiativeStatus(rocks);
      return { id: ini.id, ini, open: ini.state === 'open', status: prev?.status ?? (ini.state === 'done' ? 'done' : s === 'none' ? '' : s), disposition: allComplete(rocks) ? 'done' : 'carry' };
    });
  }
  return (ctx.strategy?.themes ?? []).filter((t) => t.active || v.final?.themes?.[t.id]).map((t) => {
    const prev = v.final?.themes?.[t.id];
    return { id: t.id, t, status: prev?.status ?? '', success_outcome: prev?.success_outcome ?? t.success_outcome ?? '' };
  });
}

const num = (s) => (s === '' || s == null ? null : Number(String(s).replace(/[,%$]/g, '')));

/**
 * Close the current version (a date, the fiscal period it counts as, a name,
 * and each final value or status, suggested from the latest entered), or
 * revise a closed one's final values and statuses.
 */
function FinalDialog({ ctx, mode, scope, version: v, data, onClose, onDone }) {
  const labels = labelsFor(ctx.org);
  const closing = mode === 'close';
  const planned = fiscalOf(v, ctx.org);
  const today = todayISO();
  const [date, setDate] = useState(today > planned.end ? planned.end : today);
  const [name, setName] = useState(v.name ?? '');
  const [rows, setRows] = useState(() => finalRows(ctx, scope, v, data));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (id, k, val) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [k]: val } : r)));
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
      if (closing) await closeVersion(v.id, date, v.fiscal_start, name, final, decisions);
      else await reviseVersion(v.id, final, name);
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
      <p className="meta">
        {closing
          ? <>The version becomes read-only and stays in History, showing the final {scope === 'measures' ? 'values' : 'statuses'} below. {next ? `${nextName}, planned ahead, goes live` : `${nextName} starts`} the next day.
            {scope === 'measures' && ' Bands copy forward as a starting point.'} Later, only the final {scope === 'measures' ? 'values' : 'statuses'} and the name can be revised.</>
          : <>Only the final {scope === 'measures' ? 'values' : 'statuses'} and the name change. Everything else stays as it closed.</>}
      </p>
      <div className="grid2">
        {closing && (
          <div>
            <label className="fl" htmlFor="cl-date">Close date</label>
            <input id="cl-date" type="date" className="field" value={date} min={v.starts_on} onChange={(e) => { setDate(e.target.value); setFiscal(null); }} />
          </div>
        )}
        <div>
          <label className="fl" htmlFor="cl-name">Name, optional</label>
          <input id="cl-name" type="text" className="field" value={name} onChange={(e) => setName(e.target.value)}
            placeholder={planned.label} />
        </div>
      </div>

      {!rows.length && <p className="meta">No {what.many.toLowerCase()} in this version.</p>}
      {rows.length > 0 && scope === 'measures' && (
        <>
          <label className="fl">Final values. Each starts as the latest entered; change any that aren't the {v.kind === 'quarter' ? 'quarter' : v.kind === 'year' ? 'year' : 'period'}-end number.</label>
          <div className="tablewrap">
            <table className="mtable ptable">
              <thead><tr><th>{labels.measure.one}</th><th>Owner</th>{closing && <th>Latest</th>}<th>Final value</th><th>Zone</th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const val = num(r.value);
                  return (
                    <tr key={r.id}>
                      <td className="name">{r.m.name}{r.m.unit ? <span className="meta"> · {r.m.unit}</span> : null}</td>
                      <td><Owner8 ctx={ctx} id={r.m.owner_id} /></td>
                      {closing && <td>{r.latest ? `${fmtNum(r.latest.value)} (${fmtWeek(r.latest.week_ending)})` : <span className="gap">&mdash;</span>}</td>}
                      <td><input className="numcell" inputMode="decimal" aria-label={`${r.m.name} final value`} value={r.value}
                        onChange={(e) => set(r.id, 'value', e.target.value)} /></td>
                      <td><ZoneChip z={r.bands && val !== null && !Number.isNaN(val) ? zone(val, r.bands, r.m.direction) : null}
                        s={r.bands && val !== null && !Number.isNaN(val) ? score(val, r.bands, r.m.direction) : null} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {rows.length > 0 && scope === 'rocks' && v.kind === 'quarter' && (
        <>
          <label className="fl">Final status of each {labels.rock.one.toLowerCase()}, starting from its latest code{closing ? ', and what happens to the open ones' : ''}</label>
          <div className="tablewrap">
            <table className="mtable ptable">
              <thead><tr><th>{labels.rock.one}</th><th>Owner</th><th>Final status</th>{closing && <th>Then</th>}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="name">{r.r.title}</td>
                    <td><Owner8 ctx={ctx} id={r.r.owner_id} /></td>
                    <td>
                      <select className="field inline" value={r.code} aria-label={`${r.r.title} final status`} onChange={(e) => {
                        set(r.id, 'code', e.target.value);
                        if (closing && r.open) set(r.id, 'disposition', e.target.value === 'C' ? 'done' : r.disposition === 'done' ? 'carry' : r.disposition);
                      }}>
                        <option value="">No status</option>
                        {CODE_ORDER.map((c) => <option key={c} value={c}>{c} · {CODES[c].label}</option>)}
                      </select>
                    </td>
                    {closing && (
                      <td>{r.open
                        ? <select className="field inline" value={r.disposition} aria-label={`${r.r.title}: then`} onChange={(e) => set(r.id, 'disposition', e.target.value)}>
                          <option value="carry">Carry into {nextName}</option><option value="done">Close as done</option><option value="drop">Close as dropped</option>
                        </select>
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
            <table className="mtable ptable">
              <thead><tr><th>{labels.initiative.one}</th><th>Owner</th><th>Final status</th>{closing && <th>Then</th>}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="name">{r.ini.title}</td>
                    <td><Owner8 ctx={ctx} id={r.ini.owner_id} /></td>
                    <td>
                      <select className="field inline" value={r.status} aria-label={`${r.ini.title} final status`} onChange={(e) => set(r.id, 'status', e.target.value)}>
                        <option value="">No status</option>
                        {['on', 'risk', 'off', 'done'].map((s) => <option key={s} value={s}>{INIT_STATUS[s].label}</option>)}
                      </select>
                    </td>
                    {closing && (
                      <td>{r.open
                        ? <select className="field inline" value={r.disposition} aria-label={`${r.ini.title}: then`} onChange={(e) => set(r.id, 'disposition', e.target.value)}>
                          <option value="carry">Carry into {nextName}</option><option value="done">Close as done</option><option value="drop">Close as dropped</option>
                        </select>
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
    const t = v.trim().replace(/[,%$]/g, '');
    if (t === shown) return;
    if (t !== '' && Number.isNaN(Number(t))) { setV(shown); return; }
    onSave(t === '' ? null : Number(t));
  };
  return (
    <input className="numcell" inputMode="decimal" aria-label={label} value={v} placeholder={placeholder}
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
  if (!n) return <span className="gap">&mdash;</span>;
  return <span className="owner8" title={n}>{n.length > 8 ? n.slice(0, 8) : n}</span>;
}

/** A small pencil, for renaming. */
function Pencil() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /><path d="m15 5 4 4" />
    </svg>
  );
}
