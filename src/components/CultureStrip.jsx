/**
 * Where the culture work stands (R11.27): the strip on Name and the champion's card on Home. Both read the same list
 * as Build your culture's page, so they never disagree. Only people who can act on it see them.
 */
import React, { useEffect, useState } from 'react';
import { cultureProgram, boardCall, finishDrafts, inviteIdeas, dismissNotice } from '../lib/api.js';
import { draftCounts } from '../lib/drafts.js';
import { useToast, confirmAction } from './ui.jsx';
import { roundOf, reviewStanding, Progress } from './TrialGuide.jsx';
import { openReview, openHowto } from './reviewEvent.js';

/** Where the round and the review stand. `turn` re-reads after something changes. */
export function useStanding(ctx) {
  const [s, setS] = useState(null);
  const [turn, setTurn] = useState(0);
  const acts = !!(ctx.canLead || ctx.canEdit);
  useEffect(() => {
    let live = true;
    if (acts && !ctx.pending) {
      Promise.all([boardCall('review_status', { o: ctx.org.id }), cultureProgram(ctx.org.id)])
        .then(([review, f]) => live && setS({ review, f })).catch(() => live && setS(null));
    }
    return () => { live = false; };
  }, [ctx.org.id, acts, turn, ctx.pending, ctx.behaviors, ctx.values, ctx.activity?.iterations?.length]);
  return [acts ? s : null, () => setTurn((n) => n + 1)];
}

/** "15 behaviors and 4 values are in draft." */
function draftLine(ctx) {
  if (ctx.org.has_example_content) return null;
  const all = draftCounts(ctx.behaviors, ctx.values);
  const b = all.behaviors + (ctx.draftBehaviors ?? []).length;
  const bits = [b && `${b} ${b === 1 ? ctx.term.one : ctx.term.many}`, all.values && `${all.values} ${all.values === 1 ? 'value' : 'values'}`].filter(Boolean);
  return bits.length ? `${bits.join(' and ')} ${b + all.values === 1 ? 'is' : 'are'} in draft.` : null;
}

/** The button for one step. */
function stepButton(ctx, f, key) {
  const system = (k) => (ctx.systems ?? []).find((x) => x.seeded_from === k);
  const open = (k) => (system(k) ? () => ctx.openRecord('system', system(k).id) : () => ctx.goto('cadence'));
  if (key === 'review') return ['Set up the review', () => openReview('setup')];
  if (key === 'settle') return [null, null];
  if (key === 'howto') return ['Write them', () => openHowto()];
  if (key === 'gather') return ['Run Gather', open('culture_gather')];
  if (key === 'refine') return ['Run Refine', open('culture_refine')];
  if (key === 'launch') return ['Run Launch', open('culture_launch')];
  return ['Practice', f.behavior ? () => ctx.openBehavior(f.behavior) : () => ctx.goto('clarity')];
}

const seeAll = (ctx) => {
  const s = (ctx.systems ?? []).find((x) => x.seeded_from === 'build_culture');
  return s ? () => ctx.openRecord('system', s.id) : () => ctx.goto('cadence');
};

/** Today's step without a review: the Draft tag comes off everything at once. */
function FinishWithout({ ctx }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    if (!(await confirmAction({ title: 'Finish without a review?', body: `${draftLine(ctx)} The Draft tag comes off all of them at once. The wording stays as it is.`, action: 'Finish drafts', danger: false }))) return;
    setBusy(true);
    try {
      await finishDrafts(ctx.org.id);
      if (ctx.behaviors.length && await confirmAction({ title: 'Invite everyone to add ideas?', body: 'Each person gets an invitation to add ideas.', action: 'Invite them', danger: false })) {
        const n = await inviteIdeas(ctx.org.id);
        toast(n ? `Drafts finished. ${n} ${n === 1 ? 'person is' : 'people are'} invited to add ideas.` : 'Drafts finished. Nobody new to invite.');
      } else toast('Drafts finished.');
      await ctx.reload();
    } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return <button type="button" className="btn ghost small" disabled={busy} onClick={finish}>Finish without a review</button>;
}

const Btn = ({ label, onClick, ghost }) => <button type="button" className={ghost ? 'btn ghost small' : 'btn small'} onClick={onClick}>{label}</button>;

/** The round as it stands for this person, or null. */
const roundNow = (ctx, s) => (s.review.under_way && s.f.allowed ? roundOf(s.f, ctx.term, s.review) : null);

/** Beside "+ Behavior": open a review, wherever the strip doesn't already offer one. */
export function ReviewOurs({ ctx, standing: [s] }) {
  if (!s || !s.review.can_open || s.review.open || s.review.due || (s.review.settle && s.review.can_settle) || roundNow(ctx, s)?.next?.key === 'review') return null;
  return <button type="button" className="btn ghost small" onClick={() => openReview('setup')}>Review our culture</button>;
}

/** Name: one strip with the next step, or the review that is open or waiting; then the yearly notice. */
export function NameStrip({ ctx, standing: [s, again] }) {
  const toast = useToast();
  if (!s) return null;
  const { review, f } = s;
  const drafts = draftLine(ctx);
  const next = roundNow(ctx, s)?.next;
  const waiting = reviewStanding(ctx, review);
  const without = ctx.canEdit && drafts && !review.open && <FinishWithout ctx={ctx} />;
  // Every notice here is named, then said.
  const title = <b>Build Your Culture </b>;
  let strip = null;
  if ((next?.key === 'review' || next?.key === 'settle') && waiting) {
    strip = <><span className="grow">{title}Next: {next.text}. {waiting.note}.</span>{waiting.label && <Btn label={waiting.label} onClick={waiting.go} />}<Btn ghost label="See all steps" onClick={seeAll(ctx)} />{without}</>;
  } else if (review.open) {
    strip = <><span className="grow">{title}The Culture review is open. {waiting.note}.</span><Btn label={waiting.label} onClick={waiting.go} /></>;
  } else if (review.settle && review.can_settle) {
    strip = <><span className="grow">{title}The Culture review is ready to settle.</span><Btn label={waiting.label} onClick={waiting.go} />{without}</>;
  } else if (next) {
    const [label, go] = stepButton(ctx, f, next.key);
    strip = <><span className="grow">{title}Next: {next.text}{drafts ? `. ${drafts}` : ''}</span>{label && <Btn label={label} onClick={go} />}<Btn ghost label="See all steps" onClick={seeAll(ctx)} />{without}</>;
  } else if (drafts) {
    strip = <><span className="grow">{title}{drafts}</span>{without}</>;
  }
  return (
    <>
      {strip && <div className="goldbanner culturestrip" role="status">{strip}</div>}
      {review.due && (
        <div className="goldbanner culturestrip" role="status">
          <span className="grow">{title}It’s been a year since your last review. See what still fits, and what’s missing. Start whenever it suits you.</span>
          <Btn label="Start a review" onClick={() => openReview('setup')} />
          <Btn ghost label="Remind me next month" onClick={() => dismissNotice(`reviewdue:${ctx.org.id}`).then(again).catch((e) => toast(e.message))} />
        </div>
      )}
    </>
  );
}

/** Home: the champion's card while a round is under way. Never beside the 30-day guide. */
export function RoundCard({ ctx }) {
  const [s] = useStanding(ctx);
  if (!s || s.f.on_home || !s.f.allowed || !s.review.under_way) return null;
  const { f, review } = s;
  const round = roundOf(f, ctx.term, review);
  if (!round.next) return null;
  const drafts = draftLine(ctx);
  const waiting = ['review', 'settle'].includes(round.next.key) ? reviewStanding(ctx, review) : null;
  const [label, go] = waiting ? [waiting.label, waiting.go] : stepButton(ctx, f, round.next.key);
  return (
    <section className="panel trialguide" aria-label="Build your culture">
      <h2>Build your culture</h2>
      <Progress done={round.done} of={round.of} />
      <p><b>Next: {round.next.text}.</b> {waiting ? `${waiting.note}.` : drafts}</p>
      <div className="btnrow">{label && <Btn label={label} onClick={go} />}<Btn ghost label="See all steps" onClick={seeAll(ctx)} /></div>
    </section>
  );
}
