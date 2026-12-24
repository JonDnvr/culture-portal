// Which drafted items an organization keeps. With Execute off (R11.8.4) it has
// action items only, so Miles may add no other kind from notes or a reply.

/** Capture is part of Practice (`rhythms_enabled`), whatever Execute says. */
export const canCapture = (org) => !!org?.rhythms_enabled;

/** The items whose kind the organization keeps, out of those the path may add. */
export const keptItems = (list, kinds, execute) =>
  (Array.isArray(list) ? list : []).filter((x) => (execute ? kinds : ['commitment']).includes(x?.kind));

/** The items asked for that the organization does not keep, to be told about. */
export const droppedItems = (list, kinds, execute) =>
  (Array.isArray(list) ? list : []).filter((x) => !execute && kinds.includes(x?.kind) && x.kind !== 'commitment');
