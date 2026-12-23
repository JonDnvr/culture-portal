import React, { useEffect, useState } from 'react';
import { listPeriodData, planAhead, listPulseRounds, getPulse } from '../lib/api.js';
import { itemPractice, recognitionPractice, sessionRitualId } from '../lib/gamify.js';
import { versionsOf, versionName, latestIn, windowOf, EMPTY_DATA } from '../lib/versions.js';
import { zone, score, fmtNum, todayISO, CODES } from '../lib/periods.js';
import { ZoneChip } from './PeriodBar.jsx';
import { personName } from './items.jsx';
import { labelsFor, isOpen } from './items.jsx';
import { MeasureDialog, StrategyDialog } from './StrategyForms.jsx';
import MeasuresView from '../views/Measures.jsx';
import RocksView from '../views/Rocks.jsx';
import { ItemDialog } from './items.jsx';
import { useToast } from './ui.jsx';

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
  const [rock, setRock] = useState(null);
  const labels = labelsFor(ctx.org);
  const reload = (fresh = true) => periodData(ctx.org.id, fresh).then(setData).catch(() => setData(EMPTY_DATA));
  useEffect(() => { reload(false); }, [ctx.org.id]);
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
      {k === 'quarter_review' && <QuarterReview ctx={ctx} data={data} onMeasure={setMeasure} />}
      {measure && <MeasureDialog ctx={ctx} labels={labels} strategy={ctx.strategy} measure={measure} canEdit={ctx.canLead}
        onClose={() => setMeasure(null)} onSaved={() => ctx.refreshItems()} />}
      {editing && <StrategyDialog ctx={ctx} labels={labels} {...editing} onClose={() => setEditing(null)} onSaved={() => ctx.refreshItems()} />}
      {rock && <ItemDialog ctx={ctx} item={null} seed={rock} strategy={ctx.strategy} items={ctx.items} onClose={() => setRock(null)} onSaved={() => ctx.refreshItems()} />}
    </>
  );
}

/** Next quarter isn't open for planning yet: open it, for whoever may. */
function OpenNext({ ctx, missing, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!missing.length) return null;
  if (!ctx.canLead) return <p className="meta">Next quarter isn't open yet. A leader opens it for planning.</p>;
  const go = async () => {
    setBusy(true);
    try { for (const scope of missing) await planAhead(ctx.org.id, scope, 'quarter'); await onDone(); } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return <div className="opennext"><span>Next quarter isn't open for planning yet.</span> <button type="button" className="btn small" disabled={busy} onClick={go}>{busy ? 'Opening…' : 'Open next quarter'}</button></div>;
}

/**
 * The quarterly review, run from Strategy Refresh: the quarter against its
 * bands, the rocks delivered, follow-through on commitments, and a start for
 * Miles to draft next quarter's rocks and bands. Opens on the quarter just
 * closed (within six weeks), otherwise the one under way.
 */
const HONORED = new Set(['kept', 'kept_moved', 'cancelled_in_time']);
const ZONE_ORDER = ['outstanding', 'good', 'satisfactory', 'unacceptable'];
function QuarterReview({ ctx, data, onMeasure }) {
  const labels = labelsFor(ctx.org);
  const today = todayISO();
  // The quarters to pick from: closed ones (newest first, at most four) and the current one, by fiscal start.
  const quarters = quartersOf(data, ctx.org);
  const recent = quarters.find((q) => q.closed && q.end >= isoMinus(today, 42));
  const [pick, setPick] = useState(null);
  const q = quarters.find((x) => x.key === pick) ?? recent ?? quarters.find((x) => !x.closed) ?? quarters[0] ?? null;
  const [busy, setBusy] = useState(false);
  if (!q) return <p className="quiet">No quarter to review yet.</p>;
  const mv = q.measures, rv = q.rocks;

  // Measures against bands.
  const goals = data.goals ?? [];
  const ms = (ctx.measures ?? []).filter((m) => m.active !== false).map((m) => {
    const val = mv ? latestIn(mv, m.id, data.values ?? [], ctx.org) : null;
    const g = (mv && goals.find((x) => x.measure_id === m.id && x.version_id === mv.id)) ?? mv?.final?.measures?.[m.id]?.bands ?? null;
    const z = val && g ? zone(val.value, g, m.direction) : null;
    return { m, val, g, z, s: val && g ? score(val.value, g, m.direction) : null };
  }).filter((x) => x.val || x.g);
  const byZone = Object.fromEntries(ZONE_ORDER.map((z) => [z, ms.filter((x) => x.z === z).length]));
  const noBands = ms.filter((x) => !x.z).length;

  // Rocks: their code at close (or now), delivered = Complete.
  const rocks = rv ? (ctx.items ?? []).filter((i) => i.kind === 'rock' && i.version_id === rv.id && !i.archived).map((r) => {
    const f = rv.final?.rocks?.[r.id];
    return { r, code: f?.code ?? r.status_code ?? (r.state === 'done' ? 'C' : null) };
  }) : [];
  const counted = rocks.filter((x) => x.code !== 'D' && x.r.state !== 'dropped');
  const done = counted.filter((x) => x.code === 'C' || x.r.state === 'done');
  const unfinished = counted.filter((x) => !done.includes(x));
  const dropped = rocks.filter((x) => !counted.includes(x));

  // Follow-through: commitments that closed, or fell due, in the quarter.
  const w = mv ? windowOf(mv, ctx.org) : rv ? windowOf(rv, ctx.org) : null;
  const due = w ? (ctx.items ?? []).filter((i) => i.kind === 'commitment' && !i.is_draft && !i.archived).filter((i) => {
    const d = (i.closed_at ? String(i.closed_at).slice(0, 10) : null) ?? i.due_on;
    return d && d >= w.start && d <= w.end && (['done', 'cancelled'].includes(i.state) || (i.due_on && i.due_on < today));
  }) : [];
  const honored = due.filter((i) => HONORED.has(i.outcome));
  const rate = due.length ? Math.round((honored.length / due.length) * 100) : null;
  const teams = (ctx.teams ?? []).map((t) => {
    const xs = due.filter((i) => i.team_id === t.id);
    return { t, n: xs.length, rate: xs.length ? Math.round((xs.filter((i) => HONORED.has(i.outcome)).length / xs.length) * 100) : null };
  }).filter((x) => x.n >= 3);

  // Miles drafts the quarter after this one: the current quarter when this one is closed, else the one planned ahead.
  const nextWord = q.closed ? 'this quarter' : 'next quarter';
  async function draft() {
    setBusy(true);
    try {
      if (!q.closed && ctx.canLead) { await planAhead(ctx.org.id, 'rocks', 'quarter'); await planAhead(ctx.org.id, 'measures', 'quarter'); }
      const facts = [
        `${q.label}: ${done.length} of ${counted.length} ${labels.rock.many.toLowerCase()} complete${unfinished.length ? ` (${unfinished.length} not finished)` : ''}${dropped.length ? `, ${dropped.length} dropped` : ''}`,
        ms.length ? `${labels.measure.many.toLowerCase()}: ${ZONE_ORDER.filter((z) => byZone[z]).map((z) => `${byZone[z]} ${z}`).join(', ') || 'none in a zone'}${noBands ? `, ${noBands} without bands` : ''}` : null,
        rate !== null ? `follow-through ${rate}% of ${due.length} commitments honored` : null
      ].filter(Boolean).join('; ');
      ctx.openMilesAsk?.(`We're reviewing ${q.label} at our Strategy Refresh (${facts}). Draft ${nextWord}'s ${labels.rock.many.toLowerCase()} (3 to 7, each with one owner, due at that quarter's end, and what done means) and the ${labels.measure.one.toLowerCase()} bands for ${nextWord}${q.closed ? ' (the current version)' : ' (the version planned ahead)'}, as cards. Carry forward what still matters from the ones not finished, and say why for each.`);
    } catch (e) { window.alert?.(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="qreview">
      <div className="qrhead">
        <label className="meta" htmlFor="qr-pick">Quarter</label>{' '}
        <select id="qr-pick" className="field inline" value={q.key} onChange={(e) => setPick(e.target.value)}>
          {quarters.map((x) => <option key={x.key} value={x.key}>{x.label}{x.closed ? '' : ' (under way)'}</option>)}
        </select>
      </div>
      <div className="qrstats">
        <div><b>{counted.length ? `${done.length} of ${counted.length}` : '—'}</b><span className="meta">{labels.rock.many} delivered</span></div>
        <div><b>{ms.length ? `${byZone.outstanding + byZone.good} of ${ms.length}` : '—'}</b><span className="meta">{labels.measure.many} at target or better</span></div>
        <div><b>{rate !== null ? `${rate}%` : '—'}</b><span className="meta">Follow-through{due.length ? `, ${due.length} due` : ''}</span></div>
      </div>

      <div className="partlabel" style={{ marginTop: 14 }}>{labels.measure.many} against bands</div>
      {ms.length ? (
        <table className="qrtable"><tbody>
          {ms.sort((a, b) => ZONE_ORDER.indexOf(a.z ?? 'x') - ZONE_ORDER.indexOf(b.z ?? 'x')).map(({ m, val, g, z, s }) => (
            <tr key={m.id}>
              <td><button type="button" className="xlink" onClick={() => onMeasure(m)}>{m.name}</button></td>
              <td className="num">{val ? fmtNum(val.value) : '—'}{m.unit ? <span className="meta"> {m.unit}</span> : null}</td>
              <td className="meta">{g ? `${fmtNum(g.threshold)} / ${fmtNum(g.target)} / ${fmtNum(g.stretch)}` : 'No bands'}</td>
              <td><ZoneChip z={z} s={s} /></td>
            </tr>
          ))}
        </tbody></table>
      ) : <p className="quiet">No {labels.measure.many.toLowerCase()} with numbers or bands in {q.label}.</p>}

      <div className="partlabel" style={{ marginTop: 14 }}>{labels.rock.many} delivered</div>
      {rocks.length ? (
        <ul className="plainlist">
          {[...done, ...unfinished, ...dropped].map(({ r, code }) => (
            <li key={r.id}>
              <span className={`codesel faux ${code ? `c-${code}` : 'c-none'}`} title={code ? CODES[code].label : 'No code'}>{code ?? '·'}</span>{' '}
              {r.title} <span className="meta">· {personName(ctx, r.owner_id) || 'No owner'}{r.state === 'carried' ? ' · carried forward' : ''}</span>
            </li>
          ))}
        </ul>
      ) : <p className="quiet">No {labels.rock.many.toLowerCase()} in {q.label}.</p>}

      <div className="partlabel" style={{ marginTop: 14 }}>Follow-through</div>
      {due.length ? (
        <p className="meta">{honored.length} of {due.length} {labels.commitment.many.toLowerCase()} honored: done by the date, moved in time, or cancelled in time.
          {teams.length ? ` By team: ${teams.map((x) => `${x.t.name} ${x.rate}%`).join(' · ')}.` : ''}</p>
      ) : <p className="quiet">No {labels.commitment.many.toLowerCase()} came due in {q.label}.</p>}

      {w && <ValuesReview ctx={ctx} w={w} label={q.label} />}

      <div className="qrmiles">
        <img className="milesmark" src="/miles.webp" alt="" />
        <div>
          <b>Next: {nextWord}</b>
          <div className="meta">Miles drafts {nextWord}'s {labels.rock.many.toLowerCase()} and {labels.measure.one.toLowerCase()} bands from this review, as cards you save or skip. The New goals and rocks block is where they're set.</div>
          {ctx.openMilesAsk && <button type="button" className="btn small" style={{ marginTop: 6 }} disabled={busy} onClick={draft}>{busy ? 'Getting ready…' : `Draft ${nextWord} with Miles`}</button>}
        </div>
      </div>
    </div>
  );
}

/**
 * Each value over a quarter (R11.4): how often a behavior that carries it was
 * practiced, how often someone was recognized for one, how many decisions it
 * guided, beside its score in the quarter's last survey round.
 */
export function ValuesReview({ ctx, w, label }) {
  const [score, setScore] = useState(null); // { round, by: behavior id -> { avg, n } }
  useEffect(() => { ctx.ensure?.('activity'); }, []);
  useEffect(() => {
    let on = true;
    setScore(null);
    (async () => {
      const rounds = (await listPulseRounds(ctx.org.id)).filter((r) => r.closed_at && inWindow(r.closed_at, w));
      const last = rounds.sort((a, b) => String(b.closed_at).localeCompare(String(a.closed_at)))[0];
      if (!last) return;
      const rows = await getPulse(ctx.org.id, last.round);
      if (on) setScore({ round: last.round, by: Object.fromEntries(rows.filter((p) => p.responses > 0).map((p) => [p.behavior_id, { avg: Number(p.avg_score), n: Number(p.responses) }])) });
    })().catch(() => {});
    return () => { on = false; };
  }, [ctx.org.id, w.start, w.end]);
  const values = ctx.values ?? [];
  if (!values.length) return null;
  const weekly = sessionRitualId(ctx.rituals ?? []);
  const recs = recognitionPractice(ctx.activity?.recognitions, ctx.people).filter((x) => inWindow(x.held_at, w));
  const runs = (ctx.activity?.iterations ?? []).filter((x) => !x.is_draft && !x.archived && (x.system_category_id || (x.ritual_id && x.ritual_id !== weekly)) && inWindow(x.held_at, w));
  const items = itemPractice((ctx.items ?? []).filter((i) => !i.archived && !i.is_draft), ctx.people).filter((x) => inWindow(x.held_at, w));
  const decisions = (ctx.items ?? []).filter((i) => i.kind === 'decision' && !i.archived && !i.is_draft && inWindow(i.created_at, w));
  const rows = values.map((v) => {
    const mine = new Set((ctx.behaviors ?? []).filter((b) => (b.values ?? []).some((x) => x.id === v.id)).map((b) => b.id));
    const hits = (x) => (x.behavior_ids ?? []).some((b) => mine.has(b));
    // A ritual run inside a session is that session, once.
    const ran = new Set(runs.filter(hits).map((x) => x.parent_id ?? x.id)).size;
    const thanked = recs.filter(hits).length;
    const s = [...mine].map((b) => score?.by[b]).filter(Boolean);
    const n = s.reduce((a, x) => a + x.n, 0);
    return { v, practiced: ran + items.filter(hits).length + thanked, thanked, guided: decisions.filter((i) => (i.value_ids ?? []).includes(v.id)).length,
      avg: n ? s.reduce((a, x) => a + x.avg * x.n, 0) / n : null };
  });
  return (
    <>
      <div className="partlabel" style={{ marginTop: 14 }}>Values</div>
      <div className="tablescroll">
        <table className="qrtable qrvalues">
          <thead><tr><th>Value</th><th className="num">Practiced</th><th className="num">Recognized</th><th className="num">Guided a decision</th><th className="num">Survey</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.v.id}>
                <td><button type="button" className="xlink" onClick={() => ctx.openTied?.({ kind: 'value', id: r.v.id, name: r.v.name })}>{r.v.name}</button></td>
                <td className="num">{r.practiced}</td><td className="num">{r.thanked}</td><td className="num">{r.guided}</td>
                <td className="num">{r.avg === null ? '—' : r.avg.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="meta">Practiced counts sessions, finished items and recognition for the {ctx.term?.many ?? 'behaviors'} that carry the value. {score ? `Survey is round ${score.round}.` : `No survey score for ${label}.`}</p>
    </>
  );
}

const inWindow = (at, w) => { const d = String(at ?? '').slice(0, 10); return !!d && d >= w.start && d <= w.end; };

const isoMinus = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

/** Quarters by fiscal start, with the measures and rocks versions for each. */
function quartersOf(data, org) {
  const pick = (scope) => versionsOf(data, scope, 'quarter').filter((v) => (v.status === 'closed' && !v.archived) || v.status === 'current');
  const ms = pick('measures'), rs = pick('rocks');
  const keys = [...new Set([...ms, ...rs].map((v) => `${v.fiscal_start}|${v.status === 'current' ? 'now' : v.ends_on}`))];
  return keys.map((key) => {
    const [fs, end] = key.split('|');
    const match = (v) => v.fiscal_start === fs && (end === 'now' ? v.status === 'current' : v.ends_on === end);
    const measures = ms.find(match) ?? null, rocks = rs.find(match) ?? null;
    const v = measures ?? rocks;
    return { key, measures, rocks, closed: end !== 'now', end: end === 'now' ? '9999' : end, label: versionName(v, org, null, { withDate: false }) || fs };
  }).sort((a, b) => b.end.localeCompare(a.end)).slice(0, 5);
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
