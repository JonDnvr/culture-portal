// R11.11.1: who decides on an outcome someone takes on. One list, for the
// screens, the history and the scorecards. A commitment that has one is an
// outcome; the database keeps the same four codes (items.decision_right).
export const DECISION_RIGHTS = [
  ['act', 'Decide and act', 'Make the decision and take action on your own.'],
  ['share', 'Decide and share', 'Make the decision, then tell me.'],
  ['consult', 'Consult, then decide', 'Ask me for context before you decide.'],
  ['together', 'Decide together', 'Gather options, and we decide before you act.']
];

export const rightName = (code) => DECISION_RIGHTS.find(([v]) => v === code)?.[1] ?? 'none';

/** An outcome with no date that didn't close late or missed counts neither way. */
export const unscored = (i) => !!i.decision_right && !i.due_on && !i.outcome;
