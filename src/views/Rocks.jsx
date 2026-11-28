import React, { useMemo, useState } from 'react';
import { useToast } from '../components/ui.jsx';
import { setItemWeek } from '../lib/api.js';
import { ItemDialog, labelsFor, personName, fmtDay } from '../components/items.jsx';
import { PeriodBar, periodState, openWeeks, closureOf } from '../components/PeriodBar.jsx';
import {
  periodOf, shift, parts, todayISO, fmtWeek, CODES, CODE_ORDER, initiativeStatus, INIT_STATUS
} from '../lib/periods.js';

const CLOSED = new Set(['done', 'cancelled', 'dropped', 'solved', 'carried']);

/**
 * Rocks are the unit of work under themes and initiatives. One horizon at a
 * time: a quarter's rocks with their weekly codes (newest first); a year's
 * initiatives with each quarter's rocks; a 3-year period's themes with each
 * year's initiatives. Closing a period carries open work forward.
 */
export default function RocksView({ ctx, data, reload, onEdit }) {
  const labels = labelsFor(ctx.org);
  const toast = useToast();
  const [kind, setKind] = useState('quarter');
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState(null);
  const period = shift(periodOf(kind, todayISO(), ctx.org), offset, ctx.org);
  const st = periodState(period, data.closures);
  const themes = (ctx.strategy?.themes ?? []).filter((t) => t.active);
  const inits = ctx.strategy?.initiatives ?? [];
  const rocks = (ctx.items ?? []).filter((i) => i.kind === 'rock');

  const weeksBy = useMemo(() => {
    const m = new Map();
    for (const w of data.weeks ?? []) m.set(`${w.item_id}|${w.week_ending}`, w.code);
    return m;
  }, [data.weeks]);

  const cycle = async (rock, week) => {
    const now = weeksBy.get(`${rock.id}|${week}`) ?? null;
    const next = now ? CODE_ORDER[CODE_ORDER.indexOf(now) + 1] ?? null : 'G';
    try { await setItemWeek(ctx.org.id, rock.id, week, next); await Promise.all([reload(), ctx.refreshItems()]); }
    catch (e) { toast(e.message); }
  };

  const fiscalYear = (p) => Number(periodOf('year', p.start, ctx.org).start.slice(0, 4));

  return (
    <div>
      <PeriodBar ctx={ctx} kind={kind} setKind={setKind} offset={offset} setOffset={setOffset} period={period} data={data}
        onClosed={async () => { await Promise.all([reload(), ctx.refreshItems()]); }} />
      <p className="meta periodhint">
        {kind === 'quarter'
          ? <>Click a week to set its code: <b>G</b> on schedule, <b>Y</b> issues, <b>R</b> blocked, <b>C</b> complete. The latest code is the {labels.rock.one.toLowerCase()}'s status; an {labels.initiative.one.toLowerCase()}'s status comes from its {labels.rock.many.toLowerCase()}.</>
          : kind === 'year' ? <>{labels.initiative.many} for {period.label}, with each quarter's {labels.rock.many.toLowerCase()}, newest first.</>
            : <>{labels.theme.many} for {period.label}, with each year's {labels.initiative.many.toLowerCase()}, newest first.</>}
      </p>

      {kind === 'quarter' && <QuarterView ctx={ctx} labels={labels} period={period} st={st} themes={themes} inits={inits}
        rocks={rocks.filter((r) => r.quarter_start === period.start)} weeksBy={weeksBy} year={fiscalYear(period)}
        onCycle={cycle} onOpen={setOpen} onEdit={onEdit} />}
      {kind === 'year' && <YearView ctx={ctx} labels={labels} period={period} themes={themes} inits={inits} rocks={rocks} onOpen={setOpen} onEdit={onEdit} data={data} />}
      {kind === 'three_year' && <ThreeYearView ctx={ctx} labels={labels} period={period} themes={themes} inits={inits} data={data} onEdit={onEdit} />}

      {open && (
        <ItemDialog ctx={ctx} item={open.seed ? null : open} seed={open.seed} strategy={ctx.strategy} items={ctx.items}
          onClose={() => setOpen(null)} onSaved={() => ctx.refreshItems()} />
      )}
    </div>
  );
}

function StatusChip({ tone, children }) {
  return <span className={`statechip tone-${tone}`}>{children}</span>;
}

function rockStatus(r) {
  if (r.state === 'carried') return ['muted', 'Carried forward'];
  if (r.state === 'dropped') return ['muted', 'Dropped'];
  if (r.status_code) return [CODES[r.status_code].tone, CODES[r.status_code].label];
  if (r.state === 'done') return ['done', 'Complete'];
  return ['muted', 'No code yet'];
}

/* ------------------------------------------------------------ a quarter */

function QuarterView({ ctx, labels, period, st, themes, inits, rocks, weeksBy, year, onCycle, onOpen, onEdit }) {
  const weeks = st.key === 'ahead' ? [] : openWeeks(period);
  const editable = st.key !== 'closed';
  const canCode = (r) => editable && !CLOSED.has(r.state === 'done' ? 'x' : r.state) && (ctx.canEdit || r.owner_id === ctx.userId || r.created_by === ctx.userId);
  const seed = (t, ini) => ({ kind: 'rock', level: 'org', theme_id: t?.id ?? null, initiative_id: ini?.id ?? null, quarter_start: period.start, due_on: period.end });

  const groups = themes.map((t) => {
    const its = inits.filter((i) => i.theme_id === t.id && (i.is_default || i.year === year));
    return { t, its: [...its.filter((i) => !i.is_default), ...its.filter((i) => i.is_default)] };
  });
  const loose = rocks.filter((r) => !themes.some((t) => t.id === r.theme_id));

  const RockRow = ({ r }) => {
    const [tone, label] = rockStatus(r);
    const off = weeks.filter((w) => ['Y', 'R'].includes(weeksBy.get(`${r.id}|${w}`))).length;
    return (
      <tr className={CLOSED.has(r.state) && r.state !== 'done' ? 'retired' : ''}>
        <td className="sticky name rockname">
          <button className="xlink strong" onClick={() => onOpen(r)}>{r.title}</button>
          {r.carried_from && <span className="meta"> · carried in</span>}
        </td>
        <td>{personName(ctx, r.owner_id)}</td>
        <td><StatusChip tone={tone}>{label}</StatusChip></td>
        {weeks.map((w, i) => {
          const code = weeksBy.get(`${r.id}|${w}`);
          return (
            <td key={w} className={i === 0 && st.key === 'current' ? 'nowcol' : ''}>
              {canCode(r)
                ? <button className={`codecell ${code ? `c-${code}` : 'c-none'}`} onClick={() => onCycle(r, w)}
                  aria-label={`${r.title}, week ending ${fmtWeek(w)}: ${code ? CODES[code].label : 'no code'}. Click to change.`}>{code ?? '·'}</button>
                : <span className={`codecell ${code ? `c-${code}` : 'c-none'}`}>{code ?? '·'}</span>}
            </td>
          );
        })}
        <td>{off}</td>
        <td>{fmtDay(r.due_on)}</td>
      </tr>
    );
  };

  const head = (
    <thead>
      <tr>
        <th className="sticky">{labels.initiative.one} › {labels.rock.one}</th><th>Owner</th><th>Status</th>
        {weeks.map((w, i) => <th key={w} className={i === 0 && st.key === 'current' ? 'nowcol' : ''}>{fmtWeek(w)}{i === 0 ? ' →' : ''}</th>)}
        <th>Wks off</th><th>Due</th>
      </tr>
    </thead>
  );

  if (!themes.length && !loose.length) return <p className="empty">No {labels.theme.many.toLowerCase()} yet. Add one on the {labels.theme.many} tab, then its {labels.rock.many.toLowerCase()} go here.</p>;

  return (
    <>
      {groups.map(({ t, its }) => {
        const tRocks = rocks.filter((r) => r.theme_id === t.id);
        const shownInits = its.filter((i) => !i.is_default || tRocks.some((r) => r.initiative_id === i.id) || its.length === 1);
        return (
          <section key={t.id} className="themecard">
            <div className="sectionhead">
              <h2 className="small">{t.title}</h2>
              <span className="note"><span className="meta">{personName(ctx, t.owner_id)}</span></span>
            </div>
            <div className="tablewrap">
              <table className="mtable ptable">
                {head}
                <tbody>
                  {shownInits.map((ini) => {
                    const ir = tRocks.filter((r) => r.initiative_id === ini.id);
                    const s = INIT_STATUS[initiativeStatus(ir.filter((r) => r.state !== 'carried' && r.state !== 'dropped'))];
                    return (
                      <React.Fragment key={ini.id}>
                        <tr className="initrow">
                          <td className="sticky" colSpan={3 + weeks.length + 2}>
                            {ini.is_default
                              ? <span className="meta">Straight under the {labels.theme.one.toLowerCase()}</span>
                              : <><b>{ini.title}</b> <span className="meta">· {personName(ctx, ini.owner_id)}</span>
                                {ctx.canLead && <button className="xlink" onClick={() => onEdit('initiatives', ini)}>Edit</button>}
                                {ini.done_means && <span className="meta"> · Done looks like: {ini.done_means}</span>}</>}
                            {' '}<StatusChip tone={s.tone}>{s.label}</StatusChip>
                            {editable && <button className="xlink" onClick={() => onOpen({ seed: seed(t, ini) })}>+ {labels.rock.one}</button>}
                          </td>
                        </tr>
                        {ir.map((r) => <RockRow key={r.id} r={r} />)}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {ctx.canLead && editable && <button className="xlink" onClick={() => onEdit('initiatives', { theme_id: t.id, year, title: '' })}>+ {labels.initiative.one} for {year}</button>}
          </section>
        );
      })}
      {loose.length > 0 && (
        <section className="themecard">
          <div className="sectionhead"><h2 className="small">Not under a {labels.theme.one.toLowerCase()} yet</h2></div>
          <div className="tablewrap"><table className="mtable ptable">{head}<tbody>{loose.map((r) => <RockRow key={r.id} r={r} />)}</tbody></table></div>
        </section>
      )}
    </>
  );
}

/* ------------------------------------------------------------ a year */

function YearView({ ctx, labels, period, themes, inits, rocks, onOpen, onEdit, data }) {
  const y = Number(period.start.slice(0, 4));
  const quarters = parts(period, ctx.org).filter((q) => q.start <= todayISO());
  const closed = closureOf(data.closures, period);
  return themes.map((t) => {
    const its = inits.filter((i) => i.theme_id === t.id && !i.is_default && i.year === y);
    return (
      <section key={t.id} className="themecard">
        <div className="sectionhead"><h2 className="small">{t.title}</h2><span className="note"><span className="meta">{personName(ctx, t.owner_id)}</span></span></div>
        {!its.length
          ? <p className="meta">No {labels.initiative.many.toLowerCase()} for {period.label}.{ctx.canLead && !closed && <> <button className="xlink" onClick={() => onEdit('initiatives', { theme_id: t.id, year: y, title: '' })}>Add one</button></>}</p>
          : (
            <div className="tablewrap">
              <table className="mtable ptable">
                <thead><tr><th className="sticky">{labels.initiative.one}</th><th>Owner</th><th>Status</th><th>Done looks like</th>
                  {quarters.map((q, i) => <th key={q.start}>{q.short}{i === 0 ? ' →' : ''}</th>)}</tr></thead>
                <tbody>
                  {its.map((ini) => {
                    const cur = rocks.filter((r) => r.initiative_id === ini.id && r.quarter_start === quarters[0]?.start && !['carried', 'dropped'].includes(r.state));
                    const s = ini.state !== 'open'
                      ? { tone: 'muted', label: { done: 'Done', dropped: 'Dropped', carried: 'Carried forward' }[ini.state] }
                      : INIT_STATUS[initiativeStatus(cur)];
                    return (
                      <tr key={ini.id}>
                        <td className="sticky name"><button className="xlink strong" onClick={() => onEdit('initiatives', ini)}>{ini.title}</button>{ini.carried_from && <span className="meta"> · carried in</span>}</td>
                        <td>{personName(ctx, ini.owner_id)}</td>
                        <td><StatusChip tone={s.tone}>{s.label}</StatusChip></td>
                        <td className="s">{ini.done_means || <span className="gap">&mdash;</span>}</td>
                        {quarters.map((q) => (
                          <td key={q.start}>
                            {rocks.filter((r) => r.initiative_id === ini.id && r.quarter_start === q.start).map((r) => {
                              const [tone, label] = rockStatus(r);
                              return <button key={r.id} className={`rockchip tone-${tone}`} title={label} onClick={() => onOpen(r)}>{r.title}</button>;
                            })}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
      </section>
    );
  });
}

/* ------------------------------------------------------------ 3 years */

function ThreeYearView({ ctx, labels, period, themes, inits, data, onEdit }) {
  const years = parts(period, ctx.org).filter((p) => p.start <= todayISO());
  const closed = closureOf(data.closures, period);
  // A closed 3-year period shows each theme's success outcome as it read then.
  const said = new Map((closed?.snapshot?.themes ?? []).map((t) => [t.id, t]));
  return (
    <div className="tablewrap">
      <table className="mtable ptable">
        <thead><tr><th className="sticky">{labels.theme.one}</th><th>Owner</th><th>Success outcome (3-year)</th>
          {years.map((y, i) => <th key={y.start}>{y.label}{i === 0 ? ' →' : ''}</th>)}</tr></thead>
        <tbody>
          {themes.map((t) => (
            <tr key={t.id}>
              <td className="sticky name">{ctx.canLead && !closed ? <button className="xlink strong" onClick={() => onEdit('themes', t)}>{t.title}</button> : <b>{t.title}</b>}</td>
              <td>{personName(ctx, said.get(t.id)?.owner_id ?? t.owner_id)}</td>
              <td className="s">{(said.get(t.id)?.success_outcome ?? t.success_outcome) || <span className="gap">&mdash;</span>}</td>
              {years.map((y) => (
                <td key={y.start}>
                  {inits.filter((i) => i.theme_id === t.id && !i.is_default && i.year === Number(y.start.slice(0, 4))).map((i) => (
                    <div key={i.id} className={`initline ${i.state !== 'open' ? 'muted' : ''}`}>{i.title}{i.state !== 'open' ? ` (${i.state})` : ''}</div>
                  ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
