import React, { useMemo, useState } from 'react';
import { StateChip, personName, fmtDay, today, STATES, PRIORITY } from './items.jsx';
import { Owner8 } from './PeriodBar.jsx';

/**
 * A table you can sort by clicking a header, search, and filter by any
 * column marked `filter`. Columns: { key, label, value(row), show(row)?,
 * filter?, num?, main?, th?, td? }. Used by every list in Execute.
 */
export function DataTable({ cols, rows, initialSort, filters: initialFilters = {}, search = (r) => r.title ?? '', noun = 'rows',
  rowProps = () => ({}), empty, tableClass = '', extra = null }) {
  const [sort, setSort] = useState(initialSort ?? { key: cols[0].key, dir: 1 });
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState(initialFilters);
  const [seed, setSeed] = useState(initialFilters);
  // Opened again with new filters (a link from a theme card): take them.
  if (seed !== initialFilters && JSON.stringify(seed) !== JSON.stringify(initialFilters)) { setSeed(initialFilters); setFilters(initialFilters); }

  const choices = useMemo(() => Object.fromEntries(cols.filter((c) => c.filter).map((c) => [c.key,
    [...new Set(rows.map((r) => c.value(r)).filter((v) => v !== '' && v != null))].sort((a, b) => String(a).localeCompare(String(b)))])), [cols, rows]);

  const shown = useMemo(() => {
    const col = cols.find((c) => c.key === sort.key) ?? cols[0];
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => !needle || String(search(r)).toLowerCase().includes(needle))
      .filter((r) => Object.entries(filters).every(([k, v]) => !v || String(cols.find((c) => c.key === k)?.value(r) ?? '') === v))
      .sort((a, b) => {
        const key = col.sort ?? col.value;
        const x = key(a), y = key(b);
        if (x === y) return 0;
        if (x === '' || x == null) return 1;
        if (y === '' || y == null) return -1;
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir;
      });
  }, [rows, cols, sort, q, filters]);

  const head = (c) => (
    <th key={c.key} className={c.th ?? ''} aria-sort={sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button className="sorthead" onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? -s.dir : 1 }))}>
        {c.label}{sort.key === c.key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}
      </button>
    </th>
  );
  const active = q || Object.values(filters).some(Boolean);

  return (
    <div>
      <div className="tablefilters">
        <input type="search" className="field inline" placeholder={`Search ${noun}`} value={q}
          onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        {cols.filter((c) => c.filter && (choices[c.key]?.length > 1 || filters[c.key])).map((c) => (
          <select key={c.key} className="field inline" aria-label={`Filter by ${c.label}`} value={filters[c.key] ?? ''}
            onChange={(e) => setFilters({ ...filters, [c.key]: e.target.value })}>
            <option value="">{c.label}: all</option>
            {[...new Set([...(choices[c.key] ?? []), ...(filters[c.key] ? [filters[c.key]] : [])])].map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        ))}
        {active && <button className="xlink" onClick={() => { setQ(''); setFilters({}); }}>Clear</button>}
        {extra}
        <span className="meta" style={{ marginLeft: 'auto' }}>{shown.length} of {rows.length}</span>
      </div>
      {!shown.length
        ? <p className="empty">{rows.length ? 'Nothing matches those filters.' : (empty ?? `No ${noun} here yet.`)}</p>
        : (
          <div className="tablewrap">
            <table className={`mtable ptable ${tableClass}`}>
              <thead><tr>{cols.map(head)}</tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} {...rowProps(r)}>
                    {cols.map((c) => (
                      <td key={c.key} className={typeof c.td === 'function' ? c.td(r) : (c.td ?? (c.main ? 'name' : ''))}>
                        {c.show ? c.show(r) : (c.value(r) === '' || c.value(r) == null ? <span className="gap">&mdash;</span> : String(c.value(r)))}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}

/* ------------------------------------------------------------ issues, commitments, decisions */

const ISSUE_TYPE = { blocker: 'Blocker', idea: 'Idea', insight: 'Insight' };
const day = (s) => (s ? String(s).slice(0, 10) : '');

function statusText(i) {
  if (i.kind === 'commitment' && i.outcome) return { kept: 'Kept', kept_moved: 'Kept, moved', cancelled_in_time: 'Cancelled in time', late: 'Done late', missed: 'Missed' }[i.outcome] ?? i.outcome;
  if (i.kind === 'commitment' && !['done', 'cancelled'].includes(i.state) && i.due_on && i.due_on < today()) return 'Overdue';
  return (STATES[i.kind] ?? []).find(([v]) => v === i.state)?.[1] ?? i.state;
}

/** What an issue is tied to: a rock, a measure, an initiative or a theme. */
export function tiedTo(ctx, i, labels) {
  const s = ctx.strategy ?? {};
  if (i.parent_id) { const r = (ctx.items ?? []).find((x) => x.id === i.parent_id); if (r) return `${labels[r.kind]?.one ?? ''}: ${r.title}`; }
  if (i.measure_id) { const m = (ctx.measures ?? []).find((x) => x.id === i.measure_id); if (m) return `${labels.measure.one}: ${m.name}`; }
  if (i.initiative_id) { const n = (s.initiatives ?? []).find((x) => x.id === i.initiative_id); if (n && !n.is_default) return `${labels.initiative.one}: ${n.title}`; }
  if (i.theme_id) { const t = (s.themes ?? []).find((x) => x.id === i.theme_id); if (t) return `${labels.theme.one}: ${t.title}`; }
  return '';
}

function columnsFor(kind, ctx, labels, onOpen) {
  const items = ctx.items ?? [];
  const parentTitle = (i) => items.find((x) => x.id === i.parent_id)?.title ?? '';
  const title = { key: 'title', label: labels[kind].one, value: (i) => i.title, main: true,
    show: (i) => <button className="xlink strong" onClick={() => onOpen(i)}>{i.title}</button> };
  const created = [
    { key: 'created_by', label: 'Created by', value: (i) => personName(ctx, i.created_by), filter: true, show: (i) => <Owner8 ctx={ctx} id={i.created_by} /> },
    { key: 'created_at', label: 'Created', value: (i) => day(i.created_at), show: (i) => fmtDay(day(i.created_at)) },
    { key: 'linked', label: 'Linked', value: (i) => linkedCount(i), title: 'Decisions and commitments linked to it' }
  ];
  // What hangs off it: decisions that solve an issue, commitments toward it.
  const linkedCount = (i) => items.filter((x) => x.parent_id === i.id && ['decision', 'commitment'].includes(x.kind)).length;
  const status = { key: 'status', label: 'Status', value: statusText, show: (i) => <StateChip item={i} />, filter: true };
  const owner = (label) => ({ key: 'owner', label, value: (i) => personName(ctx, i.owner_id), filter: true, show: (i) => <Owner8 ctx={ctx} id={i.owner_id} /> });
  if (kind === 'issue') {
    return [
      title,
      { key: 'issue_type', label: 'Type', value: (i) => ISSUE_TYPE[i.issue_type] ?? 'Blocker', filter: true },
      { key: 'priority', label: 'Priority', value: (i) => (i.priority ? PRIORITY[i.priority] : ''), sort: (i) => i.priority ?? '', filter: true,
        show: (i) => (i.priority ? <span className={`prio p-${PRIORITY[i.priority]}`}>{PRIORITY[i.priority]}</span> : <span className="gap">&mdash;</span>) },
      status,
      owner('Owns solving it'),
      { key: 'tied', label: 'Tied to', value: (i) => tiedTo(ctx, i, labels), filter: true },
      { key: 'open_days', label: 'Days open', value: (i) => Math.max(0, Math.round(((i.closed_at ? new Date(i.closed_at) : new Date()) - new Date(i.created_at)) / 86400000)), num: true },
      ...created
    ];
  }
  if (kind === 'commitment') {
    return [
      title, owner('Owner'),
      { key: 'due_on', label: 'Due', value: (i) => i.due_on ?? '', show: (i) => fmtDay(i.due_on) },
      status,
      { key: 'parent', label: 'Toward', value: (i) => parentTitle(i) || (ctx.measures ?? []).find((m) => m.id === i.measure_id)?.name || '', filter: true },
      ...created.filter((c) => c.key !== 'linked')
    ];
  }
  return [title, owner('Decided by'), { key: 'parent', label: 'Solves', value: parentTitle, filter: true }, status, ...created];
}

export default function ItemTable({ ctx, kind, rows, labels, onOpen, extra, filters }) {
  const cols = useMemo(() => columnsFor(kind, ctx, labels, onOpen), [kind, ctx, labels]);
  return (
    <DataTable cols={cols} rows={rows} noun={labels[kind].many.toLowerCase()} extra={extra} tableClass="itemtable" filters={filters ?? {}}
      search={(r) => [r.title, r.body].join(' ')}
      initialSort={{ key: kind === 'commitment' ? 'due_on' : kind === 'issue' ? 'priority' : 'created_at', dir: kind === 'decision' ? -1 : 1 }} />
  );
}
