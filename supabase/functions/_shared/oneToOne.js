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
 * Whether a rhythm takes transcripts and meeting summaries: Capture on, and for
 * a one-to-one, each of its people has said yes too. db is the service client.
 */
export async function captureOn(db, r) {
  if (!r?.capture) return false;
  const { data: sys } = r.system_category_id ? await db.from('system_categories').select('seeded_from').eq('id', r.system_category_id).maybeSingle() : { data: null };
  if (!isOneToOne(sys)) return true;
  const { data: ppl } = await db.from('rhythm_people').select('user_id').eq('rhythm_id', r.id);
  const team = r.team_id ? (await db.from('team_members').select('user_id').eq('team_id', r.team_id).is('left_on', null)).data ?? [] : [];
  const ids = [...new Set([...(ppl ?? []), ...team].map((x) => x.user_id))];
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
