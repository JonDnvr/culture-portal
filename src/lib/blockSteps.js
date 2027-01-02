/** Whether a session ran a workshop step of this kind, by its blocks' rituals and their filters. */
export function ranStep(ctx, session, step) {
  const rituals = ctx.allRituals ?? ctx.rituals ?? [];
  const blocks = session?.live_blocks?.length ? session.live_blocks : [{ ritual_id: session?.ritual_id }];
  return blocks.some((b) => {
    const r = !b.skipped && rituals.find((x) => x.id === b.ritual_id);
    if (!r) return false;
    const custom = r.custom_filter_id ? (ctx.ritualFilters ?? []).find((f) => f.id === r.custom_filter_id) : null;
    return (custom?.base ?? r.filter) === 'workshop_board' && { ...(custom?.settings ?? {}), ...(r.settings ?? {}) }.step === step;
  });
}
