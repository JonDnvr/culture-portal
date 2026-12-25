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

/** Filters no email reply answers: they're done on their own screens in the portal. */
export const NOT_BY_REPLY = ['goal_review', 'quarter_review', 'theme_review', 'attendance'];

/**
 * A run's rituals, each in the wording of the system it runs in: its block's,
 * the run's, or its rhythm's. `db` is a Supabase client.
 */
export async function inRunWording(db, it, rituals) {
  const fromRhythm = !it.system_category_id && it.rhythm_id
    ? (await db.from('rhythms').select('system_category_id').eq('id', it.rhythm_id).maybeSingle()).data?.system_category_id ?? null : null;
  const systemOf = (id) => (it.live_blocks ?? []).find((b) => b.ritual_id === id)?.system_id ?? it.system_category_id ?? fromRhythm;
  const systems = [...new Set(rituals.map((r) => systemOf(r.id)).filter(Boolean))];
  if (!systems.length) return rituals;
  const { data } = await db.from('ritual_systems').select('system_category_id, ritual_id, part, settings').in('system_category_id', systems);
  return rituals.map((r) => inSlot(r, slotSettings((data ?? []).filter((x) => x.system_category_id === systemOf(r.id)), r.id)));
}

/** The settings of a ritual's slot in one system's agenda rows: that section's, else any. */
export function slotSettings(rows, ritualId, part = 'meeting') {
  const mine = (rows ?? []).filter((x) => x.ritual_id === ritualId);
  return (mine.find((x) => (x.part ?? 'meeting') === part) ?? mine[0])?.settings ?? null;
}
