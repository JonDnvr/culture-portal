import React, { useState } from 'react';
import { combineRocks } from '../lib/api.js';
import OwnerField, { hasOwner } from './OwnerField.jsx';
import { combinedDone, widerView } from '../lib/reviews.js';
import { Modal, useToast, Grow } from './ui.jsx';
import { labelsFor } from './items.jsx';
import { FootErr } from './StrategyForms.jsx';
import SearchPick from './SearchPick.jsx';

/**
 * Two planned rocks become one (R11.9.1). `keep` stays, with the title, owner
 * and "done means" set here; the other is archived and its work moves across.
 */
export default function CombineDialog({ ctx, keep, others, onClose, onDone }) {
  const labels = labelsFor(ctx.org);
  const rock = labels.rock.one.toLowerCase();
  const [otherId, setOtherId] = useState(others[0]?.id);
  const [title, setTitle] = useState(keep.title);
  const [owner, setOwner] = useState(keep.owner_id);
  const [typed, setTyped] = useState(null);   // until typed in, "done means" follows the choice
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const other = others.find((r) => r.id === otherId) ?? others[0];
  if (!other) return null;
  const done = typed ?? combinedDone(keep, other);

  const save = async () => {
    setErr('');
    if (!title.trim()) { setErr('Give it a title.'); return; }
    if (!hasOwner(ctx, owner)) { setErr(`Choose an owner. Every ${rock} has one.`); return; }
    setBusy(true);
    try {
      await combineRocks(keep.id, other.id, { title: title.trim(), ownerId: owner, doneMeans: done });
      toast('Combined.');
      await onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title={`Combine ${labels.rock.many.toLowerCase()}`} onClose={onClose}
      footer={<>
        <FootErr err={err} />
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? 'Combining…' : 'Combine'}</button>
      </>}>
      <p className="meta">Keeping: {keep.title}</p>
      <label className="fl" htmlFor="cb-other">Combine with</label>
      <SearchPick id="cb-other" value={other.id} onChange={setOtherId} label="Combine with" items={others.map((r) => ({ id: r.id, name: r.title }))} />
      <label className="fl" htmlFor="cb-title">Title of the combined {rock}</label>
      <Grow oneLine id="cb-title" className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
      <label className="fl" htmlFor="cb-owner">Owner</label>
      <OwnerField ctx={ctx} id="cb-owner" value={owner} onChange={setOwner} />
      <label className="fl" htmlFor="cb-done">Done means</label>
      <textarea id="cb-done" className="field" rows={3} value={done} onChange={(e) => setTyped(e.target.value)} />
      <p>"{other.title}" is archived, and its {labels.commitment.many.toLowerCase()}, {labels.issue.many.toLowerCase()} and attachments move to this one.</p>
      {widerView(keep, other) && (
        <p>{keep.level === 'org' ? 'Everyone in the organization' : (ctx.teams ?? []).find((t) => t.id === keep.team_id)?.name ?? 'Its team'} will then see its description and attachments.</p>
      )}
    </Modal>
  );
}
