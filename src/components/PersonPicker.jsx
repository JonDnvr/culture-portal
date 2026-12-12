import React, { useRef, useState } from 'react';
import { Avatar } from './ui.jsx';

/** Everyone in the organization who can be picked, by name. */
/** Each team with the people on it now, for a picker that can add a whole team. */
export const pickableTeams = (ctx) => (ctx.teams ?? []).map((t) => ({
  id: t.id, name: t.name,
  ids: (ctx.teamMembers ?? []).filter((m) => m.team_id === t.id && !m.left_on).map((m) => m.user_id)
})).filter((t) => t.ids.length).sort((a, b) => String(a.name).localeCompare(String(b.name)));

export const pickablePeople = (ctx) => [...(ctx.people ?? [])].filter((p) => p.user_id && p.in_org !== false)
  .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name)));

/**
 * The one way to pick a person: type part of a name (or email) and choose
 * from the list, each with their picture.
 *
 * Single: `value` is the chosen user id and `onChange(id)` changes it;
 * `noneLabel` offers a way back to nobody. Shown closed, it reads as the
 * chosen person, or `placeholder`.
 * Adding: `onPick(person)` takes each choice and the box clears for the next
 * (invite, add to a team, add to a list); `exclude` leaves people out.
 * `note(p)` adds a word on the right; `blocked(p)` greys one out with that
 * word. `onFree(text)` offers whatever was typed (an email address) as is.
 * `compact` draws it small, for a table cell. `teams` (from pickableTeams)
 * with `onTeam(team)` offers whole teams above the people.
 */
export default function PersonPicker({
  ctx, people = null, value = null, onChange, onPick, exclude = null, noneLabel = null, placeholder = 'Find someone…',
  note = null, blocked = null, onFree = null, teams = null, onTeam = null, freeTest = null, id, label, compact = false, disabled = false, autoFocus = false
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const input = useRef(null);
  // Closed, a picker only needs its chosen person; the list is built when it opens
  // (a table can have one picker per row).
  const chosen = value ? (people ?? ctx.people ?? []).find((p) => p.user_id === value) ?? (ctx.people ?? []).find((p) => p.user_id === value) : null;
  const all = open ? (people ?? pickablePeople(ctx)) : [];
  const skip = exclude instanceof Set ? exclude : new Set(exclude ?? []);
  const words = q.trim().toLowerCase();
  const list = all.filter((p) => !skip.has(p.user_id) && (!words || `${p.display_name ?? ''} ${p.email ?? ''}`.toLowerCase().includes(words))).slice(0, 30);
  const teamList = open && onTeam ? (teams ?? []).filter((t) => t.ids.some((u) => !skip.has(u)) && (!words || String(t.name).toLowerCase().includes(words))).slice(0, 10) : [];
  const free = onFree && q.trim() && (!freeTest || freeTest(q.trim())) && !list.some((p) => String(p.email ?? '').toLowerCase() === words) ? q.trim() : null;
  const pick = (p) => {
    if (blocked?.(p)) return;
    if (onPick) { onPick(p); setQ(''); input.current?.focus(); return; }
    onChange?.(p ? p.user_id : '');
    setQ(''); setOpen(false);
  };
  const shown = open ? q : (onPick ? q : chosen?.display_name ?? '');
  return (
    <div className={`picker personpicker${compact ? ' compact' : ''}`} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setOpen(false); setQ(''); } }}>
      {!onPick && chosen && !open && <span className="pickface"><Avatar person={chosen} name={chosen.display_name} size={compact ? 16 : 20} /></span>}
      <input ref={input} id={id} type="search" className={`field inline${!onPick && chosen && !open ? ' haschosen' : ''}`} aria-label={label ?? placeholder}
        placeholder={chosen && !onPick ? chosen.display_name : placeholder} value={shown} disabled={disabled} autoFocus={autoFocus}
        onFocus={() => { setOpen(true); setQ(''); }} onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); const p = list.find((x) => !blocked?.(x)); if (words && p) pick(p); else if (free) { onFree(free); setQ(''); } }
          if (e.key === 'Escape') { setOpen(false); setQ(''); e.currentTarget.blur(); }
        }} />
      {open && (
        <div className="pickerlist" role="listbox">
          {noneLabel && !onPick && (
            <button type="button" role="option" aria-selected={!value} className="pickeropt" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(null)}>
              <span className="meta">{noneLabel}</span>
            </button>
          )}
          {teamList.map((t) => (
            <button key={`t:${t.id}`} type="button" role="option" aria-selected="false" className="pickeropt"
              onMouseDown={(e) => e.preventDefault()} onClick={() => { onTeam(t); setQ(''); input.current?.focus(); }}>
              <span className="who2"><span className="teamdot" aria-hidden="true">◆</span>{t.name}</span>
              <span className="meta">team · {t.ids.filter((u) => !skip.has(u)).length} {t.ids.filter((u) => !skip.has(u)).length === 1 ? 'person' : 'people'}</span>
            </button>
          ))}
          {list.map((p) => (
            <button key={p.user_id} type="button" role="option" aria-selected={p.user_id === value} className="pickeropt" disabled={!!blocked?.(p)}
              onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
              <span className="who2"><Avatar person={p} name={p.display_name} size={18} />{p.display_name}</span>
              {(blocked?.(p) || note?.(p)) && <span className="meta">{blocked?.(p) || note?.(p)}</span>}
            </button>
          ))}
          {free && (
            <button type="button" role="option" aria-selected="false" className="pickeropt" onMouseDown={(e) => e.preventDefault()} onClick={() => { onFree(free); setQ(''); }}>
              <span>Add {free}</span><span className="meta">not in the portal</span>
            </button>
          )}
          {!list.length && !teamList.length && !free && <p className="meta" style={{ margin: 6 }}>{words ? 'Nobody by that name.' : 'Nobody left to add.'}</p>}
        </div>
      )}
    </div>
  );
}
