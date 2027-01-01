import React, { useEffect, useMemo, useState } from 'react';
import { useToast } from '../components/ui.jsx';
import { setItemWeek, saveItem } from '../lib/api.js';
import { CLOSED } from '../lib/itemCore.js';
import { labelsFor, personName, fmtDay } from '../components/items.jsx';
import { DataTable } from '../components/ItemTable.jsx';
import { RowSocial, useRowView } from '../components/ListSocial.jsx';
import PickIt from '../components/PickIt.jsx';
import { VersionBar, Owner8, OwnerPick, THEME_STATUS, CodeSelect } from '../components/PeriodBar.jsx';
import { fmtWeek, todayISO, weekEnding, CODES, CODE_ORDER, initiativeStatus, INIT_STATUS } from '../lib/periods.js';
import { versionsOf, currentOf, versionName, versionWeeks, trailingCloses, fiscalOf, beforeWeeks, closedNote, weekEditable, startsLater } from '../lib/versions.js';
import OpenItem from '../components/OpenItem.jsx';

/**
 * Rocks are the unit of work under themes and initiatives. One horizon and
 * one version at a time: a quarter's rocks with their weekly codes (newest
 * first); a year's initiatives with the current quarter and the last four
 * quarter closes; a 3-year period's themes with the current year and the last
 * three year closes. A closed version shows each final status as it closed.
 */
export default function RocksView({ ctx, only, whose = () => true, data, reload, onEdit, focus, filters, newButton, view, right, rowFilter = () => true, ahead = false }) {
  const labels = labelsFor(ctx.org);
  const toast = useToast();
  const [kind, setKind] = useState('quarter');
  const [versionId, setVersionId] = useState(null);
  const [open, setOpen] = useState(null);
  const [counted, setCounted] = useState(null);
  const [showArchived, setShowArchived] = useState(false);     // { ids, label, versionId } from a Year or 3-year count
  const all = versionsOf(data, 'rocks', kind);
  const v = all.find((x) => x.id === versionId) ?? (ahead ? all.find((x) => x.status === 'ahead') : null) ?? currentOf(data, 'rocks', kind);
  const rocks = (ctx.items ?? []).filter((i) => i.kind === 'rock');
  const liveRocks = rocks.filter((r) => !r.archived);

  const weeksBy = useMemo(() => {
    const m = new Map();
    for (const w of data.weeks ?? []) m.set(`${w.item_id}|${w.week_ending}`, w.code);
    return m;
  }, [data.weeks]);

  const setCode = async (rock, week, code) => {
    try { await setItemWeek(ctx.org.id, rock.id, week, code || null); await Promise.all([reload(), ctx.refreshItems()]); }
    catch (e) { toast(e.message); }
  };

  const before = v && kind === 'quarter' ? beforeWeeks(data, v, ctx.org) : null;

  // A Year or 3-year count opens the quarter page with just those rocks.
  const showCounted = (list, label, picked = false) => {
    const newest = [...list].sort((a, b) => (b.quarter_start ?? '').localeCompare(a.quarter_start ?? ''))[0];
    setCounted({ ids: list.map((r) => r.id), label, picked });
    setKind('quarter'); setVersionId(newest?.version_id ?? null);
  };
  useEffect(() => { if (kind !== 'quarter') setCounted(null); }, [kind]);
  // From a Miles link: just those rocks, in their quarter, ready to code.
  useEffect(() => {
    if (!only?.ids?.length) return;
    const list = rocks.filter((r) => only.ids.includes(r.id));
    if (list.length) showCounted(list, only.label, true);
  }, [only, rocks.length]);

  // Opened from a theme card: go to the rock's version and bring it into view.
  useEffect(() => {
    if (!focus?.id) return;
    setKind('quarter'); setVersionId(focus.version_id ?? null);
    setTimeout(() => document.getElementById(`rock-${focus.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150);
  }, [focus?.id]);

  return (
    <div>
      <VersionBar ctx={ctx} scope="rocks" kind={kind} setKind={setKind} version={v} setVersionId={setVersionId} data={data} newButton={newButton}
        onChanged={async () => { await Promise.all([reload(), ctx.refreshItems()]); }} />
      <p className="meta periodhint">
        {!v ? '' : kind === 'quarter'
          ? (v.status === 'closed' ? <>{closedNote(data, v, ctx.org)}</>
            : startsLater(v) && before ? '' : v.status === 'ahead' ? <>Plan {labels.rock.many.toLowerCase()} for {versionName(v, ctx.org, all)}. Codes start once it goes live.</>
              : <>Pick each week's code: <b>G</b> on schedule, <b>Y</b> at risk, <b>R</b> blocked, <b>C</b> complete, <b>D</b> dropped. The latest code is the {labels.rock.one.toLowerCase()}'s status.</>)
          : kind === 'year' ? <>{labels.initiative.many} for {versionName(v, ctx.org, all)}: status now, then the final status at each of the last four quarter closes.</>
            : <>{labels.theme.many} for {versionName(v, ctx.org, all)}: status now, then the final status at each of the last three year closes.</>}
      </p>

      {before && (
        <p className="countedbar">{before.text} {before.open && <button className="btn ghost small" onClick={() => setVersionId(before.open.id)}>Open {versionName(before.open, ctx.org, all, { withDate: false })}</button>}</p>
      )}
      {v && kind === 'quarter' && counted && (
        <p className="countedbar">{counted.picked ? <>Showing <b>{counted.label}</b>.</> : <>Showing the {counted.ids.length} {labels.rock.many.toLowerCase()} counted for <b>{counted.label}</b>.</>} <button className="xlink" onClick={() => setCounted(null)}>Show all</button></p>
      )}
      {v && kind === 'quarter' && <QuarterView ctx={ctx} labels={labels} v={v} weeksBy={weeksBy}
        rocks={counted ? rocks.filter((r) => counted.ids.includes(r.id)) : rocks.filter((r) => r.version_id === v.id && (showArchived || !r.archived) && whose(r.owner_id, r.created_by) && rowFilter(r))}
        showArchived={showArchived} setShowArchived={setShowArchived}
        onCode={setCode} onOpen={setOpen} focus={focus?.id} filters={counted ? {} : filters} view={view} right={right} />}
      {v && kind === 'year' && <YearView ctx={ctx} whose={whose} labels={labels} v={v} data={data} rocks={liveRocks} onEdit={onEdit} filters={filters} onCount={showCounted} />}
      {v && kind === 'three_year' && <ThreeYearView ctx={ctx} whose={whose} labels={labels} v={v} data={data} onEdit={onEdit} filters={filters} onCount={showCounted} />}

      <OpenItem ctx={ctx} open={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function StatusChip({ tone, children }) {
  return <span className={`statechip tone-${tone}`}>{children}</span>;
}

/** A rock's status: its final status once the version closed, else its latest code. */
function rockStatus(r, v) {
  const fin = v?.status === 'closed' ? v.final?.rocks?.[r.id] : null;
  if (fin) return fin.code ? [CODES[fin.code].tone, CODES[fin.code].label] : ['muted', fin.disposition === 'carry' ? 'Carried forward' : 'No status'];
  if (r.state === 'carried') return ['muted', 'Carried forward'];
  if (r.state === 'dropped') return ['muted', 'Dropped'];
  if (r.status_code) return [CODES[r.status_code].tone, CODES[r.status_code].label];
  if (r.state === 'done') return ['done', 'Complete'];
  return ['muted', 'No code yet'];
}

const themeOf = (ctx, id) => (ctx.strategy?.themes ?? []).find((t) => t.id === id);
const initOf = (ctx, id) => (ctx.strategy?.initiatives ?? []).find((t) => t.id === id);

/* ------------------------------------------------------------ a quarter */

function QuarterView({ ctx, labels, v, rocks, weeksBy, onCode, onOpen, focus, filters, showArchived, setShowArchived, view, right }) {
  const weeks = versionWeeks(v, ctx.org);
  const expanded = useRowView()[0] === 'expanded';
  // Any rock in an open version can be coded, unless it was carried forward. A closed
  // quarter's weeks stay editable on all its rocks, until it is archived (R11.31).
  const locked = !!ctx.viewOnly?.('execute');
  const canCode = (r, w) => !locked && (v.status === 'current' ? r.state !== 'carried' : !r.archived && weekEditable(v, w))
    && (ctx.canEdit || r.owner_id === ctx.userId || r.created_by === ctx.userId);
  // Weeks off: every Y or R week, plus every week left blank once a code has
  // been entered. Blanks before the first code don't count, and a Complete
  // or Dropped code stops the count.
  const offWeeks = (r) => {
    let n = 0, started = false;
    for (const w of [...weeks].reverse()) {          // oldest first
      const c = weeksBy.get(`${r.id}|${w}`);
      if (c === 'C' || c === 'D') break;
      if (c === 'Y' || c === 'R') n += 1;
      // This week isn't due yet.
      else if (!c && started && w !== weekEnding(todayISO())) n += 1;
      if (c) started = true;
    }
    return n;
  };
  const now = v.status === 'current';
  // The open issues raised on a rock. They show under its name when rows are expanded.
  const issuesFor = (r) => (ctx.items ?? []).filter((x) => x.kind === 'issue' && x.parent_id === r.id && !['solved', 'dropped'].includes(x.state) && !x.archived);

  const cols = [
    { key: 'title', label: labels.rock.one, value: (r) => r.title, titleCol: true, td: 'rockname',
      line: (r) => <><button className="xlink strong" onClick={() => onOpen(r)}>{r.title}</button>{r.carried_from && <span className="meta"> · carried in</span>}</>,
      under: (r) => <>{expanded && issuesFor(r).map((x) => <button key={x.id} className="xlink rowlink issue" onClick={() => onOpen(x)}>{labels.issue.one}: {x.title} ↗</button>)}
        {r.id && <div className="rowsocial"><RowSocial ctx={ctx} item={r} /></div>}
        <PickIt ctx={ctx} kind="rock" row={r} /></> },
    { key: 'theme', label: labels.theme.one, value: (r) => themeOf(ctx, r.theme_id)?.title ?? '', filter: true, alwaysFilter: true, optional: true, td: 'nowrap', long: true },
    { key: 'initiative', label: labels.initiative.one, value: (r) => { const i = initOf(ctx, r.initiative_id); return i && !i.is_default ? i.title : ''; }, filter: true, optional: true, long: true },
    { key: 'owner', label: 'Owner', value: (r) => personName(ctx, r.owner_id) || 'None', filter: true, mine: (r) => r.owner_id === ctx.userId,
      show: (r) => <OwnerPick ctx={ctx} id={r.owner_id} canSet={!locked && (ctx.canLead || r.owner_id === ctx.userId) && !r.archived && v.status !== 'closed'} label={`Owner of ${r.title}`}
        onChange={async (o) => { try { await saveItem(ctx.org.id, { id: r.id, owner_id: o }); await ctx.refreshItems(); } catch (e) { window.alert(e.message); } }} /> },
    { key: 'status', label: 'Status', value: (r) => rockStatus(r, v)[1], filter: true, sort: (r) => { const c = r.status_code; return c ? CODE_ORDER.indexOf(c) : 9; },
      show: (r) => { const [tone, label] = rockStatus(r, v); return <StatusChip tone={tone}>{label}</StatusChip>; } },
    { key: 'off', label: 'Wks off', value: offWeeks },
    { key: 'due', label: 'Due', value: (r) => r.due_on ?? '', show: (r) => fmtDay(r.due_on) },
    ...weeks.map((w, i) => ({
      key: w, label: `${fmtWeek(w)}${i === 0 ? ' →' : ''}`, th: i === 0 && now ? 'nowcol' : '', td: i === 0 && now ? 'nowcol' : '',
      value: (r) => weeksBy.get(`${r.id}|${w}`) ?? '',
      show: (r) => {
        const code = weeksBy.get(`${r.id}|${w}`);
        return canCode(r, w)
          ? <CodeSelect code={code} onChange={(c) => onCode(r, w, c)} label={`${r.title}, week ending ${fmtWeek(w)}`} />
          : <span className={`codecell ${code ? `c-${code}` : 'c-none'}`}>{code ?? '·'}</span>;
      }
    }))
  ];

  return (
    <>
      <DataTable cols={cols} rows={rocks} noun={labels.rock.many.toLowerCase()} filters={{ ...(view?.filters ?? {}), ...(filters ?? {}) }}
        search={(r) => [r.title, r.done_means, themeOf(ctx, r.theme_id)?.title, initOf(ctx, r.initiative_id)?.title, personName(ctx, r.owner_id)].join(' ')}
        initialSort={view?.sort ?? { key: 'theme', dir: 1 }} initialQ={view?.q ?? ''} right={right} showing={view?.cols}
        rowOpen={onOpen} rowProps={(r) => ({ id: `rock-${r.id}`, className: `${(CLOSED.has(r.state) && r.state !== 'done') || r.archived ? 'retired' : ''}${focus === r.id ? ' focused' : ''}` })}
        empty={`No ${labels.rock.many.toLowerCase()} in ${versionName(v, ctx.org)} yet.`}
        shows={[{ label: 'Archived', on: showArchived, set: setShowArchived }]} />
    </>
  );
}

/* ------------------------------------------------------------ status rollups */

// Several statuses into one, worst first: any off track is off track.
function rollup(statuses) {
  const s = statuses.filter(Boolean);
  if (!s.length) return null;
  if (s.includes('off')) return 'off';
  if (s.includes('risk')) return 'risk';
  if (s.every((x) => x === 'done')) return 'done';
  return 'on';
}
const Status = ({ s }) => (s && INIT_STATUS[s]
  ? <StatusChip tone={INIT_STATUS[s].tone}>{INIT_STATUS[s].label}</StatusChip>
  : <span className="gap">&mdash;</span>);
const STATE_WORD = { done: 'Done', dropped: 'Dropped', carried: 'Carried forward' };

// A rock counts as complete when it closed as done or its last code is Complete.
const isDone = (r, cv) => {
  const f = cv?.final?.rocks?.[r.id];
  return (f?.state ?? r.state) === 'done' || (f?.code ?? r.status_code) === 'C';
};
// One column: how many rocks were counted and what share is complete. The
// count opens the quarter page with just those rocks.
const countCol = (key, list, cv, nowcol, onCount, what) => {
  const pct = (l) => Math.round((l.filter((r) => isDone(r, cv)).length / l.length) * 100);
  return {
    key: `${key}-n`, label: <>Rocks<span className="thdate"># and %C</span></>, th: nowcol ? 'nowcol' : undefined, td: nowcol ? 'nowcol nowrap' : 'nowrap',
    value: (x) => { const l = list(x); return l?.length ? pct(l) : ''; },
    show: (x) => {
      const l = list(x);
      if (!l?.length) return <span className="gap">&mdash;</span>;
      return <button className="xlink" title="Show these rocks" onClick={() => onCount(l, what(x))}>{l.length} · {pct(l)}%</button>;
    }
  };
};

/* ------------------------------------------------------------ a year */

// Laid out like a quarter: the initiative and its key fields, then its status
// now and its final status at each of the last four quarter closes.
export function YearView({ ctx, whose = () => true, labels, v, data, rocks, onEdit, filters, onCount }) {
  const locked = !!ctx.viewOnly?.('execute');
  const qv = currentOf(data, 'rocks', 'quarter');
  const closes = trailingCloses(data, 'rocks', v, 4, ctx.org);
  const allInits = ctx.strategy?.initiatives ?? [];
  const loose = new Set(allInits.filter((i) => i.is_default).map((i) => i.id));
  // Rocks with no initiative of their own report as a row under each theme.
  const under = (ini) => (r) => (ini.none ? (!r.initiative_id || loose.has(r.initiative_id)) && (r.theme_id ?? null) === ini.theme_id : r.initiative_id === ini.id);
  const noneRows = [...(ctx.strategy?.themes ?? []).filter((t) => t.active).map((t) => t.id), null]
    .map((tid) => ({ id: `__none-${tid}`, title: `No ${labels.initiative.one.toLowerCase()}`, none: true, state: 'open', theme_id: tid }));
  const inits = [...allInits.filter((i) => !i.is_default && i.version_id === v.id), ...noneRows];
  const nowRocks = (ini) => rocks.filter((r) => under(ini)(r) && r.version_id === qv?.id && !['carried', 'dropped'].includes(r.state));
  const closeRocks = (ini, cv) => rocks.filter((r) => under(ini)(r) && r.version_id === cv.id && (cv.final?.rocks?.[r.id]?.state ?? r.state) !== 'dropped');
  const nowOf = (ini) => { const s = initiativeStatus(nowRocks(ini)); return s === 'none' ? null : s; };
  const statusOf = (ini) => {
    if (ini.none) return nowOf(ini);
    if (v.status === 'closed') return v.final?.initiatives?.[ini.id]?.status ?? null;
    if (ini.state !== 'open') return ini.state === 'done' ? 'done' : null;
    return nowOf(ini);
  };
  // An initiative's status at a quarter close, from its rocks' final codes then.
  const atClose = (ini, cv) => {
    const s = initiativeStatus(rocks.filter((r) => under(ini)(r) && r.version_id === cv.id)
      .map((r) => ({ status_code: cv.final?.rocks?.[r.id]?.code ?? r.status_code })));
    return s === 'none' ? null : s;
  };
  const showNow = v.status === 'current' && qv;
  const label = (s) => INIT_STATUS[s]?.label ?? '';

  const cols = [
    { key: 'title', label: labels.initiative.one, value: (i) => i.title, titleCol: true,
      line: (i) => <>{i.none ? <i>{i.title}</i> : !locked && ctx.canLead && v.status !== 'closed' ? <button className="xlink strong" onClick={() => onEdit('initiatives', i)}>{i.title}</button> : <b>{i.title}</b>}{i.carried_from && <span className="meta"> · carried in</span>}</> },
    { key: 'theme', label: labels.theme.one, value: (i) => themeOf(ctx, i.theme_id)?.title ?? '', filter: true, td: 'nowrap', long: true },
    { key: 'owner', label: 'Owner', value: (i) => personName(ctx, i.owner_id) || 'None', filter: true, mine: (i) => i.owner_id === ctx.userId, show: (i) => <Owner8 ctx={ctx} id={i.owner_id} /> },
    ...(showNow ? [] : [{ key: 'status', label: v.status === 'closed' ? 'Final' : 'Status', value: (i) => label(statusOf(i)) || STATE_WORD[i.state] || '', filter: true,
      show: (i) => (statusOf(i) ? <Status s={statusOf(i)} /> : <span className="meta">{STATE_WORD[i.state] ?? 'No status'}</span>) }]),
    ...(showNow ? [{
      key: 'now', label: `${versionName(qv, ctx.org)} →`, th: 'nowcol', td: 'nowcol', filter: true, value: (i) => label(statusOf(i)), show: (i) => <Status s={statusOf(i)} />
    }, countCol('now', nowRocks, null, true, onCount, (i) => `${i.title} · ${themeOf(ctx, i.theme_id)?.title ?? ''} · ${versionName(qv, ctx.org)}`)] : []),
    ...closes.flatMap((c, k) => [{
      key: `c-${c.key}`, label: <>{c.label}{!showNow && k === 0 ? ' →' : ''}<span className="thdate">{c.date}</span></>,
      value: (i) => (c.version ? label(atClose(i, c.version)) : ''),
      show: (i) => (c.version ? <Status s={atClose(i, c.version)} /> : null)
    }, countCol(`c-${c.key}`, (i) => (c.version ? closeRocks(i, c.version) : null), c.version, false, onCount, (i) => `${i.title} · ${themeOf(ctx, i.theme_id)?.title ?? ''} · ${c.label}`)])
  ];
  // A no-initiative row shows only when it has rocks to count.
  const rows = inits.filter((i) => (i.none || whose(i.owner_id, i.created_by))).filter((i) => !i.none || nowRocks(i).length || closes.some((c) => c.version && closeRocks(i, c.version).length));

  return (
    <DataTable cols={cols} rows={rows} noun={labels.initiative.many.toLowerCase()} filters={filters?.theme ? { theme: filters.theme } : {}}
      search={(i) => [i.title, i.done_means, themeOf(ctx, i.theme_id)?.title].join(' ')} initialSort={{ key: 'theme', dir: 1 }}
      empty={`No ${labels.initiative.many.toLowerCase()} in ${versionName(v, ctx.org)}.`}
      extra={!locked && ctx.canLead && v.status !== 'closed' && <button className="xlink" onClick={() => onEdit('initiatives', { version_id: v.id, theme_id: (ctx.strategy?.themes ?? []).find((t) => t.active)?.id, title: '' })}>+ {labels.initiative.one}</button>} />
  );
}

/* ------------------------------------------------------------ 3 years */

// Laid out like a quarter: the theme and its key fields, then its status now
// and its final status at each of the last three year closes.
export function ThreeYearView({ ctx, whose = () => true, labels, v, data, onEdit, onCount }) {
  const locked = !!ctx.viewOnly?.('execute');
  const yv = currentOf(data, 'rocks', 'year');
  const qv = currentOf(data, 'rocks', 'quarter');
  const closes = trailingCloses(data, 'rocks', v, 3, ctx.org);
  const fin = v.status === 'closed' ? (v.final?.themes ?? {}) : {};
  const themes = (ctx.strategy?.themes ?? []).filter((t) => (t.active || fin[t.id]) && whose(t.owner_id, t.created_by));
  const inits = ctx.strategy?.initiatives ?? [];
  const rocks = (ctx.items ?? []).filter((r) => r.kind === 'rock' && !r.archived);
  const yearInits = (t) => inits.filter((i) => i.theme_id === t.id && !i.is_default && i.version_id === yv?.id && ['open', 'done'].includes(i.state));
  const loose = new Set(inits.filter((i) => i.is_default).map((i) => i.id));
  const noInit = (t) => (r) => r.theme_id === t.id && (!r.initiative_id || loose.has(r.initiative_id));
  const st = (s) => (s === 'none' ? null : s);
  // A theme now: the worst of its initiatives this year (an initiative closed as
  // done counts as done), with its rocks that have no initiative as one more.
  const nowOf = (t) => rollup([
    ...yearInits(t).map((i) => (i.state === 'done' ? 'done'
      : st(initiativeStatus(rocks.filter((r) => r.initiative_id === i.id && r.version_id === qv?.id && !['carried', 'dropped'].includes(r.state)))))),
    st(initiativeStatus(rocks.filter((r) => noInit(t)(r) && r.version_id === qv?.id && !['carried', 'dropped'].includes(r.state))))
  ]);
  const statusOf = (t) => (v.status === 'closed' ? fin[t.id]?.status ?? null : nowOf(t));
  // A theme at a year close: its initiatives' final statuses then, and its rocks
  // with no initiative as they stood at the last quarter close in that year.
  const lastQuarter = (cv) => (data.versions ?? []).filter((x) => x.scope === 'rocks' && x.kind === 'quarter' && x.status === 'closed' && !x.archived
    && x.starts_on >= cv.starts_on && x.starts_on <= cv.ends_on).sort((a, b) => b.ends_on.localeCompare(a.ends_on))[0];
  const atClose = (t, cv) => {
    const q = lastQuarter(cv);
    const loose = q ? st(initiativeStatus(rocks.filter((r) => noInit(t)(r) && r.version_id === q.id)
      .map((r) => ({ status_code: q.final?.rocks?.[r.id]?.code ?? r.status_code, state: q.final?.rocks?.[r.id]?.state ?? r.state })))) : null;
    return rollup([...inits.filter((i) => i.theme_id === t.id && i.version_id === cv.id && !i.is_default).map((i) => cv.final?.initiatives?.[i.id]?.status), loose]);
  };
  const showNow = v.status === 'current' && yv;
  // A theme's rocks in a year: the quarters of its fiscal year, or of its own
  // dates where those run wider at the start or shorter at the end (R11.31).
  const yearRocks = (t, yr) => {
    if (!yr) return null;
    const f = fiscalOf(yr, ctx.org);
    const from = yr.starts_on < f.start ? yr.starts_on : f.start;
    const to = yr.status !== 'closed' ? null : yr.ends_on < f.end ? yr.ends_on : f.end;
    return rocks.filter((r) => r.theme_id === t.id && r.state !== 'dropped' && r.quarter_start
      && r.quarter_start >= from && (!to || r.quarter_start <= to));
  };
  const label = (s) => (v.status === 'closed' ? THEME_STATUS[s] : INIT_STATUS[s]?.label) ?? '';

  const cols = [
    { key: 'title', label: labels.theme.one, value: (t) => t.title, titleCol: true,
      line: (t) => (!locked && ctx.canLead && v.status !== 'closed' ? <button className="xlink strong" onClick={() => onEdit('themes', t)}>{t.title}</button> : <b>{t.title}</b>) },
    { key: 'owner', label: 'Owner', value: (t) => personName(ctx, fin[t.id]?.owner_id ?? t.owner_id), filter: true, show: (t) => <Owner8 ctx={ctx} id={fin[t.id]?.owner_id ?? t.owner_id} /> },
    ...(showNow ? [] : [{ key: 'status', label: v.status === 'closed' ? 'Final' : 'Status', value: (t) => label(statusOf(t)), filter: true,
      show: (t) => (statusOf(t) ? <StatusChip tone={INIT_STATUS[statusOf(t)]?.tone ?? 'muted'}>{label(statusOf(t))}</StatusChip> : <span className="gap">&mdash;</span>) }]),
    { key: 'inits', label: labels.initiative.many, value: (t) => yearInits(t).length },
    ...(showNow ? [{
      key: 'now', label: `${versionName(yv, ctx.org)} →`, th: 'nowcol', td: 'nowcol', filter: true, value: (t) => INIT_STATUS[nowOf(t)]?.label ?? '', show: (t) => <Status s={nowOf(t)} />
    }, countCol('now', (t) => yearRocks(t, yv), null, true, onCount, (t) => `${t.title} · ${versionName(yv, ctx.org)}`)] : []),
    ...closes.flatMap((c, k) => [{
      key: `c-${c.key}`, label: <>{c.label}{!showNow && k === 0 ? ' →' : ''}<span className="thdate">{c.date}</span></>,
      value: (t) => (c.version ? INIT_STATUS[atClose(t, c.version)]?.label ?? '' : ''),
      show: (t) => (c.version ? <Status s={atClose(t, c.version)} /> : null)
    }, countCol(`c-${c.key}`, (t) => (c.version ? yearRocks(t, c.version) : null), null, false, onCount, (t) => `${t.title} · ${c.label}`)])
  ];

  return (
    <DataTable cols={cols} rows={themes} noun={labels.theme.many.toLowerCase()} filters={{}}
      search={(t) => [t.title, t.success_outcome, t.description].join(' ')} initialSort={{ key: 'title', dir: 1 }}
      empty={`No ${labels.theme.many.toLowerCase()} yet.`} />
  );
}
