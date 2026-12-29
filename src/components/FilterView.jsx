import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Rich } from './RichText.jsx';
import { plainText } from '../lib/format.js';
import { BNum, Tag, useToast, Loading } from './ui.jsx';
import { categoriesOf } from '../lib/categories.js';
import ItemTable from './ItemTable.jsx';
import { labelsFor, isOpen, personName, today } from './items.jsx';
import { aboutOfRun } from './DecideAsync.jsx';
import { EXECUTE_FILTERS, WORKS_WITHOUT_EXECUTE, filterName, filterAbout } from '../lib/filters.js';
import { useSessionRun } from '../lib/sessionRun.js';
import { IssueBoard } from './IssueWork.jsx';
import Highlights from './Highlights.jsx';
import PersonPicker, { pickableTeams } from './PersonPicker.jsx';
import Attendance from './Attendance.jsx';
import Outcomes from './Outcomes.jsx';
import OpenItem from './OpenItem.jsx';
import { PostForm } from './lazy.jsx';
import SearchPick from './SearchPick.jsx';

// Measures, rocks and strategy pull in the Execute tables; they load only when a ritual shows one.
const PeriodList = lazy(() => import('./FilterPeriod.jsx'));
// The reviews and the council screens (R12), each in its own file.
const REVIEWS = {
  goal_review: lazy(() => import('./GoalReview.jsx')),
  quarter_review: lazy(() => import('./RockReview.jsx')),
  theme_review: lazy(() => import('./ThemeReview.jsx')),
  council_pulse: lazy(() => import('./CouncilPulse.jsx')),
  context_review: lazy(() => import('./ContextReview.jsx'))
};
const CouncilRecaps = lazy(() => import('./CouncilRecaps.jsx'));
const WorkshopBoard = lazy(() => import('./WorkshopBoard.jsx'));
const BoardRecap = lazy(() => import('./BoardRecap.jsx'));
const SmallGroups = React.lazy(() => import('./SmallGroups.jsx'));
const loading = <Loading />;
const DAY = 86400000;

/**
 * The filter a ritual runs with: its own built-in filter, or an org's filter
 * (a built-in base with saved settings). The ritual's settings win.
 */
export function filterOf(ctx, ritual) {
  const custom = ritual?.custom_filter_id ? (ctx.ritualFilters ?? []).find((f) => f.id === ritual.custom_filter_id) : null;
  return {
    key: custom?.base ?? ritual?.filter ?? 'discussion',
    name: custom?.name ?? filterName(ritual?.filter, labelsFor(ctx?.org)),
    custom,
    settings: { ...(custom?.settings ?? {}), ...(ritual?.settings ?? {}) }
  };
}

/**
 * The practice on every filter. On a Discussion guide it is the whole screen.
 * On the others it is a strip at the top: its first paragraph, and Show for the
 * rest. The ritual says whether it starts open, collapsed or hidden.
 */
function PracticeStrip({ ritual, whole = false, prompted = false }) {
  const text = String(ritual?.practice ?? '').trim();
  const start = whole ? 'open' : ritual?.practice_shows ?? 'collapsed';
  const [shows, setShows] = useState(start);
  if (!text) return whole && !prompted ? <p className="quiet">No practice written yet.</p> : null;
  if (whole) return <div className="practicewhole"><Rich text={text} /></div>;
  // Closed, it shows the practice's first line; Show, at the far right, opens the rest.
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const first = plainText(lines[0] ?? '').replace(/^[-*]\s+/, '');
  const more = lines.length > 1 || first.length > 140;
  const open = shows === 'open';
  return (
    <div className={open ? 'practicestrip open' : 'practicestrip'}>
      <span className="pslabel">The practice</span>
      <div className="psbody">{open ? <Rich text={text} /> : <span className="psfirst">{first}</span>}</div>
      {(more || open) && (
        <button className="xlink pstoggle" aria-expanded={open} onClick={() => setShows(open ? 'collapsed' : 'open')}>{open ? 'Hide ▴' : 'Show ▾'}</button>
      )}
    </div>
  );
}

/** The questions a block works through, in order. A written check-in answers its own instead. */
function Prompts({ list }) {
  const lines = (list ?? []).map((x) => String(x).trim()).filter(Boolean);
  if (!lines.length) return null;
  return <ol className="prompts">{lines.map((x) => <li key={x}>{x}</li>)}</ol>;
}

/**
 * What a ritual shows when it runs, in the portal: the practice, then its
 * filter's screen. Anything typed (check-in answers, who else needs to hear,
 * a rating) goes to onNotes as text, so it is saved with the run.
 */
export default function RitualScreen({ ctx, ritual, onNotes, initial = null, people = null, behaviorIds = null, onBehaviors = null, live = null, added = [], onRate = null, parentId = null }) {
  const f = filterOf(ctx, ritual);
  // The workshop screens show their own question, except where it is only talked through.
  const prompts = f.key === 'check_in' || f.key === 'small_groups' || (f.key === 'workshop_board' && f.settings.step !== 'talk') ? null : f.settings.prompts;
  return (
    <div className="ritualscreen">
      {f.key === 'discussion' ? <PracticeStrip ritual={ritual} whole prompted={!!prompts?.length} /> : <PracticeStrip ritual={ritual} />}
      <Prompts list={prompts} />
      {f.settings.items === 'same_people' && <SamePeople ctx={ctx} ritual={ritual} />}
      {f.key !== 'discussion' && (
        <div className="filterscreen">
          <div className="partlabel">{f.settings.show === 'outcomes' ? 'Outcomes' : f.name}{f.custom ? ` · ${filterName(f.key, labelsFor(ctx.org))}` : ''}</div>
          <FilterBody ctx={ctx} f={f} ritual={ritual} onNotes={onNotes} initial={initial} people={people} behaviorIds={behaviorIds} onBehaviors={onBehaviors} live={live} added={added} onRate={onRate} parentId={parentId} />
        </div>
      )}
    </div>
  );
}

/** Decide Async: the one item a run is about, with its write-up. */
function AboutItem({ ctx, it }) {
  const labels = labelsFor(ctx.org);
  const id = it?.about_id;
  const found = aboutOfRun(ctx, it);
  // A kind the org no longer keeps stays hidden; a measure or an action item shows.
  const item = found && (ctx.org.execute_enabled || !['theme', 'goal', 'rock', 'issue', 'decision'].includes(found.kind)) ? found : null;
  if (!item) return <p className="meta">{id ? "That item isn't one you can see, or it's gone." : "Start one from a record: Ask for proposals."}</p>;
  return (
    <div className="aboutitem">
      <div className="meta">{labels[item.kind]?.one ?? 'Item'} · {personName(ctx, item.owner_id) || 'No owner'}{item.kind === 'issue' ? ' decides' : ' owns it'}{isOpen(item) ? '' : ' · closed'}</div>
      <h3>{item.title}</h3>
      {item.body ? <Rich text={item.body} /> : <p className="quiet">No description yet.</p>}
      {id && (
        <div className="btnrow" style={{ marginTop: 8 }}>
          <button type="button" className="btn ghost small" onClick={() => window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind: it.about_kind, id, action: 'proposals' } }))}>Open its proposals</button>
        </div>
      )}
    </div>
  );
}

function FilterBody({ ctx, f, ritual, onNotes, initial, people, behaviorIds, onBehaviors, live, added, onRate, parentId }) {
  const { key, settings: st } = f;
  if (EXECUTE_FILTERS.has(key) && !ctx.org.execute_enabled && !WORKS_WITHOUT_EXECUTE.has(key)) {
    return <p className="quiet">This filter reads Execute, which is off for {ctx.org.name}. It shows once Execute is on.</p>;
  }
  if (key === 'decide_async') return <AboutItem ctx={ctx} it={live?.it} />;
  if (key === 'behavior_week') return <BehaviorWeek ctx={ctx} behaviorIds={behaviorIds} onBehaviors={onBehaviors} />;
  if (key === 'awards') return <Awards ctx={ctx} />;
  if (key === 'workshop_board') return <Suspense fallback={loading}><WorkshopBoard ctx={ctx} ritual={ritual} st={st} live={live} /></Suspense>;
  if (key === 'small_groups') return <Suspense fallback={loading}><SmallGroups ctx={ctx} ritual={ritual} st={st} live={live} /></Suspense>;
  if (key === 'highlights') return <Highlights ctx={ctx} onNotes={onNotes} />;
  if (key === 'check_in') return <CheckIn prompts={st.prompts ?? ['Yesterday', 'Today', 'Blocked']} onNotes={onNotes} initial={initial} saving={live?.saving} />;
  const Review = REVIEWS[key];
  if (Review) return <Suspense fallback={loading}><Review ctx={ctx} st={st} live={live} /></Suspense>;
  if (key === 'attendance') return <Attendance ctx={ctx} live={live} parentId={parentId} />;
  if (['measures', 'rocks', 'strategy'].includes(key)) return <Owners people={people} st={st}>{(ok) => <Suspense fallback={<Loading />}><PeriodList ctx={ctx} k={key} st={st} ownerOk={ok} /></Suspense>}</Owners>;
  // What came out of these sessions belongs to the people in them already: no owners to pick.
  if (key === 'commitments' && st.show === 'outcomes') return <Outcomes ctx={ctx} />;
  if (key === 'commitments' && st.from === 'sessions') return <SessionItems ctx={ctx} k={key} st={st} />;
  if (['issues', 'commitments', 'headlines', 'status_request', 'items_owned'].includes(key)) {
    return (
      <>
        {key === 'issues' && st.from_councils && ctx.org.execute_enabled && <Suspense fallback={loading}><CouncilRecaps ctx={ctx} st={st} live={live} /></Suspense>}
        <Owners people={people} st={st}>{(ok) => <SessionItems ctx={ctx} k={key} st={st} ownerOk={ok} />}</Owners>
      </>
    );
  }
  if (key === 'wrap_up') return <RateRecap ctx={ctx} st={st} onNotes={onNotes} live={live} added={added} onRate={onRate} />;
  if (key === 'rsvp') return <Links st={st} />;
  if (key === 'invite') return <p className="meta">A calendar invite with the link and the agenda. It goes out on its own once the system has a rhythm with the Rhythm switch on.</p>;
  return <p className="meta">{filterAbout(key, labelsFor(ctx.org))}</p>;
}

/**
 * In a session from a rhythm, a list can show everyone's rows, the owners
 * invited, or only the owners in the room. The ritual sets where it starts.
 */
function Owners({ people, st, children }) {
  const start = st.owners ?? (st.owners_in_room ? 'room' : 'all');
  const [who, setWho] = useState(people ? start : 'all');
  if (!people) return children(() => true);
  const set = who === 'invited' ? new Set(people.invited) : who === 'room' ? new Set(people.room) : null;
  return (
    <>
      <div className="ownersbar">
        <span className="meta">Owners</span>
        {[['all', 'Everyone'], ['invited', `Invited (${people.invited.length})`], ['room', `In the room (${people.room.length})`]].map(([v, t]) => (
          <button key={v} type="button" className="pill small" aria-pressed={who === v} onClick={() => setWho(v)}>{t}</button>
        ))}
      </div>
      {children(set ? (owner) => set.has(owner) : () => true)}
    </>
  );
}

/**
 * The behavior of the week, to start with. Any other can be picked for this
 * run, and more than one (R11.4); the run is credited to every one picked.
 */
function BehaviorWeek({ ctx, behaviorIds = null, onBehaviors = null }) {
  const [at, setAt] = useState(null);
  const [full, setFull] = useState(false);
  const weekly = ctx.org.weekly_behavior_id;
  const active = ctx.behaviors.filter((x) => !x.archived).slice().sort((a, c) => a.number - c.number);
  const known = (behaviorIds ?? []).filter((x) => active.some((y) => y.id === x));
  const picked = known.length ? known : [active.find((x) => x.id === weekly)?.id ?? active[0]?.id].filter(Boolean);
  const b = active.find((x) => x.id === (picked.includes(at) ? at : picked[0]));
  if (!b) return <p className="quiet">No {ctx.term.one} of the week yet. An admin picks one in Admin, Rotation.</p>;
  return (
    <div className="bweek">
      <div className="bweekpick">
        {picked.length > 1 && (
          <div className="tagrow" role="group" aria-label={`${ctx.term.Many} practiced`}>
            {picked.map((x) => { const y = active.find((z) => z.id === x); return (
              <button key={x} type="button" className="pill" aria-pressed={x === b.id} onClick={() => setAt(x)}>{String(y.number).padStart(2, '0')} {y.title}</button>
            ); })}
          </div>
        )}
        {onBehaviors && (
          <>
            <label className="meta" htmlFor="bweek-pick">{ctx.term.One}</label>
            <SearchPick id="bweek-pick" value={b.id} label={ctx.term.One}
              items={active.map((x) => ({ id: x.id, name: `${String(x.number).padStart(2, '0')} ${x.title}`, note: x.id === weekly ? 'this week' : null }))}
              onChange={(v) => { setAt(v); onBehaviors(picked.includes(v) ? picked : picked.map((x) => (x === b.id ? v : x))); }} />
            {picked.length < active.length && (
              <SearchPick label={`Practice another ${ctx.term.one} too`} placeholder="+ Another" compact
                items={active.filter((x) => !picked.includes(x.id)).map((x) => ({ id: x.id, name: `${String(x.number).padStart(2, '0')} ${x.title}` }))}
                onPick={(v) => { setAt(v); onBehaviors([...picked, v]); }} />
            )}
            {picked.length > 1 && <button type="button" className="xlink" onClick={() => { setAt(null); onBehaviors(picked.filter((x) => x !== b.id)); }}>Take this one off</button>}
          </>
        )}
      </div>
      <h3><BNum n={b.number} /> {b.title}</h3>
      {/* Its values and 6C, and what it means, always in view while it is practiced. */}
      <div className="tagrow" style={{ margin: '6px 0' }}>
        {(b.values ?? []).map((v) => <Tag key={v.id} type="value">{v.name}</Tag>)}
        {categoriesOf(b).map((c) => <Tag key={c} type="category">{c}</Tag>)}
      </div>
      {b.description && <p className="bweekdesc">{b.description}</p>}
      {b.quick_tip && <div className="rulebox"><div className="lbl">Try this</div><div className="val">{b.quick_tip}</div></div>}
      {b.hard_rule && <div className="rulebox"><div className="lbl">The rule that makes it real</div><div className="val">{b.hard_rule}</div></div>}
      {b.questions?.[0] && <p className="bigq">{b.questions[0]}</p>}
      <button type="button" className="xlink" aria-expanded={full} onClick={() => setFull(!full)}>
        {full ? 'Hide the full behavior ▴' : 'Show the full behavior ▾'}
      </button>
      {full && (
        <div className="bfull">
          {[['Coaching tips', b.coaching_tips], ['Teaching points', b.teaching_points], ['Questions for discussion', b.questions]]
            .filter(([, xs]) => (xs ?? []).length).map(([t, xs]) => (
              <div key={t}><div className="partlabel">{t}</div><ul>{xs.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
            ))}
          {b.failure_state && <><div className="partlabel">When we miss</div><p>{b.failure_state}</p></>}
        </div>
      )}
    </div>
  );
}

function Awards({ ctx }) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const since = Date.now() - 7 * DAY;
  const recent = (ctx.activity?.recognitions ?? []).filter((r) => new Date(r.created_at) > since);
  return (
    <>
      <p className="meta">Name one person and the behavior you saw. Each award posts to Recognize as soon as it is added.</p>
      <button type="button" className="capadd" onClick={() => setOpen(true)}>+ Award</button>
      {recent.length > 0 && (
        <ul className="plainlist">
          {recent.slice(0, 8).map((r) => <li key={r.id}><b>{r.recipient}</b> <span className="meta">from {r.author_name}{r.title ? ` · ${r.title}` : ''}</span></li>)}
        </ul>
      )}
      {open && <PostForm ctx={ctx} kind="recognition" toast={toast} onClose={() => setOpen(false)}
        onDone={() => { setOpen(false); ctx.refreshActivity(); }} />}
    </>
  );
}

/** Live, where what you typed stands, and who sees it. A failure is read out. */
export function SaveLine({ state, retry, who }) {
  return (
    <p className="meta">
      <span role="status">{state === 'error' && <>Not saved. <button type="button" className="xlink" onClick={retry}>Try again</button>. </>}</span>
      {state === 'saving' ? 'Saving… ' : state === 'saved' ? 'Saved. ' : ''}{who}
    </p>
  );
}

/** "Yesterday: …\nToday: …" back into each prompt's box; words under no prompt go in the first. */
function splitCheckIn(text, prompts) {
  const out = {};
  let at = prompts[0];
  for (const line of String(text ?? '').split('\n')) {
    const p = prompts.find((x) => line.toLowerCase().startsWith(`${x.toLowerCase()}:`));
    if (p) { at = p; out[p] = line.slice(p.length + 1).trim(); } else if (line.trim()) out[at] = out[at] ? `${out[at]}\n${line}` : line;
  }
  return out;
}

function CheckIn({ prompts, onNotes, initial = null, saving = null }) {
  const [a, setA] = useState(() => splitCheckIn(initial, prompts));
  const touched = useRef(false);
  // A saved answer (typed here or sent by email) fills the boxes, until you start typing.
  useEffect(() => { if (!touched.current && initial != null) setA(splitCheckIn(initial, prompts)); }, [initial]);
  const set = (p, v) => {
    touched.current = true;
    const next = { ...a, [p]: v };
    setA(next);
    onNotes?.(prompts.filter((x) => (next[x] ?? '').trim()).map((x) => `${x}: ${next[x].trim()}`).join('\n'));
  };
  return (
    <div className="checkin">
      {prompts.filter(Boolean).map((p) => (
        <label key={p} className="fl">{p}
          <textarea rows={2} value={a[p] ?? ''} onChange={(e) => set(p, e.target.value)} />
        </label>
      ))}
      {saving ? <SaveLine {...saving} /> : <p className="meta">Answers are saved with this run.</p>}
    </div>
  );
}

/**
 * Rating and recap, run like any other ritual, near the end of a session:
 * what came out of it so far, who else needs to hear, and a rating from 1 to
 * 10. Live, each person's rating saves for the session at once and the
 * numbers show once everyone in the room has rated; in a run on one screen,
 * the rating saves with the run.
 */
function RateRecap({ ctx, st, onNotes, live = null, added = [], onRate = null }) {
  const [tell, setTell] = useState(st.tell ?? '');
  const [own, setOwn] = useState({ rating: null, comment: '' });
  const labels = labelsFor(ctx.org);
  const mine = live ? live.mine : own;
  const setMine = (m) => { if (live) live.setMine(m); else { setOwn(m); onRate?.(m); push(tell, m); } };
  const push = (t, m) => onNotes?.([t.trim() && `Who else needs to hear: ${t.trim()}`, m?.rating && `Rating: ${m.rating} of 10`].filter(Boolean).join('\n'));
  const byId = Object.fromEntries((ctx.items ?? []).map((i) => [i.id, i]));
  const made = live
    ? (ctx.items ?? []).filter((i) => i.source_iteration_id === live.it.id && i.kind !== 'notice')
    : added.filter((x) => x.kind !== 'award').map((x) => byId[x.id] ?? x);
  const awards = added.filter((x) => x.kind === 'award').length;
  // Grouped by who owns it, so each person hears theirs; what nobody owns is called out.
  const owners = [...new Set(made.map((i) => i.owner_id).filter(Boolean))].sort((a, b) => personName(ctx, a).localeCompare(personName(ctx, b)));
  const groups = [...owners.map((id) => [id, personName(ctx, id), made.filter((i) => i.owner_id === id)]),
    ['none', 'No owner yet', made.filter((i) => !i.owner_id)]].filter(([, , list]) => list.length);
  const rated = live?.ratings.some((r) => r.user_id === ctx.userId);
  const [ideas, setIdeas] = useState(false);
  return (
    <div className="raterecap">
      <h4>What came out of it</h4>
      {live?.it?.id && <Suspense fallback={null}><BoardRecap ctx={ctx} iteration={live.it} onFound={setIdeas} /></Suspense>}
      {made.length ? groups.map(([id, name, list]) => (
        <div key={id} className="madeby">
          <b className={id === 'none' ? 'noowner' : undefined}>{name}</b>
          <ul className="plainlist">
            {list.map((i) => <li key={i.id}><span className={`kindtag k-${i.kind}`}>{labels[i.kind]?.one ?? i.kind}</span> {i.title}</li>)}
          </ul>
        </div>
      )) : !ideas && <p className="quiet">Nothing raised in this session yet. The + buttons add it here.</p>}
      {awards > 0 && <p className="meta">{awards} {awards === 1 ? 'award' : 'awards'} given.</p>}
      {live?.tell && <WhoHears ctx={ctx} live={live} usual={st.tell} />}
      {!live && (
        <>
          <label className="fl" htmlFor="wu-tell">Who else needs to hear</label>
          <input id="wu-tell" type="text" value={tell} onChange={(e) => { setTell(e.target.value); push(e.target.value, own); }} />
        </>
      )}
      <h4>How was this session?</h4>
      <div className="rate10" role="group" aria-label="Your rating, 1 to 10">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button key={n} type="button" className="pill" aria-pressed={mine.rating === n} onClick={() => setMine({ ...mine, rating: n })}>{n}</button>
        ))}
      </div>
      <label className="fl" htmlFor="rr-comment">A comment for the facilitator, optional</label>
      <textarea id="rr-comment" rows={2} value={mine.comment} onChange={(e) => setMine({ ...mine, comment: e.target.value })} />
      {live ? (
        <>
          <div className="btnrow">
            <button className="btn small" onClick={live.rate}>{rated ? 'Change my rating' : 'Rate it'}</button>
            {live.err && <span className="modalnote" role="alert"><span>{live.err}</span></span>}
          </div>
          {live.shown.length ? (
            <p className="meta">Average {(live.shown.reduce((a, r) => a + r.rating, 0) / live.shown.length).toFixed(1)} from {live.shown.length}: {live.shown.map((r) => `${live.nameOf(r.user_id)} ${r.rating}`).join(', ')}.</p>
          ) : <p className="meta">The numbers show once everyone in the room has rated{live.isLead ? ', or when you show them' : ''}.{live.isLead && live.ratings.length ? ` ${live.ratings.length} of ${live.inRoom} in.` : ''}</p>}
          {live.isLead && live.ratings.some((r) => r.comment) && (
            <ul className="plainlist">{live.ratings.filter((r) => r.comment).map((r) => <li key={r.user_id}><b>{live.nameOf(r.user_id)}</b> ({r.rating}): {r.comment}</li>)}</ul>
          )}
          {live.isLead && !live.it.rating_closed_at && !live.shown.length && live.ratings.length > 0 && (
            <button className="btn ghost small" onClick={live.close}>Show the numbers</button>
          )}
        </>
      ) : <p className="meta">Your rating is saved with the run.</p>}
    </div>
  );
}

/** The people a saved name stands for: a team, a rhythm, or everyone in the rhythms that run a system. */
function peopleOf(ctx, name) {
  const same = (x) => String(x?.name ?? '').trim().toLowerCase() === String(name ?? '').trim().toLowerCase();
  if (!name?.trim()) return [];
  const teamOf = (id) => (ctx.teamMembers ?? []).filter((m) => m.team_id === id && !m.left_on).map((m) => m.user_id);
  const team = (ctx.teams ?? []).find(same);
  if (team) return teamOf(team.id);
  const sys = (ctx.systems ?? []).find(same);
  const rhythms = (ctx.rhythms ?? []).filter((r) => !r.archived && (same(r) || (sys && r.system_category_id === sys.id)));
  return [...new Set(rhythms.flatMap((r) => (r.audience === 'team' ? teamOf(r.team_id) : (r.people ?? []).map((p) => p.user_id))))];
}

/**
 * Who else needs to hear, picked by whoever leads. When the session ends they
 * are named in a comment on its recap, so it reaches their Inbox.
 */
function WhoHears({ ctx, live, usual }) {
  const t = live.it.tell ?? {};
  const people = t.people ?? [];
  const [note, setNote] = useState(t.note ?? '');
  const put = (patch) => live.tell({ people, note, ...patch });
  const add = (ids) => put({ people: [...new Set([...people, ...ids])].filter((x) => x !== ctx.userId) });
  const others = peopleOf(ctx, usual).filter((x) => x !== ctx.userId && !people.includes(x));
  return (
    <>
      <h4>Who else needs to hear</h4>
      {people.length > 0 && (
        <div className="tagrow">
          {people.map((id) => <button key={id} type="button" className="pill small" title="Take off" aria-label={`Take off ${live.nameOf(id)}`} onClick={() => put({ people: people.filter((x) => x !== id) })}>{live.nameOf(id)} ✕</button>)}
        </div>
      )}
      <div className="btnrow">
        <PersonPicker ctx={ctx} exclude={[...people, ctx.userId]} onPick={(p) => add([p.user_id])} teams={pickableTeams(ctx)} onTeam={(x) => add(x.ids)} placeholder="Add a person or a team…" label="Who else needs to hear" />
        {others.length > 0 && <button type="button" className="btn ghost small" onClick={() => add(others)}>Add {usual} ({others.length})</button>}
      </div>
      {people.length > 0 && (
        <>
          <label className="fl" htmlFor="wh-note">What to tell them, optional</label>
          <input id="wh-note" type="text" className="field" value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => put({})} />
          <p className="meta">When the session ends, a comment on its recap names them, so it's in their Inbox.</p>
        </>
      )}
    </>
  );
}

function Links({ st }) {
  const links = (st.links ?? []).filter((l) => l.url);
  return (
    <>
      <p className="meta">Are you coming?</p>
      {links.length
        ? <ul className="plainlist">{links.map((l, i) => <li key={i}><a href={l.url} target="_blank" rel="noreferrer">{l.label || l.url}</a></li>)}</ul>
        : <p className="quiet">No links yet. Edit the ritual to add them.</p>}
    </>
  );
}

/**
 * Coaching remembers: action items this ritual raised before between the same
 * people, the open ones and those finished since last time. In a one-to-one or
 * a run on its own, and only when someone else is in it.
 */
function SamePeople({ ctx, ritual }) {
  const run = useSessionRun();
  const [open, setOpen] = useState(null);
  const others = run ? [...run.people].filter((u) => u !== ctx.userId) : [];
  const show = !!run && (run.oneToOne || run.solo) && others.length > 0;
  useEffect(() => { if (show) ctx.ensure?.('history')?.catch?.(() => {}); }, [show]);
  if (!show) return null;
  const labels = labelsFor(ctx.org);
  // An item from before it noted its ritual counts by the session it came from.
  const runs = new Set((ctx.activity?.iterations ?? []).filter((x) => x.ritual_id === ritual.id).flatMap((x) => [x.id, x.parent_id]).filter(Boolean));
  const inIt = (u) => !!u && run.people.has(u);
  const rows = (ctx.items ?? []).filter((i) => i.kind === 'commitment' && !i.archived
    && (i.source_ritual_id ? i.source_ritual_id === ritual.id : runs.has(i.source_iteration_id))
    && inIt(i.owner_id) && inIt(i.requested_by ?? i.created_by)
    && (isOpen(i) || (run.lastAt && String(i.closed_at ?? '') >= String(run.lastAt))));
  const other = others.length === 1 ? others[0] : null;
  return (
    <div className="samepeople">
      <div className="partlabel">{labels.commitment.many} from before</div>
      <ItemTable ctx={ctx} kind="commitment" rows={rows} labels={labels} onOpen={setOpen}
        add={<button type="button" className="capadd" onClick={() => setOpen({ seed: { kind: 'commitment', level: run.oneToOne || other ? 'person' : 'org', requested_by: other, title: '' } })}>+ {labels.commitment.one}</button>}
        empty="Nothing open from last time." />
      <OpenItem ctx={ctx} open={open} onClose={() => setOpen(null)} onSaved={(saved) => { if (open.seed && saved?.id) run.added(saved); ctx.refreshItems(); }} />
    </div>
  );
}

/** Issues, commitments, decisions: the same lists as the Execute tabs. */
function SessionItems({ ctx, k, st, ownerOk = () => true }) {
  const [open, setOpen] = useState(null);
  const run = useSessionRun();
  const ours = k === 'commitments' && st.from === 'sessions' && !!run;
  const [src, setSrc] = useState('sessions');
  useEffect(() => { if (ours) ctx.ensure?.('history')?.catch?.(() => {}); }, [ours]);
  const labels = labelsFor(ctx.org);
  const view = st.view ?? null;
  // The saved sort, unless a whole saved view comes with its own.
  const sorted = view ?? (k === 'issues' ? { sort: st.high_first === false ? { key: 'created_at', dir: 1 } : { key: 'priority', dir: 1 } } : null);
  const day = today();
  const items = (ctx.items ?? []).filter((i) => !i.archived && ownerOk(i.owner_id));
  const mine = (i) => i.owner_id === ctx.userId || i.created_by === ctx.userId;
  const scoped = (i) => !view?.scope || view.scope === 'all' || mine(i);
  let kind = 'issue';
  let rows = [];
  if (k === 'issues') {
    rows = items.filter((i) => i.kind === 'issue' && scoped(i) && (isOpen(i) || (view?.showSolved && i.state === 'solved') || (view?.showDropped && i.state === 'dropped')))
      .filter((i) => !st.type?.length || [st.type].flat().includes(i.issue_type ?? 'blocker'))
      .filter((i) => !st.theme_id || i.theme_id === st.theme_id)
      .filter((i) => st.raised !== 'today' || String(i.created_at ?? '').slice(0, 10) === day);
  } else if (k === 'commitments' || k === 'status_request') {
    kind = 'commitment';
    const weekAgo = new Date(Date.now() - 7 * DAY).toISOString().slice(0, 10);
    // Due since the last session: the week to today, done or not, so the room
    // can say which were kept. Due today: today or overdue, still open.
    rows = ours ? items.filter((i) => i.kind === 'commitment' && (src === 'sessions'
      // What these sessions made and is still open, or was finished since the last one.
      ? run.fromSessions(i) && (isOpen(i) || !run.lastAt || String(i.closed_at ?? '') >= String(run.lastAt))
      : isOpen(i) && (!run.pair || run.people.has(i.owner_id))))
      : items.filter((i) => i.kind === 'commitment' && scoped(i))
      .filter((i) => view ? (view.showClosed || isOpen(i))
        : k === 'status_request' ? mine(i) && isOpen(i)
          : st.due === 'today' ? isOpen(i) && i.due_on && i.due_on <= day
            : st.due === 'open' ? isOpen(i)
              : i.due_on && i.due_on <= day && (i.due_on >= weekAgo || isOpen(i)));
  } else if (k === 'headlines') {
    kind = 'decision';
    const monthAgo = new Date(Date.now() - 30 * DAY).toISOString();
    rows = items.filter((i) => i.kind === 'decision' && scoped(i) && (view || String(i.created_at ?? '') >= monthAgo));
  } else if (k === 'items_owned') {
    kind = 'commitment';
    rows = items.filter((i) => ['commitment', 'issue', 'decision'].includes(i.kind) && String(i.created_at ?? '').slice(0, 10) === day && isOpen(i));
  }
  return (
    <>
      {k === 'status_request' && <p className="meta">Each owner updates their own. Here: yours.</p>}
      {k === 'items_owned' && <p className="meta">What people now own from today. By email, each person gets their own once rhythms are on.</p>}
      {k === 'items_owned'
        ? (rows.length ? <ul className="plainlist">{rows.map((i) => <li key={i.id}><span className={`kindtag k-${i.kind}`}>{labels[i.kind].one}</span> {i.title} <span className="meta">· {personName(ctx, i.owner_id)}</span></li>)}</ul>
          : <p className="quiet">Nothing new owned today yet. What people take on in this session shows here.</p>)
        : k === 'issues' ? <IssueBoard ctx={ctx} rows={rows} st={st} onOpen={setOpen} table={<ItemTable ctx={ctx} kind={kind} rows={rows} labels={labels} onOpen={setOpen} view={sorted} />} />
          : ours ? (
            <ItemTable ctx={ctx} kind={kind} rows={rows} labels={labels} onOpen={setOpen}
              lead={<div className="seg small" role="group" aria-label={`Which ${labels.commitment.many.toLowerCase()}`}>
                <button type="button" aria-pressed={src === 'sessions'} onClick={() => setSrc('sessions')}>{run.pair ? 'From our one-to-ones' : 'From these sessions'}</button>
                <button type="button" aria-pressed={src === 'all'} onClick={() => setSrc('all')}>{run.pair ? 'All of ours' : 'All open'}</button>
              </div>}
              add={<button type="button" className="capadd" onClick={() => setOpen({ seed: { kind: 'commitment', level: run.oneToOne ? 'person' : 'org', requested_by: run.pair ?? null, title: '' } })}>+ {labels.commitment.one}</button>}
              empty={src === 'sessions' ? `Nothing yet from ${run.pair ? 'your one-to-ones' : 'these sessions'}. Add what you each promise here, and it's on this list next time.` : undefined} />
          ) : <ItemTable ctx={ctx} kind={kind} rows={rows} labels={labels} onOpen={setOpen} view={view} />}
      <OpenItem ctx={ctx} open={open} onClose={() => setOpen(null)} onSaved={(saved) => { if (open.seed && saved?.id) run?.added(saved); ctx.refreshItems(); }} />
    </>
  );
}
