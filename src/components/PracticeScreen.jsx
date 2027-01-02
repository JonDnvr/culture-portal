/**
 * "Write how to practice each behavior" (R11.30): every behavior with where it stands, and one editor for the six
 * parts. Miles can draft; a draft is kept for the next editor; nothing reaches the behavior until someone approves it.
 */
import React, { useEffect, useRef, useState } from 'react';
import { boardCall, draftPracticeFor, getAiUsage, getRecord, updateBehavior } from '../lib/api.js';
import { PRACTICE_PARTS, linesOf, newOnly } from '../../supabase/functions/_shared/practice.js';
import { formOf, partsOf, fromCard, overTyped } from '../lib/practiceDraft.js';
import { MilesAsk } from './MilesAskButton.jsx';
import { PracticeList } from './Ideas.jsx';
import BehaviorOwner, { canOwn } from './BehaviorOwner.jsx';
import PersonPicker from './PersonPicker.jsx';
import { ownerChoices } from './CloseOptions.jsx';
import { longDate } from '../lib/billing.js';
import { denverDay } from '../lib/dates.js';
import { useToast, Tag } from './ui.jsx';
import { isFinal } from '../lib/ideas.js';
import { tagWord } from '../lib/drafts.js';
import SessionAdd from './SessionAdd.jsx';
import { confirmAction } from './ui.jsx';
import './review.css';

const AT_ONCE = 3;
const IDEA_PART = { coaching_tips: 'tip', teaching_points: 'point', questions: 'question' };

/** Not started, To check, or Approved. */
export function statusOf(b, state) {
  if (state?.approved_at) return 'Approved';
  const written = PRACTICE_PARTS.some((p) => (p.list ? b[p.field]?.length : String(b[p.field] ?? '').trim()));
  return state?.draft || written ? 'To check' : 'Not started';
}

const rank = (b) => (b.is_draft ? 1 : b.is_example ? 2 : 0);
// An example's sample text is not the team's writing: only what someone saved counts.
const standing = (b, s) => (b.is_example ? (s?.draft ? 'To check' : 'Not started') : statusOf(b, s));
const when = (at) => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Editor({ ctx, b, state, coach, onDraft, drafting, changed, typing, bases }) {
  const toast = useToast();
  const [form, setForm] = useState(() => ({ ...formOf(b), ...state.draft?.values }));
  const [rec, setRec] = useState(null);
  const [busy, setBusy] = useState(false);
  const reloadRec = () => getRecord('behavior', b.id).then(setRec).catch(() => setRec(null));
  useEffect(() => { reloadRec(); }, [b.id]);
  // What is in the boxes now, for a draft to be built from.
  typing.current = { id: b.id, form };
  // A new draft goes into the boxes, over nothing typed since it was made.
  // The saved writing these boxes were typed over, so nobody's newer writing is replaced without their knowing.
  const seen = useRef(state.at ?? 'none');
  const loaded = useRef(JSON.stringify(form));
  const [theirs, setTheirs] = useState(null);
  useEffect(() => {
    const values = state.draft?.values;
    if (!values) return;
    const base = bases.current[b.id];
    delete bases.current[b.id];
    const dirty = JSON.stringify(typing.current.form) !== loaded.current;
    if (!state.mine && dirty && state.at !== seen.current) { setTheirs({ by: state.by, at: state.at, draft: state.draft }); return; }
    seen.current = state.at;
    const next = base ? overTyped(typing.current.form, base, values) : { ...typing.current.form, ...values };
    if (!base) loaded.current = JSON.stringify(next);
    setForm(next);
  }, [state.at]);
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
  // False when someone else saved first: theirs is offered, and nothing of it is replaced.
  const saveWriting = async () => {
    setBusy(true);
    try {
      const r = await boardCall('save_practice_draft', { p_behavior: b.id, p_seen: seen.current, p_parts: { values: form, suggested: state.draft?.suggested ?? {}, sources: state.draft?.sources ?? [] } });
      if (r?.saved === false) { setTheirs({ by: r.by, at: r.at, draft: r.parts }); setBusy(false); return false; }
      seen.current = r?.at ?? seen.current;
      loaded.current = JSON.stringify(form);
      setTheirs(null);
    } catch (e) { toast(e.message); setBusy(false); return false; }
    setBusy(false);
    return true;
  };
  const keep = async () => { if (await saveWriting()) { toast('Saved. Nothing changes until it is approved.'); await changed(); } };
  const approve = async () => { if (await saveWriting()) await act('approve_practice', { p_behavior: b.id, p_parts: partsOf(form) }, 'Approved.'); };
  const loadTheirs = () => {
    const next = { ...formOf(b), ...theirs.draft?.values };
    seen.current = theirs.at;
    loaded.current = JSON.stringify(next);
    setForm(next);
    setTheirs(null);
  };
  return (
    <section className="panel rvcard">
      <div className="pshead">
        <h2>{b.number}. {b.title}{b.is_example && <> <Tag type="warn">{tagWord(ctx.org)}</Tag></>}{b.is_draft && <> <Tag type="warn">Not published</Tag></>}</h2>
        {can && coach && <MilesAsk label={drafting ? 'Drafting…' : `Draft with ${coach}`} disabled={busy || drafting} onClick={onDraft} />}
      </div>
      <p>{b.description}</p>
      {ctx.canEdit ? (
        <div className="rvpart"><span className="fl">Owner</span>
          <PersonPicker ctx={ctx} people={ownerChoices(ctx)} value={b.owner_id ?? null} placeholder="None" label="Owner"
            onChange={async (v) => { if (!v) return; try { await updateBehavior(b.id, { owner_id: v }); await changed(); } catch (e) { toast(e.message); } }} />
          {canOwn(ctx, b) && <button type="button" className="xlink" onClick={async () => { try { await boardCall('claim_behavior', { p_behavior: b.id }); } catch (e) { toast(e.message); } await changed(); }}>Own this</button>}
        </div>
      ) : <p><BehaviorOwner ctx={{ ...ctx, reload: changed }} b={b} /></p>}
      {state.approved_at && <p className="meta">✓ Approved{state.approved_by ? ` by ${state.approved_by}` : ''} on {longDate(denverDay(state.approved_at))}.</p>}
      {can && state.changed && <p className="notice">The wording changed after this was written. Check that it still fits.</p>}
      {theirs && (
        <div className="notice" role="alert">
          <p>{theirs.by ?? 'Someone'} saved this one on {when(theirs.at)}, after you opened it. Yours isn’t saved.</p>
          <div className="btnrow">
            <button type="button" className="btn small" onClick={loadTheirs}>Load theirs</button>
            <button type="button" className="btn ghost small" onClick={() => { seen.current = theirs.at; setTheirs(null); }}>Keep mine in the boxes</button>
          </div>
        </div>
      )}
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
          {IDEA_PART[p.field] && isFinal(b) && rec && <PracticeList ctx={ctx} b={b} rec={rec} reload={async () => { await reloadRec(); await ctx.reload?.(); }} part={IDEA_PART[p.field]} bare />}
        </div>
      ))}
      {can && (
        <div className="btnrow">
          {isFinal(b) ? <button type="button" className="btn" disabled={busy} onClick={approve}>Approve</button>
            : <span className="meta">You can approve this once its wording is final.</span>}
          <button type="button" className="btn ghost" disabled={busy} onClick={keep}>Save for later</button>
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
  const typing = useRef(null);
  const bases = useRef({});
  const load = () => boardCall('practice_state', { o: ctx.org.id }).then(setState).catch((e) => toast(e.message));
  useEffect(() => {
    load();
    getAiUsage(ctx.org.id).then((u) => { const on = u?.enabled && u.allowance > 0; setCoach(on ? u.coach_name || 'Miles' : null); setNoCoach(!on); }).catch(() => {});
  }, [ctx.org.id]);

  // The organization's own first, then unpublished ones, then examples. Before the wording is final, leaders and up.
  const all = [...ctx.behaviors, ...(ctx.draftBehaviors ?? [])].filter((b) => !b.archived && (isFinal(b) || ctx.canLead))
    .sort((a, b) => rank(a) - rank(b) || a.number - b.number);
  const final = all.filter(isFinal);
  const approved = final.filter((b) => state?.[b.id]?.approved_at).length;
  // Drafting them all doesn't spend Miles credit on examples.
  const missing = all.filter((b) => !b.is_example && state?.[b.id]?.can && statusOf(b, state[b.id]) === 'Not started');
  // Written and waiting, which this person may approve; one with a draft is opened and read instead.
  const asWritten = final.filter((b) => state?.[b.id]?.can && !state[b.id].draft && statusOf(b, state[b.id]) === 'To check');
  const approveAll = async () => {
    if (!window.confirm(`Approve ${asWritten.length} as written? Nothing in them is changed.`)) return;
    try { const n = await boardCall('approve_practice_as_written', { o: ctx.org.id }); toast(`Approved ${n}.`); }
    catch (e) { toast(e.message); }
    await load(); await ctx.reload?.();
  };
  const listed = mine ? all.filter((b) => b.owner_id === ctx.userId) : all;
  const open = listed.find((b) => b.id === sel) ?? listed.find((b) => isFinal(b) && !state?.[b.id]?.approved_at) ?? listed[0];

  const draft = async (b) => {
    setDrafting((d) => ({ ...d, [b.id]: true }));
    try {
      const { card } = await draftPracticeFor(ctx.org.id, b.number);
      // Built from what is in the boxes, if it is open, and kept at once, so leaving the screen loses nothing. The
      // behavior itself is untouched.
      const was = state?.[b.id]?.draft;
      const base = typing.current?.id === b.id ? typing.current.form : { ...formOf(b), ...was?.values };
      bases.current[b.id] = base;
      const next = fromCard(b, card, base);
      const r = await boardCall('save_practice_draft', { p_behavior: b.id, p_seen: state?.[b.id]?.at ?? 'none', p_parts: { ...next, suggested: { ...was?.suggested, ...next.suggested } } });
      if (r?.saved === false) setErrors((x) => [...new Set([...x, `${r.by ?? 'Someone'} saved ${b.number}. ${b.title} while ${coach} was drafting it, so the draft wasn't kept.`])]);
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
  // Finishing needs Build your culture, which keeps the record of it.
  const hasBuild = (ctx.systems ?? []).some((x) => x.seeded_from === 'build_culture');
  const session = () => boardCall('howto_session', { o: ctx.org.id });
  const [finishing, setFinishing] = useState(false);
  const finish = async () => {
    const left = final.filter((b) => !state?.[b.id]?.approved_at);
    if (left.length && !(await confirmAction({ title: `${left.length} not approved. Finish anyway?`,
      body: `${left.map((b) => `${b.number}. ${b.title}`).join('; ')}. You can open this again and approve them.`, action: 'Finish', danger: false }))) return;
    setFinishing(true);
    try {
      const id = await boardCall('finish_howto', { o: ctx.org.id });
      await ctx.reload?.();
      onClose();
      ctx.openRecord('iteration', id);
    } catch (e) { toast(e.message); setFinishing(false); }
  };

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
            <div className="btnrow"><MilesAsk label={running ? 'Drafting…' : 'Draft them all'} disabled={running} onClick={draftAll} /></div>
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
              {listed.map((b) => (
                <button key={b.id} type="button" aria-current={b.id === open?.id ? 'step' : undefined} onClick={() => setSel(b.id)}>
                  <span>{b.number}. {b.title}{!isFinal(b) && <> <Tag type="warn">{b.is_draft ? 'Not published' : tagWord(ctx.org)}</Tag></>}</span>
                  <span className="meta">{drafting[b.id] ? 'Drafting…' : standing(b, state[b.id])}</span>
                </button>
              ))}
            </nav>
            <div className="rvmain">
              {open && (
                <Editor key={open.id} ctx={ctx} b={open} state={state[open.id] ?? {}} coach={coach} drafting={!!drafting[open.id]} typing={typing} bases={bases}
                  onDraft={() => { setErrors([]); draft(open); }} changed={async () => { await load(); await ctx.reload?.(); }} />
              )}
            </div>
          </div>
        )}
        {hasBuild && state && <SessionAdd ctx={ctx} session={session} />}
        {hasBuild && ctx.canEdit && state && final.length > 0 && (
          <div className="btnrow"><button type="button" className="btn" disabled={finishing} onClick={finish}>{finishing ? 'Working…' : 'Finish'}</button>
            <span className="meta">Finishing marks this step done and keeps a recap.</span></div>
        )}
      </div>
    </div>
  );
}
