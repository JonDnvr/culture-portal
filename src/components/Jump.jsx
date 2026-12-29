import React, { useEffect, useMemo, useRef, useState } from 'react';
import { labelsFor, keepsKind } from '../lib/itemCore.js';

/**
 * Ctrl+K (Cmd+K on a Mac): jump to any page, behavior, item, ritual, rhythm,
 * theme or measure by name (R10.8). Arrow keys move, Enter opens, Esc closes.
 */
// The pages in this person's own menu, under the names the menu gives them.
const pagesFor = (ctx, labels) => {
  const on = !!ctx.org?.execute_enabled || !!ctx.viewOnly?.('execute');
  return [['home', 'Home'], ['clarity', 'Name'], ['cadence', 'Practice'], ['execute', on ? 'Execute' : 'Measures'], ['connection', 'Recognize'],
    ctx.canLead && ['conviction', 'Survey'], ['mine', labels.commitment.many], ['wall', 'Awards'], ['inbox', 'Inbox'], ctx.canEdit && ['admin', 'Admin']].filter(Boolean);
};

export default function Jump({ ctx }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef(null);

  useEffect(() => {
    const key = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === 'Escape') setOpen(false);
    };
    const ask = () => setOpen(true);
    window.addEventListener('keydown', key);
    window.addEventListener('cp-jump', ask);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('cp-jump', ask); };
  }, []);
  useEffect(() => { if (open) { setQ(''); setAt(0); setTimeout(() => input.current?.focus(), 0); } }, [open]);

  const all = useMemo(() => {
    if (!open) return [];
    const labels = labelsFor(ctx.org);
    const term = ctx.term?.one ? ctx.term.one[0].toUpperCase() + ctx.term.one.slice(1) : 'Behavior';
    return [
      ...pagesFor(ctx, labels).map(([v, name]) => ({ kind: 'Page', name, go: () => ctx.goto(v) })),
      ...(ctx.behaviors ?? []).map((b) => ({ kind: term, name: `${String(b.number).padStart(2, '0')} ${b.title}`, go: () => ctx.openBehavior(b.id) })),
      ...(ctx.items ?? []).filter((i) => i.kind !== 'notice' && !i.archived && (keepsKind(ctx.org, i.kind) || ctx.viewOnly?.('execute'))).map((i) => ({ kind: labels[i.kind]?.one ?? 'Item', name: i.title, go: () => window.dispatchEvent(new CustomEvent('cp-item', { detail: { id: i.id } })) })),
      ...(ctx.rituals ?? []).map((r) => ({ kind: 'Ritual', name: r.name, go: () => ctx.openRecord('ritual', r.id) })),
      ...(ctx.rhythms ?? []).map((r) => ({ kind: 'Rhythm', name: r.name, go: () => ctx.openRecord('rhythm', r.id) })),
      ...(ctx.strategy?.themes ?? []).filter((t) => t.active !== false && (keepsKind(ctx.org, 'theme') || ctx.viewOnly?.('execute'))).map((t) => ({ kind: labels.theme?.one ?? 'Theme', name: t.title, go: () => ctx.openTied({ kind: 'theme', id: t.id, name: t.title }) })),
      ...(ctx.measures ?? []).filter((m) => m.active !== false).map((m) => ({ kind: labels.measure?.one ?? 'Measure', name: m.name, go: () => ctx.openTied({ kind: 'measure', id: m.id, name: m.name }) }))
    ].filter((x) => x.name);
  }, [open, ctx.behaviors, ctx.items, ctx.rituals, ctx.rhythms, ctx.strategy, ctx.measures]);

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = (words.length ? all.filter((x) => words.every((w) => `${x.name} ${x.kind}`.toLowerCase().includes(w))) : all.filter((x) => x.kind === 'Page')).slice(0, 12);
  if (!open) return null;
  const go = (x) => { setOpen(false); x?.go(); };
  return (
    <div className="scrim jumpscrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="jump" role="dialog" aria-label="Search any term, or jump to a page">
        <input ref={input} className="field" value={q} placeholder="Search any term, or jump to a page below." aria-label="Search any term, or jump to a page below."
          onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min(n + 1, hits.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(n - 1, 0)); }
            if (e.key === 'Enter') { e.preventDefault(); go(hits[at]); }
          }} />
        <ul className="jumplist" role="listbox">
          {hits.map((x, n) => (
            <li key={`${x.kind}-${x.name}-${n}`} role="option" aria-selected={n === at}>
              <button type="button" onMouseEnter={() => setAt(n)} onClick={() => go(x)}><span className="kindword">{x.kind}</span> {x.name}</button>
            </li>
          ))}
          {!hits.length && <li className="meta" style={{ padding: '8px 10px' }}>Nothing by that name.</li>}
        </ul>
        <p className="meta jumpfoot">↑ ↓ to move · Enter to open · Esc to close</p>
      </div>
    </div>
  );
}
