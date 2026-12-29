/**
 * A system's agenda and the systems that hold a behavior, worked out from the
 * rituals already loaded. Shared by Practice, Name, behavior and record pages.
 */
import { inSlot, slotSettings } from '../../supabase/functions/_shared/slot.js';
import { isBoard } from './filters.js';

export { isOneToOne, isOwnTime } from '../../supabase/functions/_shared/oneToOne.js';

export const PART_NAME = { before: 'Before the session', meeting: 'In the session', after: 'After the session' };
export const PART_ORDER = { before: 0, meeting: 1, after: 2 };

// Every system's agenda, built once per list of rituals (a new list arrives
// only when the org's data reloads) instead of scanning every ritual per call.
const INDEX = new WeakMap();
const NONE = [];
function agendaIndex(rituals) {
  let m = INDEX.get(rituals);
  if (m) return m;
  m = new Map();
  for (const r of rituals) {
    for (const x of r.slots ?? []) {
      const list = m.get(x.system_category_id) ?? [];
      list.push({ ...x, part: x.part ?? 'meeting', ritual: r, min: x.minutes ?? r.minutes ?? null });
      m.set(x.system_category_id, list);
    }
  }
  for (const list of m.values()) list.sort((a, b) => (PART_ORDER[a.part] - PART_ORDER[b.part]) || ((a.position ?? 0) - (b.position ?? 0)));
  INDEX.set(rituals, m);
  return m;
}

/**
 * A ritual as it runs in a system: with that agenda slot's own questions and
 * wording (R12). Outside a system, the ritual as it is.
 */
export function inSystem(ctx, ritual, systemId, part = 'meeting') {
  if (!ritual || !systemId) return ritual;
  const rows = agendaOf(ctx, systemId).filter((x) => x.ritual.id === ritual.id).map((x) => ({ ritual_id: ritual.id, part: x.part, settings: x.settings }));
  const custom = (ctx.ritualFilters ?? []).find((f) => f.id === ritual.custom_filter_id);
  return inSlot(ritual, slotSettings(rows, ritual.id, part), custom?.settings);
}

/** A system's agenda: each ritual's slot, in section order then position. Read-only. */
export function agendaOf(ctx, systemId) {
  const rituals = ctx.allRituals ?? ctx.rituals;
  return rituals ? agendaIndex(rituals).get(systemId) ?? NONE : NONE;
}

/**
 * Who may start a session: leaders, champions and admins anything; anyone an
 * Idea board ritual, or a system whose agenda uses them.
 */
export function canStart(ctx, { ritual = null, system = null }) {
  if (ctx.readOnly || runOff(ctx, { ritual, system }) || launchHeld(ctx, { ritual, system })) return false;
  return !!ctx.canLead || (ritual ? isBoard(ctx, ritual) : !!system && agendaOf(ctx, system.id).some((x) => !x.ritual.archived && isBoard(ctx, x.ritual)));
}

/** Off, so nothing runs or records it: held, off the plan, or Practice switched off. */
export function runOff(ctx, { ritual = null, system = null }) {
  return !!(ritual && ctx.viewOnly?.('ritual', ritual.id)) || !!(system && ctx.viewOnly?.('system', system.id));
}

/** Launch your culture, and its own rituals, for a trial that hasn't subscribed. The database refuses them too. */
export function launchHeld(ctx, { ritual = null, system = null } = {}) {
  return !!ctx.launchHeld && (system?.seeded_from === 'culture_launch' || (ritual?.seeded_from === 'culture_launch' && !['invite', 'wrap_up'].includes(ritual.filter)));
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

