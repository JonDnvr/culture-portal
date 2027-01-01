import React, { useRef, useState } from 'react';
import ItemTable from './ItemTable.jsx';
import OwnerField, { hasOwner } from './OwnerField.jsx';
import OpenItem from './OpenItem.jsx';
import { saveItem } from '../lib/api.js';
import { useSessionRun } from '../lib/sessionRun.js';
import { isOpen, labelsFor } from '../lib/itemCore.js';
import { DECISION_RIGHTS } from '../../supabase/functions/_shared/decisionRights.js';
import { Grow } from './ui.jsx';

/**
 * Decision rights as a working list (R11.11.1): the open outcomes of the people
 * here, whichever session they came from, each with who decides. "+ Outcome"
 * stays open for the next one.
 */
export default function Outcomes({ ctx }) {
  const run = useSessionRun();
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const labels = labelsFor(ctx.org);
  const here = (u) => (run ? run.people.has(u) : u === ctx.userId);
  const rows = (ctx.items ?? []).filter((i) => i.kind === 'commitment' && i.decision_right && !i.archived && isOpen(i) && here(i.owner_id));
  return (
    <>
      <ItemTable ctx={ctx} kind="commitment" outcomes rows={rows} labels={labels} onOpen={setOpen} empty="No outcomes yet." />
      {adding
        ? <OutcomeForm ctx={ctx} run={run} onClose={() => setAdding(false)} />
        : <button type="button" className="capadd" onClick={() => setAdding(true)}>+ Outcome</button>}
      <OpenItem ctx={ctx} open={open} onClose={() => setOpen(null)} />
    </>
  );
}

function OutcomeForm({ ctx, run, onClose }) {
  const blank = { title: '', done_means: '', decision_right: '', due_on: '' };
  // Who takes it on isn't recorded anywhere as a direct report, so it starts with whoever is adding.
  const [f, setF] = useState({ ...blank, owner_id: ctx.userId });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useRef(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault();
    if (!f.title.trim()) return setErr('Name the outcome.');
    if (!f.decision_right) return setErr('Pick who decides.');
    if (!hasOwner(ctx, f.owner_id)) return setErr('Choose an owner. Every item has one.');
    setBusy(true); setErr('');
    try {
      const saved = await saveItem(ctx.org.id, {
        ...f, title: f.title.trim(), done_means: f.done_means.trim(), kind: 'commitment', state: 'open',
        level: run?.oneToOne ? 'person' : 'org', requested_by: run?.pair ?? null
      });
      run?.added(saved);
      await ctx.refreshItems?.();
      setF({ ...blank, owner_id: f.owner_id });
      first.current?.focus();
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <form className="outcomeform" onSubmit={save}>
      <label className="fl" htmlFor="oc-title">Outcome</label>
      <Grow oneLine id="oc-title" ref={first} className="field" value={f.title} onChange={set('title')} autoFocus />
      <label className="fl" htmlFor="oc-done">What good looks like</label>
      <Grow oneLine id="oc-done" className="field" value={f.done_means} onChange={set('done_means')} />
      <div className="grid2">
        <div>
          <label className="fl" htmlFor="oc-owner">Owner</label>
          <OwnerField ctx={ctx} id="oc-owner" value={f.owner_id} onChange={(v) => setF((x) => ({ ...x, owner_id: v }))} />
        </div>
        <div>
          <label className="fl" htmlFor="oc-due">By when, optional</label>
          <input id="oc-due" type="date" className="field" value={f.due_on} onChange={set('due_on')} />
        </div>
      </div>
      <fieldset className="rights">
        <legend className="fl">Who decides</legend>
        {DECISION_RIGHTS.map(([v, name, means]) => (
          <label key={v}>
            <input type="radio" name="oc-right" value={v} checked={f.decision_right === v} onChange={set('decision_right')} />
            <span><b>{name}.</b> <span className="meta">{means}</span></span>
          </label>
        ))}
      </fieldset>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="btnrow">
        <button className="btn small" disabled={busy}>{busy ? 'Saving…' : 'Add outcome'}</button>
        <button type="button" className="btn ghost small" onClick={onClose}>Done adding</button>
      </div>
    </form>
  );
}
