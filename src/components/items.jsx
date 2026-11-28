import React, { useEffect, useMemo, useState } from 'react';
import { Modal, confirmAction } from './ui.jsx';
import { RichTextArea, Rich } from './RichText.jsx';
import { saveItem, deleteItem, listItemEvents, draftItem } from '../lib/api.js';

/* ------------------------------------------------------------ names */

// Each org can rename every kind, as it renames behaviors (Admin → Names).
export const DEFAULT_LABELS = {
  theme: ['Theme', 'Themes'], initiative: ['Initiative', 'Initiatives'], outcome: ['Outcome', 'Outcomes'],
  measure: ['Measure', 'Measures'],
  goal: ['Goal', 'Goals'], rock: ['Rock', 'Rocks'], issue: ['Issue', 'Issues'],
  commitment: ['Commitment', 'Commitments'], decision: ['Decision', 'Decisions']
};
export const KIND_ORDER = ['rock', 'issue', 'commitment', 'decision'];

export function labelsFor(org) {
  const custom = org?.item_labels ?? {};
  const out = {};
  for (const [k, [one, many]] of Object.entries(DEFAULT_LABELS)) {
    const c = custom[k];
    out[k] = { one: (c?.[0] || one).trim(), many: (c?.[1] || many).trim() };
  }
  return out;
}

export const STATES = {
  goal: [['open', 'Open'], ['done', 'Hit'], ['dropped', 'Dropped']],
  rock: [['open', 'Open'], ['done', 'Done'], ['dropped', 'Dropped'], ['carried', 'Carried forward']],
  issue: [['open', 'Open'], ['working', 'Working'], ['solved', 'Solved'], ['dropped', 'Dropped']],
  commitment: [['open', 'Open'], ['done', 'Done'], ['cancelled', 'Cancelled']],
  decision: [['open', 'Stands'], ['dropped', 'Replaced']]
};
export const CLOSED = new Set(['done', 'cancelled', 'dropped', 'solved', 'carried']);
export const isOpen = (i) => !CLOSED.has(i.state);

const OUTCOME_TEXT = {
  kept: 'Kept', kept_moved: 'Kept, moved in time', cancelled_in_time: 'Cancelled in time',
  late: 'Done late', missed: 'Missed'
};

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
export const fmtDay = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');
export const quarterLabel = (d) => {
  if (!d) return '';
  const x = new Date(`${d}T12:00:00`);
  return `Q${Math.floor(x.getMonth() / 3) + 1} ${x.getFullYear()}`;
};

/** Everyone who can own something, by name. */
export function ownerChoices(ctx) {
  return [...(ctx.people ?? [])].filter((p) => p.in_org !== false && p.user_id)
    .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name)));
}

/** Every theme, initiative, measure and item has an owner; this picks one. */
export function OwnerSelect({ ctx, id, value, onChange }) {
  const people = ownerChoices(ctx);
  const known = people.some((p) => p.user_id === value);
  return (
    <select id={id} className="field" value={known ? value : ''} onChange={(e) => onChange(e.target.value)}>
      <option value="" disabled>Choose an owner…</option>
      {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
    </select>
  );
}

export const hasOwner = (ctx, userId) => ownerChoices(ctx).some((p) => p.user_id === userId);

export function personName(ctx, userId) {
  if (!userId) return '';
  const p = (ctx.people ?? []).find((x) => x.user_id === userId);
  return p?.display_name || p?.name || 'Someone';
}

/** The one-word state shown on a row. */
export function StateChip({ item }) {
  let text = (STATES[item.kind] ?? []).find(([v]) => v === item.state)?.[1] ?? item.state;
  let cls = CLOSED.has(item.state) ? 'st-closed' : 'st-open';
  if (item.kind === 'commitment' && item.outcome) {
    text = OUTCOME_TEXT[item.outcome] ?? text;
    cls = ['late', 'missed'].includes(item.outcome) ? 'st-bad' : 'st-good';
  } else if (item.kind === 'commitment' && isOpen(item) && item.due_on && item.due_on < today()) {
    text = 'Overdue'; cls = 'st-bad';
  } else if (item.kind === 'rock' && isOpen(item) && item.status_code) {
    text = { G: 'On sched', Y: 'Issues', R: 'Blocked', C: 'Complete' }[item.status_code];
    cls = { G: 'st-good', Y: 'st-warn', R: 'st-bad', C: 'st-closed' }[item.status_code];
  }
  return <span className={`statechip ${cls}`}>{text}</span>;
}

/** One line in any list of items. */
export function ItemRow({ ctx, item, labels, onOpen, children, showKind = true, onState }) {
  const bits = [];
  if (item.owner_id) bits.push(personName(ctx, item.owner_id));
  if (item.due_on) bits.push(`due ${fmtDay(item.due_on)}`);
  if (item.kind === 'rock' && item.quarter_start) bits.push(quarterLabel(item.quarter_start));
  if (item.kind === 'issue' && item.issue_type && item.issue_type !== 'blocker') bits.push(item.issue_type === 'idea' ? 'Idea' : 'Insight');
  if (item.is_draft) bits.push('draft');
  return (
    <div className="row itemrow">
      <button className="itemopen" onClick={() => onOpen(item)}>
        {showKind && <span className={`kindtag k-${item.kind}`}>{labels[item.kind].one}</span>}
        <span className="t">{item.title}</span>
        <span className="meta">{bits.join(' · ')}</span>
      </button>
      <div className="rowactions">{children}{onState
        ? <button className="chipbtn" onClick={() => onState(item)} title="Open in its list"><StateChip item={item} /></button>
        : <StateChip item={item} />}</div>
    </div>
  );
}

/* ------------------------------------------------------------ the editor */

const LEVELS = [['person', 'Just the people on it'], ['team', 'My team'], ['org', 'Everyone in the org']];

/**
 * Create or edit any item. `seed` fills a new one: { kind, parent_id,
 * source_iteration_id, theme_id, ... }. Fields shown depend on the kind.
 */
export function ItemDialog({ ctx, item, seed, strategy, items, onClose, onSaved }) {
  const labels = labelsFor(ctx.org);
  const isNew = !item?.id;
  const [f, setF] = useState(() => ({
    kind: 'commitment', level: 'person', state: 'open', owner_id: ctx.userId, behavior_ids: [],
    ...(seed ?? {}), ...(item ?? {})
  }));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const L = labels[f.kind];

  useEffect(() => { if (!isNew) listItemEvents(item.id).then(setEvents).catch(() => setEvents([])); }, []);

  const themes = (strategy?.themes ?? []).filter((t) => t.active);
  const initiatives = (strategy?.initiatives ?? []).filter((i) => i.active);
  const parents = (items ?? []).filter((x) => x.id !== f.id && isOpen(x) && (
    f.kind === 'commitment' ? ['rock', 'issue', 'decision'].includes(x.kind)
      : f.kind === 'rock' ? x.kind === 'goal'
        : f.kind === 'goal' ? x.kind === 'goal'
          : f.kind === 'decision' ? x.kind === 'issue' : false));
  const people = [...(ctx.people ?? [])].filter((p) => p.in_org !== false)
    .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name)));
  const canGoal = ctx.canLead;

  // Miles drafts the fields from what's typed so far. Nothing is saved.
  const [drafting, setDrafting] = useState(false);
  const [draftNote, setDraftNote] = useState('');
  const draft = async () => {
    setDrafting(true); setErr(''); setDraftNote('');
    try {
      const form = { title: f.title, details: f.body, due_on: f.due_on, done_means: f.done_means, issue_type: f.issue_type,
        owner: personName(ctx, f.owner_id), theme: strategy?.themes?.find((t) => t.id === f.theme_id)?.title };
      const r = await draftItem(ctx.org.id, f.kind, form);
      setF((x) => ({ ...x, ...Object.fromEntries(Object.entries(r.fields ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '')), source: x.id ? x.source : 'coach' }));
      setDraftNote(r.note ? `Miles: ${r.note}` : 'Miles filled in the fields. Check them, then Save.');
    } catch (e) { setErr(e.message); } finally { setDrafting(false); }
  };

  const save = async () => {
    setErr('');
    if (!String(f.title ?? '').trim()) { setErr('Give it a title.'); return; }
    if (!hasOwner(ctx, f.owner_id)) { setErr('Choose an owner. Every item has one.'); return; }
    if (f.kind === 'commitment' && !f.due_on) { setErr('A commitment needs a date.'); return; }
    if (f.kind === 'rock' && !f.initiative_id && !f.theme_id && themes.length) { setErr(`Pick the ${labels.initiative.one.toLowerCase()} or ${labels.theme.one.toLowerCase()} this moves.`); return; }
    setBusy(true);
    try {
      const row = { ...f, team_id: f.level === 'team' ? (f.team_id || ctx.myTeamId) : f.team_id };
      if (f.level === 'team' && !row.team_id) throw new Error("You're not on a team yet, so this can't be a team item.");
      const saved = await saveItem(ctx.org.id, row);
      onSaved?.(saved);
      onClose();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  const remove = async () => {
    if (!(await confirmAction({ title: `Delete this ${L.one.toLowerCase()}?`, body: 'Its history goes with it. Closing it keeps the record instead.' }))) return;
    try { await deleteItem(item.id); onSaved?.(null); onClose(); } catch (e) { setErr(e.message); }
  };

  const themeOf = (initId) => initiatives.find((i) => i.id === initId)?.theme_id;

  return (
    <Modal title={isNew ? `New ${L.one.toLowerCase()}` : L.one} onClose={onClose} wide
      footer={<>
        {!isNew && <button className="btn ghost danger" onClick={remove} style={{ marginRight: 'auto' }}>Delete</button>}
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      {isNew && (
        <div className="tabs sub" role="group" aria-label="Kind">
          {KIND_ORDER.filter((k) => k !== 'goal' || canGoal).map((k) => (
            <button key={k} className="tab" aria-pressed={f.kind === k}
              onClick={() => setF({ ...f, kind: k, state: 'open', level: ['goal', 'rock', 'decision'].includes(k) ? 'org' : 'person' })}>{labels[k].one}</button>
          ))}
        </div>
      )}

      <div className="createdline meta">
        {isNew
          ? <>Created by you, today{f.source_iteration_id ? ', from this session' : ''}.</>
          : <>Created by {personName(ctx, f.created_by) || 'someone'} on {new Date(f.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
            {f.source === 'coach' ? ', with Miles' : ''}
            {sessionOf(ctx, f.source_iteration_id) ? <>, from {sessionOf(ctx, f.source_iteration_id)}</> : ''}.</>}
        {f.state !== 'carried' && (
          <button className="btn ghost small milesdraft" onClick={draft} disabled={drafting}
            title="Miles fills in the fields from what you've typed. Nothing is saved until you press Save.">
            {drafting ? 'Miles is drafting…' : 'Draft with Miles'}
          </button>
        )}
      </div>
      {draftNote && <p className="meta draftnote">{draftNote}</p>}
      <label className="fl" htmlFor="it-title">{L.one}</label>
      <input id="it-title" className="field" value={f.title ?? ''} onChange={set('title')} autoFocus={isNew}
        placeholder={{ commitment: 'What, in a few words', rock: 'A milestone due this quarter', goal: 'A target on a measure',
          issue: 'What is in the way, or worth deciding', decision: 'What was decided' }[f.kind]} />

      <div className="grid2">
        <div>
          <label className="fl" htmlFor="it-owner">{f.kind === 'issue' ? 'Owns solving it' : f.kind === 'decision' ? 'Decided by' : 'Owner'}</label>
          <OwnerSelect ctx={ctx} id="it-owner" value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} />
        </div>
        {['commitment', 'rock'].includes(f.kind) && (
          <div>
            <label className="fl" htmlFor="it-due">{f.kind === 'rock' ? 'Due (inside the quarter)' : 'By when'}</label>
            <input id="it-due" type="date" className="field" value={f.due_on ?? ''} onChange={set('due_on')} />
          </div>
        )}
        {f.kind === 'issue' && (
          <div>
            <label className="fl" htmlFor="it-type">Type</label>
            <select id="it-type" className="field" value={f.issue_type ?? 'blocker'} onChange={set('issue_type')}>
              <option value="blocker">Blocker</option><option value="idea">Idea</option><option value="insight">Insight</option>
            </select>
          </div>
        )}
        {f.kind === 'goal' && (
          <div>
            <label className="fl" htmlFor="it-period">Horizon</label>
            <select id="it-period" className="field" value={f.period_kind ?? 'year'} onChange={set('period_kind')}>
              <option value="quarter">This quarter</option><option value="year">This year</option><option value="three_year">Three years</option>
            </select>
          </div>
        )}
        {!isNew && (
          <div>
            <label className="fl" htmlFor="it-state">State</label>
            <select id="it-state" className="field" value={f.state} onChange={set('state')}>
              {(STATES[f.kind] ?? []).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </div>
        )}

      </div>

      {f.kind === 'rock' && initiatives.length > 0 && (
        <>
          <label className="fl" htmlFor="it-init">{labels.initiative.one} it moves</label>
          <select id="it-init" className="field" value={f.initiative_id ?? ''} onChange={(e) => setF({ ...f, initiative_id: e.target.value, theme_id: themeOf(e.target.value) })}>
            <option value="">Choose…</option>
            {themes.map((t) => (
              <optgroup key={t.id} label={t.title}>
                {initiatives.filter((i) => i.theme_id === t.id).map((i) => (
                  <option key={i.id} value={i.id}>{i.is_default ? `${t.title} (no ${labels.initiative.one.toLowerCase()} yet)` : `${i.title} · ${i.year}`}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </>
      )}
      {['issue', 'goal'].includes(f.kind) && themes.length > 0 && (
        <>
          <label className="fl" htmlFor="it-theme">{labels.theme.one}{f.kind === 'issue' ? ', optional; it can be set later' : ''}</label>
          <select id="it-theme" className="field" value={f.theme_id ?? ''} onChange={set('theme_id')}>
            <option value="">None yet</option>
            {themes.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </>
      )}
      {parents.length > 0 && (
        <>
          <label className="fl" htmlFor="it-parent">{f.kind === 'commitment' ? 'Toward' : f.kind === 'decision' ? 'Solves' : 'Under'}, optional</label>
          <select id="it-parent" className="field" value={f.parent_id ?? ''} onChange={set('parent_id')}>
            <option value="">Nothing</option>
            {parents.map((p) => <option key={p.id} value={p.id}>{labels[p.kind].one}: {p.title}</option>)}
          </select>
        </>
      )}
      {f.kind === 'rock' && (
        <>
          <label className="fl" htmlFor="it-done">Done means</label>
          <input id="it-done" className="field" value={f.done_means ?? ''} onChange={set('done_means')} placeholder="One measurable sentence" />
        </>
      )}
      {f.kind === 'goal' && (
        <div className="grid2">
          <div>
            <label className="fl" htmlFor="it-measure">Measure</label>
            <select id="it-measure" className="field" value={f.measure_id ?? ''} onChange={set('measure_id')}>
              <option value="">None</option>
              {(ctx.measures ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
          <div>
            <label className="fl" htmlFor="it-target">Target</label>
            <input id="it-target" className="field" value={f.target ?? ''} onChange={set('target')} placeholder="e.g. 48,000 or more" />
          </div>
        </div>
      )}

      <label className="fl" htmlFor="it-behavior">{ctx.term.one[0].toUpperCase() + ctx.term.one.slice(1)} it serves, optional</label>
      <select id="it-behavior" className="field" value={f.behavior_ids?.[0] ?? ''} onChange={(e) => setF({ ...f, behavior_ids: e.target.value ? [e.target.value] : [] })}>
        <option value="">None</option>
        {(ctx.behaviors ?? []).filter((b) => !b.archived).map((b) => <option key={b.id} value={b.id}>{String(b.number).padStart(2, '0')} {b.title}</option>)}
      </select>

      <label className="fl" htmlFor="it-level">Who can see it</label>
      <select id="it-level" className="field" value={f.level} onChange={set('level')}>
        {LEVELS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
      <p className="meta">Admins, the champion, and leaders on the owner's team always can.</p>

      <label className="fl">{f.kind === 'issue' ? 'Description' : 'Details'}, optional</label>
      <RichTextArea value={f.body ?? ''} onChange={(v) => setF((x) => ({ ...x, body: v }))} rows={4}
        placeholder={f.kind === 'issue' ? 'The decision in one sentence, what you have tried, what you think, what you want from the group' : ''} />
      {f.kind === 'decision' && <p className="meta">Say why, and the options set aside.</p>}

      {err && <p className="err" role="alert">{err}</p>}

      {!isNew && events && (
        <div className="history">
          <div className="fl">History</div>
          {events.map((e) => <HistoryLine key={e.id} ctx={ctx} e={e} />)}
        </div>
      )}
    </Modal>
  );
}

function HistoryLine({ ctx, e }) {
  const who = personName(ctx, e.by) || 'The system';
  const when = new Date(e.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const via = e.via === 'coach' ? ' with Miles' : e.via === 'email' ? ' by email' : '';
  const text = {
    created: 'created it',
    state: `changed it from ${e.from_val} to ${e.to_val}`,
    due: `moved the date from ${fmtDay(e.from_val) || 'none'} to ${fmtDay(e.to_val) || 'none'}${e.in_time === false ? ' (after the date had passed)' : ''}`,
    owner: `handed it from ${personName(ctx, e.from_val) || 'nobody'} to ${personName(ctx, e.to_val) || 'nobody'}`,
    track: `marked it ${e.to_val === 'on' ? 'on track' : e.to_val === 'off' ? 'off track' : 'not set'}`,
    title: `renamed it from "${e.from_val}"`,
    body: 'edited the details'
  }[e.kind] ?? e.kind;
  return <div className="meta histline">{when} · {who} {text}{via}</div>;
}

/** The read-only body, for a list that expands. */
export function ItemBody({ item }) {
  return item.body ? <Rich text={item.body} /> : null;
}

/** Items in a set, grouped by kind in the standard order. */
export function useGrouped(items) {
  return useMemo(() => {
    const g = {};
    for (const k of KIND_ORDER) g[k] = [];
    for (const i of items ?? []) g[i.kind]?.push(i);
    return g;
  }, [items]);
}

/** What you owe now: your open commitments due within a week or overdue. */
export function owedCount(items, userId) {
  const soon = new Date(Date.now() + 7 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
  return (items ?? []).filter((i) => i.kind === 'commitment' && i.owner_id === userId && isOpen(i) && !i.is_draft
    && i.due_on && i.due_on <= soon).length;
}

/** "Weekly LTM, Nov 25": the ritual or system run an item was raised in. */
export function sessionOf(ctx, iterationId) {
  if (!iterationId) return null;
  const it = (ctx.activity?.iterations ?? []).find((x) => x.id === iterationId);
  if (!it) return 'a session';
  const name = it.ritual?.name ?? (ctx.rituals ?? []).find((r) => r.id === it.ritual_id)?.name ?? 'a session';
  return `${name}, ${new Date(it.held_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}
