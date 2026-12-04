import React, { useEffect, useState } from 'react';
import { listPeriodData } from '../lib/api.js';
import { labelsFor, isOpen } from './items.jsx';
import { MeasureDialog, StrategyDialog } from './StrategyForms.jsx';
import MeasuresView from '../views/Measures.jsx';
import RocksView from '../views/Rocks.jsx';

const EMPTY_DATA = { goals: [], values: [], weeks: [], versions: [] };

// Several rituals in one session can each show measures or rocks; they share
// one fetch of the org's period data for half a minute. A save refetches.
let cached = null;   // { orgId, at, promise }
function periodData(orgId, fresh) {
  if (!fresh && cached && cached.orgId === orgId && Date.now() - cached.at < 30000) return cached.promise;
  const promise = listPeriodData(orgId);
  cached = { orgId, at: Date.now(), promise };
  promise.catch(() => { cached = null; });
  return promise;
}

/** Measures, rocks and strategy read the period data, as Execute does. */
export default function PeriodList({ ctx, k, st, ownerOk = () => true }) {
  const [data, setData] = useState(EMPTY_DATA);
  const [measure, setMeasure] = useState(null);
  const [editing, setEditing] = useState(null);
  const labels = labelsFor(ctx.org);
  const reload = (fresh = true) => periodData(ctx.org.id, fresh).then(setData).catch(() => setData(EMPTY_DATA));
  useEffect(() => { reload(false); }, [ctx.org.id]);
  const view = st.view ?? null;
  const whose = (o, c) => ownerOk(o) && (!view?.scope || view.scope === 'all' || o === ctx.userId || c === ctx.userId);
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
