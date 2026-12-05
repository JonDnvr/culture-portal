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

/** Teams you were just added to and haven't kept or left: the count on your name badge. */
export const newTeamRows = (ctx) => (ctx.teamMembers ?? [])
  .filter((m) => m.user_id === ctx.userId && !m.left_on && m.added_by && !m.seen_at);
