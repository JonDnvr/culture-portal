/**
 * The owner of anything (R11.30): the same picker everywhere, with "Nobody" as a saved choice and as what shows when
 * empty. `keepOne` leaves Nobody out where someone has to own it: a private or one-to-one item, or an open round.
 */
import React from 'react';
import PersonPicker from './PersonPicker.jsx';
import { ownerChoices } from './CloseOptions.jsx';

export default function OwnerField({ ctx, id, value, onChange, keepOne = false, compact = false, label = 'Owner' }) {
  return <PersonPicker ctx={ctx} id={id} compact={compact} people={ownerChoices(ctx)} value={value || null} label={label}
    noneLabel={keepOne ? null : 'Nobody'} placeholder={keepOne ? 'Choose an owner…' : 'Nobody'}
    onChange={(v) => { if (v) onChange(v); else if (!keepOne) onChange(null); }} />;
}
