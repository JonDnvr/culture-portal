import React, { useEffect, useMemo, useState } from 'react';
import { saveItem, getFollowThrough, listPeriodData } from '../lib/api.js';
import { useToast } from '../components/ui.jsx';
import { ItemRow, ItemDialog, labelsFor, isOpen, today, fmtDay, personName } from '../components/items.jsx';
import { PickBox } from '../components/PeriodBar.jsx';
import { StrategyDialog } from '../components/StrategyForms.jsx';
import RocksView from './Rocks.jsx';

const EMPTY_DATA = { goals: [], values: [], weeks: [], versions: [] };

/**
 * Yours, across everything: what you owe, what you're waiting on, your rocks,
 * and your record. Private to you, for every role. The three honoring actions
 * sit on each line: Done, Move date, Cancel.
 */
export default function MyCommitments({ ctx }) {
  const labels = labelsFor(ctx.org);
  const [tab, setTab] = useState('owe');
  const [open, setOpen] = useState(null);       // an item, or { seed } for a new one
  const [moving, setMoving] = useState(null);   // the commitment whose date is being moved
  const [record, setRecord] = useState(null);
  const [showClosed, setShowClosed] = useState(false);
  const [recPick, setRecPick] = useState(null);      // which record count is opened as a list
  const [data, setData] = useState(EMPTY_DATA);       // period data for My rocks
  const [editing, setEditing] = useState(null);
  const toast = useToast();
  const loadData = () => listPeriodData(ctx.org.id).then(setData).catch(() => setData(EMPTY_DATA));
  useEffect(() => { if (tab === 'rocks') loadData(); }, [tab, ctx.org.id]);
  const me = ctx.userId;
  const items = ctx.items ?? [];

  const loadRecord = () => getFollowThrough(ctx.org.id).then(setRecord).catch(() => setRecord(null));
  useEffect(() => { loadRecord(); }, [items]);

  const mine = useMemo(() => {
    const t = today();
    const week = new Date(Date.now() + 7 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
    const owe = items.filter((i) => i.kind === 'commitment' && i.owner_id === me && isOpen(i) && !i.is_draft);
    return {
      overdue: owe.filter((i) => i.due_on && i.due_on < t),
      week: owe.filter((i) => i.due_on && i.due_on >= t && i.due_on <= week),
      later: owe.filter((i) => !i.due_on || i.due_on > week),
      issues: items.filter((i) => i.kind === 'issue' && i.owner_id === me && isOpen(i)),
      waiting: items.filter((i) => i.kind === 'commitment' && isOpen(i) && i.owner_id !== me
        && (i.requested_by === me || (i.created_by === me))),
      rocks: items.filter((i) => i.kind === 'rock' && i.owner_id === me),
      closed: items.filter((i) => i.kind === 'commitment' && i.owner_id === me && !isOpen(i))
        .sort((a, b) => String(b.closed_at).localeCompare(String(a.closed_at))).slice(0, 25),
      allClosed: items.filter((i) => i.kind === 'commitment' && i.owner_id === me && ['done', 'cancelled'].includes(i.state) && !i.is_draft)
        .sort((a, b) => String(b.closed_at).localeCompare(String(a.closed_at)))
    };
  }, [items, me]);
  const oweCount = mine.overdue.length + mine.week.length + mine.later.length + mine.issues.length;

  const act = async (item, change, done) => {
    try {
      await saveItem(ctx.org.id, { id: item.id, ...change });
      await ctx.refreshItems();
      toast(done);
    } catch (e) { toast(e.message); }
  };

  const actions = (i) => (
    <>
      <PickBox value={i.state} cls={`sp-${i.state}`} label={`Status of ${i.title}`}
        options={[['open', 'Open', 'Open'], ['working', 'Working', 'Working']]}
        onChange={(v) => act(i, { state: v }, v === 'working' ? 'Marked working.' : 'Back to open.')} />
      <button className="btn small" onClick={() => act(i, { state: 'done' }, 'Done. Nice work.')}>Done</button>
      <button className="btn ghost small" onClick={() => setMoving(i)}>Move date</button>
      <button className="btn ghost small" onClick={() => act(i, { state: 'cancelled' }, i.due_on && i.due_on < today() ? 'Cancelled after its date, so it counts as missed.' : 'Cancelled in time. Your streak is safe.')}>Cancel</button>
    </>
  );

  const section = (title, rows, withActions, note) => rows.length > 0 && (
    <div className="itemgroup">
      <div className="sectionhead"><h2 className="small">{title}</h2>{note && <span className="note">{note}</span>}</div>
      <div className="rowlist">
        {rows.map((i) => (
          <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={setOpen} showKind={i.kind !== 'commitment'}>
            {withActions && i.kind === 'commitment' && actions(i)}
          </ItemRow>
        ))}
      </div>
    </div>
  );

  const C = labels.commitment;
  return (
    <div>
      <div className="dateline">Yours, across every {labels.rock.one.toLowerCase()} and session</div>
      <h1 className="pagetitle">Your {C.many.toLowerCase()}</h1>
      {record && <RecordLine record={record} labels={labels} />}

      <div className="tabs">
        <button className="tab" aria-pressed={tab === 'owe'} onClick={() => setTab('owe')}>I owe ({oweCount})</button>
        <button className="tab" aria-pressed={tab === 'waiting'} onClick={() => setTab('waiting')}>Waiting on ({mine.waiting.length})</button>
        <button className="tab" aria-pressed={tab === 'rocks'} onClick={() => setTab('rocks')}>My {labels.rock.many.toLowerCase()} ({mine.rocks.filter(isOpen).length})</button>
        <button className="tab" aria-pressed={tab === 'record'} onClick={() => setTab('record')}>Record</button>
        <button className="btn small" style={{ marginLeft: 'auto' }} onClick={() => setOpen({ seed: { kind: 'commitment' } })}>New {C.one.toLowerCase()}</button>
      </div>

      {tab === 'owe' && (
        <label className="toggle small" style={{ margin: '4px 0 8px' }}><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show done and cancelled ({mine.allClosed.length})</label>
      )}
      {tab === 'owe' && (oweCount === 0
        ? <p className="empty">Nothing owed. Add a {C.one.toLowerCase()} when you promise something, so it counts.</p>
        : <>
          {section('Overdue', mine.overdue, true, 'Done, move or cancel it to keep your streak.')}
          {section('Due this week', mine.week, true)}
          {section('Later', mine.later, true)}
          {section(`${labels.issue.many} you own solving`, mine.issues, false)}
        </>)}
      {tab === 'owe' && showClosed && section('Done and cancelled', mine.allClosed, false)}

      {tab === 'waiting' && (mine.waiting.length === 0
        ? <p className="empty">Nobody owes you anything you asked for.</p>
        : section(`${C.many} you asked for`, mine.waiting, false))}

      {tab === 'rocks' && (mine.rocks.length === 0
        ? <p className="empty">You don't own any {labels.rock.many.toLowerCase()}.</p>
        : <RocksView ctx={ctx} data={data} reload={loadData} whose={(owner) => owner === me}
            onEdit={(table, row) => setEditing({ table, row })} />)}

      {tab === 'record' && (
        <>
          {record && <RecordDetail record={record} labels={labels} picked={recPick} onPick={(k) => setRecPick(recPick === k ? null : k)} />}
          {recPick && record && (() => {
            const { label, rows } = recordRows(recPick, items, me, record);
            return section(`${label} (${rows.length})`, rows, false);
          })()}
          {!recPick && section('Recently closed', mine.closed, false)}
        </>
      )}
      {editing && <StrategyDialog ctx={ctx} labels={labels} {...editing} onClose={() => setEditing(null)} onSaved={() => ctx.refreshItems()} />}

      {open && (
        <ItemDialog ctx={ctx} item={open.seed ? null : open} seed={open.seed} strategy={ctx.strategy} items={items}
          onClose={() => setOpen(null)} onSaved={() => ctx.refreshItems()} />
      )}
      {moving && <MoveDate item={moving} onClose={() => setMoving(null)}
        onMove={(d) => { setMoving(null); act(moving, { due_on: d }, moving.due_on && moving.due_on < today() ? 'Moved, but after its date had passed.' : 'Moved in time. It still counts as kept when you finish.'); }} />}
    </div>
  );
}

function RecordLine({ record, labels }) {
  const w = record.word_kept_weeks ?? 0;
  return (
    <p className="lede small">
      <b>Word Kept, {w} {w === 1 ? 'week' : 'weeks'}.</b>{' '}
      {record.last_broken_on ? `No ${labels.commitment.one.toLowerCase()} broken since ${fmtDay(record.last_broken_on)}.` : `No ${labels.commitment.one.toLowerCase()} broken yet.`}
      {record.closed > 0 && ` This quarter: ${record.honored} of ${record.closed} honored.`}
    </p>
  );
}

/**
 * The commitments behind one of the record's counts, picked the way the
 * server counts them: this quarter is closed or due since the quarter began.
 */
function recordRows(key, items, me, record) {
  const t = today();
  const mine = items.filter((i) => i.kind === 'commitment' && i.owner_id === me && !i.is_draft);
  const quarter = mine.filter((i) => (String(i.closed_at ?? '').slice(0, 10) || i.due_on || '') >= (record.quarter_start ?? '')
    && (['done', 'cancelled'].includes(i.state) || (i.due_on && i.due_on < t)));
  const openNow = (i) => !['done', 'cancelled'].includes(i.state);
  const pick = {
    honored: ['Honored this quarter', quarter.filter((i) => ['kept', 'kept_moved', 'cancelled_in_time'].includes(i.outcome))],
    kept: ['On the first date', quarter.filter((i) => i.outcome === 'kept')],
    moved: ['Moved in time', quarter.filter((i) => i.outcome === 'kept_moved')],
    cancelled: ['Cancelled in time', quarter.filter((i) => i.outcome === 'cancelled_in_time')],
    broken: ['Broken', quarter.filter((i) => ['late', 'missed'].includes(i.outcome) || (openNow(i) && i.due_on && i.due_on < t))],
    open: ['Open now', mine.filter(openNow)]
  }[key];
  return { label: pick[0], rows: pick[1] };
}

function RecordDetail({ record, labels, picked, onPick }) {
  const cells = [
    ['honored', 'Honored this quarter', `${record.honored} of ${record.closed}`],
    ['kept', 'On the first date', record.kept_first_date],
    ['moved', 'Moved in time', record.moved_in_time],
    ['cancelled', 'Cancelled in time', record.cancelled_in_time],
    ['broken', 'Broken', record.broken],
    ['open', 'Open now', `${record.open}${record.overdue ? `, ${record.overdue} overdue` : ''}`]
  ];
  return (
    <div className="statgrid">
      {cells.map(([key, k, v]) => (
        <button key={key} type="button" className="statcell statbtn" aria-pressed={picked === key} onClick={() => onPick(key)} title={`Show ${k.toLowerCase()}`}>
          <div className="v">{v}</div><div className="meta">{k}</div>
        </button>
      ))}
      <p className="meta" style={{ gridColumn: '1 / -1' }}>
        A {labels.commitment.one.toLowerCase()} is honored if it's done, moved or cancelled before its date. The server's clock decides.
      </p>
    </div>
  );
}

function MoveDate({ item, onClose, onMove }) {
  const [d, setD] = useState(item.due_on ?? today());
  return (
    <div className="scrim">
      <div className="modal" role="dialog" aria-modal="true" aria-label="Move date">
        <div className="form">
          <h3>Move the date</h3>
          <p className="meta">{item.title} · now due {fmtDay(item.due_on)}</p>
          <label className="fl" htmlFor="mv-d">New date</label>
          <input id="mv-d" type="date" className="field" value={d} min={today()} onChange={(e) => setD(e.target.value)} autoFocus />
          {item.due_on && item.due_on < today() && <p className="err">Its date has passed, so moving it now still counts as missed.</p>}
        </div>
        <div className="modalfoot">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" onClick={() => onMove(d)} disabled={!d || d === item.due_on}>Move</button>
        </div>
      </div>
    </div>
  );
}
