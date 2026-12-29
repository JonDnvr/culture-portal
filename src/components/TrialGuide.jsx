/**
 * The champion's first 30 days (R11.16, R11.23, R11.24): steps by week, in any order, with the next one marked by the
 * same rule the notice bar uses. × closes it for good. Build your culture's own page (BuildProgram) draws its steps the
 * same way, for a round anyone leading can run again.
 */
import React, { useEffect, useState } from 'react';
import { dismissNotice, isDismissed, cultureProgram, startCultureRound, listMyTeamChecks, seedSystem } from '../lib/api.js';
import { lowestCs, ritualsFor, checkLinks } from '../lib/teamChecks.js';
import { stepList, stepsDone, nextStep, optionalStep } from '../../supabase/functions/_shared/trialTips.js';
import { LAUNCH_NOTE } from '../lib/off.js';
import { CS } from '../checks/cultureQuestions.js';
import { lowestOf } from './teamCheckParts.jsx';
import { longDate } from '../lib/billing.js';
import { useToast, confirmAction } from './ui.jsx';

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
              {s.act}
            </div>
            {s.more}
          </li>
        ))}
      </ol>
    </React.Fragment>
  ));
}

const Progress = ({ done, of }) => (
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
  const shown = !!f?.guide;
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
  const steps = {
    gather: { note: gatherNote, act: button('Open Gather', go.gather) },
    survey: { act: take },
    refine: {
      note: f.drafts ? `${f.drafts} ${f.drafts === 1 ? `${term.one} is` : `${term.many} are`} still a draft.` : null,
      act: f.drafts ? button('See the drafts', go.behaviors) : button('Open Refine', go.refine)
    },
    practice: {
      act: button('Practice', go.practice),
      more: help && (
        <p className="meta trialmore">Your team rated {help.name} lowest in how you live it. Rituals that help:{' '}
          {help.rituals.map((r, i) => <React.Fragment key={r.id}>{i > 0 && ', '}<button type="button" className="xlink" onClick={() => openRecord('ritual', r.id)}>{r.name}</button></React.Fragment>)}
        </p>
      )
    },
    input: { act: button('Open Refine', go.refine) },
    launch: f.launch_held
      ? { note: `Optional for now. ${LAUNCH_NOTE}`, act: button('See the plans', () => goto('admin', { tab: 'billing' })) }
      : { act: button('Open Launch', go.launch) },
    recognize: { act: button('Recognize someone', go.recognize) },
    decide: { note: 'Pick a plan. Launch your culture is included with any annual plan, or with Complete.', act: button('Plan and billing', () => goto('admin', { tab: 'billing' })) }
  };
  const done = stepsDone(f);
  const next = nextStep(f);
  const rows = stepList(term.many).map(([key, text, week]) => ({
    key, text, week, done: done[key], next: key === next, optional: optionalStep(f, key),
    note: done[key] ? null : steps[key].note, act: done[key] ? null : steps[key].act, more: done[key] ? null : steps[key].more
  }));
  const counted = rows.filter((r) => !r.optional);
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

const ROUND = [
  ['survey', 'Take the survey', 1], ['gather', 'Run Gather', 1],
  ['refine', 'Run Refine', 2], ['input', "Get the team's input", 2],
  ['launch', 'Launch your culture', 3],
  ['practice', 'First practice', 4], ['recognize', 'Recognize someone', 4]
];

/** Build your culture as a system: where the current round stands, and (for whoever leads) the way on for each step. */
export function BuildProgram({ ctx, system }) {
  const { org, openRecord, openBehavior, goto, canLead, canEdit, term } = ctx;
  const [f, setF] = useState(null);
  const [surveys, setSurveys] = useState([]);
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState(0);
  const toast = useToast();
  useEffect(() => {
    let live = true;
    cultureProgram(org.id).then((r) => live && setF(r)).catch((e) => toast(e.message));
    listMyTeamChecks(org.id).then((r) => live && setSurveys(r ?? [])).catch(() => {});
    return () => { live = false; };
  }, [org.id, turn]);
  if (!f) return <p className="meta">Loading…</p>;
  if (f.on_home) return <p>Your steps are on Home, in your 30-day guide. <button type="button" className="xlink" onClick={() => goto('home')}>Go to Home</button></p>;
  // Not on their plan: what was built is here to read.
  const off = !f.allowed || !!ctx.viewOnly?.('system', system.id);
  const button = (label, onClick) => <button type="button" className="btn ghost small" disabled={busy} onClick={onClick}>{label}</button>;
  const run = async (work, said) => {
    setBusy(true);
    try { await work(); if (said) toast(said); setTurn((n) => n + 1); ctx.reload?.(); }
    catch (e) { toast(e.message); }
    setBusy(false);
  };
  // A session of the program: open it, or bring it back where it was deleted.
  const session = (key, label) => {
    const s = (ctx.systems ?? []).find((x) => x.seeded_from === key);
    return s ? button(`Open ${label}`, () => openRecord('system', s.id))
      : button(`Add ${label}`, () => run(() => seedSystem(org.id, key === 'culture_launch' ? key : 'build_culture'), `${label} is on Systems.`));
  };
  const links = checkLinks(surveys);
  const acts = {
    survey: links.href ? <a className="btn ghost small" href={links.href}>Take the survey</a>
      : <span className="btnrow">{links.teams.map((t) => <a key={t.href} className="btn ghost small" href={t.href}>Take the survey: {t.team}</a>)}</span>,
    gather: session('culture_gather', 'Gather'),
    refine: session('culture_refine', 'Refine'),
    input: f.input_ritual ? button('Open it', () => openRecord('ritual', f.input_ritual)) : null,
    launch: f.launch_held ? (canEdit ? button('See the plans', () => goto('admin', { tab: 'billing' })) : null) : session('culture_launch', 'Launch'),
    practice: f.behavior ? button('Practice', () => openBehavior(f.behavior)) : button(`Write a ${term.one}`, () => goto('clarity')),
    recognize: button('Recognize someone', () => window.dispatchEvent(new CustomEvent('cp-recognize', { detail: {} })))
  };
  const optional = (key) => optionalStep(f, key);
  const next = ROUND.map(([k]) => k).find((k) => !f[k] && !optional(k));
  const rows = ROUND.map(([key, text, week]) => ({
    key, text, week, done: !!f[key], next: key === next, optional: optional(key),
    note: key === 'launch' && optional(key) ? `${LAUNCH_NOTE} Practice can go ahead without it.` : null,
    act: canLead && !off ? acts[key] : null
  }));
  const counted = rows.filter((r) => !r.optional);
  const again = async () => {
    if (!(await confirmAction({ title: 'Start a new round?', body: 'The steps start over. Nothing is deleted.', action: 'Start a new round', danger: false }))) return;
    run(() => startCultureRound(org.id), 'A new round has started.');
  };
  return (
    <div className="trialguide program">
      {off && (
        <p className="meta">Off. {LAUNCH_NOTE} Nothing was deleted.{canLead && <> <button type="button" className="xlink" onClick={() => ctx.openOff('build')}>See the plans</button></>}</p>
      )}
      {f.since && <p className="meta">Round {f.round}, started {longDate(String(f.since).slice(0, 10))}.</p>}
      <Progress done={counted.filter((r) => r.done).length} of={counted.length} />
      <WeekSteps steps={rows} />
      {canLead && !off && <div className="btnrow">{button('Start a new round', again)}</div>}
    </div>
  );
}
