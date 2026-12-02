import React, { useEffect, useState } from 'react';
import { listPeriodData } from '../lib/api.js';
import { Rich } from './RichText.jsx';
import { BNum, useToast } from './ui.jsx';
import ItemTable from './ItemTable.jsx';
import { ItemDialog, labelsFor, isOpen, personName, today } from './items.jsx';
import { MeasureDialog, StrategyDialog } from './StrategyForms.jsx';
import MeasuresView from '../views/Measures.jsx';
import RocksView from '../views/Rocks.jsx';
import { PostForm } from '../views/Connection.jsx';
import { FILTER, EXECUTE_FILTERS, filterName } from '../lib/filters.js';

const EMPTY_DATA = { goals: [], values: [], weeks: [], versions: [] };
const DAY = 86400000;

/**
 * The filter a ritual runs with: its own built-in filter, or an org's filter
 * (a built-in base with saved settings). The ritual's settings win.
 */
export function filterOf(ctx, ritual) {
  const custom = ritual?.custom_filter_id ? (ctx.ritualFilters ?? []).find((f) => f.id === ritual.custom_filter_id) : null;
  return {
    key: custom?.base ?? ritual?.filter ?? 'discussion',
    name: custom?.name ?? filterName(ritual?.filter),
    custom,
    settings: { ...(custom?.settings ?? {}), ...(ritual?.settings ?? {}) }
  };
}

/**
 * The practice on every filter. On a Discussion guide it is the whole screen.
 * On the others it is a strip at the top: its first paragraph, and Show for the
 * rest. The ritual says whether it starts open, collapsed or hidden.
 */
export function PracticeStrip({ ritual, whole = false }) {
  const text = String(ritual?.practice ?? '').trim();
  const start = whole ? 'open' : ritual?.practice_shows ?? 'collapsed';
  const [shows, setShows] = useState(start);
  if (!text) return whole ? <p className="quiet">No practice written yet.</p> : null;
  if (whole) return <div className="practicewhole"><Rich text={text} /></div>;
  const [first, ...rest] = text.split(/\n\s*\n/);
  return (
    <div className="practicestrip">
      <span className="pslabel">The practice</span>
      {shows === 'hidden'
        ? <button className="xlink" onClick={() => setShows('open')}>Show ▾</button>
        : shows === 'collapsed'
          ? <><div className="psbody"><Rich text={first} /></div>{rest.length > 0 && <button className="xlink" onClick={() => setShows('open')}>Show ▾</button>}</>
          : <><div className="psbody"><Rich text={text} /></div><button className="xlink" onClick={() => setShows(rest.length ? 'collapsed' : 'hidden')}>Hide ▴</button></>}
    </div>
  );
}

/**
 * What a ritual shows when it runs, in the portal: the practice, then its
 * filter's screen. Anything typed (check-in answers, who else needs to hear,
 * a rating) goes to onNotes as text, so it is saved with the run.
 */
export default function RitualScreen({ ctx, ritual, onNotes }) {
  const f = filterOf(ctx, ritual);
  return (
    <div className="ritualscreen">
      {f.key === 'discussion' ? <PracticeStrip ritual={ritual} whole /> : <PracticeStrip ritual={ritual} />}
      {f.key !== 'discussion' && (
        <div className="filterscreen">
          <div className="partlabel">{f.name}{f.custom ? ` · ${filterName(f.key)}` : ''}</div>
          <FilterBody ctx={ctx} f={f} ritual={ritual} onNotes={onNotes} />
        </div>
      )}
    </div>
  );
}

function FilterBody({ ctx, f, ritual, onNotes }) {
  const { key, settings: st } = f;
  if (EXECUTE_FILTERS.has(key) && !ctx.org.execute_enabled && key !== 'measures') {
    return <p className="quiet">This filter reads Execute, which is off for {ctx.org.name}. It shows once Execute is on.</p>;
  }
  if (key === 'behavior_week') return <BehaviorWeek ctx={ctx} />;
  if (key === 'awards') return <Awards ctx={ctx} />;
  if (key === 'check_in') return <CheckIn prompts={st.prompts ?? ['Yesterday', 'Today', 'Blocked']} onNotes={onNotes} />;
  if (['measures', 'rocks', 'strategy'].includes(key)) return <PeriodList ctx={ctx} k={key} st={st} />;
  if (['issues', 'commitments', 'headlines', 'status_request', 'items_owned'].includes(key)) return <ItemList ctx={ctx} k={key} st={st} />;
  if (key === 'wrap_up') return <WrapUp ctx={ctx} st={st} onNotes={onNotes} />;
  if (key === 'rsvp') return <Links st={st} />;
  if (key === 'invite') return <p className="meta">A calendar invite with the link and the agenda. It goes out on its own once the system has a rhythm with the Rhythm switch on.</p>;
  if (key === 'recap') return <p className="meta">The session recap, to edit and share. Recaps are made for every session once rhythms are on.</p>;
  return <p className="meta">{FILTER[key]?.about}</p>;
}

function BehaviorWeek({ ctx }) {
  const b = ctx.behaviors.find((x) => x.id === ctx.org.weekly_behavior_id) ?? ctx.behaviors[0];
  if (!b) return <p className="quiet">No {ctx.term.one} of the week yet.</p>;
  return (
    <div className="bweek">
      <h3><BNum n={b.number} /> {b.title}</h3>
      {b.quick_tip && <div className="rulebox"><div className="lbl">Try this</div><div className="val">{b.quick_tip}</div></div>}
      {b.hard_rule && <div className="rulebox"><div className="lbl">The rule that makes it real</div><div className="val">{b.hard_rule}</div></div>}
      {b.questions?.[0] && <p className="bigq">{b.questions[0]}</p>}
    </div>
  );
}

function Awards({ ctx }) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const since = Date.now() - 7 * DAY;
  const recent = (ctx.activity?.recognitions ?? []).filter((r) => new Date(r.created_at) > since);
  return (
    <>
      <p className="meta">Name one person and the behavior you saw. Each award posts to Recognize as soon as it is added.</p>
      <button className="btn small" onClick={() => setOpen(true)}>Give an award</button>
      {recent.length > 0 && (
        <ul className="plainlist">
          {recent.slice(0, 8).map((r) => <li key={r.id}><b>{r.recipient}</b> <span className="meta">from {r.author_name}{r.title ? ` · ${r.title}` : ''}</span></li>)}
        </ul>
      )}
      {open && <PostForm ctx={ctx} kind="recognition" toast={toast} onClose={() => setOpen(false)}
        onDone={() => { setOpen(false); ctx.refreshActivity(); }} />}
    </>
  );
}

function CheckIn({ prompts, onNotes }) {
  const [a, setA] = useState({});
  const set = (p, v) => {
    const next = { ...a, [p]: v };
    setA(next);
    onNotes?.(prompts.filter((x) => (next[x] ?? '').trim()).map((x) => `${x}: ${next[x].trim()}`).join('\n'));
  };
  return (
    <div className="checkin">
      {prompts.filter(Boolean).map((p) => (
        <label key={p} className="fl">{p}
          <textarea rows={2} value={a[p] ?? ''} onChange={(e) => set(p, e.target.value)} />
        </label>
      ))}
      <p className="meta">Answers are saved with this run. By email, each person will answer their own once rhythms are on.</p>
    </div>
  );
}

function WrapUp({ ctx, st, onNotes }) {
  const [tell, setTell] = useState(st.tell ?? '');
  const [rating, setRating] = useState('');
  const day = today();
  const labels = labelsFor(ctx.org);
  const made = (ctx.items ?? []).filter((i) => String(i.created_at ?? '').slice(0, 10) === day && ['decision', 'commitment', 'issue'].includes(i.kind));
  const push = (t, r) => onNotes?.([t.trim() && `Who else needs to hear: ${t.trim()}`, r && `Rating: ${r} of 10`].filter(Boolean).join('\n'));
  return (
    <>
      {made.length ? (
        <ul className="plainlist">
          {made.map((i) => <li key={i.id}><span className={`kindtag k-${i.kind}`}>{labels[i.kind].one}</span> {i.title} <span className="meta">· {personName(ctx, i.owner_id)}</span></li>)}
        </ul>
      ) : <p className="quiet">Nothing decided or committed today yet.</p>}
      <label className="fl" htmlFor="wu-tell">Who else needs to hear</label>
      <input id="wu-tell" type="text" value={tell} onChange={(e) => { setTell(e.target.value); push(e.target.value, rating); }} />
      <label className="fl" htmlFor="wu-rate">Rate the session, 1 to 10</label>
      <input id="wu-rate" type="number" min="1" max="10" className="field inline" value={rating} onChange={(e) => { setRating(e.target.value); push(tell, e.target.value); }} />
    </>
  );
}

function Links({ st }) {
  const links = (st.links ?? []).filter((l) => l.url);
  return (
    <>
      <p className="meta">Are you coming?</p>
      {links.length
        ? <ul className="plainlist">{links.map((l, i) => <li key={i}><a href={l.url} target="_blank" rel="noreferrer">{l.label || l.url}</a></li>)}</ul>
        : <p className="quiet">No links yet. Edit the ritual to add them.</p>}
    </>
  );
}

/** Measures, rocks and strategy read the period data, as Execute does. */
function PeriodList({ ctx, k, st }) {
  const [data, setData] = useState(EMPTY_DATA);
  const [measure, setMeasure] = useState(null);
  const [editing, setEditing] = useState(null);
  const labels = labelsFor(ctx.org);
  const reload = () => listPeriodData(ctx.org.id).then(setData).catch(() => setData(EMPTY_DATA));
  useEffect(() => { reload(); }, [ctx.org.id]);
  const view = st.view ?? null;
  const whose = (o, c) => !view?.scope || view.scope === 'all' || o === ctx.userId || c === ctx.userId;
  return (
    <>
      {k === 'measures' && <MeasuresView ctx={ctx} data={data} reload={reload} onMeasure={setMeasure} view={view} whose={whose} />}
      {k === 'rocks' && <RocksView ctx={ctx} data={data} reload={reload} view={view ?? (st.by_theme ? { sort: { key: 'theme', dir: 1 } } : null)} whose={whose}
        onEdit={(table, row) => setEditing({ table, row })}
        rowFilter={(r) => st.open_only === false || isOpen(r) || r.state === 'done'} />}
      {k === 'strategy' && <Strategy ctx={ctx} />}
      {measure && <MeasureDialog ctx={ctx} labels={labels} strategy={ctx.strategy} measure={measure} canEdit={ctx.canLead}
        onClose={() => setMeasure(null)} onSaved={() => ctx.refreshItems()} />}
      {editing && <StrategyDialog ctx={ctx} labels={labels} {...editing} onClose={() => setEditing(null)} onSaved={() => ctx.refreshItems()} />}
    </>
  );
}

function Strategy({ ctx }) {
  const labels = labelsFor(ctx.org);
  const s = ctx.strategy ?? { themes: [], initiatives: [] };
  const themes = (s.themes ?? []).filter((t) => t.active);
  if (!themes.length) return <p className="quiet">No {labels.theme.many.toLowerCase()} yet.</p>;
  return (
    <div className="stratlist">
      {themes.map((t) => {
        const inits = (s.initiatives ?? []).filter((i) => i.theme_id === t.id && i.active && !i.is_default && i.state === 'open');
        const rocks = (ctx.items ?? []).filter((i) => i.kind === 'rock' && i.theme_id === t.id && isOpen(i) && !i.archived);
        return (
          <div key={t.id} className="stratrow">
            <b>{t.title}</b>{t.success_outcome && <span className="meta"> · {t.success_outcome}</span>}
            <div className="meta">{inits.length} {inits.length === 1 ? labels.initiative.one.toLowerCase() : labels.initiative.many.toLowerCase()}{inits.length ? `: ${inits.map((i) => i.title).join(', ')}` : ''} · {rocks.length} open {rocks.length === 1 ? labels.rock.one.toLowerCase() : labels.rock.many.toLowerCase()}</div>
          </div>
        );
      })}
    </div>
  );
}

/** Issues, commitments, decisions: the same lists as the Execute tabs. */
function ItemList({ ctx, k, st }) {
  const [open, setOpen] = useState(null);
  const labels = labelsFor(ctx.org);
  const view = st.view ?? null;
  const day = today();
  const items = (ctx.items ?? []).filter((i) => !i.archived);
  const mine = (i) => i.owner_id === ctx.userId || i.created_by === ctx.userId;
  const scoped = (i) => !view?.scope || view.scope === 'all' || mine(i);
  let kind = 'issue';
  let rows = [];
  if (k === 'issues') {
    rows = items.filter((i) => i.kind === 'issue' && scoped(i) && (isOpen(i) || (view?.showSolved && i.state === 'solved') || (view?.showDropped && i.state === 'dropped')))
      .filter((i) => !st.type || (i.issue_type ?? 'blocker') === st.type)
      .filter((i) => st.raised !== 'today' || String(i.created_at ?? '').slice(0, 10) === day);
  } else if (k === 'commitments' || k === 'status_request') {
    kind = 'commitment';
    const weekAgo = new Date(Date.now() - 7 * DAY).toISOString().slice(0, 10);
    // Due since the last session: the week to today, done or not, so the room
    // can say which were kept. Due today: today or overdue, still open.
    rows = items.filter((i) => i.kind === 'commitment' && scoped(i))
      .filter((i) => view ? (view.showClosed || isOpen(i))
        : k === 'status_request' ? mine(i) && isOpen(i)
          : st.due === 'today' ? isOpen(i) && i.due_on && i.due_on <= day
            : st.due === 'open' ? isOpen(i)
              : i.due_on && i.due_on <= day && (i.due_on >= weekAgo || isOpen(i)));
  } else if (k === 'headlines') {
    kind = 'decision';
    const monthAgo = new Date(Date.now() - 30 * DAY).toISOString();
    rows = items.filter((i) => i.kind === 'decision' && scoped(i) && (view || String(i.created_at ?? '') >= monthAgo));
  } else if (k === 'items_owned') {
    kind = 'commitment';
    rows = items.filter((i) => ['commitment', 'issue', 'decision'].includes(i.kind) && String(i.created_at ?? '').slice(0, 10) === day && isOpen(i));
  }
  return (
    <>
      {k === 'status_request' && <p className="meta">Each owner updates their own. Here: yours.</p>}
      {k === 'items_owned' && <p className="meta">What people now own from today. By email, each person gets their own once rhythms are on.</p>}
      {k === 'items_owned'
        ? (rows.length ? <ul className="plainlist">{rows.map((i) => <li key={i.id}><span className={`kindtag k-${i.kind}`}>{labels[i.kind].one}</span> {i.title} <span className="meta">· {personName(ctx, i.owner_id)}</span></li>)}</ul>
          : <p className="quiet">Nothing new owned today yet.</p>)
        : <ItemTable ctx={ctx} kind={kind} rows={rows} labels={labels} onOpen={setOpen} view={view} />}
      {open && (
        <ItemDialog ctx={ctx} item={open.seed ? null : open} seed={open.seed} strategy={ctx.strategy} items={ctx.items}
          onClose={() => setOpen(null)} onSaved={() => ctx.refreshItems()} />
      )}
    </>
  );
}
