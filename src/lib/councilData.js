/**
 * The council loop's server calls (R12.0). Row level security decides which
 * sessions and notes come back, and who may write. Server only.
 */
import { supabase } from './supabase.js';
import { periodBounds } from './council.js';

// Long id lists go in pieces, so no address gets too long.
const pieces = (ids, n = 100) => Array.from({ length: Math.ceil(ids.length / n) }, (_, i) => ids.slice(i * n, (i + 1) * n));

async function inPieces(ids, query) {
  const got = await Promise.all(pieces(ids).map(query));
  for (const r of got) if (r.error) throw new Error(r.error.message);
  return got.flatMap((r) => r.data);
}

export const listCouncilNotes = (iterationIds) =>
  inPieces(iterationIds, (ids) => supabase.from('council_notes').select('*').in('iteration_id', ids));

/**
 * Save one note. `was` is what it said when you last saw it: if it says
 * something else now, nothing is written and `conflict` is true, with the note
 * as it stands.
 */
export async function saveCouncilNote({ iterationId, themeId, question, body, was, topic = null }) {
  const { data, error } = await supabase.rpc('save_council_note', {
    p_iteration: iterationId, p_theme: themeId, p_question: question, p_body: body, p_was: was, ...(topic ? { p_topic: topic } : {})
  });
  if (error) throw new Error(/row-level security|permission denied/.test(error.message) ? "You can't write notes on this session." : error.message);
  return data;
}

/** Notes as others write them. `onReady` runs once connected, to catch anything missed. */
export function watchCouncilNotes(iterationId, onRow, onReady) {
  const ch = supabase.channel(`council:${iterationId}:${Math.random().toString(36).slice(2)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'council_notes', filter: `iteration_id=eq.${iterationId}` }, (p) => onRow(p.new))
    .subscribe((status) => { if (status === 'SUBSCRIBED') onReady?.(); });
  return () => { supabase.removeChannel(ch); };
}

/**
 * The Team Councils you can open in a period, and the ids of the ritual runs
 * inside them (`childOf`: run id to session id).
 */
export async function listCouncilSessions(orgId, systemIds, range) {
  if (!systemIds.length) return { sessions: [], childOf: {} };
  const { since, before } = periodBounds(range);
  const { data, error } = await supabase.from('iterations')
    .select('id, held_at, team_id, rhythm_id, about_rhythm_id, system_category_id, status, is_draft, archived, parent_id')
    .eq('org_id', orgId).in('system_category_id', systemIds).is('parent_id', null).eq('is_draft', false)
    .gte('held_at', since).lt('held_at', before).order('held_at', { ascending: false });
  if (error) throw new Error(error.message);
  const kids = await inPieces(data.map((x) => x.id), (ids) => supabase.from('iterations').select('id, parent_id').in('parent_id', ids));
  return { sessions: data, childOf: Object.fromEntries(kids.map((k) => [k.id, k.parent_id])) };
}
