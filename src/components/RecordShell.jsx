import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Icon } from './icons.jsx';

const MeasureDialog = lazy(() => import('./StrategyForms.jsx').then((m) => ({ default: m.MeasureDialog })));
const StrategyDialog = lazy(() => import('./StrategyForms.jsx').then((m) => ({ default: m.StrategyDialog })));
import { getRecord, recordsTied, setFollow, askMiles, addComment, addProposal, listPeriodData } from '../lib/api.js';
import { zone, ZONES } from '../lib/periods.js';
import { currentOf, latestIn } from '../lib/versions.js';
import { Rich } from './RichText.jsx';
import { Tag, Avatar, findPerson, ItemHead, BNum, useToast, MoreMenu, copyLink, Box, Loading, Grow } from './ui.jsx';
import { labelsFor, personName, LinkedItems } from './items.jsx';
import { keepsKind } from '../lib/itemCore.js';
import { Activity, SocialBar, STATUS, canProposeOn } from './Activity.jsx';
import Section from './Section.jsx';
import { Proposals } from './Proposals.jsx';
import { runWays } from '../lib/socialActions.js';
import { RoundMenu } from './Round.jsx';
import { fmtDay } from '../lib/dates.js';
import { setOnScreen } from '../lib/sessionScope.js';
import { MilesAsk } from './MilesAskButton.jsx';

/**
 * One layout for every record (R10.6). Items, runs, stories, recognition and
 * awards share the same shell; only the body differs:
 *
 *   Header   kind, title, status, date
 *   People   By (author, owner, giver) and For (recipient, team, who was there)
 *   Ties     values, behaviors, theme, rock, team: each opens everything tied to it
 *   Body     the kind's own content
 *   Related  what led to it and what came from it
 *   Activity one feed: comments, replies and history (who changed what, and
 *            through which channel), composer on top; reactions and Follow above
 *   Ask Miles with this record in context
 *
 * The shared parts come from one get_record(kind, id), the same shape the
 * MCP server returns.
 */

export const KIND = { team: 'Team', item: 'Item', iteration: 'Session', story: 'Story', recognition: 'Recognition', award: 'Award', behavior: 'Behavior', ritual: 'Ritual', theme: 'Theme', measure: 'Measure', system: 'System', rhythm: 'Rhythm', value: 'Value' };
const ROLE = { owner: 'Owner', facilitator: 'Facilitator', added: 'Added by', ran: 'Run by', wrote: 'By', recognized: 'By', gave: 'Given by', asked: 'Asked by', there: 'There', awarded: 'For' };

/** Miles's suggested questions, by kind. */
const ASKS = {
  item: (r) => [`What's blocking "${r.title}"?`, `Who should decide "${r.title}"?`],
  iteration: () => ['Draft the recap of this session.', 'What should we follow up on from this session?'],
  recognition: () => ['Turn this recognition into a story.', 'Which value does this show?'],
  award: () => ['Help me write the citation for this award.'],
  story: () => ['Which behavior does this story show?', 'Who else should hear this story?'],
  ritual: (r) => [`How could "${r.title}" run better?`, 'What do we usually skip in this ritual?'],
  behavior: (r) => [`How could "${r.title}" be clearer?`, 'Where have we seen this in action?'],
  theme: (r) => [`Are we on track with "${r.title}"?`, 'Which rocks and measures carry this theme?'],
  measure: (r) => [`Why is "${r.title}" moving the way it is?`, 'What would move this measure?']
};

/** The record's shared parts, loaded once; reload after any change. */
export function useSharedRecord(kind, id, initial) {
  const [rec, setRec] = useState(initial);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    getRecord(kind, id).then((r) => { if (live) setRec(r); }).catch(() => { if (live) setRec(null); });
    return () => { live = false; };
  }, [kind, id, n]);
  // Something elsewhere on the page changed it, such as asking for proposals.
  useEffect(() => {
    const on = (e) => { if (e.detail?.id === id) setN((x) => x + 1); };
    window.addEventListener('cp-record-changed', on);
    return () => window.removeEventListener('cp-record-changed', on);
  }, [id]);
  // Miles starts from the record on screen.
  useEffect(() => (id ? setOnScreen({ record: { kind, id } }) : undefined), [kind, id]);
  return [rec, () => setN((x) => x + 1)];
}

/** Open any record from its label: items in their dialog, the rest as pages. */
function openLabel(ctx, l) {
  if (l.kind === 'item') window.dispatchEvent(new CustomEvent('cp-item', { detail: { id: l.id } }));
  else ctx.openRecord(l.kind, l.id);
}

/** The page shell around a record. `body` is the kind's own content. */
export function RecordShell({ ctx, kind, id, title, marker, pills = null, actions = null, date = null, children, people = true, extraRelated = null, sections = null, detail = null, lead = null, initial }) {
  const [rec, reload] = useSharedRecord(kind, id, initial);
  return (
    <article className="record recordshell">
      <ItemHead back={ctx.back} backLabel={ctx.backLabel} marker={marker ?? KIND[kind]}
        title={title ?? rec?.title ?? ''}
        pills={<>
          {(date ?? rec?.date) && <Tag type="plain">{fmtDay(date ?? rec.date)}</Tag>}
          <StatusChip rec={rec} kind={kind} />
          {pills}
        </>}
        actions={actions} />
      <div className="shellbody recorddesc">{children}</div>
      {rec && <Proposals ctx={ctx} rec={rec} reload={reload} />}
      {rec && <SocialBar ctx={ctx} rec={rec} reload={reload} canPropose={canProposeOn(ctx, rec)} />}
      <div className="threadcols">
        <div className="threadmain">
          {lead}
          {rec && <Activity ctx={ctx} rec={rec} reload={reload} canPropose={canProposeOn(ctx, rec)} />}
          {sections}
        </div>
        {rec && (
          <RecordSide ctx={ctx} rec={rec} reload={reload} extraRelated={extraRelated}
            details={(people || detail || (rec.ties ?? []).length > 0) && (
              <Box title="Details">{people && <People ctx={ctx} rec={rec} />}<Ties ctx={ctx} rec={rec} />{detail}</Box>
            )} />
        )}
      </div>
    </article>
  );
}

function StatusChip({ rec, kind }) {
  if (!rec) return null;
  return (
    <>
      {rec.draft && <Tag type="warn">{kind === 'behavior' ? 'Not published yet' : 'Draft'}</Tag>}
      {rec.archived && <Tag type="warn">Archived</Tag>}
      {['live', 'open', 'missed', 'decided'].includes(rec.status) && kind !== 'item' && <Tag type={rec.status === 'live' ? 'live' : 'plain'}>{rec.status === 'open' ? 'Open for input' : STATUS[rec.status]}</Tag>}
    </>
  );
}

/**
 * A Practice record's page in the item layout (R10.11): its header, what it
 * is, Proposals, the social bar, then the kind's own lists and Activity, with
 * Details, Tied to, Miles, Related and Following in the sidebar.
 */
export function PracticeFrame({ ctx, kind, id, head, desc = null, details = null, extraRelated = null, banner = null, before = null, children = null, after = null, initial }) {
  const [rec, reload] = useSharedRecord(kind, id, initial);
  return (
    <article className="record recordshell">
      {typeof head === 'function' ? head(rec, reload) : head}
      {desc && <div className="shellbody recorddesc">{desc}</div>}
      {rec && <Proposals ctx={ctx} rec={rec} reload={reload} />}
      {rec && banner?.(rec, reload)}
      {rec && <SocialBar ctx={ctx} rec={rec} reload={reload} sub={kind} run={runWays(ctx, kind, id)} canPropose={canProposeOn(ctx, rec)} />}
      <div className="threadcols">
        <div className="threadmain">
          {before}
          {rec && <Activity ctx={ctx} rec={rec} reload={reload} canPropose={canProposeOn(ctx, rec)} />}
          {typeof children === 'function' ? children(rec, reload) : children}
          {after}
        </div>
        {rec ? <RecordSide ctx={ctx} rec={rec} reload={reload} details={details} extraRelated={extraRelated} />
          : <aside className="threadside">{details}</aside>}
      </div>
    </article>
  );
}

/** A sidebar box of label and value rows. */
export function SideBox({ title, rows }) {
  const list = (rows ?? []).filter(Boolean);
  if (!list.length) return null;
  return (
    <Box title={title}>
      <div className="threadkv">{list.map(([k, v]) => <React.Fragment key={k}><span className="meta">{k}</span><span>{v}</span></React.Fragment>)}</div>
    </Box>
  );
}

/** A sidebar box of what a record is tied to, as pills: the same on every page. */
export function TiedBox({ links }) {
  const list = (links ?? []).filter(Boolean);
  if (!list.length) return null;
  return (
    <Box title="Tied to">
      <div className="tagrow">{list.map((l) => (
        <Tag key={`${l.word}-${l.id ?? l.name}`} type={PILL[l.kind ?? String(l.word).toLowerCase()] ?? 'plain'} title={l.open ? `Open the ${String(l.word).toLowerCase()}` : l.word} onClick={l.open}>{l.name}</Tag>
      ))}</div>
    </Box>
  );
}

/** By and For, the same on every kind. */
function People({ ctx, rec }) {
  const person = (p) => (
    <span key={`${p.role}-${p.id ?? p.name}`} className="shellperson">
      <Avatar person={findPerson(ctx.people, { id: p.id, name: p.name })} name={p.name ?? personName(ctx, p.id)} size={20} />
      {p.name ?? personName(ctx, p.id) ?? 'Someone'}
    </span>
  );
  const fors = rec.for ?? [];
  const there = fors.filter((p) => p.role === 'there');
  const others = fors.filter((p) => p.role !== 'there');
  const groups = [
    ...(rec.by ?? []).reduce((acc, p) => { const k = ROLE[p.role] ?? 'By'; (acc.find((g) => g[0] === k) ?? acc[acc.push([k, []]) - 1])[1].push(p); return acc; }, []),
    others.length ? ['For', others] : null,
    there.length ? [`Who was there (${there.length})`, there] : null
  ].filter(Boolean);
  if (!groups.length) return null;
  return (
    <div className="shellpeople">
      {groups.map(([label, ps]) => (
        <span key={label} className="shellgroup">
          <span className="shelllabel">{label}</span>
          {ps.map((p) => (p.kind && p.kind !== 'person' ? <Tag key={p.id} type={p.kind === 'team' ? 'team' : 'plain'} onClick={p.kind === 'team' ? () => ctx.openTied?.({ kind: 'team', id: p.id, name: p.name }) : undefined}>{p.name}</Tag> : person(p)))}
        </span>
      ))}
    </div>
  );
}

const PILL = { value: 'value', category: 'category', behavior: 'behavior', theme: 'theme', initiative: 'theme', rock: 'rock', measure: 'measure', system: 'system', ritual: 'ritual', rhythm: 'ritual', team: 'team' };
const TIE_TYPE = { value: 'value', behavior: 'behavior', theme: 'theme', team: 'team', rock: 'rock', measure: 'measure', purpose: 'theme', vision: 'theme' };

/** Values, behaviors, theme, rock, measure, team: each chip opens what else is tied to it. */
export function Ties({ ctx, rec, only = null }) {
  const ties = (rec.ties ?? []).filter((t) => !only || only.includes(t.kind));
  if (!ties.length) return null;
  return (
    <div className="tagrow shellties" aria-label="Tied to">
      {ties.map((t) => (
        <Tag key={`${t.kind}-${t.id}`} type={TIE_TYPE[t.kind] ?? 'plain'} title={`Everything tied to ${t.name}`}
          onClick={t.kind === 'purpose' || t.kind === 'vision' ? undefined : () => ctx.openTied?.(t)}>
          {t.kind === 'behavior' && t.number != null ? <><BNum n={t.number} /> {t.name}</> : t.name}
        </Tag>
      ))}
    </div>
  );
}

/** Related, Activity and Ask Miles: below every record's body, page or dialog. */
export function RecordParts({ ctx, rec, reload, extraRelated = null, onItemChanged = null, onGone = null, onChosen = null }) {
  return (
    <>
      <Proposals ctx={ctx} rec={rec} reload={reload} onChosen={onChosen} />
      <Related ctx={ctx} rec={rec} extra={extraRelated} />
      <Activity ctx={ctx} rec={rec} reload={reload} onItemChanged={onItemChanged} onGone={onGone} canPropose={canProposeOn(ctx, rec)} />
      <AskMiles ctx={ctx} rec={rec} />
    </>
  );
}

function Label({ ctx, l }) {
  const labels = labelsFor(ctx.org);
  const what = l.kind === 'item' ? labels[l.sub]?.one ?? 'Item' : KIND[l.kind];
  return (
    <button type="button" className="shellrel" onClick={() => openLabel(ctx, l)}>
      <span className={`kindtag k-${l.kind === 'item' ? l.sub : l.kind}`}>{what}</span>
      <span className="t">{l.title || (l.for ? `for ${l.for}` : KIND[l.kind])}</span>
      <span className="meta">{[l.for && l.kind !== 'recognition' ? l.for : null, l.state && !['open', 'closed'].includes(l.state) ? STATUS[l.state] ?? l.state : null, fmtDay(l.date)].filter(Boolean).join(' · ')}</span>
    </button>
  );
}

/** The right-hand column: Details (the kind's own), Miles, Related and who is following. */
export function RecordSide({ ctx, rec, reload, details = null, extraRelated = null, milesExtra = null, skip = [] }) {
  return (
    <aside className="threadside">
      {details}
      <AskMiles ctx={ctx} rec={rec} extra={milesExtra} />
      <Related ctx={ctx} rec={rec} extra={extraRelated} skip={skip} box />
      <Following ctx={ctx} rec={rec} reload={reload} />
    </aside>
  );
}

/** Who follows this record, and how they hear. */
function Following({ ctx, rec, reload }) {
  const toast = useToast();
  const who = rec.followers ?? [];
  async function toggle() {
    try { await setFollow(rec.kind, rec.id, !rec.following); reload(); } catch (e) { toast(e.message); }
  }
  return (
    <Box title={<>Following <span className="meta">{who.length}</span></>}>
      {who.length > 0 && (
        <div className="threadavatars">
          {who.map((w) => <Avatar key={w.user_id ?? w.name} person={findPerson(ctx.people, { id: w.user_id, name: w.name })} name={w.name} size={26} />)}
        </div>
      )}
      <p className="meta">Mentions and replies reach your Inbox at once; everything else comes in one daily email.</p>
      <button type="button" className="btn ghost small" aria-pressed={!!rec.following} onClick={toggle}>{rec.following ? 'Stop following' : 'Follow'}</button>
    </Box>
  );
}

function Related({ ctx, rec, extra, box = false, skip = [] }) {
  // What Details already shows (the item it is under) is not repeated here.
  const from = (rec.led_from ?? []).filter((l) => !skip.includes(l.id));
  const to = (rec.led_to ?? []).filter((l) => !skip.includes(l.id));
  if (!from.length && !to.length && !extra) return null;
  const body = (
    <>
      {from.length > 0 && <><div className="shelllabel">Led to it</div><div className="shellrels">{from.map((l) => <Label key={l.id} ctx={ctx} l={l} />)}</div></>}
      {to.length > 0 && <><div className="shelllabel">Came from it</div><div className="shellrels">{to.map((l) => <Label key={l.id} ctx={ctx} l={l} />)}</div></>}
      {extra}
    </>
  );
  return box ? <Box as="section" title="Related">{body}</Box> : <section className="shellpart"><h4 className="recaphead">Related</h4>{body}</section>;
}

/**
 * Up to three questions that fit the record as it stands (R10.8): picked by
 * rules from its state, so they show at once, with no call to Miles.
 */
function suggestAsks(ctx, rec) {
  const it = rec.kind === 'item' ? (ctx.items ?? []).find((x) => x.id === rec.id) : null;
  const open = (rec.proposals ?? []).filter((p) => p.state === 'open');
  const t = String(rec.title ?? '').slice(0, 60);
  const out = [];
  if (rec.kind === 'item' && it) {
    const late = it.due_on && it.due_on < new Date().toISOString().slice(0, 10);
    const old = (Date.now() - new Date(it.created_at).getTime()) / 864e5 > 14;
    if (it.kind === 'decision') out.push('Who needs to hear this decision, and how?', 'What could make us revisit this?');
    else if (it.kind === 'commitment') out.push('Break this into first steps.', late ? 'What would get this back on track?' : 'What could get in the way?');
    else if (it.state === 'solved') out.push('Draft the commitment and who tells whom.');
    else {
      if (rec.round) out.push('Summarize where people lean so far.', "Who hasn't weighed in yet?");
      if (!open.length) out.push(`Draft three options for "${t}".`);
      if (open.length >= 2) out.push('Compare the top two proposals.');
      if (late || old) out.push("What's blocking this?");
      if (!rec.round && open.length === 1) out.push('What are the risks in the proposal?');
    }
  } else if (rec.kind === 'behavior') {
    if (!(rec.seen ?? []).length) out.push(`Find stories that show "${t}".`);
    if (open.length) out.push('Compare the open proposals.');
    out.push('Suggest a clearer wording.', 'Why might this score low on the survey?');
  } else {
    out.push(...(ASKS[rec.kind] ?? (() => []))(rec));
  }
  return [...new Set(out)].slice(0, 3);
}

/** Miles in the sidebar: an ask box, suggestions for this record, and the answer in place. */
function AskMiles({ ctx, rec, extra = null }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [ans, setAns] = useState(null); // { q, text, thread }
  if (!ctx.openMilesAsk) return null;
  const asks = suggestAsks(ctx, rec);
  const word = KIND[rec.kind]?.toLowerCase() ?? 'record';
  async function ask(question) {
    const message = String(question ?? q).trim();
    if (!message || busy) return;
    setBusy(true); setAns(null);
    setOnScreen({ record: { kind: rec.kind, id: rec.id } });
    try {
      const r = await askMiles({ thread_id: null, message: `About this ${word}, "${String(rec.title ?? '').slice(0, 80)}": ${message}`, page: { view: 'record', record: { kind: rec.kind, id: rec.id } }, org_id: ctx.org.id });
      setAns({ q: message, text: r?.message?.content ?? '', thread: r?.thread_id ?? null });
      setQ('');
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }
  async function post(asProposal) {
    try {
      if (asProposal) await addProposal(ctx.org.id, rec.kind, rec.id, ans.text, rec.kind === 'item' ? 'solution' : 'change');
      else await addComment(ctx.org.id, rec.kind, rec.id, ans.text);
      toast(asProposal ? 'Proposed.' : 'Posted.');
      setAns(null);
      window.dispatchEvent(new CustomEvent('cp-thread', { detail: { kind: rec.kind, id: rec.id, action: 'reload' } }));
      ctx.refreshCounts?.();
    } catch (e) { toast(e.message); }
  }
  return (
    <Box as="section" className="shellmiles" title={<><img className="milesmini" src="/miles.webp" alt="" /> Miles</>}>
      {extra && <div className="threadmilesx">{extra}</div>}
      <form className="milesask" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <Grow oneLine className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Ask about this ${word}`} aria-label={`Ask Miles about this ${word}`} disabled={busy} />
        <MilesAsk type="submit" label={busy ? '…' : 'Ask'} disabled={busy || !q.trim()} />
      </form>
      {!ans && !busy && asks.length > 0 && (
        <div className="milessuggest">{asks.map((x) => <button key={x} type="button" className="pill" onClick={() => ask(x)}>{x}</button>)}</div>
      )}
      {busy && <p className="meta">Miles is thinking…</p>}
      {ans && (
        <div className="milesanswer">
          <div className="meta"><b>You asked:</b> {ans.q}</div>
          <Rich text={ans.text} />
          <div className="btnrow">
            <button type="button" className="btn ghost small" onClick={() => post(false)}>Post as comment</button>
            {canProposeOn(ctx, rec) && <button type="button" className="btn ghost small" onClick={() => post(true)}>Post as proposal</button>}
            <MilesAsk label="Continue in Miles" onClick={() => ctx.openMilesThread ? ctx.openMilesThread(ans.thread) : ctx.openMilesAsk('')} />
          </div>
        </div>
      )}
    </Box>
  );
}

/** Everything tied to one behavior, value, theme, team, rock or measure: what a tie chip opens. */
export function TiedPage({ ctx, tie }) {
  // Themes and measures are records of their own (R10.8): the same social parts as any page.
  const own = tie.kind === 'theme' || tie.kind === 'measure';
  const [rec, reload] = useSharedRecord(own ? tie.kind : null, own ? tie.id : null);
  const [rows, setRows] = useState(null);
  const [kind, setKind] = useState('all');
  const [editing, setEditing] = useState(false);
  useEffect(() => { recordsTied(tie.kind, tie.id).then(setRows).catch(() => setRows([])); }, [tie.kind, tie.id]);
  // A measure's zone this quarter, as on the Measures tab.
  const [zoneNow, setZoneNow] = useState(null);
  const [saved, setSaved] = useState(0);   // Miles saved a number or bands (R11.32)
  useEffect(() => { const f = () => setSaved((n) => n + 1); window.addEventListener('cp:periods-changed', f); return () => window.removeEventListener('cp:periods-changed', f); }, []);
  useEffect(() => {
    if (tie.kind !== 'measure') return;
    const m = (ctx.measures ?? []).find((x) => x.id === tie.id);
    if (!m) return;
    listPeriodData(ctx.org.id).then((data) => {
      const mv = currentOf(data, 'measures', 'quarter');
      const g = (data.goals ?? []).find((x) => x.measure_id === m.id && x.version_id === mv?.id);
      const v = latestIn(mv, m.id, (data.values ?? []).filter((x) => x.measure_id === m.id), ctx.org);
      setZoneNow(g && v ? zone(v.value, g, m.direction) : null);
    }).catch(() => {});
  }, [tie.kind, tie.id, saved]);
  const kinds = [...new Set((rows ?? []).map((r) => r.kind))];
  const shown = (rows ?? []).filter((r) => kind === 'all' || r.kind === kind);
  const word = { value: 'Value', behavior: ctx.term?.one ? ctx.term.one[0].toUpperCase() + ctx.term.one.slice(1) : 'Behavior', theme: 'Theme', team: 'Team', rock: labelsFor(ctx.org).rock?.one ?? 'Rock', measure: labelsFor(ctx.org).measure?.one ?? 'Measure' }[tie.kind] ?? 'Tied to';
  const open = tie.kind === 'behavior' ? () => ctx.openBehavior(tie.id) : tie.kind === 'value' && (ctx.values ?? []).some((v) => v.id === tie.id) ? () => ctx.openRecord('value', tie.id) : tie.kind === 'team' && ctx.openTeam ? () => ctx.openTeam(tie.id) : tie.kind === 'rock' ? () => openLabel(ctx, { kind: 'item', id: tie.id }) : null;
  const list = rows === null ? <Loading page /> : !rows.length ? <div className="empty">Nothing is tied to it yet. Stories, items, and sessions show here once they name it.</div> : (
    <>
      <div className="tagrow" style={{ margin: '8px 0 12px' }}>
        <button type="button" className="pill" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>All ({rows.length})</button>
        {kinds.map((k) => <button key={k} type="button" className="pill" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND[k]} ({rows.filter((r) => r.kind === k).length})</button>)}
      </div>
      <div className="shellrels">{shown.map((l) => <Label key={`${l.kind}-${l.id}`} ctx={ctx} l={l} />)}</div>
    </>
  );
  if (own) {
    const m = tie.kind === 'measure' ? (ctx.measures ?? []).find((x) => x.id === tie.id) : null;
    const L = labelsFor(ctx.org);
    const theme = m?.theme_id ? (ctx.strategy?.themes ?? []).find((s) => s.id === m.theme_id) : null;
    const kv = (k, v) => <React.Fragment key={k}><span className="meta">{k}</span><span>{v}</span></React.Fragment>;
    const t = tie.kind === 'theme' ? (ctx.strategy?.themes ?? []).find((x) => x.id === tie.id) : null;
    // The sidebar: who owns it, then what it is tied to, the same boxes as an item's page.
    const details = (
      <>
        <Box title="Details">
          <div className="threadkv">{[
            (m || t) && kv('Owner', personName(ctx, (m ?? t).owner_id) || 'None'),
            m && kv('Status', m.active === false ? 'Archived' : 'Active')
          ].filter(Boolean)}</div>
          {!m && <People ctx={ctx} rec={rec} />}
        </Box>
        <TiedBox links={[theme && { kind: 'theme', word: L.theme?.one ?? 'Theme', id: theme.id, name: theme.title, open: () => ctx.openTied({ kind: 'theme', id: theme.id, name: theme.title }) }]} />
      </>
    );
    const zoneTag = zoneNow && ZONES[zoneNow] && <span className={`statechip tone-${ZONES[zoneNow].tone}`}>{ZONES[zoneNow].label}</span>;
    const desc = m ? (
      <>
        {m.note && <p><b>How it is counted:</b> {m.note}</p>}
        <p className="meta">{[m.unit && `Unit: ${m.unit}`, `${m.direction === 'down' ? 'Lower' : 'Higher'} is better`, `Sums by ${({ avg: 'average', sum: 'sum', last: 'last value' }[m.rollup] ?? 'last value')}`].filter(Boolean).join(' · ')}</p>
      </>
    ) : (
      <>
        {(rec?.body || t?.description) && <p>{rec?.body || t.description}</p>}
        {t?.success_outcome && <p><b>3-year outcome:</b> {t.success_outcome}</p>}
      </>
    );
    return (
      <article className="record recordshell">
        <ItemHead back={ctx.back} backLabel={ctx.backLabel} marker={String(ctx.backLabel).includes('›') ? null : word} title={m?.name ?? t?.title ?? tie.name ?? rec?.title ?? ''}
          pills={<>{rec && <StatusChip rec={rec} kind={tie.kind} />}{zoneTag}{theme && <Tag type="plain">{theme.title}</Tag>}</>}
          actions={<>
            {(m ? ctx.canEdit : t && ctx.canLead) && <button type="button" className="btn ghost small" onClick={() => setEditing(true)}><Icon name="pencil" size={14} /> Edit</button>}
            {rec?.round && <RoundMenu ctx={ctx} rec={rec} reload={reload} onWrite={null} />}
            {rec && !rec.round && canProposeOn(ctx, rec) && (
              <button type="button" className="btn ghost small" title="Ask people to propose, support, or comment by a date"
                onClick={() => window.dispatchEvent(new CustomEvent('cp-propose-open', { detail: { kind: tie.kind, id: tie.id } }))}>
                Ask for proposals
              </button>
            )}
            <MoreMenu items={[{ label: 'Copy link', onClick: () => copyLink(`${window.location.origin}/tied/${tie.kind}/${tie.id}`) }]} />
          </>} />
        <div className="shellbody recorddesc">{desc}</div>
        {rec && <Proposals ctx={ctx} rec={rec} reload={reload} onChosen={() => { ctx.refreshItems?.(); reload(); }} />}
        {rec && <SocialBar ctx={ctx} rec={rec} reload={reload} sub={tie.kind} canPropose={canProposeOn(ctx, rec)} />}
        <div className="threadcols">
          <div className="threadmain">
            {rec && <Activity ctx={ctx} rec={rec} reload={reload} canPropose={canProposeOn(ctx, rec)} />}
            {m && <LinkedItems ctx={ctx} to={{ measure: m.id }} show={[keepsKind(ctx.org, 'issue') ? 'issue' : 'commitment']} />}
            <Section k="tied" title="Tied to it" id={`tied-${rec?.id ?? tie.id}`}>{list}</Section>
          </div>
          {rec && <RecordSide ctx={ctx} rec={rec} reload={reload} details={details} />}
        </div>
        {editing && t && (
          <Suspense fallback={null}>
            <StrategyDialog ctx={ctx} labels={L} table="themes" row={t}
              onClose={() => setEditing(false)} onSaved={() => { ctx.refreshItems?.(); reload(); }} />
          </Suspense>
        )}
        {editing && m && (
          <Suspense fallback={null}>
            <MeasureDialog ctx={ctx} labels={L} strategy={ctx.strategy} measure={m} canEdit={ctx.canEdit}
              onClose={() => setEditing(false)} onSaved={() => { ctx.refreshItems?.(); reload(); }} />
          </Suspense>
        )}
      </article>
    );
  }
  return (
    <article className="record recordshell">
      <ItemHead back={ctx.back} backLabel={ctx.backLabel} marker={`Tied to this ${word.toLowerCase()}`} title={tie.name}
        actions={open && <button className="btn ghost small" onClick={open}>Open the {word.toLowerCase()}</button>} />
      {list}
    </article>
  );
}
