/**
 * The one way to choose from a longer list (R11.24): closed, the box reads as
 * the choice; opening it, you type and the matching list follows. Arrow keys,
 * Enter, and Escape work, and a screen reader hears a combobox. The list hangs
 * from the page, not the box, so a dialog or a table never cuts it off.
 *
 * `Combo` is the behavior (PersonPicker uses it too); `SearchPick` is the
 * common case, a list of the organization's own records.
 */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const MOST = 80;

/** Where the list goes: under the box, or over it where there is more room. */
function placeFor(input) {
  const r = input.getBoundingClientRect();
  const vv = window.visualViewport;
  const vw = document.documentElement.clientWidth;
  const top = vv?.offsetTop ?? 0, bottom = top + (vv?.height ?? window.innerHeight);
  const width = Math.min(Math.max(r.width, 240), vw - 16);
  const left = Math.max(8, Math.min(r.left, vw - 8 - width));
  const under = bottom - r.bottom - 10, over = r.top - top - 10;
  return under >= 220 || under >= over
    ? { left, width, top: r.bottom + 2, maxHeight: Math.max(120, Math.min(300, under)) }
    : { left, width, bottom: window.innerHeight - r.top + 2, maxHeight: Math.max(120, Math.min(300, over)) };
}

/**
 * `options(words)` returns what matches: { key, content, group?, selected?,
 * disabled?, pick }. `shown` is what the closed box reads, `keep` leaves the
 * list open after a pick (adding several), `face` sits inside the closed box.
 */
export function Combo({ options, shown = '', placeholder, label, id, className = '', inputClass = '', face = null, keep = false, disabled = false, autoFocus = false, empty = 'Nothing matches.', onQuery }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(null);
  const [at, setAt] = useState(null);
  const input = useRef(null);
  const list = useRef(null);
  const listId = useId();

  const words = q.trim().toLowerCase();
  const all = open ? options(words, q.trim()) : [];
  const rows = all.slice(0, MOST);
  const live = rows.map((o, i) => (o.disabled ? null : i)).filter((i) => i !== null);
  // Typing picks the first match out; otherwise the choice already made.
  const current = active !== null && live.includes(active) ? active
    : words ? live[0] ?? -1 : live.find((i) => rows[i].selected) ?? -1;

  const close = () => { setOpen(false); setQ(''); setActive(null); onQuery?.(''); };
  const show = () => { if (!disabled && !open) { setOpen(true); setActive(null); } };
  const choose = (o) => {
    if (!o || o.disabled) return;
    o.pick();
    // A dialog counts this as a change, so leaving it asks first.
    input.current?.dispatchEvent(new CustomEvent('cp-changed', { bubbles: true }));
    if (keep) { setQ(''); setActive(null); input.current?.focus(); } else close();
  };

  useLayoutEffect(() => {
    if (!open || !input.current) return undefined;
    const place = (e) => { if (!e || e.target !== list.current) setAt(placeFor(input.current)); };
    place();
    const vv = window.visualViewport;
    window.addEventListener('resize', place); document.addEventListener('scroll', place, true); vv?.addEventListener('resize', place);
    return () => { window.removeEventListener('resize', place); document.removeEventListener('scroll', place, true); vv?.removeEventListener('resize', place); };
  }, [open]);

  useEffect(() => { if (open && current >= 0) list.current?.querySelector(`[data-i="${current}"]`)?.scrollIntoView?.({ block: 'nearest' }); }, [current, open]);

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { show(); return; }
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const n = live.indexOf(current);
      setActive(live[n < 0 ? (step > 0 ? 0 : live.length - 1) : (n + step + live.length) % live.length] ?? null);
    } else if (e.key === 'Enter') {
      if (!open) return;
      e.preventDefault();
      if (current >= 0) choose(rows[current]);
    } else if (e.key === 'Escape' && open) {
      // Closes the list only, not the dialog around it.
      e.preventDefault(); e.stopPropagation(); close();
    }
  };

  // Rows in order, with a heading where the group changes.
  const groups = [];
  rows.forEach((o, i) => {
    const last = groups[groups.length - 1];
    if (last && last.name === (o.group ?? null)) last.rows.push([o, i]);
    else groups.push({ name: o.group ?? null, rows: [[o, i]] });
  });
  const option = ([o, i]) => (
    <button key={o.key} type="button" role="option" id={`${listId}-${i}`} data-i={i} tabIndex={-1}
      aria-selected={!!o.selected} disabled={o.disabled} className={i === current ? 'pickeropt active' : 'pickeropt'}
      onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (i !== current) setActive(i); }} onClick={() => choose(o)}>
      {o.content}
    </button>
  );

  return (
    <div className={`picker ${className}`} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && !list.current?.contains(e.relatedTarget)) close(); }}>
      {!open && face}
      <input ref={input} id={id} type="text" role="combobox" autoComplete="off" className={`field inline ${inputClass}`}
        aria-label={label ?? placeholder} aria-expanded={open} aria-controls={open ? listId : undefined} aria-autocomplete="list"
        aria-activedescendant={open && current >= 0 ? `${listId}-${current}` : undefined}
        placeholder={open && shown && !keep ? shown : placeholder} value={open ? q : shown} disabled={disabled} autoFocus={autoFocus}
        title={open ? undefined : shown || undefined}
        onFocus={show} onClick={show} onKeyDown={onKeyDown}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(null); onQuery?.(e.target.value); }} />
      {open && at && createPortal(
        <div ref={list} className="pickerlist floating" style={at} onMouseDown={(e) => e.preventDefault()}>
          <div id={listId} role="listbox" aria-label={label ?? placeholder}>
            {groups.map((g, n) => (g.name
              ? <div key={`${g.name}-${n}`} role="group" aria-label={g.name}><p className="partlabel" aria-hidden="true">{g.name}</p>{g.rows.map(option)}</div>
              : <React.Fragment key={`-${n}`}>{g.rows.map(option)}</React.Fragment>))}
          </div>
          {!rows.length && <p className="meta pickernote" role="status">{empty}</p>}
          {all.length > rows.length && <p className="meta pickernote">Type to narrow the list.</p>}
        </div>, document.body)}
    </div>
  );
}

/**
 * `items`: { id, name, group?, note?, search?, disabled? } in the order to show
 * them, groups together. `value` is the chosen id and `onChange(id)` changes
 * it; `noneLabel` is the way back to nothing (onChange('')). With `onPick`
 * instead, each choice is taken and the box clears for the next.
 */
export default function SearchPick({ items = [], value = '', onChange, onPick, noneLabel = null, placeholder = 'Find…', label, id, compact = false, disabled = false, autoFocus = false, empty }) {
  const chosen = value ? items.find((x) => x.id === value) : null;
  const options = (words) => {
    const match = items.filter((x) => !words || `${x.name} ${x.search ?? ''} ${x.group ?? ''}`.toLowerCase().includes(words));
    const rows = match.map((x) => ({
      key: x.id, group: x.group, selected: x.id === value, disabled: x.disabled, pick: () => (onPick ?? onChange)(x.id),
      content: <><span>{x.name}</span>{x.note && <span className="meta">{x.note}</span>}</>
    }));
    if (noneLabel && !words && !onPick) rows.unshift({ key: ' none', selected: !value, pick: () => onChange(''), content: <span className="meta">{noneLabel}</span> });
    return rows;
  };
  return (
    <Combo options={options} shown={onPick ? '' : chosen?.name ?? (value ? '' : noneLabel ?? '')} placeholder={placeholder} label={label} id={id}
      className={compact ? 'searchpick compact' : 'searchpick'} keep={!!onPick} disabled={disabled} autoFocus={autoFocus} empty={empty} />
  );
}
