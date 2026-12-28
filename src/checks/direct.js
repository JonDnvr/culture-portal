// ?start=1: a "Take the free survey" link goes straight to the first unanswered question, past the front page. Links
// that carry a code, a password link or an account page keep their own screens.
export function startsAtQuestions(search) {
  const q = new URLSearchParams(search);
  return q.get('start') === '1' && !['code', 'results', 'account', 'team', 'k'].some((k) => q.get(k));
}

const LANDING = { culture: ['/team-culture', 'hlg_cc_draft_v1'], inspire: ['/inspirational-leadership', 'hlg_lm_draft_v5_inspire'], maturity: ['/leadership-maturity', 'hlg_lm_draft_v5_maturity'] };

/**
 * Where a signed-out visitor to a bare /checks?check=… goes instead: that survey's landing page. Null with anything
 * else in the address, or a half-finished survey in this tab.
 */
export function landingFor(search, store) {
  const q = new URLSearchParams(search);
  const to = [...q.keys()].join() === 'check' ? LANDING[q.get('check')] : null;
  if (!to) return null;
  try {
    const d = JSON.parse(store.getItem(to[1]));
    if (d && (d.code || d.answers?.some((v) => v > 0))) return null;
  } catch { /* nothing half-finished */ }
  return to[0];
}

/** The link that does it. */
export const SURVEY_START = '/checks?check=culture&start=1';

// Whoever runs a team survey may be a regular member. Screens that would call them the leader use these words instead.
export const RUNNER = 'the person running this survey';
