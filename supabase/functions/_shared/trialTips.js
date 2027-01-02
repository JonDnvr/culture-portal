/**
 * A trial's next step (R11.23): the one notice on Home, the guide's marked step and the tip emails all come from here,
 * so they never disagree. `f` is what trial_facts says about one person.
 */

const DAY = 86400000;
/** These come back 3 days after the ×. Every other one is gone for good. */
export const COMES_BACK = ['gather', 'refine', 'drafts', 'input', 'howto', 'launch', 'practice', 'resume'];

export function hidden(f, id, now) {
  const at = f.dismissed?.[id];
  if (!at) return false;
  return COMES_BACK.includes(id) ? now - new Date(at).getTime() < 3 * DAY : true;
}
export const dismissLabel = (id) => (COMES_BACK.includes(id) ? 'Dismiss for 3 days' : "Don't show this again");

/** The guide's steps, in order: [key, words, week]. */
export const stepList = (many = 'behaviors', one = 'behavior') => [
  ['survey', 'Take the Team Culture Survey', 1],
  ['gather', 'Gather culture ideas', 1],
  ['refine', `Refine values and ${many}`, 2],
  ['input', 'Review culture as a team', 2],
  ['settle', 'Settle the review', 2],
  ['howto', `Write how to practice each ${one}`, 3],
  ['launch', 'Launch your culture', 3],
  ['practice', `Practice first ${one}`, 4],
  ['decide', 'Decide whether to keep going', 4]
];
export const stepsDone = (f) => ({
  gather: !!f.gather || !!f.recorded?.includes('gather'), survey: !!f.surveyed, refine: (f.published > 0 && !f.old_drafts) || !!f.recorded?.includes('refine'),
  howto: !!f.howto?.finished || (f.howto?.total > 0 && f.howto.approved === f.howto.total),
  launch: !!f.launch, input: !!f.input || !!f.reviewed, settle: !!f.settled || !!f.recorded?.includes('review'), practice: !!f.practice, decide: !!f.plan
});
/** The survey, and a step they can't do on their plan (Launch, on a trial), are optional: never counted, never next. */
export const optionalStep = (f, key) => key === 'survey' || (key === 'howto' && !(f.howto?.total > 0)) || (key === 'launch' && !!f.launch_held && !f.launch);
export function nextStep(f) {
  const done = stepsDone(f);
  const passed = guidePassed(f);
  return stepList().map(([k]) => k).find((k) => !done[k] && !optionalStep(f, k) && !passed.includes(k)) ?? null;
}

/* The round goes forward (R11.30). The furthest step actually run or recorded (it has a `how`) passes over any
   earlier one not done: that one is skipped, is never next, and doesn't hold the round open. Practice never passes
   anything over. culture_round_skips in the database is the same rule. */
export const ROUND = ['gather', 'refine', 'review', 'settle', 'howto', 'launch', 'practice'];
// How-to is approved and practice is done on any day; neither says the round has moved on.
const ANCHORS = ROUND.filter((k) => k !== 'howto' && k !== 'practice');
export function passedSteps(steps) {
  const at = Math.max(-1, ...ANCHORS.filter((k) => steps[k]?.how).map((k) => ROUND.indexOf(k)));
  return ROUND.filter((k, i) => i < at && steps[k] && !steps[k].done && !steps[k].before);
}
/** The same for the 30-day guide's facts, by the guide's own keys (its "input" is the review). */
export function guidePassed(f) {
  const done = stepsDone(f);
  const ran = (k) => !!f.recorded?.includes(k);
  return passedSteps({
    gather: { done: done.gather, how: done.gather }, refine: { done: done.refine, how: f.refine_run || ran('refine') },
    review: { done: done.input, how: done.input }, settle: { done: done.settle, how: done.settle }, howto: { done: done.howto }, launch: { done: done.launch, how: done.launch }, practice: { done: done.practice }
  }).map((k) => (k === 'review' ? 'input' : k));
}

const TERM = { one: 'behavior', many: 'behaviors' };
const count = (n, t) => `${n} ${n === 1 ? t.one : t.many}`;

/**
 * Each notice: a title, a line, a button that opens Miles with `ask` typed and not sent, a plain button (`go`), and
 * sometimes a third link. `path` is where the email's one button goes.
 */
function words(id, f, t, low) {
  const all = {
    content: () => ({ title: `Your portal starts with ${f.example_word} content`, text: 'Edit it to make it yours, or clear it.',
      second: { label: 'Clear it', go: 'clear' }, plain: { label: `See the ${f.example_word}s`, go: 'behaviors' }, path: '?open=name' }),
    source: () => ({ title: 'Have a handbook or values document?', text: `Miles can turn it into draft ${t.many} for you to edit. It uses your Miles credit.`,
      plain: { label: 'Load a document', go: 'source' }, path: '?open=home' }),
    gather: () => ({ title: 'Start with Gather',
      text: low?.length ? `Ask your team about the two they rated lowest: ${low.join(' and ')}.` : "Ask your team what they see and want. You don't need the survey first.",
      miles: { label: 'Plan our Gather', ask: 'Help me plan our Gather session.' }, plain: { label: 'Open Gather', go: 'gather' },
      ...(f.surveyed ? {} : { third: { label: 'Take the survey', go: 'survey' } }), path: '?open=culture' }),
    survey: () => ({ title: 'See how your team rates its culture', text: 'Take it yourself, then invite your team. About 8 minutes.',
      plain: { label: 'Take the survey', go: 'survey' }, path: 'checks?check=culture&result=latest' }),
    refine: () => ({ title: `Turn what you heard into ${t.many}`, text: 'Group it, vote, and write it down.',
      miles: { label: 'Suggest wording', ask: `Suggest wording for our first ${t.many}, from what we heard in Gather.` }, plain: { label: 'Open Refine', go: 'refine' },
      path: f.refine_system ? `?open=system:${f.refine_system}` : '?open=home' }),
    drafts: () => ({ title: `You have ${count(f.drafts, { one: 'draft', many: 'drafts' })}`, text: 'Publish them so your team can see them.',
      miles: { label: 'Tighten the wording', ask: `Tighten the wording of our draft ${t.many}.` }, plain: { label: 'See the drafts', go: 'behaviors' }, path: '?open=name' }),
    input: () => ({ title: "Get the team's input on the drafts", text: 'People support what they help shape. Give them about a week.',
      plain: { label: 'Open Refine', go: 'refine' }, path: f.refine_system ? `?open=system:${f.refine_system}` : '?open=home' }),
    howto: () => ({ title: `Write how to practice each ${t.one}`, text: `${f.howto.approved} of ${f.howto.total} approved. Miles can draft them; a person approves each.`,
      plain: { label: 'Write them', go: 'howto' }, path: '?open=howto' }),
    launch: () => ({ title: 'Launch your culture', text: `One session to read the ${t.many} together and start one.`,
      plain: { label: 'Open Launch', go: 'launch' }, path: f.launch_system ? `?open=system:${f.launch_system}` : '?open=home' }),
    practice: () => ({ title: 'Practice one this week', text: 'Use a session you already run. Five minutes is enough.',
      miles: { label: 'Suggest a 5-minute practice', ask: `Suggest a 5-minute practice for one of our ${t.many}.` }, plain: { label: 'Open Practice', go: 'practice' },
      path: f.behavior ? `?open=behavior:${f.behavior}` : '?open=home' }),
    recognize: () => ({ title: 'Recognize someone', text: 'Who did you see living it this week?',
      miles: { label: 'Help me write it', ask: 'Help me write a recognition for someone I saw living our culture this week.' },
      plain: { label: 'Recognize someone', go: 'recognize' }, path: '?open=home' }),
    'leader-recognize': () => ({ ...all.recognize(), title: 'Recognize someone on your team' }),
    'leader-practice': () => ({ title: `Practice a ${t.one} in your next team session`, text: 'Five minutes is enough.',
      miles: { label: 'Suggest a practice', ask: `Suggest a 5-minute practice of one of our ${t.many} for my next team session.` },
      plain: { label: 'Open Practice', go: 'practice' }, path: f.behavior ? `?open=behavior:${f.behavior}` : '?open=home' }),
    'leader-onetoone': () => ({ title: 'Hold a one-to-one that sticks', text: 'Agree one commitment each and follow it up next time.',
      miles: { label: 'Help me prepare', ask: 'Help me prepare a one-to-one where we each agree one commitment.' },
      plain: { label: 'Open Practice', go: 'cadence' }, path: '?open=home' })
  };
  return { id, ...all[id]() };
}

/** The one notice for this person today, or null. */
export function tipFor(f, { now = Date.now(), term = TERM, low = null } = {}) {
  if (!f || f.off) return null;
  if (f.role !== 'champion') {
    if (!(f.published > 0)) return null;
    const next = [['leader-recognize', f.recognized], ['leader-practice', f.ran_one], ['leader-onetoone', f.one_to_one]]
      .find(([id, done]) => !done && !hidden(f, id, now));
    return next ? words(next[0], f, term, low) : null;
  }
  const passed = guidePassed(f);
  const open = [
    ['content', f.example], ['source', !f.real], ['gather', !f.gather && !f.recorded?.includes('gather')], ['survey', !f.surveyed], ['refine', f.gather && !f.real],
    ['drafts', f.old_drafts], ['input', f.published > 0 && f.input === false && !f.reviewed], ['howto', f.published > 0 && f.howto?.total > f.howto?.approved && !f.howto.finished], ['launch', f.published > 0 && f.launch_held === false && !f.launch], ['practice', f.published > 0 && !f.practice], ['recognize', f.practice && !f.recognized]
  ].filter(([id, applies]) => applies && !passed.includes(id) && !hidden(f, id, now)).map(([id]) => id);
  if (!open.length) return null;
  const idle = f.left > 7 && f.last_at && now - new Date(f.last_at).getTime() >= 5 * DAY;
  if (!idle) return words(open[0], f, term, low);
  if (hidden(f, 'resume', now)) return null;
  const base = words(open.find((id) => id !== 'content' && id !== 'source') ?? open[0], f, term, low);
  return { ...base, id: 'resume', title: 'Pick up where you left off', text: `Next: ${base.title}. ${base.text}`,
    miles: { label: 'Give me a 10-minute start', ask: `I have 10 minutes. Help me make a start on this: ${base.title}.` } };
}

export const TIP_CAP = { champion: 2, other: 1 };
/**
 * Today's part for one person's tip emails. `rows` are theirs from trial_tip_sends. A notice is emailed once, and only
 * after it has been showing for a day; `cap` is the most in any 7 days.
 */
export function planTip({ rows, id, now, cap }) {
  const drop = rows.filter((r) => !r.sent_at && r.key !== id).map((r) => r.key);
  const row = rows.find((r) => r.key === id);
  if (!id || !row) return { drop, add: !!id && !row, send: false };
  const week = rows.filter((r) => r.sent_at && now - new Date(r.sent_at).getTime() < 7 * DAY - DAY / 6).length;
  // 20 hours, so a daily job that starts a little early still counts it as a day.
  return { drop, add: false, send: !row.sent_at && week < cap && now - new Date(row.seen_at).getTime() >= (DAY * 5) / 6 };
}
