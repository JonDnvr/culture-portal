import React, { useEffect, useState } from 'react';
import { getRecord, recordsTied, addComment, editComment, deleteComment } from '../lib/api.js';
import { Tag, Avatar, findPerson, ItemHead, BNum, useToast } from './ui.jsx';
import { HistoryLine, labelsFor, personName } from './items.jsx';
import { fmtDay, fmtDayTime } from '../lib/dates.js';
import { setOnScreen } from '../lib/sessionScope.js';

/**
 * One layout for every record (R10.6). Items, runs, stories, recognition and
 * awards share the same shell; only the body differs:
 *
 *   Header   kind, title, status, date
 *   People   By (author, owner, giver) and For (recipient, team, who was there)
 *   Ties     values, behaviors, theme, rock, team: each opens everything tied to it
 *   Body     the kind's own content
 *   Related  what led to it and what came from it
 *   Comments one thread, answerable by email reply
 *   History  who changed what, and through which channel
 *   Ask Miles with this record in context
 *
 * The shared parts come from one get_record(kind, id), the same shape the
 * MCP server returns.
 */

export const KIND = { item: 'Item', iteration: 'Session', story: 'Story', recognition: 'Recognition', award: 'Value award' };
const VIA = { portal: 'on the web', email: 'by email', coach: 'with Miles', slack: 'in Slack', mcp: 'through MCP' };
export const viaWord = (v) => VIA[v] ?? (v ? `via ${v}` : '');
const ROLE = { owner: 'Owner', added: 'Added by', ran: 'Run by', wrote: 'By', recognized: 'By', gave: 'Given by', asked: 'Asked by', there: 'There', awarded: 'For' };

/** Miles's suggested questions, by kind. */
const ASKS = {
  item: (r) => [`What's blocking "${r.title}"?`, `Who should decide "${r.title}"?`],
  iteration: () => ['Draft the recap of this session.', 'What should we follow up on from this session?'],
  recognition: () => ['Turn this recognition into a story.', 'Which value does this show?'],
  award: () => ['Help me write the citation for this award.'],
  story: () => ['Which behavior does this story show?', 'Who else should hear this story?']
};

/** The record's shared parts, loaded once; reload after any change. */
export function useSharedRecord(kind, id) {
  const [rec, setRec] = useState(undefined);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    getRecord(kind, id).then((r) => { if (live) setRec(r); }).catch(() => { if (live) setRec(null); });
    return () => { live = false; };
  }, [kind, id, n]);
  // Miles starts from the record on screen.
  useEffect(() => (id ? setOnScreen({ record: { kind, id } }) : undefined), [kind, id]);
  return [rec, () => setN((x) => x + 1)];
}

/** Open any record from its label: items in their dialog, the rest as pages. */
export function openLabel(ctx, l) {
  if (l.kind === 'item') window.dispatchEvent(new CustomEvent('cp-item', { detail: { id: l.id } }));
  else ctx.openRecord(l.kind, l.id);
}

/** The page shell around a record. `body` is the kind's own content. */
export function RecordShell({ ctx, kind, id, title, marker, pills = null, actions = null, date = null, children, people = true, extraRelated = null }) {
  const [rec, reload] = useSharedRecord(kind, id);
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
      {rec && people && <People ctx={ctx} rec={rec} />}
      {rec && <Ties ctx={ctx} rec={rec} />}
      <div className="shellbody">{children}</div>
      {rec && <RecordParts ctx={ctx} rec={rec} reload={reload} extraRelated={extraRelated} />}
    </article>
  );
}

const STATUS = { open: 'Open', done: 'Done', solved: 'Solved', dropped: 'Dropped', cancelled: 'Cancelled', closed: 'Closed', live: 'Live', missed: 'Missed', decided: 'Decided' };
function StatusChip({ rec, kind }) {
  if (!rec) return null;
  return (
    <>
      {rec.draft && <Tag type="warn">Draft</Tag>}
      {rec.archived && <Tag type="warn">Archived</Tag>}
      {['live', 'open', 'missed', 'decided'].includes(rec.status) && kind !== 'item' && <Tag type={rec.status === 'live' ? 'live' : 'plain'}>{rec.status === 'open' ? 'Open for input' : STATUS[rec.status]}</Tag>}
    </>
  );
}

/** By and For, the same on every kind. */
export function People({ ctx, rec }) {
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

/** Related, Comments, History and Ask Miles: below every record's body, page or dialog. */
export function RecordParts({ ctx, rec, reload, extraRelated = null, onItemChanged = null, history = null }) {
  return (
    <>
      <Related ctx={ctx} rec={rec} extra={extraRelated} />
      <Comments ctx={ctx} rec={rec} reload={reload} />
      {history ?? <History ctx={ctx} rec={rec} reload={reload} onItemChanged={onItemChanged} />}
      <AskMiles ctx={ctx} rec={rec} />
    </>
  );
}

function Label({ ctx, l }) {
  const labels = labelsFor(ctx.org);
  const what = l.kind === 'item' ? labels[l.sub]?.one ?? 'Item' : KIND[l.kind];
  return (
    <button type="button" className="shellrel" onClick={() => openLabel(ctx, l)}>
      <span className="kindword">{what}</span>
      <span className="t">{l.title || (l.for ? `for ${l.for}` : KIND[l.kind])}</span>
      <span className="meta">{[l.for && l.kind !== 'recognition' ? l.for : null, l.state && !['open', 'closed'].includes(l.state) ? STATUS[l.state] ?? l.state : null, fmtDay(l.date)].filter(Boolean).join(' · ')}</span>
    </button>
  );
}

function Related({ ctx, rec, extra }) {
  const from = rec.led_from ?? [];
  const to = rec.led_to ?? [];
  if (!from.length && !to.length && !extra) return null;
  return (
    <section className="shellpart">
      <h4 className="recaphead">Related</h4>
      {from.length > 0 && <><div className="shelllabel">Led to it</div><div className="shellrels">{from.map((l) => <Label key={l.id} ctx={ctx} l={l} />)}</div></>}
      {to.length > 0 && <><div className="shelllabel">Came from it</div><div className="shellrels">{to.map((l) => <Label key={l.id} ctx={ctx} l={l} />)}</div></>}
      {extra}
    </section>
  );
}

/** One thread per record. Everyone on it hears by email and can answer by replying. */
function Comments({ ctx, rec, reload }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const list = rec.comments ?? [];
  async function post() {
    if (!text.trim()) return;
    setBusy(true);
    try { await addComment(ctx.org.id, rec.kind, rec.id, text); setText(''); reload(); } catch (e) { toast(e.message); }
    setBusy(false);
  }
  async function save() {
    try { await editComment(editing.id, editing.body); setEditing(null); reload(); } catch (e) { toast(e.message); }
  }
  async function drop(c) {
    if (!window.confirm('Delete this comment?')) return;
    try { await deleteComment(c.id); reload(); } catch (e) { toast(e.message); }
  }
  return (
    <section className="shellpart">
      <h4 className="recaphead">Comments{list.length ? ` (${list.length})` : ''}</h4>
      {list.map((c) => (
        <div key={c.id} className="shellcomment">
          <Avatar person={findPerson(ctx.people, { id: c.user_id, name: c.name })} name={c.name ?? personName(ctx, c.user_id)} size={24} />
          <div className="grow">
            <div className="meta">
              <b>{c.name ?? personName(ctx, c.user_id) ?? 'Someone'}</b> · {fmtDayTime(c.at)}{c.via !== 'portal' ? ` · ${viaWord(c.via)}` : ''}{c.edited_at ? ' · edited' : ''}
              {c.user_id === ctx.userId && editing?.id !== c.id && <> · <button type="button" className="xlink" onClick={() => setEditing({ id: c.id, body: c.body })}>Edit</button></>}
              {(c.user_id === ctx.userId || ctx.canEdit) && editing?.id !== c.id && <> · <button type="button" className="xlink" onClick={() => drop(c)}>Delete</button></>}
            </div>
            {editing?.id === c.id ? (
              <>
                <textarea rows={3} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} aria-label="Edit comment" />
                <div className="btnrow"><button className="btn small" onClick={save}>Save</button><button className="btn ghost small" onClick={() => setEditing(null)}>Cancel</button></div>
              </>
            ) : <div className="shellcommentbody">{c.body}</div>}
          </div>
        </div>
      ))}
      <div className="shellcompose">
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a comment" aria-label="Add a comment"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) post(); }} />
        <div className="btnrow">
          <button className="btn small" disabled={busy || !text.trim()} onClick={post}>{busy ? 'Posting…' : 'Comment'}</button>
          <span className="meta">Its people hear by email and can reply to answer.</span>
        </div>
      </div>
    </section>
  );
}

const FIELD = {
  created: () => 'created it',
  body: () => 'edited the text', notes: () => 'edited the notes', citation: () => 'edited the citation',
  title: (e) => `renamed it from "${e.from_val ?? ''}"`,
  recipient: (e) => `changed who it recognizes from ${e.from_val || 'nobody'} to ${e.to_val || 'nobody'}`,
  behavior_id: () => 'changed the behavior', tie: () => "changed what it's about", value_id: () => 'changed the value', theme_id: () => 'changed the theme',
  is_draft: (e) => (e.to_val === 'false' ? 'published it' : 'made it a draft'),
  archived: (e) => (e.to_val === 'true' ? 'archived it' : 'unarchived it'),
  status: (e) => `changed it from ${STATUS[e.from_val] ?? e.from_val ?? 'none'} to ${STATUS[e.to_val] ?? e.to_val ?? 'none'}`,
  held_at: (e) => `moved it from ${fmtDay(e.from_val) || 'none'} to ${fmtDay(e.to_val) || 'none'}`,
  award_type_id: () => 'changed the award', recipient_user_id: () => "changed who it's for", team_id: () => 'changed the team'
};

/** Who changed what, and through which channel. Items keep Undo on Miles's changes. */
function History({ ctx, rec, reload, onItemChanged }) {
  const [all, setAll] = useState(false);
  const [earlier, setEarlier] = useState(null);
  const list = rec.history ?? [];
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 3);
  return (
    <section className="shellpart">
      <h4 className="recaphead">History</h4>
      {shown.map((e) => (rec.kind === 'item'
        ? <HistoryLine key={e.id} ctx={ctx} e={{ ...e, kind: e.field, item_id: rec.id }} onUndone={() => { reload(); onItemChanged?.(); }} onGone={() => onItemChanged?.(null)} />
        : (
          <div key={e.id} className="meta histline">
            {fmtDayTime(e.at)} · {e.name ?? personName(ctx, e.by) ?? 'The system'} {(FIELD[e.field] ?? (() => `changed ${e.field}`))(e)} {viaWord(e.via)}
            {e.from_val != null && ['body', 'notes', 'citation'].includes(e.field) && <> · <button type="button" className="xlink" onClick={() => setEarlier(earlier === e.id ? null : e.id)}>{earlier === e.id ? 'Hide' : 'See'} the earlier version</button></>}
            {earlier === e.id && <div className="earlier" style={{ whiteSpace: 'pre-wrap' }}>{String(e.from_val).replace(/<[^>]+>/g, ' ')}</div>}
          </div>
        )))}
      {list.length > 3 && (
        <button type="button" className="xlink" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show only the latest ▴' : `Show ${list.length - 3} earlier ${list.length === 4 ? 'change' : 'changes'} ▾`}
        </button>
      )}
    </section>
  );
}

/** Miles, with this record already in context, and questions to start from. */
function AskMiles({ ctx, rec }) {
  if (!ctx.openMilesAsk) return null;
  const asks = (ASKS[rec.kind] ?? (() => []))(rec);
  const ask = (q) => {
    setOnScreen({ record: { kind: rec.kind, id: rec.id } });
    ctx.openMilesAsk(q);
  };
  return (
    <section className="shellpart shellmiles">
      <button type="button" className="btn ghost small" onClick={() => ask(`About this ${KIND[rec.kind].toLowerCase()}, "${String(rec.title ?? '').slice(0, 80)}": `)}>
        <img className="milesmini" src="/miles.webp" alt="" /> Ask Miles about this
      </button>
      {asks.map((q) => <button key={q} type="button" className="pill" onClick={() => ask(q)}>{q}</button>)}
    </section>
  );
}

/** Everything tied to one behavior, value, theme, team, rock or measure: what a tie chip opens. */
export function TiedPage({ ctx, tie }) {
  const [rows, setRows] = useState(null);
  const [kind, setKind] = useState('all');
  useEffect(() => { recordsTied(tie.kind, tie.id).then(setRows).catch(() => setRows([])); }, [tie.kind, tie.id]);
  const kinds = [...new Set((rows ?? []).map((r) => r.kind))];
  const shown = (rows ?? []).filter((r) => kind === 'all' || r.kind === kind);
  const word = { value: 'Value', behavior: ctx.term?.one ? ctx.term.one[0].toUpperCase() + ctx.term.one.slice(1) : 'Behavior', theme: 'Theme', team: 'Team', rock: labelsFor(ctx.org).rock?.one ?? 'Rock', measure: labelsFor(ctx.org).measure?.one ?? 'Measure' }[tie.kind] ?? 'Tied to';
  const open = tie.kind === 'behavior' ? () => ctx.openBehavior(tie.id) : tie.kind === 'team' && ctx.openTeam ? () => ctx.openTeam(tie.id) : tie.kind === 'rock' ? () => openLabel(ctx, { kind: 'item', id: tie.id }) : null;
  return (
    <article className="record recordshell">
      <ItemHead back={ctx.back} backLabel={ctx.backLabel} marker={`Tied to this ${word.toLowerCase()}`} title={tie.name}
        actions={open && <button className="btn ghost small" onClick={open}>Open the {word.toLowerCase()}</button>} />
      {rows === null ? <div className="empty">Loading…</div> : !rows.length ? <div className="empty">Nothing is tied to it yet.</div> : (
        <>
          <div className="tagrow" style={{ margin: '8px 0 12px' }}>
            <button type="button" className="pill" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>All ({rows.length})</button>
            {kinds.map((k) => <button key={k} type="button" className="pill" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND[k]} ({rows.filter((r) => r.kind === k).length})</button>)}
          </div>
          <div className="shellrels">{shown.map((l) => <Label key={`${l.kind}-${l.id}`} ctx={ctx} l={l} />)}</div>
        </>
      )}
    </article>
  );
}
