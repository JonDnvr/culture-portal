/**
 * A ritual as it runs in one system (R12): the agenda slot's own questions and
 * wording win over the ritual's. `talk` turns a check-in into questions to talk
 * through instead of boxes. The portal and the emails both read it from here.
 */
export function inSlot(ritual, slot) {
  if (!ritual || !slot || !Object.keys(slot).length) return ritual;
  const { practice, talk, prompts, ...rest } = slot;
  const ask = prompts?.length ? prompts : talk ? ritual.settings?.prompts ?? ['Yesterday', 'Today', 'Blocked'] : null;
  return {
    ...ritual,
    ...(practice ? { practice } : {}),
    ...(talk ? { filter: 'discussion', custom_filter_id: null } : {}),
    settings: { ...(ritual.settings ?? {}), ...rest, ...(ask ? { prompts: ask } : {}) }
  };
}

/** The settings of a ritual's slot in one system's agenda rows: that section's, else any. */
export function slotSettings(rows, ritualId, part = 'meeting') {
  const mine = (rows ?? []).filter((x) => x.ritual_id === ritualId);
  return (mine.find((x) => (x.part ?? 'meeting') === part) ?? mine[0])?.settings ?? null;
}
