/**
 * What `team_checks` returns, read: the rows are each team's surveys, newest
 * first. `result` is null until 3 people have answered.
 */

/** The survey before this one, for the same team, that has a result. */
export const beforeOf = (rows, i) => rows.slice(i + 1).find((x) => x.team === rows[i].team && x.result);

/** For each team, its latest survey with a result, and the one before it. */
export function latestResults(rows) {
  const seen = new Set();
  return (rows ?? []).flatMap((r, i) => {
    if (!r.result || seen.has(r.team)) return [];
    seen.add(r.team);
    return [{ r, before: beforeOf(rows, i) }];
  }).sort((a, b) => String(a.r.teamName).localeCompare(String(b.r.teamName)));
}
