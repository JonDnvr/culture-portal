import React, { useEffect, useMemo, useState } from 'react';
import { Modal, confirmAction, useToast } from '../components/ui.jsx';
import { saveStrategy, deleteStrategy, listMeasureEntries, recordMeasureEntry, createMeasure, updateMeasure } from '../lib/api.js';
import { ItemRow, ItemDialog, labelsFor, isOpen, KIND_ORDER, quarterLabel, today, OwnerSelect, hasOwner, personName } from '../components/items.jsx';

/**
 * Execute: work organized by theme. Themes (about 3 years) hold initiatives
 * (a year) that hold rocks (a quarter); outcomes say what changes when a theme
 * goes well. Goals, issues, commitments and decisions sit beside them. Every
 * list shows only what the database lets you see.
 */
export default function Execute({ ctx }) {
  const labels = labelsFor(ctx.org);
  const [tab, setTab] = useState('themes');
  const [scope, setScope] = useState('all');           // all | mine
  const [showClosed, setShowClosed] = useState(false);
  const [open, setOpen] = useState(null);
  const [editing, setEditing] = useState(null);        // { table, row }
  const [measureEdit, setMeasureEdit] = useState(null); // a measure, or { theme_id } for a new one
  const [recording, setRecording] = useState(false);
  const [entries, setEntries] = useState([]);
  const toast = useToast();
  const loadEntries = () => listMeasureEntries(ctx.org.id).then(setEntries).catch(() => setEntries([]));
  useEffect(() => { loadEntries(); }, [ctx.org.id]);
  const measures = (ctx.measures ?? []).filter((m) => showClosed || m.active !== false);
  const items = ctx.items ?? [];
  const strategy = ctx.strategy ?? { themes: [], initiatives: [], outcomes: [] };
  const canStrategy = ctx.canLead;
  const canRecord = canStrategy && (ctx.measures ?? []).some((m) => m.active !== false);

  const visible = useMemo(() => items.filter((i) =>
    (showClosed || isOpen(i)) && (scope === 'all' || i.owner_id === ctx.userId || i.created_by === ctx.userId)), [items, scope, showClosed, ctx.userId]);

  const openItem = (i) => setOpen(i);
  const newItem = (seed) => setOpen({ seed });

  return (
    <div>
      <div className="dateline">{quarterLabel(today())} · from {labels.theme.many.toLowerCase()} to {labels.commitment.many.toLowerCase()}</div>
      <h1 className="pagetitle">Execute</h1>
      <p className="lede">Where the work adds up, grouped by {labels.theme.one.toLowerCase()}. Every {labels.rock.one.toLowerCase()} moves an {labels.initiative.one.toLowerCase()}, and every {labels.initiative.one.toLowerCase()} moves a {labels.theme.one.toLowerCase()}.</p>

      <div className="tabs">
        <button className="tab" aria-pressed={tab === 'themes'} onClick={() => setTab('themes')}>{labels.theme.many}</button>
        {KIND_ORDER.map((k) => (
          <button key={k} className="tab" aria-pressed={tab === k} onClick={() => setTab(k)}>
            {labels[k].many} ({visible.filter((i) => i.kind === k).length})
          </button>
        ))}
      </div>
      <div className="execfilter">
        <select className="field inline" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Whose">
          <option value="all">Everything I can see</option><option value="mine">Mine</option>
        </select>
        <label className="toggle small"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed</label>
        {canRecord && (
          <button className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={() => setRecording(true)}>Record a period</button>
        )}
        <button className="btn small" style={{ marginLeft: canRecord ? 0 : 'auto' }}
          onClick={() => { const kind = tab === 'themes' ? 'rock' : tab; newItem({ kind, level: ['goal', 'rock', 'decision'].includes(kind) ? 'org' : 'person' }); }}>
          New {(tab === 'themes' ? labels.rock : labels[tab]).one.toLowerCase()}
        </button>
      </div>

      {tab === 'themes' && (
        <Themes ctx={ctx} labels={labels} strategy={strategy} items={visible} canStrategy={canStrategy}
          measures={measures} entries={entries} onMeasure={setMeasureEdit}
          onOpen={openItem} onNew={newItem} onEdit={(table, row) => setEditing({ table, row })} />
      )}
      {tab !== 'themes' && (() => {
        const rows = visible.filter((i) => i.kind === tab);
        if (!rows.length) return <p className="empty">No {labels[tab].many.toLowerCase()} here yet.</p>;
        return (
          <div className="rowlist">
            {rows.map((i) => <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={openItem} showKind={false} />)}
          </div>
        );
      })()}

      {open && (
        <ItemDialog ctx={ctx} item={open.seed ? null : open} seed={open.seed} strategy={strategy} items={items}
          onClose={() => setOpen(null)} onSaved={() => ctx.refreshItems()} />
      )}
      {editing && <StrategyDialog ctx={ctx} labels={labels} strategy={strategy} {...editing}
        onClose={() => setEditing(null)} onSaved={() => ctx.refreshItems()} />}
      {measureEdit && <MeasureDialog ctx={ctx} labels={labels} strategy={strategy} measure={measureEdit} canEdit={canStrategy}
        onClose={() => setMeasureEdit(null)} onSaved={() => ctx.refreshItems()} />}
      {recording && <RecordPeriod ctx={ctx} labels={labels} strategy={strategy} onClose={() => setRecording(false)}
        onSave={async (period, values) => {
          try { await recordMeasureEntry(ctx.org.id, { period, values }); toast('Period recorded.'); setRecording(false); loadEntries(); }
          catch (e) { toast(e.message); }
        }} />}
    </div>
  );
}

function Themes({ ctx, labels, strategy, items, canStrategy, measures, entries, onMeasure, onOpen, onNew, onEdit }) {
  const themes = strategy.themes.filter((t) => t.active);
  const year = new Date().getFullYear();
  const loose = items.filter((i) => ['rock', 'issue', 'goal'].includes(i.kind) && !i.theme_id);
  const looseMeasures = measures.filter((m) => !themes.some((t) => t.id === m.theme_id));

  if (!themes.length) {
    return (
      <div className="empty">
        <p>No {labels.theme.many.toLowerCase()} yet. A {labels.theme.one.toLowerCase()} is a destination about three years out, such as Go to Market or Financial. Most orgs have three to seven.</p>
        {canStrategy
          ? <button className="btn small" onClick={() => onEdit('themes', { title: '' })}>Add the first {labels.theme.one.toLowerCase()}</button>
          : <p>Leaders and admins set them. Ask Miles to help draft them.</p>}
      </div>
    );
  }

  return (
    <>
      {themes.map((t) => {
        const inits = strategy.initiatives.filter((i) => i.theme_id === t.id && i.active && (i.is_default || i.year >= year));
        const outs = strategy.outcomes.filter((o) => o.theme_id === t.id);
        const under = items.filter((i) => i.theme_id === t.id);
        const realInits = inits.filter((i) => !i.is_default);
        const groups = realInits.length ? [...realInits, ...inits.filter((i) => i.is_default)] : inits;
        return (
          <section key={t.id} className="themecard">
            <div className="sectionhead">
              <h2>{t.title}</h2>
              {canStrategy && (
                <span className="note">
                  <button className="btn ghost small" onClick={() => onEdit('initiatives', { theme_id: t.id, year, title: '' })}>Add {labels.initiative.one.toLowerCase()}</button>
                  <button className="btn ghost small" onClick={() => onEdit('outcomes', { theme_id: t.id, title: '' })}>Add {labels.outcome.one.toLowerCase()}</button>
                  <button className="btn ghost small" onClick={() => onEdit('themes', t)}>Edit</button>
                </span>
              )}
            </div>
            <p className="meta themedesc">
              {labels.theme.one} owner: {t.owner_id ? personName(ctx, t.owner_id) : 'none yet'}{t.description ? ` · ${t.description}` : ''}
            </p>
            <MeasureTable ctx={ctx} labels={labels} rows={measures.filter((m) => m.theme_id === t.id)} entries={entries}
              onOpen={onMeasure} onAdd={canStrategy ? () => onMeasure({ theme_id: t.id }) : null} />
            {outs.length > 0 && (
              <ul className="outcomes">
                {outs.map((o) => (
                  <li key={o.id}>
                    <span className="kindtag k-outcome">{labels.outcome.one}</span> {o.title}
                    {canStrategy && <button className="xlink" onClick={() => onEdit('outcomes', o)}>Edit</button>}
                  </li>
                ))}
              </ul>
            )}
            {under.filter((i) => i.kind === 'goal').map((i) => <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={onOpen} />)}
            {groups.map((ini) => {
              const rocks = under.filter((i) => i.kind === 'rock' && i.initiative_id === ini.id);
              if (ini.is_default && realInits.length && !rocks.length) return null;
              return (
                <div key={ini.id} className="initblock">
                  <div className="inithead">
                    {ini.is_default
                      ? <span className="meta">{realInits.length ? `Straight under the ${labels.theme.one.toLowerCase()}` : `No ${labels.initiative.many.toLowerCase()} yet; ${labels.rock.many.toLowerCase()} link to the ${labels.theme.one.toLowerCase()}`}</span>
                      : <><span className="kindtag k-initiative">{labels.initiative.one} · {ini.year}</span> <b>{ini.title}</b>
                        <span className="meta">{ini.owner_id ? personName(ctx, ini.owner_id) : 'no owner yet'}</span>
                        {canStrategy && <button className="xlink" onClick={() => onEdit('initiatives', ini)}>Edit</button>}</>}
                    <button className="xlink" onClick={() => onNew({ kind: 'rock', level: 'org', theme_id: t.id, initiative_id: ini.id })}>+ {labels.rock.one}</button>
                  </div>
                  {rocks.length > 0 && (
                    <div className="rowlist flat">
                      {rocks.map((i) => <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={onOpen} />)}
                    </div>
                  )}
                </div>
              );
            })}
            {under.filter((i) => i.kind === 'issue').length > 0 && (
              <div className="rowlist flat">
                {under.filter((i) => i.kind === 'issue').map((i) => <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={onOpen} />)}
              </div>
            )}
          </section>
        );
      })}
      {canStrategy && <button className="btn ghost small" onClick={() => onEdit('themes', { title: '' })}>Add a {labels.theme.one.toLowerCase()}</button>}
      {looseMeasures.length > 0 && (
        <section className="themecard">
          <div className="sectionhead"><h2 className="small">{labels.measure.many} not under a {labels.theme.one.toLowerCase()} yet</h2></div>
          <MeasureTable ctx={ctx} labels={labels} rows={looseMeasures} entries={entries} onOpen={onMeasure} />
        </section>
      )}
      {loose.length > 0 && (
        <section className="themecard">
          <div className="sectionhead"><h2 className="small">Not under a {labels.theme.one.toLowerCase()} yet</h2></div>
          <div className="rowlist flat">
            {loose.map((i) => <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={onOpen} />)}
          </div>
        </section>
      )}
    </>
  );
}

/** Add or edit a theme, initiative or outcome. Leaders and admins only. */
function StrategyDialog({ ctx, labels, table, row, onClose, onSaved }) {
  const kind = { themes: 'theme', initiatives: 'initiative', outcomes: 'outcome' }[table];
  const L = labels[kind];
  const [f, setF] = useState({ description: '', owner_id: table === 'outcomes' ? null : (row.owner_id ?? ctx.userId), ...row });
  const [err, setErr] = useState('');
  const toast = useToast();
  const isNew = !row.id;

  const save = async () => {
    if (!String(f.title ?? '').trim()) { setErr('Give it a title.'); return; }
    if (table !== 'outcomes' && !hasOwner(ctx, f.owner_id)) { setErr(`Choose an owner. Every ${L.one.toLowerCase()} has one.`); return; }
    try {
      const fields = { title: f.title.trim(), description: f.description || null };
      if (table !== 'outcomes') fields.owner_id = f.owner_id;
      if (isNew) fields.org_id = ctx.org.id;
      if (table !== 'themes' && isNew) fields.theme_id = f.theme_id;
      if (table === 'initiatives') fields.year = Number(f.year) || new Date().getFullYear();
      if (table === 'themes' && isNew) fields.position = (ctx.strategy?.themes ?? []).length;
      await saveStrategy(table, isNew ? fields : { id: f.id, ...fields });
      onSaved(); onClose();
    } catch (e) { setErr(e.message); }
  };
  const retire = async () => {
    if (table === 'outcomes') {
      if (!(await confirmAction({ title: `Delete this ${L.one.toLowerCase()}?` }))) return;
      await deleteStrategy(table, f.id);
    } else {
      if (!(await confirmAction({ title: `Retire this ${L.one.toLowerCase()}?`, body: `It leaves the list. Everything linked to it keeps its history.`, action: 'Retire' }))) return;
      await saveStrategy(table, { id: f.id, active: false });
    }
    toast('Done.'); onSaved(); onClose();
  };

  return (
    <Modal title={isNew ? `New ${L.one.toLowerCase()}` : L.one} onClose={onClose}
      footer={<>
        {!isNew && <button className="btn ghost danger" style={{ marginRight: 'auto' }} onClick={retire}>{table === 'outcomes' ? 'Delete' : 'Retire'}</button>}
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save}>Save</button>
      </>}>
      <label className="fl" htmlFor="st-title">{L.one}</label>
      <input id="st-title" className="field" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus
        placeholder={{ theme: 'A destination about three years out', initiative: 'A one-year effort that moves the theme', outcome: 'What changes when this goes well' }[kind]} />
      {table !== 'outcomes' && (
        <>
          <label className="fl" htmlFor="st-owner">Owner</label>
          <OwnerSelect ctx={ctx} id="st-owner" value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} />
        </>
      )}
      {table === 'initiatives' && (
        <>
          <label className="fl" htmlFor="st-year">Year</label>
          <input id="st-year" type="number" className="field" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} style={{ maxWidth: 140 }} />
        </>
      )}
      <label className="fl" htmlFor="st-desc">Description, optional</label>
      <textarea id="st-desc" className="field" rows={3} value={f.description ?? ''} onChange={(e) => setF({ ...f, description: e.target.value })} />
      {err && <p className="err" role="alert">{err}</p>}
    </Modal>
  );
}

/* ------------------------------------------------------------ measures */

// Measures run until retired. Their values are recorded per period; the
// latest two show here.
function MeasureTable({ ctx, labels, rows, entries, onOpen, onAdd }) {
  if (!rows.length && !onAdd) return null;
  const periods = (entries ?? []).slice(0, 2);
  return (
    <div className="measureblock">
      <div className="inithead">
        <span className="kindtag k-measure">{labels.measure.many}</span>
        {onAdd && <button className="xlink" onClick={onAdd}>+ {labels.measure.one}</button>}
      </div>
      {rows.length > 0 && (
        <div className="tablewrap">
          <table className="mtable">
            <thead>
              <tr>
                <th>{labels.measure.one}</th><th>Owner</th>
                {periods.map((e) => <th key={e.id}>{e.period}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className={m.active === false ? 'retired' : ''}>
                  <td className="name">
                    <button className="xlink strong" onClick={() => onOpen(m)}>{m.name}</button>
                    {m.unit && <span className="meta"> · {m.unit}</span>}
                    {m.direction === 'down' && <span className="meta"> · lower is better</span>}
                    {m.active === false && <span className="meta"> · retired</span>}
                    {m.note && <div className="s">{m.note}</div>}
                  </td>
                  <td>{m.owner_id ? personName(ctx, m.owner_id) : <span className="gap">no owner</span>}</td>
                  {periods.map((e) => <td key={e.id}>{e.values?.[m.id] ?? <span className="gap">&mdash;</span>}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function MeasureDialog({ ctx, labels, strategy, measure, canEdit, onClose, onSaved }) {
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
            if (await confirmAction({ title: `Retire ${f.name}?`, body: 'It stops showing and stops being recorded. Its history stays, and Show closed brings it back into view.', action: 'Retire' })) save({ active: false });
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
          <input id="ms-unit" type="text" className="field" value={f.unit ?? ''} onChange={set('unit')} placeholder="%, $, people, days" />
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
      <p className="meta">A measure runs until it is retired. Values are recorded per period with Record a period.</p>
      {err && <p className="err" role="alert">{err}</p>}
    </Modal>
  );
}

/** One value for every active measure, for a named period. Grouped by theme. */
function RecordPeriod({ ctx, labels, strategy, onSave, onClose }) {
  const [period, setPeriod] = useState('');
  const [values, setValues] = useState({});
  const [err, setErr] = useState('');
  const active = (ctx.measures ?? []).filter((m) => m.active !== false);
  const themes = (strategy.themes ?? []).filter((t) => t.active);
  const groups = [
    ...themes.map((t) => ({ title: t.title, rows: active.filter((m) => m.theme_id === t.id) })),
    { title: `No ${labels.theme.one.toLowerCase()} yet`, rows: active.filter((m) => !themes.some((t) => t.id === m.theme_id)) }
  ].filter((g) => g.rows.length);
  return (
    <Modal title="Record a period" onClose={onClose} wide
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={() => {
          if (!period.trim()) { setErr('Name the period, for example Q4 2026.'); return; }
          onSave(period.trim(), values);
        }}>Save period</button>
      </>}>
      <label className="fl" htmlFor="rp-period">Period</label>
      <input id="rp-period" type="text" className="field" placeholder="Q4 2026, or October" value={period} onChange={(e) => setPeriod(e.target.value)} />
      {groups.map((g) => (
        <div key={g.title}>
          <h4 className="rpgroup">{g.title}</h4>
          <div className="grid2">
            {g.rows.map((m) => (
              <div key={m.id}>
                <label className="fl" htmlFor={`rp-${m.id}`}>{m.name}{m.unit ? ` (${m.unit})` : ''}</label>
                <input id={`rp-${m.id}`} type="text" className="field" value={values[m.id] ?? ''}
                  onChange={(e) => setValues({ ...values, [m.id]: e.target.value })} />
              </div>
            ))}
          </div>
        </div>
      ))}
      {err && <p className="err" role="alert">{err}</p>}
    </Modal>
  );
}
