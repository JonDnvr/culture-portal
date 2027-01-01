/**
 * A behavior's one owner (R11.30): their name and face, or "None". A leader can claim one nobody owns, once; a
 * champion or admin sets or changes it in the edit form. The database holds both rules.
 */
import React, { useState } from 'react';
import { boardCall } from '../lib/api.js';
import { personName } from './items.jsx';
import { useToast, Avatar } from './ui.jsx';

export const canOwn = (ctx, b) => !!ctx.canLead && !b.owner_id && !b.archived && !(b.is_example && ctx.org?.has_example_content);

export default function BehaviorOwner({ ctx, b, label = true, claim = true }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const person = b.owner_id ? (ctx.people ?? []).find((p) => p.user_id === b.owner_id) : null;
  const name = b.owner_id ? personName(ctx, b.owner_id) || 'Someone' : 'None';
  const own = async () => {
    setBusy(true);
    // Someone may have claimed it first: say so, and show who.
    try { await boardCall('claim_behavior', { p_behavior: b.id }); toast('It’s yours.'); }
    catch (e) { toast(e.message); }
    await ctx.reload?.();
    setBusy(false);
  };
  return (
    <span className="bowner">
      {label && <span className="meta">Owner </span>}
      {person && <Avatar person={person} name={name} size={18} />} <span>{name}</span>
      {claim && canOwn(ctx, b) && <> <button type="button" className="btn ghost small" disabled={busy} onClick={(e) => { e.stopPropagation(); own(); }}>Own this</button></>}
    </span>
  );
}
