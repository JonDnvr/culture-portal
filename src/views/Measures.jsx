import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../components/ui.jsx';
import { saveMeasureGoal, saveMeasureValue, updateMeasure } from '../lib/api.js';
import { labelsFor, personName } from '../components/items.jsx';
import { keepsKind } from '../lib/itemCore.js';
import { DataTable } from '../components/ItemTable.jsx';
import { ListSocial, useRowView } from '../components/ListSocial.jsx';
import PickIt from '../components/PickIt.jsx';
import { VersionBar, NumCell, ZoneChip, ZONE_SHORT, TrendArrow, OwnerPick } from '../components/PeriodBar.jsx';
import { score, zone, fmtWeek, fmtNum, bandsValid, todayISO } from '../lib/periods.js';
import {
  versionsOf, currentOf, versionName, versionWeeks, priorOf, trailingCloses, latestIn, trendPair, startsLater, beforeWeeks, closedNote, weekEditable } from '../lib/versions.js';
import OpenItem from '../components/OpenItem.jsx';

/**
 * Measures, one horizon and one version at a time: a quarter's goal, a
 * year's target, or the 3-year outcome. Each has threshold / target /
 * stretch bands; the zone and score come from the latest number, or the
 * final value once the version is closed. History reads newest first, from
 * the left: weeks in a quarter, the last four quarter closes in a year, the
 * last three year closes in a 3-year view.
 */
export default function MeasuresView({ ctx, only, onShowAll, whose = () => true, data, reload, onMeasure, focus, filters, newButton, view, right, ahead = false, rowFilter = () => true }) {
  const labels = labelsFor(ctx.org);
  const toast = useToast();
  const expanded = useRowView()[0] === 'expanded';
  const [kind, setKind] = useState('quarter');
  const [versionId, setVersionId] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [openItem, setOpenItem] = useState(null);
  const all = versionsOf(data, 'measures', kind);
  const v = all.find((x) => x.id === versionId) ?? (ahead ? all.find((x) => x.status === 'ahead') : null) ?? currentOf(data, 'measures', kind);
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

  const locked = !!ctx.viewOnly?.('execute');
  // A closed quarter's weeks stay editable until it is archived; an archived measure takes none after (R11.31).
  const canValue = (m, week) => !locked && (ctx.canLead || m.owner_id === ctx.userId)
    && (v.status === 'current' ? m.active !== false : kind === 'quarter' && weekEditable(v, week));
  const before = v && kind === 'quarter' ? beforeWeeks(data, v, ctx.org) : null;
  const canBands = !locked && open && ctx.canLead;
  const saveBand = async (m, field, val) => {
    const g = goalOf(m) ?? {};
    const next = { threshold: g.threshold ?? null, target: g.target ?? null, stretch: g.stretch ?? null, [field]: val };
    typed.current[`${m.id}|${v.id}`] = next;
    setTyped((n) => n + 1);
    try { await saveMeasureGoal(ctx.org.id, m.id, v.id, next); await reload(); } catch (e) { toast(e.message); }
  };
  // Copy the bands down a level: the 3-year bands into the year, the year's into
  // the quarter. Offered only until the first band here is typed or copied.
  const srcKind = kind === 'quarter' ? 'year' : kind === 'year' ? 'three_year' : null;
  const src = srcKind ? (data.versions ?? []).find((x) => x.scope === 'measures' && x.kind === srcKind && x.status === 'current') ?? null : null;
  const hasBand = (g) => [g.threshold, g.target, g.stretch].some((x) => x !== null && x !== undefined && x !== '');
  const canCopy = canBands && src && v?.status !== 'closed'
    && !(data.goals ?? []).some((g) => g.version_id === v.id && hasBand(g)) && !Object.keys(typed.current).some((k) => k.endsWith(`|${v.id}`))
    && (data.goals ?? []).some((g) => g.version_id === src.id && hasBand(g));
  const copyBands = async () => {
    if (!src || !v) return;
    const from = (data.goals ?? []).filter((g) => g.version_id === src.id && [g.threshold, g.target, g.stretch].some((x) => x !== null && x !== undefined));
    if (!from.length) { toast(`${versionName(src, ctx.org)} has no bands to copy.`); return; }
    try {
      for (const g of from) await saveMeasureGoal(ctx.org.id, g.measure_id, v.id, { threshold: g.threshold, target: g.target, stretch: g.stretch });
      typed.current = {};
      await reload(); toast(`Copied ${from.length} ${from.length === 1 ? 'measure' : 'measures'}' bands from ${versionName(src, ctx.org)}.`);
    } catch (e) { toast(e.message); }
  };
  const copyLink = canCopy
    ? <button className="xlink copybands" onClick={copyBands}>Copy bands from {versionName(src, ctx.org, null, { withDate: false })}</button>
    : null;
  const saveValue = async (m, week, val) => {
    try { await saveMeasureValue(ctx.org.id, m.id, week, val); await reload(); } catch (e) { toast(e.message); }
  };

  // Opened from a theme card: bring that measure into view.
  useEffect(() => {
    if (focus) setTimeout(() => document.getElementById(`measure-${focus}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 120);
  }, [focus]);

  const themes = ctx.strategy?.themes ?? [];
  const themeTitle = (m) => themes.find((t) => t.id === m.theme_id)?.title ?? '';
  // A closed period keeps what it closed with, archived since or not.
  const measures = (ctx.measures ?? []).filter((m) => m.active !== false || showArchived || (v?.status === 'closed' && v.final?.measures?.[m.id]));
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
    const tp = trendPair(v, m.id, vals, ctx.org);
    return { vals, latest, goal, pv, tp,
      z: goal && latest ? zone(latest.value, goal, m.direction) : null, s: goal && latest ? score(latest.value, goal, m.direction) : null };
  };
  const rows = measures.filter((m) => (only?.ids?.length ? only.ids.includes(m.id) : whose(m.owner_id, m.created_by) && rowFilter(m))).map((m) => ({ ...m, title: m.name, _: facts(m) }));

  // Year and 3-year views: this quarter (or year) and the four before it, each
  // summed up from its own weeks by the measure's sum type.
  const sub = kind === 'year' ? 'quarter' : 'year';
  const subWord = kind === 'year' ? 'Q' : 'Y';
  const roll = (() => {
    if (!v || kind === 'quarter') return null;
    const closes = trailingCloses(data, 'measures', v, 5, ctx.org);
    const thisV = v.status === 'closed' ? closes[0]?.version ?? null : currentOf(data, 'measures', sub);
    const priors = (v.status === 'closed' ? closes.slice(1) : closes).slice(0, 4);
    return { thisV, priors };
  })();
  const has = (x) => x !== null && x !== undefined && x !== '';
  const sumUp = (m, ver) => {
    if (!ver) return null;
    // A closed period's figure is its recorded final: weekly edits don't move it (R11.31).
    const rec = ver.status === 'closed' ? ver.final?.measures?.[m.id] : undefined;
    if (rec) return has(rec.value) ? Number(rec.value) : null;
    const end = ver.status === 'closed' ? ver.ends_on : todayISO();
    const xs = (valuesBy.get(m.id) ?? []).filter((x) => x.week_ending >= ver.starts_on && x.week_ending <= end && x.value !== null && x.value !== '')
      .sort((a, b) => b.week_ending.localeCompare(a.week_ending)).map((x) => Number(x.value));
    if (!xs.length) return null;
    if (m.rollup === 'sum') return xs.reduce((a, b) => a + b, 0);
    if (m.rollup === 'avg') return Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100;
    return xs[0];
  };
  // Trend: the two newest numbers shown in the row, whichever columns they're in.
  const rollTrend = (m) => {
    const xs = [roll.thisV, ...roll.priors.map((c) => c.version)].map((ver) => sumUp(m, ver)).filter((x) => x !== null);
    return xs.length >= 2 ? xs : null;
  };
  const head = (ver, caption) => (ver
    ? <>{versionName(ver, ctx.org, null, { withDate: false })}<span className="thdate">{caption}</span></>
    : caption);
  const SUM_WORD = { avg: 'avg', sum: 'sum', last: 'last' };
  const ownerCell = (r) => <OwnerPick ctx={ctx} id={r.owner_id} canSet={!locked && (ctx.canLead || r.owner_id === ctx.userId) && r.active !== false} label={`Owner of ${r.name}`}
    onChange={async (o) => { try { await updateMeasure(r.id, { owner_id: o }); await ctx.refreshItems(); } catch (e) { toast(e.message); } }} />;
  const bandsBad = (r) => { const g = r._.goal; return g && g.threshold != null && g.target != null && g.stretch != null && !bandsValid(g, r.direction); };

  const bandCols = ['threshold', 'target', 'stretch'].map((f) => ({
    key: f, label: f[0].toUpperCase() + f.slice(1), below: f === 'threshold' ? copyLink : null, value: (r) => (r._.goal?.[f] ?? ''), th: 'band', td: (r) => `band${bandsBad(r) ? ' bandbad' : ''}`,
    show: (r) => <NumCell value={r._.goal?.[f]} editable={canBands} label={`${r.name} ${horizonName} ${f}`} onSave={(val) => saveBand(r, f, val)} />
  }));
  const rawCols = roll ? [
    { key: 'name', label: labels.measure.one, value: (r) => r.name, titleCol: true,
      line: (r) => <><button className="xlink strong" onClick={() => onMeasure(r)}>{r.name}</button><span className="meta"> · {SUM_WORD[r.rollup] ?? 'last'}</span>{r.active === false ? <span className="meta"> · archived</span> : null}</> },
    { key: 'theme', label: labels.theme.one, value: themeTitle, filter: true, td: 'nowrap', long: true },
    { key: 'owner', label: 'Owner', value: (r) => personName(ctx, r.owner_id) || 'None', filter: true, mine: (r) => r.owner_id === ctx.userId, show: ownerCell },
    { key: 'this', label: head(roll.thisV, `This ${subWord}`), th: 'nowcol', td: 'nowcol', value: (r) => sumUp(r, roll.thisV) ?? '',
      show: (r) => { const x = sumUp(r, roll.thisV); return x === null ? <span className="gap">&mdash;</span> : <>{fmtNum(x)}{r.unit && <div className="s">{r.unit}</div>}</>; } },
    { key: 'zone', label: 'Zone', filter: true,
      value: (r) => { const x = sumUp(r, roll.thisV); const z = r._.goal && x !== null ? zone(x, r._.goal, r.direction) : null; return z ? ZONE_SHORT[z] : ''; },
      sort: (r) => { const x = sumUp(r, roll.thisV); return r._.goal && x !== null ? score(x, r._.goal, r.direction) ?? '' : ''; },
      show: (r) => { const x = sumUp(r, roll.thisV); const g = r._.goal; return <ZoneChip z={g && x !== null ? zone(x, g, r.direction) : null} s={g && x !== null ? score(x, g, r.direction) : null} />; } },
    { key: 'trend', label: 'Trend',
      value: (r) => { const t = rollTrend(r); return t ? (t[0] - t[1]) * (r.direction === 'down' ? -1 : 1) : ''; },
      show: (r) => { const t = rollTrend(r); return <TrendArrow now={t?.[0]} prior={t?.[1]} direction={r.direction} />; } },
    ...[0, 1, 2, 3].map((i) => {
      const c = roll.priors[i];
      return {
        key: `p${i}`, label: head(c?.version, c ? `Prior ${subWord}${i + 1} · ${c.date}` : `Prior ${subWord}${i + 1}`),
        value: (r) => sumUp(r, c?.version) ?? '',
        show: (r) => { const x = sumUp(r, c?.version); return x === null ? <span className="gap">&mdash;</span> : <span className="cellval">{fmtNum(x)}</span>; }
      };
    }),
    ...bandCols
  ] : [
    { key: 'name', label: labels.measure.one, value: (r) => r.name, titleCol: true,
      line: (r) => <><button className="xlink strong" onClick={() => onMeasure(r)}>{r.name}</button>{r.active === false ? <span className="meta"> · archived</span> : null}</> },
    { key: 'theme', label: labels.theme.one, value: themeTitle, filter: true, td: 'nowrap', long: true },
    { key: 'owner', label: 'Owner', value: (r) => personName(ctx, r.owner_id) || 'None', filter: true, mine: (r) => r.owner_id === ctx.userId, show: ownerCell },
    { key: 'latest', label: v?.status === 'closed' ? 'Final' : 'Latest', value: (r) => (r._.latest ? Number(r._.latest.value) : ''),
      show: (r) => (r._.latest ? <>{fmtNum(r._.latest.value)}{r.unit && <div className="s">{r.unit}</div>}</> : <span className="gap">&mdash;</span>) },
    { key: 'zone', label: 'Zone', value: (r) => (r._.z ? ZONE_SHORT[r._.z] : ''), sort: (r) => (r._.s ?? ''), filter: true,
      show: (r) => <><ZoneChip z={r._.z} s={r._.s} />{r._.latest && !r._.latest.final && <div className="s">{fmtWeek(r._.latest.week_ending)}</div>}</> },
    { key: 'trend', label: 'Trend', value: (r) => (r._.tp ? (r._.tp.now - r._.tp.before) * (r.direction === 'down' ? -1 : 1) : ''),
      show: (r) => <TrendArrow now={r._.tp?.now} prior={r._.tp?.before} direction={r.direction} /> },
    { key: 'prior', label: prior ? versionName(prior, ctx.org, all, { withDate: false }) : 'Prior', value: (r) => (r._.pv ? Number(r._.pv.value) : ''), show: (r) => (r._.pv ? fmtNum(r._.pv.value) : <span className="gap">&mdash;</span>) },
    ...bandCols,
    ...hist.map((c, i) => ({
      key: `h-${c.key}`, label: c.date ? <>{c.label}{i === 0 ? ' →' : ''}<span className="thdate">{c.date}</span></> : `${c.label}${i === 0 ? ' →' : ''}`, th: i === 0 && v?.status === 'current' ? 'nowcol' : '', td: i === 0 && v?.status === 'current' ? 'nowcol' : '',
      value: (r) => {
        const x = c.week ? r._.vals.find((y) => y.week_ending === c.week)?.value : c.close?.final?.measures?.[r.id]?.value;
        return x === null || x === undefined || x === '' ? '' : Number(x);
      },
      show: (r) => (c.week
        ? <NumCell value={r._.vals.find((y) => y.week_ending === c.week)?.value} editable={canValue(r, c.week)} label={`${r.name}, week ending ${c.label}`} onSave={(val) => saveValue(r, c.week, val)} />
        : <span className="cellval">{fmtNum(c.close?.final?.measures?.[r.id]?.value) || <span className="gap">&mdash;</span>}</span>)
    }))
  ];

  // Measure, Owner, Zone, Trend, the latest value, the bands, then the weeks
  // (or earlier quarters and years), and the prior version last. Theme is an
  // optional column. A measure's open issues show under its name when rows are expanded.
  const RANK = { name: 0, theme: 1, owner: 2, zone: 3, trend: 4, this: 5, latest: 5, threshold: 6, target: 6, stretch: 6, prior: 8 };
  const issuesFor = (m) => (ctx.items ?? []).filter((x) => x.kind === 'issue' && keepsKind(ctx.org, 'issue') && x.measure_id === m.id && !['solved', 'dropped'].includes(x.state) && !x.archived);
  const cols = [...rawCols].sort((a, b) => (RANK[a.key] ?? 7) - (RANK[b.key] ?? 7)).map((c) => {
    if (c.key === 'theme') return { ...c, optional: true, alwaysFilter: true };
    if (c.key !== 'name') return c;
    return { ...c, under: (r) => <>
      {expanded && issuesFor(r).map((x) => <button key={x.id} className="xlink rowlink issue" onClick={() => setOpenItem(x)}>{labels.issue.one}: {x.title} ↗</button>)}
      <div className="rowsocial"><ListSocial ctx={ctx} kind="measure" id={r.id} title={r.name} /></div>
      <PickIt ctx={ctx} kind="measure" row={r} /></> };
  });

  return (
    <div>
      <VersionBar ctx={ctx} scope="measures" kind={kind} setKind={setKind} version={v} setVersionId={setVersionId} data={data} onChanged={reload} newButton={newButton} />
      <p className="meta periodhint">
        {!v ? '' : v.status === 'ahead' ? `Set the ${horizonName} bands for ${versionName(v, ctx.org, all)}. Numbers are entered once it goes live.`
          : kind === 'quarter' ? (v.status === 'closed' ? closedNote(data, v, ctx.org) : before || startsLater(v) ? '' : "Type this week's number in the first week column.")
            : kind === 'year' ? 'Annual targets. This quarter and the four before it, each summed up from its weeks by the measure\'s sum type (Avg, Sum, or Last).'
              : '3-year outcomes. This year and the four before it, each summed up from its weeks by the measure\'s sum type (Avg, Sum, or Last).'}
        {' '}Zone: below threshold Unacc, to target Sat, to stretch Good, past stretch Great.
      </p>
      {before && (
        <p className="countedbar">{before.text} {before.open && <button className="btn ghost small" onClick={() => setVersionId(before.open.id)}>Open {versionName(before.open, ctx.org, all, { withDate: false })}</button>}</p>
      )}
      {only?.ids?.length > 0 && (
        <p className="countedbar">Showing <b>{only.label}</b>. <button className="xlink" onClick={onShowAll}>Show all</button></p>
      )}
      {v && (
        <DataTable cols={cols} rows={rows} noun={labels.measure.many.toLowerCase()} filters={{ ...(view?.filters ?? {}), ...(filters ?? {}) }}
          search={(r) => [r.name, r.note, themeTitle(r), personName(ctx, r.owner_id)].join(' ')}
          initialSort={view?.sort ?? { key: 'theme', dir: 1 }} initialQ={view?.q ?? ''} right={right} showing={view?.cols}
          rowOpen={onMeasure} rowProps={(r) => ({ id: `measure-${r.id}`, className: `${r.active === false ? 'retired' : ''}${focus === r.id ? ' focused' : ''}` })}
          empty={`No ${labels.measure.many.toLowerCase()} yet.`}
          shows={[{ label: 'Archived', on: showArchived, set: setShowArchived }]} />
      )}
      {rows.some(bandsBad) && <p className="err">Some bands are out of order. Threshold, target, and stretch should step toward better.</p>}
      <OpenItem ctx={ctx} open={openItem} onClose={() => setOpenItem(null)} />
    </div>
  );
}
