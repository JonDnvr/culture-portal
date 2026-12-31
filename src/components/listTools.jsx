import React, { useEffect, useMemo, useState } from 'react';
import { pad } from './ui.jsx';
import { RowViewSwitch } from './ListSocial.jsx';
import SearchPick from './SearchPick.jsx';

export const ALL = 'All';

const PAGE = 10;

/**
 * The same three controls on every activity list: your team or the whole
 * organization, a search, and ten at a time with "See more".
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

  // Older rows come without their text. Reaching one, or searching, loads it.
  const slim = (r) => (r.r ?? r.row ?? r).slim;
  const wants = (!!q.trim() && rows.some(slim)) || filtered.slice(0, limit).some(slim);
  useEffect(() => { if (wants) ctx.ensure?.('history').catch(() => {}); }, [wants]);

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
 * before Clear, `right` just before the count. Under them, on one row: the row
 * size switch at the far left (`rows`), `lead` beside it, and `add` (the
 * list's + button) at the far right.
 */
export function ListBar({ q, setQ, placeholder, picks = [], shows = [], extra = null, right = null, onClear, shown, total, unit = '', rows = false, lead = null, add = null }) {
  const allOf = (p) => p.all ?? ALL;
  const changed = !!q || picks.some((p) => p.value !== allOf(p)) || shows.some((s) => !!s.on !== !!s.def) || !!onClear?.extra;
  const clear = () => { setQ?.(''); picks.forEach((p) => p.set(allOf(p))); shows.forEach((s) => s.set(!!s.def)); onClear?.(); };
  const visible = shows.filter((s) => !s.hidden);
  return (
    <>
    <div className="tablefilters">
      {setQ && <input type="search" className="field inline" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} aria-label={placeholder} />}
      {picks.filter((p) => p.options.length > 1 || p.value !== allOf(p) || p.always).map((p) => (p.find ? (
        <SearchPick key={p.label} items={p.options.map(([v, t]) => ({ id: String(v), name: t }))} value={p.value === allOf(p) ? '' : String(p.value)}
          disabled={p.disabled} label={p.aria ?? `Filter by ${p.label}`} placeholder={`${p.label}…`} noneLabel={p.noAll ? null : `${p.label}: all`}
          onChange={(id) => p.set(id === '' ? allOf(p) : p.options.find(([v]) => String(v) === id)[0])} />
      ) : (
        <select key={p.label} className="field inline" value={p.value} disabled={p.disabled} onChange={(e) => p.set(e.target.value)} aria-label={p.aria ?? `Filter by ${p.label}`}>
          {!p.noAll && <option value={allOf(p)}>{p.label}: all</option>}
          {p.options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
      )))}
      <span className="boxbreak" aria-hidden="true" />
      {visible.length > 0 && <span className="meta">Show</span>}
      {visible.map((s) => <Check key={s.label} on={!!s.on} set={s.set}>{s.label}</Check>)}
      {extra}
      {changed && <button className="xlink clearfilters" onClick={clear}>Clear</button>}
      {right && <span style={{ marginLeft: 'auto' }}>{right}</span>}
      {total !== undefined && <span className="meta tally" style={right ? undefined : { marginLeft: 'auto' }}>{shown} of {total}{unit}</span>}
    </div>
    {(rows || lead || add) && <div className="execfilter">{rows && <RowViewSwitch />}{lead}{add && <span className="rowadd">{add}</span>}</div>}
    </>
  );
}

/**
 * The dropdowns the Practice and Recognize lists share, for ListBar: value,
 * category, behavior, and with list tools the team (off while searching,
 * which always looks across the whole organization). `f` holds the choices.
 */
export function behaviorPicks(ctx, f, tools = null) {
  const teams = tools?.team ? ctx.myTeams ?? [] : [];
  return [
    { find: true, label: 'Value', value: f.value, set: f.setValue, options: (ctx.values ?? []).map((v) => [v.name, v.name]) },
    ...(ctx.showCats ? [{ find: true, label: 'Category', value: f.category, set: f.setCategory, options: ctx.categories.map((c) => [c.name, c.name]) }] : []),
    { find: true, label: ctx.term.One, value: f.behavior, set: f.setBehavior, options: (ctx.behaviors ?? []).map((b) => [b.id, `${pad(b.number)}. ${b.title}`]) },
    ...(teams.length ? [{ find: true, label: 'Team', value: tools.scope === 'team' ? ctx.myTeamId : 'org', all: 'org', always: true, disabled: tools.searching,
      set: (id) => { if (id === 'org') tools.setScope('org'); else { ctx.setViewTeam(id); tools.setScope('team'); } }, options: teams.map((t) => [t.id, t.name]) }] : [])
  ];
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
  const wants = older && rows.some((r) => r.slim);
  useEffect(() => { if (wants) ctx.ensure?.('history').catch(() => {}); }, [wants]);
  return {
    shown: older ? rows : rows.filter((r) => !isOld(r)), older, setOlder, isOld, oldCount, days,
    box: oldCount > 0 ? <Check on={older} set={setOlder}>Older ({oldCount})</Check> : null
  };
}
