import React from 'react';
import PersonPicker from './PersonPicker.jsx';

/** The addresses typed or picked, one list, however they were separated. */
export const splitAddresses = (to) => String(to ?? '').split(/[,;\s]+/).filter(Boolean);

/**
 * Who an email goes to, the same in every email pop-up: the addresses, a
 * search to add one person by name or email, and buttons to add a team or
 * everyone. `people` is [{ userId, email, name, teamIds, off }]; someone with
 * `off` turned that kind of email off, shows as such, and isn't added by a team.
 */
export default function Recipients({ ctx, people, value, onChange, exclude = null, hint = null, id = 'shareTo' }) {
  const list = splitAddresses(value);
  const have = new Set(list.map((a) => a.toLowerCase()));
  const set = (addrs) => onChange(addrs.join(', '));
  const addOne = (email) => { if (email && !have.has(email.toLowerCase())) set([...list, email]); };
  const addMany = (teamId) => set([...list, ...(people ?? [])
    .filter((m) => !m.off && m.userId !== exclude && (teamId === 'all' || (m.teamIds ?? []).includes(teamId)))
    .map((m) => m.email).filter((e) => !have.has(e.toLowerCase()))]);
  // The person search everyone uses, over the people who have an address.
  const pickable = (people ?? []).map((m) => ({
    ...((ctx?.people ?? []).find((p) => p.user_id === m.userId) ?? {}), user_id: m.userId, display_name: m.name ?? m.email, email: m.email, off: m.off
  }));
  const listed = pickable.filter((p) => have.has(String(p.email).toLowerCase())).map((p) => p.user_id);
  const teams = (ctx?.teams ?? []).filter((t) => !t.archived);

  return (
    <div className="recipients">
      <label className="fl" htmlFor={id}>Send to</label>
      <textarea id={id} rows={3} placeholder="Email addresses, separated by commas" value={value} onChange={(e) => onChange(e.target.value)} />
      {hint && <p className="meta" style={{ marginTop: 4 }}>{hint}</p>}
      <div className="tagrow recipadd">
        <PersonPicker ctx={ctx} people={pickable} exclude={listed} onPick={(p) => addOne(p.email)}
          note={(p) => p.email} blocked={(p) => (p.off ? 'turned these emails off' : null)}
          onFree={addOne} freeTest={(t) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t) && !have.has(t.toLowerCase())}
          placeholder="Add a person: name or email…" label="Add a person by name or email" />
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
