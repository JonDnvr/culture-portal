import { pad, confirmAction, confirmDelete } from './ui.jsx';
import { updateRitual, deleteRitual, removePlacement } from '../lib/api.js';

/**
 * Removes a ritual from the organization, after asking. Its recorded
 * iterations stay in the record; the practice session is never deleted,
 * because This Week depends on it.
 */
export async function dropRitual(ctx, r, toast) {
  const how = await confirmDelete({ name: `the ritual "${r.name}"`, canArchive: !r.archived && !r.applies_to_all,
    body: `It comes off every ${ctx.term.one} it is applied to. Sessions already recorded stay in the record.` });
  if (!how) return false;
  if (how === 'archive') {
    try { await updateRitual(r.id, { archived: true }); toast("Ritual archived. Playbook's Archived box shows it again."); await ctx.reload(); }
    catch (e) { toast(e.message); }
    return false;
  }
  try { await deleteRitual(r.id); toast('Ritual deleted.'); await ctx.reload(); return true; }
  catch (e) { toast(e.message); return false; }
}

/** Takes a behavior out of a system, after asking. Recorded runs stay. */
export async function dropPlacement(ctx, b, s, p, toast) {
  const ok = await confirmAction({
    title: `Remove ${pad(b.number)}. ${b.title} from ${s?.name ?? p.system}?`,
    body: 'Its template for this system goes with it. Runs already recorded stay in the record. This cannot be undone.', action: 'Remove'
  });
  if (!ok) return false;
  try { await removePlacement(p.id); toast('Removed from the system.'); await ctx.reload(); return true; }
  catch (e) { toast(e.message); return false; }
}
