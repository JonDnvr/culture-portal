// ?start=1: a "Take the free survey" link goes straight to the first unanswered question, past the front page. Links
// that carry a code, a password link or an account page keep their own screens.
export function startsAtQuestions(search) {
  const q = new URLSearchParams(search);
  return q.get('start') === '1' && !['code', 'results', 'account', 'team', 'k'].some((k) => q.get(k));
}

/** The link that does it. */
export const SURVEY_START = '/checks?check=culture&start=1';

// Whoever runs a team survey may be a regular member. Screens that would call them the leader use these words instead.
export const RUNNER = 'the person running this survey';
