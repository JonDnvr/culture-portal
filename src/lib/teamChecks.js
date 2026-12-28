/**
 * What `team_checks` returns, read: the rows are each team's surveys, newest
 * first. `result` is null until 3 people have answered. A result of the current
 * survey has kind 'culture' and a score for each of the six Cs; the original has
 * neither.
 */
import { CS } from '../checks/cultureQuestions.js';

/** The current check, taken on your own. The result is private. */
export const PRIVATE_CHECK = '/checks?check=culture';

/**
 * Where to send someone to take the check, from their teams' open surveys (my_team_checks, newest first): the newest for
 * each team, by team name. One gives its link, none the private check, and several leave href null to be listed.
 */
export function checkLinks(open) {
  const seen = new Set();
  const teams = (open ?? []).filter((s) => !seen.has(s.team) && seen.add(s.team))
    .map((s) => ({ team: s.teamName, href: `/checks?code=${encodeURIComponent(s.code)}` }))
    .sort((a, b) => String(a.team).localeCompare(String(b.team)));
  return { href: teams.length > 1 ? null : teams[0]?.href ?? PRIVATE_CHECK, teams };
}

/**
 * The menu under your picture links straight to a survey only when exactly one team has one open. Otherwise, and while
 * unknown, it goes to the Survey screen, where you can take it privately or run it for a team.
 */
export function menuCheckHref(open) {
  const { teams } = checkLinks(open);
  return teams.length === 1 ? teams[0].href : '/survey?check=team';
}

const kindOf = (row) => row.result?.kind ?? 'team';
/** The survey before this one, for the same team and of the same kind, that has a result. */
export const beforeOf = (rows, i) => rows.slice(i + 1).find((x) => x.team === rows[i].team && x.result && kindOf(x) === kindOf(rows[i]));

/** For each team, its latest survey with a result, and the one before it. */
export function latestResults(rows) {
  const seen = new Set();
  return (rows ?? []).flatMap((r, i) => {
    if (!r.result || seen.has(r.team)) return [];
    seen.add(r.team);
    return [{ r, before: beforeOf(rows, i) }];
  }).sort((a, b) => String(a.r.teamName).localeCompare(String(b.r.teamName)));
}

/** The newest survey with a result, across teams. */
export const newestResult = (rows) => (rows ?? []).filter((r) => r.result).sort((a, b) => String(b.on).localeCompare(String(a.on)))[0];

/** The two lowest Cs of a result, a tie going to the one shown first. None for the original survey. */
export const lowestCs = (result) => (result?.kind === 'culture' ? CS.filter((c) => result[c.key] != null).sort((a, b) => result[a.key] - result[b.key]).slice(0, 2) : []);

/*
 * Rituals that help with each part of how a team lives its culture, by their library key (rituals.seeded_from). Rituals
 * carry no tag for this, so the choice is written here.
 */
export const PACT_RITUALS = {
  p: ['people_first', 'recognize', 'highlights'],
  a: ['accountability', 'todos', 'scorecard_review'],
  c: ['coaching', 'light_check_in', 'topics'],
  t: ['transparent_feedback', 'headlines', 'blockers']
};
const PACT_NAMES = { p: 'People first', a: 'Accountability', c: 'Coaching', t: 'Transparency' };

/** The lowest of the four in a current-survey result, and up to three of these rituals that are here. */
export function ritualsFor(result, rituals) {
  if (result?.kind !== 'culture') return null;
  const low = ['p', 'a', 'c', 't'].filter((k) => result[k] != null).sort((a, b) => result[a] - result[b])[0];
  if (!low) return null;
  const found = PACT_RITUALS[low].map((key) => (rituals ?? []).find((r) => r.seeded_from === key && !r.archived)).filter(Boolean);
  return found.length ? { name: PACT_NAMES[low], rituals: found } : null;
}
