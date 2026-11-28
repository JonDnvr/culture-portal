import React, { useMemo, useState } from 'react';
import { StateChip, personName, fmtDay, today, STATES, sessionOf } from './items.jsx';

/**
 * Issues, commitments and decisions as a table: the key fields in columns,
 * sorted by clicking a header and filtered by search and per-column choices.
 */
const ISSUE_TYPE = { blocker: 'Blocker', idea: 'Idea', insight: 'Insight' };
const day = (s) => (s ? String(s).slice(0, 10) : '');

function statusText(i) {
  if (i.kind === 'commitment' && i.outcome) return { kept: 'Kept', kept_moved: 'Kept, moved', cancelled_in_time: 'Cancelled in time', late: 'Done late', missed: 'Missed' }[i.outcome] ?? i.outcome;
  if (i.kind === 'commitment' && !['done', 'cancelled'].includes(i.state) && i.due_on && i.due_on < today()) return 'Overdue';
  return (STATES[i.kind] ?? []).find(([v]) => v === i.state)?.[1] ?? i.state;
}

function columnsFor(kind, ctx, labels) {
  const items = ctx.items ?? [];
  const parentTitle = (i) => items.find((x) => x.id === i.parent_id)?.title ?? '';
  const themeTitle = (i) => (ctx.strategy?.themes ?? []).find((t) => t.id === i.theme_id)?.title ?? '';
  const created = [
    { key: 'created_by', label: 'Created by', value: (i) => personName(ctx, i.created_by), filter: true },
    { key: 'created_at', label: 'Created', value: (i) => day(i.created_at), show: (i) => fmtDay(day(i.created_at)) },
    { key: 'source', label: 'From', value: (i) => sessionOf(ctx, i.source_iteration_id) ?? (i.source === 'coach' ? 'Miles' : ''), filter: true }
  ];
  const status = { key: 'status', label: 'Status', value: statusText, show: (i) => <StateChip item={i} />, filter: true };
  if (kind === 'issue') {
    return [
      { key: 'title', label: labels.issue.one, value: (i) => i.title, main: true },
      { key: 'issue_type', label: 'Type', value: (i) => ISSUE_TYPE[i.issue_type] ?? 'Blocker', filter: true },
      status,
      { key: 'owner', label: 'Owns solving it', value: (i) => personName(ctx, i.owner_id), filter: true },
      { key: 'theme', label: labels.theme.one, value: themeTitle, filter: true },
      { key: 'open_days', label: 'Days open', value: (i) => Math.max(0, Math.round(((i.closed_at ? new Date(i.closed_at) : new Date()) - new Date(i.created_at)) / 86400000)), num: true },
      ...created
    ];
  }
  if (kind === 'commitment') {
    return [
      { key: 'title', label: labels.commitment.one, value: (i) => i.title, main: true },
      { key: 'owner', label: 'Owner', value: (i) => personName(ctx, i.owner_id), filter: true },
      { key: 'due_on', label: 'Due', value: (i) => i.due_on ?? '', show: (i) => fmtDay(i.due_on) },
      status,
      { key: 'parent', label: 'Toward', value: parentTitle, filter: true },
      ...created
    ];
  }
  return [
    { key: 'title', label: labels.decision.one, value: (i) => i.title, main: true },
    { key: 'owner', label: 'Decided by', value: (i) => personName(ctx, i.owner_id), filter: true },
    { key: 'parent', label: 'Solves', value: parentTitle, filter: true },
    status,
    ...created
  ];
}

export default function ItemTable({ ctx, kind, rows, labels, onOpen }) {
  const cols = useMemo(() => columnsFor(kind, ctx, labels), [kind, ctx, labels]);
  const [sort, setSort] = useState({ key: kind === 'commitment' ? 'due_on' : 'created_at', dir: kind === 'commitment' ? 1 : -1 });
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState({});

  const choices = useMemo(() => Object.fromEntries(cols.filter((c) => c.filter).map((c) => [c.key,
    [...new Set(rows.map((r) => c.value(r)).filter((v) => v !== '' && v != null))].sort()])), [cols, rows]);

  const shown = useMemo(() => {
    const col = cols.find((c) => c.key === sort.key) ?? cols[0];
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => !needle || [r.title, r.body].join(' ').toLowerCase().includes(needle))
      .filter((r) => Object.entries(filters).every(([k, v]) => !v || cols.find((c) => c.key === k)?.value(r) === v))
      .sort((a, b) => {
        const x = col.value(a), y = col.value(b);
        if (x === y) return 0;
        if (x === '' || x == null) return 1;
        if (y === '' || y == null) return -1;
        return (col.num ? x - y : String(x).localeCompare(String(y))) * sort.dir;
      });
  }, [rows, cols, sort, q, filters]);

  const head = (c) => (
    <th key={c.key} aria-sort={sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button className="sorthead" onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? -s.dir : 1 }))}>
        {c.label}{sort.key === c.key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}
      </button>
    </th>
  );

  return (
    <div>
      <div className="tablefilters">
        <input type="search" className="field inline" placeholder={`Search ${labels[kind].many.toLowerCase()}`} value={q}
          onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        {cols.filter((c) => c.filter && choices[c.key]?.length > 1).map((c) => (
          <select key={c.key} className="field inline" aria-label={`Filter by ${c.label}`} value={filters[c.key] ?? ''}
            onChange={(e) => setFilters({ ...filters, [c.key]: e.target.value })}>
            <option value="">{c.label}: all</option>
            {choices[c.key].map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        ))}
        {(q || Object.values(filters).some(Boolean)) && <button className="xlink" onClick={() => { setQ(''); setFilters({}); }}>Clear</button>}
        <span className="meta" style={{ marginLeft: 'auto' }}>{shown.length} of {rows.length}</span>
      </div>
      {!shown.length
        ? <p className="empty">{rows.length ? 'Nothing matches those filters.' : `No ${labels[kind].many.toLowerCase()} here yet.`}</p>
        : (
          <div className="tablewrap">
            <table className="mtable ptable itemtable">
              <thead><tr>{cols.map(head)}</tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    {cols.map((c) => (
                      <td key={c.key} className={c.main ? 'name' : ''}>
                        {c.main
                          ? <button className="xlink strong" onClick={() => onOpen(r)}>{r.title}</button>
                          : c.show ? c.show(r) : (c.value(r) === '' ? <span className="gap">&mdash;</span> : String(c.value(r)))}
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
