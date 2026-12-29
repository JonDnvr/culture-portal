import React, { useEffect, useLayoutEffect, useState } from 'react';
import { Icon } from './icons.jsx';
import { Modal, confirmAction, confirmDelete, N, Empty, showToast, Tag, Crumbs, MoreMenu, copyLink, Box } from './ui.jsx';
import PersonPicker from './PersonPicker.jsx';
import { CloseOptions, closeOptionsError, ownerChoices, BehaviorPick, CheckDate, ValuePick } from './CloseOptions.jsx';
import { RichTextArea, Rich } from './RichText.jsx';
import { saveItem, setDecisionRight, addComment, deleteItem, undoEmailChange, listMilesEvents } from '../lib/api.js';
import { useSharedRecord, RecordParts, Ties, RecordSide, TiedBox } from './RecordShell.jsx';
import Section from './Section.jsx';
import { SocialBar, Activity, canProposeOn } from './Activity.jsx';
import { Proposals } from './Proposals.jsx';
import { StepsOnPage } from './IssueWork.jsx';
import { RoundMenu } from './Round.jsx';
import { DecisionCheck } from './DecisionCheck.jsx';
import { RowSocial, markSeen, clickOpen } from './ListSocial.jsx';
import { StrategyDialog, MeasureDialog, FootErr, useMilesFill } from './StrategyForms.jsx';
import { keepsKind, DEFAULT_LABELS, KIND_ORDER, labelsFor, STATES, PRIORITY, CLOSED, isOpen, ISSUE_TYPE, checkDue, CHECK_RESULT, personName, DECISION_RIGHTS, rightName, canSetRight } from '../lib/itemCore.js';
import { ViewOnlyBar } from '../views/Off.jsx';
import { CODES } from '../lib/periods.js';
import { fmtDay, fmtDayTime, todayISO } from '../lib/dates.js';
import { ListBar } from './listTools.jsx';
import { categoriesOf } from '../lib/categories.js';
import OpenItem from './OpenItem.jsx';
export { DEFAULT_LABELS, labelsFor, personName, STATES, PRIORITY, isOpen };

/* ------------------------------------------------------------ names */

const OUTCOME_TEXT = {
  kept: 'Kept', kept_moved: 'Kept, moved in time', cancelled_in_time: 'Cancelled in time',
  late: 'Done late', missed: 'Missed'
};

export const today = todayISO;
// One day format everywhere (lib/dates.js); kept here for the screens that import it from items.
export { fmtDay };
const quarterLabel = (d) => {
  if (!d) return '';
  const x = new Date(`${d}T12:00:00`);
  return `Q${Math.floor(x.getMonth() / 3) + 1} ${x.getFullYear()}`;
};


/** Every theme, initiative, measure and item has an owner; this picks one. */
export function OwnerSelect({ ctx, id, value, onChange }) {
  return <PersonPicker ctx={ctx} id={id} people={ownerChoices(ctx)} value={value} onChange={(v) => v && onChange(v)} placeholder="Choose an owner…" label="Owner" />;
}

export const hasOwner = (ctx, userId) => ownerChoices(ctx).some((p) => p.user_id === userId);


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
    text = { G: 'On sched', Y: 'At risk', R: 'Blocked', C: 'Complete', D: 'Dropped' }[item.status_code];
    cls = { G: 'st-good', Y: 'st-warn', R: 'st-bad', C: 'st-closed', D: 'st-closed' }[item.status_code];
  }
  return <span className={`statechip ${cls}`}>{text}</span>;
}

/** Cancelling a commitment asks first, and says what it does to your record. */
export const askCancel = (item) => confirmAction({
  title: `Cancel "${item.title}"?`,
  body: !item.due_on ? 'It comes off what you owe.' : item.due_on < today() ? "Its date has passed, so cancelling it now counts as missed." : "It comes off what you owe. Its date hasn't passed, so your streak is safe.",
  action: 'Yes, cancel it', keep: 'Keep it'
});

/** One line in any list of items. */
export function ItemRow({ ctx, item, labels, onOpen, children, showKind = true, onState, lines = null, onLinesChanged = null, pill = null }) {
  const bits = [];
  if (item.owner_id) bits.push(personName(ctx, item.owner_id));
  if (item.due_on) bits.push(`due ${fmtDay(item.due_on)}`);
  if (item.kind === 'rock' && item.quarter_start) bits.push(quarterLabel(item.quarter_start));
  if (item.kind === 'issue' && item.issue_type && item.issue_type !== 'blocker') bits.push(item.issue_type === 'idea' ? 'Idea' : 'Insight');
  if (item.decision_right) bits.push(rightName(item.decision_right));
  if (item.is_draft) bits.push('draft');
  if (item.level === 'private') bits.push('only you see it');
  // With its own pill (Commitments): the pill beside the title, then the icons and buttons on a line of their own.
  if (pill) {
    return (
      <div className="row itemrow actrow" {...clickOpen(() => onOpen(item))}>
        <div className="actmain">
          <span className="acttitle">
            {showKind && <span className={`kindtag k-${item.kind}`}>{labels[item.kind].one}</span>}
            <button className="itemopen" onClick={() => onOpen(item)}><span className="t">{item.title}</span></button>
            {pill}
          </span>
          <span className="meta">{bits.join(' · ')}</span>
        </div>
        <div className="actfoot">
          <span className="actsocial"><RowSocial ctx={ctx} item={item} /></span>
          <div className="rowactions">{children}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="row itemrow" {...clickOpen(() => onOpen(item))}>
      {(() => {
        const open = (
          <button className="itemopen" onClick={() => onOpen(item)}>
            {showKind && <span className={`kindtag k-${item.kind}`}>{labels[item.kind].one}</span>}
            <span className="t">{item.title}</span>
            <span className="meta">{bits.join(' · ')}</span>
          </button>
        );
        if (!lines?.length) return open;
        // What Miles did to it, under the title, each with Undo.
        return (
          <div className="itemmain">
            {open}
            {lines.map((e) => <HistoryLine key={e.id} ctx={ctx} e={e} onUndone={onLinesChanged} onGone={onLinesChanged} />)}
          </div>
        );
      })()}
      <RowSocial ctx={ctx} item={item} />
      <div className="rowactions">{children}{onState
        ? <button className="chipbtn" onClick={() => onState(item)} title="Open in its list"><StateChip item={item} /></button>
        : <StateChip item={item} />}</div>
    </div>
  );
}

/* ------------------------------------------------------------ the editor */

const LEVELS = [['private', 'Only me'], ['person', 'Just the people on it'], ['team', 'A team'], ['org', 'Everyone in the org']];

/**
 * Create or edit any item. `seed` fills a new one: { kind, parent_id,
 * source_iteration_id, theme_id, ... }. Fields shown depend on the kind.
 */
export function ItemDialog({ ctx, item, seed, strategy, items, onClose, onSaved }) {
  const labels = labelsFor(ctx.org);
  const isNew = !item?.id;
  const [f, setF] = useState(() => ({
    kind: 'commitment', level: 'org', state: 'open', owner_id: ctx.userId, behavior_ids: [], value_ids: [],
    ...(seed ?? {}), ...(item ?? {})
  }));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // The parts every record shares: ties, related, comments, Ask Miles (R10.6).
  const [shared, reloadShared] = useSharedRecord('item', item?.id);
  useEffect(() => { if (item?.id) markSeen(item.id); }, [item?.id]);
  // Going somewhere from the dialog (a tie, a related record, Miles) closes it first.
  const away = { ...ctx, openTied: (t) => { onClose(); ctx.openTied?.(t); }, openRecord: (k, id) => { onClose(); ctx.openRecord(k, id); },
    openMilesAsk: ctx.openMilesAsk && ((q) => { onClose(); ctx.openMilesAsk(q); }) };
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const L = labels[f.kind];


  const themes = (strategy?.themes ?? []).filter((t) => t.active);
  const initiatives = (strategy?.initiatives ?? []).filter((i) => i.active);
  const parents = (items ?? []).filter((x) => x.id !== f.id && isOpen(x) && keepsKind(ctx.org, x.kind) && (
    f.kind === 'commitment' ? ['rock', 'issue', 'decision'].includes(x.kind)
      : f.kind === 'rock' ? x.kind === 'goal'
        : f.kind === 'goal' ? x.kind === 'goal'
          : f.kind === 'decision' ? x.kind === 'issue' : false));

  // Miles drafts into this form from the side panel, once you've told it what you need.
  const ITEM_KEYS = ['title', 'body', 'due_on', 'owner_id', 'theme_id', 'initiative_id', 'parent_id', 'measure_id', 'issue_type', 'priority', 'done_means', 'level', 'behavior_ids', 'value_ids'];
  useMilesFill(ctx, isNew && KIND_ORDER.includes(f.kind) ? f.kind : null, f, (x) => setF((cur) => ({
    ...cur, ...Object.fromEntries(ITEM_KEYS.filter((k) => x?.[k] !== undefined && x?.[k] !== null && x?.[k] !== '').map((k) => [k, x[k]])), source: 'coach'
  })));

  const save = async (opts = null) => {
    setErr('');
    if (!String(f.title ?? '').trim()) { setErr('Give it a title.'); return; }
    if (!hasOwner(ctx, f.owner_id)) { setErr('Choose an owner. Every item has one.'); return; }
    if (f.kind === 'commitment' && !f.due_on && !f.decision_right) { setErr('A commitment needs a date.'); return; }
    if (f.level === 'private' && f.owner_id !== ctx.userId) { setErr('Only me works for something you own. Pick who can see it.'); return; }
    if (f.kind === 'rock' && !f.initiative_id && !f.theme_id && themes.length) { setErr(`Pick the ${labels.initiative.one.toLowerCase()} or ${labels.theme.one.toLowerCase()} this moves.`); return; }
    setBusy(true);
    try {
      const row = { ...f, team_id: f.level === 'team' ? (f.team_id || ctx.myTeamId) : f.team_id };
      if (f.kind !== 'commitment') delete row.decision_right;
      if (f.level === 'team' && !row.team_id) throw new Error("You're not on a team yet, so this can't be a team item.");
      // An issue closing with nothing on it asks first.
      if (item && !(await askIssueClose(ctx, item, f.state))) { setBusy(false); return; }
      const saved = await saveItem(ctx.org.id, row);
      onSaved?.(saved);
      if (opts?.after) { setBusy(false); opts.after(); reloadShared(); } else onClose();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  const archive = async (on) => {
    try { const saved = await saveItem(ctx.org.id, { id: item.id, archived: on }); onSaved?.(saved); showToast(on ? 'Archived.' : 'Restored.'); onClose(); } catch (e) { setErr(e.message); showToast(e.message); }
  };
  const remove = async () => {
    const how = await confirmDelete({ name: `this ${L.one.toLowerCase()}`, canArchive: !item.archived });
    if (how === 'archive') return archive(true);
    if (how !== 'delete') return;
    try { await deleteItem(item.id); onSaved?.(null); showToast('Deleted.'); onClose(); } catch (e) { setErr(e.message); showToast(e.message); }
  };

  const themeOf = (initId) => initiatives.find((i) => i.id === initId)?.theme_id;
  // With Execute off for the org, only action items can be made here.
  const NEW_KINDS = !ctx.org?.execute_enabled || ctx.viewOnly?.('execute') ? ['commitment'] : [...(ctx.canLead ? ['theme', 'measure'] : []), ...KIND_ORDER];
  const kindTabs = isNew && (
    <div className="tabs sub" role="group" aria-label="Kind">
      {NEW_KINDS.map((k) => (
        <button key={k} className="tab" aria-pressed={f.kind === k}
          onClick={() => setF({ ...f, kind: k, state: 'open', level: 'org' })}>{labels[k].one}</button>
      ))}
    </div>
  );
  if (isNew && f.kind === 'measure') {
    return <MeasureDialog ctx={ctx} labels={labels} strategy={strategy} measure={{ theme_id: f.theme_id ?? null, owner_id: f.owner_id }} canEdit
      head={kindTabs} onClose={onClose} onSaved={() => { ctx.refreshItems?.(); onSaved?.(null); }} />;
  }
  if (isNew && f.kind === 'theme') {
    return <StrategyDialog ctx={ctx} labels={labels} table="themes" row={{ title: '', owner_id: f.owner_id }}
      head={kindTabs} onClose={onClose} onSaved={() => { ctx.refreshItems?.(); onSaved?.(null); }} />;
  }

  const formBody = (
    <>
      <div className="createdline meta">
        {isNew
          ? <>Created by you, today{f.source_iteration_id ? ', from this session' : ''}.</>
          : <>Created by {personName(ctx, f.created_by) || 'someone'} on {fmtDay(f.created_at)}
            {f.source === 'coach' ? ', with Miles' : ''}
            {sessionOf(ctx, f.source_iteration_id) ? <>, from {sessionOf(ctx, f.source_iteration_id)}</> : ''}.</>}
        {isNew && <MilesDraftButton ctx={ctx} kind={f.kind} form={f} />}
      </div>
      <label className="fl" htmlFor="it-title">{L.one}</label>
      <input id="it-title" className="field" value={f.title ?? ''} onChange={set('title')} autoFocus={isNew}
        placeholder={{ commitment: 'What, in a few words', rock: 'A milestone due this quarter', goal: 'A target on a measure',
          issue: 'Start with "How to" or "I wish"', decision: 'What was decided' }[f.kind]} />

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
        {f.kind === 'issue' && (
          <div>
            <label className="fl" htmlFor="it-prio">Priority</label>
            <select id="it-prio" className="field" value={f.priority ?? ''} onChange={(e) => setF({ ...f, priority: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Not set</option><option value="1">H · High</option><option value="2">M · Medium</option><option value="3">L · Low</option>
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
        {!isNew && f.kind !== 'decision' && (
          <div>
            <label className="fl" htmlFor="it-state">Status</label>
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
                {initiatives.filter((i) => i.theme_id === t.id && (i.is_default || i.state === 'open')).map((i) => (
                  <option key={i.id} value={i.id}>{i.is_default ? `${t.title} (no ${labels.initiative.one.toLowerCase()} yet)` : `${i.title} · ${i.year}`}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </>
      )}
      {f.kind === 'issue' && <TiedTo ctx={ctx} labels={labels} f={f} setF={setF} themes={themes} initiatives={initiatives} items={items} />}
      {f.kind === 'goal' && themes.length > 0 && (
        <>
          <label className="fl" htmlFor="it-theme">{labels.theme.one}</label>
          <select id="it-theme" className="field" value={f.theme_id ?? ''} onChange={set('theme_id')}>
            <option value="">None yet</option>
            {themes.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </>
      )}
      {f.kind === 'commitment' && <Toward ctx={ctx} labels={labels} f={f} setF={setF} parents={parents} />}
      {f.kind === 'commitment' && (
        <>
          <label className="fl" htmlFor="it-right">Who decides, optional</label>
          <select id="it-right" className="field" value={f.decision_right ?? ''} onChange={(e) => setF({ ...f, decision_right: e.target.value || null })}>
            <option value="">None</option>
            {DECISION_RIGHTS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
          {f.decision_right && <p className="meta">{DECISION_RIGHTS.find(([v]) => v === f.decision_right)?.[2]}</p>}
          {f.decision_right && (
            <>
              <label className="fl" htmlFor="it-good">What good looks like</label>
              <input id="it-good" className="field" value={f.done_means ?? ''} onChange={set('done_means')} />
            </>
          )}
        </>
      )}
      {f.kind !== 'commitment' && parents.length > 0 && (
        <>
          <label className="fl" htmlFor="it-parent">{f.kind === 'decision' ? 'Solves' : 'Under'}, optional</label>
          <select id="it-parent" className="field" value={f.parent_id ?? ''} onChange={set('parent_id')}>
            <option value="">Nothing</option>
            {parents.map((p) => <option key={p.id} value={p.id}>{labels[p.kind].one}: {p.title}</option>)}
          </select>
        </>
      )}
      {f.kind === 'rock' && (
        <>
          <label className="fl" htmlFor="it-done">Done means</label>
          {/* Two combined rocks each keep a line of their own. */}
          {String(f.done_means ?? '').includes('\n')
            ? <textarea id="it-done" className="field" rows={3} value={f.done_means} onChange={set('done_means')} />
            : <input id="it-done" className="field" value={f.done_means ?? ''} onChange={set('done_means')} placeholder="One measurable sentence" />}
        </>
      )}
      {f.kind === 'decision' && f.state === 'open' && <CheckDate id="it-check" value={f.check_on} onChange={(v) => setF({ ...f, check_on: v || null })} />}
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

      {f.kind === 'decision' && <ValuePick ctx={ctx} value={f.value_ids ?? []} onChange={(value_ids) => setF({ ...f, value_ids })} />}
      {['decision', 'commitment', 'issue', 'rock', 'goal'].includes(f.kind) && (
        <>
          <label className="fl">{ctx.term.Many} it practices, optional</label>
          <div className="tagrow">
            {(ctx.behaviors ?? []).filter((b) => !b.archived).map((b) => {
              const on = (f.behavior_ids ?? []).includes(b.id);
              return (
                <button key={b.id} type="button" className="pill" aria-pressed={on}
                  onClick={() => setF({ ...f, behavior_ids: on ? f.behavior_ids.filter((x) => x !== b.id) : [...(f.behavior_ids ?? []), b.id] })}>
                  <N n={b.number} /> {b.title}
                </button>
              );
            })}
          </div>
          <p className="meta">Pick none, one or more. Each counts as practiced when {f.kind === 'decision' ? `the ${labels.issue.one.toLowerCase()} it solves is closed` : `this ${labels[f.kind].one.toLowerCase()} is ${f.kind === 'issue' ? 'solved' : 'done'}`}.</p>
        </>
      )}

      <label className="fl" htmlFor="it-level">Who can see it</label>
      <select id="it-level" className="field" value={f.level} onChange={set('level')}>
        {LEVELS.filter(([v]) => v !== 'private' || (f.kind === 'commitment' && f.owner_id === ctx.userId) || f.level === 'private')
          .map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
      {f.level === 'team' && (() => {
        // Your teams, plus the one it's on already. Editors can put it on any team.
        const choices = ctx.canEdit ? ctx.teams : ctx.teams.filter((t) => (ctx.myTeamIds ?? []).includes(t.id) || t.id === f.team_id);
        return (
          <select id="it-team" className="field" aria-label="Which team" value={f.team_id || ctx.myTeamId || ''}
            onChange={(e) => setF({ ...f, team_id: e.target.value || null })}>
            {!choices.length && <option value="">You're not on a team yet</option>}
            {choices.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        );
      })()}
      <p className="meta">{f.level === 'private'
        ? 'Nobody else sees it: not admins, the champion or leaders. It still counts toward your own record.'
        : f.level === 'team' ? "Everyone on the team sees it. Admins and the champion always can."
          : 'Admins and the champion always can.'}</p>

      <label className="fl">{f.kind === 'issue' ? 'Description' : 'Details'}, optional</label>
      <RichTextArea value={f.body ?? ''} onChange={(v) => setF((x) => ({ ...x, body: v }))} rows={4}
        placeholder={f.kind === 'issue' ? "Detailed description, ideal outcome, impact it's having (time, money, relationships, morale), background info, what's been tried, solutions considering, obstacles, how to evaluate options." : ''} />
      {f.kind === 'decision' && <p className="meta">Say why, and the options set aside.</p>}
    </>
  );

  if (!isNew) {
    return <ItemPage ctx={ctx} away={away} item={item} f={f} setF={setF} shared={shared} reloadShared={reloadShared} labels={labels} L={L}
      onClose={onClose} onSaved={onSaved} save={save} busy={busy} err={err} archive={archive} remove={remove} formBody={formBody} items={items} />;
  }

  return (
    <Modal title={isNew ? `New ${L.one.toLowerCase()}` : L.one} onClose={onClose} wide
      footer={<>
        {!isNew && ctx.canEdit && <button className="btn ghost danger" onClick={remove}>Delete</button>}
        {!isNew && (item.archived
          ? <button className="btn ghost" onClick={() => archive(false)}>Restore</button>
          : <button className="btn ghost" onClick={() => archive(true)}>Archive</button>)}
        <FootErr err={err} />
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      {kindTabs}

      {formBody}

      {!isNew && f.kind === 'rock' && <LinkedItems ctx={ctx} to={{ rock: f.id }} show={['issue', 'commitment']} />}
      {!isNew && f.kind === 'issue' && <LinkedItems ctx={ctx} to={{ issue: f.id }} show={['decision', 'commitment']} />}
      {!isNew && f.kind === 'decision' && <LinkedItems ctx={ctx} to={{ decision: f.id }} show={['commitment']} />}
      {!isNew && shared && <Ties ctx={away} rec={shared} />}
      {!isNew && shared && <SocialBar ctx={ctx} rec={shared} reload={reloadShared} canPropose={canProposeOn(ctx, shared)} sub={item?.kind ?? f.kind} />}
      {!isNew && shared && <RecordParts ctx={away} rec={shared} reload={reloadShared} onItemChanged={() => onSaved?.()} onGone={() => { onSaved?.(null); onClose(); }} onChosen={() => { onSaved?.(); onClose(); }} />}
    </Modal>
  );
}

const KIND_WHERE = { issue: 'Issues', commitment: 'Commitments', rock: 'Rocks', goal: 'Goals', decision: 'Decisions' };

/**
 * An item as a full page (R10.7): the title, who is talking about it and the
 * actions on top; the description, Proposals and Activity on the left; Details,
 * Miles, Related and who is following on the right. New items still open in the
 * dialog.
 */
function ItemPage({ ctx, away, item, f, setF, shared, reloadShared, labels, L, onClose, onSaved, save, busy, err, archive, remove, formBody, items }) {
  // The item has its own address while open (R10.8); closing puts the page's address back.
  useEffect(() => {
    if (!item?.id) return undefined;
    window.__cpItemId = item.id; window.dispatchEvent(new Event('cp-path'));
    return () => { if (window.__cpItemId === item.id) window.__cpItemId = null; window.dispatchEvent(new Event('cp-path')); };
  }, [item?.id]);
  const [editing, setEditing] = useState(false);
  const [ed, setEd] = useState(null);
  const [box, setBox] = useState(null);
  // Sits over the content area only, so the top bar and the menu stay. With the
  // page behind scrolled down, its top is above the screen: start under the top bar instead.
  useLayoutEffect(() => {
    const fit = () => {
      const bar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
      const r = document.querySelector('main')?.getBoundingClientRect();
      setBox({ left: r?.left ?? 0, top: Math.max(r?.top ?? 0, bar) });
    };
    fit(); window.addEventListener('resize', fit);
    // Escape closes an open (...) menu or a dialog over the item first, then the item.
    const key = (e) => { if (e.key === 'Escape' && !editing && !document.querySelector('.itempage .menupop, .itempage .threadmenu, .scrim')) onClose(); };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('resize', fit); window.removeEventListener('keydown', key); };
  }, [editing]);
  const link = `${window.location.origin}/?open=item:${item.id}`;
  const me = (ctx.people ?? []).find((p) => p.user_id === ctx.userId);
  const team = f.level === 'team' ? (ctx.teams ?? []).find((t) => t.id === f.team_id)?.name : null;
  const open = isOpen(f);
  const kids = (ctx.items ?? []).filter((x) => x.parent_id === item.id);
  const decision = kids.find((x) => x.kind === 'decision');
  const follow = kids.find((x) => x.kind === 'commitment' && x.source === 'person');
  const parent = (ctx.items ?? []).find((x) => x.id === f.parent_id);
  const openThat = (id) => { onClose(); window.dispatchEvent(new CustomEvent('cp-item', { detail: { id } })); };

  const persist = async (patch) => {
    setEd(null);
    try {
      if (patch.state === 'done' && f.kind === 'commitment' && f.state !== 'done') { if (await askDone({ ...item, ...f })) { setF((x) => ({ ...x, state: 'done' })); onSaved?.(); reloadShared(); } return; }
      if (patch.state === 'cancelled' && f.kind === 'commitment' && !(await askCancel(f))) return;
      if (patch.state && !(await askIssueClose(ctx, item, patch.state))) return;
      const saved = 'decision_right' in patch ? await setDecisionRight(item.id, patch.decision_right) : await saveItem(ctx.org.id, { id: item.id, ...patch });
      setF((x) => ({ ...x, ...patch }));
      onSaved?.(saved);
      reloadShared();
    } catch (e) { showToast(e.message); }
  };
  // The (...) menu. Its owner, its creator and editors can change an item; only editors delete (R8.10).
  const locked = !!ctx.viewOnly?.('item', item.id);   // view only after a plan change
  const canChange = !locked && (ctx.canEdit || f.owner_id === ctx.userId || f.created_by === ctx.userId || (f.kind === 'goal' && ctx.canLead));
  const [checking, setChecking] = useState(false);
  const showCheck = f.kind === 'decision' && canChange && !item.archived && (checking || checkDue({ ...item, ...f }));
  const mark = (state) => {
    const name = (STATES[f.kind] ?? []).find(([v]) => v === state)?.[1];
    return name && f.state !== state && { label: `Mark ${name.toLowerCase()}`, onClick: () => persist({ state }) };
  };
  const more = [
    ...(canChange && !item.archived && f.kind !== 'decision'
      ? open ? ['working', 'done', 'solved', 'cancelled', 'dropped'].map(mark) : [{ label: 'Reopen', onClick: () => persist({ state: 'open' }) }]
      : []),
    f.kind === 'decision' && f.state === 'open' && canChange && !item.archived && !showCheck && { label: 'Did it work?', onClick: () => setChecking(true) },
    { label: 'Copy link', onClick: () => copyLink(link) },
    { label: 'Email me a reminder', href: `mailto:${me?.email ?? ''}?subject=${encodeURIComponent(`Reminder: ${f.title}`)}&body=${encodeURIComponent(link)}` },
    canChange && { label: item.archived ? 'Restore' : 'Archive', onClick: () => archive(!item.archived) },
    !locked && ctx.canEdit && { label: 'Delete', danger: true, onClick: remove }
  ];
  const row = (key, label, view, control) => (
    <React.Fragment key={key}>
      <span className="meta">{label}</span>
      {ed === key && control && !locked
        ? <span onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setEd(null); }}>{control}</span>
        : <button type="button" className="threadval" onClick={() => control && !locked && setEd(key)} disabled={!control || locked}>{view}</button>}
    </React.Fragment>
  );
  const sel = (id, value, opts, onPick) => (
    <select id={id} autoFocus className="field" value={value ?? ''} onChange={(e) => onPick(e.target.value)}>{opts}</select>
  );
  const rows = [
    f.kind !== 'decision' && row('state', 'Status', <StateChip item={f} />,
      sel('d-state', f.state, (STATES[f.kind] ?? []).map(([v, t]) => <option key={v} value={v}>{t}</option>), (v) => persist({ state: v }))),
    row('owner', f.kind === 'issue' ? 'Owns solving' : f.kind === 'decision' ? 'Decided by' : 'Owner', personName(ctx, f.owner_id) || 'Nobody',
      <OwnerSelect ctx={ctx} id="d-owner" value={f.owner_id} onChange={(v) => persist({ owner_id: v })} />),
    f.kind === 'issue' && row('type', 'Type', ISSUE_TYPE[f.issue_type ?? 'blocker'],
      sel('d-type', f.issue_type ?? 'blocker', Object.entries(ISSUE_TYPE).map(([v, t]) => <option key={v} value={v}>{t}</option>), (v) => persist({ issue_type: v }))),
    f.kind === 'issue' && row('prio', 'Priority', f.priority ? { 1: 'High', 2: 'Medium', 3: 'Low' }[f.priority] : 'Not set',
      sel('d-prio', f.priority ?? '', [<option key="" value="">Not set</option>, <option key="1" value="1">High</option>, <option key="2" value="2">Medium</option>, <option key="3" value="3">Low</option>], (v) => persist({ priority: v ? Number(v) : null }))),
    ['commitment', 'rock'].includes(f.kind) && row('due', f.kind === 'rock' ? 'Due' : 'By when', f.due_on ? fmtDay(f.due_on) : 'No date',
      <input id="d-due" autoFocus type="date" className="field" defaultValue={f.due_on ?? ''} onChange={(e) => e.target.value && persist({ due_on: e.target.value })} />),
    f.kind === 'decision' && f.state === 'open' && row('check', 'Check if it worked', f.check_on && !(f.checked_at && !checkDue({ ...item, ...f }) && f.check_on <= today()) ? fmtDay(f.check_on) : 'No date',
      canChange ? <input id="d-check" autoFocus type="date" className="field" defaultValue={f.check_on ?? ''} onChange={(e) => persist({ check_on: e.target.value || null })} /> : null),
    f.kind === 'decision' && f.check_result && row('checked', 'Last checked', <>{CHECK_RESULT[f.check_result]}{f.checked_at ? ` ${fmtDay(f.checked_at)}` : ''}{f.checked_by ? ` by ${personName(ctx, f.checked_by) || 'someone'}` : ''}</>, null),
    f.kind === 'commitment' && row('right', 'Who decides', rightName(f.decision_right).replace('none', 'None'),
      canSetRight(ctx, f) ? sel('d-right', f.decision_right, [<option key="" value="">None</option>, ...DECISION_RIGHTS.map(([v, t]) => <option key={v} value={v}>{t}</option>)], (v) => persist({ decision_right: v || null })) : null),
    row('level', 'Who sees it', (LEVELS.find(([v]) => v === f.level)?.[1] ?? f.level) + (team ? `: ${team}` : ''),
      sel('d-level', f.level, LEVELS.filter(([v]) => v !== 'private' || f.level === 'private' || (f.kind === 'commitment' && f.owner_id === ctx.userId)).map(([v, t]) => <option key={v} value={v}>{t}</option>), (v) => persist({ level: v }))),
    parent && row('parent', f.kind === 'decision' ? 'Solves' : 'Under', <span className="xlink" role="link" onClick={(e) => { e.stopPropagation(); openThat(parent.id); }}>{parent.title}</span>, null),
    row('created', 'Created', <>{fmtDay(f.created_at)} by {personName(ctx, f.created_by) || 'someone'}{f.source === 'coach' ? ', with Miles' : ''}</>, null)
  ].filter(Boolean);

  // Related: what the parent is under, the behaviors practiced with their values and 6C, and the session it came from.
  const grand = parent?.parent_id ? (ctx.items ?? []).find((x) => x.id === parent.parent_id) : null;
  const practiced = [...new Set([...(f.behavior_ids ?? []), ...kids.flatMap((k) => k.behavior_ids ?? [])])].map((id) => (ctx.behaviors ?? []).find((b) => b.id === id)).filter(Boolean);
  const pCats = [...new Set(practiced.flatMap((b) => categoriesOf(b)))];
  const session = f.source_iteration_id ? (ctx.activity?.iterations ?? []).find((x) => x.id === f.source_iteration_id) : null;
  const relatedExtra = (grand || session) ? (
    <>
      {grand && <><div className="shelllabel">{parent.title} is under</div><div className="shellrels"><button type="button" className="shellrel" onClick={() => openThat(grand.id)}><span className={`kindtag k-${grand.kind}`}>{labels[grand.kind]?.one ?? 'Item'}</span><span className="t">{grand.title}</span></button></div></>}
      {session && <><div className="shelllabel">Session</div><div className="shellrels"><button type="button" className="shellrel" onClick={() => { onClose(); ctx.openRecord('iteration', session.id); }}><span className="kindtag k-iteration">Session</span><span className="t">{session.ritual?.name ?? session.title ?? 'Session'}</span><span className="meta">{fmtDay(session.held_at)}</span></button></div></>}
    </>
  ) : null;
  const theme = (ctx.strategy?.themes ?? []).find((t) => t.id === f.theme_id);
  const init = (ctx.strategy?.initiatives ?? []).find((t) => t.id === f.initiative_id && !t.is_default);
  const measure = (ctx.measures ?? []).find((m) => m.id === f.measure_id);
  // A decision shows the values that guided it; anything else, those its behaviors carry.
  const guided = (f.value_ids ?? []).map((id) => (ctx.values ?? []).find((v) => v.id === id)).filter(Boolean);
  const ownValues = guided.length ? guided : [...new Map(practiced.flatMap((b) => b.values ?? []).map((v) => [v.id, v])).values()];
  const tiedBox = (
    <TiedBox links={[
      theme && { kind: 'theme', word: labels.theme?.one ?? 'Theme', id: theme.id, name: theme.title, open: () => { onClose(); ctx.openTied?.({ kind: 'theme', id: theme.id, name: theme.title }); } },
      init && { kind: 'initiative', word: labels.initiative?.one ?? 'Initiative', id: init.id, name: init.title },
      measure && { kind: 'measure', word: labels.measure?.one ?? 'Measure', id: measure.id, name: measure.name, open: () => { onClose(); ctx.openRecord('measure', measure.id); } },
      ...practiced.map((b) => ({ kind: 'behavior', word: ctx.term.One, id: b.id, name: <><N n={b.number} /> {b.title}</>, open: () => { onClose(); ctx.openBehavior(b.id); } })),
      ...ownValues.map((v) => ({ kind: 'value', word: 'Value', id: v.id, name: v.name, open: () => { onClose(); ctx.openTied?.({ kind: 'value', id: v.id, name: v.name }); } })),
      ...(ctx.showCats ? pCats : []).map((c) => ({ kind: 'category', word: 'Category', id: c, name: c }))
    ]} />
  );
  const askRecord = (q) => { onClose(); ctx.openMilesAsk?.(q); };
  const milesBox = ctx.openMilesAsk && f.kind === 'issue' && open && (
    <button type="button" className="btn small" onClick={() => askRecord(`Draft the decision for "${f.title}": `)}>Draft the decision</button>
  );

  return (
    <div className="itempage" style={box ? { left: box.left, top: box.top } : undefined} role="dialog" aria-label={L.one}>
      <div className="itempagein">
        <div className="itemhead" style={{ marginTop: 0 }}>
          <div className="itemnav">
            <Crumbs back={onClose} backLabel={`Back to Execute › ${labels[f.kind]?.many ?? KIND_WHERE[f.kind] ?? L.many}`} marker={team || null} title={f.title} />
            <span className="btnrow itemacts" style={{ position: 'relative' }}>
              {!editing && !locked && <button type="button" className="btn ghost small" onClick={() => setEditing(true)}><Icon name="pencil" size={14} /> Edit</button>}
              {shared?.round && !locked && (
                <RoundMenu ctx={ctx} rec={shared} reload={reloadShared}
                  onWrite={() => { onClose(); window.dispatchEvent(new CustomEvent('cp-decide-write', { detail: { runId: shared.round.id, itemId: item.id } })); }} />
              )}
              {!shared?.round && !locked && !item.archived && open && ['issue', 'goal', 'rock'].includes(f.kind) && (
                <button type="button" className="btn ghost small" title="Ask people to propose, support or comment by a date; the owner then chooses"
                  onClick={() => { setEditing(false); setTimeout(() => window.dispatchEvent(new CustomEvent('cp-propose-open', { detail: { kind: 'item', id: item.id } })), 0); }}>
                  Ask for proposals
                </button>
              )}
              <MoreMenu items={more} />
            </span>
          </div>
          <h2 className="itemtitle" style={{ borderBottom: 0, paddingBottom: 0, marginBottom: 6 }}>
            {f.title}
            <span className="tagrow itempills"><StateChip item={f} />{f.due_on && <Tag type={open && f.due_on < today() ? 'warn' : 'plain'}>Due {fmtDay(f.due_on)}</Tag>}{f.kind === 'issue' && <Tag type="warn">{ISSUE_TYPE[f.issue_type ?? 'blocker']}</Tag>}{item.archived && <Tag type="warn">Archived</Tag>}</span>
          </h2>
        </div>
        {!editing && <ViewOnlyBar ctx={ctx} kind="item" id={item.id} />}
        {editing && (
          <div className="threadedit">
            {formBody}
            <div className="btnrow">
              <FootErr err={err} />
              <button type="button" className="btn ghost" onClick={() => { setF({ ...item }); setEditing(false); }}>Cancel</button>
              <button type="button" className="btn" disabled={busy} onClick={() => save({ after: () => setEditing(false) })}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        )}
        {!editing && showCheck && (
          <DecisionCheck ctx={ctx} item={{ ...item, ...f }} parent={parent ?? null} onCancel={checking ? () => setChecking(false) : null}
            onDone={async (patch) => { setChecking(false); setF((x) => ({ ...x, ...patch })); await ctx.refreshItems?.(); reloadShared(); }} />
        )}
        {!editing && f.kind === 'decision' && f.check_result && f.check_result !== 'keep' && f.check_note && (
          <div className="didworkpast"><b>{CHECK_RESULT[f.check_result]} {fmtDay(f.checked_at)}:</b> {f.check_note}</div>
        )}
        {!editing && (
          <div className="recorddesc">
            {f.body ? <div className="shellbody threaddesc"><Rich text={f.body} /></div>
              : <p className="quiet">{!locked && (ctx.canEdit || f.owner_id === ctx.userId) ? 'No description yet. Choose Edit to add one.' : 'No description.'}</p>}
            {f.done_means && <p className="donemeans"><b>{f.decision_right ? 'What good looks like' : 'Done means'}:</b> {f.done_means}</p>}
          </div>
        )}
        {!editing && shared && <Proposals ctx={away} rec={shared} reload={reloadShared} onChosen={() => { if (f.kind === 'issue') setF((x) => ({ ...x, state: 'solved' })); onSaved?.(); reloadShared(); }} />}
        {!editing && shared && <SocialBar ctx={ctx} rec={shared} reload={reloadShared} canPropose={canProposeOn(ctx, shared)} sub={item?.kind ?? f.kind} />}

        {!editing && <div className="threadcols">
          <div className="threadmain">
            {f.kind === 'issue' && f.state === 'solved' && (decision || follow) && (
              <div className="threadsolved" role="status">
                <b>Solved{decision ? ` ${fmtDay(decision.created_at)} by ${personName(ctx, decision.owner_id) || 'the owner'}` : ''}</b>
                {decision && <div><span className="kindtag k-decision">Decision</span> <button type="button" className="xlink" onClick={() => openThat(decision.id)}>{decision.title}</button></div>}
                {follow && <div><span className="kindtag k-commitment">Commitment</span> <button type="button" className="xlink" onClick={() => openThat(follow.id)}>{follow.title}</button> <span className="meta">{personName(ctx, follow.owner_id)} · due {fmtDay(follow.due_on)}</span></div>}
              </div>
            )}
            {shared && <Activity ctx={away} rec={shared} reload={reloadShared} onItemChanged={() => onSaved?.()} onGone={() => { onSaved?.(null); onClose(); }} canPropose={canProposeOn(ctx, shared)} />}
            {f.kind === 'issue' && ctx.org?.execute_enabled && !locked && (
              <StepsOnPage key={item.id} ctx={away} item={{ ...item, ...((ctx.items ?? []).find((x) => x.id === item.id) ?? {}), state: f.state, title: f.title, body: f.body }}
                onChanged={(r) => { setF((x) => ({ ...x, title: r.title, body: r.body, state: r.state, work: r.work })); onSaved?.(r); if (r.state !== f.state) reloadShared(); }} />
            )}
            <span id={`tied-${f.id}`} />
            {f.kind === 'rock' && <LinkedItems ctx={ctx} to={{ rock: f.id }} show={['issue', 'commitment']} />}
            {f.kind === 'issue' && <LinkedItems ctx={ctx} to={{ issue: f.id }} show={['decision', 'commitment']} />}
            {f.kind === 'decision' && <LinkedItems ctx={ctx} to={{ decision: f.id }} show={['commitment']} />}
          </div>
          {shared ? (
            <RecordSide ctx={away} rec={shared} reload={reloadShared} milesExtra={milesBox} extraRelated={relatedExtra} skip={parent ? [parent.id] : []}
              details={<><Box title="Details"><div className="threadkv">{rows}</div></Box>{tiedBox}</>} />
          ) : <aside className="threadside"><Box title="Details"><div className="threadkv">{rows}</div></Box>{tiedBox}</aside>}
        </div>}
      </div>
    </div>
  );
}

export function HistoryLine({ ctx, e, onUndone = null, onGone = null }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // A change Miles made from someone's emailed reply can be undone right here.
  // Undoing one it created deletes it, so that asks first, like Delete does.
  async function undo() {
    const made = e.kind === 'created';
    if (e.via === 'coach') return undoMiles(made);
    if (made) {
      const how = await confirmDelete({ name: 'this item', canArchive: true });
      if (how === 'archive') {
        try { await saveItem(ctx.org.id, { id: e.item_id, archived: true }); showToast('Archived.'); onGone?.(); await ctx.refreshItems?.(); }
        catch (err) { showToast(err.message); }
        return;
      }
      if (how !== 'delete') return;
    }
    setBusy(true);
    try {
      const r = await undoEmailChange(e.change_id);
      showToast(r.ok ? (made ? 'Deleted.' : 'Undone.') : r.message);
      if (r.ok && made) { onGone?.(); await ctx.refreshItems?.(); } else onUndone?.();
    } catch (err) { showToast(err.message); }
    setBusy(false);
  }
  // Made with Miles in the portal (a chat, or a transcript approved): created
  // ones delete after the check; a field change puts the earlier value back.
  async function undoMiles(made) {
    if (made) {
      const how = await confirmDelete({ name: 'this item', canArchive: true });
      if (how === 'archive') {
        try { await saveItem(ctx.org.id, { id: e.item_id, archived: true }); showToast('Archived.'); onGone?.(); await ctx.refreshItems?.(); } catch (err) { showToast(err.message); }
        return;
      }
      if (how !== 'delete') return;
      setBusy(true);
      try { await deleteItem(e.item_id); showToast('Deleted.'); onGone?.(); await ctx.refreshItems?.(); } catch (err) { showToast(err.message); }
      setBusy(false);
      return;
    }
    const col = UNDO_COLS[e.kind];
    if (!col) return;
    const cur = (ctx.items ?? []).find((i) => i.id === e.item_id);
    if (cur && String(cur[col] ?? '') !== String(e.to_val ?? '')) { showToast('It has changed since, so Undo would overwrite that. Open it to change it by hand.'); return; }
    setBusy(true);
    try {
      const v = e.from_val === '' ? null : e.from_val;
      await saveItem(ctx.org.id, { id: e.item_id, [col]: col === 'priority' ? (v == null ? null : Number(v)) : col === 'archived' ? v === 'true' : v });
      showToast('Undone.'); onUndone?.(); await ctx.refreshItems?.();
    } catch (err) { showToast(err.message); }
    setBusy(false);
  }
  const canUndo = (e.via === 'email' && e.change_id) || (e.via === 'coach' && (e.kind === 'created' || UNDO_COLS[e.kind]));
  const who = e.via === 'migration' ? 'Portal update' : personName(ctx, e.by) || 'The system';
  const when = fmtDayTime(e.at);
  const via = e.via === 'migration' || e.kind === 'brainstormed' ? '' : e.via === 'coach' ? ' with Miles' : e.via === 'email' ? ' by email (Miles)' : e.via === 'slack' ? ' in Slack' : e.via === 'mcp' ? ' through MCP' : ' on the web';
  // Two rocks became one: the line leads to the other, which keeps its comments.
  if (e.kind === 'combined') {
    const other = (ctx.items ?? []).find((i) => i.id === e.to_val);
    return (
      <div className="meta histline">{when} · {e.from_val === 'into' ? 'Combined into' : 'Combined with'}{' '}
        {other ? <button type="button" className="xlink" onClick={() => window.dispatchEvent(new CustomEvent('cp-item', { detail: { id: other.id } }))}>{other.title}</button> : e.note ?? 'another record'} · {who}{via}
      </div>
    );
  }
  const text = {
    created: 'created it',
    state: `changed it from ${e.from_val} to ${e.to_val}`,
    due: `moved the date from ${fmtDay(e.from_val) || 'none'} to ${fmtDay(e.to_val) || 'none'}${e.in_time === false ? ' (after the date had passed)' : ''}`,
    owner: `handed it from ${personName(ctx, e.from_val) || 'nobody'} to ${personName(ctx, e.to_val) || 'nobody'}`,
    track: `marked it ${e.to_val === 'on' ? 'on track' : e.to_val === 'off' ? 'off track' : 'not set'}`,
    title: `renamed it from "${e.from_val}"`,
    body: e.from_val != null ? <>edited the details · <button className="xlink" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'See'} the earlier version</button></> : 'edited the details',
    archived: e.to_val === 'true' ? 'archived it' : 'restored it',
    type: `changed the type from ${e.from_val || 'none'} to ${e.to_val || 'none'}`,
    level: `changed who sees it from ${e.from_val || 'nobody'} to ${e.to_val || 'nobody'}`,
    team: e.to_val ? `moved it to ${(ctx.teams ?? []).find((t) => t.id === e.to_val)?.name ?? 'another team'}` : 'took it off its team',
    parent: e.to_val ? `tied it to ${(ctx.items ?? []).find((i) => i.id === e.to_val)?.title ?? 'another record'}` : 'untied it from what it sat under',
    behaviors: 'changed the behaviors practiced',
    proposal: `proposed "${e.to_val ?? ''}"`,
    brainstormed: `marked “${e.to_val ?? ''}”: Chosen in a brainstorm${e.from_val ? `, ${e.from_val}` : ''}`,
    proposal_chosen: `chose "${e.to_val ?? ''}"${e.note ? `: ${e.note}` : ''}`,
    decision_right: `changed who decides: ${rightName(e.from_val)} → ${rightName(e.to_val)}`,
    checked: `checked if it worked: ${{ keep: 'kept it', adjust: 'adjusted it', undo: 'undid it' }[e.to_val] ?? e.to_val}`,
    priority: `changed the priority from ${PRIORITY[e.from_val] ?? 'none'} to ${PRIORITY[e.to_val] ?? 'none'}`,
    code: `coded the week ending ${fmtDay(e.from_val)} ${e.to_val} (${CODES[e.to_val]?.label ?? e.to_val})`
  }[e.kind] ?? e.kind;
  return <div className="meta histline">{when} · {who} {text}{via}{canUndo && <> · <button type="button" className="xlink" disabled={busy} onClick={undo}>Undo</button></>}{open && <div className="earlier"><Rich text={e.from_val || '(empty)'} /></div>}</div>;
}

const UNDO_COLS = { state: 'state', due: 'due_on', owner: 'owner_id', title: 'title', body: 'body', priority: 'priority', archived: 'archived' };

/** What Miles did to these items, by item id: for the lines under a recap's lists. */
export function useMilesLines(items) {
  const [byItem, setByItem] = useState({});
  const key = items.map((i) => i.id).sort().join(',');
  const load = () => listMilesEvents(items.map((i) => i.id)).then((ev) => {
    const m = {};
    for (const e of ev) (m[e.item_id] ??= []).push(e);
    setByItem(m);
  }).catch(() => setByItem({}));
  useEffect(() => { load(); }, [key]);
  return [byItem, load];
}

/** "Weekly LTM, Nov 25": the ritual or system run an item was raised in. */
function sessionOf(ctx, iterationId) {
  if (!iterationId) return null;
  const it = (ctx.activity?.iterations ?? []).find((x) => x.id === iterationId);
  if (!it) return 'a session';
  const name = it.ritual?.name ?? (ctx.rituals ?? []).find((r) => r.id === it.ritual_id)?.name ?? 'a session';
  return `${name}, ${fmtDay(it.held_at)}`;
}

/** What an issue is tied to: a theme, an initiative, a rock or a measure. */
function TiedTo({ ctx, labels, f, setF, themes, initiatives, items }) {
  const rocks = (items ?? []).filter((x) => x.kind === 'rock' && isOpen(x));
  const measures = (ctx.measures ?? []).filter((m) => m.active !== false);
  const under = f.parent_id && !rocks.some((x) => x.id === f.parent_id) ? (items ?? []).find((x) => x.id === f.parent_id) : null;
  const realInit = (id) => initiatives.find((i) => i.id === id && !i.is_default);
  const value = f.parent_id ? `r:${f.parent_id}` : f.measure_id ? `m:${f.measure_id}`
    : f.initiative_id && realInit(f.initiative_id) ? `i:${f.initiative_id}` : f.theme_id ? `t:${f.theme_id}` : '';
  const pickTie = (v) => {
    const [k, id] = v ? v.split(':') : [null, null];
    const next = { ...f, parent_id: null, measure_id: null, initiative_id: null, theme_id: null };
    if (k === 't') next.theme_id = id;
    if (k === 'i') { next.initiative_id = id; next.theme_id = initiatives.find((i) => i.id === id)?.theme_id ?? null; }
    if (k === 'r') { next.parent_id = id; next.theme_id = rocks.find((x) => x.id === id)?.theme_id ?? null; }
    if (k === 'm') { next.measure_id = id; next.theme_id = measures.find((x) => x.id === id)?.theme_id ?? null; }
    setF(next);
  };
  const inits = initiatives.filter((i) => !i.is_default && i.state === 'open');
  return (
    <>
      <label className="fl" htmlFor="it-tied">Tied to, optional; it can be set later</label>
      <select id="it-tied" className="field" value={value} onChange={(e) => pickTie(e.target.value)}>
        <option value="">Nothing yet</option>
        {themes.length > 0 && <optgroup label={labels.theme.many}>{themes.map((t) => <option key={t.id} value={`t:${t.id}`}>{t.title}</option>)}</optgroup>}
        {inits.length > 0 && <optgroup label={labels.initiative.many}>{inits.map((i) => <option key={i.id} value={`i:${i.id}`}>{i.title}</option>)}</optgroup>}
        {rocks.length > 0 && <optgroup label={labels.rock.many}>{rocks.map((x) => <option key={x.id} value={`r:${x.id}`}>{x.title}</option>)}</optgroup>}
        {measures.length > 0 && <optgroup label={labels.measure.many}>{measures.map((m) => <option key={m.id} value={`m:${m.id}`}>{m.name}</option>)}</optgroup>}
        {under && <optgroup label={labels[under.kind]?.one ?? 'Item'}><option value={`r:${under.id}`}>{under.title}</option></optgroup>}
      </select>
    </>
  );
}

const DRAFT_KEYS = ['title', 'name', 'body', 'due_on', 'issue_type', 'done_means', 'success_outcome', 'description', 'unit', 'note'];

/**
 * Draft with Miles: opens Miles beside the form to ask what you need. Miles
 * asks before it assumes, and its card can put the draft into this form.
 * Styled like the Miles button in the top bar.
 */
export function MilesDraftButton({ ctx, kind, form }) {
  if (!ctx.openMilesDraft) return null;
  const labels = labelsFor(ctx.org);
  const soFar = {};
  for (const k of DRAFT_KEYS) if (form?.[k]) soFar[k] = String(form[k]).replace(/<[^>]+>/g, ' ').slice(0, 400);
  if (form?.owner_id) soFar.owner = personName(ctx, form.owner_id);
  if (form?.theme_id) soFar.theme = ctx.strategy?.themes?.find((t) => t.id === form.theme_id)?.title;
  if (form?.initiative_id) soFar.initiative = ctx.strategy?.initiatives?.find((t) => t.id === form.initiative_id && !t.is_default)?.title;
  if (form?.priority) soFar.priority = PRIORITY[form.priority];
  return (
    <button type="button" className="topbtn milesbtn draftmiles" onClick={() => ctx.openMilesDraft({ kind, label: labels[kind]?.one ?? kind, form: soFar })}
      title="Opens Miles beside this form. Tell it what you need; it asks before it assumes, and its card can fill the form. Nothing is saved until you press Save.">
      <img className="milesmark" src="/miles.webp" alt="" aria-hidden="true" />
      <span className="tlabel">Draft with Miles</span>
    </button>
  );
}

/** What a commitment is toward: a rock, issue or decision, or a measure. */
function Toward({ ctx, labels, f, setF, parents }) {
  const measures = (ctx.measures ?? []).filter((m) => m.active !== false);
  const value = f.parent_id ? `p:${f.parent_id}` : f.measure_id ? `m:${f.measure_id}` : '';
  const pick = (v) => {
    const [k, id] = v ? v.split(':') : [null, null];
    setF({ ...f, parent_id: k === 'p' ? id : null, measure_id: k === 'm' ? id : null });
  };
  const group = (kind) => parents.filter((p) => p.kind === kind);
  return (
    <>
      <label className="fl" htmlFor="it-parent">Toward, optional</label>
      <select id="it-parent" className="field" value={value} onChange={(e) => pick(e.target.value)}>
        <option value="">Nothing</option>
        {['rock', 'issue', 'decision'].filter((k) => group(k).length).map((k) => (
          <optgroup key={k} label={labels[k].many}>{group(k).map((p) => <option key={p.id} value={`p:${p.id}`}>{p.title}</option>)}</optgroup>
        ))}
        {measures.length > 0 && <optgroup label={labels.measure.many}>{measures.map((m) => <option key={m.id} value={`m:${m.id}`}>{m.name}</option>)}</optgroup>}
      </select>
    </>
  );
}

const PRIO_NAME = { 1: 'H', 2: 'M', 3: 'L' };

/**
 * What hangs off something you're viewing: its open issues, the decisions
 * that solve an issue, and the commitments toward it. Each row shows its key
 * fields and opens its details.
 *   to: { theme | initiative | rock | measure | issue | decision: id }
 *   show: which kinds to list, from 'issue', 'decision', 'commitment'
 */
export function LinkedItems({ ctx, to, show, quiet = false }) {
  const labels = labelsFor(ctx.org);
  const [open, setOpen] = useState(null);
  const all = ctx.items ?? [];
  const [k, id] = Object.entries(to)[0] ?? [];
  if (!id) return null;
  const linked = (i) => (
    k === 'theme' ? i.theme_id === id
      : k === 'initiative' ? i.initiative_id === id
        : k === 'measure' ? i.measure_id === id
          : i.parent_id === id);
  const lists = show.filter((kind) => keepsKind(ctx.org, kind) || ctx.viewOnly?.('execute')).map((kind) => {
    let rows = all.filter((i) => i.kind === kind && linked(i));
    if (kind === 'issue') rows = rows.filter(isOpen).sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9));
    if (kind === 'commitment') rows = rows.sort((a, b) => Number(!isOpen(a)) - Number(!isOpen(b)) || String(a.due_on).localeCompare(String(b.due_on)));
    if (kind === 'decision') rows = rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return { kind, rows };
  });
  if (quiet && lists.every((l) => !l.rows.length)) return null;
  const days = (i) => Math.max(0, Math.round((Date.now() - new Date(i.created_at)) / 86400000));
  // A new one starts already linked to what you're viewing.
  const themeOfThing = () => {
    if (k === 'theme') return id;
    if (k === 'initiative') return (ctx.strategy?.initiatives ?? []).find((x) => x.id === id)?.theme_id ?? null;
    if (k === 'measure') return (ctx.measures ?? []).find((x) => x.id === id)?.theme_id ?? null;
    return all.find((x) => x.id === id)?.theme_id ?? null;
  };
  const seedFor = (kind) => {
    const seed = { kind, level: 'org', theme_id: themeOfThing() };
    if (k === 'initiative') seed.initiative_id = id;
    else if (k === 'measure') seed.measure_id = id;
    else if (k !== 'theme') seed.parent_id = id;
    return seed;
  };

  return (
    <div className="linked">
      {lists.map(({ kind, rows }) => (
        <Section key={kind} k={`linked.${kind}`} className="linkedset" level={4}
          title={`${kind === 'issue' ? `Open ${labels.issue.many.toLowerCase()}` : labels[kind].many} (${rows.length})`}
          actions={<button type="button" className="xlink" onClick={() => setOpen({ seed: seedFor(kind) })}>+ {labels[kind].one}</button>}>
          {!rows.length
            ? <p className="meta">None yet. + {labels[kind].one} starts one already tied to this.</p>
            : (
              <table className="mtable ptable linkedtable">
                <thead>
                  <tr>
                    <th>{labels[kind].one}</th>
                    {kind === 'issue' && <><th>Priority</th><th>Owns solving it</th><th>Days open</th></>}
                    {kind === 'decision' && <><th>Decided by</th><th>Decided</th></>}
                    {kind === 'commitment' && <><th>Owner</th><th>Due</th></>}
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.id}>
                      <td className="name"><button type="button" className="xlink strong" onClick={() => setOpen(i)}>{i.title}</button><div className="rowsocial"><RowSocial ctx={ctx} item={i} /></div></td>
                      {kind === 'issue' && <>
                        <td>{i.priority ? <span className={`prio p-${PRIO_NAME[i.priority]}`}>{PRIO_NAME[i.priority]}</span> : <span className="gap">&mdash;</span>}</td>
                        <td className="nowrap">{personName(ctx, i.owner_id)}</td>
                        <td>{days(i)}</td>
                      </>}
                      {kind === 'decision' && <>
                        <td className="nowrap">{personName(ctx, i.owner_id)}</td>
                        <td>{fmtDay(String(i.created_at).slice(0, 10))}</td>
                      </>}
                      {kind === 'commitment' && <>
                        <td className="nowrap">{personName(ctx, i.owner_id)}</td>
                        <td>{fmtDay(i.due_on)}</td>
                      </>}
                      <td><StateChip item={i} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </Section>
      ))}
      <OpenItem ctx={ctx} open={open} onClose={() => setOpen(null)} />
    </div>
  );
}

/**
 * A list of items with the one filter bar: search, type and owner, newest
 * first, by type or by due date, and closed and archived ones on request. A
 * team's page and a rhythm's page use it.
 */
export function ItemList({ ctx, items, labels, onOpen, noun = 'items', empty = 'Nothing here yet.', miles = false }) {
  const [lines, reloadLines] = useMilesLines(miles ? items : []);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('all');
  const [owner, setOwner] = useState('all');
  const [sort, setSort] = useState('newest');
  const [closed, setClosed] = useState(false);
  const [archived, setArchived] = useState(false);
  const live = items.filter((i) => archived || !i.archived);
  const nOpen = live.filter(isOpen).length;
  const kinds = [...new Set(items.map((i) => i.kind))];
  const owners = [...new Set(items.map((i) => i.owner_id).filter(Boolean))]
    .map((id) => [id, personName(ctx, id) || 'Someone']).sort((a, b) => a[1].localeCompare(b[1]));
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = live
    .filter((i) => closed || isOpen(i))
    .filter((i) => kind === 'all' || i.kind === kind)
    .filter((i) => owner === 'all' || i.owner_id === owner)
    .filter((i) => !words.length || words.every((w) => [i.title, i.body, personName(ctx, i.owner_id), labels[i.kind]?.one].join(' ').toLowerCase().includes(w)))
    .sort((a, b) => (sort === 'type' ? String(labels[a.kind]?.one ?? a.kind).localeCompare(String(labels[b.kind]?.one ?? b.kind))
      : sort === 'due' ? String(a.due_on ?? '9').localeCompare(String(b.due_on ?? '9')) : 0)
      || String(b.created_at).localeCompare(String(a.created_at)));
  if (!items.length) return <Empty>{empty}</Empty>;
  return (
    <>
      <ListBar q={q} setQ={setQ} placeholder={`Search ${noun}`}
        picks={[
          { label: 'Type', value: kind, set: setKind, all: 'all', options: kinds.map((k) => [k, labels[k]?.many ?? k]) },
          { label: 'Owner', value: owner, set: setOwner, all: 'all', options: owners },
          { label: 'Order', value: sort, set: setSort, all: 'newest', noAll: true, always: true, aria: 'Order',
            options: [['newest', 'Newest first'], ['type', 'By type'], ['due', 'By due date']] }
        ]}
        shows={[
          { label: 'Closed', on: closed, set: setClosed },
          { label: 'Archived', on: archived, set: setArchived, hidden: !items.some((i) => i.archived) }
        ]}
        shown={shown.length} total={closed ? live.length : nOpen} unit={closed ? '' : ' open'} />
      {shown.length
        ? <div className={`rowlist${miles ? ' widelist' : ''}`}>{shown.map((i) => <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={onOpen} lines={lines[i.id]} onLinesChanged={reloadLines} />)}</div>
        : !closed && nOpen === 0 ? <Empty>{`All ${live.length} are closed. Tick Closed to see them.`}</Empty>
          : <Empty match onClear={() => { setQ(''); setKind('all'); setOwner('all'); setSort('newest'); setClosed(false); setArchived(false); }} />}
    </>
  );
}

/* ------------------------------------------------- closing an issue */

const CLOSING = ['solved', 'dropped'];
/** An issue about to close with no decision or action item on it. */
const needsCloseCheck = (ctx, item, state) => item?.kind === 'issue' && CLOSING.includes(state) && !CLOSING.includes(item.state)
  && !(ctx.items ?? []).some((x) => x.parent_id === item.id && ['decision', 'commitment'].includes(x.kind));

/**
 * Before an issue closes from anywhere: if nothing hangs off it, ask, with a
 * chance to add a decision, an action item, or both, tied to it. Resolves
 * true to go ahead and close it, false to leave it open.
 */
/**
 * Marking an action item done asks which behaviors were used (none, one or
 * more); they count as practiced for its owner. Resolves true once saved.
 */
function askDone(item) {
  return new Promise((resolve) => window.dispatchEvent(new CustomEvent('cp-done', { detail: { item, resolve } })));
}

export function DoneDialog({ ctx, item: given, onDone }) {
  const labels = labelsFor(ctx.org);
  const item = { ...((ctx.items ?? []).find((x) => x.id === given.id) ?? {}), ...given };
  const [bs, setBs] = useState(item.behavior_ids ?? []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try { await saveItem(ctx.org.id, { id: item.id, state: 'done', behavior_ids: bs }); await ctx.refreshItems?.(); onDone(true); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Mark "${item.title}" done?`} onClose={() => onDone(false)}
      footer={<>
        {err && <span className="err">{err}</span>}
        <button className="btn ghost" onClick={() => onDone(false)}>Cancel</button>
        <button className="btn" onClick={go} disabled={busy}>{busy ? 'Saving…' : 'Mark done'}</button>
      </>}>
      <BehaviorPick ctx={ctx} value={bs} onChange={setBs} label={`${ctx.term?.Many ?? 'Behaviors'} used doing this ${labels.commitment.one.toLowerCase()}, optional`} />
    </Modal>
  );
}

export function askIssueClose(ctx, item, state) {
  if (!needsCloseCheck(ctx, item, state)) return Promise.resolve(true);
  return new Promise((resolve) => window.dispatchEvent(new CustomEvent('cp-issue-close', { detail: { item, state, resolve } })));
}

export function IssueCloseDialog({ ctx, item, state, onDone, intro = null, title = null, cancel = 'Keep it open' }) {
  const labels = labelsFor(ctx.org);
  const [d, setD] = useState({ on: false, title: '' });
  const [a, setA] = useState({ on: false, title: '', owner: item.owner_id ?? ctx.userId, due: '' });
  const [bs, setBs] = useState([]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const base = { level: item.level ?? 'org', team_id: item.team_id ?? null, parent_id: item.id, state: 'open', behavior_ids: bs };
  const go = async () => {
    setErr('');
    const miss = closeOptionsError(ctx, d, a);
    if (miss) return setErr(miss);
    setBusy(true);
    try {
      if (d.on) await saveItem(ctx.org.id, { ...base, kind: 'decision', title: d.title.trim(), owner_id: ctx.userId, check_on: d.check || null, value_ids: d.values ?? [] });
      if (a.on) await saveItem(ctx.org.id, { ...base, kind: 'commitment', title: a.title.trim(), owner_id: a.owner, due_on: a.due });
      // Kept in Activity, and followers hear it, as when a proposal is chosen.
      const said = comment.trim();
      if (said) await addComment(ctx.org.id, 'item', item.id, d.on ? `Decided "${d.title.trim()}". ${said}` : said).catch((e) => showToast(`Your comment wasn't saved: ${e.message}`));
      await ctx.refreshItems?.();
      onDone(true, said);
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  const verb = state === 'dropped' ? 'Drop' : 'Close';
  return (
    <Modal title={title ?? `${verb} "${item.title}"?`} onClose={() => onDone(false)}
      footer={<>
        {err && <span className="err">{err}</span>}
        <button className="btn ghost" onClick={() => onDone(false)}>{cancel}</button>
        <button className="btn" onClick={go} disabled={busy}>{d.on || a.on ? `Add and ${verb.toLowerCase()} it` : `${verb} it anyway`}</button>
      </>}>
      {intro ?? <p className="confirmbody">No {labels.decision.one.toLowerCase()} or {labels.commitment.one.toLowerCase()} is attached to this {labels.issue.one.toLowerCase()}. Add one or both, tied to it, before it {state === 'dropped' ? 'drops' : 'closes'}?</p>}
      <CloseOptions ctx={ctx} d={d} setD={setD} a={a} setA={setA} b={bs} setB={setBs} />
      <label className="fl" htmlFor="close-comment">A comment, optional</label>
      <textarea id="close-comment" className="field" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Everyone following hears what was decided, with this." />
    </Modal>
  );
}
