import React, { useEffect, useState } from 'react';
import { Modal, confirmAction, confirmDelete, useToast } from './ui.jsx';
import OwnerField, { hasOwner } from './OwnerField.jsx';
import { saveStrategy, deleteStrategy, createMeasure, updateMeasure, deleteMeasure } from '../lib/api.js';
import { personName, MilesDraftButton, LinkedItems } from './items.jsx';
import { AskForInputButton, measureAsItem, themeAsItem } from './DecideAsync.jsx';
import { formatMoney, parseMoney } from '../lib/money.js';
import SearchPick from './SearchPick.jsx';

/**
 * Add or edit a theme, initiative or outcome; and define a measure. Leaders,
 * champions and admins. `head` is the New form's kind tabs, when opened from
 * there; `fill` lets Miles put a draft into the form.
 */
export function StrategyDialog({ ctx, labels, table, row, onClose, onSaved, head }) {
  const kind = { themes: 'theme', initiatives: 'initiative', outcomes: 'outcome' }[table];
  const L = labels[kind];
  const [f, setF] = useState({ description: '', owner_id: table === 'outcomes' ? null : (row.owner_id ?? ctx.userId), ...row });
  const [err, setErr] = useState('');
  const [budget, setBudget] = useState(() => (row.budget == null ? '' : formatMoney(row.budget)));
  const toast = useToast();
  const isNew = !row.id;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  useMilesFill(ctx, isNew && table !== 'outcomes' ? kind : null, f, (x) => setF((cur) => ({ ...cur, ...pick(x, ['title', 'description', 'success_outcome', 'done_means', 'owner_id', 'year']) })));

  const save = async () => {
    setErr('');
    if (!String(f.title ?? '').trim()) { setErr('Give it a title.'); return; }
    if (isNew && !hasOwner(ctx, f.owner_id)) { setErr(`Choose an owner. Every ${L.one.toLowerCase()} has one.`); return; }
    const money = table === 'initiatives' ? parseMoney(budget) : {};
    if (money.error) { setErr(money.error); return; }
    try {
      const fields = { title: f.title.trim(), description: f.description || null };
      if (table !== 'outcomes') fields.owner_id = f.owner_id;
      if (isNew) fields.org_id = ctx.org.id;
      if (table !== 'themes' && isNew) fields.theme_id = f.theme_id;
      if (table === 'themes') fields.success_outcome = f.success_outcome?.trim() || null;
      if (table === 'initiatives') {
        fields.done_means = f.done_means?.trim() || null;
        // Sent only when it changed.
        if (money.value !== (row.budget == null ? null : Math.round(Number(row.budget)))) fields.budget = money.value;
        if (isNew) { if (f.version_id) fields.version_id = f.version_id; else fields.year = Number(f.year) || new Date().getFullYear(); }
      }
      if (table === 'themes' && isNew) fields.position = (ctx.strategy?.themes ?? []).length;
      await saveStrategy(table, isNew ? fields : { id: f.id, ...fields });
      onSaved(); onClose();
    } catch (e) { setErr(e.message); }
  };
  const retire = async () => {
    if (table === 'outcomes') {
      if (!(await confirmAction({ title: `Delete this ${L.one.toLowerCase()}?` }))) return;
      await deleteStrategy(table, f.id);
    } else if (f.active === false) {
      // A theme closed in the theme review is no longer closed once restored.
      await saveStrategy(table, { id: f.id, active: true, ...(table === 'themes' ? { closed_as: null, closed_at: null } : {}) });
    } else {
      if (!(await confirmAction({ title: `Archive this ${L.one.toLowerCase()}?`, body: 'It leaves the list. Everything linked to it keeps its history, and Archived on its list shows it again, with Restore.', action: 'Archive' }))) return;
      await saveStrategy(table, { id: f.id, active: false });
    }
    toast(table === 'outcomes' ? 'Deleted.' : f.active === false ? 'Restored.' : 'Archived.'); onSaved(); onClose();
  };
  // Gone for good; whatever was attached stays, unattached. A theme's own
  // catch-all initiative goes with it.
  const destroy = async () => {
    const how = await confirmDelete({ name: `this ${L.one.toLowerCase()}`, canArchive: f.active !== false });
    if (how === 'archive') { await saveStrategy(table, { id: f.id, active: false }); toast('Archived.'); onSaved(); onClose(); return; }
    if (how !== 'delete') return;
    try {
      if (table === 'themes') {
        for (const i of (ctx.strategy?.initiatives ?? []).filter((x) => x.theme_id === f.id && x.is_default)) await deleteStrategy('initiatives', i.id);
      }
      await deleteStrategy(table, f.id);
      toast('Deleted.'); onSaved(); onClose();
    } catch (e) { setErr(e.message); }
  };

  return (
    <Modal title={isNew ? `New ${L.one.toLowerCase()}` : L.one} onClose={onClose} wide={!!head}
      footer={<>
        {!isNew && table !== 'outcomes' && ctx.canEdit && <button className="btn ghost danger" onClick={destroy}>Delete</button>}
        {!isNew && table === 'themes' && ctx.org?.execute_enabled && <AskForInputButton item={themeAsItem(row)} onClose={onClose} />}
        {!isNew && <button className={table === 'outcomes' ? 'btn ghost danger' : 'btn ghost'} onClick={retire}>{table === 'outcomes' ? 'Delete' : f.active === false ? 'Restore' : 'Archive'}</button>}
        <FootErr err={err} />
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save}>Save</button>
      </>}>
      {head}
      {isNew && table !== 'outcomes' && (
        <div className="createdline meta">Created by you, today.<MilesDraftButton ctx={ctx} kind={kind} form={f} /></div>
      )}
      <label className="fl" htmlFor="st-title">{L.one}</label>
      <input id="st-title" type="text" className="field" value={f.title ?? ''} onChange={set('title')} autoFocus
        placeholder={{ theme: 'A destination about three years out', initiative: 'A one-year effort that moves the theme', outcome: 'What changes when this goes well' }[kind]} />
      {table !== 'outcomes' && (
        <div className="grid2">
          <div>
            <label className="fl" htmlFor="st-owner">Owner</label>
            <OwnerField ctx={ctx} id="st-owner" value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} />
          </div>
          {table === 'initiatives' && isNew && !f.version_id && (
            <div>
              <label className="fl" htmlFor="st-year">Year</label>
              <input id="st-year" type="number" className="field" value={f.year ?? ''} onChange={set('year')} />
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
          <label className="fl" htmlFor="st-budget">Budget, optional</label>
          <input id="st-budget" type="text" inputMode="numeric" className="field" value={budget} onChange={(e) => setBudget(e.target.value)}
            placeholder="$40,000" aria-describedby="st-budget-hint" />
          <p className="meta" id="st-budget-hint">For its year. Everyone in the organization can see it.</p>
        </>
      )}
      <label className="fl" htmlFor="st-desc">{table === 'themes' ? 'What it covers' : 'Description'}, optional</label>
      <textarea id="st-desc" className="field" rows={3} value={f.description ?? ''} onChange={set('description')} />
      {!isNew && table === 'initiatives' && <LinkedItems ctx={ctx} to={{ initiative: f.id }} show={['issue']} />}
    </Modal>
  );
}

export function MeasureDialog({ ctx, labels, strategy, measure, canEdit, onClose, onSaved, head }) {
  const isNew = !measure.id;
  const L = labels.measure;
  const [f, setF] = useState({
    name: '', note: '', unit: '', direction: 'up', rollup: 'last', owner_id: ctx.userId, theme_id: null, active: true, ...measure
  });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  useMilesFill(ctx, isNew ? 'measure' : null, f, (x) => setF((cur) => ({ ...cur, ...pick(x, ['name', 'note', 'unit', 'direction', 'rollup', 'owner_id', 'theme_id']) })));

  const save = async (patch = {}) => {
    setErr('');
    const row = { ...f, ...patch };
    if (!String(row.name ?? '').trim()) { setErr('Name the measure first.'); return; }
    if (isNew && !hasOwner(ctx, row.owner_id)) { setErr('Choose an owner. Every measure has one.'); return; }
    const fields = {
      name: row.name.trim(), note: row.note?.trim() || null, unit: row.unit?.trim() || null,
      direction: row.direction, rollup: row.rollup || 'last', owner_id: row.owner_id, theme_id: row.theme_id || null, active: row.active
    };
    try {
      if (isNew) await createMeasure(ctx.org.id, { ...fields, position: (ctx.measures ?? []).length });
      else await updateMeasure(measure.id, fields);
      onSaved(); onClose();
    } catch (e) {
      setErr(/row-level|violates/.test(e.message) ? 'Only leaders, champions, and admins can change measures.' : e.message);
    }
  };

  if (!canEdit) {
    return (
      <Modal title={f.name} onClose={onClose} footer={<>{ctx.org?.execute_enabled && <AskForInputButton item={measureAsItem(measure)} onClose={onClose} />}<button className="btn" onClick={onClose}>Close</button></>}>
        <p className="meta">Owner: {personName(ctx, f.owner_id) || 'None'}{f.unit ? ` · ${f.unit}` : ''} · {f.direction === 'down' ? 'lower is better' : 'higher is better'}</p>
        {f.note && <p>{f.note}</p>}
        <LinkedItems ctx={ctx} to={{ measure: f.id }} show={['issue', 'commitment']} />
      </Modal>
    );
  }

  return (
    <Modal title={isNew ? `New ${L.one.toLowerCase()}` : L.one} onClose={onClose} wide={!!head}
      footer={<>
        {!isNew && ctx.canEdit && <button className="btn ghost danger" onClick={async () => {
          const how = await confirmDelete({ name: f.name, canArchive: f.active !== false });
          if (how === 'archive') return save({ active: false });
          if (how !== 'delete') return;
          try { await deleteMeasure(measure.id); onSaved(); onClose(); } catch (e) { setErr(e.message); }
        }}>Delete</button>}
        {!isNew && (f.active !== false
          ? <button className="btn ghost" onClick={async () => {
            if (await confirmAction({ title: `Archive ${f.name}?`, body: 'It stops showing and stops being entered. Its history stays, and Archived on its list shows it again, with Restore.', action: 'Archive' })) save({ active: false });
          }}>Archive</button>
          : <button className="btn ghost" onClick={() => save({ active: true })}>Restore</button>)}
        {!isNew && ctx.org?.execute_enabled && <AskForInputButton item={measureAsItem(measure)} onClose={onClose} />}
        <FootErr err={err} />
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={() => save()}>Save</button>
      </>}>
      {head}
      {isNew && <div className="createdline meta">Created by you, today.<MilesDraftButton ctx={ctx} kind="measure" form={f} /></div>}
      <label className="fl" htmlFor="ms-name">{L.one}</label>
      <input id="ms-name" type="text" className="field" value={f.name} onChange={set('name')} autoFocus={isNew} placeholder="Commitments closed on time" />
      <div className="grid2">
        <div>
          <label className="fl" htmlFor="ms-owner">Owner</label>
          <OwnerField ctx={ctx} id="ms-owner" value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} />
        </div>
        <div>
          <label className="fl" htmlFor="ms-theme">{labels.theme.one}</label>
          <SearchPick id="ms-theme" value={f.theme_id ?? ''} onChange={(v) => setF({ ...f, theme_id: v })} noneLabel="None yet" label={labels.theme.one}
            items={(strategy?.themes ?? []).filter((t) => t.active).map((t) => ({ id: t.id, name: t.title }))} />
        </div>
      </div>
      <div className="grid3">
        <div>
          <label className="fl" htmlFor="ms-dir">Which way is better</label>
          <select id="ms-dir" className="field" value={f.direction} onChange={set('direction')}>
            <option value="up">Higher is better</option><option value="down">Lower is better</option>
          </select>
        </div>
        <div>
          <label className="fl" htmlFor="ms-rollup">Sum type</label>
          <select id="ms-rollup" className="field" value={f.rollup ?? 'last'} onChange={set('rollup')}>
            <option value="avg">Avg: the average of the weeks</option>
            <option value="sum">Sum: the weeks added together</option>
            <option value="last">Last: the latest week</option>
          </select>
        </div>
        <div>
          <label className="fl" htmlFor="ms-unit">Unit, optional</label>
          <input id="ms-unit" type="text" className="field" value={f.unit ?? ''} onChange={set('unit')} placeholder="%, $M, people, days" />
        </div>
      </div>
      <p className="meta">The sum type sets how a quarter or a year adds up its weekly numbers on the Year and 3-year views.</p>
      <label className="fl" htmlFor="ms-note">How it is counted, optional</label>
      <input id="ms-note" type="text" className="field" value={f.note ?? ''} onChange={set('note')} placeholder="How it is counted, or where it comes from" />
      <p className="meta">A measure runs until it is archived. Bands for each version, and the weekly numbers, are typed on the {L.many} tab.</p>
      {!isNew && <LinkedItems ctx={ctx} to={{ measure: f.id }} show={['issue', 'commitment']} />}
    </Modal>
  );
}

/** A save error, in line with the buttons at the bottom. */
export function FootErr({ err }) {
  return err ? <p className="err footerr" role="alert">{err}</p> : <span className="footgap" />;
}

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined && o?.[k] !== null && o?.[k] !== '').map((k) => [k, o[k]]));

/**
 * While a New form is open, Miles can put what it drafts into it: the form
 * registers where its fields go, and unregisters when it closes.
 */
export function useMilesFill(ctx, kind, form, fill) {
  useEffect(() => {
    if (!kind || !ctx.setDraftTarget) return undefined;
    ctx.setDraftTarget({ kind, fill });
    return () => ctx.setDraftTarget(null);
  }, [kind]);
}
