import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fmtNum, fmtWeek, todayISO, bandsValid } from '../lib/periods.js';
import { versionName, enterWeek, beforeWeeks } from '../lib/versions.js';
import { reviewable, defaultPeriod, nextOf, measuresIn, bandsOf, finalOf, standing, tally, howTo, BAR_MARKS } from '../lib/reviews.js';
import { saveMeasureGoal, saveMeasureValue, saveItem, planAhead } from '../lib/api.js';
import { setDraftFinal } from '../lib/execute.js';
import { keepsKind } from '../lib/itemCore.js';
import { ZoneChip, NumCell, FinalDialog, OpenNext, MilesNext } from './PeriodBar.jsx';
import { labelsFor, personName } from './items.jsx';
import { MeasureDialog } from './StrategyForms.jsx';
import { issueOn } from './PickIt.jsx';
import { ownerChoices } from './CloseOptions.jsx';
import { useToast } from './ui.jsx';
import './reviews.css';
import { ReviewFrame, PeriodPick } from './reviewParts.jsx';
import OpenItem from './OpenItem.jsx';

const WORD = { quarter: 'quarter', year: 'year', three_year: '3-year period' };
const BANDS = [['threshold', 'Threshold'], ['target', 'Target'], ['stretch', 'Stretch']];

/**
 * The goal review (R12.0): each measure's final for the period, where that puts
 * it on its bands, and the next period's bands. One tab per horizon.
 */
export default function GoalReview({ ctx, st }) {
  const horizons = st?.horizons?.length ? st.horizons : ['quarter'];
  return (
    <ReviewFrame ctx={ctx} horizons={horizons} what="the numbers">
      {({ kind, ...shared }) => <Horizon key={kind} ctx={ctx} kind={kind} {...shared} />}
    </ReviewFrame>
  );
}

function Horizon({ ctx, kind, data, reload, run }) {
  const toast = useToast();
  const labels = labelsFor(ctx.org);
  const noun = labels.measure.one.toLowerCase();
  const nouns = labels.measure.many.toLowerCase();
  const list = reviewable(data, 'measures', kind);
  const [pick, setPick] = useState(null);
  const [measure, setMeasure] = useState(null);
  const [issue, setIssue] = useState(null);
  const [closing, setClosing] = useState(null);
  const [raising, setRaising] = useState(null);
  // What has been typed and is on its way to the server.
  const [pending, setPending] = useState({});
  const typed = useRef({});
  const [, setTyped] = useState(0);
  const [resets, setResets] = useState(0);
  // Miles saved a number or bands: show them (R11.32).
  const latestReload = useRef(reload);
  latestReload.current = reload;
  useEffect(() => { const f = () => latestReload.current(); window.addEventListener('cp:periods-changed', f); return () => window.removeEventListener('cp:periods-changed', f); }, []);

  const valuesBy = useMemo(() => {
    const m = new Map();
    for (const x of data.values ?? []) m.set(x.measure_id, [...(m.get(x.measure_id) ?? []), x]);
    return m;
  }, [data.values]);

  const saved = list.find((x) => x.id === pick) ?? defaultPeriod(list, todayISO());
  if (!saved) return <p className="quiet">No {WORD[kind]} to review yet.</p>;
  const mine = Object.entries(pending).filter(([k]) => k.startsWith(`${saved.id}|`));
  const v = !mine.length ? saved : {
    ...saved,
    draft_final: mine.reduce((d, [k, n]) => { const id = k.split('|')[1]; if (n === null) delete d[id]; else d[id] = n; return d; }, { ...saved.draft_final })
  };
  const next = nextOf(data, v);
  const current = v.status === 'current';
  const name = versionName(v, ctx.org, null, { withDate: false });
  const nextName = next ? versionName(next, ctx.org, null, { withDate: false }) : `Next ${WORD[kind]}`;
  const canBands = ctx.canLead && !!next && next.status !== 'closed';
  const showThemes = !!ctx.org.execute_enabled;
  const showIssues = keepsKind(ctx.org, 'issue');
  const themes = ctx.strategy?.themes ?? [];
  const themeAt = (id) => { const i = themes.findIndex((t) => t.id === id); return i < 0 ? themes.length : i; };

  const bandsFor = (m) => {
    const base = bandsOf(data, next, m.id);
    const t = next ? typed.current[`${m.id}|${next.id}`] : null;
    return t ? { ...base, ...t } : base;
  };
  const rows = measuresIn(ctx.measures, v)
    .map((m) => {
      const final = finalOf(m, v, valuesBy.get(m.id), ctx.org);
      const bands = bandsOf(data, v, m.id);
      return { m, final, bands, at: standing(final.value, bands, m.direction) };
    })
    .sort((a, b) => (showThemes ? themeAt(a.m.theme_id) - themeAt(b.m.theme_id) : 0));
  const count = tally(rows.map((r) => r.at));

  const saveFinal = async (m, n) => {
    const key = `${v.id}|${m.id}`;
    setPending((p) => ({ ...p, [key]: n }));
    try { await setDraftFinal(v.id, m.id, n); await reload(); }
    catch (e) { toast(e.message); setResets((x) => x + 1); }
    setPending((p) => { const rest = { ...p }; delete rest[key]; return rest; });
  };

  const saveBand = async (m, field, val) => {
    const key = `${m.id}|${next.id}`;
    const base = bandsFor(m) ?? {};
    const row = { threshold: base.threshold ?? null, target: base.target ?? null, stretch: base.stretch ?? null, [field]: val };
    typed.current[key] = row;
    setTyped((x) => x + 1);
    try { await saveMeasureGoal(ctx.org.id, m.id, next.id, row); await reload(); }
    catch (e) { toast(e.message); setResets((x) => x + 1); }
    // A later keystroke in the same row may already be waiting; leave that one.
    if (typed.current[key] === row) { delete typed.current[key]; setTyped((x) => x + 1); }
  };

  const raise = async (m) => {
    setRaising(m.id);
    const owned = ownerChoices(ctx).some((p) => p.user_id === m.owner_id);
    const row = {
      kind: 'issue', issue_type: 'blocker', level: 'org', state: 'open', title: howTo('measure', m.name),
      owner_id: owned ? m.owner_id : ctx.userId, measure_id: m.id, theme_id: m.theme_id ?? null
    };
    try {
      if (run) await run.raise(row);
      else { await saveItem(ctx.org.id, row); await ctx.refreshItems(); }
      toast(`${labels.issue.one} raised: ${row.title}`);
    } catch (e) { toast(e.message); }
    setRaising(null);
  };

  const openClose = async () => {
    const d = await reload();
    const fresh = d?.versions.find((x) => x.id === v.id);
    if (fresh?.status === 'current') setClosing({ data: d, v: fresh });
    else toast(d ? `${name} is already closed.` : "Couldn't load the numbers. Try again.");
  };

  // A quarter closed ahead still takes this week's number (R11.31); the final beside it stays.
  const openWeek = kind === 'quarter' && !current ? enterWeek(v) : null;
  const before = kind === 'quarter' && current ? beforeWeeks(data, v, ctx.org) : null;
  const saveWeek = async (m, n) => {
    try { await saveMeasureValue(ctx.org.id, m.id, openWeek, n); await reload(); }
    catch (e) { toast(e.message); setResets((x) => x + 1); }
  };

  const nextWord = current ? `next ${WORD[kind]}` : `this ${WORD[kind]}`;
  const goals = kind === 'three_year' ? `${current ? 'the next' : 'the'} 3-year goals` : `${nextWord}'s goals`;
  const draft = async () => {
    if (current) await planAhead(ctx.org.id, 'measures', kind);
    await reload();
    const below = rows.filter((r) => r.at.zone === 'unacceptable' || r.at.zone === 'satisfactory').map((r) => r.m.name).slice(0, 8);
    ctx.openMilesAsk(`We're reviewing ${name} in our goal review (${count.atTarget} of ${count.total} ${nouns} at target or better, ${count.noNumber} with no number${below.length ? `; below target: ${below.join(', ')}` : ''}). Draft the ${noun} bands (threshold, target, stretch) for ${nextWord}${current ? ' (the version planned ahead)' : ' (the current version)'}, as cards. Say why for each.`);
  };

  return (
    <>
      <PeriodPick ctx={ctx} id={`rv-goal-${kind}`} kind={kind} list={list} v={v} onPick={setPick}>
        <span className="meta">
          {!current ? `Final values as ${name} closed.`
            : kind === 'three_year' ? 'Where the 3-year goals stand now.'
              : ctx.canLead ? `Check each final, then set ${next ? nextName : `next ${WORD[kind]}`}.` : `Owners can type the finals for their own ${nouns}.`}
        </span>
      </PeriodPick>

      <p className="rv-count">
        <span><b>{count.atTarget}</b> of {count.total} at target or better</span>
        <span><b>{count.noNumber}</b> with no number</span>
      </p>

      {before && (
        <p className="rv-note meta">{before.text} {before.open && <button type="button" className="btn ghost small" onClick={() => setPick(before.open.id)}>Open {versionName(before.open, ctx.org, null, { withDate: false })}</button>}</p>
      )}

      {current && !next && <OpenNext ctx={ctx} kind={kind} missing={rows.length ? ['measures'] : []} onDone={reload} />}

      {!rows.length && <p className="quiet">No {nouns} yet.</p>}
      {rows.length > 0 && (
        <div className="rvg" role="list">
          <div className="rvg-row rvg-top" aria-hidden="true">
            <span>{labels.measure.one}</span><span>Final</span><span>Standing</span>
            <span className="rvg-next"><span className="rvg-nextname">{nextName}</span>{BANDS.map(([f, t]) => <span key={f}>{t}</span>)}</span>
          </div>
          {rows.map(({ m, final, at, bands }) => {
            const canFinal = current && (ctx.canLead || m.owner_id === ctx.userId);
            const open = showIssues ? issueOn(ctx, 'measure', m) : null;
            const nb = bandsFor(m);
            const bad = nb && [nb.threshold, nb.target, nb.stretch].every((x) => x !== null && x !== undefined && x !== '') && !bandsValid(nb, m.direction);
            const theme = showThemes ? themes.find((t) => t.id === m.theme_id)?.title : null;
            return (
              <div key={m.id} className="rvg-row" role="listitem">
                <div className="rvg-name">
                  <button type="button" className="xlink strong" onClick={() => setMeasure(m)}>{m.name}</button>
                  <div className="meta">
                    {personName(ctx, m.owner_id) || 'None'}{theme ? ` · ${theme}` : ''}
                    {m.direction === 'down' ? ' · lower is better' : ''}
                  </div>
                  {open
                    ? <button type="button" className="xlink rowlink issue" onClick={() => setIssue(open)}>{labels.issue.one}: {open.title} ↗</button>
                    : showIssues && m.active !== false && (
                      <button type="button" className="xlink rowlink" disabled={raising === m.id} onClick={() => raise(m)} aria-label={`Raise an ${labels.issue.one.toLowerCase()} on ${m.name}`}>
                        + Raise an {labels.issue.one.toLowerCase()}
                      </button>
                    )}
                </div>
                <div className="rvg-final">
                  <span className="rvg-lbl meta">Final{m.unit ? `, ${m.unit}` : ''}</span>
                  <NumCell key={`${v.id}-${final.source}-${resets}`} value={final.value} editable={canFinal} label={`${m.name}: final value for ${name}`} placeholder="—"
                    onSave={(n) => {
                      // Clearing a suggested number has nothing to take off: show it again.
                      if (n === null && final.source !== 'typed') { setResets((x) => x + 1); return; }
                      saveFinal(m, n);
                    }} />
                  <span className="rvg-src meta">{sourceText(final, m, kind)}</span>
                  {openWeek && !ctx.viewOnly?.('execute') && (ctx.canLead || m.owner_id === ctx.userId) && (
                    <span className="rvg-openweek meta">Week ending {fmtWeek(openWeek)}, still open:{' '}
                      <NumCell key={`${openWeek}-${resets}`} value={(valuesBy.get(m.id) ?? []).find((x) => x.week_ending === openWeek)?.value} editable label={`${m.name}: number for week ending ${fmtWeek(openWeek)}`}
                        onSave={(n) => saveWeek(m, n)} />
                    </span>
                  )}
                </div>
                <div className="rvg-standing">
                  <Standing at={at} bands={bands} name={m.name} />
                </div>
                <div className="rvg-next">
                  <span className="rvg-lbl meta">{nextName}{next ? '' : ' (not open)'}</span>
                  {BANDS.map(([f, t]) => (
                    <span key={f} className="rvg-band">
                      <span className="rvg-lbl meta" aria-hidden="true">{t}</span>
                      <NumCell key={`${next?.id}-${resets}`} value={nb?.[f]} editable={canBands} label={`${m.name}: ${t.toLowerCase()} for ${nextName}`} onSave={(n) => saveBand(m, f, n)} />
                    </span>
                  ))}
                  {bad && <span className="err rvg-bad">Out of order: each band should be better than the one before.</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {ctx.canLead && (
        <>
          {current && (
            <div className="btnrow">
              <button type="button" className="btn" onClick={openClose}>Close {name}</button>
            </div>
          )}
          <MilesNext ctx={ctx} title={goals.charAt(0).toUpperCase() + goals.slice(1)} label={`Draft ${goals} with Miles`} onDraft={draft}
            about={`Miles drafts ${noun} bands from this review, as cards you save or skip.`} />
        </>
      )}

      {measure && <MeasureDialog ctx={ctx} labels={labels} strategy={ctx.strategy} measure={measure} canEdit={ctx.canLead}
        onClose={() => setMeasure(null)} onSaved={() => ctx.refreshItems()} />}
      <OpenItem ctx={ctx} open={issue} onClose={() => setIssue(null)} />
      {closing && <FinalDialog ctx={ctx} mode="close" scope="measures" version={closing.v} data={closing.data} onClose={() => setClosing(null)}
        onDone={async () => { setPick(closing.v.id); setClosing(null); await reload(); }} />}
    </>
  );
}

/** Where a final came from, in a few words. */
function sourceText(final, measure, kind) {
  const s = final.suggestion;
  if (final.source === 'final') return 'as closed';
  if (final.source === 'typed') return s?.value === null || s === null ? 'typed' : `typed; the numbers give ${fmtNum(s.value)}`;
  if (final.source === 'none') return 'no number';
  if (kind === 'quarter') return `latest, ${fmtWeek(s.week_ending)}`;
  return s.from === 'sum' ? `sum of ${s.weeks} weeks` : s.from === 'avg' ? `average of ${s.weeks} weeks` : `latest, ${fmtWeek(s.week_ending)}`;
}

/** The zone and score, and a bar with the three bands marked and the value on it. */
function Standing({ at, bands, name }) {
  if (at.noValue || at.noBands || at.outOfOrder) {
    return (
      <span className="meta">
        {[at.noValue && 'No number yet', at.noBands && 'No bands set', at.outOfOrder && 'Bands are out of order'].filter(Boolean).join(' · ')}
      </span>
    );
  }
  const marks = `Threshold ${fmtNum(bands.threshold)} · Target ${fmtNum(bands.target)} · Stretch ${fmtNum(bands.stretch)}`;
  return (
    <>
      <ZoneChip z={at.zone} s={at.score} />
      <div className={`rvbar rvz-${at.zone}`} role="img" aria-label={`${name}: ${at.score} out of 10. ${marks}.`}>
        <span className="rvfill" style={{ width: `${at.at}%` }} />
        {BANDS.map(([f]) => <i key={f} className="rvmark" style={{ left: `${BAR_MARKS[f]}%` }} />)}
        <b className="rvdot" style={{ left: `${at.at}%` }} />
      </div>
      <div className="meta rvg-marks">{marks}</div>
    </>
  );
}
