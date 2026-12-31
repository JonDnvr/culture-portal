import React, { useEffect, useRef, useState } from 'react';
import { addProposal, voteProposal, withdrawProposal, chooseProposal, sendDecided, adoptProposal, adoptRitualProposal, adoptPracticeProposal, adoptValueProposal, decideSummary, saveItem, proposalConcerns, answerConcerns, recordMiles, declineProposal } from '../lib/api.js';
import { MilesSaw, TurnDown } from './MilesSaw.jsx';
import { offerNext } from './NextStep.jsx';
import { CloseOptions, closeOptionsError } from './CloseOptions.jsx';
import { labelsFor } from '../lib/itemCore.js';
import { isDraftText } from '../lib/drafts.js';
import { Tag, useToast } from './ui.jsx';
import { viaWord, canProposeOn, AnsweredConcerns } from './Activity.jsx';
import { RoundStrip } from './Round.jsx';
import { AskForm } from './AskForm.jsx';
import { Icon } from './icons.jsx';
import { fmtDay, fmtDayTime } from '../lib/dates.js';

/**
 * Proposals on an issue (R10.7 phase 2). Anyone can propose, any time. Votes are
 * Support or Concern. Counts stay hidden until you vote (the owner always sees
 * them), and who voted which way is never shown. The owner chooses one: that
 * makes the Decision, an optional commitment, and solves the issue.
 */

/**
 * Choosing a proposal answers its concerns (R11.3): each one in the person's
 * words, never with their name, and a short answer that goes to everyone asked
 * with the decision. Nothing shows when nobody raised one.
 */
function Concerns({ p, choosing, setChoosing }) {
  const { concerns, silent, answers = {} } = choosing;
  useEffect(() => {
    let live = true;
    const put = (patch) => live && setChoosing((c) => (c && c.id === p.id ? { ...c, ...patch } : c));
    proposalConcerns(p.id).then((r) => put({ concerns: r?.concerns ?? [], silent: r?.silent ?? 0, answers: Object.fromEntries((r?.concerns ?? []).map((x) => [x.id, x.answer ?? ''])) }))
      .catch(() => put({ concerns: null }));
    return () => { live = false; };
  }, [p.id]);
  if (!concerns?.length && !silent) return null;
  const n = (concerns ?? []).length;
  return (
    <div className="concernbox">
      {n > 0 && <div className="hlabel">Answer the {n === 1 ? 'concern' : `${n} concerns`} before you choose</div>}
      {(concerns ?? []).map((c) => (
        <div key={c.id} className="concernrow">
          <blockquote>{c.need}</blockquote>
          <textarea rows={2} value={answers[c.id] ?? ''} aria-label={`Your answer to: ${c.need}`} placeholder="Your answer, in a sentence"
            onChange={(e) => { const v = e.target.value; setChoosing((x) => ({ ...x, answers: { ...x.answers, [c.id]: v } })); }} />
        </div>
      ))}
      {silent > 0 && <p className="meta">{silent} {n ? 'more ' : ''}{silent === 1 ? 'person has a concern and didn\u2019t' : 'people have a concern and didn\u2019t'} say what it is.</p>}
      {n > 0 && <p className="meta">Everyone asked gets the {n === 1 ? 'concern and your answer' : 'concerns and your answers'} with the decision. No names are shown.</p>}
    </div>
  );
}

/** Saves the answers just before choosing. Says what is missing, or '' once they are in. */
async function answerFirst(p, choosing) {
  const list = choosing.concerns;
  if (list === undefined) return 'One moment, still checking for concerns.';
  if (list?.some((c) => !String(choosing.answers?.[c.id] ?? '').trim())) return `Answer the ${list.length === 1 ? 'concern' : 'concerns'} first. A sentence is enough.`;
  if (list?.length) await answerConcerns(p.id, choosing.answers);
  return '';
}

const openItem = (id) => window.dispatchEvent(new CustomEvent('cp-item', { detail: { id } }));

/** `bare`: the caller shows the ways to add one, so the box doesn't repeat them (an issue's five steps). */
export function Proposals({ ctx, rec, reload: reloadThread, onChosen = null, bare = false }) {
  // The counts too: the Name page's notices are built from them.
  const reload = () => { reloadThread(); ctx.refreshCounts?.(); };
  const toast = useToast();
  const [concern, setConcern] = useState(null);
  const [choosing, setChoosing] = useState(null);
  const [past, setPast] = useState(false);
  // What Miles saw, and which were turned down (R11.11).
  const [miles, setMiles] = useState({});
  const [down, setDown] = useState(null);
  useEffect(() => {
    let live = true;
    if ((rec.proposals ?? []).length) recordMiles(rec.kind, rec.id).then((m) => live && setMiles(m ?? {})).catch(() => {});
    return () => { live = false; };
  }, [rec]);
  const nameOf = (p) => (p.from_review ? `From the Culture review, ${fmtDay(p.at)}` : p.user_id === null ? 'Miles' : p.name);
  const isB = rec.kind === 'behavior';
  const isR = rec.kind === 'ritual';
  // Systems and rhythms: the adopted words wait, and someone makes the change with Edit.
  const isP = rec.kind === 'system' || rec.kind === 'rhythm';
  // A value: adopting applies the settled name and description at once.
  const isV = rec.kind === 'value';
  const adopts = isB || isR || isP || isV;
  const tm = rec.kind === 'theme' || rec.kind === 'measure';
  const ik = tm ? (labelsFor(ctx.org)[rec.kind]?.one ?? rec.kind).toLowerCase() : (ctx.items ?? []).find((x) => x.id === rec.id)?.kind;
  // Goals, rocks, themes and measures are taken on with an action item; only an issue gets a decision.
  const forced = tm || ik === 'goal' || ik === 'rock';
  const canAct = isB || isR || isV ? !!ctx.canEdit : !!rec.can_choose;
  const issue = (ctx.items ?? []).find((x) => x.id === rec.id);
  const bnum = (ctx.behaviors ?? []).find((b) => b.id === rec.id)?.number;
  const behaviorNums = (issue?.behavior_ids ?? []).map((id) => (ctx.behaviors ?? []).find((b) => b.id === id)?.number).filter((n) => n != null);
  const value = isV ? (ctx.values ?? []).find((v) => v.id === rec.id) : null;
  const startChoose = (p) => (isV ? (p.type === 'new_value'
    // A name on the first line, then what it means; one line is both, for the admin to settle.
    ? { id: p.id, comment: '', name: String(p.body).split('\n')[0].slice(0, 60), description: String(p.body).split('\n').slice(1).join(' ').trim() || p.body }
    : { id: p.id, comment: '', name: value?.name ?? rec.title ?? '', description: p.body }) : isP ? { id: p.id, comment: '', body: p.body } : isR ? { id: p.id, comment: '', cadence: '', practice: p.user_id === null ? p.body : '', description: '' }
    : isB ? { id: p.id, comment: '', title: p.type === 'new_behavior' ? String(p.body).split('\n')[0].slice(0, 80) : '', body: p.body, award: p.user_id !== null }
      : { id: p.id, comment: '', b: [], d: { on: !forced, title: p.short }, a: { on: true, title: p.short, owner: p.user_id ?? ctx.userId, due: issue?.due_on ?? '' } });
  useEffect(() => {
    const on = (ev) => {
      if (ev.detail?.recId !== rec.id) return;
      const p = (rec.proposals ?? []).find((x) => x.id === ev.detail.proposalId);
      if (!p) return;
      setChoosing(startChoose(p));
      setTimeout(() => document.getElementById(`proposal-${p.id}`)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 50);
    };
    window.addEventListener('cp-choose', on);
    return () => window.removeEventListener('cp-choose', on);
  });
  // Ask for proposals and the lightbulb do the same thing (R11.3): with nothing open yet, the form that asks
  // people; once people are asked, a box to add your own proposal.
  const [composing, setComposing] = useState(null);
  const [asking, setAsking] = useState(false);
  const [ptext, setPtext] = useState('');
  const [pbusy, setPbusy] = useState(false);
  const pbox = useRef(null);
  const canPropose = canProposeOn(ctx, rec);
  const proposeAs = adopts ? 'change' : 'solution';
  // Everyone asked hears what was adopted, when adopting closed a round.
  const tellAsked = (res) => (res?.run_id ? sendDecided(res.run_id).catch(() => null) : null);
  const show = (as = null) => {
    if (!canPropose || rec.draft) return;
    if (rec.round || as) { setAsking(false); setComposing(as ?? proposeAs); } else { setComposing(null); setAsking(true); }
    setTimeout(() => {
      const el = document.getElementById(`proposals-${rec.id}`);
      el?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      (pbox.current ?? el?.querySelector('[contenteditable]'))?.focus({ preventScroll: true });
    }, 60);
  };
  useEffect(() => {
    const on = (ev) => { if (ev.detail?.kind === rec.kind && ev.detail?.id === rec.id) show(ev.detail.as ?? null); };
    window.addEventListener('cp-propose-open', on);
    return () => window.removeEventListener('cp-propose-open', on);
  });
  async function propose() {
    if (!ptext.trim()) return;
    setPbusy(true);
    try { await addProposal(ctx.org.id, rec.kind, rec.id, ptext, composing ?? proposeAs); setPtext(''); setComposing(null); reload(); }
    catch (e) { toast(e.message); }
    setPbusy(false);
  }
  const list = (rec.proposals ?? []).filter((p) => p.state !== 'withdrawn' || p.user_id === ctx.userId);
  const live = list.filter((p) => p.state === 'open');
  // Closed proposals live in Activity, in line with comments and history; the box is for open ones.
  if (!rec.round && !live.length && !composing && !asking) return null;
  // A chosen or adopted proposal pins first; only Not chosen and Withdrawn sit behind the toggle.
  const chosen = list.find((p) => p.state === 'chosen');
  const closed = list.filter((p) => p.state !== 'open' && p.state !== 'chosen');
  const topSupport = Math.max(0, ...live.map((p) => p.totals?.support ?? 0));

  const write = () => { window.dispatchEvent(new CustomEvent('cp-decide-write', { detail: { runId: rec.round.id, itemId: rec.id } })); onChosen?.(); };
  async function vote(p, v, text = null) {
    try { await voteProposal(p.id, p.mine === v ? null : v, text); setConcern(null); reload(); } catch (e) { toast(e.message); }
  }
  async function withdraw(p) {
    if (!window.confirm('Withdraw this proposal? Its words go back into Activity as your comment.')) return;
    try { await withdrawProposal(p.id); reload(); } catch (e) { toast(e.message); }
  }

  async function turnDown() {
    try { await declineProposal(down.id, down.reason); setDown(null); toast('Turned down.'); reload(); await ctx.refreshActivity?.(); } catch (e) { toast(e.message); }
  }

  const card = (p) => {
    const t = p.totals;
    const isOpen = p.state === 'open';
    return (
      <fieldset key={p.id} className={`plainset threadprop ${p.state}`} id={`proposal-${p.id}`} disabled={!!ctx.viewOnly?.(rec.kind, rec.id)}>
        <div className="threadvotes">
          <button type="button" className="threadvote" aria-pressed={p.mine === 'support'} disabled={!isOpen} onClick={() => vote(p, 'support')} title="Support this proposal" aria-label="Support this proposal">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
            {t ? <b>{t.support}</b> : <span>Support</span>}
          </button>
        </div>
        <div className="threadpropbody">
          <div className="meta threadpropmeta">
            <b>{nameOf(p) ?? 'Someone'}</b>{p.from_review ? '' : ` · ${fmtDayTime(p.at)}`}{p.via === 'coach' ? ' · drafted with Miles' : p.via !== 'portal' && viaWord(p.via) ? ` · ${viaWord(p.via)}` : ''}
            {(isR || isP) && <Tag type="plain">Change</Tag>}
            {isV && <Tag type="plain">{p.type === 'new_value' ? 'New value' : 'Change'}</Tag>}
            {isB && <Tag type="plain">{p.type === 'new_behavior' ? 'New behavior' : 'Change'}</Tag>}
            {p.state === 'chosen' && <Tag type="ritual">{adopts ? 'Adopted' : 'Chosen'}</Tag>}
            {p.state === 'not_chosen' && <Tag type="plain">{miles[p.id]?.declined ? 'Turned down' : 'Not chosen'}</Tag>}
            {p.state === 'withdrawn' && <Tag type="plain">Withdrawn</Tag>}
            {isOpen && t && t.teams >= 2 && <Tag type="ritual">Broad support</Tag>}
          </div>
          {p.user_id === null && !p.from_review && <div><b>{p.short}</b></div>}
          <div className="shellcommentbody">{p.body}</div>
          <MilesSaw seen={miles[p.id]?.seen} />
          {miles[p.id]?.reason && <div className="meta">Why not: {miles[p.id].reason}</div>}
          {p.result_kind === 'value' && p.result_id && (ctx.values ?? []).some((v) => v.id === p.result_id) && (
            <button type="button" className="xlink" onClick={() => ctx.openRecord('value', p.result_id)}>Open the new value</button>
          )}
          {t && (t.support + t.concern > 0) && (
            <div className="threadsplit" aria-hidden="true"><i style={{ width: `${(100 * t.support) / (t.support + t.concern)}%` }} /><s style={{ width: `${(100 * t.concern) / (t.support + t.concern)}%` }} /></div>
          )}
          {t && <div className="meta">{t.support} support · {t.concern} {t.concern === 1 ? 'concern' : 'concerns'}</div>}
          {isOpen && !t && <div className="meta">Vote to see where it stands.</div>}
          {p.state === 'chosen' && p.chosen_comment && <div className="meta">Why: {p.chosen_comment}</div>}
          {p.state === 'chosen' && <AnsweredConcerns id={p.id} />}
          {concern?.id === p.id && (
            <div className="threadreply">
              <textarea rows={2} autoFocus value={concern.text} onChange={(e) => setConcern({ ...concern, text: e.target.value })} aria-label="What would change your mind?" placeholder="What would change your mind? (optional)" />
              <p className="meta">Whoever chooses sees your words, not your name, and answers them with the decision.</p>
              <div className="btnrow">
                <button className="btn small" onClick={() => vote(p, 'concern', concern.text)}>Raise the concern</button>
                <button className="btn ghost small" onClick={() => setConcern(null)}>Cancel</button>
              </div>
            </div>
          )}
          {p.mine === 'concern' && p.change_mind && concern?.id !== p.id && <div className="meta">Your concern: {p.change_mind}</div>}
          {isOpen && (
            <div className="threadrow">
              <button type="button" className="threadib" aria-pressed={p.mine === 'concern'}
                onClick={() => (p.mine === 'concern' ? vote(p, 'concern') : setConcern({ id: p.id, text: p.change_mind ?? '' }))} title="Raise a concern">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                {p.mine === 'concern' ? 'Your concern' : 'Concern'}
              </button>
              {canAct && <button type="button" className="btn small" onClick={() => setChoosing(choosing?.id === p.id ? null : startChoose(p))}>{isB ? 'Edit and adopt' : adopts ? 'Adopt' : 'Choose'}</button>}
              {adopts && ctx.canEdit && <button type="button" className="threadib" onClick={() => { setChoosing(null); setDown(down?.id === p.id ? null : { id: p.id, reason: '' }); }}>Turn down</button>}
              {p.user_id === ctx.userId && <button type="button" className="threadib" onClick={() => withdraw(p)}><Icon name="trash" size={15} />Withdraw</button>}
            </div>
          )}
          {isOpen && down?.id === p.id && <TurnDown id={p.id} person={p.user_id !== null} value={down.reason} onChange={(reason) => setDown({ ...down, reason })} onConfirm={turnDown} onCancel={() => setDown(null)} />}
          {choosing?.id === p.id && (isV ? valueForm(p) : isP ? practiceForm(p) : isR ? ritualForm(p) : isB ? adoptForm(p) : chooseForm(p))}
        </div>
      </fieldset>
    );
  };

  // The comment and the buttons every adopt form ends with.
  const commentBox = (id) => (
    <>
      <label className="fl" htmlFor={id}>A comment, optional</label>
      <textarea id={id} rows={2} value={choosing.comment} onChange={(e) => setChoosing({ ...choosing, comment: e.target.value })} placeholder="Everyone following hears what was adopted, with this." />
    </>
  );
  const adoptButtons = (go) => (
    <div className="btnrow">
      <button className="btn small" onClick={go}>Adopt it</button>
      <button className="btn ghost small" onClick={() => setChoosing(null)}>Cancel</button>
    </div>
  );

  function ritualForm(p) {
    const set = (patch) => setChoosing({ ...choosing, ...patch });
    async function go() {
      if (!choosing.cadence.trim() && !choosing.practice.trim() && !choosing.description.trim()) return toast('Say what changes: the cadence, the practice, or the description.');
      try {
        const miss = await answerFirst(p, choosing);
        if (miss) return toast(miss);
        await tellAsked(await adoptRitualProposal(p.id, choosing));
        toast('Adopted. It waits for you to publish.');
        setChoosing(null); reload(); await ctx.reload?.();
      } catch (e) { toast(e.message); }
    }
    return (
      <div className="threadchoose">
        <Concerns p={p} choosing={choosing} setChoosing={setChoosing} />
        <p className="meta">What the ritual becomes. Leave a field empty to keep it as it is.</p>
        <label className="fl" htmlFor={`rc-${p.id}`}>Cadence</label>
        <input id={`rc-${p.id}`} type="text" className="field" value={choosing.cadence} onChange={(e) => set({ cadence: e.target.value })} placeholder="For example, weekly" />
        <label className="fl" htmlFor={`rp-${p.id}`}>The practice</label>
        <textarea id={`rp-${p.id}`} rows={3} value={choosing.practice} onChange={(e) => set({ practice: e.target.value })} placeholder={p.body} />
        <label className="fl" htmlFor={`rd-${p.id}`}>Description</label>
        <textarea id={`rd-${p.id}`} rows={2} value={choosing.description} onChange={(e) => set({ description: e.target.value })} />
        {commentBox(`rm-${p.id}`)}
        <p className="meta">This makes a draft change. Nobody sees it until you publish it.</p>
        {adoptButtons(go)}
      </div>
    );
  }

  function practiceForm(p) {
    const set = (patch) => setChoosing({ ...choosing, ...patch });
    async function go() {
      if (!choosing.body.trim()) return toast('Say what changes.');
      try {
        const miss = await answerFirst(p, choosing);
        if (miss) return toast(miss);
        await tellAsked(await adoptPracticeProposal(p.id, choosing));
        toast('Adopted. It waits at the top of this page until the change is made.');
        setChoosing(null); reload(); await ctx.refreshActivity?.();
      } catch (e) { toast(e.message); }
    }
    return (
      <div className="threadchoose">
        <Concerns p={p} choosing={choosing} setChoosing={setChoosing} />
        <label className="fl" htmlFor={`pb-${p.id}`}>What changes</label>
        <textarea id={`pb-${p.id}`} rows={3} value={choosing.body} onChange={(e) => set({ body: e.target.value })} />
        {commentBox(`pm-${p.id}`)}
        <p className="meta">The {rec.kind} stays as it is until you make the change with Edit.</p>
        {adoptButtons(go)}
      </div>
    );
  }

  function valueForm(p) {
    const set = (patch) => setChoosing({ ...choosing, ...patch });
    const isNew = p.type === 'new_value';
    const draft = !isNew && isDraftText(ctx.org, value)
      && (choosing.name.trim() !== value.name || choosing.description.trim() !== (value.description ?? ''));
    async function go() {
      if (!choosing.name.trim()) return toast('Give the value a name.');
      try {
        const miss = await answerFirst(p, choosing);
        if (miss) return toast(miss);
        await tellAsked(await adoptValueProposal(p.id, { ...choosing, keepDraftId: draft && choosing.keep ? rec.id : null }));
        toast(isNew ? 'Adopted. The new value is on Home.' : 'Adopted. The value reads this way now.');
        setChoosing(null); await ctx.reload?.(); reload();
      } catch (e) { toast(e.message); }
    }
    return (
      <div className="threadchoose">
        <Concerns p={p} choosing={choosing} setChoosing={setChoosing} />
        <label className="fl" htmlFor={`vn-${p.id}`}>Name</label>
        <input id={`vn-${p.id}`} type="text" className="field" value={choosing.name} onChange={(e) => set({ name: e.target.value })} />
        <label className="fl" htmlFor={`vd-${p.id}`}>What it means here</label>
        <textarea id={`vd-${p.id}`} rows={3} value={choosing.description} onChange={(e) => set({ description: e.target.value })} />
        {commentBox(`vm-${p.id}`)}
        {draft && <label className="checkline"><input type="checkbox" checked={!!choosing.keep} onChange={(e) => set({ keep: e.target.checked })} /><span>Keep as draft</span></label>}
        <p className="meta">{!isNew ? 'This applies at once. The old wording stays in the history.'
          : ctx.org.has_example_content ? 'This adds a new value at once.' : 'This adds a new value at once, as a draft. This one stays as it is.'}</p>
        {adoptButtons(go)}
      </div>
    );
  }

  function adoptForm(p) {
    const set = (patch) => setChoosing({ ...choosing, ...patch });
    const isNew = p.type === 'new_behavior';
    async function go() {
      if (isNew && !choosing.title.trim()) return toast('Give the new behavior a title.');
      try {
        const miss = await answerFirst(p, choosing);
        if (miss) return toast(miss);
        const res = await adoptProposal(p.id, { title: isNew ? choosing.title : null, body: choosing.body, comment: choosing.comment, award: choosing.award && p.user_id !== ctx.userId });
        await tellAsked(res);
        toast(res?.awarded ? 'Adopted. They get the Proposal Adopted award. It waits for you to publish.' : 'Adopted. It waits for you to publish.');
        setChoosing(null);
        reload();
        await ctx.reload?.();
      } catch (e) { toast(e.message); }
    }
    return (
      <div className="threadchoose">
        <Concerns p={p} choosing={choosing} setChoosing={setChoosing} />
        {isNew && (<><label className="fl" htmlFor={`bt-${p.id}`}>Title of the new {ctx.term?.one ?? 'behavior'}</label>
          <input id={`bt-${p.id}`} type="text" className="field" value={choosing.title} onChange={(e) => set({ title: e.target.value })} /></>)}
        <label className="fl" htmlFor={`bb-${p.id}`}>{isNew ? 'Description' : 'The new wording'}</label>
        <textarea id={`bb-${p.id}`} rows={3} value={choosing.body} onChange={(e) => set({ body: e.target.value })} />
        {commentBox(`bc-${p.id}`)}
        {p.user_id !== null && p.user_id !== ctx.userId && (
          <label className="checkoption"><input type="checkbox" checked={choosing.award} onChange={(e) => set({ award: e.target.checked })} /><span>Give {p.name ?? 'them'} the Proposal Adopted award</span></label>
        )}
        <p className="meta">{isNew ? 'This makes a new behavior under the same values, not published yet.' : 'This makes a change to this behavior, not published yet.'} Nobody sees it until you publish it.</p>
        {p.user_id !== null && <p className="meta">{isNew
          ? `Once it's published, ${p.name ?? 'they'} is Fully Fluent on it: an adopted proposal counts like a story.`
          : `${p.name ?? 'They'} becomes Fully Fluent on ${bnum != null ? String(bnum).padStart(2, '0') : 'it'}: an adopted proposal counts like a story.`}</p>}
        {adoptButtons(go)}
      </div>
    );
  }

  function chooseForm(p) {
    return <ChooseForm ctx={ctx} rec={rec} p={p} choosing={choosing} setChoosing={setChoosing} forced={forced} ik={ik}
      top={(p.totals?.support ?? 0) >= topSupport} behaviorNums={behaviorNums} reload={reload} onChosen={onChosen} />;
  }

  return (
    <section className="shellpart threadprops" id={`proposals-${rec.id}`}>
      <div className="threadboxhead">
        <span className="threadboxic"><Icon name="bulb" /></span>
        <h4 className="recaphead">{asking && !rec.round ? 'Ask for proposals' : <>Proposals <span className="meta">{list.filter((p) => p.state !== 'withdrawn').length}</span></>}</h4>
        <span className="meta threadboxnote">{!list.length ? '' : chosen ? (adopts ? 'Adopted' : 'Closed · decided') : live.some((p) => p.totals) ? 'Most supported first' : 'Counts show after you vote'}</span>
      </div>
      <RoundStrip ctx={ctx} rec={rec} />
      {asking && !rec.round && <AskForm ctx={ctx} rec={rec} onCancel={() => setAsking(false)} onDone={() => { setAsking(false); reload(); }} />}
      {rec.round && rec.can_choose && !tm && !adopts && (
        <p className="meta threadwrite">None of these fits? <button type="button" className="btn ghost small" onClick={write}>Write the decision yourself</button> Same form, with a comment, without a proposal. It closes the round too.</p>
      )}
      {chosen && !adopts && (
        <div className="threaddecided" role="status">
          <b>Decided:</b> {chosen.short}
          {chosen.result_id && <> · <button type="button" className="xlink" onClick={() => openItem(chosen.result_id)}>Open the Decision</button></>}
        </div>
      )}
      {list.filter((p) => p.state === 'chosen').map(card)}
      {live.map(card)}
      {closed.length > 0 && (
        <>
          <button type="button" className="xlink" aria-expanded={past} onClick={() => setPast(!past)}>{past ? 'Hide proposals not chosen ▴' : `Show ${closed.length} not chosen or withdrawn ▾`}</button>
          {past && closed.map(card)}
        </>
      )}
      {isB && list.some((p) => p.state === 'open') && <p className="meta">The next review brings in any still open.</p>}
      {canPropose && (composing ? (
        <div className="threadcompose proposecompose">
          {composing === 'new_behavior' && <label className="fl">Propose a new {ctx.term?.one ?? 'behavior'}</label>}
          {composing === 'new_value' && <label className="fl">Propose a new value</label>}
          <textarea ref={pbox} rows={1} value={ptext} onChange={(e) => setPtext(e.target.value)} aria-label="Your proposal"
            placeholder={isB ? (composing === 'new_behavior' ? 'Describe the new behavior' : 'How would you say it?') : isV ? (composing === 'new_value' ? 'Name it on the first line, then say what it means' : 'How should it read instead?') : isR || isP ? 'What should change: when, how often, or how it runs?' : 'How could this be solved?'}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) propose(); if (e.key === 'Escape') setComposing(null); }} />
          <div className="threadtools">
            <span className="meta">People can support it or raise a concern. Everyone following hears.</span>
            <button type="button" className="btn ghost small" onClick={() => { setComposing(null); setPtext(''); }}>Cancel</button>
            <button type="button" className="btn small threadpost" disabled={pbusy || !ptext.trim()} onClick={propose}>{pbusy ? 'Posting…' : isB && composing !== 'new_behavior' ? 'Propose it' : 'Propose'}</button>
          </div>
        </div>
      ) : !asking && !bare && (
        <button type="button" className="capadd" onClick={() => show()}>{rec.round ? '+ Propose' : 'Ask for proposals'}</button>
      ))}
    </section>
  );
}

/** Choosing a proposal: the same two prompts as closing an issue, plus why and what it creates. */
function ChooseForm({ ctx, rec, p, choosing, setChoosing, forced, ik, top, behaviorNums, reload, onChosen }) {
  const toast = useToast();
  const labels = labelsFor(ctx.org);
  const [summary, setSummary] = useState(rec.round ? undefined : null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!rec.round?.id) return undefined;
    let live = true;
    decideSummary(rec.round.id).then((r) => live && setSummary(r?.summary ?? null)).catch(() => live && setSummary(null));
    return () => { live = false; };
  }, [rec.round?.id]);
  const set = (patch) => setChoosing({ ...choosing, ...patch });
  const asked = rec.round?.invited?.length ?? 0;
  const owner = (ctx.people ?? []).find((x) => x.user_id === choosing.a.owner)?.display_name ?? p.name ?? 'them';
  const dw = labels.decision.one;
  const cw = labels.commitment.one.toLowerCase();
  async function go() {
    if (!top && !choosing.comment.trim()) return toast('Say why you chose this one: it is not the most supported.');
    const miss = closeOptionsError(ctx, choosing.d, choosing.a);
    if (miss) return toast(miss);
    if (forced && !choosing.a.on) return toast(`Add the ${cw} to take this on.`);
    setBusy(true);
    try {
      const wait = await answerFirst(p, choosing);
      if (wait) { toast(wait); setBusy(false); return; }
      const res = await chooseProposal(p.id, {
        comment: choosing.comment, decisionTitle: forced ? null : choosing.d.title,
        commitTitle: choosing.a.on ? choosing.a.title : null, commitOwner: choosing.a.on ? choosing.a.owner ?? '00000000-0000-0000-0000-000000000000' : null, commitDue: choosing.a.on ? choosing.a.due : null
      });
      // Everyone asked hears what was chosen, with the comment.
      if (res?.run_id) await sendDecided(res.run_id, choosing.comment).catch(() => null);
      // The behaviors used while solving it go on what was just made: they count as practiced.
      if ((choosing.b ?? []).length) {
        const made = [res?.decision_id, res?.commitment_id].filter(Boolean);
        await Promise.all(made.map((id) => saveItem(ctx.org.id, { id, behavior_ids: choosing.b })));
      }
      const kept = { ...(choosing.d.check ? { check_on: choosing.d.check } : {}), ...((choosing.d.values ?? []).length ? { value_ids: choosing.d.values } : {}) };
      if (!forced && res?.decision_id && Object.keys(kept).length) await saveItem(ctx.org.id, { id: res.decision_id, ...kept }).catch((e) => toast(`Its values and the date to check it weren't saved: ${e.message}`));
      toast(forced ? 'Taken on.' : `Chosen. The ${dw} is added.`);
      // The person whose proposal it was, and whoever takes it on, are worth a thank-you.
      const about = (ctx.items ?? []).find((x) => x.id === rec.id);
      if (about?.kind === 'issue') offerNext({ item: { ...about, state: 'solved' }, chosen: true, people: [p.user_id] });
      await ctx.refreshItems?.();
      reload();
      onChosen?.();
    } catch (e) { toast(e.message); setBusy(false); }
  }
  return (
    <div className="threadchoose">
      <div className="hlabel">{forced ? 'Take this on' : 'Make this the decision'}</div>
      {rec.round && (
        <div className="decidesum">
          <img className="milesmark" src="/miles.webp" alt="" />
          <span>{summary === undefined ? 'Miles is reading the thread…' : summary ?? 'No summary: Miles has nothing to read yet, or is not available.'}</span>
        </div>
      )}
      <Concerns p={p} choosing={choosing} setChoosing={setChoosing} />
      <CloseOptions ctx={ctx} d={choosing.d} setD={(d) => set({ d })} a={choosing.a} setA={(a) => set({ a })} lockDecision={!forced} noDecision={forced} idPrefix={`ch-${p.id}`} b={choosing.b} setB={(b) => set({ b })} />
      <label className="fl" htmlFor={`why-${p.id}`}>{top ? 'A comment, optional' : 'Why this one? Required: it is not the most supported'}</label>
      <textarea id={`why-${p.id}`} rows={2} value={choosing.comment} onChange={(e) => set({ comment: e.target.value })} placeholder="Everyone following hears what was chosen, with this." />
      {forced
        ? <p className="meta">This adds {choosing.a.on ? `${aWord(cw)} for ${owner}${choosing.a.due ? ` due ${fmtDay(choosing.a.due)}` : ''}` : 'nothing yet'}, under this {ik}.</p>
        : (
          <p className="meta"><b>This creates</b> {aWord(dw.toLowerCase())} that solves this issue and marks it Solved{choosing.a.on ? `, and ${aWord(cw)} for ${owner}${choosing.a.due ? ` due ${fmtDay(choosing.a.due)}` : ''}` : ''}.
            {rec.round ? ` It closes the round, keeps the other proposals as Not chosen, and tells the ${asked} ${asked === 1 ? 'person' : 'people'} asked.` : ' The other proposals become Not chosen.'}
            {behaviorNums.length > 0 && ` The ${dw} keeps the issue’s ${behaviorNums.length === 1 ? 'behavior' : 'behaviors'}, ${behaviorNums.map((n) => String(n).padStart(2, '0')).join(', ')}, so it counts toward Practiced.`}</p>
        )}
      <div className="btnrow">
        <button className="btn small" onClick={go} disabled={busy}>{forced ? 'Take it on' : 'Add and close it'}</button>
        <button className="btn ghost small" onClick={() => setChoosing(null)}>Not yet</button>
      </div>
    </div>
  );
}

const aWord = (w) => `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}`;
