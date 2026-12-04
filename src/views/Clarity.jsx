import React, { useState, useMemo, useEffect } from 'react';
import { systemsHolding } from '../lib/agenda.js';
import { Tag, BNum } from '../components/ui.jsx';
import { inCategory, categoriesOf } from '../lib/categories.js';
import { FluencyBadge, fluencyName, Metronome, Nodes, WeekMarks } from '../components/badges.jsx';
import { useBehaviorBadges, FluencyDetail, PracticeDetail, ConnectionDetail } from '../components/badgeDetails.jsx';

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
  useEffect(() => { ctx.refreshActivity(); }, []);
  const [value, setValue] = useState(ALL);
  const [system, setSystem] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [q, setQ] = useState('');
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

  const list = behaviors.filter((b) => {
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

  const filtered = value !== ALL || system !== ALL || category !== ALL || !!q.trim();
  const clear = () => { setValue(ALL); setSystem(ALL); setCategory(ALL); setQ(''); };

  return (
    <>
      <div className="dateline">{term.count(behaviors.length)}, numbered for reference</div>
      <h1 className="pagetitle">Name</h1>
      <p className="lede">{term.Many} written as verbs, filed by value, system{ctx.showCats ? ' and category' : ''}, specific enough to observe.</p>

      <FilterRow label="Value" value={value} onChange={setValue}
        options={values.map((v) => ({ key: v.name, label: v.name, count: counts.value[v.name] }))} />

      {ctx.showCats && (
        <FilterRow label="Category" value={category} onChange={setCategory}
          options={categories.map((c) => ({ key: c.name, label: c.name, count: counts.category[c.name] }))} />
      )}

      <div className="tablefilters" style={{ marginTop: 8 }}>
        <input type="search" className="field inline" placeholder={`Search ${term.many}`} value={q}
          onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <select className="field inline" value={system} onChange={(e) => setSystem(e.target.value)} aria-label="Filter by system">
          <option value={ALL}>System: all</option>
          {systems.map((s) => (
            <option key={s.id} value={s.name}>{s.name} ({counts.system[s.name]})</option>
          ))}
          <option value={UNAPPLIED}>In no system ({counts.unapplied})</option>
        </select>
        {filtered && <button className="xlink" onClick={clear}>Clear</button>}
        <span className="meta" style={{ marginLeft: 'auto' }}>{list.length} of {behaviors.length}</span>
      </div>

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
          <div className="empty">No {term.many} match that combination. That is usually the finding, not a dead end.</div>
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

function FilterRow({ label, value, onChange, options }) {
  return (
    <div className="filterline">
      <span className="fl2">{label}</span>
      <button className="pill" aria-pressed={value === ALL} onClick={() => onChange(ALL)}>All</button>
      {options.map((o) => (
        <button key={o.key} className="pill" aria-pressed={value === o.key} onClick={() => onChange(o.key)}>
          {o.label} ({o.count})
        </button>
      ))}
    </div>
  );
}
