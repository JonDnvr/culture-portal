/**
 * The champion's first 30 days (R11.16). trial_state works out each step from
 * what has been done; this only shows it. × closes it for good.
 */
import React, { useEffect, useState } from 'react';
import { trialState, dismissNotice, claimTeamChecks, listTeamChecks } from '../lib/api.js';
import { latestResults } from '../lib/teamChecks.js';
import { lowestOf } from './teamCheckParts.jsx';
import { longDate } from '../lib/billing.js';
import { useToast } from './ui.jsx';

export default function TrialGuide({ ctx }) {
  const { org, goto, openRecord, openBehavior, term } = ctx;
  const [g, setG] = useState(null);
  const [survey, setSurvey] = useState(null);   // the newest shared team result
  const toast = useToast();
  useEffect(() => {
    let live = true;
    trialState(org.id).then(async (x) => {
      if (!live) return;
      setG(x?.guide ?? null);
      if (!x?.guide) return;
      // A survey run before this portal existed joins it here.
      await claimTeamChecks(org.id).catch(() => {});
      const latest = latestResults(await listTeamChecks(org.id)).map((t) => t.r).sort((a, b) => String(b.on).localeCompare(String(a.on)))[0];
      if (live) setSurvey(latest ?? null);
    }).catch(() => {});
    return () => { live = false; };
  }, [org.id]);
  if (!g) return null;
  const system = (key, fallback) => {
    const s = (ctx.systems ?? []).find((x) => x.seeded_from === key);
    return s ? openRecord('system', s.id) : goto(fallback);
  };
  const close = () => { setG(null); dismissNotice(`trialguide:${org.id}`).catch((e) => toast(e.message)); };
  const go = (label, onClick) => <button type="button" className="btn ghost small" onClick={onClick}>{label}</button>;
  const weeks = [
    { title: 'Team check and Gather', steps: [
      { done: g.check || !!survey, text: 'Take the Team Culture Check, and invite your team to take it', act: <a className="btn ghost small" href="/checks">Open the check</a> },
      { done: g.gather, text: survey
        ? `Run Gather with your team. Talk about what they rated lowest: ${lowestOf(survey.result).map((x) => x.t).join(', ')}`
        : 'Run Gather with your team: what people see and want', act: go('Open Gather', () => system('culture_gather', 'cadence')) }] },
    { title: `Refine into values and ${term.many}`, steps: [
      { done: g.refine, text: g.drafts
        ? `${g.drafts} ${g.drafts === 1 ? `${term.one} is` : `${term.many} are`} still a draft. Publish to show on Home and the handout`
        : `Run Refine: group, vote and write. Then publish your ${term.many}`,
      act: g.drafts ? go('See the drafts', () => goto('clarity')) : go('Open Refine', () => system('culture_refine', 'cadence')) }] },
    { title: 'First weekly practice', steps: [
      { done: g.practice, text: `Practice one of your ${term.many} in a meeting you already have`,
        act: go('Practice', () => (g.behavior ? openBehavior(g.behavior) : goto('cadence'))) }] },
    { title: 'Decide, and plan the launch', steps: [
      { done: g.plan, text: 'Decide whether to keep going, and pick a plan. Launch your culture is included with any annual plan, or with Complete',
        act: go('Plan and billing', () => goto('admin', { tab: 'billing' })) }] }
  ];
  return (
    <section className="panel trialguide" aria-label="Your first 30 days">
      <div className="trialhead">
        <div>
          <h2>Your first 30 days</h2>
          <p className="meta">Day {g.day} of 30, through {longDate(g.ends)}. Build your culture, and keep it whether or not you subscribe.</p>
        </div>
        <button type="button" className="dismissx" aria-label="Close the 30-day guide, and don't show it again" title="Don't show this again" onClick={close}>×</button>
      </div>
      <ol>
        {weeks.map((w, i) => (
          <li key={w.title} aria-current={g.week === i + 1 ? 'step' : undefined}>
            <h3>Week {i + 1}: {w.title}</h3>
            {w.steps.map((s) => (
              <div key={s.text} className="trialstep">
                <span className={s.done ? 'done' : undefined}><span aria-hidden="true">{s.done ? '✓' : '○'}</span><span className="srword">{s.done ? 'Done:' : 'To do:'}</span> {s.text}</span>
                {!s.done && s.act}
              </div>
            ))}
          </li>
        ))}
      </ol>
      {org.has_example_content && <p className="meta">Anything tagged Example is ours, to show how it looks. It doesn't count here and isn't your team's result.</p>}
    </section>
  );
}
