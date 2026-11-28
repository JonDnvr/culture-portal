import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, confirmAction, useToast } from '../components/ui.jsx';
import { createMeasure, updateMeasure, saveMeasureGoal, saveMeasureValue } from '../lib/api.js';
import { labelsFor, personName, OwnerSelect, hasOwner } from '../components/items.jsx';
import { PeriodBar, periodState, openWeeks, NumCell, ZoneChip } from '../components/PeriodBar.jsx';
import {
  periodOf, shift, parts, todayISO, closeValue, score, zone, trend, fmtWeek, fmtNum, bandsValid
} from '../lib/periods.js';

/**
 * Measures, one horizon at a time: this quarter's goal, this year's target,
 * or the 3-year outcome. Each has threshold / target / stretch bands, and the
 * zone and score come from the latest number. History reads newest first,
 * from the left. A closed period is read-only and stays in History.
 */
export default function MeasuresView({ ctx, data, reload, onMeasure, focus }) {
  const labels = labelsFor(ctx.org);
  const toast = useToast();
  const [kind, setKind] = useState('quarter');
  const [offset, setOffset] = useState(0);
  const [showRetired, setShowRetired] = useState(false);
  const period = shift(periodOf(kind, todayISO(), ctx.org), offset, ctx.org);
  const prior = shift(period, -1, ctx.org);
  const st = periodState(period, data.closures, 'measures');
  const open = st.key !== 'closed';

  const valuesBy = useMemo(() => {
    const m = new Map();
    for (const v of data.values ?? []) m.set(v.measure_id, [...(m.get(v.measure_id) ?? []), v]);
    return m;
  }, [data.values]);
  // Bands typed in a row save one cell at a time; the latest typed values are
  // kept here so the next save builds on them instead of on a stale copy.
  const typed = useRef({});
  const [, setTyped] = useState(0);
  const goalOf = (m, p = period) => {
    const base = (data.goals ?? []).find((g) => g.measure_id === m.id && g.kind === p.kind && g.starts_on === p.start);
    const mine = typed.current[`${m.id}|${p.kind}|${p.start}`];
    return mine ? { ...base, ...mine } : base;
  };

  // Columns of history, newest first: weeks of a quarter, quarters of a year, years of a 3-year.
  const cols = kind === 'quarter'
    ? (st.key === 'ahead' ? [] : openWeeks(period)).map((w) => ({ key: w, label: fmtWeek(w), week: w }))
    : parts(period, ctx.org).filter((p) => p.start <= todayISO()).map((p) => ({ key: p.start, label: p.short, period: p }));

  const themes = (ctx.strategy?.themes ?? []).filter((t) => t.active);
  const measures = (ctx.measures ?? []).filter((m) => m.active !== false || showRetired);
  const groups = [
    ...themes.map((t) => ({ id: t.id, title: t.title, owner: t.owner_id, rows: measures.filter((m) => m.theme_id === t.id) })),
    { id: 'none', title: `Not under a ${labels.theme.one.toLowerCase()} yet`, rows: measures.filter((m) => !themes.some((t) => t.id === m.theme_id)) }
  ].filter((g) => g.rows.length || (g.id !== 'none' && ctx.canLead));

  const canValue = (m) => open && (ctx.canLead || m.owner_id === ctx.userId);
  const canBands = open && ctx.canLead;

  const saveBand = async (m, field, v) => {
    const g = goalOf(m) ?? {};
    const next = { threshold: g.threshold ?? null, target: g.target ?? null, stretch: g.stretch ?? null, [field]: v };
    typed.current[`${m.id}|${kind}|${period.start}`] = next;
    setTyped((n) => n + 1);
    try { await saveMeasureGoal(ctx.org.id, m.id, kind, period.start, next); await reload(); } catch (e) { toast(e.message); }
  };
  const saveValue = async (m, week, v) => {
    try { await saveMeasureValue(ctx.org.id, m.id, week, v); await reload(); } catch (e) { toast(e.message); }
  };
  // Opened from a theme card: bring that measure into view.
  useEffect(() => {
    if (focus) document.getElementById(`measure-${focus}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focus]);
  const horizonName = { quarter: 'goal', year: 'target', three_year: 'outcome' }[kind];

  return (
    <div>
      <PeriodBar ctx={ctx} scope="measures" kind={kind} setKind={setKind} offset={offset} setOffset={setOffset} period={period} data={data} onClosed={reload} />
      <p className="meta periodhint">
        {kind === 'quarter' ? `Quarter goals for ${period.label}. Type this week's number in the first column.`
          : kind === 'year' ? `Annual targets for ${period.label}, with each quarter's close.`
            : `3-year outcomes for ${period.label}, with each year's close.`}
        {' '}Zone: below threshold Unacc, to target Sat, to stretch Good, past stretch Great.
      </p>

      {groups.length === 0 && <p className="empty">No {labels.measure.many.toLowerCase()} yet. Add one under a {labels.theme.one.toLowerCase()}.</p>}
      {groups.map((g) => (
        <section key={g.id} className="themecard">
          <div className="sectionhead">
            <h2 className="small">{g.title}</h2>
            <span className="note">
              {g.owner && <span className="meta">{personName(ctx, g.owner)} </span>}
              {ctx.canLead && g.id !== 'none' && <button className="btn ghost small" onClick={() => onMeasure({ theme_id: g.id })}>+ {labels.measure.one}</button>}
            </span>
          </div>
          {g.rows.length > 0 && (
            <div className="tablewrap">
              <table className="mtable ptable">
                <thead>
                  <tr>
                    <th className="sticky">{labels.measure.one} · owner</th>
                    <th>Latest</th>
                    <th>Zone</th>
                    <th>Trend</th>
                    <th>{prior.short}</th>
                    <th className="band">Threshold</th><th className="band">Target</th><th className="band">Stretch</th>
                    {cols.map((c, i) => <th key={c.key} className={i === 0 && st.key === 'current' ? 'nowcol' : ''}>{c.label}{i === 0 ? ' →' : ''}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((m) => {
                    const vals = valuesBy.get(m.id) ?? [];
                    const latest = closeValue(vals, period);
                    const goal = goalOf(m);
                    const pv = closeValue(vals, prior);
                    const tr = trend(latest?.value, pv?.value, m.direction);
                    const bad = goal && !bandsValid(goal, m.direction) && goal.threshold != null && goal.target != null && goal.stretch != null;
                    return (
                      <tr key={m.id} id={`measure-${m.id}`} className={`${m.active === false ? 'retired' : ''}${focus === m.id ? ' focused' : ''}`}>
                        <td className="sticky name">
                          <button className="xlink strong" onClick={() => onMeasure(m)}>{m.name}</button>
                          <div className="s">{personName(ctx, m.owner_id) || 'no owner'}{m.unit ? ` · ${m.unit}` : ''} · {m.direction === 'down' ? 'lower' : 'higher'} is better{m.active === false ? ' · retired' : ''}</div>
                        </td>
                        <td>{latest ? <>{fmtNum(latest.value)}<div className="s">{fmtWeek(latest.week_ending)}</div></> : <span className="gap">&mdash;</span>}</td>
                        <td><ZoneChip z={goal && latest ? zone(latest.value, goal, m.direction) : null} s={goal && latest ? score(latest.value, goal, m.direction) : null} /></td>
                        <td>{tr ? <span className={`trend t-${tr}`}>{tr}</span> : <span className="gap">&mdash;</span>}</td>
                        <td>{pv ? fmtNum(pv.value) : <span className="gap">&mdash;</span>}</td>
                        {['threshold', 'target', 'stretch'].map((f) => (
                          <td key={f} className={`band${bad ? ' bandbad' : ''}`}>
                            <NumCell value={goal?.[f]} editable={canBands} label={`${m.name} ${horizonName} ${f}`}
                              onSave={(v) => saveBand(m, f, v)} />
                          </td>
                        ))}
                        {cols.map((c, i) => (
                          <td key={c.key} className={i === 0 && st.key === 'current' ? 'nowcol' : ''}>
                            {c.week
                              ? <NumCell value={vals.find((v) => v.week_ending === c.week)?.value} editable={canValue(m)}
                                label={`${m.name}, week ending ${c.label}`} onSave={(v) => saveValue(m, c.week, v)} />
                              : <span className="cellval">{fmtNum(closeValue(vals, c.period)?.value) || <span className="gap">&mdash;</span>}</span>}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {g.rows.some((m) => { const gl = goalOf(m); return gl && gl.threshold != null && gl.target != null && gl.stretch != null && !bandsValid(gl, m.direction); }) && (
            <p className="err">Some bands are out of order. Threshold, target and stretch should step toward better.</p>
          )}
        </section>
      ))}
      <label className="toggle small"><input type="checkbox" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} /> Show retired {labels.measure.many.toLowerCase()}</label>
    </div>
  );
}

/* ------------------------------------------------------------ define a measure */

export function MeasureDialog({ ctx, labels, strategy, measure, canEdit, onClose, onSaved }) {
  const isNew = !measure.id;
  const L = labels.measure;
  const [f, setF] = useState({
    name: '', note: '', unit: '', direction: 'up', owner_id: ctx.userId, theme_id: null, active: true, ...measure
  });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (patch = {}) => {
    const row = { ...f, ...patch };
    if (!String(row.name ?? '').trim()) { setErr('Name the measure first.'); return; }
    if (!hasOwner(ctx, row.owner_id)) { setErr('Choose an owner. Every measure has one.'); return; }
    const fields = {
      name: row.name.trim(), note: row.note?.trim() || null, unit: row.unit?.trim() || null,
      direction: row.direction, owner_id: row.owner_id, theme_id: row.theme_id || null, active: row.active
    };
    try {
      if (isNew) await createMeasure(ctx.org.id, { ...fields, position: (ctx.measures ?? []).length });
      else await updateMeasure(measure.id, fields);
      onSaved(); onClose();
    } catch (e) {
      setErr(/row-level|violates/.test(e.message) ? 'Only leaders and admins can change measures.' : e.message);
    }
  };

  if (!canEdit) {
    return (
      <Modal title={f.name} onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
        <p className="meta">Owner: {personName(ctx, f.owner_id) || 'none yet'}{f.unit ? ` · ${f.unit}` : ''} · {f.direction === 'down' ? 'lower is better' : 'higher is better'}</p>
        {f.note && <p>{f.note}</p>}
      </Modal>
    );
  }

  return (
    <Modal title={isNew ? `New ${L.one.toLowerCase()}` : L.one} onClose={onClose}
      footer={<>
        {!isNew && (f.active !== false
          ? <button className="btn ghost danger" style={{ marginRight: 'auto' }} onClick={async () => {
            if (await confirmAction({ title: `Retire ${f.name}?`, body: 'It stops showing and stops being entered. Its history stays, and Show retired brings it back into view.', action: 'Retire' })) save({ active: false });
          }}>Retire</button>
          : <button className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => save({ active: true })}>Bring it back</button>)}
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={() => save()}>Save</button>
      </>}>
      <label className="fl" htmlFor="ms-name">{L.one}</label>
      <input id="ms-name" type="text" className="field" value={f.name} onChange={set('name')} autoFocus={isNew} placeholder="Commitments closed on time" />
      <div className="grid2">
        <div>
          <label className="fl" htmlFor="ms-owner">Owner</label>
          <OwnerSelect ctx={ctx} id="ms-owner" value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} />
        </div>
        <div>
          <label className="fl" htmlFor="ms-theme">{labels.theme.one}</label>
          <select id="ms-theme" className="field" value={f.theme_id ?? ''} onChange={set('theme_id')}>
            <option value="">None yet</option>
            {(strategy.themes ?? []).filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </div>
        <div>
          <label className="fl" htmlFor="ms-unit">Unit, optional</label>
          <input id="ms-unit" type="text" className="field" value={f.unit ?? ''} onChange={set('unit')} placeholder="%, $M, people, days" />
        </div>
        <div>
          <label className="fl" htmlFor="ms-dir">Which way is better</label>
          <select id="ms-dir" className="field" value={f.direction} onChange={set('direction')}>
            <option value="up">Higher is better</option><option value="down">Lower is better</option>
          </select>
        </div>
      </div>
      <label className="fl" htmlFor="ms-note">How it is counted, optional</label>
      <input id="ms-note" type="text" className="field" value={f.note ?? ''} onChange={set('note')} placeholder="How it is counted, or where it comes from" />
      <p className="meta">A measure runs until it is retired. Bands for each quarter, year and 3-year period, and the weekly numbers, are typed on the {L.many} tab.</p>
      {err && <p className="err" role="alert">{err}</p>}
    </Modal>
  );
}
