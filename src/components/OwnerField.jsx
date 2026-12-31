/**
 * The owner of anything (R11.30): the same picker everywhere. "None" is only a state, before a first owner is set or
 * after an owner leaves. The list never offers it, so a set owner can only be changed to another person.
 */
import React from 'react';
import PersonPicker from './PersonPicker.jsx';
import { ownerChoices } from './CloseOptions.jsx';

export default function OwnerField({ ctx, id, value, onChange, compact = false, label = 'Owner' }) {
  return <PersonPicker ctx={ctx} id={id} compact={compact} people={ownerChoices(ctx)} value={value || null} label={label}
    placeholder="None" onChange={(v) => { if (v) onChange(v); }} />;
}

/** New items, themes, initiatives, outcomes, and measures need an owner who is in the organization. */
export const hasOwner = (ctx, userId) => ownerChoices(ctx).some((p) => p.user_id === userId);
