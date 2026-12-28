/**
 * The champion's first 30 days (R11.16, R11.23): six steps, in any order, with the next one marked by the same rule
 * the notice bar uses. × closes it for good.
 */
import React, { useEffect, useState } from 'react';
import { dismissNotice, isDismissed } from '../lib/api.js';
import { lowestCs, ritualsFor } from '../lib/teamChecks.js';
import { stepList, stepsDone, nextStep } from '../../supabase/functions/_shared/trialTips.js';
import { CS } from '../checks/cultureQuestions.js';
import { lowestOf } from './teamCheckParts.jsx';
import { longDate } from '../lib/billing.js';
import { useToast } from './ui.jsx';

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
    recognize: { act: button('Recognize someone', go.recognize) },
    decide: { note: 'Pick a plan. Launch your culture is included with any annual plan, or with Complete.', act: button('Plan and billing', () => goto('admin', { tab: 'billing' })) }
  };
  const done = stepsDone(f);
  const next = nextStep(f);
  const count = Object.values(done).filter(Boolean).length;
  return (
    <section className="panel trialguide" aria-label="Build your culture in 30 days">
      <div className="trialhead">
        <div>
          <h2>Build your culture in 30 days</h2>
          <p className="meta">Day {f.day} of 30, through {longDate(f.ends)}.</p>
        </div>
        <button type="button" className="dismissx" aria-label="Close the 30-day guide, and don't show it again" title="Don't show this again" onClick={tips.closeGuide}>×</button>
      </div>
      <p className="trialcount">{count} of 6 steps done</p>
      <div className="trialbar" role="progressbar" aria-label="Steps done" aria-valuemin={0} aria-valuemax={6} aria-valuenow={count}><span style={{ width: `${(count / 6) * 100}%` }} /></div>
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
      <ol>
        {stepList(term.many).map(([key, text]) => (
          <li key={key} className={key === next ? 'next' : undefined} aria-current={key === next ? 'step' : undefined}>
            <div className="trialstep">
              <span className={done[key] ? 'done' : undefined}><span aria-hidden="true">{done[key] ? '✓' : '○'}</span><span className="srword">{done[key] ? 'Done:' : 'To do:'}</span> {text}
                {key === next && <b className="trialnext">Next</b>}
                {!done[key] && steps[key].note && <span className="meta trialnote">{steps[key].note}</span>}
              </span>
              {!done[key] && steps[key].act}
            </div>
            {!done[key] && steps[key].more}
          </li>
        ))}
      </ol>
      {org.has_example_content && <p className="meta">Anything tagged Example is ours, to show how it looks. It doesn't count here and isn't your team's result.</p>}
      {!f.off && <button type="button" className="linkbtn trialoff" onClick={tips.turnOff}>Turn off trial tips</button>}
    </section>
  );
}
