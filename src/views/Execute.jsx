import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/icons.jsx';
import { listPeriodData } from '../lib/api.js';
import { useRowView, WaitingOnYou, ListSocial, sendThread, clickOpen } from '../components/ListSocial.jsx';
import { ItemRow, labelsFor, isOpen, personName, LinkedItems } from '../components/items.jsx';
import { aAn } from '../lib/itemCore.js';
import { StrategyDialog, MeasureDialog } from '../components/StrategyForms.jsx';
import { ZoneChip, ZONE_SHORT, TrendArrow } from '../components/PeriodBar.jsx';
import MeasuresView from './Measures.jsx';
import RocksView from './Rocks.jsx';
import ItemTable from '../components/ItemTable.jsx';
import { score, zone, fmtNum, CODES } from '../lib/periods.js';
import { currentOf, fiscalOf, versionName, latestIn, trendPair, EMPTY_DATA } from '../lib/versions.js';
// The ritual form lives with Practice; it loads when Save as ritual is used.
const RitualForm = lazy(() => import('./Cadence.jsx').then((m) => ({ default: m.RitualForm })));
import { createRitual, setRitualBehaviors } from '../lib/api.js';
import { useToast } from '../components/ui.jsx';
import { ListBar } from '../components/listTools.jsx';
import OpenItem from '../components/OpenItem.jsx';

const LIST_KINDS = ['issue', 'decision', 'commitment'];

/**
 * Execute: work organized by theme. Themes (3 years) hold initiatives (a year)
 * that hold rocks (a quarter); measures run alongside with bands for each
 * horizon. Issues, commitments and decisions sit beside them. Every list
 * shows only what the database lets you see. Reached only with Execute on.
 */
export default function Execute({ ctx }) {
  const labels = labelsFor(ctx.org);
  // Opened from a Miles link: a tab, and the rows to show there.
  const [hint] = useState(() => { const h = window.__cpExecute; window.__cpExecute = null; return h ?? null; });
  const [tab, setTab] = useState(hint?.tab ?? 'themes');
  const [only, setOnly] = useState(hint?.only ?? null);
  const [scope, setScope] = useState('all');           // all | mine
  const [showClosed, setShowClosed] = useState(false);
  const [showSolved, setShowSolved] = useState(false);
  const [showDropped, setShowDropped] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [open, setOpen] = useState(null);
  const [ritualFrom, setRitualFrom] = useState(null);  // a view to turn into a ritual
  const toast = useToast();
  const [editing, setEditing] = useState(null);        // { table, row }
  const [measureEdit, setMeasureEdit] = useState(null); // a measure, or { theme_id } for a new one
  // An existing measure opens as its own page; a new one still starts in the dialog.
  const openMeasure = (m) => (m?.id ? ctx.openTied?.({ kind: 'measure', id: m.id, name: m.name }) : setMeasureEdit(m));
  const [data, setData] = useState(EMPTY_DATA);
  const [focus, setFocus] = useState({});        // { measure } or { rock } opened from a theme card
  const [filters, setFilters] = useState({});    // { measures: {...}, rocks: {...} } from a theme card's pills
  const reload = () => listPeriodData(ctx.org.id).then(setData).catch(() => setData(EMPTY_DATA));
  const goTab = (t) => { setTab(t); setFocus({}); setFilters({}); setOnly(null); };
  useEffect(() => { window.__cpExecTab = tab; window.dispatchEvent(new Event('cp-path')); }, [tab]);
  useEffect(() => { reload(); }, [ctx.org.id]);
  // Miles saved bands: show them.
  useEffect(() => { const f = () => reload(); window.addEventListener('cp:periods-changed', f); return () => window.removeEventListener('cp:periods-changed', f); }, [ctx.org.id]);

  const items = ctx.items ?? [];
  const strategy = ctx.strategy ?? { themes: [], initiatives: [], outcomes: [] };
  const locked = !!ctx.viewOnly?.('execute');   // built before a plan change
  const canStrategy = ctx.canLead && !locked;
  const off = !ctx.org.execute_enabled || locked;
  const offWord = off && <span className="srword">, off</span>;
  // On a phone the tabs scroll sideways: keep the chosen one in view.
  const tabRow = useRef(null);
  useEffect(() => {
    const row = tabRow.current;
    const on = row?.querySelector('[aria-pressed="true"]');
    if (on) row.scrollLeft = Math.max(0, on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2);
  }, [tab]);
  const qv = currentOf(data, 'rocks', 'quarter');
  const quarter = qv ? { ...fiscalOf(qv, ctx.org), label: versionName(qv, ctx.org) } : { label: '' };

  // Whose: all, mine (owned or created), or one owner's.
  const whose = (ownerId, createdBy) => scope === 'all' || (scope === 'mine' ? ownerId === ctx.userId || createdBy === ctx.userId : ownerId === scope);
  const mineOrAll = useMemo(() => items.filter((i) => whose(i.owner_id, i.created_by)), [items, scope, ctx.userId]);
  // Only the owners used in this tab's list; the picker shows when there are two or more.
  const usedOwners = new Set((tab === 'themes' ? strategy.themes.filter((t) => t.active)
    : tab === 'measures' ? (ctx.measures ?? []).filter((m) => m.active !== false)
      : tab === 'rocks' ? items.filter((i) => i.kind === 'rock' && !i.archived)
        : items.filter((i) => i.kind === tab && (showClosed || isOpen(i)))).map((x) => x.owner_id).filter(Boolean));
  const owners = [...(ctx.people ?? [])].filter((p) => usedOwners.has(p.user_id) && p.user_id !== ctx.userId)
    .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name)));
  const visible = useMemo(() => mineOrAll.filter((i) => showClosed || isOpen(i)), [mineOrAll, showClosed]);

  // Themes: search by title, description, outcome or owner.
  const [themeQ, setThemeQ] = useState('');
  // The Owner choice belongs to Themes; other tabs use their own Owner dropdown.
  useEffect(() => { if (tab !== 'themes') setScope('all'); }, [tab]);
  const themeMatch = (t) => { const w = themeQ.trim().toLowerCase(); return !w || [t.title, t.description, t.success_outcome, personName(ctx, t.owner_id)].join(' ').toLowerCase().includes(w); };
  const newItem = (seed) => setOpen({ seed });
  const newButton = () => {
    const kind = { themes: 'theme', measures: 'measure', rocks: 'rock' }[tab] ?? tab;
    if (locked || (['theme', 'measure'].includes(kind) && !canStrategy)) return null;
    const seed = kind === 'rock' ? { kind, level: 'org', version_id: qv?.id, due_on: quarter.end } : { kind, level: 'org' };
    return <button type="button" className="capadd" onClick={() => newItem(seed)}>+ {labels[kind].one}</button>;
  };

  // "Save as ritual": a new ritual whose filter is this list, as it is set now.
  const RITUAL_FILTER = { measures: 'measures', rocks: 'rocks', issue: 'issues', decision: 'headlines', commitment: 'commitments' };
  const ritualLink = !locked && !ctx.practiceOff && (ctx.canEdit || ctx.canLead) && RITUAL_FILTER[tab]
    ? (v) => <button className="xlink" title="Make a ritual that shows this list as it is set now" onClick={() => setRitualFrom({ kind: tab, filter: RITUAL_FILTER[tab],
        view: { tab, q: v.q || '', filters: Object.fromEntries(Object.entries(v.filters ?? {}).filter(([, x]) => x)), sort: v.sort,
          scope: scope === 'all' || scope === 'mine' ? scope : 'all', showClosed, showSolved, showDropped } })}>Save as ritual</button>
    : null;

  return (
    <div>
      <div className="dateline">{quarter.label} · from {labels.theme.many.toLowerCase()} to {labels.commitment.many.toLowerCase()}</div>
      <h1 className="pagetitle">Execute</h1>
      <p className="lede">Where the work delivers results.</p>

      <WaitingOnYou ctx={ctx} />
      <div className={`tabs${off ? ' isoff' : ''}`} ref={tabRow}>
        <button className="tab" aria-pressed={tab === 'themes'} onClick={() => goTab('themes')}>{labels.theme.many} ({strategy.themes.filter((t) => t.active).length}){offWord}</button>
        <button className="tab" aria-pressed={tab === 'measures'} onClick={() => goTab('measures')}>{labels.measure.many} ({(ctx.measures ?? []).filter((m) => m.active !== false).length}){offWord}</button>
        <button className="tab" aria-pressed={tab === 'rocks'} onClick={() => goTab('rocks')}>{labels.rock.many} ({items.filter((i) => i.kind === 'rock' && isOpen(i) && i.version_id === qv?.id).length}){offWord}</button>
        {/* Decisions sit with Issues, as a switch (R10.8); action items are in the top bar and the Inbox. */}
        <button className="tab" aria-pressed={LIST_KINDS.includes(tab)} onClick={() => goTab('issue')}>
          {labels.issue.many} ({mineOrAll.filter((i) => i.kind === 'issue' && isOpen(i)).length}){offWord}
        </button>
      </div>
      {tab === 'themes' && (
        <ListBar q={themeQ} setQ={setThemeQ} placeholder={`Search ${labels.theme.many.toLowerCase()}`} rows add={newButton()}
          picks={[{ find: true, label: 'Owner', value: scope, set: setScope, all: 'all', always: usedOwners.size > 1 || scope !== 'all',
            options: [['mine', 'Mine'], ...owners.map((p) => [p.user_id, p.display_name])] }]}
          shows={[{ label: 'Archived', on: showArchived, set: setShowArchived }]}
          shown={strategy.themes.filter((t) => (t.active || showArchived) && whose(t.owner_id, t.created_by) && themeMatch(t)).length}
          total={strategy.themes.filter((t) => t.active || showArchived).length} />
      )}

      {tab === 'themes' && (
        <div><Themes ctx={ctx} whose={whose} match={themeMatch} showArchived={showArchived} labels={labels} strategy={strategy} items={visible} canStrategy={canStrategy} data={data} quarter={quarter}
          onMeasure={openMeasure} onOpen={setOpen} onNew={newItem} onEdit={(table, row) => setEditing({ table, row })}
          onShowMeasure={(m) => { setFilters({}); setFocus({ measure: m.id }); setTab('measures'); }}
          onShowRock={(r) => { setFilters({}); setFocus({ rock: { id: r.id, version_id: r.version_id } }); setTab('rocks'); }}
          onList={(t, f) => { setFocus({}); setFilters({ [t]: f }); setTab(t); }} /></div>
      )}
      {tab === 'measures' && <MeasuresView ctx={ctx} only={only} onShowAll={() => setOnly(null)} whose={whose} data={data} reload={reload} onMeasure={openMeasure} focus={focus.measure} filters={filters.measures} newButton={newButton()} right={ritualLink} />}
      {tab === 'rocks' && <RocksView ctx={ctx} only={only} whose={whose} data={data} reload={reload} onEdit={(table, row) => setEditing({ table, row })} focus={focus.rock} filters={filters.rocks} newButton={newButton()} right={ritualLink} />}
      {LIST_KINDS.includes(tab) && (() => {
        const f = filters[tab] ?? {};
        // Issues: Solved and Dropped are their own checkboxes in the filter line.
        const rows = (tab === 'issue'
          ? mineOrAll.filter((i) => i.kind === 'issue' && (isOpen(i) || (showSolved && i.state === 'solved') || (showDropped && i.state === 'dropped')))
          : visible.filter((i) => i.kind === tab)).filter((i) => !f.themeId || i.theme_id === f.themeId);
        const toggles = tab === 'issue'
          ? [{ label: 'Solved', on: showSolved, set: setShowSolved }, { label: 'Dropped', on: showDropped, set: setShowDropped }]
          : [{ label: 'Closed', on: showClosed, set: setShowClosed }];
        const kinds = (
          <div className="seg small" role="group" aria-label="Show">
            <button type="button" aria-pressed={tab === 'issue'} onClick={() => goTab('issue')}>{labels.issue.many}</button>
            <button type="button" aria-pressed={tab === 'decision'} onClick={() => goTab('decision')}>{labels.decision.many} ({mineOrAll.filter((i) => i.kind === 'decision' && isOpen(i)).length})</button>
            {tab === 'commitment' && <button type="button" aria-pressed>{labels.commitment.many}</button>}
          </div>
        );
        return <>
          {f.themeId && <p className="countedbar">Showing {labels[tab].many.toLowerCase()} for <b>{f.themeTitle}</b>. <button className="xlink" onClick={() => setFilters({})}>Show all</button></p>}
          <ItemTable key={JSON.stringify(f)} ctx={ctx} kind={tab} rows={rows} labels={labels} onOpen={setOpen} shows={toggles} filters={f.priority ? { priority: f.priority } : {}} right={ritualLink} lead={kinds} add={newButton()}
            empty={{ issue: `No ${labels.issue.many.toLowerCase()} yet. Raise one when something is in the way, so someone owns solving it.`,
              decision: `No ${labels.decision.many.toLowerCase()} yet. Write one down when it is made, so everyone works from the same answer.`,
              commitment: `No ${labels.commitment.many.toLowerCase()} yet. Add one when someone promises something by a date.` }[tab]}
            onTied={(t) => t.item ? setOpen(t.item) : t.measure ? setMeasureEdit(t.measure) : t.initiative ? setEditing({ table: 'initiatives', row: t.initiative }) : setEditing({ table: 'themes', row: t.theme })} />
        </>;
      })()}

      <OpenItem ctx={ctx} open={open} strategy={strategy} items={items} onClose={() => setOpen(null)} />
      {ritualFrom && (
        <Suspense fallback={null}><RitualForm title="New ritual from this list" ctx={ctx} term={ctx.term} behaviors={ctx.behaviors} toast={toast}
          initial={{ name: '', practice: '', filter: ritualFrom.filter, settings: { view: ritualFrom.view }, practice_shows: 'collapsed' }}
          note={`It shows this ${labels[ritualFrom.kind]?.many?.toLowerCase() ?? 'list'} view when it runs: the search, filters, and sort as you have them now. Put it on a system's agenda from Practice, Systems.`}
          onClose={() => setRitualFrom(null)}
          onSave={async (fields, behaviorIds) => {
            const r = await createRitual(ctx.org.id, fields);
            if (behaviorIds?.length) await setRitualBehaviors(r.id, behaviorIds);
            toast('Ritual created. It is on Practice, Rituals.'); setRitualFrom(null); ctx.reload();
          }} /></Suspense>
      )}
      {editing && <StrategyDialog ctx={ctx} labels={labels} {...editing}
        onClose={() => setEditing(null)} onSaved={() => ctx.refreshItems()} />}
      {measureEdit && <MeasureDialog ctx={ctx} labels={labels} strategy={strategy} measure={measureEdit} canEdit={canStrategy}
        onClose={() => setMeasureEdit(null)} onSaved={() => ctx.refreshItems()} />}
    </div>
  );
}

/* ------------------------------------------------------------ themes */

// One card per theme: its owner and 3-year outcome, a rollup of this quarter,
// its measures now, and this year's initiatives with this quarter's rocks.
function Themes({ ctx, whose, match = () => true, showArchived, labels, strategy, items, canStrategy, data, quarter, onMeasure, onOpen, onNew, onEdit, onShowMeasure, onShowRock, onList }) {
  const themes = strategy.themes.filter((t) => (t.active || showArchived) && whose(t.owner_id, t.created_by) && match(t));
  const qv = currentOf(data, 'rocks', 'quarter');
  const yv = currentOf(data, 'rocks', 'year');
  const year = yv ? Number(yv.fiscal_start.slice(0, 4)) : new Date().getFullYear();
  const loose = items.filter((i) => ['rock', 'issue'].includes(i.kind) && !i.theme_id && !i.archived);
  const measures = (ctx.measures ?? []).filter((m) => m.active !== false);
  const mv = currentOf(data, 'measures', 'quarter');
  const goalOf = (m) => (data.goals ?? []).find((g) => g.measure_id === m.id && g.version_id === mv?.id);
  const nowOf = (m) => {
    const vals = (data.values ?? []).filter((x) => x.measure_id === m.id);
    const v = latestIn(mv, m.id, vals, ctx.org);
    const g = goalOf(m);
    return {
      v, z: g && v ? zone(v.value, g, m.direction) : null, s: g && v ? score(v.value, g, m.direction) : null,
      tp: trendPair(mv, m.id, vals, ctx.org)
    };
  };
  // Expanded opens every theme's Measures, Initiatives and Issues; a click still opens or closes one (R10.11).
  const [rv] = useRowView();
  const [openSec, setOpenSec] = useState({});
  useEffect(() => { setOpenSec({}); }, [rv]);
  const sec = (t, k) => { const key = `${t.id}|${k}`; return key in openSec ? !!openSec[key] : rv === 'expanded'; };
  const SecHead = ({ t, k, tag, label, n, add, also = null }) => (
    <div className="inithead">
      <button className="xlink sectoggle" aria-expanded={sec(t, k)} onClick={() => setOpenSec({ ...openSec, [`${t.id}|${k}`]: !sec(t, k) })}>
        <span className="caret">{sec(t, k) ? '▾' : '▸'}</span> <span className={`kindtag ${tag}`}>{label}</span> <span className="meta">({n})</span>
        {also && <> <span className={`kindtag ${also.tag}`}>{also.label}</span> <span className="meta">({also.n})</span></>}
      </button>
      {sec(t, k) && add}
    </div>
  );
  const pill = (text, tone, go) => <button className={`statechip pillbtn ${tone ? `tone-${tone}` : ''}`} onClick={go} title="Show the list">{text}</button>;

  if (!themes.length) {
    return (
      <div className="empty">
        <p>No {labels.theme.many.toLowerCase()} yet. {(s => s[0].toUpperCase() + s.slice(1))(aAn(labels.theme.one.toLowerCase()))} is a destination about three years out, such as Go to Market or Financial. Most orgs have three to seven.</p>
        {canStrategy
          ? <button type="button" className="capadd" onClick={() => onEdit('themes', { title: '' })}>+ {labels.theme.one}</button>
          : <p>Leaders, champions, and admins set them. Ask Miles to help draft them.</p>}
      </div>
    );
  }

  return (
    <>
      {themes.map((t) => {
        const inits = strategy.initiatives.filter((i) => i.theme_id === t.id && i.active && (i.is_default || (i.version_id === yv?.id && i.state === 'open')));
        const realInits = inits.filter((i) => !i.is_default);
        const groups = realInits.length ? [...realInits, ...inits.filter((i) => i.is_default)] : inits;
        const outs = strategy.outcomes.filter((o) => o.theme_id === t.id);
        const qRocks = (ctx.items ?? []).filter((i) => i.theme_id === t.id && i.kind === 'rock' && i.version_id === qv?.id && !i.archived && i.state !== 'dropped');
        const ms = measures.filter((m) => m.theme_id === t.id).map((m) => ({ m, ...nowOf(m) }));
        const scored = ms.filter((x) => x.s !== null);
        const avg = scored.length ? Math.round((scored.reduce((a, x) => a + x.s, 0) / scored.length) * 10) / 10 : null;
        const codeCount = (c) => qRocks.filter((r) => r.status_code === c && r.state !== 'carried').length;
        const zoneCount = (z) => ms.filter((x) => x.z === z).length;
        const disagree = ms.some((x) => x.z === 'unacceptable') && qRocks.some((r) => ['R', 'Y'].includes(r.status_code));
        const tIssues = items.filter((i) => i.kind === 'issue' && i.theme_id === t.id && isOpen(i));
        const tHigh = tIssues.filter((i) => Number(i.priority) === 1).length;
        const rocksBy = (status) => () => onList('rocks', { theme: t.title, ...(status ? { status } : {}) });
        const measuresBy = (z) => () => onList('measures', { theme: t.title, ...(z ? { zone: z } : {}) });
        return (
          <section key={t.id} className="themecard" {...clickOpen(() => ctx.openTied?.({ kind: 'theme', id: t.id, name: t.title }))}>
            <div className="sectionhead">
              <h2><button type="button" className="xlink themetitle" onClick={() => ctx.openTied?.({ kind: 'theme', id: t.id, name: t.title })}>{t.title}</button>{!t.active && <span className="statechip st-archived" style={{ marginLeft: 8 }}>Archived</span>}</h2>
              {canStrategy && (
                <span className="note">
                  <button className="btn ghost small" onClick={() => onEdit('themes', t)}><Icon name="pencil" size={14} /> Edit</button>
                </span>
              )}
            </div>
            <p className="meta themedesc">
              {labels.theme.one} owner: {t.owner_id ? personName(ctx, t.owner_id) : 'none yet'}{t.description ? ` · ${t.description}` : ''}
            </p>
            <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="theme" id={t.id} title={t.title} onOpen={(id, a) => { ctx.openTied?.({ kind: 'theme', id, name: t.title }); if (a) sendThread('theme', id, a); }} /></div>
            {t.success_outcome && <p className="themeoutcome"><span className="kindtag k-outcome">3-year outcome</span> {t.success_outcome}</p>}
            <div className="rollup">
              <span className="statechip">{quarter.label}</span>
              {pill(`${qRocks.length} ${qRocks.length === 1 ? labels.rock.one.toLowerCase() : labels.rock.many.toLowerCase()}`, '', rocksBy())}
              {codeCount('Y') > 0 && pill(`${codeCount('Y')} at risk`, 'warn', rocksBy(CODES.Y.label))}
              {codeCount('R') > 0 && pill(`${codeCount('R')} blocked`, 'bad', rocksBy(CODES.R.label))}
              {pill(`${ms.length} ${ms.length === 1 ? labels.measure.one.toLowerCase() : labels.measure.many.toLowerCase()}${avg !== null ? ` · avg ${avg}` : ''}`, '', measuresBy())}
              {zoneCount('unacceptable') > 0 && pill(`${zoneCount('unacceptable')} ${ZONE_SHORT.unacceptable}`, 'bad', measuresBy(ZONE_SHORT.unacceptable))}
              {pill(`${tIssues.length} open ${tIssues.length === 1 ? labels.issue.one.toLowerCase() : labels.issue.many.toLowerCase()}`, '', () => onList('issue', { themeId: t.id, themeTitle: t.title }))}
              {tHigh > 0 && pill(`${tHigh} High`, 'bad', () => onList('issue', { themeId: t.id, themeTitle: t.title, priority: 'H' }))}
              {disagree && <span className="statechip tone-bad">The measures and the {labels.rock.many.toLowerCase()} disagree: that's the conversation</span>}
            </div>
            {outs.length > 0 && (
              <ul className="outcomes">
                {outs.map((o) => (
                  <li key={o.id}>
                    <span className="kindtag k-outcome">{labels.outcome.one}</span> {o.title}
                    {canStrategy && <button className="xlink" onClick={() => onEdit('outcomes', o)}><Icon name="pencil" size={14} /> Edit</button>}
                  </li>
                ))}
              </ul>
            )}
            <div className="measureblock">
              <SecHead t={t} k="m" tag="k-measure" label={labels.measure.many} n={ms.length}
                add={canStrategy && <button className="xlink" onClick={() => onMeasure({ theme_id: t.id })}>+ {labels.measure.one}</button>} />
              {sec(t, 'm') && ms.map(({ m, v, z, s, tp }) => (
                  <div key={m.id} className="msline">
                    <button className="xlink strong" onClick={() => onMeasure(m)}>{m.name}</button>
                    <span className="meta">{personName(ctx, m.owner_id)}</span>
                    <span className="msval">{v ? `${fmtNum(v.value)}${m.unit && m.unit.length <= 2 ? m.unit : ''}` : '—'}</span>
                    <ZoneChip z={z} s={s} onClick={() => onShowMeasure(m)} />
                    <TrendArrow now={tp?.now} prior={tp?.before} direction={m.direction} />
                  </div>
                ))}
            </div>
            <div className="measureblock">
              <SecHead t={t} k="i" tag="k-initiative" label={labels.initiative.many} n={realInits.length}
                also={{ tag: 'k-rock', label: labels.rock.many, n: qRocks.filter((r) => r.state !== 'carried').length }}
                add={canStrategy && <button className="xlink" onClick={() => onEdit('initiatives', { theme_id: t.id, version_id: yv?.id, year, title: '' })}>+ {labels.initiative.one}</button>} />
            </div>
            {sec(t, 'i') && groups.map((ini) => {
              const rocks = qRocks.filter((i) => i.initiative_id === ini.id && i.state !== 'carried');
              if (ini.is_default && realInits.length && !rocks.length) return null;
              return (
                <div key={ini.id} className="initblock">
                  <div className="inithead">
                    {ini.is_default
                      ? <span className="meta">{realInits.length ? `Straight under the ${labels.theme.one.toLowerCase()}` : `No ${labels.initiative.many.toLowerCase()} yet; ${labels.rock.many.toLowerCase()} link to the ${labels.theme.one.toLowerCase()}`}</span>
                      : <><b>{ini.title}</b>
                        <span className="meta">{ini.owner_id ? personName(ctx, ini.owner_id) : 'no owner yet'}</span>
                        {canStrategy && <button className="xlink" onClick={() => onEdit('initiatives', ini)}><Icon name="pencil" size={14} /> Edit</button>}</>}
                    {!ctx.viewOnly?.('execute') && <button className="xlink" onClick={() => onNew({ kind: 'rock', level: 'org', theme_id: t.id, initiative_id: ini.id, version_id: qv?.id, due_on: quarter.end })}>+ {labels.rock.one}</button>}
                  </div>
                  {!ini.is_default && ini.done_means && <p className="meta" style={{ margin: '2px 0 0' }}>Done looks like: {ini.done_means}</p>}
                  {rocks.length > 0 && (
                    <div className="rowlist flat">
                      {rocks.map((i) => (
                        <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={onOpen} onState={onShowRock} />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            <div className="measureblock">
              <SecHead t={t} k="s" tag="k-issue" label={labels.issue.many} n={tIssues.length} add={null} />
            </div>
            {sec(t, 's') && <LinkedItems ctx={ctx} to={{ theme: t.id }} show={['issue']} />}
          </section>
        );
      })}
      {loose.length > 0 && (
        <section className="themecard">
          <div className="sectionhead"><h2 className="small">Not under {aAn(labels.theme.one.toLowerCase())} yet</h2></div>
          <div className="rowlist flat">
            {loose.map((i) => <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={onOpen} />)}
          </div>
        </section>
      )}
    </>
  );
}

