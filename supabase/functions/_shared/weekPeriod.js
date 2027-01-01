/**
 * R11.31: a week belongs to the period whose dates hold it. A closed period
 * keeps its weeks, through its close date, editable with no expiry until it is
 * archived; later weeks are the next period's. Closing locks only the final
 * record. The database holds the same rule. The portal imports this through
 * src/lib/versions.js.
 */

/**
 * The version a week belongs to, and whether its weekly entry can be edited.
 * `versions` are one scope's quarters.
 */
export function weekPeriod(versions, week) {
  const version = (versions ?? []).find((v) => v.status === 'closed' && week >= v.starts_on && week <= v.ends_on)
    ?? (versions ?? []).find((v) => v.status === 'current' && week >= v.starts_on) ?? null;
  return { version, editable: !!version && !version.archived };
}

/** Does this version take entry for this week? */
export const weekEditable = (v, week) => weekPeriod([v].filter(Boolean), week).editable;

/**
 * Where a rock's code for a week belongs: { id } of the rock that takes it,
 * following a carried rock back or forward to the period holding the week, or
 * { id: null, startsOn } when none does (startsOn: the rock's period hasn't begun).
 */
export function codeHome(rock, week, versions, rocks) {
  const of = (r) => (versions ?? []).find((v) => v.id === r?.version_id);
  let r = rock, v = of(r);
  if (!v) return { id: rock.id };
  while (week < v.starts_on) {
    const from = rocks.find((x) => x.id === r.carried_from);
    if (!of(from)) break;
    r = from; v = of(from);
  }
  while (v.status === 'closed' && week > v.ends_on && r.state === 'carried') {
    const to = rocks.find((x) => x.carried_from === r.id);
    if (!of(to)) break;
    r = to; v = of(to);
  }
  if (!r.archived && weekEditable(v, week)) return { id: r.id };
  const own = of(rock);
  return { id: null, startsOn: own.status !== 'closed' && week < own.starts_on ? own.starts_on : null };
}

/**
 * codeHome for one person's rocks, read with the server's client: a Map from
 * each rock's id. Another rock takes their code only if they own or made it,
 * as entry in the portal would require.
 */
export async function codeHomes(admin, orgId, userId, rocks, week) {
  const out = new Map(rocks.map((r) => [r.id, { id: r.id }]));
  if (!rocks.length) return out;
  const { data: versions } = await admin.from('period_versions').select('id, status, starts_on, ends_on, archived')
    .eq('org_id', orgId).eq('scope', 'rocks').eq('kind', 'quarter');
  if (!(versions ?? []).some((v) => v.status === 'current' && v.starts_on > week)) return out;
  const { data: all } = await admin.from('items').select('id, version_id, state, archived, carried_from, owner_id, created_by')
    .eq('org_id', orgId).eq('kind', 'rock');
  for (const r of rocks) {
    const mine = (all ?? []).find((x) => x.id === r.id);
    if (!mine) continue;
    const home = codeHome(mine, week, versions, all);
    const to = home.id && all.find((x) => x.id === home.id);
    out.set(r.id, to && to.id !== r.id && to.owner_id !== userId && to.created_by !== userId ? { id: null, startsOn: null } : home);
  }
  return out;
}
