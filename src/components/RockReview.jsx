import React, { useEffect, useState } from 'react';
import { KIND_LABEL, CODES, INIT_STATUS, initiativeStatus, allComplete, todayISO, fmtWeek } from '../lib/periods.js';
import { versionName, versionWeeks, currentOf, fiscalOf, windowOf, EMPTY_DATA } from '../lib/versions.js';
import { reviewable, defaultPeriod, nextOf, ended, yearFirst, thenFor, perOwner, followThrough, howTo } from '../lib/reviews.js';
import { planAhead, saveItem, setItemWeek, listPulseRounds, getPulse } from '../lib/api.js';
import { itemPractice, recognitionPractice, sessionRitualId } from '../lib/gamify.js';
import { useSessionRun } from '../lib/sessionRun.js';
import { keepsKind, isOpen } from '../lib/itemCore.js';
import { fmtDay } from '../lib/dates.js';
import { CodeSelect, OwnerPick, FinalDialog, usePeriodData, OpenNext, MilesNext } from './PeriodBar.jsx';
import { ItemDialog, labelsFor, personName } from './items.jsx';
import { StrategyDialog } from './StrategyForms.jsx';
import { issueOn } from './PickIt.jsx';
import { ownerChoices } from './CloseOptions.jsx';
import { useToast } from './ui.jsx';
import './reviews.css';

const THEN = [['done', 'Done'], ['carry', 'Carry'], ['drop', 'Drop']];
const THEN_WORD = { done: 'Done', carry: 'Carried forward', drop: 'Dropped' };
const STATE_WORD = { done: 'Done', dropped: 'Dropped', cancelled: 'Dropped', carried: 'Carried forward' };
// An open rock or initiative is one a close still has to decide about.
const DECIDE = (state) => !['done', 'cancelled', 'dropped', 'solved', 'carried'].includes(state);

/**
 * The rock review (R12.0): look at each one and say what happens to it, close
 * the period, then plan the next. A Year tab does the same for initiatives,
 * when the ritual asks for it.
 */
export default function RockReview({ ctx, st }) {
  const asked = (st?.horizons?.length ? st.horizons : ['quarter']).filter((h) => h === 'quarter' || h === 'year');
  const horizons = asked.length ? asked : ['quarter'];
  const [tab, setTab] = useState(null);
  const kind = horizons.includes(tab) ? tab : horizons[0];
  const run = useSessionRun();
  const [data, reload, failed] = usePeriodData(ctx.org.id, { live: !!run?.running });
  const shared = { ctx, data, reload, run, hasYear: horizons.includes('year') };
  return (
    <div className="rv">
      {horizons.length > 1 && (
        <div className="tabs sub rv-tabs" role="group" aria-label="Horizon">
          {horizons.map((h) => <button key={h} type="button" className="tab" aria-pressed={h === kind} onClick={() => setTab(h)}>{KIND_LABEL[h]}</button>)}
        </div>
      )}
      {data === EMPTY_DATA
        ? (failed
          ? <p className="quiet">Couldn't load this. <button type="button" className="xlink" onClick={() => reload(true)}>Try again</button></p>
          : <p className="meta">Loading…</p>)
        : kind === 'year' ? <YearSteps {...shared} /> : <QuarterSteps {...shared} />}
    </div>
  );
}

function Step({ n, title, children }) {
  return (
    <section className="rv-step" aria-label={title}>
      <h4><span className="rv-num" aria-hidden="true">{n}</span>{title}</h4>
      {children}
    </section>
  );
}

function PeriodPick({ ctx, id, kind, list, v, onPick, children }) {
  return (
    <div className="rv-head">
      <label className="meta" htmlFor={id}>{KIND_LABEL[kind]}</label>
      <select id={id} className="field inline" value={v.id} onChange={(e) => onPick(e.target.value)}>
        {list.map((x) => (
          <option key={x.id} value={x.id}>
            {versionName(x, ctx.org, null, { withDate: false })}
            {x.status === 'closed' ? ` (closed ${fmtDay(x.ends_on)})` : ended(x, ctx.org, todayISO()) ? ' (ended, not closed)' : ' (under way)'}
          </option>
        ))}
      </select>
      {children}
    </div>
  );
}

/** The owner: a picker for whoever may change it, otherwise the whole name. */
function RockOwner({ ctx, rock, period, onChange }) {
  const canSet = (ctx.canLead || rock.owner_id === ctx.userId) && period.status !== 'closed';
  return canSet
    ? <OwnerPick ctx={ctx} id={rock.owner_id} canSet label={`Owner of ${rock.title}`} onChange={onChange} />
    : <span>{personName(ctx, rock.owner_id) || 'No owner'}</span>;
}

/** Done, Carry or Drop: what the close will do with it. */
function ThenPick({ value, label, onChange }) {
  return (
    <div className="seg small" role="group" aria-label={`${label}: at the close`}>
      {THEN.map(([k, t]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>{t}</button>)}
    </div>
  );
}

const Outcome = ({ word }) => (word ? <span className="statechip">{word}</span> : null);

const tally = (list) => ['carry', 'done', 'drop']
  .map((k) => [k, list.filter((x) => x === k).length]).filter(([, n]) => n)
  .map(([k, n]) => `${n} to ${k === 'done' ? 'close as done' : k}`).join(', ');

/* ------------------------------------------------------------ the quarter */

function QuarterSteps({ ctx, data, reload, run, hasYear }) {
  const toast = useToast();
  const labels = labelsFor(ctx.org);
  const rock = labels.rock.one.toLowerCase(), rocksWord = labels.rock.many.toLowerCase();
  const list = reviewable(data, 'rocks', 'quarter');
  const [pick, setPick] = useState(null);
  const [chosen, setChosen] = useState({});
  const [open, setOpen] = useState(null);
  const [closing, setClosing] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const v = list.find((x) => x.id === pick) ?? defaultPeriod(list, todayISO());
  if (!v) return <p className="quiet">No quarter to review yet.</p>;

  const current = v.status === 'current';
  const next = nextOf(data, v);
  const name = versionName(v, ctx.org, null, { withDate: false });
  const nextName = next ? versionName(next, ctx.org, null, { withDate: false }) : 'the next quarter';
  const themes = ctx.strategy?.themes ?? [];
  const themeAt = (id) => { const i = themes.findIndex((t) => t.id === id); return i < 0 ? themes.length : i; };
  const byTheme = (a, b) => themeAt(a.theme_id) - themeAt(b.theme_id) || String(a.title).localeCompare(String(b.title));
  const allRocks = (ctx.items ?? []).filter((i) => i.kind === 'rock' && !i.archived);
  const rocks = allRocks.filter((r) => r.version_id === v.id).sort(byTheme);
  const codeOf = (r) => v.final?.rocks?.[r.id]?.code ?? r.status_code ?? (r.state === 'done' ? 'C' : null);
  const thenOf = (r) => chosen[r.id] ?? thenFor({ code: codeOf(r), state: r.state });
  const counted = rocks.filter((r) => codeOf(r) !== 'D' && r.state !== 'dropped');
  const done = counted.filter((r) => codeOf(r) === 'C' || r.state === 'done');
  const dropped = rocks.length - counted.length;
  const undecided = current ? rocks.filter((r) => DECIDE(r.state)) : [];

  const w = windowOf(v, ctx.org);
  const follow = followThrough(ctx.items, w, todayISO());
  const teams = (ctx.teams ?? []).map((t) => {
    const xs = follow.due.filter((i) => i.team_id === t.id);
    return { t, n: xs.length, rate: follow.rateOf(xs) };
  }).filter((x) => x.n >= 3);

  const refresh = () => Promise.all([reload(), ctx.refreshItems()]);
  const weeks = current ? versionWeeks(v, ctx.org) : [];
  const setCode = async (r, code) => {
    // A new code is this week's; taking one off takes off the latest.
    const last = weeks.find((wk) => (data.weeks ?? []).some((x) => x.item_id === r.id && x.week_ending === wk));
    try { await setItemWeek(ctx.org.id, r.id, code ? weeks[0] : last ?? weeks[0], code || null); await refresh(); }
    catch (e) { toast(e.message); }
  };
  const setOwner = async (r, owner_id) => {
    try { await saveItem(ctx.org.id, { id: r.id, owner_id }); await ctx.refreshItems(); } catch (e) { toast(e.message); }
  };
  const raise = async (r) => {
    setBusyId(r.id);
    const owned = ownerChoices(ctx).some((p) => p.user_id === r.owner_id);
    const row = {
      kind: 'issue', issue_type: 'blocker', level: r.level ?? 'org', team_id: r.team_id ?? null, state: 'open',
      title: howTo('rock', r.title), owner_id: owned ? r.owner_id : ctx.userId,
      theme_id: r.theme_id ?? null, initiative_id: r.initiative_id ?? null, parent_id: r.id
    };
    try {
      if (run) await run.raise(row);
      else { await saveItem(ctx.org.id, row); await ctx.refreshItems(); }
      toast(`${labels.issue.one} raised: ${row.title}`);
    } catch (e) { toast(e.message); }
    setBusyId(null);
  };

  const openClose = async () => {
    const d = await reload();
    const fresh = d?.versions.find((x) => x.id === v.id);
    if (fresh?.status !== 'current') { toast(d ? `${name} is already closed.` : "Couldn't load this. Try again."); return; }
    await ctx.refreshItems();
    setClosing({ data: d, v: fresh });
  };

  const year = currentOf(data, 'rocks', 'year');
  const firstYear = current && yearFirst(v, year, ctx.org);
  const yearName = year ? versionName(year, ctx.org, null, { withDate: false }) : '';

  // Planning: the period after the one reviewed.
  const nextRocks = next ? allRocks.filter((r) => r.version_id === next.id && r.state !== 'dropped').sort(byTheme) : [];
  const nextWord = current ? 'next quarter' : 'this quarter';
  const draft = async () => {
    if (current) await planAhead(ctx.org.id, 'rocks', 'quarter');
    await reload();
    const facts = [
      `${done.length} of ${counted.length} ${rocksWord} complete${dropped ? `, ${dropped} dropped` : ''}`,
      follow.rate !== null ? `follow-through ${follow.rate}% of ${follow.due.length} commitments honored` : null
    ].filter(Boolean).join('; ');
    ctx.openMilesAsk(`We're reviewing ${name} in our rock review (${facts}). Draft ${nextWord}'s ${rocksWord} (3 to 7, each with one owner, due at that quarter's end, and what done means), as cards${current ? ' for the version planned ahead' : ''}. Carry forward what still matters from the ones not finished, and say why for each.`);
  };

  const closedCounts = () => {
    const out = rocks.map((r) => v.final?.rocks?.[r.id]?.disposition);
    const n = (k) => out.filter((x) => x === k).length;
    return out.some(Boolean) ? `${n('done')} done, ${n('carry')} carried forward, ${n('drop')} dropped.` : '';
  };

  return (
    <>
      <PeriodPick ctx={ctx} id="rv-rocks-q" kind="quarter" list={list} v={v} onPick={setPick} />
      <p className="rv-count">
        <span><b>{counted.length ? `${done.length} of ${counted.length}` : '—'}</b> {rocksWord} delivered</span>
        <span><b>{follow.rate !== null ? `${follow.rate}%` : '—'}</b> follow-through</span>
      </p>

      <Step n={1} title="Review">
        {!rocks.length && <p className="quiet">No {rocksWord} in {name}.</p>}
        <ul className="rv-list">
          {rocks.map((r) => {
            const code = codeOf(r);
            const canCode = current && weeks.length > 0 && r.state !== 'carried' && (ctx.canEdit || r.owner_id === ctx.userId || r.created_by === ctx.userId);
            // Once a rock has carried, its copy is the one still being worked.
            const live = allRocks.find((x) => x.carried_from === r.id) ?? r;
            const issue = keepsKind(ctx.org, 'issue') ? issueOn(ctx, 'rock', live) : null;
            const canRaise = keepsKind(ctx.org, 'issue') && !issue && live.level !== 'private' && isOpen(live);
            const theme = themes.find((t) => t.id === r.theme_id)?.title;
            return (
              <li key={r.id} className="rv-card">
                <div className="rv-cardhead">
                  <button type="button" className="xlink strong" onClick={() => setOpen(r)}>{r.title}</button>
                  {canCode
                    ? <CodeSelect code={r.status_code} onChange={(c) => setCode(r, c)} label={`${r.title}: code for week ending ${fmtWeek(weeks[0])}`} />
                    : <span className={`codecell ${code ? `c-${code}` : 'c-none'}`} title={code ? CODES[code].label : 'No code'}>{code ?? '·'}</span>}
                </div>
                <div className="rv-meta meta">
                  <RockOwner ctx={ctx} rock={r} period={v} onChange={(o) => setOwner(r, o)} />
                  <span>{code ? CODES[code].label : 'No code yet'}{theme ? ` · ${theme}` : ''}{r.carried_from ? ' · carried in' : ''}</span>
                </div>
                <div className="meta" style={{ marginTop: 4 }}>{r.done_means ? <>Done means: {r.done_means}</> : 'Done means: not written yet.'}</div>
                <div className="rv-actions">
                  {current && ctx.canLead && DECIDE(r.state)
                    ? <ThenPick value={thenOf(r)} label={r.title} onChange={(k) => setChosen((c) => ({ ...c, [r.id]: k }))} />
                    : <Outcome word={(!current && THEN_WORD[v.final?.rocks?.[r.id]?.disposition]) || STATE_WORD[r.state]} />}
                  {issue && <button type="button" className="xlink rowlink issue" onClick={() => setOpen(issue)}>{labels.issue.one}: {issue.title} ↗</button>}
                  {canRaise && (
                    <button type="button" className="xlink rowlink" disabled={busyId === live.id} onClick={() => raise(live)} aria-label={`Raise an ${labels.issue.one.toLowerCase()} on ${live.title}`}>
                      + Raise an {labels.issue.one.toLowerCase()}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Step>

      <Step n={2} title="Close the quarter">
        {current ? (
          <>
            {undecided.length > 0 && <p className="meta">{tally(undecided.map(thenOf))}.</p>}
            {firstYear && (
              <p className="rv-note meta">
                {yearName} ends with this quarter and is still open. Close the year first {hasYear ? '(Year tab)' : '(Annual rock review)'}, so
                carried {rocksWord} land on next year's {labels.initiative.many.toLowerCase()}.
              </p>
            )}
            {ctx.canLead
              ? <button type="button" className="btn" onClick={openClose}>Close {name}</button>
              : <p className="meta">A leader, champion or admin closes it.</p>}
          </>
        ) : <p className="meta">Closed {fmtDay(v.ends_on)}. {closedCounts()}</p>}
      </Step>

      <Step n={3} title="Plan the next">
        {!next && <OpenNext ctx={ctx} missing={['rocks']} onDone={reload} />}
        {next && (
          <>
            <p className="meta">{labels.rock.many} for {nextName}{next.status === 'ahead' ? ', planned ahead' : ''}.</p>
            {nextRocks.length > 0 && (
              <div className="rv-people" aria-label={`${labels.rock.many} per person`}>
                {perOwner(nextRocks).map((p) => <span key={p.owner_id ?? 'none'}>{personName(ctx, p.owner_id) || 'No owner'} {p.count}</span>)}
              </div>
            )}
            {!nextRocks.length && <p className="quiet">None yet.</p>}
            <ul className="rv-list">
              {nextRocks.map((r) => (
                <li key={r.id} className="rv-card">
                  <div className="rv-cardhead"><button type="button" className="xlink strong" onClick={() => setOpen(r)}>{r.title}</button></div>
                  <div className="rv-meta meta">
                    <RockOwner ctx={ctx} rock={r} period={next} onChange={(o) => setOwner(r, o)} />
                    {r.carried_from && <span>carried in</span>}
                    {r.done_means && <span>Done means: {r.done_means}</span>}
                  </div>
                </li>
              ))}
            </ul>
            {next.status !== 'closed' && (
              <div className="btnrow">
                <button type="button" className="capadd" onClick={() => setOpen({ seed: { kind: 'rock', level: 'org', version_id: next.id, due_on: fiscalOf(next, ctx.org).end } })}>+ {labels.rock.one}</button>
              </div>
            )}
          </>
        )}
        {ctx.canLead && (
          <MilesNext ctx={ctx} title={`${current ? 'Next' : 'This'} quarter's ${rocksWord}`} label={`Draft ${nextWord}'s ${rocksWord} with Miles`} onDraft={draft}
            about={`Miles drafts ${rock} cards from this review, to save or skip.`} />
        )}
      </Step>

      <div className="partlabel" style={{ marginTop: 22 }}>Follow-through</div>
      {follow.due.length ? (
        <p className="meta">{follow.honored} of {follow.due.length} {labels.commitment.many.toLowerCase()} honored: done by the date, moved in time, or cancelled in time.
          {teams.length ? ` By team: ${teams.map((x) => `${x.t.name} ${x.rate}%`).join(' · ')}.` : ''}</p>
      ) : <p className="quiet">No {labels.commitment.many.toLowerCase()} came due in {name}.</p>}
      <ValuesReview ctx={ctx} w={w} label={name} />

      {open && <ItemDialog ctx={ctx} item={open.seed ? null : open} seed={open.seed} strategy={ctx.strategy} items={ctx.items}
        onClose={() => setOpen(null)} onSaved={(saved) => { if (open.seed && saved?.id) run?.added(saved); ctx.refreshItems(); }} />}
      {closing && <FinalDialog ctx={ctx} mode="close" scope="rocks" version={closing.v} data={closing.data} picks={chosen} onClose={() => setClosing(null)}
        onDone={async () => { setPick(closing.v.id); setClosing(null); setChosen({}); await refresh(); }} />}
    </>
  );
}

/* ------------------------------------------------------------ the year */

function YearSteps({ ctx, data, reload }) {
  const labels = labelsFor(ctx.org);
  const inits = labels.initiative.many.toLowerCase(), rocksWord = labels.rock.many.toLowerCase();
  const list = reviewable(data, 'rocks', 'year');
  const [pick, setPick] = useState(null);
  const [chosen, setChosen] = useState({});
  const [editing, setEditing] = useState(null);
  const [closing, setClosing] = useState(null);
  const toast = useToast();
  const v = list.find((x) => x.id === pick) ?? defaultPeriod(list, todayISO());
  if (!v) return <p className="quiet">No year to review yet.</p>;

  const current = v.status === 'current';
  const next = nextOf(data, v);
  const name = versionName(v, ctx.org, null, { withDate: false });
  const nextName = next ? versionName(next, ctx.org, null, { withDate: false }) : 'next year';
  const themes = ctx.strategy?.themes ?? [];
  const themeAt = (id) => { const i = themes.findIndex((t) => t.id === id); return i < 0 ? themes.length : i; };
  const all = (ctx.strategy?.initiatives ?? []).filter((i) => !i.is_default && i.active !== false);
  const mine = all.filter((i) => i.version_id === v.id).sort((a, b) => themeAt(a.theme_id) - themeAt(b.theme_id));
  const quarter = currentOf(data, 'rocks', 'quarter');
  const rocksOf = (i) => (ctx.items ?? []).filter((r) => r.kind === 'rock' && !r.archived && r.initiative_id === i.id && r.version_id === quarter?.id && !['carried', 'dropped'].includes(r.state));
  const liveOf = (i) => rocksOf(i).filter((r) => r.status_code !== 'D');
  const statusOf = (i) => {
    if (!current) return v.final?.initiatives?.[i.id]?.status ?? null;
    if (i.state === 'done') return 'done';
    const s = initiativeStatus(rocksOf(i));
    return s === 'none' ? null : s;
  };
  const thenOf = (i) => chosen[i.id] ?? (allComplete(rocksOf(i)) ? 'done' : 'carry');
  const undecided = current ? mine.filter((i) => i.state === 'open') : [];
  const nextInits = next ? all.filter((i) => i.version_id === next.id) : [];
  const active = themes.filter((t) => t.active);
  const lead = ctx.canLead;

  const refresh = () => Promise.all([reload(), ctx.refreshItems()]);
  const openClose = async () => {
    const d = await reload();
    const fresh = d?.versions.find((x) => x.id === v.id);
    if (fresh?.status !== 'current') { toast(d ? `${name} is already closed.` : "Couldn't load this. Try again."); return; }
    await ctx.refreshItems();
    setClosing({ data: d, v: fresh });
  };

  return (
    <>
      <PeriodPick ctx={ctx} id="rv-rocks-y" kind="year" list={list} v={v} onPick={setPick} />

      <Step n={1} title="Review">
        {!mine.length && <p className="quiet">No {inits} in {name}.</p>}
        <ul className="rv-list">
          {mine.map((i) => {
            const s = statusOf(i);
            const rocks = liveOf(i);
            const theme = themes.find((t) => t.id === i.theme_id)?.title;
            return (
              <li key={i.id} className="rv-card">
                <div className="rv-cardhead">
                  {lead && v.status !== 'closed' ? <button type="button" className="xlink strong" onClick={() => setEditing(i)}>{i.title}</button> : <b>{i.title}</b>}
                  <span className={`statechip tone-${s ? INIT_STATUS[s].tone : 'muted'}`}>{s ? INIT_STATUS[s].label : 'No status'}</span>
                </div>
                <div className="rv-meta meta">
                  <span>{personName(ctx, i.owner_id) || 'No owner'}{theme ? ` · ${theme}` : ''}{i.carried_from ? ' · carried in' : ''}</span>
                  {current && <span>{rocks.length ? `${rocks.filter((r) => r.status_code === 'C' || r.state === 'done').length} of ${rocks.length} ${rocksWord} complete this quarter` : `No ${rocksWord} this quarter`}</span>}
                </div>
                <div className="meta" style={{ marginTop: 4 }}>{i.done_means ? <>Done looks like: {i.done_means}</> : 'Done looks like: not written yet.'}</div>
                <div className="rv-actions">
                  {current && lead && i.state === 'open'
                    ? <ThenPick value={thenOf(i)} label={i.title} onChange={(k) => setChosen((c) => ({ ...c, [i.id]: k }))} />
                    : <Outcome word={(!current && THEN_WORD[v.final?.initiatives?.[i.id]?.disposition]) || STATE_WORD[i.state]} />}
                </div>
              </li>
            );
          })}
        </ul>
      </Step>

      <Step n={2} title="Close the year">
        {current ? (
          <>
            {undecided.length > 0 && <p className="meta">{tally(undecided.map(thenOf))}.</p>}
            {yearFirst(quarter, v, ctx.org) && (
              <p className="rv-note meta">Close the year before the quarter, so carried {rocksWord} land on next year's {inits}.</p>
            )}
            {lead
              ? <button type="button" className="btn" onClick={openClose}>Close {name}</button>
              : <p className="meta">A leader, champion or admin closes it.</p>}
          </>
        ) : <p className="meta">Closed {fmtDay(v.ends_on)}.</p>}
      </Step>

      <Step n={3} title="Plan the next">
        {!next && <OpenNext ctx={ctx} kind="year" missing={['rocks']} onDone={reload} />}
        {next && (
          <>
            <p className="meta">{labels.initiative.many} for {nextName}{next.status === 'ahead' ? ', planned ahead' : ''}.</p>
            {!active.length && <p className="quiet">Add a {labels.theme.one.toLowerCase()} first: each {labels.initiative.one.toLowerCase()} sits under one.</p>}
            {active.map((t) => {
              const under = nextInits.filter((i) => i.theme_id === t.id);
              return (
                <div key={t.id} className="rv-group">
                  <div className="partlabel">{t.title}</div>
                  {under.length > 0 && (
                    <ul className="rv-list">
                      {under.map((i) => (
                        <li key={i.id} className="rv-card">
                          <div className="rv-cardhead">
                            {lead && next.status !== 'closed' ? <button type="button" className="xlink strong" onClick={() => setEditing(i)}>{i.title}</button> : <b>{i.title}</b>}
                          </div>
                          <div className="rv-meta meta">
                            <span>{personName(ctx, i.owner_id) || 'No owner'}{i.carried_from ? ' · carried in' : ''}</span>
                            {i.done_means && <span>Done looks like: {i.done_means}</span>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  {lead && next.status !== 'closed' && (
                    <button type="button" className="capadd" style={{ marginTop: 6 }} aria-label={`Add an ${labels.initiative.one.toLowerCase()} under ${t.title}`}
                      onClick={() => setEditing({ version_id: next.id, theme_id: t.id, title: '' })}>+ {labels.initiative.one}</button>
                  )}
                  {!lead && !under.length && <p className="meta">None yet.</p>}
                </div>
              );
            })}
          </>
        )}
      </Step>

      {editing && <StrategyDialog ctx={ctx} labels={labels} table="initiatives" row={editing} onClose={() => setEditing(null)} onSaved={() => ctx.refreshItems()} />}
      {closing && <FinalDialog ctx={ctx} mode="close" scope="rocks" version={closing.v} data={closing.data} picks={chosen} onClose={() => setClosing(null)}
        onDone={async () => { setPick(closing.v.id); setClosing(null); setChosen({}); await refresh(); }} />}
    </>
  );
}

/* ------------------------------------------------------------ values */

const inWindow = (at, w) => { const d = String(at ?? '').slice(0, 10); return !!d && d >= w.start && d <= w.end; };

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
