/**
 * What an emailed record says (R11.30), read only through the sender's own sign-in, so row level security decides what
 * there is to send. The dialog and the share-story function both use it. A draft, or anything only some people can see
 * (a private item, a one-to-one, a private team or rhythm), is never emailed: its link can be copied instead.
 */
const TABLE = { item: 'items', theme: 'themes', measure: 'measures', behavior: 'behaviors', value: 'values_', ritual: 'rituals',
  system: 'system_categories', rhythm: 'rhythms', iteration: 'iterations', story: 'stories', recognition: 'recognitions', award: 'award_grants' };
export const SENDABLE = Object.keys(TABLE);
const WORDS = { item: 'Item', theme: 'Theme', measure: 'Measure', behavior: 'Behavior', value: 'Value', ritual: 'Ritual', system: 'System',
  rhythm: 'Rhythm', iteration: 'Session', story: 'Story', recognition: 'Recognition', award: 'Award' };
const ITEM_WORDS = { rock: 'Rock', goal: 'Goal', issue: 'Issue', commitment: 'Action item', decision: 'Decision' };
const day = (d) => new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : '');

/** Returns null when the sender can't read it; { blocked } when it may only be linked; otherwise what to send. */
export async function readForShare(db, kind, id) {
  const table = TABLE[kind];
  if (!table) return null;
  const { data: r } = await db.from(table).select('*').eq('id', id).maybeSingle();
  if (!r) return null;
  const { data: org } = await db.from('organizations').select('name, accent, item_labels, behavior_label').eq('id', r.org_id).maybeSingle();
  const label = kind === 'item' ? org?.item_labels?.[r.kind]?.[0] || ITEM_WORDS[r.kind] || WORDS.item
    : kind === 'behavior' ? org?.behavior_label || WORDS.behavior
      : kind === 'theme' ? org?.item_labels?.theme?.[0] || WORDS.theme : WORDS[kind];
  const out = { orgId: r.org_id, org, kind, label, title: '', text: '', facts: [], behaviorIds: [], teamId: null, blocked: false };
  const rhythm = async (rid) => (await db.from('rhythms').select('name, visibility, audience').eq('id', rid).maybeSingle()).data;
  const narrow = (x) => !x || !(x.visibility === 'org' || x.audience === 'org');

  if (r.is_draft) out.blocked = true;
  if (kind === 'item' && (r.level === 'private' || r.level === 'person')) out.blocked = true;
  if (r.team_id && ['item', 'rhythm', 'iteration'].includes(kind)) {
    const { data: t } = await db.from('teams').select('private').eq('id', r.team_id).maybeSingle();
    if (!t || t.private) out.blocked = true;
    else out.teamId = r.team_id;
  }
  if (kind === 'rhythm' && narrow(r)) out.blocked = true;
  if (kind === 'iteration') {
    for (const rid of [r.rhythm_id, r.about_rhythm_id]) if (rid && narrow(await rhythm(rid))) out.blocked = true;
    const { data: own } = await db.rpc('is_own_time', { p_system: r.system_category_id, p_ritual: r.ritual_id, p_parent: r.parent_id });
    if (own) out.blocked = true;
    // Something said about a private item goes no further than the item does.
    if (r.about_item_id) {
      const { data: a } = await db.from('items').select('level, is_draft').eq('id', r.about_item_id).maybeSingle();
      if (!a || a.is_draft || a.level === 'private' || a.level === 'person') out.blocked = true;
    }
  }

  out.title = kind === 'behavior' ? `${r.number}. ${r.title}` : r.title ?? r.name ?? r.recipient ?? r.recipient_name ?? label;
  out.text = r.body ?? r.description ?? r.practice ?? r.success_outcome ?? r.note ?? r.citation ?? r.notes ?? '';
  if (kind === 'iteration') {
    const { data: s } = r.system_category_id ? await db.from('system_categories').select('name').eq('id', r.system_category_id).maybeSingle() : { data: null };
    const { data: ri } = !s && r.ritual_id ? await db.from('rituals').select('name').eq('id', r.ritual_id).maybeSingle() : { data: null };
    out.title = s?.name ?? ri?.name ?? label;
    if (r.held_at) out.facts.push(['Date', day(r.held_at)]);
  }
  if (r.owner_id) {
    const { data: name } = await db.rpc('member_name', { p_org: r.org_id, p_user: r.owner_id });
    if (name) out.facts.push(['Owner', name]);
  }
  if (kind === 'item') {
    if (r.due_on) out.facts.push(['Due', day(r.due_on)]);
    if (r.state) out.facts.push(['Status', cap(r.state)]);
    out.behaviorIds = r.behavior_ids ?? [];
  }
  if ((kind === 'story' || kind === 'recognition') && r.behavior_id) out.behaviorIds = [r.behavior_id];
  if (out.behaviorIds.length) {
    const { data: bs } = await db.from('behaviors').select('number, title').in('id', out.behaviorIds);
    out.behaviors = (bs ?? []).sort((a, b) => a.number - b.number).map((b) => `${b.number}. ${b.title}`);
  }
  return out;
}
