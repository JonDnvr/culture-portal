import React, { useState, useMemo, useEffect } from 'react';
import { systemsHolding } from '../lib/agenda.js';
import { Tag, BNum, Empty } from '../components/ui.jsx';
import { inCategory, categoriesOf } from '../lib/categories.js';
import { FluencyBadge, fluencyName, Metronome, Nodes, WeekMarks } from '../components/badges.jsx';
import { useBehaviorBadges, FluencyDetail, PracticeDetail, ConnectionDetail } from '../components/badgeDetails.jsx';
import { ListBar } from '../components/listTools.jsx';
import { react } from '../lib/api.js';
import { Counts, CardActions, EyeIcon, sendThread } from '../components/ListSocial.jsx';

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

  const list0 = behaviors.filter((b) => {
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
  const clear = () => { setSort('number'); setValue(ALL); setSystem(ALL); setCategory(ALL); setQ(''); };

  return (
    <>
      <div className="dateline">{term.count(behaviors.length)}, numbered for reference</div>
      <h1 className="pagetitle">Name</h1>

      <ListBar q={q} setQ={setQ} placeholder={`Search ${term.many}`} onClear={clear}
        picks={[
          { label: 'Value', value, set: setValue, options: values.map((v) => [v.name, `${v.name} (${counts.value[v.name]})`]) },
          ...(ctx.showCats ? [{ label: 'Category', value: category, set: setCategory, options: categories.map((c) => [c.name, `${c.name} (${counts.category[c.name]})`]) }] : []),
          { label: 'Sort', value: sort, set: setSort, all: 'number', noAll: true, always: true, aria: 'Sort',
            options: [['number', 'Sort: by number'], ['active', 'Sort: most active'], ['proposals', 'Sort: open proposals first']] },
          { label: 'System', value: system, set: setSystem, always: true,
            options: [...systems.map((s) => [s.name, `${s.name} (${counts.system[s.name]})`]), [UNAPPLIED, `In no system (${counts.unapplied})`]] }
        ]}
        shown={list.length} total={behaviors.length} />

      {openProps > 0 && (
        <div className="goldbanner" role="status">
          <span><b>{openProps} open {openProps === 1 ? 'proposal' : 'proposals'}</b> on the {term.many}</span>
          <span className="btnrow">
            <button type="button" className="btn small" onClick={() => setSort('proposals')}>See proposals</button>
            <button type="button" className="btn ghost small" onClick={() => behaviors[0] && openBeh(behaviors[0].id, 'propose_new')}>+ Propose a {term.one}</button>
          </span>
        </div>
      )}

      {ctx.canEdit && (ctx.draftBehaviors ?? []).length > 0 && (
        <div className="behaviorbanner">
          <h4>Waiting to be published ({ctx.draftBehaviors.length})</h4>
          <p className="meta">Adopted from proposals. Only admins see these.</p>
          {ctx.draftBehaviors.map((d) => <p key={d.id}><button type="button" className="xlink" onClick={() => openBehavior(d.id)}>{d.number}. {d.title}</button></p>)}
        </div>
      )}

      <section>
        {list.length ? (
          <div className="grid">
            {list.map((b) => {
              const f = badges.fluency[b.id];
              const pr = badges.practiced[b.id];
              return (
              <div key={b.id} className="fcard">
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
                  {badges.connection[b.id] && (
                    <button className="chip gold" onClick={() => setDetail({ kind: 'connection', b })}>
                      <Nodes size={13} /> Connection
                    </button>
                  )}
                  <button className="chip gold" onClick={() => setDetail({ kind: 'practice', b })}>
                    <Metronome size={13} /> Practiced {pr.count} of {pr.of} <WeekMarks marks={pr.marks} />
                  </button>
                </div>
                <div className="fcardsocial">
                  <Counts id={b.id} c={cnt(b.id) && { ...cnt(b.id), round: null }} onOpen={openBeh} />
                  {(cnt(b.id)?.seen30 ?? 0) > 0 && <button type="button" className="rowcount" onClick={() => openBeh(b.id, 'seen')} title={`${cnt(b.id).seen30} seen in action, last 30 days`} aria-label={`${cnt(b.id).seen30} seen in action`}><EyeIcon size={14} /> {cnt(b.id).seen30}</button>}
                  <CardActions ctx={ctx} id={b.id} onOpen={openBeh} />
                </div>
                <div className="tagrow">
                  {b.values.map((v) => <Tag key={v.id} type="value">{v.name}</Tag>)}
                  {categoriesOf(b).map((c) => <Tag key={c} type="category">{c}</Tag>)}
                  <Tag type="ritual" behaviorId={b.id}>Rituals ({b.rituals.filter((r) => !r.applies_to_all).length + rituals.filter((r) => r.applies_to_all).length})</Tag>
                  {held[b.id].length
                    ? <Tag type="system" behaviorId={b.id}>{held[b.id].join(', ')}</Tag>
                    : <Tag type="warn">No system</Tag>}
                  {held[b.id].length === 1 && <Tag type="warn">Thin support</Tag>}
                  {org.weekly_behavior_id === b.id && <Tag type="live">This week</Tag>}
                  {b.is_example && <Tag type="warn">Example</Tag>}
                </div>
              </div>
              );
            })}
          </div>
        ) : (
          <Empty match onClear={clear} />
        )}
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

