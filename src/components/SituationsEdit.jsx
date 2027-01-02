/**
 * The situations for "Practice on real situations", changed before a Launch (R11.34): on the Launch step and on the
 * ritual's page. What is saved here is what the next Launch starts with.
 */
import React, { useState } from 'react';
import { updateRitual, setSlotSettings } from '../lib/api.js';
import { SituationRows, cleanGroups } from './GroupSettings.jsx';
import { Modal, useToast } from './ui.jsx';

const READY_MADE = ['A date about to slip', 'The disagreement nobody said', 'Fast or right'];

/** The ritual that uses situations, and the list a run of it starts with. */
export const situationsRitual = (ctx) => (ctx.allRituals ?? ctx.rituals ?? []).find((r) => r.library_key === 'dyc_situations' && !r.archived);
export function situationsNow(ctx, ritual) {
  const launch = (ctx.systems ?? []).find((s) => s.seeded_from === 'culture_launch');
  const slot = (ritual.slots ?? []).find((s) => s.system_category_id === launch?.id && Array.isArray(s.settings?.situations));
  return { list: slot?.settings.situations ?? ritual.settings?.situations ?? [], slot };
}
export const readyMade = (list) => list.length === READY_MADE.length && list.every((x, i) => x.title === READY_MADE[i]);

export default function SituationsEdit({ ctx, ritual: given = null, small = true }) {
  const toast = useToast();
  const ritual = given ?? situationsRitual(ctx);
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(false);
  // Whoever may edit the ritual today.
  if (!ritual || !(ctx.canEdit || (ctx.canLead && ritual.created_by === ctx.userId))) return null;
  const now = situationsNow(ctx, ritual);
  const save = async () => {
    setBusy(true);
    try {
      const own = cleanGroups({ situations: list }).situations;
      if (!own) { toast('Add at least one situation.'); setBusy(false); return; }
      await updateRitual(ritual.id, { settings: { ...ritual.settings, situations: own } });
      // A system that holds its own list would still start with that one.
      if (now.slot) await setSlotSettings(now.slot.id, { ...now.slot.settings, situations: own });
      await ctx.reload?.();
      toast('Saved. The next Launch starts with these.');
      setList(null);
    } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return (
    <span className="sitedit">
      <button type="button" className={small ? 'btn ghost small' : 'btn ghost'} onClick={() => setList(now.list)}>Edit the situations</button>
      <span className="meta">{readyMade(now.list) ? 'Three ready-made ones until you change them.' : 'Your own. The next Launch starts with these.'}</span>
      {list && (
        <Modal title="Situations to practice on" wide onClose={() => setList(null)}
          footer={<><button type="button" className="btn ghost" onClick={() => setList(null)}>Cancel</button>
            <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
          <p className="meta">{readyMade(list) ? 'These three are ready-made. Change them to yours, or keep them.' : 'Use situations that really happen here, without names.'} The next Launch starts with what you save.</p>
          <SituationRows ctx={ctx} ritualId={ritual.id} id="sit-edit" list={list} list_={list} onChange={setList} />
        </Modal>
      )}
    </span>
  );
}
