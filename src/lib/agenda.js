/**
 * A system's agenda and the systems that hold a behavior, worked out from the
 * rituals already loaded. Shared by Practice, Name, behavior and record pages.
 */
export const PART_ORDER = { before: 0, meeting: 1, after: 2 };

/** A system's agenda: each ritual's slot, in section order then position. */
export function agendaOf(ctx, systemId) {
  return (ctx.allRituals ?? ctx.rituals ?? []).flatMap((r) => (r.slots ?? [])
    .filter((x) => x.system_category_id === systemId)
    .map((x) => ({ ...x, part: x.part ?? 'meeting', ritual: r, min: x.minutes ?? r.minutes ?? null })))
    .sort((a, b) => (PART_ORDER[a.part] - PART_ORDER[b.part]) || ((a.position ?? 0) - (b.position ?? 0)));
}

/**
 * The systems that hold a behavior: each active system with one of its
 * rituals on the agenda. The practice ritual counts for every behavior.
 */
export function systemsHolding(ctx, b) {
  const mine = new Set((b?.rituals ?? []).map((r) => r.id));
  return (ctx.systems ?? []).map((s) => ({
    system: s,
    via: agendaOf(ctx, s.id).filter((x) => !x.ritual.archived && (x.ritual.applies_to_all || mine.has(x.ritual.id)))
  })).filter((g) => g.via.length);
}

