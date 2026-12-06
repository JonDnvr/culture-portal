import React, { useState } from 'react';
import { Avatar, findPerson } from './ui.jsx';

/** The addresses typed or picked, one list, however they were separated. */
export const splitAddresses = (to) => String(to ?? '').split(/[,;\s]+/).filter(Boolean);

/**
 * Who an email goes to, the same in every email pop-up: the addresses, a
 * search to add one person by name or email, and buttons to add a team or
 * everyone. `people` is [{ userId, email, name, teamIds, off }]; someone with
 * `off` turned that kind of email off, shows as such, and isn't added by a team.
 */
export default function Recipients({ ctx, people, value, onChange, exclude = null, hint = null, id = 'shareTo' }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const list = splitAddresses(value);
  const have = new Set(list.map((a) => a.toLowerCase()));
  const set = (addrs) => onChange(addrs.join(', '));
  const addOne = (email) => { if (email && !have.has(email.toLowerCase())) set([...list, email]); setQ(''); };
  const addMany = (teamId) => set([...list, ...(people ?? [])
    .filter((m) => !m.off && m.userId !== exclude && (teamId === 'all' || (m.teamIds ?? []).includes(teamId)))
    .map((m) => m.email).filter((e) => !have.has(e.toLowerCase()))]);
  const words = q.trim().toLowerCase();
  const found = words ? (people ?? [])
    .filter((m) => !have.has(m.email.toLowerCase()) && `${m.name ?? ''} ${m.email}`.toLowerCase().includes(words))
    .sort((a, b) => String(a.name ?? a.email).localeCompare(String(b.name ?? b.email))).slice(0, 8) : [];
  const typed = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q.trim()) && !have.has(words) ? q.trim() : null;
  const teams = (ctx?.teams ?? []).filter((t) => !t.archived);

  return (
    <div className="recipients">
      <label className="fl" htmlFor={id}>Send to</label>
      <textarea id={id} rows={3} placeholder="Email addresses, separated by commas" value={value} onChange={(e) => onChange(e.target.value)} />
      {hint && <p className="meta" style={{ marginTop: 4 }}>{hint}</p>}
      <div className="tagrow recipadd">
        <div className="picker" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
          <input type="search" className="field inline" aria-label="Add a person by name or email" placeholder="Add a person: name or email…"
            value={q} onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); const m = found.find((x) => !x.off); if (m) addOne(m.email); else if (typed) addOne(typed); }
              if (e.key === 'Escape') setOpen(false);
            }} />
          {open && words && (
            <div className="pickerlist" role="listbox">
              {found.map((m) => (
                <button key={m.email} type="button" role="option" aria-selected="false" className="pickeropt" disabled={m.off}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => addOne(m.email)}>
                  <span className="who2"><Avatar person={findPerson(ctx?.people, { id: m.userId, name: m.name })} name={m.name ?? m.email} size={18} />{m.name ?? m.email}</span>
                  <span className="meta">{m.off ? 'turned these emails off' : m.email}</span>
                </button>
              ))}
              {typed && !found.some((m) => m.email.toLowerCase() === typed.toLowerCase()) && (
                <button type="button" role="option" aria-selected="false" className="pickeropt" onMouseDown={(e) => e.preventDefault()} onClick={() => addOne(typed)}>
                  <span>Add {typed}</span><span className="meta">not in the portal</span>
                </button>
              )}
              {!found.length && !typed && <p className="meta" style={{ margin: 6 }}>Nobody by that name. Type a full address to add it.</p>}
            </div>
          )}
        </div>
        {(people ?? []).length > 0 && (
          <>
            <span className="meta">or add</span>
            {teams.map((t) => <button key={t.id} type="button" className="btn ghost small" onClick={() => addMany(t.id)}>{t.name}</button>)}
            <button type="button" className="btn ghost small" onClick={() => addMany('all')}>Everyone{ctx?.org?.name ? ` in ${ctx.org.name}` : ''}</button>
          </>
        )}
      </div>
    </div>
  );
}
