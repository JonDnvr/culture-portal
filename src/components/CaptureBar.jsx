import React, { useEffect, useState } from 'react';
import { useToast } from './ui.jsx';
import { labelsFor, keepsKind } from '../lib/itemCore.js';
import { ItemDialog } from './items.jsx';
import { PostForm } from './lazy.jsx';
import { MilesAsk } from './MilesAskButton.jsx';

/**
 * Under every ritual being run: add an issue, commitment, decision or award
 * from it, open its notes, or ask Miles. Items save as soon as they're added
 * and are tied to the run when it's saved.
 */
export function CaptureBar({ ctx, ritual, added, onAdded, onNotes, notesOpen, oneToOne = false, own = false, pair = null, itemsOnly = false }) {
  const labels = labelsFor(ctx.org);
  const [open, setOpen] = useState(null);
  const toast = useToast();
  useEffect(() => { PostForm.preload(); }, []);   // it opens over a session in progress
  const mine = added.filter((x) => x.ritualId === (ritual?.id ?? null));
  const behaviorIds = ritual && !ritual.applies_to_all
    ? ctx.behaviors.filter((b) => (b.rituals ?? []).some((x) => x.id === ritual.id)).map((b) => b.id)
    : [itemsOnly ? null : ctx.org.weekly_behavior_id].filter(Boolean);
  const kinds = ['issue', 'decision', 'commitment', ...(itemsOnly ? ['rock'] : [])].filter((k) => keepsKind(ctx.org, k));
  if (itemsOnly && !kinds.length) return null;
  return (
    <div className="capturebar">
      <div className="caprow">
        <span className="meta">{itemsOnly ? 'Add:' : 'Add from this block:'}</span>
        {kinds.map((k) => (
          <button key={k} type="button" className="capadd" onClick={() => setOpen({ kind: k })}>+ {labels[k].one}</button>
        ))}
        {!itemsOnly && (
          <>
            <button type="button" className="capadd" onClick={() => setOpen({ kind: 'award' })}>+ Award</button>
            <button type="button" className="capadd" aria-pressed={!!notesOpen} onClick={onNotes}>Notes</button>
          </>
        )}
        {!itemsOnly && ctx.openMiles && (
          <MilesAsk className="atend" onClick={() => ctx.openMiles()} />
        )}
      </div>
      {mine.length > 0 && (
        <ul className="plainlist capadded">
          {mine.map((x) => <li key={x.id}><span className={`kindtag k-${x.kind}`}>{x.kind === 'award' ? 'Award' : labels[x.kind].one}</span> {x.title}</li>)}
        </ul>
      )}
      {open && open.kind !== 'award' && (
        <ItemDialog ctx={ctx} item={null} seed={{ kind: open.kind, level: own ? 'private' : oneToOne ? 'person' : 'org', ...(pair ? { requested_by: pair } : {}), behavior_ids: behaviorIds, title: '' }}
          strategy={ctx.strategy} items={ctx.items} onClose={() => setOpen(null)}
          onSaved={(saved) => { if (saved?.id) onAdded({ id: saved.id, kind: saved.kind, title: saved.title, ritualId: ritual?.id ?? null }); ctx.refreshItems?.(); }} />
      )}
      {open?.kind === 'award' && (
        <PostForm ctx={ctx} kind="recognition" toast={toast} onClose={() => setOpen(null)}
          onDone={() => { setOpen(null); onAdded({ id: `a${Date.now()}`, kind: 'award', title: 'Recognition posted', ritualId: ritual?.id ?? null }); ctx.refreshActivity(); }} />
      )}
    </div>
  );
}
