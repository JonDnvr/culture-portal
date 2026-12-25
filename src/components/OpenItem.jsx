import React from 'react';
import { ItemDialog } from './items.jsx';

/** The item dialog as every list opens it: an item, or `{ seed }` for a new one. Nothing until `open` is set. */
export default function OpenItem({ ctx, open, onClose, onSaved = () => ctx.refreshItems?.(), strategy = ctx.strategy, items = ctx.items }) {
  if (!open) return null;
  return <ItemDialog ctx={ctx} item={open.seed ? null : open} seed={open.seed} strategy={strategy} items={items} onClose={onClose} onSaved={onSaved} />;
}
