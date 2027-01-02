import React, { useEffect, useState } from 'react';
import { getPulseAssignment, submitPulse } from '../lib/api.js';
import { BNum, Modal, useToast, Reminder, DismissX } from '../components/ui.jsx';
import { useDismissed } from '../lib/dismiss.js';

const BASE_SCALE = [
  {
    v: 1, l: 'Rarely', head: 'We are starting from zero',
    lead: 'The behavior is rarely or never observed.',
    points: [
      'Team does not understand it or its purpose',
      'No evidence of effort, practice, or alignment',
      'Behavior is absent even when stakes are low'
    ]
  },
  {
    v: 2, l: 'Inconsistently', head: 'There is awareness, but not adoption',
    lead: 'The behavior appears occasionally, but not reliably.',
    points: [
      'Some individuals show it, others do not',
      'It collapses under pressure or time constraints',
      'Requires prompting or external accountability'
    ]
  },
  {
    v: 3, l: 'Growing', head: 'We have traction, but not cultural strength',
    lead: 'The behavior is present more often than not, but uneven.',
    points: [
      'Team understands it and attempts to apply it',
      'Quality varies by situation or person',
      'It is present in normal conditions but weak in high-stakes moments'
    ]
  },
  {
    v: 4, l: 'Consistently', head: 'This is becoming cultural muscle',
    lead: 'The behavior is reliable, high-quality, and visible across the team.',
    points: [
      'Demonstrated across roles, situations, and pressure',
      'Team members hold each other accountable',
      'It is part of the team\u2019s operating rhythm'
    ]
  },
  {
    v: 5, l: 'Exemplary', head: 'This is a signature behavior of our culture',
    lead: 'The behavior is mastered and contagious.',
    points: [
      'Team models the behavior for others',
      'It improves outcomes, relationships, and performance',
      'Team reinforces, teaches, and protects the behavior',
      'It drives rituals, systems, decisions, recognition, and norms'
    ]
  }
];

/** The scale in the organization's own word for a behavior. */
function scaleFor(term) {
  const sw = (x) => x.replace(/\bBehaviors\b/g, term.Many).replace(/\bbehaviors\b/g, term.many)
    .replace(/\bBehavior\b/g, term.One).replace(/\bbehavior\b/g, term.one);
  return BASE_SCALE.map((s) => ({ ...s, head: sw(s.head), lead: sw(s.lead), points: s.points.map(sw) }));
}


/**
 * An add-on to whatever the person came to do, not a gate. It sits above the
 * page, clearly labelled, and can be dismissed until the next sign-in. How many
 * behaviors appear is set by an administrator.
 */
export default function PulseCheck({ ctx, ask = { n: 0, all: false } }) {
  const { org, reload, term } = ctx;
  const SCALE = scaleFor(term);
  const [assignment, setAssignment] = useState(null);
  const [answers, setAnswers] = useState({});
  const [guide, setGuide] = useState(false);
  const [busy, setBusy] = useState(false);
  // A one-line card until you choose to rate (R10.8); "Take the Survey" opens it in full.
  const [folded, setFolded] = useState(true);
  const key = `survey:${org.id}`;
  const [gone, setGone] = useDismissed();
  const [sent, setSent] = useState(false);
  const toast = useToast();

  useEffect(() => {
    getPulseAssignment(org.id).then(setAssignment).catch(() => setAssignment(null));
  }, [org.id]);

  // "Take the Survey" or "Rate what's left" from the home page: bring the pulse back
  // with fresh questions, even if it was dismissed.
  useEffect(() => {
    if (!ask.n) return;
    setAnswers({});
    getPulseAssignment(org.id, { all: ask.all }).then((a) => {
      setAssignment(a);
      if (!a?.behaviors?.length) {
        toast(a?.waiting
          ? `The survey starts once your ${term.many} are written.`
          : `You have rated everything you can this round. Thank you.`);
        return;
      }
      setSent(false);
      setGone(key, false);
      setFolded(false);
    }).catch((e) => toast(e.message));
  }, [ask.n]);

  // Nothing to ask about until the organization has written its own behaviors.
  if (sent || gone.includes(key) || assignment?.waiting || !assignment?.behaviors?.length) return null;

  const shown = assignment.behaviors.length;
  const done = assignment.behaviors.every((b) => answers[b.id]);
  const moreLeft = (assignment.mine_left ?? shown) > shown;
  const seconds = shown * 15;
  const howLong = seconds < 60 ? 'about 30 seconds' : `about ${Math.ceil(seconds / 60)} minutes`;

  const skip = () => setGone(key);

  /** Every behavior left this round, keeping any answers already picked. */
  async function rateAll() {
    try { setAssignment(await getPulseAssignment(org.id, { all: true })); }
    catch (e) { toast(e.message); }
  }

  async function save() {
    setBusy(true);
    try {
      const after = await submitPulse(org.id, answers);
      toast(after && after.round > assignment.round
        ? `Thank you. That finished round ${assignment.round}, and round ${after.round} is open.`
        : `Thank you. That is ${term.count(shown)} more covered.`);
      setSent(true);
      reload();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  if (folded) {
    return (
      <Reminder survey tag="Quick survey" title={term.count(shown)} note={`${howLong}${moreLeft ? ` · ${assignment.mine_left} left for you this round` : ''}`}
        action="Rate now" onAction={() => setFolded(false)} onDismiss={skip} />
    );
  }

  return (
    <div className="pulsecheck">
      <div className="pulseinner">
        <div className="pulsebar">
          <span className="pulsetag">Quick survey</span>
          <span className="meta">
            Round {assignment.round} &nbsp;/&nbsp; {term.count(shown)}, {howLong}
          </span>
          <DismissX onClick={skip} />
        </div>

        <h2>Rate how well do these drive our high performing culture</h2>
        <p className="quiet">
          Everyone gets a different handful, so the whole list gets covered without anyone
          filling in a long survey. <button className="linkbtn" onClick={() => setGuide(true)}>What do the ratings mean?</button>
        </p>
        {/* Fewer than 3 people asked (R11.33): said before they rate. */}
        <p className="meta">
          {assignment.asked < 3
            ? 'With fewer than 3 people, scores show as soon as someone rates, so others may be able to tell how you answered.'
            : "Your name is never shown with your answers. Leaders see scores once 3 people have answered, and each person's answers without names once the round closes. In a small group, someone may still guess."}
        </p>

        {assignment.behaviors.map((b) => (
          <div key={b.id} className="pulseitem">
            <h3><BNum n={b.number} /> {b.title}</h3>
            <p className="quiet">{b.description}</p>
            <div className="scale">
              {SCALE.map((s) => (
                <button key={s.v} className="pill" aria-pressed={answers[b.id] === s.v}
                  title={`${s.v} — ${s.l}: ${s.head}`}
                  onClick={() => setAnswers({ ...answers, [b.id]: s.v })}>
                  <span className="num">{s.v} — {s.l}:</span>
                  <span className="sig">{s.head}</span>
                </button>
              ))}
            </div>
          </div>
        ))}

        <div className="btnrow">
          <button className="btn" onClick={save} disabled={!done || busy}>{busy ? 'Saving…' : 'Submit'}</button>
          {moreLeft && (
            <button className="btn ghost" onClick={rateAll}>
              Rate what's left ({assignment.mine_left})
            </button>
          )}
        </div>
      </div>

      {guide && (
        <Modal title="What the ratings mean" onClose={() => setGuide(false)} wide
          footer={<button className="btn ghost" onClick={() => setGuide(false)}>Close</button>}>
          {SCALE.map((s) => (
            <div key={s.v} className="ratingblock">
              <h4>{s.v} — {s.l}</h4>
              <p className="ratinghead">{s.head}:</p>
              <p className="ratinglead">{s.lead}</p>
              <ul>{s.points.map((p, i) => <li key={i}>{p}</li>)}</ul>
            </div>
          ))}
        </Modal>
      )}
    </div>
  );
}
