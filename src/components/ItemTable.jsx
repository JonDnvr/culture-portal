import React, { useMemo, useState } from 'react';
import { useTitleWidth } from './titleWidth.js';
import { RowSocial, clickOpen, useRowView } from './ListSocial.jsx';
import { ISSUE_TYPE, checkDue, CHECK_RESULT, DECISION_RIGHTS, rightName, unscored, canSetRight } from '../lib/itemCore.js';
import { StateChip, personName, fmtDay, today, STATES, PRIORITY, askIssueClose } from './items.jsx';
import { Owner8, PickBox, OwnerPick, DueCell } from './PeriodBar.jsx';
import { saveItem, setDecisionRight } from '../lib/api.js';
import { ListBar, Check } from './listTools.jsx';
import PickIt from './PickIt.jsx';
import { Empty } from './ui.jsx';

/**
 * A table you can sort by clicking a header, search, and filter by any
 * column marked `filter`. Columns: { key, label, value(row), show(row)?,
 * filter?, num?, main?, th?, td?, long? }. Used by every list in Execute.
 * The `titleCol` column takes line(row) and under(row) instead of show: it stays
 * at the left while the rest scrolls, is one line in compact rows, and its width
 * can be dragged. A `long` column is cut in compact rows and wraps in expanded.
 */
export function DataTable({ cols: allCols, rows, initialSort, filters: initialFilters = {}, search = (r) => r.title ?? '', noun = 'rows',
  rowProps = () => ({}), rowOpen = null, empty, tableClass = '', extra = null, shows = [], initialQ = '', right = null, rowSwitch = true, lead = null, add = null, showing = null }) {
  // Columns marked `optional` (Theme, Initiative) start hidden to save space;
  // each person's choice is kept in this browser, per list.
  const showKey = `cp.cols.${noun}`;
  const [showCols, setShowCols] = useState(() => { try { return JSON.parse(localStorage.getItem(showKey) || '[]'); } catch { return []; } });
  const toggleCol = (k) => {
    const next = showCols.includes(k) ? showCols.filter((x) => x !== k) : [...showCols, k];
    setShowCols(next); try { localStorage.setItem(showKey, JSON.stringify(next)); } catch { /* private mode */ }
  };
  const optional = allCols.filter((c) => c.optional);
  // `showing`: optional columns a ritual's settings turn on, whatever this browser remembers.
  const cols = allCols.filter((c) => !c.optional || showCols.includes(c.key) || showing?.includes(c.key));
  const [sort, setSort] = useState(initialSort ?? { key: cols[0].key, dir: 1 });
  const [q, setQ] = useState(initialQ ?? '');
  const [filters, setFilters] = useState(initialFilters);
  const [seed, setSeed] = useState(initialFilters);
  // Opened again with new filters (a link from a theme card): take them.
  if (seed !== initialFilters && JSON.stringify(seed) !== JSON.stringify(initialFilters)) { setSeed(initialFilters); setFilters(initialFilters); }

  const choices = useMemo(() => Object.fromEntries(allCols.filter((c) => c.filter).map((c) => [c.key,
    [...new Set(rows.map((r) => c.value(r)).filter((v) => v !== '' && v != null))].sort((a, b) => String(a).localeCompare(String(b)))])), [allCols, rows]);

  const shown = useMemo(() => {
    const col = allCols.find((c) => c.key === sort.key) ?? cols[0];
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => !needle || String(search(r)).toLowerCase().includes(needle))
      .filter((r) => Object.entries(filters).every(([k, v]) => { const c = allCols.find((x) => x.key === k); return !v || (v === '__me' ? !!c?.mine?.(r) : String(c?.value(r) ?? '') === v); }))
      .sort((a, b) => {
        const key = col.sort ?? col.value;
        const x = key(a), y = key(b);
        if (x === y) return 0;
        if (x === '' || x == null) return 1;
        if (y === '' || y == null) return -1;
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir;
      });
  }, [rows, allCols, cols, sort, q, filters]);

  const hasTitle = cols.some((c) => c.titleCol);
  const width = useTitleWidth(noun);
  const cell = (c, r) => {
    if (c.titleCol) {
      return (
        <div className="titlebox">
          <div className="titleline" title={String(c.value(r) ?? '')}>{c.line(r)}</div>
          {c.under?.(r)}
        </div>
      );
    }
    const empty = c.value(r) === '' || c.value(r) == null;
    const body = c.show ? c.show(r) : (empty ? <span className="gap">&mdash;</span> : String(c.value(r)));
    return c.long && !empty ? <div className="cellcut" title={String(c.value(r))}>{body}</div> : body;
  };

  const head = (c) => (
    <th key={c.key} className={c.titleCol ? 'sticky titlecol' : c.th ?? ''} aria-sort={sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button className="sorthead" onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? -s.dir : 1 }))}>
        {c.label}{sort.key === c.key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}
      </button>
      {c.below}
      {c.titleCol && <span className="colgrip" {...width.grip} />}
    </th>
  );

  return (
    <div>
      <ListBar q={q} setQ={setQ} placeholder={`Search ${noun}`} onClear={() => setFilters({})} rows={rowSwitch} lead={lead} add={add}
        picks={allCols.filter((c) => c.filter && (choices[c.key]?.length > 1 || filters[c.key] || c.alwaysFilter || (c.mine && rows.length))).map((c) => ({
          label: c.label, value: filters[c.key] ?? '', all: '', always: true,
          find: ['owner', 'created_by', 'theme', 'initiative', 'tied', 'parent'].includes(c.key),
          set: (v) => setFilters((f) => ({ ...f, [c.key]: v })),
          // An owner filter starts with Mine.
          options: [...(c.mine ? [['__me', 'Mine']] : []), ...[...new Set([...(choices[c.key] ?? []), ...(filters[c.key] && filters[c.key] !== '__me' ? [filters[c.key]] : [])])].map((v) => [v, v])]
        }))}
        extra={<>
          {extra}
          {/* A phone shows rows as cards, with no headers to sort by. */}
          {tableClass === 'itemtable' && (
            <select className="field inline phonesort" aria-label="Sort by" value={`${sort.key} ${sort.dir}`} onChange={(e) => { const [key, dir] = e.target.value.split(' '); setSort({ key, dir: Number(dir) }); }}>
              {cols.flatMap((c) => [[1, '↑'], [-1, '↓']].map(([d, a]) => <option key={c.key + d} value={`${c.key} ${d}`}>Sort: {c.label} {a}</option>))}
            </select>
          )}
          {optional.some((c) => !showing?.includes(c.key)) && (
            <span className="colshow"><span className="meta">Columns</span>
              {optional.filter((c) => !showing?.includes(c.key)).map((c) => <Check key={c.key} on={showCols.includes(c.key)} set={() => toggleCol(c.key)}>{c.label}</Check>)}
            </span>
          )}
        </>}
        shows={shows}
        right={right ? right({ q, filters, sort, showCols }) : null}
        shown={shown.length} total={rows.length} />
      {!shown.length
        ? (rows.length ? <Empty match onClear={() => { setQ(''); setFilters({}); }} /> : <Empty>{empty ?? `No ${noun} here yet.`}</Empty>)
        : (
          <div className="tablewrap" ref={hasTitle ? width.wrapRef : null}>
            <table className={`mtable ptable ${tableClass}`} ref={width.tableRef} style={hasTitle ? { '--namew': `${width.px}px` } : undefined}>
              <thead><tr>{cols.map(head)}</tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} {...(rowOpen ? clickOpen(() => rowOpen(r)) : {})} {...rowProps(r)}>
                    {cols.map((c) => (
                      <td key={c.key} data-label={c.label} className={c.titleCol ? `sticky name titlecol ${c.td ?? ''}` : typeof c.td === 'function' ? c.td(r) : (c.td ?? (c.main ? 'name' : ''))}>
                        {cell(c, r)}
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

const CLOSED_STATES = new Set(['done', 'cancelled', 'dropped', 'solved']);
const day = (s) => (s ? String(s).slice(0, 10) : '');

// A commitment's Status is what its owner sets: Open, Working, Done or
// Cancelled. Its Result is worked out from the due date and its history.
function statusText(i) {
  return (STATES[i.kind] ?? []).find(([v]) => v === i.state)?.[1] ?? i.state;
}
function resultText(i) {
  if (i.kind !== 'commitment') return '';
  if (i.outcome) return { kept: 'Kept', kept_moved: 'Kept, moved', cancelled_in_time: 'Cancelled in time', late: 'Done late', missed: 'Missed' }[i.outcome] ?? i.outcome;
  if (i.due_on && i.due_on < today()) return 'Overdue';
  if (unscored(i) || (i.decision_right && !i.due_on)) return '';
  if (i.due_on && i.first_due_on && i.due_on !== i.first_due_on) return 'Moved, on time';
  return 'On time';
}
const RESULT_TONE = { Kept: 'st-good', 'Kept, moved': 'st-good', 'Cancelled in time': 'st-closed', 'Done late': 'st-bad', Missed: 'st-bad', Overdue: 'st-bad', 'Moved, on time': 'st-warn', 'On time': 'st-open' };

/** The thing an issue is tied to, to open it: { item } | { measure } | { initiative } | { theme }. */
function tiedTarget(ctx, i) {
  const s = ctx.strategy ?? {};
  if (i.parent_id) { const r = (ctx.items ?? []).find((x) => x.id === i.parent_id); if (r) return { item: r }; }
  if (i.measure_id) { const m = (ctx.measures ?? []).find((x) => x.id === i.measure_id); if (m) return { measure: m }; }
  if (i.initiative_id) { const n = (s.initiatives ?? []).find((x) => x.id === i.initiative_id); if (n && !n.is_default) return { initiative: n }; }
  if (i.theme_id) { const t = (s.themes ?? []).find((x) => x.id === i.theme_id); if (t) return { theme: t }; }
  return null;
}

/** What an issue is tied to: a rock, a measure, an initiative or a theme. */
function tiedTo(ctx, i, labels) {
  const s = ctx.strategy ?? {};
  if (i.parent_id) { const r = (ctx.items ?? []).find((x) => x.id === i.parent_id); if (r) return `${labels[r.kind]?.one ?? ''}: ${r.title}`; }
  if (i.measure_id) { const m = (ctx.measures ?? []).find((x) => x.id === i.measure_id); if (m) return `${labels.measure.one}: ${m.name}`; }
  if (i.initiative_id) { const n = (s.initiatives ?? []).find((x) => x.id === i.initiative_id); if (n && !n.is_default) return `${labels.initiative.one}: ${n.title}`; }
  if (i.theme_id) { const t = (s.themes ?? []).find((x) => x.id === i.theme_id); if (t) return `${labels.theme.one}: ${t.title}`; }
  return '';
}

function columnsFor(kind, ctx, labels, onOpen, onTied, outcomes, expanded) {
  const items = ctx.items ?? [];
  const parentTitle = (i) => items.find((x) => x.id === i.parent_id)?.title ?? '';
  const titleLine = (i) => <button className="xlink strong" onClick={() => onOpen(i)}>{i.title}</button>;
  const social = (i) => <div className="rowsocial"><RowSocial ctx={ctx} item={i} /></div>;
  // The outcomes block in a session keeps its own layout: no title column.
  const title = { key: 'title', label: labels[kind].one, value: (i) => i.title, main: true,
    ...(outcomes ? { show: (i) => <>{titleLine(i)}{social(i)}</> }
      : { titleCol: true, line: titleLine, under: (i) => <>{social(i)}<PickIt ctx={ctx} kind={kind} row={i} /></> }) };
  const created = [
    { key: 'created_by', label: 'Created by', value: (i) => personName(ctx, i.created_by), filter: true, show: (i) => <Owner8 ctx={ctx} id={i.created_by} /> },
    { key: 'created_at', label: 'Created', value: (i) => day(i.created_at), show: (i) => fmtDay(day(i.created_at)) },
    { key: 'linked', label: 'Linked', value: (i) => linkedCount(i), title: `${labels.decision.many} and ${labels.commitment.many.toLowerCase()} linked to it` }
  ];
  // What hangs off it: decisions that solve an issue, commitments toward it.
  const linkedCount = (i) => items.filter((x) => x.parent_id === i.id && ['decision', 'commitment'].includes(x.kind)).length;
  // Status is set right in the list, the way a rock's weekly code is.
  const setState = async (i, state) => {
    try { if (!(await askIssueClose(ctx, i, state))) return; await saveItem(ctx.org.id, { id: i.id, state }); await ctx.refreshItems?.(); }
    catch (e) { window.alert(e.message); }
  };
  const canSet = (i) => !ctx.viewOnly?.('item', i.id) && (ctx.canEdit || i.owner_id === ctx.userId || i.created_by === ctx.userId);
  const statePick = (i) => (canSet(i) && !i.archived
    ? <PickBox value={i.state} cls={`sp-${i.state}`} label={`Status of ${i.title}`} onChange={(v) => setState(i, v)}
      options={(STATES[i.kind] ?? []).map(([v, t]) => [v, t, t])} />
    : <StateChip item={i} />);
  const setPriority = async (i, p) => {
    try { await saveItem(ctx.org.id, { id: i.id, priority: p ? Number(p) : null }); await ctx.refreshItems?.(); }
    catch (e) { window.alert(e.message); }
  };
  const status = { key: 'status', label: 'Status', value: statusText, show: statePick, filter: true };
  // Priority, set in the list; issues and action items both carry it.
  const priorityCol = { key: 'priority', label: 'Priority', value: (i) => (i.priority ? PRIORITY[i.priority] : ''), sort: (i) => i.priority ?? '', filter: true,
    show: (i) => (canSet(i) && !i.archived
      ? <PickBox value={i.priority ?? ''} cls={`p-${PRIORITY[i.priority] ?? 'none'}`} label={`Priority of ${i.title}`} onChange={(v) => setPriority(i, v)}
        options={[['', '·', 'Not set'], ['1', 'H', 'High'], ['2', 'M', 'Medium'], ['3', 'L', 'Low']]} />
      : i.priority ? <span className={`prio p-${PRIORITY[i.priority]}`}>{PRIORITY[i.priority]}</span> : <span className="gap">&mdash;</span>) };
  const saveField = async (i, fields) => {
    try { await saveItem(ctx.org.id, { id: i.id, ...fields }); await ctx.refreshItems?.(); }
    catch (e) { window.alert(e.message); }
  };
  // What it's tied to, opening that rock, measure, initiative or theme.
  const tied = { key: 'tied', label: 'Tied to', value: (i) => tiedTo(ctx, i, labels), filter: true, long: true,
    show: (i) => { const t = tiedTo(ctx, i, labels); const target = tiedTarget(ctx, i);
      return !t ? <span className="gap">&mdash;</span> : onTied && target ? <button className="xlink" onClick={() => onTied(target)}>{t}</button> : t; } };
  const openDays = { key: 'open_days', label: 'Days open', value: (i) => Math.max(0, Math.round(((i.closed_at ? new Date(i.closed_at) : new Date()) - new Date(i.created_at)) / 86400000)), num: true };
  const owner = (label) => ({ key: 'owner', label, value: (i) => personName(ctx, i.owner_id) || 'Nobody', filter: true, mine: (i) => i.owner_id === ctx.userId,
    show: (i) => <OwnerPick ctx={ctx} keepOne={i.level === 'private'} id={i.owner_id} canSet={canSet(i) && !i.archived} label={`${label} of ${i.title}`} onChange={(v) => saveField(i, { owner_id: v })} /> });
  if (kind === 'issue') {
    // The decisions that solve it, and + Propose, show under its name when rows are expanded.
    const decisionsFor = (i) => items.filter((x) => x.kind === 'decision' && x.parent_id === i.id && !x.archived);
    const attached = (i) => {
      const ds = decisionsFor(i);
      if (ds.length) return ds.map((d) => <button key={d.id} className="xlink rowlink decision" onClick={() => onOpen(d)}>{labels.decision.one}: {d.title} ↗</button>);
      return !['solved', 'dropped'].includes(i.state)
        && !ctx.viewOnly?.('item', i.id) && <button className="rowlink raise" title="Propose a solution: others can support it, and the owner chooses" onClick={() => { window.__cpPending = { kind: 'item', id: i.id, action: 'propose' }; onOpen(i); }}>+ Propose</button>;
    };
    const issueTitle = { ...title, under: (i) => <>{expanded && attached(i)}{social(i)}<PickIt ctx={ctx} kind="issue" row={i} /></> };
    return [
      issueTitle,
      owner('Owner'),
      priorityCol,
      status,
      { key: 'issue_type', label: 'Type', value: (i) => ISSUE_TYPE[i.issue_type] ?? 'Blocker', filter: true },
      tied,
      openDays,
      ...created
    ];
  }
  if (kind === 'commitment') {
    const due = { key: 'due_on', label: 'Due', value: (i) => i.due_on ?? '',
      show: (i) => <DueCell value={i.due_on} canSet={canSet(i) && !i.archived && !CLOSED_STATES.has(i.state)} label={`Due date of ${i.title}`} onChange={(v) => saveField(i, { due_on: v })} /> };
    // Who decides: a tag in every list, changed in place in the outcomes block.
    const right = { key: 'right', label: 'Who decides', value: (i) => (i.decision_right ? rightName(i.decision_right) : ''), filter: true,
      show: (i) => (!i.decision_right ? <span className="gap">&mdash;</span>
        : outcomes && canSetRight(ctx, i) && !i.archived
          ? <select className="field inline" value={i.decision_right} aria-label={`Who decides on ${i.title}`}
            onChange={async (e) => { try { await setDecisionRight(i.id, e.target.value); await ctx.refreshItems?.(); } catch (x) { window.alert(x.message); } }}>
            {DECISION_RIGHTS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
          : <span className="statechip st-closed">{rightName(i.decision_right)}</span>) };
    if (outcomes) {
      return [{ ...title, label: 'Outcome', sort: (i) => i.created_at }, owner('Owner'),
        { key: 'done_means', label: 'What good looks like', value: (i) => i.done_means ?? '' }, right, due];
    }
    return [
      title, owner('Owner'),
      ...(items.some((i) => i.decision_right) ? [right] : []),
      due,
      priorityCol,
      status,
      { key: 'result', label: 'Result', value: resultText, filter: true, show: (i) => <span className={`statechip resultchip ${RESULT_TONE[resultText(i)] ?? ''}`}>{resultText(i)}</span> },
      tied,
      openDays,
      ...created.filter((c) => c.key !== 'linked')
    ];
  }
  // A decision stays active until it's archived or deleted; edits keep the
  // earlier wording in its history.
  return [title, owner('Decided by'), { key: 'parent', label: 'Solves', value: parentTitle, filter: true, long: true },
    { key: 'decided', label: 'Decided', value: (i) => day(i.created_at), show: (i) => fmtDay(day(i.created_at)) },
    { key: 'worked', label: 'Did it work?', filter: true, value: (i) => (checkDue(i) ? 'Check now' : CHECK_RESULT[i.check_result] ?? (i.check_on ? 'Date set' : '')),
      show: (i) => (checkDue(i) ? <button className="xlink strong" onClick={() => onOpen(i)}>Check now</button>
        : i.check_result ? CHECK_RESULT[i.check_result] : i.check_on ? `Checking ${fmtDay(i.check_on)}` : <span className="gap">&mdash;</span>) },
    { key: 'versions', label: 'History', value: (i) => i.edit_count ?? 0, show: (i) => (i.edit_count ? <button className="xlink" onClick={() => onOpen(i)}>{i.edit_count} earlier {i.edit_count === 1 ? 'version' : 'versions'}</button> : <span className="gap">&mdash;</span>) },
    { key: 'created_by', label: 'Created by', value: (i) => personName(ctx, i.created_by), filter: true, show: (i) => <Owner8 ctx={ctx} id={i.created_by} /> }];
}

export default function ItemTable({ ctx, kind, rows, labels, onOpen, extra, shows, filters, view, right, onTied, lead, add, empty, outcomes = false }) {
  const expanded = useRowView()[0] === 'expanded';
  const cols = useMemo(() => columnsFor(kind, ctx, labels, onOpen, onTied, outcomes, expanded), [kind, ctx, labels, outcomes, expanded]);
  // Issues and decisions are a grid at every width; action items and outcomes are cards on a phone.
  const tableClass = outcomes ? 'itemtable outcometable' : kind === 'commitment' ? 'itemtable' : 'itemgrid';
  return (
    <DataTable cols={cols} rows={rows} noun={outcomes ? 'outcomes' : labels[kind].many.toLowerCase()} extra={extra} shows={shows} tableClass={tableClass}
      filters={{ ...(view?.filters ?? {}), ...(filters ?? {}) }} initialQ={view?.q ?? ''} right={right} lead={lead} add={add} empty={empty} rowOpen={onOpen}
      search={(r) => [r.title, r.body].join(' ')}
      initialSort={view?.sort ?? { key: outcomes ? 'title' : kind === 'commitment' ? 'due_on' : kind === 'issue' ? 'priority' : 'created_at', dir: kind === 'decision' ? -1 : 1 }} />
  );
}
