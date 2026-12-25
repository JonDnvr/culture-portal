import React, { Suspense, lazy, useState } from 'react';
import { versionsOf, EMPTY_DATA } from '../lib/versions.js';
import { usePeriodData, OpenNext } from './PeriodBar.jsx';
import { labelsFor, isOpen, ItemDialog } from './items.jsx';
import { MeasureDialog, StrategyDialog } from './StrategyForms.jsx';
import MeasuresView from '../views/Measures.jsx';
import RocksView from '../views/Rocks.jsx';

// The rock review loads when a ritual shows it.
const RockReview = lazy(() => import('./RockReview.jsx'));

/** Measures, rocks and strategy read the period data, as Execute does. */
export default function PeriodList({ ctx, k, st, ownerOk = () => true }) {
  const [data, reload] = usePeriodData(ctx.org.id);
  const [measure, setMeasure] = useState(null);
  const [editing, setEditing] = useState(null);
  const [rock, setRock] = useState(null);
  const labels = labelsFor(ctx.org);
  const view = st.view ?? null;
  const whose = (o, c) => ownerOk(o) && (!view?.scope || view.scope === 'all' || o === ctx.userId || c === ctx.userId);
  // One theme, or every theme with its name in the table.
  const inTheme = (r) => !st.theme_id || r.theme_id === st.theme_id;
  const byTheme = view ?? (st.by_theme || st.all_themes ? { sort: { key: 'theme', dir: 1 }, cols: ['theme'] } : null);
  // Planning ahead shows next quarter as soon as it is open.
  const next = (scope) => versionsOf(data, scope, 'quarter').find((v) => v.status === 'ahead') ?? null;
  const ahead = !!st.plan_ahead;
  const planning = ahead && k === 'strategy';
  const measures = (
    <MeasuresView ctx={ctx} data={data} reload={reload} onMeasure={setMeasure} view={byTheme} whose={whose} rowFilter={inTheme} ahead={ahead} />
  );
  const rocks = (
    <RocksView ctx={ctx} data={data} reload={reload} view={byTheme} whose={whose} ahead={ahead}
      onEdit={(table, row) => setEditing({ table, row })}
      newButton={ahead && next('rocks') ? <button type="button" className="capadd" onClick={() => setRock({ kind: 'rock', level: 'org', version_id: next('rocks').id, due_on: next('rocks').ends_on })}>+ {labels.rock.one}</button> : null}
      rowFilter={(r) => inTheme(r) && (st.open_only === false || isOpen(r) || r.state === 'done')} />
  );
  return (
    <>
      {ahead && <OpenNext ctx={ctx} missing={['rocks', 'measures'].filter((s) => (planning || k === s) && data !== EMPTY_DATA && !next(s))} onDone={reload} />}
      {k === 'measures' && measures}
      {k === 'rocks' && rocks}
      {k === 'strategy' && <Strategy ctx={ctx} />}
      {planning && <><h4 className="recaphead">{labels.rock.many}</h4>{rocks}<h4 className="recaphead">{labels.measure.many}</h4>{measures}</>}
      {k === 'quarter_review' && <QuarterReview ctx={ctx} st={st} />}
      {measure && <MeasureDialog ctx={ctx} labels={labels} strategy={ctx.strategy} measure={measure} canEdit={ctx.canLead}
        onClose={() => setMeasure(null)} onSaved={() => ctx.refreshItems()} />}
      {editing && <StrategyDialog ctx={ctx} labels={labels} {...editing} onClose={() => setEditing(null)} onSaved={() => ctx.refreshItems()} />}
      {rock && <ItemDialog ctx={ctx} item={null} seed={rock} strategy={ctx.strategy} items={ctx.items} onClose={() => setRock(null)} onSaved={() => ctx.refreshItems()} />}
    </>
  );
}

/** The rock review (R12.0), which took the quarterly review's place. */
export function QuarterReview({ ctx, st, live }) {
  return <Suspense fallback={<p className="meta">Loading…</p>}><RockReview ctx={ctx} st={st} live={live} /></Suspense>;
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
