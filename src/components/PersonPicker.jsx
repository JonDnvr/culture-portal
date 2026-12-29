import React, { useState } from 'react';
import { Avatar } from './ui.jsx';
import { Combo } from './SearchPick.jsx';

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
  const [typed, setTyped] = useState('');
  // Closed, a picker only needs its chosen person; the list is built when it opens
  // (a table can have one picker per row).
  const chosen = value ? (people ?? ctx.people ?? []).find((p) => p.user_id === value) ?? (ctx.people ?? []).find((p) => p.user_id === value) : null;
  const options = (words, raw) => {
    const skip = exclude instanceof Set ? exclude : new Set(exclude ?? []);
    const list = (people ?? pickablePeople(ctx)).filter((p) => !skip.has(p.user_id) && (!words || `${p.display_name ?? ''} ${p.email ?? ''}`.toLowerCase().includes(words))).slice(0, 30);
    const rows = [];
    if (noneLabel && !onPick && !words) rows.push({ key: 'none', selected: !value, pick: () => onChange?.(''), content: <span className="meta">{noneLabel}</span> });
    (onTeam ? teams ?? [] : []).filter((t) => t.ids.some((u) => !skip.has(u)) && (!words || String(t.name).toLowerCase().includes(words))).slice(0, 10).forEach((t) => {
      const n = t.ids.filter((u) => !skip.has(u)).length;
      rows.push({ key: `t:${t.id}`, pick: () => onTeam(t), content: <><span className="who2"><span className="teamdot" aria-hidden="true">◆</span>{t.name}</span><span className="meta">team · {n} {n === 1 ? 'person' : 'people'}</span></> });
    });
    list.forEach((p) => rows.push({
      key: p.user_id, selected: p.user_id === value, disabled: !!blocked?.(p), pick: () => (onPick ? onPick(p) : onChange?.(p.user_id)),
      content: <><span className="who2"><Avatar person={p} name={p.display_name} size={18} />{p.display_name}</span>{(blocked?.(p) || note?.(p)) && <span className="meta">{blocked?.(p) || note?.(p)}</span>}</>
    }));
    if (onFree && raw && (!freeTest || freeTest(raw)) && !list.some((p) => String(p.email ?? '').toLowerCase() === words)) {
      rows.push({ key: 'free', pick: () => onFree(raw), content: <><span>Add {raw}</span><span className="meta">not in the portal</span></> });
    }
    return rows;
  };
  const face = !onPick && chosen ? <span className="pickface"><Avatar person={chosen} name={chosen.display_name} size={compact ? 16 : 20} /></span> : null;
  return (
    <Combo options={options} shown={onPick ? '' : chosen?.display_name ?? ''} placeholder={placeholder} label={label} id={id} face={face}
      className={`personpicker${compact ? ' compact' : ''}`} inputClass={face ? 'haschosen' : ''} keep={!!(onPick || onTeam)} disabled={disabled} autoFocus={autoFocus}
      empty={typed.trim() ? 'Nobody by that name.' : 'Nobody left to add.'} onQuery={setTyped} />
  );
}
