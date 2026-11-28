import React, { useState } from 'react';
import { Modal, confirmAction, useToast } from './ui.jsx';
import { closePeriod, reopenPeriod } from '../lib/api.js';
import {
  KINDS, KIND_LABEL, periodOf, shift, todayISO, addDays, weeksIn, weekEnding, closeValue, score, zone, describe
} from '../lib/periods.js';
import { labelsFor, personName } from './items.jsx';

export const closureOf = (closures, p) => (closures ?? []).find((c) => c.kind === p.kind && c.starts_on === p.start) ?? null;

/** Where a period stands: archived, ended but not closed, current, or ahead. */
export function periodState(p, closures) {
  const c = closureOf(closures, p);
  const today = todayISO();
  if (c) return { key: 'closed', label: `Archived ${new Date(c.closed_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`, closure: c };
  if (p.end < today) return { key: 'ended', label: 'Ended, not closed yet' };
  if (p.start > today) return { key: 'ahead', label: 'Ahead, for planning' };
  return { key: 'current', label: 'Current' };
}

/** The weeks that can hold a value or a code now: none ahead of this week. */
export const openWeeks = (p) => weeksIn(p).filter((w) => w <= weekEnding(todayISO()));

/**
 * Quarter / Year / 3-year, then the period: back into history (newest first),
 * forward to plan. Closing archives the period for everyone.
 */
export function PeriodBar({ ctx, kind, setKind, offset, setOffset, period, data, onClosed, what }) {
  const st = periodState(period, data.closures);
  const [closing, setClosing] = useState(false);
  const toast = useToast();
  const history = (data.closures ?? []).filter((c) => c.kind === kind);
  const canClose = ctx.canLead && st.key !== 'closed' && st.key !== 'ahead' && todayISO() >= addDays(period.end, -14);

  const jump = (start) => {
    const now = periodOf(kind, todayISO(), ctx.org);
    let n = 0, p = now;
    while (p.start > start && n > -40) { n -= 1; p = shift(now, n, ctx.org); }
    setOffset(n);
  };

  return (
    <div className="periodbar">
      <div className="tabs sub" role="group" aria-label="Horizon">
        {KINDS.map((k) => (
          <button key={k} className="tab" aria-pressed={kind === k} onClick={() => { setKind(k); setOffset(0); }}>{KIND_LABEL[k]}</button>
        ))}
      </div>
      <div className="periodnav">
        <button className="btn ghost small" onClick={() => setOffset(offset - 1)} aria-label="Earlier period">‹</button>
        <span className="periodlabel">{period.label}</span>
        <button className="btn ghost small" onClick={() => setOffset(offset + 1)} aria-label="Later period">›</button>
        <span className={`statechip ${st.key === 'closed' ? 'st-closed' : st.key === 'ended' ? 'st-bad' : st.key === 'current' ? 'st-good' : ''}`}>{st.label}</span>
        {offset !== 0 && <button className="xlink" onClick={() => setOffset(0)}>Back to current</button>}
        {history.length > 0 && (
          <select className="field inline" aria-label="Archived periods" value=""
            onChange={(e) => e.target.value && jump(e.target.value)}>
            <option value="">History ({history.length})</option>
            {history.map((c) => <option key={c.id} value={c.starts_on}>{describe(kind, c.starts_on, ctx.org).label}</option>)}
          </select>
        )}
        {canClose && <button className="btn small" style={{ marginLeft: 'auto' }} onClick={() => setClosing(true)}>Close {period.label}</button>}
        {st.key === 'closed' && ctx.canEdit && (
          <button className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={async () => {
            if (!(await confirmAction({ title: `Reopen ${period.label}?`, body: 'It becomes editable again. Anything already carried forward stays carried.', action: 'Reopen', danger: false }))) return;
            try { await reopenPeriod(ctx.org.id, kind, period.start); onClosed(); } catch (e) { toast(e.message); }
          }}>Reopen</button>
        )}
      </div>
      {closing && <CloseDialog ctx={ctx} period={period} data={data} what={what}
        onClose={() => setClosing(false)} onDone={() => { setClosing(false); onClosed(); }} />}
    </div>
  );
}

/* ------------------------------------------------------------ closing */

const OPEN = (s) => !['done', 'cancelled', 'dropped', 'solved', 'carried'].includes(s);

/**
 * Closing a period: open rocks (a quarter) or initiatives (a year) are each
 * carried forward, marked done, or dropped. Bands copy forward as a starting
 * point. A snapshot keeps what the period said, and it becomes read-only.
 */
function CloseDialog({ ctx, period, data, onClose, onDone }) {
  const labels = labelsFor(ctx.org);
  const next = shift(period, 1, ctx.org);
  const year = Number(period.start.slice(0, 4));
  const rows = period.kind === 'quarter'
    ? (ctx.items ?? []).filter((i) => i.kind === 'rock' && i.quarter_start === period.start && OPEN(i.state))
    : period.kind === 'year'
      ? (ctx.strategy?.initiatives ?? []).filter((i) => !i.is_default && i.state === 'open' && i.year === year)
      : [];
  const [dec, setDec] = useState(() => Object.fromEntries(rows.map((r) => [r.id, 'carry'])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const kindLabel = period.kind === 'quarter' ? labels.rock : labels.initiative;

  const go = async () => {
    setBusy(true); setErr('');
    try {
      await closePeriod(ctx.org.id, period.kind, period.start, dec, buildSnapshot(ctx, period, data));
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title={`Close ${period.label}`} onClose={onClose} wide
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={go} disabled={busy}>{busy ? 'Closing…' : `Close and archive ${period.label}`}</button>
      </>}>
      <p className="meta">
        {period.label} becomes read-only and stays in History. Its {labels.measure.one.toLowerCase()} bands copy forward to {next.label} as a starting point.
        {period.kind === 'three_year' && ` Each ${labels.theme.one.toLowerCase()}'s success outcome is kept as it reads now.`}
      </p>
      {rows.length > 0 && (
        <>
          <label className="fl">Open {kindLabel.many.toLowerCase()}: what happens to each</label>
          <div className="rowlist">
            {rows.map((r) => (
              <div key={r.id} className="row">
                <div><div className="t">{r.title}</div><div className="meta">{personName(ctx, r.owner_id)}</div></div>
                <select className="field inline" value={dec[r.id]} onChange={(e) => setDec({ ...dec, [r.id]: e.target.value })}>
                  <option value="carry">Carry into {next.label}</option>
                  <option value="done">Mark done</option>
                  <option value="drop">Drop</option>
                </select>
              </div>
            ))}
          </div>
        </>
      )}
      {!rows.length && period.kind !== 'three_year' && <p className="meta">No open {kindLabel.many.toLowerCase()} to decide on.</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </Modal>
  );
}

/** What the period said when it closed: kept with the closure. */
export function buildSnapshot(ctx, period, data) {
  const goalOf = (m) => (data.goals ?? []).find((g) => g.measure_id === m.id && g.kind === period.kind && g.starts_on === period.start);
  const measures = (ctx.measures ?? []).filter((m) => m.active !== false).map((m) => {
    const v = closeValue((data.values ?? []).filter((x) => x.measure_id === m.id), period);
    const g = goalOf(m);
    return {
      id: m.id, name: m.name, owner_id: m.owner_id, unit: m.unit, direction: m.direction,
      close: v?.value ?? null, as_of: v?.week_ending ?? null,
      bands: g ? { threshold: g.threshold, target: g.target, stretch: g.stretch } : null,
      score: g && v ? score(v.value, g, m.direction) : null, zone: g && v ? zone(v.value, g, m.direction) : null
    };
  });
  const snap = { measures };
  if (period.kind === 'quarter') {
    snap.rocks = (ctx.items ?? []).filter((i) => i.kind === 'rock' && i.quarter_start === period.start)
      .map((r) => ({ id: r.id, title: r.title, owner_id: r.owner_id, state: r.state, code: r.status_code,
        weeks_off: (data.weeks ?? []).filter((w) => w.item_id === r.id && (w.code === 'Y' || w.code === 'R')).length }));
  }
  if (period.kind === 'year') {
    const y = Number(period.start.slice(0, 4));
    snap.initiatives = (ctx.strategy?.initiatives ?? []).filter((i) => !i.is_default && i.year === y)
      .map((i) => ({ id: i.id, title: i.title, owner_id: i.owner_id, state: i.state, done_means: i.done_means }));
  }
  if (period.kind === 'three_year') {
    snap.themes = (ctx.strategy?.themes ?? []).filter((t) => t.active)
      .map((t) => ({ id: t.id, title: t.title, owner_id: t.owner_id, success_outcome: t.success_outcome }));
  }
  return snap;
}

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

export function ZoneChip({ z, s }) {
  if (!z) return <span className="gap">&mdash;</span>;
  const label = { unacceptable: 'Unacceptable', satisfactory: 'Satisfactory', good: 'Good', outstanding: 'Outstanding' }[z];
  return <span className={`zonechip z-${z}`}>{label}{s !== null && s !== undefined ? ` ${s}` : ''}</span>;
}
