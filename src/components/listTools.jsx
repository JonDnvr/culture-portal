import React, { useEffect, useMemo, useState } from 'react';
import { TeamScope, pad } from './ui.jsx';
import { RowViewSwitch } from './ListSocial.jsx';

export const ALL = 'All';

const PAGE = 10;

/**
 * The same three controls on every activity list: your team or the whole
 * organization, a search, and ten at a time with "See more". FilterBar shows them.
 *
 * Search always looks across the whole organization, whatever the toggle
 * says: someone searching for a name wants every match, not only their team's.
 * Every word typed has to appear somewhere in the record.
 */
export function useListTools({ ctx, rows, onTeam, text, q: qIn, setQ: setQIn, scoped = true }) {
  const team = scoped ? ctx.teams.find((t) => t.id === ctx.myTeamId) ?? null : null;
  const [scope, setScope] = useState('org');
  // A page with one search for several lists passes its own.
  const [qOwn, setQOwn] = useState('');
  const q = qIn ?? qOwn;
  const setQ = setQIn ?? setQOwn;
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => { setLimit(PAGE); }, [scope, q, rows.length]);

  const filtered = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      return rows.filter((r) => {
        const hay = text(r).toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    if (scope === 'team' && team) return rows.filter((r) => onTeam(r, team.id));
    return rows;
  }, [rows, q, scope, team?.id]);

  return {
    team, scope: team ? scope : 'org', setScope, q, setQ,
    searching: !!q.trim(),
    shown: filtered.slice(0, limit),
    total: filtered.length,
    hasMore: filtered.length > limit,
    more: () => setLimit((n) => n + PAGE)
  };
}

export function MoreButton({ tools }) {
  if (!tools.hasMore) return null;
  return (
    <div className="moreline">
      <button className="btn ghost" onClick={tools.more}>See more</button>
    </div>
  );
}

/** Everything a person might type to find a record, flattened to one string. */
export function searchable(ctx, parts) {
  return parts.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== '').join(' • ');
}

/** A behavior as it is searched for: its number, with and without padding, and its title. */
export function behaviorWords(b) {
  if (!b) return [];
  return [String(b.number), String(b.number).padStart(2, '0'), b.title, ...(b.values ?? []).map((v) => v.name), ...(b.categories ?? [])];
}

/** A "Show" checkbox, as Playbook's Systems and Rituals. */
export const Check = ({ on, set, children }) => (
  <label className="toggle small"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {children}</label>
);

/**
 * The one filter bar layout every list uses: search first, then each choice
 * as a dropdown ("Team: all"), then the Show boxes, Clear, and "n of m" on the
 * right. `picks` are { label, value, set, options: [[value, text]], all, aria };
 * a pick with fewer than two options stays hidden unless it is set. `shows`
 * are { label, on, set, def } (def: on or off after Clear). `extra` sits
 * before Clear, `right` just before the count.
 */
export function ListBar({ q, setQ, placeholder, picks = [], shows = [], extra = null, right = null, onClear, shown, total, unit = '', rows = false }) {
  const allOf = (p) => p.all ?? ALL;
  const changed = !!q || picks.some((p) => p.value !== allOf(p)) || shows.some((s) => !!s.on !== !!s.def) || !!onClear?.extra;
  const clear = () => { setQ?.(''); picks.forEach((p) => p.set(allOf(p))); shows.forEach((s) => s.set(!!s.def)); onClear?.(); };
  const visible = shows.filter((s) => !s.hidden);
  // `rows`: the row size switch sits under the filters, at the far left (R10.11).
  return (
    <>
    <div className="tablefilters">
      {setQ && <input type="search" className="field inline" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} aria-label={placeholder} />}
      {picks.filter((p) => p.options.length > 1 || p.value !== allOf(p) || p.always).map((p) => (
        <select key={p.label} className="field inline" value={p.value} onChange={(e) => p.set(e.target.value)} aria-label={p.aria ?? `Filter by ${p.label}`}>
          {!p.noAll && <option value={allOf(p)}>{p.label}: all</option>}
          {p.options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
      ))}
      {visible.length > 0 && <span className="meta">Show</span>}
      {visible.map((s) => <Check key={s.label} on={!!s.on} set={s.set}>{s.label}</Check>)}
      {extra}
      {changed && <button className="xlink" onClick={clear}>Clear</button>}
      {right && <span style={{ marginLeft: 'auto' }}>{right}</span>}
      {total !== undefined && <span className="meta" style={right ? undefined : { marginLeft: 'auto' }}>{shown} of {total}{unit}</span>}
    </div>
    {rows && <div className="execfilter rowswitchrow"><RowViewSwitch /></div>}
    </>
  );
}

/**
 * The filter bar Practice and Recognize share: search first, then each choice
 * as a dropdown ("Value: all"), then the Show boxes, Clear, and the count on
 * the right. With list tools it searches and scopes them (team as a dropdown).
 */
export function FilterBar({ ctx, term = ctx?.term, values = ctx?.values ?? [], behaviors = ctx?.behaviors ?? [], value, setValue, behavior, setBehavior,
  categories = ctx?.showCats ? ctx.categories : null, category, setCategory, q, setQ, noun, shown, total, extra, onClear, tools = null }) {
  const query = tools ? tools.q : q;
  const setQuery = tools ? tools.setQ : setQ;
  const active = query || value !== ALL || behavior !== ALL || (categories && category !== ALL);
  return (
    <div className="tablefilters">
      <input type="search" className="field inline" placeholder={`Search ${noun}`} value={query}
        onChange={(e) => setQuery(e.target.value)} aria-label="Search" />
      <select className="field inline" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Filter by value">
        <option value={ALL}>Value: all</option>
        {values.map((v) => <option key={v.id} value={v.name}>{v.name}</option>)}
      </select>
      {categories && (
        <select className="field inline" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
          <option value={ALL}>Category: all</option>
          {categories.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
        </select>
      )}
      <select className="field inline" value={behavior} onChange={(e) => setBehavior(e.target.value)} aria-label={`Filter by ${term.one}`}>
        <option value={ALL}>{term.One}: all</option>
        {behaviors.map((b) => <option key={b.id} value={b.id}>{pad(b.number)}. {b.title}</option>)}
      </select>
      {tools?.team && <TeamScope ctx={ctx} scope={tools.scope} setScope={tools.setScope} disabled={tools.searching} label="Whose" select />}
      {extra}
      {(active || onClear?.extra) && <button className="xlink" onClick={() => { setQuery(''); setValue(ALL); setBehavior(ALL); setCategory?.(ALL); onClear?.(); }}>Clear</button>}
      {(total !== undefined || tools) && <span className="meta" style={{ marginLeft: 'auto' }}>{tools && shown === undefined ? tools.total : shown} of {total}</span>}
    </div>
  );
}

/**
 * Session lists show the organization's recent window (Admin, What counts as
 * recent); the Older box shows the rest. `box` is null when nothing is older.
 */
export function useRecent(ctx, rows, at = (it) => it.held_at) {
  const days = ctx.org?.recent_days ?? 45;
  const [older, setOlder] = useState(false);
  const since = Date.now() - days * 86400000;
  const isOld = (it) => new Date(at(it)).getTime() < since;
  const oldCount = rows.filter(isOld).length;
  return {
    shown: older ? rows : rows.filter((r) => !isOld(r)), older, setOlder, isOld, oldCount, days,
    box: oldCount > 0 ? <Check on={older} set={setOlder}>Older ({oldCount})</Check> : null
  };
}
