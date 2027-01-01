import React, { useEffect, useRef, useState } from 'react';
import { Rich } from './RichText.jsx';
export { MilesButton } from './MilesButton.jsx';
import PracticeCard from './PracticeCard.jsx';
import {
  askMiles, listMilesThreads, getMilesThread, rateMilesMessage, getAiUsage,
  updateBehaviorField, updateRitualField, saveItem, deleteItem, coachUpdateItem, setMilesActions, setItemWeek, listPeriodData, getMeasureValue, saveMeasureValue,
  saveStrategy, deleteStrategy, createMeasure, deleteMeasure, createBehavior, deleteBehavior, saveMeasureGoal,
  saveRhythm, deleteRhythm, createTeam, addToTeam, deleteTeam, setAgendaSlots, saveAnswer, addProposal, addComment
} from '../lib/api.js';
import { activeSession, onScreen } from '../lib/sessionScope.js';
import { buildDraftFor } from '../lib/buildDraft.js';
import { setCultureStep } from '../lib/api.js';
import { meterNote } from '../../supabase/functions/_shared/miles.js';
import { agendaOf } from '../lib/agenda.js';

// Bands live with the Execute screen's period data; tell it to reload.
const periodsChanged = () => window.dispatchEvent(new Event('cp:periods-changed'));
import { labelsFor, personName, fmtDay } from './items.jsx';
import { weekEnding, todayISO, CODES, fmtNum } from '../lib/periods.js';
import { codeHome } from '../lib/versions.js';
import OpenItem from './OpenItem.jsx';

/**
 * Miles, the coach: a button at the far right of the top bar that opens a
 * panel beside any page (full screen on a phone). Conversations are private.
 * Miles starts from the page you're on, so on a behavior you can just ask
 * about "this one".
 */

// [[b:3]] and [[r:R2]] in an answer become links into the portal. They are
// written as links to a placeholder address so the shared formatter keeps
// them, then caught on click.
const REF_HOST = 'https://miles.ref/';

function withLinks(text, ctx) {
  const byNum = new Map((ctx.behaviors ?? []).map((b) => [Number(b.number), b]));
  const find = (rows, ref) => ref.length >= 6 && (rows ?? []).find((x) => String(x.id).startsWith(ref.toLowerCase()));
  return String(text ?? '').replace(/\[\[(b|r|i|t|n|m):\s*([A-Za-z0-9]+)\]\]/g, (m, kind, ref) => {
    if (kind === 'b') {
      const b = byNum.get(Number(ref));
      return b ? `[${String(b.number).padStart(2, '0')} ${b.title}](${REF_HOST}b/${b.id})` : m;
    }
    if (kind === 'r') {
      const r = find(ctx.rituals, ref);
      return r ? `[${r.name}](${REF_HOST}r/${r.id})` : m;
    }
    if (kind === 'i') {
      const i = find(ctx.items, ref);
      return i ? `[${i.title}](${REF_HOST}i/${i.id})` : 'an item you can no longer see';
    }
    if (kind === 'm') {
      const x = find(ctx.measures, ref);
      return x ? `[${x.name}](${REF_HOST}m/${x.id})` : m;
    }
    const s = find(kind === 't' ? ctx.strategy?.themes : ctx.strategy?.initiatives, ref);
    return s ? `[${s.title}](${REF_HOST}x/${s.id})` : m;
  });
}

/* ------------------------------------------------------------ cards */

// Words that changed, marked, so a long rule shows what is different.
function diffWords(from, to) {
  const a = String(from ?? '').split(/(\s+)/), b = String(to ?? '').split(/(\s+)/);
  const n = a.length, m = b.length;
  if (n * m > 40000) return [{ t: to, add: true }];
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  const push = (t, kind) => { const last = out[out.length - 1]; if (last && last.kind === kind) last.t += t; else out.push({ t, kind }); };
  while (i < n && j < m) {
    if (a[i] === b[j]) { push(a[i], 'same'); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) { push(a[i], 'del'); i++; } else { push(b[j], 'add'); j++; }
  }
  while (i < n) push(a[i++], 'del');
  while (j < m) push(b[j++], 'add');
  return out;
}

function Diff({ from, to }) {
  return (
    <p className="mdiff">
      {diffWords(from, to).map((p, k) => p.kind === 'same' ? <span key={k}>{p.t}</span>
        : p.kind === 'add' ? <ins key={k}>{p.t}</ins> : <del key={k}>{p.t}</del>)}
    </p>
  );
}

const FIELD_LABEL = { state: 'State', due_on: 'Due', owner_id: 'Owner', title: 'Title', week_code: 'This week', theme_id: 'Theme' };

function showValue(ctx, k, v) {
  if (v === null || v === undefined || v === '') return 'none';
  if (k === 'owner_id') return personName(ctx, v);
  if (k === 'due_on') return fmtDay(v);
  if (k === 'theme_id') return ctx.strategy?.themes?.find((t) => t.id === v)?.title ?? 'a theme';
  if (k === 'week_code') return CODES[v]?.label ?? 'none';
  return String(v);
}

// A rock's weekly code is its own record; everything else goes through coach_update_item.
async function applyItem(ctx, id, changes) {
  const { week_code: code, ...rest } = changes;
  if (Object.keys(rest).length) await coachUpdateItem(id, rest);
  if (code !== undefined) {
    // A code goes on the rock whose period holds the week (R11.31).
    const week = weekEnding(todayISO());
    const rock = (ctx.items ?? []).find((i) => i.id === id);
    const home = rock ? codeHome(rock, week, (await listPeriodData(ctx.org.id)).versions.filter((v) => v.scope === 'rocks' && v.kind === 'quarter'), ctx.items) : { id };
    if (!home.id) throw new Error(home.startsOn ? `No week is open to code until ${fmtDay(home.startsOn)}.` : 'That week is closed for this rock.');
    await setItemWeek(ctx.org.id, home.id, week, code || null);
  }
}

/** Saves or puts back a week's number, unless someone changed it since the card was made (R11.32). */
export async function applyMeasureValue(ctx, a, undo = false) {
  const now = await getMeasureValue(a.measureId, a.week);
  if (now !== (undo ? a.to : a.from)) throw new Error(`That week now reads ${now ?? 'nothing'}, so nothing was changed. Ask again for a new card.`);
  await saveMeasureValue(ctx.org.id, a.measureId, a.week, undo ? a.from : a.to);
  periodsChanged();
}

/**
 * Makes one proposed change as you and returns the card as saved (with the
 * new record's id, so Undo can remove it). `refresh` false leaves reloading
 * the screens to the caller, as Save all does once at the end.
 */
async function saveAction(ctx, a, refresh = true) {
  const after = async (fn) => { if (refresh) await fn(); };
  const saved = (extra = {}) => ({ ...a, ...extra, status: 'saved' });
  if (a.type === 'behavior') { await updateBehaviorField(ctx.org.id, a.id, a.field, a.to, a.from); await after(ctx.reload); return saved(); }
  if (a.type === 'ritual') { await updateRitualField(a.id, a.field, a.to); await after(ctx.reload); return saved(); }
  if (a.type === 'item_update') { await applyItem(ctx, a.id, a.changes); await after(ctx.refreshItems); return saved(); }
  if (a.type === 'bands') { await saveMeasureGoal(ctx.org.id, a.measureId, a.versionId, a.bands); periodsChanged(); return saved(); }
  if (a.type === 'measure_value') { await applyMeasureValue(ctx, a); return saved(); }
  if (a.type === 'session_comment') {
    await saveAnswer(a.iterationId, a.ritualId, a.text);
    window.dispatchEvent(new CustomEvent('cp-answers', { detail: { iterationId: a.iterationId } }));
    return saved();
  }
  if (a.type === 'proposal' || a.type === 'proposal_comment') {
    // Their own proposal or comment; 'coach' marks it as drafted with Miles.
    if (a.type === 'proposal') await addProposal(ctx.org.id, a.kind, a.id, a.wording, 'change', { short: a.title, via: 'coach' });
    else await addComment(ctx.org.id, a.kind, a.id, a.body);
    window.dispatchEvent(new CustomEvent('cp-record-changed', { detail: { id: a.id } }));
    return saved();
  }
  if (a.type === 'ritual_minutes') { await setAgendaSlots(a.rows.map((x) => ({ id: x.id, fields: { minutes: x.to } }))); await after(ctx.reload); return saved(); }
  if (a.type === 'agenda_order') { await setAgendaSlots(a.rows.map((x) => ({ id: x.id, fields: { position: x.to } }))); await after(ctx.reload); return saved(); }
  if (a.type === 'rhythm_new') {
    // "The agenda goes out Monday morning": the Before rituals' timing, set for every one of them.
    const timed = a.beforeDays != null || a.afterDays != null
      ? agendaOf(ctx, a.row.system_category_id).filter((x) => x.part !== 'meeting' && !x.ritual.archived).map((x) => {
        const d = x.part === 'before' ? a.beforeDays : a.afterDays;
        return { ritual_id: x.ritual.id, part: x.part, lead_user_id: null, delay_minutes: d == null ? (x.delay_minutes ?? null) : x.part === 'before' ? -Math.max(1, d) * 1440 : d * 1440 };
      }) : [];
    const r = await saveRhythm(ctx.org.id, a.row, a.people ?? [], timed);
    await after(ctx.reload);
    return saved({ createdId: r?.id });
  }
  if (a.type === 'team_new') {
    const t = await createTeam(ctx.org.id, a.row.name, { purpose: a.row.purpose, join: (a.people ?? []).includes(ctx.userId) });
    for (const u of (a.people ?? []).filter((x) => x !== ctx.userId)) await addToTeam(ctx.org.id, t.id, u);
    await after(ctx.reload);
    return saved({ createdId: t?.id });
  }
  let created = null;
  if (a.type === 'item_new') {
    // Added while a session runs, it belongs to that session.
    const s = activeSession();
    created = await saveItem(ctx.org.id, s?.id ? { ...a.row, source_iteration_id: s.id } : a.row);
    if (created?.id && !s?.id) s?.onItem?.({ id: created.id, kind: created.kind, title: created.title });
  }
  else if (a.type === 'theme_new') created = await saveStrategy('themes', { ...a.row, org_id: ctx.org.id, position: (ctx.strategy?.themes ?? []).length });
  else if (a.type === 'initiative_new') created = await saveStrategy('initiatives', { ...a.row, org_id: ctx.org.id });
  else if (a.type === 'measure_new') {
    created = await createMeasure(ctx.org.id, { ...a.row, position: (ctx.measures ?? []).length });
    for (const g of a.goals ?? []) if (created?.id) await saveMeasureGoal(ctx.org.id, created.id, g.versionId, g.bands);
    if (a.goals?.length) periodsChanged();
  }
  else if (a.type === 'behavior_new') {
    // Drafting from Build your culture: it starts as a draft and checks off Gather and Refine (R11.27).
    const building = buildDraftFor(ctx.org.id);
    created = await createBehavior(ctx.org.id, building ? { ...a.row, is_draft: true } : a.row);
    if (building) for (const step of ['gather', 'refine']) await setCultureStep(ctx.org.id, step, 'miles').catch(() => {});
    await after(ctx.reload);
    return saved({ createdId: created?.id });
  } else throw new Error("This card can't be saved.");
  await after(ctx.refreshItems);
  return saved({ createdId: created?.id });
}
// Save all leaves a recognition alone (it opens as a form, for you to post) and a
// practice draft (its parts are chosen one by one on the card).
const savable = (a) => a.status === 'proposed' && !['recognition_new', 'behavior_practice'].includes(a.type);
const needsReload = (a) => ['behavior', 'ritual', 'behavior_new', 'ritual_minutes', 'agenda_order', 'rhythm_new', 'team_new'].includes(a.type);

/** One proposed change: Save makes it as you; Undo puts it back. */
export function ActionCard({ ctx, action, onChange }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const labels = labelsFor(ctx.org);
  const run = async (fn, status, extra = {}) => {
    setBusy(true); setErr('');
    try { await fn(); onChange({ ...action, ...extra, status }); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const a = action;

  const apply = async () => {
    // A recognition is the person's own to post: the card opens the form, filled in.
    if (a.type === 'recognition_new') {
      window.dispatchEvent(new CustomEvent('cp-recognize', { detail: { seed: a.seed } }));
      return onChange({ ...a, status: 'used' });
    }
    setBusy(true); setErr('');
    try { onChange(await saveAction(ctx, a)); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const undo = () => {
    if (a.type === 'behavior') return run(async () => { await updateBehaviorField(ctx.org.id, a.id, a.field, a.from, a.to); await ctx.reload(); }, 'undone');
    if (a.type === 'ritual') return run(async () => { await updateRitualField(a.id, a.field, a.from); await ctx.reload(); }, 'undone');
    if (a.type === 'item_update') return run(async () => { await applyItem(ctx, a.id, a.before); await ctx.refreshItems(); }, 'undone');
    if (a.type === 'item_new') return run(async () => { await deleteItem(a.createdId); await ctx.refreshItems(); }, 'undone');
    if (a.type === 'theme_new') return run(async () => { await deleteStrategy('themes', a.createdId); await ctx.refreshItems(); }, 'undone');
    if (a.type === 'initiative_new') return run(async () => { await deleteStrategy('initiatives', a.createdId); await ctx.refreshItems(); }, 'undone');
    if (a.type === 'measure_new') return run(async () => { await deleteMeasure(a.createdId); await ctx.refreshItems(); periodsChanged(); }, 'undone');
    if (a.type === 'bands') return run(async () => { await saveMeasureGoal(ctx.org.id, a.measureId, a.versionId, a.before); periodsChanged(); }, 'undone');
    if (a.type === 'measure_value') return run(() => applyMeasureValue(ctx, a, true), 'undone');
    if (a.type === 'behavior_new') return run(async () => { await deleteBehavior(a.createdId); await ctx.reload(); }, 'undone');
    if (a.type === 'ritual_minutes') return run(async () => { await setAgendaSlots(a.rows.map((x) => ({ id: x.id, fields: { minutes: x.from } }))); await ctx.reload(); }, 'undone');
    if (a.type === 'session_comment') return run(async () => { await saveAnswer(a.iterationId, a.ritualId, a.before ?? ''); window.dispatchEvent(new CustomEvent('cp-answers', { detail: { iterationId: a.iterationId } })); }, 'undone');
    if (a.type === 'agenda_order') return run(async () => { await setAgendaSlots(a.rows.map((x) => ({ id: x.id, fields: { position: x.from } }))); await ctx.reload(); }, 'undone');
    if (a.type === 'rhythm_new') return run(async () => { await deleteRhythm(a.createdId); await ctx.reload(); }, 'undone');
    if (a.type === 'team_new') return run(async () => { await deleteTeam(a.createdId); await ctx.reload(); }, 'undone');
  };

  // A matching New form is open: the card can fill it instead of saving.
  const cardKind = a.type === 'item_new' ? a.row?.kind : { theme_new: 'theme', initiative_new: 'initiative', measure_new: 'measure' }[a.type];
  const formKind = ctx.draftTarget && cardKind && ctx.draftTarget.kind === cardKind ? cardKind : null;
  const NEW_HEAD = { theme_new: labels.theme.one, initiative_new: labels.initiative.one, measure_new: labels.measure.one, behavior_new: ctx.term?.One ?? 'Behavior' };
  const head = NEW_HEAD[a.type] ? `New ${NEW_HEAD[a.type].toLowerCase()}`
    : a.type === 'item_new' ? `New ${labels[a.row.kind]?.one.toLowerCase() ?? a.row.kind}`
    : a.type === 'bands' ? `${labels.measure.one} bands: ${a.label}`
    : a.type === 'measure_value' ? `${labels.measure.one} number: ${a.label}`
    : a.type === 'item_update' ? `${labels[a.kind]?.one ?? 'Item'}: ${a.label}`
    : a.type === 'session_comment' ? `Your comment: ${a.label}`
    : a.type === 'ritual_minutes' ? `Minutes: ${a.label}`
    : a.type === 'agenda_order' ? `Agenda order: ${a.label}`
    : a.type === 'rhythm_new' ? 'New rhythm'
    : a.type === 'team_new' ? 'New team'
    : a.type === 'recognition_new' ? `Recognize ${a.label}`
    : a.type === 'proposal' ? `Your proposal: ${a.label}`
    : a.type === 'proposal_comment' ? `Your comment: ${a.label}`
      : `${a.label} · ${a.fieldName}`;

  return (
    <div className={`mcard s-${a.status}`}>
      <div className="mcardhead">{head}</div>
      {(a.type === 'behavior' || a.type === 'ritual') && <Diff from={a.from} to={a.to} />}
      {a.type === 'item_update' && (
        <ul className="mchanges">
          {Object.keys(a.changes).map((k) => (
            <li key={k}><span className="meta">{FIELD_LABEL[k] ?? k}</span> <del>{showValue(ctx, k, a.before[k])}</del> → <ins>{showValue(ctx, k, a.changes[k])}</ins></li>
          ))}
        </ul>
      )}
      {NEW_HEAD[a.type] && (
        <ul className="mchanges">
          <li><b>{a.row.title ?? a.row.name}</b></li>
          {a.themeTitle && <li><span className="meta">{labels.theme.one}</span> {a.themeTitle}</li>}
          {a.row.success_outcome && <li><span className="meta">3-year outcome</span> {a.row.success_outcome}</li>}
          {a.row.done_means && <li><span className="meta">Done looks like</span> {a.row.done_means}</li>}
          {a.row.year && <li><span className="meta">Year</span> {a.row.year}</li>}
          {a.row.unit && <li><span className="meta">Unit</span> {a.row.unit} · {a.row.direction === 'down' ? 'lower' : 'higher'} is better</li>}
          {a.row.description && <li><span className="meta">{a.type === 'behavior_new' ? 'Description' : 'What it covers'}</span> {a.row.description}</li>}
          {a.row.hard_rule && <li><span className="meta">Rule</span> {a.row.hard_rule}</li>}
          {a.row.failure_state && <li><span className="meta">Failure looks like</span> {a.row.failure_state}</li>}
          {a.row.quick_tip && <li><span className="meta">Try this</span> {a.row.quick_tip}</li>}
          {[['coaching_tips', 'Coaching tips'], ['teaching_points', 'Teaching points'], ['questions', 'Questions']].map(([k, l]) => a.row[k]?.length > 0 && <li key={k}><span className="meta">{l}</span> {a.row[k].join(' · ')}</li>)}
          {a.type === 'behavior_new' && a.row.categories?.length > 0 && <li><span className="meta">6Cs</span> {a.row.categories.join(', ')}</li>}
          {a.type === 'behavior_new' && a.row.valueIds?.length > 0 && <li><span className="meta">Values</span> {a.row.valueIds.map((id) => ctx.values?.find((v) => v.id === id)?.name).filter(Boolean).join(', ')}</li>}
          {a.row.note && <li><span className="meta">Counted</span> {a.row.note}</li>}
          {a.row.rollup && <li><span className="meta">Sum type</span> {{ avg: 'Avg', sum: 'Sum', last: 'Last' }[a.row.rollup]}</li>}
          {(a.goals ?? []).map((g) => (
            <li key={g.versionId}><span className="meta">Bands, {g.versionLabel}</span> {g.bands.threshold ?? '–'} / {g.bands.target ?? '–'} / {g.bands.stretch ?? '–'}</li>
          ))}
          {a.row.owner_id && <li><span className="meta">Owner</span> {personName(ctx, a.row.owner_id)}</li>}
        </ul>
      )}
      {a.type === 'ritual_minutes' && (
        <ul className="mchanges">
          {a.rows.map((x) => (
            <li key={x.id}><span className="meta">{x.system}</span> <del>{x.from ?? 'none'} min</del> → <ins>{x.to} min</ins> <span className="meta">· session {x.totalFrom} → {x.totalTo} min</span></li>
          ))}
        </ul>
      )}
      {a.type === 'proposal' && <><ul className="mchanges"><li><b>{a.title}</b></li></ul><p className="mcomment">{a.wording}</p></>}
      {a.type === 'proposal_comment' && <p className="mcomment">{a.body}</p>}
      {a.type === 'session_comment' && (a.before ? <Diff from={a.before} to={a.text} /> : <p className="mcomment">{a.text}</p>)}
      {a.type === 'agenda_order' && (
        <ol className="mchanges">
          {a.after.map((n, i) => <li key={i}>{n}{a.before[i] !== n && <span className="meta"> (was {a.before.indexOf(n) + 1})</span>}</li>)}
        </ol>
      )}
      {a.type === 'recognition_new' && (
        <ul className="mchanges">
          <li><b>{a.seed.title}</b></li>
          <li>{a.seed.body}</li>
          {a.behaviorName && <li><span className="meta">{ctx.term?.One ?? 'Behavior'}</span> {a.behaviorName}</li>}
        </ul>
      )}
      {(a.type === 'rhythm_new' || a.type === 'team_new') && (
        <ul className="mchanges">
          <li><b>{a.row.name}</b></li>
          {a.systemName && <li><span className="meta">System</span> {a.systemName}</li>}
          {a.when && <li><span className="meta">When</span> {a.when}{a.row.starts_on ? `, from ${fmtDay(a.row.starts_on)}` : ''}</li>}
          {a.row.purpose && <li><span className="meta">Purpose</span> {a.row.purpose}</li>}
          {a.teamName ? <li><span className="meta">For</span> team {a.teamName}</li>
            : <li><span className="meta">{a.type === 'team_new' ? 'People' : 'For'}</span> {(a.peopleNames ?? []).join(', ') || 'no one yet'}</li>}
        </ul>
      )}
      {a.type === 'measure_value' && (
        <ul className="mchanges">
          <li><span className="meta">Week ending</span> {fmtDay(a.week)}</li>
          {a.period && <li><span className="meta">Period</span> {a.period}</li>}
          <li><span className="meta">Number</span> {a.from !== null && <><del>{fmtNum(a.from)}</del> → </>}<ins>{fmtNum(a.to)}</ins>{a.unit ? ` ${a.unit}` : ''}</li>
        </ul>
      )}
      {a.type === 'bands' && (
        <ul className="mchanges">
          <li><span className="meta">Version</span> {a.versionLabel}</li>
          {['threshold', 'target', 'stretch'].map((k) => (
            <li key={k}><span className="meta">{k[0].toUpperCase() + k.slice(1)}</span> {a.before[k] !== a.bands[k] ? <><del>{a.before[k] ?? 'none'}</del> → <ins>{a.bands[k] ?? 'none'}</ins></> : (a.bands[k] ?? 'none')}</li>
          ))}
        </ul>
      )}
      {a.type === 'item_new' && (
        <ul className="mchanges">
          <li><b>{a.row.title}</b></li>
          {a.row.due_on && <li><span className="meta">Due</span> {fmtDay(a.row.due_on)}</li>}
          <li><span className="meta">Owner</span> {personName(ctx, a.row.owner_id)}</li>
          {a.row.theme_id && <li><span className="meta">{labels.theme.one}</span> {showValue(ctx, 'theme_id', a.row.theme_id)}</li>}
        </ul>
      )}
      {a.reason && a.status === 'proposed' && <p className="meta">{a.reason}</p>}
      {err && <p className="milesErr">{err}</p>}
      <div className="mcardbtns">
        {a.status === 'proposed' && <>
          {formKind && (
            <button className="btn small" onClick={() => { ctx.draftTarget.fill(a.row); onChange({ ...a, status: 'used' }); }}
              title="Puts this into the form you have open. Nothing is saved until you press Save there.">Put in the form</button>
          )}
          <button className={formKind ? 'btn ghost small' : 'btn small'} onClick={apply} disabled={busy}>{a.type === 'recognition_new' ? 'Open the form' : busy ? 'Saving…' : a.type.startsWith('proposal') ? 'Post' : 'Save'}</button>
          <button className="btn ghost small" onClick={() => onChange({ ...a, status: 'declined' })} disabled={busy}>Not now</button>
        </>}
        {a.status === 'saved' && (a.type.startsWith('proposal')
          ? <><span className="mstatus ok">Posted</span><button className="btn ghost small" onClick={() => window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind: a.kind, id: a.id, action: 'proposals' } }))}>Open it</button></>
          : <><span className="mstatus ok">Saved</span><button className="btn ghost small" onClick={undo} disabled={busy}>Undo</button></>)}
        {a.status === 'undone' && <span className="mstatus">Undone</span>}
        {a.status === 'declined' && <span className="mstatus">Not saved</span>}
        {a.status === 'used' && <span className="mstatus ok">{a.type === 'recognition_new' ? 'In the form. Check it, then post it there.' : 'In the form. Check it, then Save there.'}</span>}
      </div>
    </div>
  );
}

const STARTERS = [
  'Which of our behaviors does the record show we live least?',
  'What matters most for me this week?',
  'Suggest one change to a ritual that would help.',
  'Help us write a new behavior.'
];

export default function MilesPanel({ ctx, page, onClose, draft, name = 'Miles' }) {
  const [threads, setThreads] = useState([]);
  const [threadId, setThreadId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [usage, setUsage] = useState(null);
  const [showPast, setShowPast] = useState(false);
  const [openItem, setOpenItem] = useState(null);
  const endRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    listMilesThreads().then(setThreads).catch(() => {});
    getAiUsage(ctx.org.id).then(setUsage).catch(() => {});
    inputRef.current?.focus();
    const esc = (e) => { if (e.key === 'Escape' && !document.querySelector('.scrim')) onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages, busy]);

  // Draft with Miles, from a New form: a fresh conversation, started for you to finish.
  useEffect(() => {
    if (!draft) return;
    if (draft.thread) { setShowPast(false); setErr(''); setThreadId(draft.thread); getMilesThread(draft.thread).then(setMessages).catch(() => {}); return; }
    setThreadId(null); setMessages([]); setErr(''); setShowPast(false);
    const t = draft.form?.title || draft.form?.name;
    // An email link's question (draft.ask), or a New form's draft.
    setText(draft.ask ?? `Help me draft a new ${String(draft.label).toLowerCase()}${t ? `: "${t}"` : ''}. `);
    setTimeout(() => { const el = inputRef.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 50);
  }, [draft?.n]);

  const openThread = async (id) => {
    setShowPast(false); setErr('');
    setThreadId(id);
    setMessages(await getMilesThread(id));
  };

  const fresh = () => { setThreadId(null); setMessages([]); setErr(''); setShowPast(false); inputRef.current?.focus(); };

  const send = async (q) => {
    const message = (q ?? text).trim();
    if (!message || busy) return;
    setErr(''); setText(''); setBusy(true);
    setMessages((m) => [...m, { id: `local-${Date.now()}`, role: 'user', content: message }]);
    try {
      const formOpen = draft?.label && ctx.draftTarget?.kind ? { kind: ctx.draftTarget.kind, label: draft.label, form: draft.form } : undefined;
      const r = await askMiles({ thread_id: threadId, message, page: { ...page, draft: formOpen, ...(onScreen() ?? {}), session: activeSession()?.id ?? undefined, ritual: activeSession()?.ritual ?? undefined }, org_id: ctx.org.id });
      setThreadId(r.thread_id);
      setMessages((m) => [...m, r.message]);
      if (r.usage) setUsage(r.usage);
      if (!threadId) listMilesThreads().then(setThreads).catch(() => {});
    } catch (e) {
      setErr(e.message || String(e));
      setMessages((m) => m.slice(0, -1));
      setText(message);
    } finally {
      setBusy(false);
    }
  };

  const rate = async (msg, rating) => {
    const next = msg.rating === rating ? null : rating;
    setMessages((m) => m.map((x) => (x.id === msg.id ? { ...x, rating: next } : x)));
    try { await rateMilesMessage(msg.id, next); } catch { /* a rating is a nicety */ }
  };

  // Links into the record open the page and leave the panel where it is.
  // A card's new status is kept with the message, so it shows the same next time.
  const changeAction = (msg, idx, next) => {
    const actions = (msg.actions ?? []).map((a, k) => (k === idx ? next : a));
    setMessages((m) => m.map((x) => (x.id === msg.id ? { ...x, actions } : x)));
    setMilesActions(msg.id, actions).catch(() => {});
  };
  // Save all: every card still waiting, in order; the screens reload once at the end.
  const [savingAll, setSavingAll] = useState(null);
  const [saveAllErr, setSaveAllErr] = useState({});
  const saveAll = async (msg) => {
    setSavingAll(msg.id); setSaveAllErr((e) => ({ ...e, [msg.id]: '' }));
    const actions = [...(msg.actions ?? [])];
    const failed = [];
    for (let k = 0; k < actions.length; k++) {
      if (!savable(actions[k])) continue;
      try { actions[k] = await saveAction(ctx, actions[k], false); } catch (e) { failed.push(`${actions[k].summary ?? 'A card'}: ${e.message}`); }
    }
    await Promise.all([ctx.refreshItems?.(), actions.some(needsReload) ? ctx.reload?.() : null]).catch(() => {});
    setMessages((m) => m.map((x) => (x.id === msg.id ? { ...x, actions } : x)));
    setMilesActions(msg.id, actions).catch(() => {});
    if (failed.length) setSaveAllErr((e) => ({ ...e, [msg.id]: `Not saved: ${failed.join('; ')}` }));
    setSavingAll(null);
  };

  const follow = (e) => {
    const a = e.target.closest('a');
    if (!a || !a.href.startsWith(REF_HOST)) return;
    e.preventDefault();
    const [kind, id] = a.href.slice(REF_HOST.length).split('/');
    if (kind === 'b') ctx.openBehavior(id);
    if (kind === 'r') ctx.openRecord('ritual', id);
    // A rock opens the quarter list showing just it, where its codes are entered; other items open their window.
    if (kind === 'i') {
      const it = (ctx.items ?? []).find((x) => x.id === id);
      if (it?.kind === 'rock') ctx.goto('execute', { execute: { tab: 'rocks', only: { ids: [it.id], label: it.title } } });
      else if (it) { setOpenItem(it); return; }
    }
    if (kind === 'm') {
      const x = (ctx.measures ?? []).find((y) => y.id === id);
      if (x) ctx.goto('execute', { execute: { tab: 'measures', only: { ids: [x.id], label: x.name } } });
    }
    if (kind === 'x') ctx.goto('execute');
    if (window.matchMedia('(max-width:540px)').matches) onClose();
  };

  const meter = meterNote(usage);

  return (
    <aside id="miles-panel" className="milespanel" aria-label={name}>
      <div className="mileshead">
        <div>
          <div className="milestitle"><img className="milesmark big" src="/miles.webp" alt="" aria-hidden="true" />{name}</div>
          <div className="milessub">Your culture coach · private to you</div>
        </div>
        <div className="milestools">
          {threads.length > 0 && (
            <button className="btn ghost small" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>Past</button>
          )}
          {ctx.canEdit && <button className="btn ghost small" title="Suggest behaviors from a document, or with your own AI" onClick={() => { if (window.matchMedia('(max-width:540px)').matches) onClose(); window.dispatchEvent(new CustomEvent('cp-source')); }}>From your source</button>}
          {messages.length > 0 && <button className="btn ghost small" onClick={fresh}>New</button>}
          <button className="btn ghost small" onClick={onClose} aria-label={`Close ${name}`}>✕</button>
        </div>
      </div>

      {showPast && (
        <div className="milespast">
          {threads.map((t) => (
            <button key={t.id} className="mi" aria-current={t.id === threadId ? 'true' : undefined} onClick={() => openThread(t.id)}>
              <span className="pt">{t.title || 'Conversation'}</span>
              <span className="pd">{fmtDay(t.updated_at)}</span>
            </button>
          ))}
        </div>
      )}

      {draft?.label && ctx.draftTarget && (
        <p className="milesdraftnote">Drafting a new {String(draft.label).toLowerCase()} for the form. Tell {name} what you need; it asks before it assumes, and its card can fill the form.</p>
      )}
      <div className="milesbody" onClick={follow}>
        {messages.length === 0 && !busy && (
          <div className="milesintro">
            <p>Ask about your {ctx.term?.many ?? 'behaviors'}, rituals, recognition, or the survey. I read only what you can see, and I talk about teams and patterns, never about other people.</p>
            <div className="milesstarters">
              {STARTERS.map((s) => <button key={s} className="starter" onClick={() => send(s)}>{s}</button>)}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`mmsg ${m.role}`}>
            {m.role === 'assistant' ? <Rich text={withLinks(m.content, ctx)} /> : <p>{m.content}</p>}
            {m.role === 'assistant' && (m.actions ?? []).map((a, k) => (
              a.type === 'behavior_practice'
                ? <PracticeCard key={k} ctx={ctx} action={a} onChange={(next) => changeAction(m, k, next)} />
                : <ActionCard key={k} ctx={ctx} action={a} onChange={(next) => changeAction(m, k, next)} />
            ))}
            {m.role === 'assistant' && (m.actions ?? []).filter(savable).length >= 2 && (
              <div className="msaveall">
                <button className="btn small" onClick={() => saveAll(m)} disabled={savingAll === m.id}>
                  {savingAll === m.id ? 'Saving…' : `Save all (${m.actions.filter(savable).length})`}
                </button>
                <span className="meta">Each one can still be undone on its card.</span>
              </div>
            )}
            {saveAllErr[m.id] && <p className="milesErr">{saveAllErr[m.id]}</p>}
            {m.role === 'assistant' && !String(m.id).startsWith('local') && (
              <div className="mrate">
                <button aria-pressed={m.rating === 1} title="Helpful" onClick={() => rate(m, 1)}>👍</button>
                <button aria-pressed={m.rating === -1} title="Not helpful" onClick={() => rate(m, -1)}>👎</button>
              </div>
            )}
          </div>
        ))}
        {busy && <div className="mmsg assistant thinking" aria-live="polite">{name} is thinking…</div>}
        {err && <p className="milesErr" role="alert">{err}</p>}
        <div ref={endRef} />
      </div>

      <form className="milesask" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea ref={inputRef} rows={2} value={text} placeholder={`Ask ${name}…`} aria-label={`Ask ${name}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button className="btn" disabled={busy || !text.trim()}>Ask</button>
      </form>
      {meter && (
        <p className="milesmeter">{meter}{' '}
          {usage.can_buy
            ? <button type="button" className="xlink" onClick={() => ctx.goto('admin', { tab: 'billing' })}>{usage.access === 'trial_ended' ? 'Buy more, or choose a plan' : 'Buy more'}</button>
            : 'Ask your culture champion to buy more.'}</p>
      )}
      <OpenItem ctx={ctx} open={openItem} onClose={() => setOpenItem(null)} />
    </aside>
  );
}
