/**
 * One-to-ones: what comes out of them starts out just between the two people,
 * Capture needs each person's yes, and Miles never looks at them. A session is
 * one by its system, or by its ritual when that is run alone. The database keeps
 * the same list: is_one_to_one().
 */
export const ONE_TO_ONE_SYSTEMS = ['pact', 'same_page', 'light_check_in'];
export const ONE_TO_ONE_RITUALS = ['light_check_in'];

/** Pass the ritual only for a session with no system. */
export const isOneToOne = (system, ritual = null) => ONE_TO_ONE_SYSTEMS.includes(system?.seeded_from)
  || ONE_TO_ONE_RITUALS.includes(ritual?.seeded_from);

/**
 * Thinking time is one person's: a rhythm starts with them alone, its boxes
 * save privately and what it raises starts as Just me. As above, pass the
 * ritual only for a session with no system. The database: is_own_time().
 */
export const isOwnTime = (system, ritual = null) => (system ?? ritual)?.seeded_from === 'thinking_time';

/** A rhythm's people: those on it, and its team's. */
export async function rhythmPeople(db, r) {
  const { data: ppl } = await db.from('rhythm_people').select('user_id').eq('rhythm_id', r.id);
  const team = r.team_id ? (await db.from('team_members').select('user_id').eq('team_id', r.team_id).is('left_on', null)).data ?? [] : [];
  return [...new Set([...(ppl ?? []), ...team].map((x) => x.user_id))];
}

/**
 * What a new item from a one-to-one is saved as: seen by the two on it. me is
 * who adds it, ids the people it is between; not exactly two, and it names no
 * one else. The database does the same for an item tied to a session.
 */
export function keptBetween(item, me, ids = []) {
  const two = [...new Set(ids.filter(Boolean))];
  const owner = item.owner_id ?? me;
  const other = two.length === 2 ? two.find((u) => u !== (two.includes(me) ? me : owner)) : null;
  return { ...item, owner_id: owner, level: 'person', team_id: null, requested_by: other ?? null };
}

/** Whether everyone in ids may be shown this item's words, as in an email they all get. */
export const allMayRead = (item, ids) => ['org', 'team'].includes(item.level)
  || ids.every((u) => [item.owner_id, item.requested_by, item.created_by].includes(u));

/**
 * Whether a rhythm takes transcripts and meeting summaries: Capture on, and for
 * a one-to-one, each of its people has said yes too. db is the service client.
 */
export async function captureOn(db, r) {
  if (!r?.capture) return false;
  const { data: sys } = r.system_category_id ? await db.from('system_categories').select('seeded_from').eq('id', r.system_category_id).maybeSingle() : { data: null };
  if (!isOneToOne(sys)) return true;
  const ids = await rhythmPeople(db, r);
  return ids.length > 0 && ids.every((u) => (r.capture_ok ?? []).includes(u));
}

/** A session with no rhythm that is a one-to-one: there is nowhere for both to say yes. */
export async function oneToOneWithoutRhythm(db, it) {
  if (it.rhythm_id) return false;
  const [table, id] = it.system_category_id ? ['system_categories', it.system_category_id] : ['rituals', it.ritual_id];
  if (!id) return false;
  const { data } = await db.from(table).select('seeded_from').eq('id', id).maybeSingle();
  return it.system_category_id ? isOneToOne(data) : isOneToOne(null, data);
}
