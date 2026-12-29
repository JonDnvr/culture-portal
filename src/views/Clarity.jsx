import React, { useState, useMemo, useEffect, useRef, lazy, Suspense } from 'react';
import { Icon } from '../components/icons.jsx';
import { systemsHolding } from '../lib/agenda.js';
import { Tag, NamesTag, BNum, Empty } from '../components/ui.jsx';
import { inCategory, categoriesOf } from '../lib/categories.js';
import { FluencyBadge, fluencyName, Metronome, WeekMarks } from '../components/badges.jsx';
import { useBehaviorBadges, FluencyDetail, PracticeDetail, ConnectionDetail } from '../components/badgeDetails.jsx';
import { ListBar } from '../components/listTools.jsx';
import { react, listArchivedBehaviors, updateBehavior, createBehavior, finishDrafts, inviteIdeas } from '../lib/api.js';
import { tagWord, draftCounts } from '../lib/drafts.js';
import { useToast, confirmAction } from '../components/ui.jsx';
// The add form loads only when an admin opens it.
const BehaviorForm = lazy(() => import('./Behavior.jsx').then((m) => ({ default: m.BehaviorForm })));
import { ListSocial, sendThread, clickOpen } from '../components/ListSocial.jsx';

const ALL = 'All';
const UNAPPLIED = '__none__';

/**
 * Filters stack in the order the team thinks in: which value are we talking
 * about, where is it built in, and which category does it belong to.
 */
export default function Clarity({ ctx }) {
  const { behaviors, values, systems, categories, rituals, openBehavior, org, term } = ctx;
  const badges = useBehaviorBadges(ctx);
  const [detail, setDetail] = useState(null);
  useEffect(() => { ctx.refreshActivity({ ifStale: true }); }, []);
  const [value, setValue] = useState(ALL);
  const [system, setSystem] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('number');
  const cnt = (id) => ctx.counts?.[id];
  const openBeh = (id, action) => { openBehavior(id); if (action) sendThread('behavior', id, action); };
  // The systems that hold each behavior, through its rituals on their agendas.
  const held = useMemo(() => Object.fromEntries(behaviors.map((b) => [b.id, systemsHolding(ctx, b).map((g) => g.system.name)])), [behaviors, ctx.rituals, ctx.systems]);

  const counts = useMemo(() => ({
    value: Object.fromEntries(values.map((v) =>
      [v.name, behaviors.filter((b) => b.values.some((x) => x.id === v.id)).length])),
    system: Object.fromEntries(systems.map((s) =>
      [s.name, behaviors.filter((b) => held[b.id].includes(s.name)).length])),
    category: Object.fromEntries(categories.map((c) =>
      [c.name, behaviors.filter((b) => inCategory(b, c.name)).length])),
    unapplied: behaviors.filter((b) => held[b.id].length === 0).length
  }), [behaviors, values, systems, categories, held]);

  // "See proposals": only the behaviors with one open, with the list in view and focused.
  const [onlyProps, setOnlyProps] = useState(false);
  const listRef = useRef(null);
  const withProps = behaviors.filter((b) => (cnt(b.id)?.proposals ?? 0) > 0);
  const propsOnly = onlyProps && withProps.length > 0;
  useEffect(() => {
    if (!onlyProps) return;
    listRef.current?.focus({ preventScroll: true });
    listRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [onlyProps]);
  const seeProposals = () => {
    if (withProps.length === 1) { openBeh(withProps[0].id, 'proposals'); return; }
    clear(); setSort('proposals'); setOnlyProps(true);
    // Asked again while it already shows: bring it back into view.
    listRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const list0 = behaviors.filter((b) => {
    if (propsOnly && !withProps.includes(b)) return false;
    if (value !== ALL && !b.values.some((v) => v.name === value)) return false;
    if (system === UNAPPLIED && held[b.id].length > 0) return false;
    if (system !== ALL && system !== UNAPPLIED && !held[b.id].includes(system)) return false;
    if (category !== ALL && !inCategory(b, category)) return false;
    if (q.trim()) {
      const hay = [b.number, b.title, b.description, b.quick_tip, b.hard_rule, b.failure_state, ...(b.values ?? []).map((v) => v.name),
        ...categoriesOf(b), ...(b.rituals ?? []).map((r) => r.name), ...held[b.id]].join(' ').toLowerCase();
      if (!q.trim().toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  });

  const list = sort === 'number' ? list0 : [...list0].sort((a, b) => sort === 'proposals'
    ? (cnt(b.id)?.proposals ?? 0) - (cnt(a.id)?.proposals ?? 0) || a.number - b.number
    : ((cnt(b.id)?.comments ?? 0) + (cnt(b.id)?.reactions ?? 0) + (cnt(b.id)?.seen30 ?? 0) + (cnt(b.id)?.proposals ?? 0))
      - ((cnt(a.id)?.comments ?? 0) + (cnt(a.id)?.reactions ?? 0) + (cnt(a.id)?.seen30 ?? 0) + (cnt(a.id)?.proposals ?? 0)) || a.number - b.number);
  const openProps = behaviors.reduce((n, b) => n + (cnt(b.id)?.proposals ?? 0), 0);
  const [adding, setAdding] = useState(false);
  const toast = useToast();
  const clear = () => { setOnlyProps(false); setSort('number'); setValue(ALL); setSystem(ALL); setCategory(ALL); setQ(''); };

  return (
    <>
      <div className="dateline">{term.count(behaviors.length)}, numbered for reference</div>
      <h1 className="pagetitle">Name</h1>

      <ListBar q={q} setQ={setQ} placeholder={`Search ${term.many}`} onClear={clear}
        picks={[
          { find: true, label: 'Value', value, set: setValue, options: values.map((v) => [v.name, `${v.name} (${counts.value[v.name]})`]) },
          ...(ctx.showCats ? [{ find: true, label: 'Category', value: category, set: setCategory, options: categories.map((c) => [c.name, `${c.name} (${counts.category[c.name]})`]) }] : []),
          { label: 'Sort', value: sort, set: setSort, all: 'number', noAll: true, always: true, aria: 'Sort',
            options: [['number', 'Sort: by number'], ['active', 'Sort: most active'], ['proposals', 'Sort: open proposals first']] },
          { find: true, label: 'System', value: system, set: setSystem, always: true,
            options: [...systems.map((s) => [s.name, `${s.name} (${counts.system[s.name]})`]), [UNAPPLIED, `In no system (${counts.unapplied})`]] }
        ]}
        rows add={ctx.canEdit && <button type="button" className="capadd" onClick={() => setAdding(true)}>+ {term.One}</button>}
        shown={list.length} total={behaviors.length} />
      {ctx.canEdit && <FinishDrafts ctx={ctx} />}
      {adding && (
        <Suspense fallback={null}>
          <BehaviorForm title={`New ${term.one}`} term={term} values={ctx.values} categories={ctx.categories} toast={toast} wide
            onClose={() => setAdding(false)}
            onSave={async (fields) => {
              const b = await createBehavior(ctx.org.id, fields);
              toast(`${term.One} added.`);
              setAdding(false);
              await ctx.reload();
              openBehavior(b.id);
            }} />
        </Suspense>
      )}

      {openProps > 0 && (
        <div className="goldbanner" role="status">
          <span><b>{openProps} open {openProps === 1 ? 'proposal' : 'proposals'}</b> on the {term.many}</span>
          <span className="btnrow">
            <button type="button" className="btn small" onClick={seeProposals}>See proposals</button>
            <button type="button" className="btn ghost small" onClick={() => behaviors[0] && openBeh(behaviors[0].id, 'propose_new')}>+ Propose a {term.one}</button>
          </span>
        </div>
      )}

      {ctx.canEdit && (ctx.draftBehaviors ?? []).length > 0 && (
        <div className="behaviorbanner">
          <h4>Waiting to be published ({ctx.draftBehaviors.length})</h4>
          <p className="meta">From proposals, a document, or your own AI. Only admins see these; open one to edit or publish it.</p>
          {ctx.draftBehaviors.map((d) => <p key={d.id}><button type="button" className="xlink" onClick={() => openBehavior(d.id)}>{d.number}. {d.title}</button></p>)}
        </div>
      )}

      <section ref={listRef} tabIndex={-1} className="proplist" aria-label={propsOnly ? `${term.Many} with open proposals` : term.Many}>
        {propsOnly && <p className="countedbar">Showing {term.many} with open proposals. <button type="button" className="xlink" onClick={clear}>Show all</button></p>}
        {list.length ? (
          <div className="grid">
            {list.map((b) => {
              const f = badges.fluency[b.id];
              const pr = badges.practiced[b.id];
              return (
              <div key={b.id} className="fcard" {...clickOpen(() => openBehavior(b.id))}>
                <div className="fcardtop">
                  <button className="zone ztitle" onClick={() => openBehavior(b.id)}>
                    <h3><BNum n={b.number} /> {b.title}<span className="chev" aria-hidden="true">›</span></h3>
                    <p>{b.description}</p>
                  </button>
                  <button className="zone zbadge" onClick={() => setDetail({ kind: 'fluency', b })}
                    aria-label={`${fluencyName(f, term)} badge details`} title={`${fluencyName(f, term)}: how it is earned`}>
                    <FluencyBadge f={f} size={46} />
                  </button>
                </div>
                <div className="chips">
                  {/* Stories and recognition for it, each opening the list it counts (R10.10). */}
                  {(cnt(b.id)?.stories ?? 0) > 0 && (
                    <button className="chip gold" title="Stories about it" onClick={() => { window.__cpPending = { kind: 'behavior', id: b.id, action: 'seen' }; openBehavior(b.id); }}>
                      <Icon name="book" size={13} /> {cnt(b.id).stories} {cnt(b.id).stories === 1 ? 'story' : 'stories'}
                    </button>
                  )}
                  {(cnt(b.id)?.recognitions ?? 0) > 0 && (
                    <button className="chip gold" title="Recognition for it" onClick={() => { window.__cpPending = { kind: 'behavior', id: b.id, action: 'seen' }; openBehavior(b.id); }}>
                      <Icon name="star" size={13} /> {cnt(b.id).recognitions} recognized
                    </button>
                  )}
                  <button className="chip gold" onClick={() => setDetail({ kind: 'practice', b })}>
                    <Metronome size={13} /> Practiced {pr.count} of {pr.of} <WeekMarks marks={pr.marks} />
                  </button>
                </div>
                <div className="fcardsocial">
                  <ListSocial ctx={ctx} kind="behavior" id={b.id} title={b.title} onOpen={openBeh} more={cnt(b.id)?.newest_proposal ? <span><b>Open proposal:</b> {cnt(b.id).newest_proposal}</span> : null} />
                </div>
                <div className="tagrow">
                  {b.values.map((v) => <Tag key={v.id} type="value">{v.name}</Tag>)}
                  {categoriesOf(b).map((c) => <Tag key={c} type="category">{c}</Tag>)}
                  <NamesTag type="system" names={held[b.id]} noun="Systems" behaviorId={b.id} none={<Tag type="warn">No system</Tag>} />
                  <NamesTag type="ritual" names={[...rituals.filter((r) => r.applies_to_all), ...b.rituals.filter((r) => !r.applies_to_all)].map((r) => r.name)} noun="Rituals" behaviorId={b.id} />
                  {held[b.id].length === 1 && <Tag type="warn">Thin support</Tag>}
                  {org.weekly_behavior_id === b.id && <Tag type="live">This week</Tag>}
                  {b.is_example && <Tag type="warn">{tagWord(org)}</Tag>}
                </div>
              </div>
              );
            })}
          </div>
        ) : (
          <Empty match onClear={clear} />
        )}
        {ctx.canEdit && <ArchivedBehaviors ctx={ctx} />}
      </section>

      {detail?.kind === 'fluency' && (
        <FluencyDetail ctx={ctx} behavior={detail.b} f={badges.fluency[detail.b.id]} onClose={() => setDetail(null)} />
      )}
      {detail?.kind === 'practice' && (
        <PracticeDetail ctx={ctx} behavior={detail.b} p={badges.practiced[detail.b.id]}
          scopeName={badges.scopeName} sessionId={badges.sessionId} onClose={() => setDetail(null)} />
      )}
      {detail?.kind === 'connection' && (
        <ConnectionDetail ctx={ctx} behavior={detail.b} scopeName={badges.scopeName}
          recentDays={badges.recentDays} onClose={() => setDetail(null)} />
      )}
    </>
  );
}

/** Admins: what is still a draft, and one step to finish them all. */
function FinishDrafts({ ctx }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState(false);
  if (ctx.org.has_example_content) return null;
  const n = draftCounts(ctx.behaviors, ctx.values);
  if (!n.behaviors && !n.values) return null;
  const bits = [n.behaviors && `${n.behaviors} ${n.behaviors === 1 ? ctx.term.one : ctx.term.many}`, n.values && `${n.values} ${n.values === 1 ? 'value' : 'values'}`].filter(Boolean);
  const line = `${bits.join(' and ')} ${n.behaviors + n.values === 1 ? 'is a draft' : 'are drafts'}`;
  async function finish() {
    if (!(await confirmAction({ title: 'Finish drafts?', body: `${line}. The Draft tag comes off all of them at once. The wording stays as it is.`, action: 'Finish drafts', danger: false }))) return;
    setBusy(true);
    try {
      await finishDrafts(ctx.org.id);
      if (invite) { const n = await inviteIdeas(ctx.org.id); toast(n ? `Drafts finished. ${n} ${n === 1 ? 'person is' : 'people are'} invited to add ideas.` : 'Drafts finished. Nobody new to invite.'); } else toast('Drafts finished.');
      await ctx.reload();
    } catch (e) { toast(e.message); }
    setBusy(false);
  }
  return (
    <div className="notice draftsline" role="status">
      <span>{line}.</span>
      {n.behaviors > 0 && <label className="checkline"><input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} /><span>Invite everyone to add ideas</span></label>}
      <button type="button" className="btn small" onClick={finish} disabled={busy}>Finish drafts</button>
    </div>
  );
}

/** Behaviors archived from their page, each with Restore (R10.10). */
function ArchivedBehaviors({ ctx }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(null);
  const load = () => listArchivedBehaviors(ctx.org.id).then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, [ctx.behaviors.length]);
  if (!list?.length) return null;
  return (
    <div className="archivedbox">
      <button type="button" className="xlink" aria-expanded={open} onClick={() => setOpen(!open)}>Archived ({list.length}) {open ? '▴' : '▾'}</button>
      {open && list.map((b) => (
        <div key={b.id} className="row">
          <span className="grow"><BNum n={b.number} /> {b.title}</span>
          <button type="button" className="btn ghost small" onClick={async () => { await updateBehavior(b.id, { archived: false }); await ctx.reload(); load(); }}>Restore</button>
        </div>
      ))}
    </div>
  );
}
