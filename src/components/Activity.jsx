import React, { useEffect, useId, useRef, useState } from 'react';
import { addComment, editComment, deleteComment, react, setFollow, promoteComment, proposalConcerns } from '../lib/api.js';
import { socialFor, recordLink, PRACTICE_KINDS } from '../lib/socialKinds.js';
import { tellStory, practiceWays, recognizeFor, raiseIssue, revisitDecision, markDone, sendLink, sendRecord, onPhone } from '../lib/socialActions.js';
import { Avatar, findPerson, useToast, undoToast, RunMenu, useOnScreen } from './ui.jsx';
import { BrainstormThis } from './Brainstorm.jsx';
import { HistoryLine, labelsFor, personName } from './items.jsx';
import { filterName } from '../lib/filters.js';
import { PART_NAME } from '../lib/agenda.js';
import { fmtDay, fmtDayTime } from '../lib/dates.js';
import { Icon } from './icons.jsx';
import { PARTS } from '../lib/ideas.js';
import { pickablePeople } from './PersonPicker.jsx';
import Section, { openSection } from './Section.jsx';
import { keepsKind } from '../lib/itemCore.js';

/** On a chosen proposal: the concerns people raised, each with its answer, for everyone. */
export function AnsweredConcerns({ id }) {
  const [list, setList] = useState([]);
  useEffect(() => { let live = true; proposalConcerns(id).then((r) => live && setList(r?.concerns ?? [])).catch(() => {}); return () => { live = false; }; }, [id]);
  if (!list.length) return null;
  return (
    <div className="concernbox answered">
      {list.map((c) => <div key={c.id} className="concernrow"><blockquote>{c.need}</blockquote><p><b>Answer:</b> {c.answer}</p></div>)}
    </div>
  );
}

/**
 * One Activity feed on every record (R10.7): comments, replies and history
 * events together, newest first, with the composer on top. Reactions and Follow
 * sit above it, in the social bar and the action bar.
 */

const KIND_WORD = { item: 'item', iteration: 'session', story: 'story', recognition: 'recognition', award: 'award', behavior: 'behavior', ritual: 'ritual', theme: 'theme', measure: 'measure', value: 'value' };
const VIA = { portal: 'on the web', email: 'by email', coach: 'with Miles', slack: 'in Slack', mcp: 'through MCP', brainstorm: 'from a brainstorm', miles: '', migration: '' };
export const viaWord = (v) => VIA[v] ?? (v ? `via ${v}` : '');
export const STATUS = { open: 'Open', done: 'Done', solved: 'Solved', dropped: 'Dropped', cancelled: 'Cancelled', closed: 'Closed', live: 'Live', missed: 'Missed', decided: 'Decided' };

/** An open issue takes proposals; other records are comment-only for now. */
export function canProposeOn(ctx, rec) {
  if (PRACTICE_KINDS.includes(rec.kind)) return !rec.archived;
  // New wording and new values come up in the Culture review only (R11.27); ones already open stay.
  if (rec.kind === 'value') return false;
  if (rec.kind === 'theme') return (ctx.strategy?.themes ?? []).find((t) => t.id === rec.id)?.active !== false;
  if (rec.kind === 'measure') return keepsKind(ctx.org, 'measure') && (ctx.measures ?? []).find((m) => m.id === rec.id)?.active !== false;
  if (rec.kind !== 'item') return false;
  const it = (ctx.items ?? []).find((x) => x.id === rec.id);
  return ['issue', 'goal', 'rock'].includes(it?.kind) && it.state === 'open';
}

const REACTIONS = [
  { k: 'agree', label: 'Agree', color: '#3F6E8C', path: 'M7 11v9H4v-9z M7 11l4-7c1.3 0 2.2 1 2 2.3L12.5 10H18a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7' },
  { k: 'thanks', label: 'Thanks', color: '#C2412F', path: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z' },
  { k: 'insightful', label: 'Insightful', color: '#A87A16', path: 'M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1' }
];
const RX = Object.fromEntries(REACTIONS.map((r) => [r.k, r]));

function RxIcon({ r, size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={r.path} />
    </svg>
  );
}

/** The kinds of reaction a record has, as small coloured dots, and how many. */
function RxStack({ sum }) {
  const used = REACTIONS.filter((r) => sum?.[r.k] > 0);
  return <span className="threadrx" aria-hidden="true">{used.map((r) => <i key={r.k} style={{ background: r.color }}><RxIcon r={r} size={10} /></i>)}</span>;
}

/** React: one click is Agree (or takes yours back); hover for Thanks and Insightful. */
export function ReactButton({ rec, comment = null, sum, reload, bar = false }) {
  const toast = useToast();
  const mine = sum?.mine ?? null;
  // The picker shows on hover or focus; from then on it is kept on the screen.
  const [near, setNear] = useState(0);
  const pick = useOnScreen(near);
  const show = () => setNear((n) => n + 1);
  const go = async (k) => {
    try { await react(rec.kind, rec.id, comment?.id ?? null, k); reload(); } catch (e) { toast(e.message); }
  };
  const r = mine ? RX[mine] : REACTIONS[0];
  return (
    <span className="threadrw" onMouseEnter={show} onFocus={show} onClick={show}>
      <button type="button" className={bar ? 'threadact' : 'threadib'} aria-pressed={!!mine} onClick={() => go(mine ?? 'agree')} title="React: Agree, Thanks, or Insightful. Reactions are for people; they never count toward scores.">
        <RxIcon r={r} size={bar ? 18 : 15} /> {mine ? r.label : 'React'}
      </button>
      <span ref={pick} className="threadpick" role="group" aria-label="Pick a reaction">
        {REACTIONS.map((x) => (
          <button key={x.k} type="button" style={{ background: x.color }} aria-label={x.label} title={x.label} onClick={() => go(x.k)}><RxIcon r={x} size={16} /></button>
        ))}
      </span>
    </span>
  );
}

/** Counts, then React, Comment and Follow. Sits under the title of every record. */
export function SocialBar({ ctx = null, rec, reload, canPropose = false, sub = null, canLead = false, run = null }) {
  const cfg = socialFor(rec.kind, sub);
  // View only: read, copy and follow.
  const locked = !!ctx?.viewOnly?.(rec.kind, rec.id);
  const on = (a) => cfg.actions.includes(a) && !(locked && ['comment', 'propose', 'raise', 'revisit', 'done', 'react', 'run', 'practice'].includes(a));
  const toast = useToast();
  const [who, setWho] = useState(false);
  const [send, setSend] = useState(false);
  const sendPop = useOnScreen(send);
  const link = recordLink(rec.kind, rec.id);
  const copy = () => { setSend(false); sendLink(link, rec.title, toast); };
  async function done() {
    try { if (await markDone({ id: rec.id, title: rec.title })) { toast('Marked done.'); reload(); } } catch (e) { toast(e.message); }
  }
  const raised = (rec.led_to ?? []).filter((l) => l.kind === 'item' && l.sub === 'issue').length;
  const seen = (rec.seen ?? []).length;
  const sum = rec.rx ?? {};
  const n = (rec.comments ?? []).length;
  const followers = rec.followers ?? [];
  const props = (rec.proposals ?? []).filter((x) => x.state !== 'withdrawn').length;
  const tell = (action) => window.dispatchEvent(new CustomEvent('cp-thread', { detail: { kind: rec.kind, id: rec.id, action } }));
  async function follow() {
    try { await setFollow(rec.kind, rec.id, !rec.following); reload(); } catch (e) { toast(e.message); }
  }
  return (
    <div className="threadtop">
      {(
        <div className="threadsocial">
          {sum.total > 0 && cfg.counts.includes('reactions') && (
            <span className="threadwhowrap">
              <button type="button" className="threadlink" aria-expanded={who} onClick={() => setWho(!who)} title="Who reacted">
                <RxStack sum={sum} /> {sum.total}
              </button>
              {who && (
                <div className="threadwho" role="group" aria-label="Who reacted">
                  {REACTIONS.filter((r) => sum[r.k] > 0).map((r) => (
                    <div key={r.k}><b>{r.label}</b> · {(sum.who ?? []).filter((w) => w.reaction === r.k).map((w) => w.name ?? 'Someone').join(', ')}</div>
                  ))}
                </div>
              )}
            </span>
          )}
          <button type="button" className="threadlink" onClick={() => tell('comments')}><Icon name="comment" size={15} />{n} {n === 1 ? 'comment' : 'comments'}</button>
          {(canPropose || props > 0) && <button type="button" className="threadlink" onClick={() => tell('proposals')}><Icon name="bulb" size={15} />{props} {props === 1 ? 'proposal' : 'proposals'}</button>}
          {cfg.counts.includes('seen') && seen > 0 && <button type="button" className="threadlink" onClick={() => tell('seen')}><Icon name="eye" size={15} />{seen} seen in action</button>}
          {cfg.counts.includes('issues') && raised > 0 && <span className="threadlink"><Icon name="flag" size={15} />{raised} {raised === 1 ? 'issue' : 'issues'} raised</span>}
          <span className="threadlink" title={followers.map((f) => f.name).filter(Boolean).join(', ')}><Icon name="bell" size={15} />{followers.length} following</span>
        </div>
      )}
      <div className="threadactbar" role="toolbar" aria-label="Actions on this record">
        {on('react') && <ReactButton rec={rec} sum={sum} reload={reload} bar />}
        <button type="button" className="threadact" onClick={() => tell('compose')}><Icon name="comment" />Comment</button>
        {canPropose && on('propose') && <button type="button" className="threadact" onClick={() => tell('propose')}><Icon name="bulb" />{rec.kind === 'value' ? 'Propose a change' : 'Propose'}</button>}
        {ctx && canPropose && on('propose') && <BrainstormThis ctx={ctx} rec={rec} />}
        {on('practice') && <RunMenu look="act" label="Practice It" icon={<Icon name="play" />} {...practiceWays(rec.id, canLead)} />}
        {on('run') && run && <RunMenu look="act" label="Run" icon={<Icon name="play" />} {...run} />}
        {on('story') && <button type="button" className="threadact" onClick={() => tellStory(rec.id)}><Icon name="book" />Tell a story</button>}
        {on('recognize') && <button type="button" className="threadact" onClick={() => recognizeFor(rec.id)}><Icon name="star" />Recognize</button>}
        {on('raise') && <button type="button" className="threadact" onClick={() => raiseIssue(rec.id, rec.kind)}><Icon name="flag" />Raise an issue</button>}
        {on('revisit') && <button type="button" className="threadact" onClick={() => revisitDecision({ title: rec.title })}><Icon name="refresh" />Revisit</button>}
        {on('done') && rec.status !== 'done' && <button type="button" className="threadact" onClick={done}><Icon name="check" />Done</button>}
        {on('tostory') && <button type="button" className="threadact" onClick={() => tellStory((rec.ties ?? []).find((t) => t.kind === 'behavior')?.id ?? null, { kind: 'recognition', id: rec.id }, rec.body ?? '')}><Icon name="book" />Turn into a story</button>}
        <button type="button" className="threadact" aria-pressed={!!rec.following} onClick={follow}><Icon name="bell" />{rec.following ? 'Following' : 'Follow'}</button>
        <span className="threadrw">
          <button type="button" className="threadact" aria-expanded={send} onClick={() => (onPhone() ? setSend(!send) : sendRecord(rec.kind, rec.id, rec.title, toast))}><Icon name="send" />Send</button>
          {send && (
            <div ref={sendPop} className="menupop threadsend" role="menu">
              <button type="button" className="mi" role="menuitem" onClick={copy}>Copy link</button>
              <a className="mi" role="menuitem" href={`mailto:?subject=${encodeURIComponent(rec.title ?? 'A record in the Culture Portal')}&body=${encodeURIComponent(link)}`} onClick={() => setSend(false)}>Email it</a>
            </div>
          )}
        </span>
      </div>
    </div>
  );
}

const FIELD = {
  created: () => 'created it',
  body: () => 'edited the text', notes: () => 'edited the notes', citation: () => 'edited the citation', description: () => 'reworded it',
  title: (e) => `renamed it from "${e.from_val ?? ''}"`,
  name: (e) => `renamed it from "${e.from_val ?? ''}"`,
  category: () => 'moved it to another category',
  recipient: (e) => `changed who it recognizes from ${e.from_val || 'nobody'} to ${e.to_val || 'nobody'}`,
  behavior_id: () => 'changed the behavior', tie: () => "changed what it's about", value_id: () => 'changed the value', theme_id: () => 'changed the theme',
  is_draft: (e) => (e.to_val === 'false' ? 'published it' : 'marked it not published'),
  archived: (e) => (e.to_val === 'true' ? 'archived it' : 'restored it'),
  status: (e) => `changed it from ${STATUS[e.from_val] ?? e.from_val ?? 'none'} to ${STATUS[e.to_val] ?? e.to_val ?? 'none'}`,
  held_at: (e) => `moved it from ${fmtDay(e.from_val) || 'none'} to ${fmtDay(e.to_val) || 'none'}`,
  award_type_id: () => 'changed the award', recipient_user_id: () => "changed who it's for", team_id: () => 'changed the team',
  // Rituals and systems (R12).
  practice: () => 'edited how to practice it',
  practice_approved: () => 'approved how to practice it',
  // A behavior's owner and how to practice it (R11.30).
  owner_id: (e, labels, term, who) => `changed the owner from ${who(e.from_val)} to ${who(e.to_val)}`,
  quick_tip: () => 'edited “Try this”', hard_rule: () => 'edited the rule', failure_state: () => 'edited “When we miss”',
  coaching_tips: () => 'edited the coaching tips', teaching_points: () => 'edited the teaching points', questions: () => 'edited the discussion questions',
  rules: () => 'edited the rules',
  cadence: (e) => `changed how often from "${e.from_val || 'none'}" to "${e.to_val || 'none'}"`,
  filter: (e, labels) => `changed what it shows from ${filterName(e.from_val, labels)} to ${filterName(e.to_val, labels)}`,
  minutes: (e) => `changed the run time from ${e.from_val || 'none'} to ${e.to_val || 'none'} minutes`,
  settings: () => 'changed its settings',
  practice_shows: (e) => `set the practice to show ${e.to_val === 'open' ? 'open' : e.to_val === 'hidden' ? 'hidden' : 'collapsed'}`,
  behavior_added: (e, labels, term) => `tied it to the ${term} ${e.to_val}`,
  behavior_removed: (e, labels, term) => `untied it from the ${term} ${e.to_val}`,
  merged: (e) => `merged "${e.to_val}" into it`,
  agenda_added: (e) => `added ${e.to_val} to the agenda, ${partWord(e.from_val)}`,
  agenda_removed: (e) => `took ${e.to_val} off the agenda`,
  agenda_replaced: (e) => `put ${e.to_val} on the agenda in place of ${e.from_val}`,
  agenda_part: (e) => `moved ${e.to_val} from ${partWord(e.from_val)}`,
  agenda_order: () => 'reordered the agenda',
  declined: (e) => `turned down "${e.to_val ?? 'a proposal'}"`,
  agenda_minutes: (e) => `changed the minutes for ${e.to_val}${e.from_val ? ` from ${e.from_val}` : ''}`,
  agenda_wording: (e) => `changed the wording of ${e.to_val} for this system`,
  brainstormed: (e) => `marked “${e.to_val}”: Chosen in a brainstorm${e.from_val ? `, ${e.from_val}` : ''}`
};
const partWord = (p) => (PART_NAME[p] ?? p ?? '').toLowerCase();
/** The icon on the timeline rail for one history event. */
function evIcon(e) {
  const f = e.field ?? e.kind;
  if (f === 'created') return 'flag';
  if (['due', 'due_on', 'held_at', 'priority'].includes(f)) return 'clock';
  if (/round|async|run/.test(String(f))) return 'people';
  if (f === 'status' || f === 'state') return ['solved', 'done', 'decided'].includes(e.to_val) ? 'check' : 'edit';
  return 'edit';
}
// Long text keeps what it was, to read and put back.
const LONG = ['body', 'notes', 'citation', 'description', 'practice', 'rules', 'merged', 'agenda_wording'];

function EventLine({ ctx, rec, e, reload, onItemChanged, onGone }) {
  const [earlier, setEarlier] = useState(false);
  if (rec.kind === 'item') {
    return <HistoryLine ctx={ctx} e={{ ...e, kind: e.field, item_id: rec.id }} onUndone={() => { reload(); onItemChanged?.(); }} onGone={() => onGone?.()} />;
  }
  return (
    <div className="meta histline">
      {fmtDayTime(e.at)} · {e.via === 'migration' ? 'Portal update' : e.name ?? personName(ctx, e.by) ?? (e.via === 'miles' ? 'Miles' : 'The system')} {(FIELD[e.field] ?? (() => `changed ${e.field}`))(e, labelsFor(ctx.org), ctx.term.one, (id) => (id ? personName(ctx, id) || 'someone' : 'None'))} {e.field === 'brainstormed' ? '' : viaWord(e.via)}
      {e.from_val != null && LONG.includes(e.field) && <> · <button type="button" className="xlink" onClick={() => setEarlier(!earlier)}>{earlier ? 'Hide' : 'See'} the earlier version</button></>}
      {earlier && <div className="earlier" style={{ whiteSpace: 'pre-wrap' }}>{String(e.from_val).replace(/<[^>]+>/g, ' ')}</div>}
    </div>
  );
}

/** Comments, replies and history on one record, with the composer on top. */
export function Activity({ ctx, rec, reload, onItemChanged = null, onGone = null, canPropose = false, startFilter = 'all' }) {
  const toast = useToast();
  const [filter, setFilter] = useState(startFilter);
  // History is folded under the comments, closed on every record every time.
  const [fold, setFold] = useState({ id: rec.id, open: false });
  if (fold.id !== rec.id) setFold({ id: rec.id, open: false });
  const histId = useId();
  const [order, setOrder] = useState('new');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [reply, setReply] = useState(null);
  const isB = rec.kind === 'behavior';
  const isR = (PRACTICE_KINDS.includes(rec.kind) && !isB) || rec.kind === 'value';
  // Proposing has its own box above (R10.10, Proposals); this one is for comments.
  const openPropose = (as) => window.dispatchEvent(new CustomEvent('cp-propose-open', { detail: { kind: rec.kind, id: rec.id, as } }));
  const [seen, setSeen] = useState('');
  const [tagOpen, setTagOpen] = useState(false);
  const tagPop = useOnScreen(tagOpen);
  const box = useRef(null);

  useEffect(() => {
    const run = (action) => {
      // Taking someone to Activity opens it, without changing what they chose.
      if (/^(comments|proposals|seen|history|compose)$|^comment:/.test(action)) openSection(`activity-${rec.id}`);
      // A count opens Activity filtered to it.
      const toFeed = () => setTimeout(() => document.getElementById(`activity-${rec.id}`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), 60);
      if (action === 'comments') { setFilter('comments'); toFeed(); }
      if (action === 'propose') openPropose();
      if (action === 'proposals') {
        setFilter('proposals');
        setTimeout(() => (document.getElementById(`proposals-${rec.id}`) ?? document.getElementById(`activity-${rec.id}`))?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), 60);
      }
      if (action === 'seen') { setFilter('seen'); toFeed(); }
      if (action === 'history') { setFilter('history'); toFeed(); }
      if (action === 'reload') reload?.();
      if (action === 'tied') setTimeout(() => { openSection(`tied-${rec.id}`); document.getElementById(`tied-${rec.id}`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); }, 120);
      // An Inbox row: the comment itself, shown and lit for a moment.
      if (String(action).startsWith('comment:')) {
        setFilter('all');
        const cid = String(action).slice(8);
        setTimeout(() => {
          const el = document.getElementById(`comment-${cid}`);
          if (!el) return;
          el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
          el.classList.add('lit'); setTimeout(() => el.classList.remove('lit'), 2500);
        }, 300);
      }
      if (action === 'choose') {
        const top = (rec.proposals ?? []).filter((p) => p.state === 'open').sort((a, b) => (b.totals?.support ?? 0) - (a.totals?.support ?? 0))[0];
        if (top) window.dispatchEvent(new CustomEvent('cp-choose', { detail: { recId: rec.id, proposalId: top.id } }));
        else document.getElementById(`proposals-${rec.id}`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      }
      if (action === 'propose_new') openPropose(rec.kind === 'value' ? 'new_value' : 'new_behavior');
      if (action === 'idea') window.dispatchEvent(new CustomEvent('cp-idea', { detail: { id: rec.id } }));
      if (action === 'compose') {
        // Right away if the box is there (a phone only shows its keyboard on a tap), else once it is drawn.
        const write = () => { box.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); box.current?.focus(); };
        if (box.current) write(); else setTimeout(write, 60);
      }
    };
    const pending = window.__cpPending;
    if (pending && pending.kind === rec.kind && pending.id === rec.id) { window.__cpPending = null; run(pending.action); }
    const on = (ev) => { if (ev.detail?.kind === rec.kind && ev.detail?.id === rec.id) run(ev.detail.action); };
    window.addEventListener('cp-thread', on);
    return () => window.removeEventListener('cp-thread', on);
  }, [rec.kind, rec.id]);

  const all = rec.comments ?? [];
  const tops = all.filter((c) => !c.parent_id);
  const repliesOf = (id) => all.filter((c) => c.parent_id === id);
  const hist = rec.history ?? [];
  // The proposal events: who proposed what, and what was chosen or adopted.
  const propEvents = (rec.proposals ?? []).flatMap((p) => [
    { id: `pp-${p.id}`, at: p.at, who: p.from_review ? 'The Culture review' : p.user_id === null ? 'Miles' : p.name, text: `proposed ${p.type === 'new_value' ? 'a new value, ' : ''}“${p.short ?? String(p.body).slice(0, 80)}”`, via: p.via },
    ...(p.state === 'chosen' && p.chosen_at ? [{ id: `pc-${p.id}`, at: p.chosen_at, who: p.chosen_by_name ?? personName(ctx, p.chosen_by) ?? "The owner", text: `${isB || isR ? 'adopted' : 'chose'} “${p.short ?? String(p.body).slice(0, 80)}”`, via: 'portal', chosen: p.id }] : [])
  ]);
  const histShown = hist.filter((e) => !['proposal', 'proposal_chosen', 'adopted'].includes(e.field ?? e.kind));
  const entries = [
    ...(filter === 'history' || filter === 'proposals' ? [] : tops.filter((c) => filter !== 'seen' || (c.behavior_ids ?? []).length).map((c) => ({ t: 'c', c, at: c.at, id: c.id }))),
    ...(filter === 'comments' || filter === 'seen' ? [] : filter === 'proposals' ? propEvents.map((e) => ({ t: 'p', e, at: e.at, id: e.id })) : [...histShown.map((e) => ({ t: 'h', e, at: e.at, id: e.id })), ...(filter === 'all' ? propEvents.map((e) => ({ t: 'p', e, at: e.at, id: e.id })) : [])]
    )
  ].sort((a, b) => (order === 'new' ? -1 : 1) * String(a.at).localeCompare(String(b.at)));
  // With All chosen, comments come first and everything else sits under History.
  const folded = filter === 'all';
  const shownFirst = folded ? entries.filter((x) => x.t === 'c') : entries;
  const past = folded ? entries.filter((x) => x.t !== 'c') : [];

  async function post(parentId = null, body = text) {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await addComment(ctx.org.id, rec.kind, rec.id, body, parentId, !parentId && seen ? [seen] : null);
      if (parentId) setReply(null); else { setText(''); setSeen(''); }
      reload();
    } catch (e) { toast(e.message); }
    setBusy(false);
  }
  // A comment that deserves a vote: makes a proposal from it and leaves a reply linking to it.
  // Make it a proposal (R10.9): the comment becomes a proposal under its author's name.
  async function promote(c) {
    try {
      await promoteComment(c.id);
      toast('Made it a proposal. People can now support it or raise a concern.');
      reload();
    } catch (e) { toast(e.message); }
  }
  const tagged = (ctx.behaviors ?? []).find((b) => b.id === seen);
  // @ suggests names as you type them; Enter, Tab or a click puts the full name in.
  const [caret, setCaret] = useState(-1);
  const atQ = (() => { if (caret < 0) return null; const m = /(^|\s)@([^\s@]{0,30})$/.exec(text.slice(0, caret)); return m ? m[2] : null; })();
  // The same people and matching as the person picker (name or email).
  const picks = atQ === null ? [] : pickablePeople(ctx).filter((p) => p.display_name && `${p.display_name} ${p.email ?? ''}`.toLowerCase().includes(atQ.toLowerCase())).slice(0, 8);
  function pickName(p) {
    const start = text.slice(0, caret).lastIndexOf('@');
    const next = `${text.slice(0, start)}@${p.display_name} ${text.slice(caret)}`;
    const pos = start + p.display_name.length + 2;
    setText(next); setCaret(-1);
    setTimeout(() => { box.current?.focus(); box.current?.setSelectionRange(pos, pos); }, 0);
  }
  function mention() {
    const el = box.current;
    const at = el?.selectionStart ?? text.length;
    const ins = at && !/\s/.test(text[at - 1]) ? ' @' : '@';
    setText(text.slice(0, at) + ins + text.slice(at));
    setCaret(at + ins.length);
    setTimeout(() => { el?.focus(); el?.setSelectionRange(at + ins.length, at + ins.length); }, 0);
  }
  async function save() {
    try { await editComment(editing.id, editing.body); setEditing(null); reload(); } catch (e) { toast(e.message); }
  }
  // Delete hides it at once, with Undo for a few seconds, instead of asking first.
  const [gone, setGone] = useState(() => new Set());
  function drop(c) {
    setGone((g) => new Set(g).add(c.id));
    undoToast('Comment deleted.', () => deleteComment(c.id).then(reload).catch((e) => { toast(e.message); setGone((g) => { const x = new Set(g); x.delete(c.id); return x; }); }),
      () => setGone((g) => { const x = new Set(g); x.delete(c.id); return x; }));
  }

  const me = findPerson(ctx.people, { id: ctx.userId });
  const word = KIND_WORD[rec.kind] ?? 'record';

  const renderComment = (c, nested = false) => gone.has(c.id) ? null : (
    <div key={c.id} id={`comment-${c.id}`} className={nested ? 'threadc nested' : 'threadc'}>
      <Avatar person={findPerson(ctx.people, { id: c.user_id, name: c.name })} name={c.name ?? personName(ctx, c.user_id)} size={nested ? 24 : 32} />
      <div className="threadcbox">
        <div className="meta">
          <b>{c.name ?? personName(ctx, c.user_id) ?? 'Someone'}</b> · {fmtDayTime(c.at)}{c.via !== 'portal' ? ` · ${viaWord(c.via)}` : ''}{c.edited_at ? ' · edited' : ''}{PARTS[c.part] ? <> · <b>{PARTS[c.part].label}</b>{c.added_at ? ', on the list' : ''}</> : null}
        </div>
        {editing?.id === c.id ? (
          <>
            <textarea rows={3} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} aria-label="Edit comment" />
            <div className="btnrow"><button className="btn small" onClick={save}>Save</button><button className="btn ghost small" onClick={() => setEditing(null)}>Cancel</button></div>
          </>
        ) : <div className="shellcommentbody">{c.body}</div>}
        {editing?.id !== c.id && (
          <div className="threadrow">
            <ReactButton rec={rec} comment={c} sum={c.rx} reload={reload} />
            {!nested && <button type="button" className="threadib" onClick={() => setReply(reply?.id === c.id ? null : { id: c.id, text: '' })} title="Reply"><Icon name="reply" size={15} />{repliesOf(c.id).length || 'Reply'}</button>}
            {c.user_id === ctx.userId && <button type="button" className="threadib" onClick={() => setEditing({ id: c.id, body: c.body })} title="Edit" aria-label="Edit"><Icon name="pencil" size={15} /></button>}
            {canPropose && !c.parent_id && editing?.id !== c.id && (isB || isR || (rec.proposals ?? []).every((x) => x.body !== c.body)) && (
              (c.user_id === ctx.userId || rec.can_choose) && <button type="button" className="threadib" title="Make it a proposal people can support or raise a concern on" onClick={() => promote(c)}><Icon name="bulb" size={15} />Make it a proposal</button>
            )}
            {(c.behavior_ids ?? []).length > 0 && c.user_id !== ctx.userId && (
              <button type="button" className="threadib" title="Recognize them for it"
                onClick={() => window.dispatchEvent(new CustomEvent('cp-recognize', { detail: { seed: { recipientId: c.user_id, body: c.body, behaviorId: c.behavior_ids[0] } } }))}><Icon name="star" size={15} />Recognize</button>
            )}
            {(c.user_id === ctx.userId || ctx.canEdit) && <button type="button" className="threadib" title="Delete" aria-label="Delete" onClick={() => drop(c)}><Icon name="trash" size={15} /></button>}
            {c.rx?.total > 0 && <span className="threadlink threadcount" title={(c.rx.who ?? []).map((w) => `${w.name ?? 'Someone'}: ${RX[w.reaction]?.label}`).join(', ')}><RxStack sum={c.rx} /> {c.rx.total}</span>}
          </div>
        )}
        {!nested && repliesOf(c.id).map((r) => renderComment(r, true))}
        {!nested && reply?.id === c.id && (
          <div className="threadreply">
            <textarea rows={2} autoFocus value={reply.text} onChange={(e) => setReply({ ...reply, text: e.target.value })} placeholder={`Reply to ${c.name ?? 'them'}`} aria-label="Reply"
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) post(c.id, reply.text); }} />
            <div className="btnrow">
              <button className="btn small" disabled={busy || !reply.text.trim()} onClick={() => post(c.id, reply.text)}>Reply</button>
              <button className="btn ghost small" onClick={() => setReply(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const feedRow = (x) => (x.t === 'c'
    ? renderComment(x.c)
    : x.t === 'p' ? <div key={x.id} className="threadev"><span className="evic" style={{ color: 'var(--accent)' }}><Icon name={/^(chose|adopted)/.test(x.e.text) ? 'check' : 'bulb'} size={13} width={2} /></span><div className="meta histline">{fmtDayTime(x.e.at)} · <b>{x.e.who ?? 'Someone'}</b> {x.e.text} {viaWord(x.e.via)}{x.e.chosen && <AnsweredConcerns id={x.e.chosen} />}</div></div>
    : <div key={x.id} className="threadev"><span className="evic"><Icon name={evIcon(x.e)} size={13} width={2} /></span><EventLine ctx={ctx} rec={rec} e={x.e} reload={reload} onItemChanged={onItemChanged} onGone={onGone} /></div>);

  return (
    <Section k="activity" title="Activity" id={`activity-${rec.id}`} className={ctx?.viewOnly?.(rec.kind, rec.id) ? 'threadactivity locked' : 'threadactivity'} startsOpen>
      <div className="threadhead">
        <div className="seg small" role="group" aria-label="Show">
          {[['all', 'All'], ['comments', 'Comments'], ...(isB ? [['seen', 'Seen in action']] : []), ...(canPropose || (rec.proposals ?? []).length ? [['proposals', 'Proposals']] : []), ['history', 'History']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
        <select className="field inline" value={order} onChange={(e) => setOrder(e.target.value)} aria-label="Order">
          <option value="new">Newest first</option>
          <option value="old">Oldest first</option>
        </select>
      </div>
      <div className="threadc compose">
        <Avatar person={me} name={me?.display_name ?? personName(ctx, ctx.userId)} size={32} />
        <div className="threadcompose">
          <div className="threadmode">
            <span className="meta">Everyone following this {word} hears by email.</span>
          </div>
          <textarea ref={box} rows={1} value={text} onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); }} onSelect={(e) => setCaret(e.target.selectionStart)} aria-label="Add a comment"
            placeholder="Add a comment"
            onKeyDown={(e) => {
              if (picks.length && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); pickName(picks[0]); return; }
              if (e.key === 'Escape' && atQ !== null) { setCaret(-1); return; }
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) post();
            }} />
          {picks.length > 0 && (
            <div className="pickerlist threadmention" role="listbox" aria-label="People">
              {picks.map((p) => (
                <button key={p.user_id} type="button" className="pickeropt" role="option" aria-selected="false" onMouseDown={(e) => { e.preventDefault(); pickName(p); }}>
                  <span className="who2"><Avatar person={p} name={p.display_name} size={18} />{p.display_name}</span>
                </button>
              ))}
            </div>
          )}
          <div className="threadtools">
            <button type="button" className="threadib" aria-label="Mention someone" title="Mention someone: type @ and a name" onClick={mention}><Icon name="at" size={17} /></button>
            {rec.kind !== 'ritual' && (ctx.behaviors ?? []).length > 0 && (
              <span className="threadrw">
                <button type="button" className="threadib" aria-label="Tag a behavior" aria-expanded={tagOpen} title="Tag a behavior this shows" onClick={() => setTagOpen(!tagOpen)}><Icon name="hash" size={17} /></button>
                {tagOpen && (
                  <div ref={tagPop} className="menupop threadtag" role="menu">
                    {ctx.behaviors.filter((b) => !b.archived).map((b) => (
                      <button key={b.id} type="button" className="mi" role="menuitem" onClick={() => { setSeen(b.id); setTagOpen(false); }}>{String(b.number).padStart(2, '0')} · {b.title}</button>
                    ))}
                  </div>
                )}
              </span>
            )}
            {tagged && <span className="threadchip">{String(tagged.number).padStart(2, '0')} {tagged.title}<button type="button" aria-label="Remove the tag" onClick={() => setSeen('')}>×</button></span>}
            <button className="btn small threadpost" disabled={busy || !text.trim()} onClick={() => post()}>{busy ? 'Posting…' : 'Comment'}</button>
          </div>
        </div>
      </div>
      <div className="threadfeed">
        {shownFirst.map(feedRow)}
        {!entries.length && <p className="threadempty">{filter === 'history' ? 'No changes yet. Edits, status moves, and closes show here.' : filter === 'comments' ? 'No comments yet. Comment to ask a question or add context; type @ to bring someone in.' : filter === 'proposals' ? 'No proposals yet. Propose a change and others can support it or raise a concern; the owner chooses one to close it.' : 'Nothing yet. Comment, react, or propose a change. Follow it to hear when something happens.'}</p>}
      </div>
      {past.length > 0 && (
        <>
          {!shownFirst.length && <p className="meta">No comments yet.</p>}
          <button type="button" className="foldbtn histfold" aria-expanded={fold.open} aria-controls={histId} onClick={() => setFold({ id: rec.id, open: !fold.open })}>
            <span className="foldmark" aria-hidden="true">▸</span><span>History ({past.length})</span>
          </button>
          <div id={histId} className="threadfeed" hidden={!fold.open}>{fold.open ? past.map(feedRow) : null}</div>
        </>
      )}
    </Section>
  );
}
