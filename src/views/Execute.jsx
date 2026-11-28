import React, { useEffect, useMemo, useState } from 'react';
import { Modal, confirmAction, useToast } from '../components/ui.jsx';
import { saveStrategy, deleteStrategy, listPeriodData } from '../lib/api.js';
import { ItemRow, ItemDialog, labelsFor, isOpen, OwnerSelect, hasOwner, personName } from '../components/items.jsx';
import { ZoneChip } from '../components/PeriodBar.jsx';
import MeasuresView, { MeasureDialog } from './Measures.jsx';
import RocksView from './Rocks.jsx';
import ItemTable from '../components/ItemTable.jsx';
import { periodOf, shift, todayISO, closeValue, score, zone, trend, fmtNum, CODES } from '../lib/periods.js';

const LIST_KINDS = ['issue', 'commitment', 'decision'];
const EMPTY_DATA = { goals: [], values: [], weeks: [], closures: [] };

/**
 * Execute: work organized by theme. Themes (3 years) hold initiatives (a year)
 * that hold rocks (a quarter); measures run alongside with bands for each
 * horizon. Issues, commitments and decisions sit beside them. Every list
 * shows only what the database lets you see.
 */
export default function Execute({ ctx }) {
  const labels = labelsFor(ctx.org);
  const [tab, setTab] = useState('themes');
  const [scope, setScope] = useState('all');           // all | mine
  const [showClosed, setShowClosed] = useState(false);
  const [open, setOpen] = useState(null);
  const [editing, setEditing] = useState(null);        // { table, row }
  const [measureEdit, setMeasureEdit] = useState(null); // a measure, or { theme_id } for a new one
  const [data, setData] = useState(EMPTY_DATA);
  const [focus, setFocus] = useState({});        // { measure } or { rock } opened from a theme card
  const reload = () => listPeriodData(ctx.org.id).then(setData).catch(() => setData(EMPTY_DATA));
  useEffect(() => { reload(); }, [ctx.org.id]);

  const items = ctx.items ?? [];
  const strategy = ctx.strategy ?? { themes: [], initiatives: [], outcomes: [] };
  const canStrategy = ctx.canLead;
  const quarter = periodOf('quarter', todayISO(), ctx.org);

  const visible = useMemo(() => items.filter((i) =>
    (showClosed || isOpen(i)) && (scope === 'all' || i.owner_id === ctx.userId || i.created_by === ctx.userId)), [items, scope, showClosed, ctx.userId]);

  const newItem = (seed) => setOpen({ seed });
  const newButton = () => {
    if (tab === 'themes') return null;
    if (tab === 'measures') return canStrategy ? <button className="btn small" style={{ marginLeft: 'auto' }} onClick={() => setMeasureEdit({})}>New {labels.measure.one.toLowerCase()}</button> : null;
    const kind = tab === 'rocks' ? 'rock' : tab;
    const seed = kind === 'rock'
      ? { kind, level: 'org', quarter_start: quarter.start, due_on: quarter.end }
      : { kind, level: kind === 'decision' ? 'org' : 'person' };
    return <button className="btn small" style={{ marginLeft: 'auto' }} onClick={() => newItem(seed)}>New {labels[kind].one.toLowerCase()}</button>;
  };

  return (
    <div>
      <div className="dateline">{quarter.label} · from {labels.theme.many.toLowerCase()} to {labels.commitment.many.toLowerCase()}</div>
      <h1 className="pagetitle">Execute</h1>
      <p className="lede">Where the work adds up, grouped by {labels.theme.one.toLowerCase()}. {labels.rock.many} are the work; {labels.measure.many.toLowerCase()} say whether it's working.</p>

      <div className="tabs">
        <button className="tab" aria-pressed={tab === 'themes'} onClick={() => setTab('themes')}>{labels.theme.many}</button>
        <button className="tab" aria-pressed={tab === 'measures'} onClick={() => setTab('measures')}>{labels.measure.many}</button>
        <button className="tab" aria-pressed={tab === 'rocks'} onClick={() => setTab('rocks')}>{labels.rock.many}</button>
        {LIST_KINDS.map((k) => (
          <button key={k} className="tab" aria-pressed={tab === k} onClick={() => setTab(k)}>
            {labels[k].many} ({visible.filter((i) => i.kind === k).length})
          </button>
        ))}
      </div>
      <div className="execfilter">
        {!['measures', 'rocks'].includes(tab) && (
          <>
            <select className="field inline" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Whose">
              <option value="all">Everything I can see</option><option value="mine">Mine</option>
            </select>
            <label className="toggle small"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed</label>
          </>
        )}
        {newButton()}
      </div>

      {tab === 'themes' && (
        <Themes ctx={ctx} labels={labels} strategy={strategy} items={visible} canStrategy={canStrategy} data={data} quarter={quarter}
          onMeasure={setMeasureEdit} onOpen={setOpen} onNew={newItem} onEdit={(table, row) => setEditing({ table, row })}
          onShowMeasure={(m) => { setFocus({ measure: m.id }); setTab('measures'); }}
          onShowRock={(r) => { setFocus({ rock: { id: r.id, quarter_start: r.quarter_start } }); setTab('rocks'); }} />
      )}
      {tab === 'measures' && <MeasuresView ctx={ctx} data={data} reload={reload} onMeasure={setMeasureEdit} focus={focus.measure} />}
      {tab === 'rocks' && <RocksView ctx={ctx} data={data} reload={reload} onEdit={(table, row) => setEditing({ table, row })} focus={focus.rock} />}
      {LIST_KINDS.includes(tab) && (() => {
        const rows = visible.filter((i) => i.kind === tab);
        return <ItemTable ctx={ctx} kind={tab} rows={rows} labels={labels} onOpen={setOpen} />;
      })()}

      {open && (
        <ItemDialog ctx={ctx} item={open.seed ? null : open} seed={open.seed} strategy={strategy} items={items}
          onClose={() => setOpen(null)} onSaved={() => ctx.refreshItems()} />
      )}
      {editing && <StrategyDialog ctx={ctx} labels={labels} {...editing}
        onClose={() => setEditing(null)} onSaved={() => ctx.refreshItems()} />}
      {measureEdit && <MeasureDialog ctx={ctx} labels={labels} strategy={strategy} measure={measureEdit} canEdit={canStrategy}
        onClose={() => setMeasureEdit(null)} onSaved={() => ctx.refreshItems()} />}
    </div>
  );
}

/* ------------------------------------------------------------ themes */

// One card per theme: its owner and 3-year outcome, a rollup of this quarter,
// its measures now, and this year's initiatives with this quarter's rocks.
function Themes({ ctx, labels, strategy, items, canStrategy, data, quarter, onMeasure, onOpen, onNew, onEdit, onShowMeasure, onShowRock }) {
  const themes = strategy.themes.filter((t) => t.active);
  const year = Number(periodOf('year', todayISO(), ctx.org).start.slice(0, 4));
  const loose = items.filter((i) => ['rock', 'issue'].includes(i.kind) && !i.theme_id);
  const measures = (ctx.measures ?? []).filter((m) => m.active !== false);
  const goalOf = (m) => (data.goals ?? []).find((g) => g.measure_id === m.id && g.kind === 'quarter' && g.starts_on === quarter.start);
  const prior = shift(quarter, -1, ctx.org);
  const nowOf = (m) => {
    const vals = (data.values ?? []).filter((x) => x.measure_id === m.id);
    const v = closeValue(vals, quarter);
    const g = goalOf(m);
    return {
      v, z: g && v ? zone(v.value, g, m.direction) : null, s: g && v ? score(v.value, g, m.direction) : null,
      tr: trend(v?.value, closeValue(vals, prior)?.value, m.direction)
    };
  };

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
        const inits = strategy.initiatives.filter((i) => i.theme_id === t.id && i.active && (i.is_default || (i.year === year && i.state === 'open')));
        const realInits = inits.filter((i) => !i.is_default);
        const groups = realInits.length ? [...realInits, ...inits.filter((i) => i.is_default)] : inits;
        const outs = strategy.outcomes.filter((o) => o.theme_id === t.id);
        const under = items.filter((i) => i.theme_id === t.id);
        const qRocks = under.filter((i) => i.kind === 'rock' && i.quarter_start === quarter.start);
        const ms = measures.filter((m) => m.theme_id === t.id).map((m) => ({ m, ...nowOf(m) }));
        const scored = ms.filter((x) => x.s !== null);
        const avg = scored.length ? Math.round((scored.reduce((a, x) => a + x.s, 0) / scored.length) * 10) / 10 : null;
        const codeCount = (c) => qRocks.filter((r) => r.status_code === c && r.state !== 'carried').length;
        const zoneCount = (z) => ms.filter((x) => x.z === z).length;
        const disagree = ms.some((x) => x.z === 'unacceptable') && qRocks.some((r) => ['R', 'Y'].includes(r.status_code));
        return (
          <section key={t.id} className="themecard">
            <div className="sectionhead">
              <h2>{t.title}</h2>
              {canStrategy && (
                <span className="note">
                  <button className="btn ghost small" onClick={() => onEdit('themes', t)}>Edit</button>
                </span>
              )}
            </div>
            <p className="meta themedesc">
              {labels.theme.one} owner: {t.owner_id ? personName(ctx, t.owner_id) : 'none yet'}{t.description ? ` · ${t.description}` : ''}
            </p>
            {t.success_outcome && <p className="themeoutcome"><span className="kindtag k-outcome">3-year outcome</span> {t.success_outcome}</p>}
            <div className="rollup">
              <span className="statechip">{quarter.label}</span>
              <span className="statechip">{qRocks.length} {qRocks.length === 1 ? labels.rock.one.toLowerCase() : labels.rock.many.toLowerCase()}</span>
              {codeCount('Y') > 0 && <span className="statechip tone-warn">{codeCount('Y')} issues</span>}
              {codeCount('R') > 0 && <span className="statechip tone-bad">{codeCount('R')} blocked</span>}
              {codeCount('C') > 0 && <span className="statechip tone-done">{codeCount('C')} complete</span>}
              <span className="statechip">{ms.length} {ms.length === 1 ? labels.measure.one.toLowerCase() : labels.measure.many.toLowerCase()}{avg !== null ? ` · avg ${avg}` : ''}</span>
              {zoneCount('unacceptable') > 0 && <span className="statechip tone-bad">{zoneCount('unacceptable')} unacceptable</span>}
              {disagree && <span className="statechip tone-bad">The measures and the {labels.rock.many.toLowerCase()} disagree: that's the conversation</span>}
            </div>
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
            {(ms.length > 0 || canStrategy) && (
              <div className="measureblock">
                <div className="inithead">
                  <span className="kindtag k-measure">{labels.measure.many}</span>
                  {canStrategy && <button className="xlink" onClick={() => onMeasure({ theme_id: t.id })}>+ {labels.measure.one}</button>}
                </div>
                {ms.map(({ m, v, z, s, tr }) => (
                  <div key={m.id} className="msline">
                    <button className="xlink strong" onClick={() => onMeasure(m)}>{m.name}</button>
                    <span className="meta">{personName(ctx, m.owner_id)}</span>
                    <span className="msval">{v ? `${fmtNum(v.value)}${m.unit && m.unit.length <= 2 ? m.unit : ''}` : '—'}</span>
                    <ZoneChip z={z} s={s} onClick={() => onShowMeasure(m)} />
                    {tr ? <span className={`trend t-${tr}`}>{tr}</span> : <span className="trend t-flat">no trend yet</span>}
                  </div>
                ))}
              </div>
            )}
            <div className="measureblock">
              <div className="inithead">
                <span className="kindtag k-initiative">{labels.initiative.many} · {year}</span>
                {canStrategy && <button className="xlink" onClick={() => onEdit('initiatives', { theme_id: t.id, year, title: '' })}>+ {labels.initiative.one}</button>}
              </div>
            </div>
            {groups.map((ini) => {
              const rocks = qRocks.filter((i) => i.initiative_id === ini.id && i.state !== 'carried');
              if (ini.is_default && realInits.length && !rocks.length) return null;
              return (
                <div key={ini.id} className="initblock">
                  <div className="inithead">
                    {ini.is_default
                      ? <span className="meta">{realInits.length ? `Straight under the ${labels.theme.one.toLowerCase()}` : `No ${labels.initiative.many.toLowerCase()} yet; ${labels.rock.many.toLowerCase()} link to the ${labels.theme.one.toLowerCase()}`}</span>
                      : <><span className="kindtag k-initiative">{labels.initiative.one} · {ini.year}</span> <b>{ini.title}</b>
                        <span className="meta">{ini.owner_id ? personName(ctx, ini.owner_id) : 'no owner yet'}</span>
                        {canStrategy && <button className="xlink" onClick={() => onEdit('initiatives', ini)}>Edit</button>}</>}
                    <button className="xlink" onClick={() => onNew({ kind: 'rock', level: 'org', theme_id: t.id, initiative_id: ini.id, quarter_start: quarter.start, due_on: quarter.end })}>+ {labels.rock.one}</button>
                  </div>
                  {!ini.is_default && ini.done_means && <p className="meta" style={{ margin: '2px 0 0' }}>Done looks like: {ini.done_means}</p>}
                  {rocks.length > 0 && (
                    <div className="rowlist flat">
                      {rocks.map((i) => (
                        <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={onOpen} onState={onShowRock} />
                      ))}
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

/* ------------------------------------------------------------ strategy */

/** Add or edit a theme, initiative or outcome. Leaders and admins only. */
function StrategyDialog({ ctx, labels, table, row, onClose, onSaved }) {
  const kind = { themes: 'theme', initiatives: 'initiative', outcomes: 'outcome' }[table];
  const L = labels[kind];
  const [f, setF] = useState({ description: '', owner_id: table === 'outcomes' ? null : (row.owner_id ?? ctx.userId), ...row });
  const [err, setErr] = useState('');
  const toast = useToast();
  const isNew = !row.id;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    if (!String(f.title ?? '').trim()) { setErr('Give it a title.'); return; }
    if (table !== 'outcomes' && !hasOwner(ctx, f.owner_id)) { setErr(`Choose an owner. Every ${L.one.toLowerCase()} has one.`); return; }
    try {
      const fields = { title: f.title.trim(), description: f.description || null };
      if (table !== 'outcomes') fields.owner_id = f.owner_id;
      if (isNew) fields.org_id = ctx.org.id;
      if (table !== 'themes' && isNew) fields.theme_id = f.theme_id;
      if (table === 'themes') fields.success_outcome = f.success_outcome?.trim() || null;
      if (table === 'initiatives') { fields.year = Number(f.year) || new Date().getFullYear(); fields.done_means = f.done_means?.trim() || null; }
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
      if (!(await confirmAction({ title: `Retire this ${L.one.toLowerCase()}?`, body: 'It leaves the list. Everything linked to it keeps its history.', action: 'Retire' }))) return;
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
      <input id="st-title" type="text" className="field" value={f.title} onChange={set('title')} autoFocus
        placeholder={{ theme: 'A destination about three years out', initiative: 'A one-year effort that moves the theme', outcome: 'What changes when this goes well' }[kind]} />
      {table !== 'outcomes' && (
        <div className="grid2">
          <div>
            <label className="fl" htmlFor="st-owner">Owner</label>
            <OwnerSelect ctx={ctx} id="st-owner" value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} />
          </div>
          {table === 'initiatives' && (
            <div>
              <label className="fl" htmlFor="st-year">Year</label>
              <input id="st-year" type="number" className="field" value={f.year} onChange={set('year')} />
            </div>
          )}
        </div>
      )}
      {table === 'themes' && (
        <>
          <label className="fl" htmlFor="st-outcome">Success outcome, 3 years out</label>
          <input id="st-outcome" type="text" className="field" value={f.success_outcome ?? ''} onChange={set('success_outcome')}
            placeholder="What is true in three years when this goes well" />
        </>
      )}
      {table === 'initiatives' && (
        <>
          <label className="fl" htmlFor="st-done">Done looks like</label>
          <input id="st-done" type="text" className="field" value={f.done_means ?? ''} onChange={set('done_means')}
            placeholder="What is true at year end when this is done" />
        </>
      )}
      <label className="fl" htmlFor="st-desc">{table === 'themes' ? 'What it covers' : 'Description'}, optional</label>
      <textarea id="st-desc" className="field" rows={3} value={f.description ?? ''} onChange={set('description')} />
      {err && <p className="err" role="alert">{err}</p>}
    </Modal>
  );
}
