/**
 * Team counts the app shell needs before any team screen loads: notices on
 * a team, the ones you haven't read, and teams you were just added to.
 */

/** Notices first: the pinned one, then newest. */
export const teamNotices = (ctx, teamId) => (ctx.items ?? [])
  .filter((i) => i.kind === 'notice' && i.team_id === teamId && !i.archived)
  .sort((a, b) => (!!b.pinned_at - !!a.pinned_at) || String(b.pinned_at ?? '').localeCompare(String(a.pinned_at ?? ''))
    || String(b.created_at).localeCompare(String(a.created_at)));

/** Notices on your teams, posted by someone else, that you haven't read. */
export const unreadNotices = (ctx) => {
  const read = new Set(ctx.noticeReads ?? []);
  const mine = new Set(ctx.myTeamIds ?? []);
  return (ctx.items ?? []).filter((i) => i.kind === 'notice' && mine.has(i.team_id) && !i.archived
    && i.created_by !== ctx.userId && !read.has(i.id));
};

/** New posts on your teams' threads. */
export const unreadTeamPosts = (ctx) => {
  const mine = new Set(ctx.myTeamIds ?? []);
  return (ctx.teamUnread ?? []).filter((n) => mine.has(n.record_id));
};

/** Teams you were just added to and haven't kept or left: the count on your name badge. */
export const newTeamRows = (ctx) => (ctx.teamMembers ?? [])
  .filter((m) => m.user_id === ctx.userId && !m.left_on && m.added_by && !m.seen_at);

const onTeamNow = (ctx, teamId, uid) => (ctx.teamMembers ?? []).some((m) => m.team_id === teamId && m.user_id === uid && !m.left_on);

/**
 * Everyone a live session is for, by id: its rhythm's people (the team's, the
 * chosen ones, or null for the whole org), else its team's, plus whoever the
 * facilitator invited. Whoever started or leads it is always in.
 */
export function liveAudience(ctx, it) {
  const r = it.rhythm_id ? (ctx.rhythms ?? []).find((x) => x.id === it.rhythm_id) : null;
  const team = r ? (r.audience === 'team' ? r.team_id : null) : it.team_id;
  if (r?.audience === 'org') return null;
  const ids = new Set([it.recorded_by, it.run_by, ...(it.live_invites ?? [])].filter(Boolean));
  if (team) (ctx.teamMembers ?? []).filter((m) => m.team_id === team && !m.left_on).forEach((m) => ids.add(m.user_id));
  if (r && r.audience !== 'team') (r.people ?? []).forEach((p) => ids.add(p.user_id));
  return ids;
}

/** Is this live session yours to join: you're in its audience. */
export const liveForMe = (ctx, it) => {
  // Run It Here shows only to whoever runs it and whoever they invite.
  if (it.live_here) return [it.recorded_by, it.run_by, ...(it.live_invites ?? [])].includes(ctx.userId);
  const ids = liveAudience(ctx, it);
  return !ids || ids.has(ctx.userId);
};
export { onTeamNow };
