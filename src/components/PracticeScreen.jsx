/**
 * "Write how to practice each behavior" (R11.30): every behavior with where it stands, and one editor for the six
 * parts. Miles can draft; a draft is kept for the next editor; nothing reaches the behavior until someone approves it.
 */
import React, { useEffect, useRef, useState } from 'react';
import { boardCall, draftPracticeFor, getAiUsage, getRecord, updateBehavior } from '../lib/api.js';
import { PRACTICE_PARTS, linesOf, newOnly } from '../../supabase/functions/_shared/practice.js';
import { PracticeList } from './Ideas.jsx';
import BehaviorOwner, { canOwn } from './BehaviorOwner.jsx';
import PersonPicker from './PersonPicker.jsx';
import { ownerChoices } from './CloseOptions.jsx';
import { longDate } from '../lib/billing.js';
import { denverDay } from '../lib/dates.js';
import { useToast } from './ui.jsx';
import './review.css';

const AT_ONCE = 3;
const IDEA_PART = { coaching_tips: 'tip', teaching_points: 'point', questions: 'question' };

/** The six parts as the boxes hold them: lists one line each. */
export const formOf = (row) => Object.fromEntries(PRACTICE_PARTS.map((p) => [p.field, p.list ? (row?.[p.field] ?? []).join('\n') : row?.[p.field] ?? '']));
/** What is sent to the database. */
export const partsOf = (form) => Object.fromEntries(PRACTICE_PARTS.map((p) => [p.field, p.list ? linesOf(form[p.field]) : form[p.field].trim()]));

/** A Miles card over what is there: empty parts are filled, lists added to, and other new wording only offered. */
export function fromCard(b, card) {
  const values = formOf(b);
  const suggested = {};
  for (const p of card.parts ?? []) {
    if (p.list) values[p.field] = [...linesOf(values[p.field]), ...newOnly(linesOf(values[p.field]), p.proposed ?? [])].join('\n');
    else if (!values[p.field].trim()) values[p.field] = p.proposed ?? '';
    else suggested[p.field] = p.proposed ?? '';
  }
  return { values, suggested, sources: card.sources ?? [] };
}

/** Not started, To check, or Approved. */
export function statusOf(b, state) {
  if (state?.approved_at) return 'Approved';
  const written = PRACTICE_PARTS.some((p) => (p.list ? b[p.field]?.length : String(b[p.field] ?? '').trim()));
  return state?.draft || written ? 'To check' : 'Not started';
}

const isFinal = (b) => !b.is_draft && !b.is_example && !b.archived;

function Editor({ ctx, b, state, coach, onDraft, drafting, changed }) {
  const toast = useToast();
  const [form, setForm] = useState(() => ({ ...formOf(b), ...state.draft?.values }));
  const [rec, setRec] = useState(null);
  const [busy, setBusy] = useState(false);
  const reloadRec = () => getRecord('behavior', b.id).then(setRec).catch(() => setRec(null));
  useEffect(() => { reloadRec(); }, [b.id]);
  // A new draft replaces the boxes; a line added from a team idea joins them.
  useEffect(() => { if (state.draft?.values) setForm((f) => ({ ...f, ...state.draft.values })); }, [JSON.stringify(state.draft?.values)]);
  const had = useRef(b);
  useEffect(() => {
    const was = had.current;
    had.current = b;
    setForm((f) => Object.fromEntries(PRACTICE_PARTS.map((p) => {
      if (!p.list) return [p.field, f[p.field]];
      const added = newOnly(was[p.field] ?? [], b[p.field] ?? []);
      return [p.field, [...linesOf(f[p.field]), ...newOnly(linesOf(f[p.field]), added)].join('\n')];
    })));
  }, [JSON.stringify(PRACTICE_PARTS.map((p) => b[p.field]))]);

  const can = state.can;
  const act = async (fn, args, said) => {
    setBusy(true);
    try { await boardCall(fn, args); toast(said); await changed(); }
    catch (e) { toast(e.message); }
    setBusy(false);
  };
  const keep = () => act('save_practice_draft', { p_behavior: b.id, p_parts: { values: form, suggested: state.draft?.suggested ?? {}, sources: state.draft?.sources ?? [] } }, 'Saved. Nothing changes until it is approved.');
  const approve = () => act('approve_practice', { p_behavior: b.id, p_parts: partsOf(form) }, 'Approved.');
  return (
    <section className="panel rvcard">
      <h2>{b.number}. {b.title}</h2>
      <p>{b.description}</p>
      {ctx.canEdit ? (
        <div className="rvpart"><span className="fl">Owner</span>
          <PersonPicker ctx={ctx} people={ownerChoices(ctx)} value={b.owner_id ?? null} placeholder="None" label="Owner"
            onChange={async (v) => { if (!v) return; try { await updateBehavior(b.id, { owner_id: v }); await changed(); } catch (e) { toast(e.message); } }} />
          {canOwn(ctx, b) && <button type="button" className="xlink" onClick={async () => { try { await boardCall('claim_behavior', { p_behavior: b.id }); } catch (e) { toast(e.message); } await changed(); }}>Own this</button>}
        </div>
      ) : <p><BehaviorOwner ctx={{ ...ctx, reload: changed }} b={b} /></p>}
      {state.approved_at && <p className="meta">✓ Approved{state.approved_by ? ` by ${state.approved_by}` : ''} on {longDate(denverDay(state.approved_at))}.</p>}
      {PRACTICE_PARTS.map((p) => (
        <div key={p.field} className="rvpart">
          {can ? (
            <label><span className="fl">{p.label}{p.list ? ', one per line' : ''}</span>
              <textarea rows={p.list ? 5 : 2} value={form[p.field]} onChange={(e) => setForm({ ...form, [p.field]: e.target.value })} />
            </label>
          ) : (
            <><span className="fl">{p.label}</span>{p.list
              && b[p.field]?.length ? <ul className="plainlist">{b[p.field].map((x) => <li key={x}>{x}</li>)}</ul>
              : <p>{(!p.list && b[p.field]) || <span className="meta">Not written yet.</span>}</p>}</>
          )}
          {can && state.draft?.suggested?.[p.field] && state.draft.suggested[p.field] !== form[p.field] && (
            <p className="meta">{coach ?? 'Miles'} suggests: {state.draft.suggested[p.field]} <button type="button" className="xlink" onClick={() => setForm({ ...form, [p.field]: state.draft.suggested[p.field] })}>Use it</button></p>
          )}
          {IDEA_PART[p.field] && rec && <PracticeList ctx={ctx} b={b} rec={rec} reload={async () => { await reloadRec(); await ctx.reload?.(); }} part={IDEA_PART[p.field]} bare />}
        </div>
      ))}
      {can && (
        <div className="btnrow">
          <button type="button" className="btn" disabled={busy} onClick={approve}>Approve</button>
          <button type="button" className="btn ghost" disabled={busy} onClick={keep}>Save for later</button>
          {coach && <button type="button" className="btn ghost" disabled={busy || drafting} onClick={onDraft}>{drafting ? 'Drafting…' : `Draft with ${coach}`}</button>}
          {state.approved_at && <button type="button" className="btn ghost" disabled={busy} onClick={() => act('reopen_practice', { p_behavior: b.id }, 'Reopened.')}>Reopen</button>}
        </div>
      )}
    </section>
  );
}

export default function PracticeScreen({ ctx, at = null, onClose, initial = null }) {
  const toast = useToast();
  const [state, setState] = useState(initial);
  const [sel, setSel] = useState(at);
  const [coach, setCoach] = useState(null);
  const [noCoach, setNoCoach] = useState(false);
  const [drafting, setDrafting] = useState({});
  const [mine, setMine] = useState(false);
  const [errors, setErrors] = useState([]);
  const load = () => boardCall('practice_state', { o: ctx.org.id }).then(setState).catch((e) => toast(e.message));
  useEffect(() => {
    load();
    getAiUsage(ctx.org.id).then((u) => { const on = u?.enabled && u.allowance > 0; setCoach(on ? u.coach_name || 'Miles' : null); setNoCoach(!on); }).catch(() => {});
  }, [ctx.org.id]);

  const all = [...ctx.behaviors, ...(ctx.draftBehaviors ?? [])].filter((b) => !b.archived && !(b.is_example && ctx.org.has_example_content))
    .sort((a, b) => a.number - b.number);
  const final = all.filter(isFinal);
  const approved = final.filter((b) => state?.[b.id]?.approved_at).length;
  const missing = final.filter((b) => state?.[b.id]?.can && statusOf(b, state[b.id]) === 'Not started');
  // Written and waiting, which this person may approve; one with a draft is opened and read instead.
  const asWritten = final.filter((b) => state?.[b.id]?.can && !state[b.id].draft && statusOf(b, state[b.id]) === 'To check');
  const approveAll = async () => {
    if (!window.confirm(`Approve ${asWritten.length} as written? Nothing in them is changed.`)) return;
    try { const n = await boardCall('approve_practice_as_written', { o: ctx.org.id }); toast(`Approved ${n}.`); }
    catch (e) { toast(e.message); }
    await load(); await ctx.reload?.();
  };
  const listed = mine ? all.filter((b) => b.owner_id === ctx.userId) : all;
  const unfinished = listed.filter(isFinal);
  const open = listed.find((b) => b.id === sel) ?? unfinished.find((b) => !state?.[b.id]?.approved_at) ?? unfinished[0];

  const draft = async (b) => {
    setDrafting((d) => ({ ...d, [b.id]: true }));
    try {
      const { card } = await draftPracticeFor(ctx.org.id, b.number);
      // Kept at once, so leaving the screen loses nothing. The behavior itself is untouched.
      await boardCall('save_practice_draft', { p_behavior: b.id, p_parts: fromCard(b, card) });
      await load();
    } catch (e) { setErrors((x) => [...new Set([...x, e.message])]); }
    setDrafting((d) => ({ ...d, [b.id]: false }));
  };
  const draftAll = async () => {
    setErrors([]);
    const queue = missing.slice();
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) await draft(queue.shift()); }));
  };
  const running = Object.values(drafting).some(Boolean);

  return (
    <div className="liveoverlay rvoverlay" role="dialog" aria-modal="true" aria-label="How to practice">
      <div className="rvpage">
        <header className="panel rvhead">
          <h1>Write how to practice each {ctx.term.one}</h1>
          <span className="meta grow">{state ? `${approved} of ${final.length} approved` : 'Opening…'}</span>
          <div className="rvacts"><button type="button" className="btn ghost small" onClick={onClose}>Leave</button></div>
        </header>
        {errors.map((e) => <p key={e} className="err" role="alert">{e}</p>)}
        {coach && missing.length > 0 && (
          <section className="panel rvcard">
            <p><b>{coach} can draft the {missing.length} not started.</b> It uses your {coach} credit. Nothing changes until a person approves each one.</p>
            <div className="btnrow"><button type="button" className="btn small" disabled={running} onClick={draftAll}>{running ? 'Drafting…' : 'Draft them all'}</button></div>
          </section>
        )}
        {asWritten.length > 0 && (
          <div className="btnrow"><button type="button" className="btn ghost small" onClick={approveAll}>Approve all {asWritten.length}</button>
            <span className="meta">Written and not yet approved. This approves them as written.</span></div>
        )}
        {noCoach && ctx.canEdit && <p className="meta">Miles drafting isn’t on for your organization or its credit is used up. You can write them yourself.</p>}
        {!all.length && <p className="meta">There is nothing to write yet.</p>}
        {state && (
          <div className="rvcols">
            <nav className="panel rvnav" aria-label={`Each ${ctx.term.one}`}>
              {(mine || all.some((b) => b.owner_id === ctx.userId)) && <label className="checkline"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /><span>Mine</span></label>}
              {listed.map((b) => (isFinal(b) ? (
                <button key={b.id} type="button" aria-current={b.id === open?.id ? 'step' : undefined} onClick={() => setSel(b.id)}>
                  <span>{b.number}. {b.title}</span><span className="meta">{drafting[b.id] ? 'Drafting…' : statusOf(b, state[b.id])}</span>
                </button>
              ) : (
                <p key={b.id} className="meta">{b.number}. {b.title}: waits for its wording. <button type="button" className="xlink" onClick={() => { onClose(); ctx.openBehavior(b.id); }}>Finish it</button></p>
              )))}
            </nav>
            <div className="rvmain">
              {open && isFinal(open) && (
                <Editor key={open.id} ctx={ctx} b={open} state={state[open.id] ?? {}} coach={coach} drafting={!!drafting[open.id]}
                  onDraft={() => { setErrors([]); draft(open); }} changed={async () => { await load(); await ctx.reload?.(); }} />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
