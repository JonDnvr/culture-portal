import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../components/ui.jsx';
import { saveMeasureGoal, saveMeasureValue } from '../lib/api.js';
import { labelsFor, personName } from '../components/items.jsx';
import { DataTable } from '../components/ItemTable.jsx';
import { VersionBar, NumCell, ZoneChip, ZONE_SHORT, TrendArrow, Owner8 } from '../components/PeriodBar.jsx';
import { score, zone, fmtWeek, fmtNum, bandsValid } from '../lib/periods.js';
import {
  versionsOf, currentOf, versionName, versionWeeks, priorOf, trailingCloses, latestIn
} from '../lib/versions.js';

/**
 * Measures, one horizon and one version at a time: a quarter's goal, a
 * year's target, or the 3-year outcome. Each has threshold / target /
 * stretch bands; the zone and score come from the latest number, or the
 * final value once the version is closed. History reads newest first, from
 * the left: weeks in a quarter, the last four quarter closes in a year, the
 * last three year closes in a 3-year view.
 */
export default function MeasuresView({ ctx, data, reload, onMeasure, focus, filters, newButton }) {
  const labels = labelsFor(ctx.org);
  const toast = useToast();
  const [kind, setKind] = useState('quarter');
  const [versionId, setVersionId] = useState(null);
  const [showRetired, setShowRetired] = useState(false);
  const all = versionsOf(data, 'measures', kind);
  const v = all.find((x) => x.id === versionId) ?? currentOf(data, 'measures', kind);
  const prior = priorOf(data, v);
  const open = v && v.status !== 'closed';

  const valuesBy = useMemo(() => {
    const m = new Map();
    for (const x of data.values ?? []) m.set(x.measure_id, [...(m.get(x.measure_id) ?? []), x]);
    return m;
  }, [data.values]);
  // Bands typed in a row save one cell at a time; the latest typed values are
  // kept here so the next save builds on them instead of on a stale copy.
  const typed = useRef({});
  const [, setTyped] = useState(0);
  const goalOf = (m) => {
    if (!v) return null;
    const base = (data.goals ?? []).find((g) => g.measure_id === m.id && g.version_id === v.id) ?? (v.status === 'closed' ? v.final?.measures?.[m.id]?.bands : null);
    const mine = typed.current[`${m.id}|${v.id}`];
    return mine ? { ...base, ...mine } : base;
  };

  const canValue = (m) => open && v.status === 'current' && (ctx.canLead || m.owner_id === ctx.userId);
  const canBands = open && ctx.canLead;
  const saveBand = async (m, field, val) => {
    const g = goalOf(m) ?? {};
    const next = { threshold: g.threshold ?? null, target: g.target ?? null, stretch: g.stretch ?? null, [field]: val };
    typed.current[`${m.id}|${v.id}`] = next;
    setTyped((n) => n + 1);
    try { await saveMeasureGoal(ctx.org.id, m.id, v.id, next); await reload(); } catch (e) { toast(e.message); }
  };
  const saveValue = async (m, week, val) => {
    try { await saveMeasureValue(ctx.org.id, m.id, week, val); await reload(); } catch (e) { toast(e.message); }
  };

  // Opened from a theme card: bring that measure into view.
  useEffect(() => {
    if (focus) setTimeout(() => document.getElementById(`measure-${focus}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 120);
  }, [focus]);

  const themes = ctx.strategy?.themes ?? [];
  const themeTitle = (m) => themes.find((t) => t.id === m.theme_id)?.title ?? '';
  const measures = (ctx.measures ?? []).filter((m) => m.active !== false || showRetired);
  const horizonName = { quarter: 'goal', year: 'target', three_year: 'outcome' }[kind];

  // History columns, newest first.
  const hist = !v ? [] : kind === 'quarter'
    ? versionWeeks(v, ctx.org).map((w) => ({ key: w, label: fmtWeek(w), week: w }))
    : trailingCloses(data, 'measures', v, kind === 'year' ? 4 : 3, ctx.org).map((c) => ({ key: c.key, label: c.label, date: c.date, close: c.version }));

  const facts = (m) => {
    const vals = valuesBy.get(m.id) ?? [];
    const latest = latestIn(v, m.id, vals, ctx.org);
    const goal = goalOf(m);
    const pv = prior ? latestIn(prior, m.id, vals, ctx.org) : null;
    return { vals, latest, goal, pv,
      z: goal && latest ? zone(latest.value, goal, m.direction) : null, s: goal && latest ? score(latest.value, goal, m.direction) : null };
  };
  const rows = measures.map((m) => ({ ...m, title: m.name, _: facts(m) }));
  const bandsBad = (r) => { const g = r._.goal; return g && g.threshold != null && g.target != null && g.stretch != null && !bandsValid(g, r.direction); };

  const cols = [
    { key: 'name', label: labels.measure.one, value: (r) => r.name, th: 'sticky', td: 'sticky name',
      show: (r) => <><button className="xlink strong" onClick={() => onMeasure(r)}>{r.name}</button>{r.unit ? <span className="meta"> · {r.unit}</span> : null}{r.active === false ? <span className="meta"> · retired</span> : null}</> },
    { key: 'theme', label: labels.theme.one, value: themeTitle, filter: true, td: 'nowrap' },
    { key: 'owner', label: 'Owner', value: (r) => personName(ctx, r.owner_id), filter: true, show: (r) => <Owner8 ctx={ctx} id={r.owner_id} /> },
    { key: 'latest', label: v?.status === 'closed' ? 'Final' : 'Latest', value: (r) => (r._.latest ? Number(r._.latest.value) : ''),
      show: (r) => (r._.latest ? <>{fmtNum(r._.latest.value)}{!r._.latest.final && <div className="s">{fmtWeek(r._.latest.week_ending)}</div>}</> : <span className="gap">&mdash;</span>) },
    { key: 'zone', label: 'Zone', value: (r) => (r._.z ? ZONE_SHORT[r._.z] : ''), sort: (r) => (r._.s ?? ''), filter: true, show: (r) => <ZoneChip z={r._.z} s={r._.s} /> },
    { key: 'trend', label: 'Trend', value: (r) => (r._.latest && r._.pv ? (Number(r._.latest.value) - Number(r._.pv.value)) * (r.direction === 'down' ? -1 : 1) : ''),
      show: (r) => <TrendArrow now={r._.latest?.value} prior={r._.pv?.value} direction={r.direction} /> },
    { key: 'prior', label: prior ? versionName(prior, ctx.org, all, { withDate: false }) : 'Prior', value: (r) => (r._.pv ? Number(r._.pv.value) : ''), show: (r) => (r._.pv ? fmtNum(r._.pv.value) : <span className="gap">&mdash;</span>) },
    ...['threshold', 'target', 'stretch'].map((f) => ({
      key: f, label: f[0].toUpperCase() + f.slice(1), value: (r) => (r._.goal?.[f] ?? ''), th: 'band', td: (r) => `band${bandsBad(r) ? ' bandbad' : ''}`,
      show: (r) => <NumCell value={r._.goal?.[f]} editable={canBands} label={`${r.name} ${horizonName} ${f}`} onSave={(val) => saveBand(r, f, val)} />
    })),
    ...hist.map((c, i) => ({
      key: `h-${c.key}`, label: c.date ? <>{c.label}{i === 0 ? ' →' : ''}<span className="thdate">{c.date}</span></> : `${c.label}${i === 0 ? ' →' : ''}`, th: i === 0 && v?.status === 'current' ? 'nowcol' : '', td: i === 0 && v?.status === 'current' ? 'nowcol' : '',
      value: (r) => {
        const x = c.week ? r._.vals.find((y) => y.week_ending === c.week)?.value : c.close?.final?.measures?.[r.id]?.value;
        return x === null || x === undefined || x === '' ? '' : Number(x);
      },
      show: (r) => (c.week
        ? <NumCell value={r._.vals.find((y) => y.week_ending === c.week)?.value} editable={canValue(r)} label={`${r.name}, week ending ${c.label}`} onSave={(val) => saveValue(r, c.week, val)} />
        : <span className="cellval">{fmtNum(c.close?.final?.measures?.[r.id]?.value) || <span className="gap">&mdash;</span>}</span>)
    }))
  ];

  return (
    <div>
      <VersionBar ctx={ctx} scope="measures" kind={kind} setKind={setKind} version={v} setVersionId={setVersionId} data={data} onChanged={reload} newButton={newButton} />
      <p className="meta periodhint">
        {!v ? '' : v.status === 'ahead' ? `Set the ${horizonName} bands for ${versionName(v, ctx.org, all)}. Numbers are entered once it goes live.`
          : kind === 'quarter' ? (v.status === 'closed' ? `Final values as ${versionName(v, ctx.org, all)} closed, with its weeks.` : "Type this week's number in the first week column.")
            : kind === 'year' ? 'Annual targets, with the last four quarter closes.'
              : '3-year outcomes, with the last three year closes.'}
        {' '}Zone: below threshold Unacc, to target Sat, to stretch Good, past stretch Great.
      </p>
      {v && (
        <DataTable cols={cols} rows={rows} noun={labels.measure.many.toLowerCase()} filters={filters ?? {}}
          search={(r) => [r.name, r.note, themeTitle(r), personName(ctx, r.owner_id)].join(' ')}
          initialSort={{ key: 'theme', dir: 1 }}
          rowProps={(r) => ({ id: `measure-${r.id}`, className: `${r.active === false ? 'retired' : ''}${focus === r.id ? ' focused' : ''}` })}
          empty={`No ${labels.measure.many.toLowerCase()} yet.`}
          extra={<label className="toggle small"><input type="checkbox" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} /> Show retired</label>} />
      )}
      {rows.some(bandsBad) && <p className="err">Some bands are out of order. Threshold, target and stretch should step toward better.</p>}
    </div>
  );
}
