/**
 * The champion's first 30 days (R11.16, R11.23, R11.24): steps by week, in any order, with the next one marked by the
 * same rule the notice bar uses. × closes it for good. Build your culture's own page (BuildProgram) draws its steps the
 * same way, for a round anyone leading can run again.
 */
import React, { useEffect, useState } from 'react';
import { dismissNotice, isDismissed, cultureProgram, setCultureStep, boardCall, listMyTeamChecks, seedSystem } from '../lib/api.js';
import { openReview, openHowto } from './reviewEvent.js';
import SituationsEdit from './SituationsEdit.jsx';
import { MilesAsk } from './MilesAskButton.jsx';
import { startBuildDraft } from '../lib/buildDraft.js';
import { lowestCs, ritualsFor, checkLinks } from '../lib/teamChecks.js';
import { stepList, stepsDone, nextStep, optionalStep, guidePassed, passedSteps } from '../../supabase/functions/_shared/trialTips.js';
import { LAUNCH_NOTE } from '../lib/off.js';
import { CS } from '../checks/cultureQuestions.js';
import { lowestOf } from './teamCheckParts.jsx';
import { longDate } from '../lib/billing.js';
import { denverDay } from '../lib/dates.js';
import { useToast } from './ui.jsx';

/** Steps under their weeks: done, next, or still to do. An optional one says so and is never next. */
function WeekSteps({ steps }) {
  const weeks = [...new Set(steps.map((s) => s.week))];
  return weeks.map((w) => (
    <React.Fragment key={w}>
      <h3 className="trialweek">Week {w}</h3>
      <ol>
        {steps.filter((s) => s.week === w).map((s) => (
          <li key={s.key} className={s.next ? 'next' : undefined} aria-current={s.next ? 'step' : undefined}>
            <div className="trialstep">
              <span className={s.done ? 'done' : undefined}><span aria-hidden="true">{s.done ? '✓' : '○'}</span><span className="srword">{s.done ? 'Done:' : 'To do:'}</span> {s.text}
                {s.next && <b className="trialnext">Next</b>}
                {s.optional && <span className="meta"> (optional)</span>}
                {s.note && <span className="meta trialnote">{s.note}</span>}
              </span>
              {s.next ? <span className="stepnext">{s.act}</span> : s.act}
            </div>
            {s.more}
          </li>
        ))}
      </ol>
    </React.Fragment>
  ));
}

/** What Launch still lacks: written and not yet approved, and not written at all. */
export function practiceWaiting({ total, approved, to_check: check = 0 }) {
  const none = total - approved - check;
  return [check > 0 && `${check} ${check === 1 ? 'has' : 'have'} practice content to check.`,
    none > 0 && `${none} of ${total} ${none === 1 ? 'doesn’t' : 'don’t'} have practice content yet.`].filter(Boolean).join(' ');
}

export const Progress = ({ done, of }) => (
  <>
    <p className="trialcount">{done} of {of} steps done</p>
    <div className="trialbar" role="progressbar" aria-label="Steps done" aria-valuemin={0} aria-valuemax={of} aria-valuenow={done}><span style={{ width: `${(done / of) * 100}%` }} /></div>
  </>
);

export default function TrialGuide({ ctx, tips }) {
  const { org, goto, openRecord, term } = ctx;
  const { facts: f, survey, go, links } = tips;
  const [model, setModel] = useState(false);    // "Meet the model", until they close it
  const toast = useToast();
  const [review, setReview] = useState(null);
  const shown = !!f?.guide;
  useEffect(() => {
    let live = true;
    if (shown) boardCall('review_status', { o: org.id }).then((r) => live && setReview(r)).catch(() => {});
    return () => { live = false; };
  }, [org.id, shown]);
  useEffect(() => {
    let live = true;
    if (shown) isDismissed(`model:${org.id}`).then((seen) => live && setModel(!seen)).catch(() => {});
    return () => { live = false; };
  }, [org.id, shown]);
  if (!shown) return null;
  const closeModel = () => { setModel(false); dismissNotice(`model:${org.id}`).catch((e) => toast(e.message)); };
  const low = lowestCs(survey?.result);
  const help = ritualsFor(survey?.result, ctx.rituals);
  const button = (label, onClick) => <button type="button" className="btn ghost small" onClick={onClick}>{label}</button>;
  // My team's open survey, or else the private one; with several, one link for each team.
  const take = links.href
    ? <a className="btn ghost small" href={links.href}>Take the survey</a>
    : <span className="btnrow">{links.teams.map((t) => <a key={t.href} className="btn ghost small" href={t.href}>Take the survey: {t.team}</a>)}</span>;
  const gatherNote = low.length
    ? `They rated these two lowest: ${low.map((c) => c.name).join(' and ')}.`
    : survey ? `They rated these lowest: ${lowestOf(survey.result).map((x) => x.t).join(', ')}.` : null;
  const done = stepsDone(f);
  const passed = guidePassed(f);
  // Every step keeps a button: run it again, or run one that was passed over.
  const again = (key, words) => (done[key] ? 'Run it again' : passed.includes(key) ? 'Run it' : words);
  const standing = reviewStanding(ctx, review);
  const steps = {
    gather: { note: gatherNote, act: button(again('gather', 'Open Gather'), go.gather) },
    survey: { act: take },
    refine: {
      note: f.drafts ? `${f.drafts} ${f.drafts === 1 ? `${term.one} is` : `${term.many} are`} still a draft.` : null,
      act: f.drafts && !done.refine ? button('See the drafts', go.behaviors) : button(again('refine', 'Open Refine'), go.refine)
    },
    practice: {
      act: button('Practice', go.practice),
      more: help && (
        <p className="meta trialmore">Your team rated {help.name} lowest in how you live it. Rituals that help:{' '}
          {help.rituals.map((r, i) => <React.Fragment key={r.id}>{i > 0 && ', '}<button type="button" className="xlink" onClick={() => openRecord('ritual', r.id)}>{r.name}</button></React.Fragment>)}
        </p>
      )
    },
    input: { act: standing && (review?.open || !done.input) ? (standing.label ? button(standing.label, standing.go) : null) : button(done.input ? 'Review again' : 'Set up the review', () => openReview('setup')) },
    settle: { act: review?.settle && review.can_settle ? button('Settle the review', () => openReview('settle', review.settle.id)) : null },
    howto: {
      note: f.howto?.total > 0 ? `${f.howto.approved} of ${f.howto.total} approved.` : null,
      act: button(done.howto ? 'Open it' : 'Write them', () => openHowto())
    },
    launch: f.launch_held
      ? { note: `Optional for now. ${LAUNCH_NOTE}`, act: button('See the plans', () => goto('admin', { tab: 'billing' })) }
      : { act: button(again('launch', 'Open Launch'), go.launch), more: <div className="trialmore"><SituationsEdit ctx={ctx} /></div> },
    decide: { note: 'Pick a plan. Launch your culture is included with any annual plan, or with Complete.', act: button('Plan and billing', () => goto('admin', { tab: 'billing' })) }
  };
  const next = nextStep(f);
  const rows = stepList(term.many, term.one).map(([key, text, week]) => ({
    key, text, week, done: done[key], next: key === next, optional: optionalStep(f, key), skipped: passed.includes(key),
    note: done[key] ? null : passed.includes(key) && !(key === 'howto' && f.howto?.approved > 0) ? 'Skipped' : steps[key].note, act: steps[key].act, more: done[key] ? null : steps[key].more
  }));
  const counted = rows.filter((r) => !r.optional && !r.skipped);
  return (
    <section className="panel trialguide" aria-label="Build your culture in 30 days">
      <div className="trialhead">
        <div>
          <h2>Build your culture in 30 days</h2>
          <p className="meta">Week {Math.min(4, Math.ceil(f.day / 7))}. Day {f.day} of 30, through {longDate(f.ends)}.</p>
        </div>
        <button type="button" className="dismissx" aria-label="Close the 30-day guide, and don't show it again" title="Don't show this again" onClick={tips.closeGuide}>×</button>
      </div>
      <Progress done={counted.filter((r) => r.done).length} of={counted.length} />
      {model && !f.surveyed && (
        <div className="trialmodel" role="group" aria-label="Meet the model">
          <h3>Meet the model</h3>
          <p>An inspirational culture combines heart and head.</p>
          <div className="trialmodelcols">
            {[['Heart: how it feels to be on this team', true], ['Head: how the team gets things done', false]].map(([title, heart]) => (
              <div key={title}>
                <h4>{title}</h4>
                <ul>{CS.filter((c) => c.heart === heart).map((c) => <li key={c.key}><b>{c.name}</b> {c.ask}</li>)}</ul>
              </div>
            ))}
          </div>
          <p>PACT (People first, Accountability, Coaching, Transparency) is how you keep it going day to day.</p>
          <div className="btnrow">{button('Got it', closeModel)}</div>
        </div>
      )}
      <WeekSteps steps={rows} />
      {org.has_example_content && <p className="meta">Anything tagged Example is ours, to show how it looks. It doesn't count here and isn't your team's result.</p>}
      {!f.off && <button type="button" className="linkbtn trialoff" onClick={tips.turnOff}>Turn off trial tips</button>}
    </section>
  );
}

/** The steps every organization has, in order (R11.27, R11.30). The survey is never counted. */
export const buildSteps = (term) => [
  ['survey', 'Take the Team Culture Survey'], ['gather', 'Gather culture ideas'], ['refine', `Refine values and ${term.many}`],
  ['review', 'Review culture as a team'], ['settle', 'Settle the review'], ['howto', `Write how to practice each ${term.one}`], ['launch', 'Launch your culture'], ['practice', `Practice first ${term.one}`]
];

/** How a step was done, in a line. */
function howDone(s) {
  const when = s.at ? `Run ${longDate(denverDay(s.at))}` : 'Run';
  const all = s.note ? `${s.note}` : null;
  if (s.how === 'document') return all ? `${all} from your document, all in draft.` : 'From your document.';
  if (s.how === 'miles') return all ? `Miles drafted ${all} for you to edit.` : 'Miles asked about your team.';
  if (s.how === 'imported') return all ? `Imported for you: ${all}, all in draft.` : 'Imported for you.';
  if (s.how === 'run') return Number(s.people) > 0 ? `${when} with ${s.people} ${Number(s.people) === 1 ? 'person' : 'people'}.` : `${when}.`;
  return null;
}

/**
 * Where the current round stands: the next step still to do that counts. Used by the list, Name's strip, and Home's
 * card, so they never disagree.
 */
export function roundOf(f, term, review = null) {
  const rows = buildSteps(term).map(([key, text]) => {
    if (key === 'survey') return { key, text, done: !!f.survey, optional: true };
    const s = f.steps?.[key] ?? {};
    return { key, text, done: !!s.done || !!s.before, before: !s.done && !!s.before, optional: !!s.optional, how: s };
  });
  // An open review stays the next step until it closes; then settling it does, until it is finished.
  const at = (key) => rows.some((r) => r.key === key && !r.done);
  const waiting = review?.open && at('review') ? 'review' : review?.settle && at('settle') ? 'settle' : null;
  const passed = passedSteps(f.steps ?? {});
  rows.forEach((r) => { r.skipped = passed.includes(r.key) && r.key !== waiting; });
  const counted = rows.filter((r) => r.key !== 'survey' && !r.optional && !r.skipped);
  const next = waiting ?? counted.find((r) => !r.done)?.key ?? null;
  return { rows: rows.map((r) => ({ ...r, next: r.key === next })), done: counted.filter((r) => r.done).length, of: counted.length, next: rows.find((r) => r.key === next) ?? null };
}

/** Where an open or waiting review stands, and its button (null for someone who can't settle it). */
export function reviewStanding(ctx, review) {
  if (review?.open) {
    const until = review.open.until ? `Open until ${new Date(review.open.until).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}` : 'Open now';
    return { note: `${until}, ${review.open.responded} of ${review.open.invited} responded`, label: 'Open the review', go: () => ctx.openLive(review.open.id) };
  }
  if (review?.settle) return { note: 'Ready to settle', label: review.can_settle ? 'Settle the review' : null, go: () => openReview('settle', review.settle.id) };
  return null;
}

const NOTES = {
  survey: 'A score now gives you something to compare with next year.',
  gather: 'Ask your team what they see and want. About 1 hour 45 minutes together.',
  refine: 'Turn it into values and behaviors. About 1 hour 50 minutes together.',
  review: 'Everyone marks each one and adds what’s missing, on their own time.',
  settle: 'Decide what the review changes. Leave and come back until you finish.',
  howto: 'Fill in how to live each one. Miles can draft them; a person approves each.',
  launch: 'One session to read them together and start one, once the drafts are final.',
  practice: 'Use a session you already run.'
};

/** Build your culture as a system: where the current round stands, and (for whoever leads) the way on for each step. */
export function BuildProgram({ ctx, system }) {
  const { org, openRecord, openBehavior, goto, canLead, canEdit, term } = ctx;
  const [f, setF] = useState(null);
  const [surveys, setSurveys] = useState([]);
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState(0);
  const toast = useToast();
  useEffect(() => {
    let live = true;
    cultureProgram(org.id).then((r) => live && setF(r)).catch((e) => toast(e.message));
    listMyTeamChecks(org.id).then((r) => live && setSurveys(r ?? [])).catch(() => {});
    boardCall('review_status', { o: org.id }).then((r) => live && setReview(r)).catch(() => {});
    return () => { live = false; };
  }, [org.id, turn, ctx.behaviors.length]);
  if (!f) return <p className="meta">Loading…</p>;
  if (f.on_home) return <p>Your steps are on Home, in your 30-day guide. <button type="button" className="xlink" onClick={() => goto('home')}>Go to Home</button></p>;
  // Not on their plan: what was built is here to read.
  const off = !f.allowed || !!ctx.viewOnly?.('system', system.id);
  const marker = canEdit || !!ctx.isSuper;
  const button = (label, onClick, kind = 'btn ghost small') => <button type="button" className={kind} disabled={busy} onClick={onClick}>{label}</button>;
  const standing = reviewStanding(ctx, review);
  const run = async (work, said) => {
    setBusy(true);
    try { await work(); if (said) toast(said); setTurn((n) => n + 1); ctx.reload?.(); }
    catch (e) { toast(e.message); }
    setBusy(false);
  };
  // A session of the program: open it, or bring it back where it was deleted.
  const session = (key, label, words = `Run ${label}`) => {
    const s = (ctx.systems ?? []).find((x) => x.seeded_from === key);
    return s ? button(words, () => openRecord('system', s.id))
      : button(`Add ${label}`, () => run(() => seedSystem(org.id, key === 'culture_launch' ? key : 'build_culture'), `${label} is on Systems.`));
  };
  const links = checkLinks(surveys);
  // Every step has a button, in any order: its action, or running it (again).
  const act = (r) => {
    const words = r.done ? 'Run it again' : r.skipped ? 'Run it' : undefined;
    if (r.key === 'survey') {
      return links.href ? <a className="btn ghost small" href={links.href}>Take the survey</a>
        : <span className="btnrow">{links.teams.map((t) => <a key={t.href} className="btn ghost small" href={t.href}>Take the survey: {t.team}</a>)}</span>;
    }
    if (r.key === 'gather') return session('culture_gather', 'Gather', words);
    if (r.key === 'refine') return session('culture_refine', 'Refine', words);
    if (r.key === 'review') return standing && (review?.open || !r.done) ? (standing.label ? button(standing.label, standing.go) : null) : button(r.done ? 'Review again' : 'Set up the review', () => openReview('setup'));
    if (r.key === 'settle') return review?.settle && review.can_settle ? button('Settle the review', () => openReview('settle', review.settle.id)) : null;
    if (r.key === 'howto') return button(r.done ? 'Open it' : 'Write them', () => openHowto());
    if (r.key === 'launch') return f.launch_held ? (canEdit ? button('See the plans', () => goto('admin', { tab: 'billing' })) : null) : session('culture_launch', 'Launch', words);
    return f.behavior ? button('Practice', () => openBehavior(f.behavior)) : button(`Write a ${term.one}`, () => goto('clarity'));
  };
  const round = roundOf(f, term, review);
  const note = (r) => {
    if (r.key === 'survey') return r.done ? (f.survey_people > 0 ? `Taken by ${f.survey_people} ${f.survey_people === 1 ? 'person' : 'people'}.` : 'Taken.') : NOTES.survey;
    if (r.key === 'review' && review?.open && !r.done) return standing.note;
    if (r.key === 'settle' && review?.settle && !r.done) return 'Ready to settle';
    if (r.before) return 'Done before';
    if (r.key === 'howto' && r.how?.total > 0 && !r.how.finished && (!r.skipped || r.how.approved > 0)) return `${r.how.approved} of ${r.how.total} approved.`;
    if (r.skipped) return 'Skipped';
    if (r.done) return howDone(r.how ?? {});
    if (r.key === 'launch' && f.launch_held) return `${LAUNCH_NOTE} Practice can go ahead without it.`;
    return NOTES[r.key].replace('behaviors', term.many);
  };
  const otherWay = (r) => canEdit && r.next && ['gather', 'refine'].includes(r.key) && (
    <div className="otherway">
      <span className="meta">Or fill it in another way</span>
      <span className="btnrow">
        {button('Use our own document', () => window.dispatchEvent(new CustomEvent('cp-source', { detail: { build: true } })))}
        {ctx.openMilesAsk && <MilesAsk label="Draft with Miles" onClick={() => { startBuildDraft(org.id); ctx.openMilesAsk(`Draft our values and ${term.many}. Ask me about our team first.`); }} />}
      </span>
      <span className="meta">{r.key === 'gather' ? 'Either one checks off Gather and Refine, and leaves you with drafts to review.' : 'Miles can also write from the ideas on your Gather board.'} Both use your Miles credit.</span>
    </div>
  );
  return (
    <div className="trialguide program">
      {off && (
        <p className="meta">Off. {LAUNCH_NOTE} Nothing was deleted.{canLead && <> <button type="button" className="xlink" onClick={() => ctx.openOff('build')}>See the plans</button></>}</p>
      )}
      {f.since && <p className="meta">Round {f.round}, started {longDate(denverDay(f.since))}.</p>}
      <Progress done={round.done} of={round.of} />
      <ol>
        {round.rows.map((r) => (
          <li key={r.key} className={r.next ? 'next' : undefined} aria-current={r.next ? 'step' : undefined}>
            <div className="trialstep">
              <span className={r.done ? 'done' : undefined}><span aria-hidden="true">{r.done ? '✓' : '○'}</span><span className="srword">{r.done ? 'Done:' : 'To do:'}</span> {r.text}
                {r.next && <b className="trialnext">Next</b>}
                {r.optional && <span className="meta"> (Optional)</span>}
                <span className="meta trialnote">{note(r)}</span>
                {r.key === 'launch' && !r.done && f.steps?.howto?.total > f.steps.howto.approved && (
                  <span className="meta trialnote">{practiceWaiting(f.steps.howto)} <button type="button" className="xlink" onClick={() => openHowto()}>{f.steps.howto.to_check ? 'Check them' : 'Write them'}</button></span>
                )}
              </span>
              {canLead && !off && (
                <span className="btnrow">
                  {r.next ? <span className="stepnext">{act(r)}</span> : act(r)}
                  {marker && ['gather', 'refine'].includes(r.key) && !r.done && button('Mark imported', () => run(() => setCultureStep(org.id, r.key, 'imported'), 'Marked as imported.'), 'xlink')}
                </span>
              )}
            </div>
            {!off && otherWay(r)}
            {!off && r.key === 'launch' && !f.launch_held && <div className="trialmore"><SituationsEdit ctx={ctx} /></div>}
          </li>
        ))}
      </ol>
    </div>
  );
}
