/**
 * The champion's first 30 days (R11.16). trial_state works out each step from
 * what has been done; this only shows it. × closes it for good.
 */
import React, { useEffect, useState } from 'react';
import { trialState, dismissNotice, isDismissed, claimTeamChecks, listTeamChecks, listMyTeamChecks } from '../lib/api.js';
import { latestResults, newestResult, lowestCs, ritualsFor, checkLinks } from '../lib/teamChecks.js';
import { CS } from '../checks/cultureQuestions.js';
import { lowestOf } from './teamCheckParts.jsx';
import { longDate } from '../lib/billing.js';
import { useToast } from './ui.jsx';
import SurveyPeople from './SurveyPeople.jsx';

export default function TrialGuide({ ctx }) {
  const { org, goto, openRecord, openBehavior, term } = ctx;
  const [g, setG] = useState(null);
  const [survey, setSurvey] = useState(null);   // the newest shared team result
  const [open, setOpen] = useState([]);         // team surveys I can answer
  const [model, setModel] = useState(false);    // "Meet the model", until they close it
  const [claimed, setClaimed] = useState(false); // surveys from before the portal have been attached
  const toast = useToast();
  useEffect(() => {
    let live = true;
    trialState(org.id).then(async (x) => {
      if (!live) return;
      setG(x?.guide ?? null);
      if (!x?.guide) return;
      isDismissed(`model:${org.id}`).then((seen) => live && setModel(!seen)).catch(() => {});
      // A survey run before this portal existed joins it here.
      await claimTeamChecks(org.id).catch(() => {});
      if (live) setClaimed(true);
      listMyTeamChecks(org.id).then((r) => live && setOpen(r ?? [])).catch(() => {});
      const latest = newestResult(latestResults(await listTeamChecks(org.id)).map((t) => t.r));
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
  const closeModel = () => { setModel(false); dismissNotice(`model:${org.id}`).catch((e) => toast(e.message)); };
  const low = lowestCs(survey?.result);
  const help = ritualsFor(survey?.result, ctx.rituals);
  // My team's open survey, or else the private check; with several, one link for each team.
  const take = (label, className) => {
    const { href, teams } = checkLinks(open);
    if (href) return <a className={className} href={href}>{label}</a>;
    return <span className="btnrow">{teams.map((t) => <a key={t.href} className={className} href={t.href}>{label}: {t.team}</a>)}</span>;
  };
  const weeks = [
    { title: 'Team check and Gather', steps: [
      { done: g.check || !!survey, text: 'Take the Team Culture Check, and invite your team to take it', act: take('Open the check', 'btn ghost small') },
      { done: g.gather, text: low.length
        ? `Run Gather with your team. Talk about the two they rated lowest: ${low.map((c) => c.name).join(' and ')}`
        : survey
        ? `Run Gather with your team. Talk about what they rated lowest: ${lowestOf(survey.result).map((x) => x.t).join(', ')}`
        : 'Run Gather with your team: what people see and want', act: go('Open Gather', () => system('culture_gather', 'cadence')) }] },
    { title: `Refine into values and ${term.many}`, steps: [
      { done: g.refine, text: g.drafts
        ? `${g.drafts} ${g.drafts === 1 ? `${term.one} is` : `${term.many} are`} still a draft. Publish to show on Home and the handout`
        : `Run Refine: group, vote and write. Then publish your ${term.many}`,
      act: g.drafts ? go('See the drafts', () => goto('clarity')) : go('Open Refine', () => system('culture_refine', 'cadence')) }] },
    { title: 'First weekly practice', steps: [
      { done: g.practice, text: `Practice one of your ${term.many} in a meeting you already have`,
        act: go('Practice', () => (g.behavior ? openBehavior(g.behavior) : goto('cadence'))),
        more: help && (
          <p className="meta trialmore">Your team rated {help.name} lowest in how you live it. Rituals that help:{' '}
            {help.rituals.map((r, i) => <React.Fragment key={r.id}>{i > 0 && ', '}<button type="button" className="xlink" onClick={() => openRecord('ritual', r.id)}>{r.name}</button></React.Fragment>)}
          </p>
        ) }] },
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
      {model && !g.check && !survey && (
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
          <div className="btnrow">
            {take('Next: take the check', 'btn small')}
            <button type="button" className="btn ghost small" onClick={closeModel}>Close</button>
          </div>
        </div>
      )}
      {claimed && <SurveyPeople org={org} />}
      <ol>
        {weeks.map((w, i) => (
          <li key={w.title} aria-current={g.week === i + 1 ? 'step' : undefined}>
            <h3>Week {i + 1}: {w.title}</h3>
            {w.steps.map((s) => (
              <React.Fragment key={s.text}>
                <div className="trialstep">
                  <span className={s.done ? 'done' : undefined}><span aria-hidden="true">{s.done ? '✓' : '○'}</span><span className="srword">{s.done ? 'Done:' : 'To do:'}</span> {s.text}</span>
                  {!s.done && s.act}
                </div>
                {!s.done && s.more}
              </React.Fragment>
            ))}
          </li>
        ))}
      </ol>
      {org.has_example_content && <p className="meta">Anything tagged Example is ours, to show how it looks. It doesn't count here and isn't your team's result.</p>}
    </section>
  );
}
