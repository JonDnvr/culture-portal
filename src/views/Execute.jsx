import React, { useMemo, useState } from 'react';
import { Modal, confirmAction, useToast } from '../components/ui.jsx';
import { saveStrategy, deleteStrategy } from '../lib/api.js';
import { ItemRow, ItemDialog, labelsFor, isOpen, KIND_ORDER, quarterLabel, today } from '../components/items.jsx';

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
  const items = ctx.items ?? [];
  const strategy = ctx.strategy ?? { themes: [], initiatives: [], outcomes: [] };
  const canStrategy = ctx.canLead;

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
        <button className="btn small" style={{ marginLeft: 'auto' }}
          onClick={() => newItem({ kind: tab === 'themes' ? 'rock' : tab, level: ['goal', 'rock', 'decision'].includes(tab) ? 'org' : 'person' })}>
          New {(tab === 'themes' ? labels.rock : labels[tab]).one.toLowerCase()}
        </button>
      </div>

      {tab === 'themes' && (
        <Themes ctx={ctx} labels={labels} strategy={strategy} items={visible} canStrategy={canStrategy}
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
    </div>
  );
}

function Themes({ ctx, labels, strategy, items, canStrategy, onOpen, onNew, onEdit }) {
  const themes = strategy.themes.filter((t) => t.active);
  const year = new Date().getFullYear();
  const loose = items.filter((i) => ['rock', 'issue', 'goal'].includes(i.kind) && !i.theme_id);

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
            {t.description && <p className="meta themedesc">{t.description}</p>}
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
  const [f, setF] = useState({ description: '', ...row });
  const [err, setErr] = useState('');
  const toast = useToast();
  const isNew = !row.id;

  const save = async () => {
    if (!String(f.title ?? '').trim()) { setErr('Give it a title.'); return; }
    try {
      const fields = { title: f.title.trim(), description: f.description || null };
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
