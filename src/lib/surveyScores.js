// Survey scores on Still true?: only for who can open Survey. The database
// refuses the rest too, and keeps its three-person rule.
export const surveyScores = (ctx, getPulse) => (ctx.canLead ? getPulse(ctx.org.id).then((p) => p ?? []).catch(() => []) : Promise.resolve([]));
export function surveyWord(ctx, pulse, behaviorId) {
  const s = ctx.canLead ? pulse.find((x) => x.behavior_id === behaviorId && x.responses > 0 && x.avg_score != null) : null;
  return s ? `survey ${Number(s.avg_score).toFixed(1)}` : '';
}
