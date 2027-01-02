import Section from '../components/Section.jsx';
import SessionOutputs, { isHowto } from '../components/sessionOutputs.jsx';
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Icon } from '../components/icons.jsx';
import {
  getStory, getRecognition, getIteration, getAwardGrant, getRitual, listIterations,
  updateRitual, setRitualBehaviors, setRitualSystems, listSessionPeople, listItemEventsBetween, listRatings, listRatingsShown, listAnswers, lastEmailed, rateSession
} from '../lib/api.js';
import { Tag, BNum, N, BehaviorTag, Avatar, findPerson, Emailed, ItemHead, MoreMenu, RunMenu, copyLink, Loading } from '../components/ui.jsx';
import { recordLink } from '../lib/socialKinds.js';
import { categoriesOf } from '../lib/categories.js';
import { GoldStar } from '../components/badges.jsx';
import { RecordShell, PracticeFrame, SideBox, TiedBox } from '../components/RecordShell.jsx';
import { AskButton } from '../components/DecideAsync.jsx';
import { clickOpen } from '../components/ListSocial.jsx';
import { RitualChanges } from '../components/BehaviorThread.jsx';
import { HighlightList } from '../components/Highlights.jsx';
export { TiedPage } from '../components/RecordShell.jsx';
import { storyAbout } from '../lib/ties.js';
import { Rich } from '../components/RichText.jsx';
import { plainText } from '../lib/format.js';
import { liveAudience } from '../lib/teams.js';
import { ItemRow, labelsFor, personName, useMilesLines } from '../components/items.jsx';
import { SessionCapture } from '../components/Capture.jsx';
import { canCapture } from '../../supabase/functions/_shared/capture.js';
import { useToast } from '../components/ui.jsx';
import { RecordActions } from '../components/records.jsx';
import { RecordEditor } from './RecordEditor.jsx';
import { filterOf } from '../components/FilterView.jsx';
import { useRecent } from '../components/listTools.jsx';
import { fmtDay, fmtDayTime, fmtClock } from '../lib/dates.js';
import OpenItem from '../components/OpenItem.jsx';
import { ShareDialog, PostForm, GiveAward, AwardBody, AwardEmail, RitualForm, RecordIteration, PlacementForm, RhythmEmail, HeldNote } from '../components/lazy.jsx';
import { dropRitual, dropPlacement } from '../components/dropThings.js';
import { isOneToOne, isOwnTime, agendaOf, canStart, launchHeld } from '../lib/agenda.js';
import LaunchNote from '../components/LaunchNote.jsx';
import SituationsEdit from '../components/SituationsEdit.jsx';
import { goLive, AsyncStart } from '../components/startSession.jsx';
import { Attachments } from '../components/Attachments.jsx';

/** Shared header: the behavior a record belongs to, with its description. */
function BehaviorHeader({ behavior: given, ctx }) {
  if (!given) return null;
  // The app's own copy carries values and 6Cs; a record's embedded one may not.
  const behavior = ctx.behaviors.find((b) => b.id === given.id) ?? given;
  return (
    <div className="recordhead">
      <h2 className="recordbehavior"><BNum n={behavior.number} /> {behavior.title}</h2>
      <div className="tagrow">
        {(behavior.values ?? []).map((v) => <Tag key={v.id} type="value">{v.name}</Tag>)}
        {categoriesOf(behavior).map((c) => <Tag key={c} type="category">{c}</Tag>)}
      </div>
      <p className="recorddesc">{behavior.description}</p>
      <button className="btn ghost small" onClick={() => ctx.openBehavior(behavior.id)}>
        Open the full {ctx.term.one}
      </button>
    </div>
  );
}

/** A record's page before there is a record: still loading, or gone. */
const Missing = ({ row, what }) => (row === undefined ? <Loading page /> : <div className="empty">That {what} is no longer here.</div>);

function useRecord(loader, id) {
  const [row, setRow] = useState(undefined);
  const [version, setVersion] = useState(0);
  useEffect(() => { loader(id).then(setRow).catch(() => setRow(null)); }, [id, version]);
  return [row, () => setVersion((v) => v + 1)];
}

/**
 * Edit, publish and delete at the top of a record's own page, for whoever
 * may. Deleting returns to wherever the record was opened from.
 */
function RecordTools({ ctx, kind, row, reload, extra }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  // Email it, the same on every record that can be emailed, with when it last went.
  const mailable = ['story', 'recognition'].includes(kind) && !row.is_draft;
  const [sharing, setSharing] = useState(false);
  const [emailed, setEmailed] = useState(null);
  const loadEmailed = () => { if (mailable) lastEmailed(kind, row.id).then(setEmailed).catch(() => {}); };
  useEffect(loadEmailed, [row.id]);
  return (
    <>
      <div className="btnrow recordtools">
        {emailed && <Emailed at={emailed.sent_at} n={emailed.recipients} />}
        {extra}
        <RecordActions ctx={ctx} kind={kind} row={row} toast={toast}
          onEdit={() => setEditing(true)} onChanged={reload} onDeleted={ctx.back}
          more={[mailable && { label: 'Email it', onClick: () => setSharing(true) }]} />
      </div>
      {editing && (
        <RecordEditor ctx={ctx} kind={kind} row={row} toast={toast}
          onClose={() => setEditing(false)} onDone={() => { setEditing(false); reload(); }} />
      )}
      {sharing && <ShareDialog ctx={ctx} kind={kind} record={row} toast={toast} onClose={() => { setSharing(false); setTimeout(loadEmailed, 1500); }} />}
    </>
  );
}

const when = fmtDayTime;

export function StoryPage({ ctx, id }) {
  const [story, reload] = useRecord(getStory, id);
  if (!story) return <Missing row={story} what="story" />;
  const a = storyAbout(ctx, story);
  const about = a?.kind === 'behavior' ? a.behavior?.title : a?.title;
  return (
    <RecordShell ctx={ctx} kind="story" id={id} date={story.created_at} title={about ? `A story about ${about}` : 'A story'}
      actions={<RecordTools ctx={ctx} kind="story" row={story} reload={reload} />}
      extraRelated={!story.is_draft && <MakeFrom ctx={ctx} from={{ kind: 'story', id }} />}>
      <Rich className="recordbody" text={story.body} />
      <Attachments files={story.story_attachments ?? []} />
    </RecordShell>
  );
}

export function RecognitionPage({ ctx, id }) {
  const [rec, reload] = useRecord(getRecognition, id);
  if (!rec) return <Missing row={rec} what="recognition" />;
  return (
    <RecordShell ctx={ctx} kind="recognition" id={id} date={rec.created_at} title={rec.title || `Recognition of ${rec.recipient}`}
      actions={<RecordTools ctx={ctx} kind="recognition" row={rec} reload={reload} />}
      extraRelated={!rec.is_draft && <MakeFrom ctx={ctx} from={{ kind: 'recognition', id }} recipientId={rec.recipient_user_id} behaviorId={rec.behavior_id} text={plainText(rec.body)} award />}>
      <div className="recordwho who2">
        <Avatar person={findPerson(ctx.people, { id: rec.recipient_user_id, name: rec.recipient })} name={rec.recipient} size={36} />
        <h3 className="recordwho" style={{ margin: 0 }}>{rec.recipient_user_id && <GoldStar size={16} />} {rec.recipient}</h3>
      </div>
      <Rich className="recordbody" text={rec.body} />
      <Attachments files={rec.attachments ?? []} />
    </RecordShell>
  );
}

/**
 * Write the story, or give an award, from this record: the new one remembers
 * what led to it, so Related shows the chain.
 */
export function MakeFrom({ ctx, from, recipientId = null, behaviorId = null, text = '', award = false }) {
  const toast = useToast();
  const [open, setOpen] = useState(null);
  const canAward = award && (ctx.awardTypes ?? []).some((a) => a.active !== false) && ctx.canLead;
  return (
    <div className="btnrow shellmake">
      {from.kind !== 'story' && <button type="button" className="capadd" onClick={() => setOpen('story')}>+ Story</button>}
      {canAward && <button type="button" className="capadd" onClick={() => setOpen('award')}>+ Award</button>}
      {open === 'story' && <PostForm ctx={ctx} kind="story" seed={{ from, behaviorId, body: text }} toast={toast} onClose={() => setOpen(null)} onDone={() => { setOpen(null); ctx.reload?.(); }} />}
      {open === 'award' && <GiveAward ctx={ctx} seed={{ from, recipientId, citation: text }} onClose={() => setOpen(null)} onDone={() => setOpen(null)} />}
    </div>
  );
}

/** An award as its own page, in the same shell as every record. */
export function AwardPage({ ctx, id }) {
  const [grant, reload] = useRecord(getAwardGrant, id);
  if (!grant) return <Missing row={grant} what="award" />;
  return (
    <RecordShell ctx={ctx} kind="award" id={id} date={grant.granted_at} title={grant.award?.name ?? 'Award'}
      actions={<RecordTools ctx={ctx} kind="award" row={grant} reload={reload} extra={!grant.is_draft && <AwardEmail ctx={ctx} grant={grant} />} />}
      extraRelated={!grant.is_draft && <MakeFrom ctx={ctx} from={{ kind: 'award', id }} text={grant.citation} />}>
      <AwardBody ctx={ctx} grant={grant} />
    </RecordShell>
  );
}

// What the council pulse noted in a session; it draws nothing when there's none.
const CouncilNotes = lazy(() => import('../components/CouncilPulse.jsx').then((m) => ({ default: m.CouncilNotes })));

export function IterationPage({ ctx, id }) {
  const [it, reload] = useRecord(getIteration, id);
  const rated = useShownRatings(id);
  if (!it) return <Missing row={it} what="session" />;

  const own = isOwnTime((ctx.allSystems ?? ctx.systems ?? []).find((x) => x.id === it.system_category_id),
    it.system_category_id ? null : (ctx.allRituals ?? ctx.rituals ?? []).find((x) => x.id === it.ritual_id));
  // An open async run: who's responded goes after the notes.
  const roomLater = !!it.async_until && it.status === 'open';
  const howto = isHowto(it);
  return (
    <RecordShell ctx={ctx} kind="iteration" id={id} date={it.held_at} title={howto ? `Write how to practice each ${ctx.term.one}` : it.system?.name ?? it.ritual?.name ?? 'Session'}
      marker={`Recap · ${it.system ? 'System session' : it.parent_id ? 'Ritual in a session' : 'Ritual run'}`}
      actions={<RecordTools ctx={ctx} kind="iteration" row={it} reload={reload} />}
      detail={rated && <p className="meta">Rating <b>{rated.average}</b> from {rated.n} {rated.n === 1 ? 'person' : 'people'}</p>}
      lead={<SessionItems ctx={ctx} iteration={it} />}
      sections={<>
        {it.system && !howto && <Section k="session.ran" title="What ran"><div className="recordpanel"><SessionRun ctx={ctx} it={it} reload={reload} roomLater={roomLater} /></div></Section>}
        {it.behaviors?.length > 0 && <Section k="session.practiced" title={`${ctx.term.Many} practiced`}><Practiced ctx={ctx} it={it} /></Section>}
        {!it.parent_id && <HighlightList ctx={ctx} iterationId={it.id} />}
        <Suspense fallback={null}><CouncilNotes ctx={ctx} iterationId={it.id} /></Suspense>
        {canCapture(ctx.org) && (ctx.canLead || it.recorded_by === ctx.userId || it.run_by === ctx.userId) && !it.is_draft && it.status !== 'live' && <SessionCapture ctx={ctx} it={it} onChanged={reload} />}
        {(it.async_until || own || (!it.parent_id && it.status !== 'live')) && <SessionAnswers ctx={ctx} it={it} live={!it.async_until && !own} />}
        {roomLater && it.system && <Section k="session.room" title="Who has responded"><SessionRoom ctx={ctx} it={it} /></Section>}
        {!howto && <SessionRatings ctx={ctx} it={it} />}
      </>}>
      <div className="recordpanel">
        {it.system ? (
          <>
            {it.system.artifact && <p className="meta">{it.system.artifact} / {it.system.cadence}</p>}
            {it.system.template && <Rich text={it.system.template} />}
          </>
        ) : (
          <>
            {it.run_seconds != null && <p className="meta">Ran {fmtClock(it.run_seconds)}{it.ritual?.minutes ? ` of a suggested ${it.ritual.minutes} min` : ''}.</p>}
            {it.parent_id && (
              <p className="meta">
                Part of a{' '}
                <button className="linkbtn" onClick={() => ctx.openRecord('iteration', it.parent_id)}>
                  {it.parentSystem?.name ?? 'system'} session
                </button>.
              </p>
            )}
            {it.ritual && (
              <button className="btn ghost small" onClick={() => ctx.openRecord('ritual', it.ritual.id)}>
                Open the ritual
              </button>
            )}
          </>
        )}
      </div>

      {it.system && !it.parent_id && !howto && <RatePrompt ctx={ctx} it={it} />}
      {(it.run_seconds != null || (it.run_by_name && it.run_by !== it.recorded_by)) && (
        <p className="meta">{it.run_seconds != null ? `Ran ${fmtClock(it.run_seconds)}. ` : ''}{it.run_by_name && it.run_by !== it.recorded_by ? `Recorded by ${it.recorded_by_name}.` : ''}</p>
      )}
      {/* With no notes, hidden where the session made something: the output below says what came of it. */}
      <div className={it.notes ? undefined : 'nonotes'}>
        <h4 className="recaphead">Notes</h4>
        {it.notes
          ? <Rich text={it.notes} className="recordbody" />
          : <p className="quiet">No notes were written for this run.</p>}
      </div>
      <Attachments files={it.attachments ?? []} />
    </RecordShell>
  );
}

/**
 * The wrap-up email's "Rate the session" lands here: anyone it was for who
 * hasn't rated can, for two weeks after.
 */
function RatePrompt({ ctx, it }) {
  const [ask, setAsk] = useState(false);
  const [rating, setRating] = useState(null);
  const [comment, setComment] = useState('');
  const toast = useToast();
  useEffect(() => {
    if (it.is_draft || ['live', 'open'].includes(it.status) || Date.now() - new Date(it.held_at) > 14 * 86400000) return;
    Promise.all([listSessionPeople(it.id), listRatings(it.id)]).then(([room, rated]) => {
      const seat = (room ?? []).find((x) => x.user_id === ctx.userId)?.status;
      const audience = liveAudience(ctx, it);
      const wasFor = seat ? !['absent', 'absent_notice'].includes(seat) : !audience || audience.has(ctx.userId);
      setAsk(wasFor && !(rated ?? []).some((x) => x.user_id === ctx.userId));
    }).catch(() => {});
  }, [it.id]);
  if (!ask) return null;
  const send = async () => {
    try { await rateSession(it.id, rating, comment); toast('Thanks. Your rating is in.'); setAsk(false); } catch (e) { toast(e.message); }
  };
  return (
    <div className="rateprompt raterecap">
      <h4>How was this session?</h4>
      <div className="rate10" role="group" aria-label="Your rating, 1 to 10">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <button key={n} type="button" className="pill" aria-pressed={rating === n} onClick={() => setRating(n)}>{n}</button>)}
      </div>
      <label className="fl" htmlFor="rp-comment">A comment for the facilitator, optional</label>
      <textarea id="rp-comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
      <button type="button" className="btn small" disabled={!rating} onClick={send}>Rate it</button>
    </div>
  );
}

/**
 * An async run's answers, ritual by ritual, and how many responded: it counts
 * as held when at least half the people it was for did. A live run's
 * check-ins show the same way, only when something was written.
 */
function SessionAnswers({ ctx, it, live = false }) {
  const [rows, setRows] = useState([]);
  useEffect(() => { listAnswers(it.id).then(setRows).catch(() => setRows([])); }, [it.id]);
  const rituals = (it.live_blocks ?? []).map((b) => (ctx.allRituals ?? ctx.rituals).find((r) => r.id === b.ritual_id)).filter(Boolean);
  const closed = it.status === 'closed';
  if (live && !rituals.some((r) => rows.some((a) => a.ritual_id === r.id))) return null;
  return (
    <Section k="session.answers" title={live ? 'Check-ins' : 'Answers'}>
      {it.async_until && <p className="meta">
        Run on everyone's own time, {closed ? `closed ${when(it.ended_at ?? it.async_until)}` : `open until ${when(it.async_until)}`}.
        {it.async_invited ? ` ${it.async_responded ?? new Set(rows.map((r) => r.user_id)).size} of ${it.async_invited} responded${closed && (it.async_responded ?? 0) * 2 < it.async_invited ? ', fewer than half, so it does not count as held' : ''}.` : ''}
      </p>}
      {rituals.map((r) => {
        const mine = rows.filter((a) => a.ritual_id === r.id);
        if (!mine.length) return null;
        return (
          <div key={r.id} className="block">
            <h4>{r.name}</h4>
            <ul className="plainlist">{mine.map((a) => <li key={a.user_id}><b>{personName(ctx, a.user_id)}</b>: <span style={{ whiteSpace: 'pre-wrap' }}>{a.answer}</span></li>)}</ul>
          </div>
        );
      })}
      {!rows.length && <p className="quiet">{it.async_until ? 'Nobody answered.' : 'Nothing written.'}</p>}
    </Section>
  );
}

/** The average and how many rated, once they show (the same rule as the Ratings section); null before. */
function useShownRatings(id) {
  const [shown, setShown] = useState([]);
  useEffect(() => { let live = true; setShown([]); listRatingsShown(id).then((r) => live && setShown(r ?? [])).catch(() => {}); return () => { live = false; }; }, [id]);
  return shown.length ? { average: (shown.reduce((a, x) => a + x.rating, 0) / shown.length).toFixed(1), n: shown.length } : null;
}

/**
 * The session's ratings from its Rating and recap: the average and each
 * person's number once they show, and the comments for whoever led it.
 */
function SessionRatings({ ctx, it }) {
  const [r, setR] = useState(null);
  useEffect(() => {
    Promise.all([listRatingsShown(it.id), listRatings(it.id)]).then(([shown, all]) => setR({ shown, all })).catch(() => setR(null));
  }, [it.id]);
  if (!r || (!r.shown.length && !r.all.length)) return null;
  const comments = r.all.filter((x) => x.comment);
  return (
    <Section k="session.ratings" title="Ratings">
      {r.shown.length
        ? <p>Average <b>{(r.shown.reduce((a, x) => a + x.rating, 0) / r.shown.length).toFixed(1)}</b> from {r.shown.length}: {r.shown.map((x) => `${personName(ctx, x.user_id)} ${x.rating}`).join(', ')}.</p>
        : <p className="meta">The numbers show once everyone in the room has rated, or the facilitator shows them.</p>}
      {comments.length > 0 && (
        <ul className="plainlist">{comments.map((x) => <li key={x.user_id}><b>{personName(ctx, x.user_id)}</b> ({x.rating}): {x.comment}</li>)}</ul>
      )}
    </Section>
  );
}

/**
 * What a system session ran, in agenda order, with each ritual's time; and
 * its After rituals, each done or still open, with Run It Here to do it now.
 */
/**
 * After the agenda: the fundamentals the session practiced, as pills; and the
 * fundamental of the week in full, only when its practice ran in this session.
 */
function Practiced({ ctx, it }) {
  const rit = (id) => (ctx.allRituals ?? ctx.rituals).find((r) => r.id === id);
  const weekRan = !!(it.ritual?.applies_to_all || (it.included ?? []).some((k) => rit(k.ritualId)?.applies_to_all));
  const week = weekRan ? (it.behaviors ?? []).find((b) => b.id === ctx.org.weekly_behavior_id) ?? null : null;
  if (!it.behaviors?.length) return null;
  return (
    <div className="recapsec">
      {week && <><div className="partlabel">{ctx.term.One} of the week, practiced</div><BehaviorHeader behavior={week} ctx={ctx} /></>}
      <div className="partlabel">{ctx.term.Many} practiced</div>
      <div className="tagrow">
        {it.behaviors.map((b) => <BehaviorTag key={b.id} behavior={b} onClick={() => ctx.openBehavior(b.id)} />)}
      </div>
    </div>
  );
}

/** Who was invited and who was in the room, from a rhythm's session. */
function SessionRoom({ ctx, room: given = null, it = null }) {
  const [loaded, setLoaded] = useState([]);
  useEffect(() => { if (!given && it) listSessionPeople(it.id).then(setLoaded).catch(() => setLoaded([])); }, [it?.id]);
  const room = given ?? loaded;
  const names = (sts) => room.filter((x) => sts.includes(x.status)).map((x) => personName(ctx, x.user_id)).join(', ');
  return (
    <>
      {room.length > 0 && (
        <div className="recaproom">
          {[['present', 'In the room'], ['late', 'Arrived late'], ['early', 'Left early'], ['absent_notice', 'Absent, told us'], ['absent', 'Absent'], ['invited', 'Not marked']].map(([st, t]) => {
            const who = names([st]);
            if (!who && !['present', 'absent'].includes(st)) return null;
            const none = !who && st === 'absent' && !names(['absent_notice']);
            if (!who && !none && st === 'absent') return null;
            return (
              <div key={st} className="recaprow">
                <span className={`att at-${st}`} aria-hidden="true" />
                <span className="recapk">{t}</span>
                <span>{who || (st === 'absent' ? 'None' : 'Nobody marked')}</span>
              </div>
            );
          })}
          <p className="meta">{room.filter((x) => ['present', 'late', 'early'].includes(x.status)).length} of {room.length} invited were in the room.</p>
        </div>
      )}
    </>
  );
}

function SessionRun({ ctx, it, reload, roomLater = false }) {
  const [run, setRun] = useState(null);
  const [mailing, setMailing] = useState(null);
  // Who was invited and who was in the room, from a rhythm or marked in the session.
  const [room, setRoom] = useState([]);
  useEffect(() => { listSessionPeople(it.id).then(setRoom).catch(() => setRoom([])); }, [it.id]);
  const rhythm = it.rhythm_id ? (ctx.rhythms ?? []).find((r) => r.id === it.rhythm_id) : null;
  const toast = useToast();
  const agenda = agendaOf(ctx, it.system_category_id).filter((x) => !x.ritual.archived || (it.included ?? []).some((k) => k.ritualId === x.ritual.id));
  const kids = it.included ?? [];
  const kidFor = (rid) => kids.find((k) => k.ritualId === rid);
  const inMeeting = agenda.filter((x) => x.part === 'meeting');
  const after = agenda.filter((x) => x.part === 'after');
  const before = agenda.filter((x) => x.part === 'before');
  // What ran before this session: each Before ritual's latest run for this rhythm in the weeks leading up to it.
  const ranBefore = (rid) => (ctx.activity?.iterations ?? [])
    .filter((k) => k.ritual_id === rid && !k.parent_id && (it.rhythm_id ? k.rhythm_id === it.rhythm_id : true)
      && String(k.held_at) <= String(it.held_at) && new Date(it.held_at) - new Date(k.held_at) < 45 * 86400000)
    .sort((a, b) => String(b.held_at).localeCompare(String(a.held_at)))[0];
  const onDate = it.scheduled_for ?? String(it.held_at).slice(0, 10);
  const meetingIds = new Set(inMeeting.map((x) => x.ritual.id));
  const afterIds = new Set(after.map((x) => x.ritual.id));
  // Runs that aren't on the agenda now (the weekly practice, or a ritual since moved).
  const extra = kids.filter((k) => !meetingIds.has(k.ritualId) && !afterIds.has(k.ritualId));
  const planned = inMeeting.reduce((a, x) => a + (x.min ?? 0), 0);
  const ran = (k, min) => (k ? <span className="meta">{k.runSeconds != null ? `${fmtClock(k.runSeconds)}${min ? ` of ${min}:00` : ''}` : 'ran'}</span> : <span className="meta">not run</span>);
  return (
    <div className="sessionrun">
      <p className="meta">
        {it.run_seconds != null ? <>Session ran <b>{fmtClock(it.run_seconds)}</b>{planned ? ` of ${planned} min planned` : ''}. </> : null}
        {kids.length} {kids.length === 1 ? 'ritual' : 'rituals'} run.
        {rhythm && <> Part of <b>{rhythm.name}</b>{it.scheduled_for ? `, the session for ${fmtDay(`${it.scheduled_for}T12:00:00`)}` : ''}.</>}
      </p>
      {!roomLater && <SessionRoom ctx={ctx} room={room} />}
      {before.length > 0 && (
        <>
          <div className="partlabel">Before the session</div>
          <ul className="agendalist">
            {before.map((x) => {
              const k = ranBefore(x.ritual.id);
              return (
                <li key={x.id}>
                  {k ? <button className="xlink strong" onClick={() => ctx.openRecord('iteration', k.id)}>{x.ritual.name}</button> : <span>{x.ritual.name}</span>}
                  <Tag type="system">{filterOf(ctx, x.ritual).name}</Tag>
                  {k ? <span className="statechip st-good">Ran {fmtDay(k.held_at)}</span> : <span className="meta">not run</span>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {inMeeting.length > 0 && (
        <>
          <div className="partlabel">In the session</div>
          <ol className="agendalist numbered">
            {inMeeting.map((x) => {
              const k = kidFor(x.ritual.id);
              return (
                <li key={x.id} className={k ? '' : 'notrun'}>
                  {k ? <button className="xlink strong" onClick={() => ctx.openRecord('iteration', k.id)}>{x.ritual.name}</button> : <span>{x.ritual.name}</span>}
                  <span className="agendawhen">{ran(k, x.min)}</span>
                </li>
              );
            })}
            {extra.map((k) => (
              <li key={k.id}><button className="xlink strong" onClick={() => ctx.openRecord('iteration', k.id)}>{k.name}</button><span className="agendawhen">{ran(k, null)}</span></li>
            ))}
          </ol>
        </>
      )}
      {after.length > 0 && (
        <>
          <div className="partlabel">After the session</div>
          <ul className="agendalist">
            {after.map((x) => {
              const k = kidFor(x.ritual.id);
              return (
                <li key={x.id}>
                  {k ? <button className="xlink strong" onClick={() => ctx.openRecord('iteration', k.id)}>{x.ritual.name}</button> : <span>{x.ritual.name}</span>}
                  <Tag type="system">{filterOf(ctx, x.ritual).name}</Tag>
                  {k ? <span className="statechip st-good">Done</span> : <span className="statechip st-open">Open</span>}
                  {!k && canStart(ctx, { ritual: x.ritual }) && !it.is_draft && <RunMenu here={() => setRun(x.ritual)} />}
                  {rhythm && ctx.canLead && !it.is_draft && <button className="btn ghost small" onClick={() => setMailing(x)}>Email it</button>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {mailing && rhythm && <RhythmEmail ctx={ctx} r={rhythm} x={mailing} onDate={onDate} onClose={() => setMailing(null)} />}
      {run && (
        <RecordIteration ctx={ctx} ritual={run} parentSession={it}
          readFor={run.applies_to_all ? [ctx.org.weekly_behavior_id].filter(Boolean) : ctx.behaviors.filter((b) => (b.rituals ?? []).some((r) => r.id === run.id)).map((b) => b.id)}
          toast={toast} onClose={() => setRun(null)} onDone={() => { setRun(null); reload(); }} />
      )}
    </div>
  );
}

/**
 * The stretch of time a session ran: from its start (or its saved time less
 * its run time) to when it ended or was saved, with a few minutes either side.
 */
function sessionWindow(it) {
  const end = new Date(it.ended_at ?? it.created_at ?? it.held_at);
  if (Number.isNaN(end.getTime())) return null;
  const start = it.started_at ? new Date(it.started_at) : new Date(end.getTime() - (it.run_seconds ?? 3600) * 1000);
  return { from: new Date(start.getTime() - 5 * 60000).toISOString(), to: new Date(end.getTime() + 15 * 60000).toISOString() };
}

/**
 * R8: what came out of a session. Anyone can add an item here; it remembers
 * the session it came from, and a draft session's items stay drafts. Below
 * the items it raised, the ones its people updated while it ran.
 */
function SessionItems({ ctx, iteration }) {
  const labels = labelsFor(ctx.org);
  const [open, setOpen] = useState(null);
  const [events, setEvents] = useState([]);
  // To-dos, issues, decisions, then rocks, after the output of what ran.
  const order = ['commitment', 'issue', 'decision', 'rock'];
  const rows = (ctx.items ?? []).filter((i) => i.source_iteration_id === iteration.id)
    .sort((a, b) => (order.indexOf(a.kind) + 1 || 9) - (order.indexOf(b.kind) + 1 || 9));
  useEffect(() => {
    const w = sessionWindow(iteration);
    if (!w) return;
    listItemEventsBetween(ctx.org.id, w.from, w.to).then(setEvents).catch(() => setEvents([]));
  }, [iteration.id]);
  // Changes by the people who were there, to items this session didn't raise.
  const there = new Set([...(iteration.practiced_user_ids ?? []), iteration.recorded_by, iteration.run_by, iteration.ended_by].filter(Boolean));
  const raisedIds = new Set(rows.map((i) => i.id));
  const changed = events.filter((e) => !raisedIds.has(e.item_id) && (!there.size || there.has(e.by)));
  const updated = [...new Set(changed.map((e) => e.item_id))]
    .map((id) => (ctx.items ?? []).find((i) => i.id === id)).filter((i) => i && i.kind !== 'notice');
  const [lines, reloadLines] = useMilesLines([...rows, ...updated]);
  const of = [(ctx.allSystems ?? ctx.systems ?? []).find((s) => s.id === iteration.system_category_id),
    iteration.system_category_id ? null : (ctx.allRituals ?? ctx.rituals ?? []).find((r) => r.id === iteration.ritual_id)];
  const seed = { kind: 'commitment', source_iteration_id: iteration.id, source: 'session', is_draft: !!iteration.is_draft,
    ...(isOwnTime(...of) ? { level: 'private', team_id: null } : isOneToOne(...of) ? { level: 'person', team_id: null } : { level: iteration.team_id ? 'team' : 'person', team_id: iteration.team_id ?? null }),
    behavior_ids: iteration.behavior_ids?.length === 1 ? iteration.behavior_ids : [] };
  return (
    <Section k="session.came" startsOpen className="sessitems" title={rows.length ? `What came out of it (${rows.length})` : 'What came out of it'}
      actions={<button type="button" className="capadd" onClick={() => setOpen({ seed })}>+ Item</button>}>
      <div className="sessout"><SessionOutputs ctx={ctx} iteration={iteration} /></div>
      {rows.length
        ? <div className="rowlist widelist">{rows.map((i) => <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={setOpen} lines={lines[i.id]} onLinesChanged={reloadLines} />)}</div>
        : <p className="quiet">{ctx.org.execute_enabled
          ? <>{labels.commitment.many}, {labels.issue.many.toLowerCase()}, {labels.decision.many.toLowerCase()}, and {labels.rock.many.toLowerCase()}</>
          : labels.commitment.many} raised in this session go here.</p>}
      {updated.length > 0 && (
        <>
          <div className="scopelabel" style={{ marginTop: 14 }}>Updated in the session ({updated.length})</div>
          <div className="rowlist widelist">
            {updated.map((i) => (
              <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={setOpen} lines={lines[i.id]} onLinesChanged={reloadLines} />
            ))}
          </div>
        </>
      )}
      <OpenItem ctx={ctx} open={open} onClose={() => setOpen(null)} />
    </Section>
  );
}
/** A ritual's or placement's recorded runs: the recent window, Older for the rest. */
function RunList({ ctx, runs, title }) {
  const recent = useRecent(ctx, runs);
  return (
    <Section k="ritual.sessions" title={`${title} (${recent.shown.length})`} actions={recent.box && <span className="meta">{recent.box}</span>}>
      <p className="meta">{recent.older ? 'Recorded' : `Last ${recent.days} days`}</p>
      {recent.shown.length ? (
        <div className="rowlist">
          {recent.shown.map((r) => (
            <div key={r.id} className="row sessrow" {...clickOpen(() => ctx.openRecord('iteration', r.id))}>
              <div>
                <div className="t">
                  <button type="button" className="xlink strong" onClick={() => ctx.openRecord('iteration', r.id)}>{fmtDay(r.held_at)}</button>
                  {r.parent_id && <> <Tag type="system">in {r.parentSystem?.name ?? 'a system session'}</Tag></>}
                </div>
                <div className="s who2">
                  <Avatar person={findPerson(ctx.people, { id: r.recorded_by, name: r.recorded_by_name })} name={r.recorded_by_name} size={18} />
                  {r.run_by_name ?? r.recorded_by_name}{r.run_seconds != null ? ` · ran ${fmtClock(r.run_seconds)}` : ''}{r.notes ? ` / ${plainText(r.notes).slice(0, 80)}` : ''}
                </div>
              </div>
              <button className="btn ghost small" onClick={() => ctx.openRecord('iteration', r.id)}>Recap</button>
            </div>
          ))}
        </div>
      ) : <div className="empty">{runs.length ? `Not run in the last ${recent.days} days.` : 'Never run. Run, at the top, records the first.'}</div>}
    </Section>
  );
}

const flat = (t) => plainText(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

export function RitualPage({ ctx, id, onBack = null, backLabel = 'Back' }) {
  const [ritual, reload] = useRecord(getRitual, id);
  const [runs, setRuns] = useState([]);
  const [editing, setEditing] = useState(false);
  const [practicing, setPracticing] = useState(false);
  const [asyncing, setAsyncing] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (!ritual) return;
    listIterations(ctx.org.id, { ritualId: ritual.id }).then(setRuns).catch(() => setRuns([]));
  }, [ritual?.id]);

  if (!ritual) return <Missing row={ritual} what="ritual" />;
  const full = (ctx.allRituals ?? ctx.rituals).find((r) => r.id === ritual.id) ?? ritual;
  const mayEdit = ctx.canEdit || (ctx.canLead && ritual.created_by === ctx.userId);
  const last = runs[0];
  const systems = (full.systemIds ?? []).map((sid) => (ctx.allSystems ?? ctx.systems ?? []).find((s) => s.id === sid)).filter(Boolean);
  const rhythms = (ctx.rhythms ?? []).filter((r) => systems.some((s) => s.id === r.system_category_id) && !r.archived);

  const head = (rec, rel) => (
    <ItemHead back={onBack ?? ctx.back} backLabel={onBack ? backLabel : ctx.backLabel} marker="Playbook"
      title={ritual.name}
      pills={<>
        <Tag type="system">{filterOf(ctx, ritual).name}</Tag>
        {ritual.minutes ? <Tag type="plain">{ritual.minutes} min</Tag> : null}
        {last ? <span className="statechip tone-good">Last run {fmtDay(last.held_at)}</span> : <Tag type="warn">Never run</Tag>}
        {ritual.archived && <Tag type="warn">Archived</Tag>}
        {ritual.held_by_package && <HeldNote ctx={ctx} ritual={ritual} />}
      </>}
      actions={<>
        {launchHeld(ctx, { ritual }) && <LaunchNote ctx={ctx} />}
        {canStart(ctx, { ritual }) && !ritual.archived && <RunMenu live={() => goLive(ctx, { ritual: full }).catch((e) => toast(e.message))}
          here={() => setPracticing(true)} async={() => setAsyncing(true)} />}
        <AskButton ctx={ctx} rec={rec} reload={rel} />
        {mayEdit && <button className="btn ghost small" onClick={() => setEditing(true)}><Icon name="pencil" size={14} /> Edit</button>}
        <MoreMenu items={[
          { label: 'Copy link', onClick: () => copyLink(recordLink('ritual', ritual.id)) },
          mayEdit && !ritual.applies_to_all && !ritual.held_by_package && { label: ritual.archived ? 'Restore' : 'Archive', onClick: async () => {
            try { await updateRitual(ritual.id, { archived: !ritual.archived }); toast(ritual.archived ? 'Ritual restored.' : "Ritual archived. Playbook's Archived box shows it again."); reload(); ctx.reload(); }
            catch (e) { toast(e.message); }
          } },
          ctx.canEdit && !ritual.applies_to_all && { label: 'Delete', danger: true, onClick: async () => { if (await dropRitual(ctx, ritual, toast)) (onBack ?? ctx.back)(); } }
        ]} />
      </>} />
  );
  const desc = (
    <>
      {ritual.practice ? <Rich text={ritual.practice} /> : <p className="quiet">No practice written yet.{mayEdit ? ' Choose Edit to add one.' : ''}</p>}
      {/* The description is often the practice's first line: don't say it twice. */}
      {ritual.description && !flat(ritual.practice).includes(flat(ritual.description).replace(/[.…]+$/, '')) && <p className="meta">{ritual.description}</p>}
      {full.library_key === 'dyc_situations' && <div className="btnrow"><SituationsEdit ctx={ctx} ritual={full} /></div>}
    </>
  );
  const details = (
    <>
      <SideBox title="Details" rows={[
        ['Owner', personName(ctx, full.owner_id) || (ritual.owner ? null : 'None') || ritual.owner],
        full.owner_id && ritual.owner && ['Role', ritual.owner],
        ritual.created_by && ['Added by', personName(ctx, ritual.created_by)],
        ritual.minutes && ['Minutes', ritual.minutes],
        ['Sessions', runs.length],
        ritual.created_at && ['Made', fmtDay(ritual.created_at)]
      ]} />
      <TiedBox links={[
        ...(ritual.applies_to_all
          ? [{ word: ctx.term.One, kind: 'behavior', name: `Applies to every ${ctx.term.one}` }]
          : (ritual.behaviors ?? []).map((b) => ({ word: ctx.term.One, kind: 'behavior', id: b.id, name: <><N n={b.number} /> {b.title}</>, open: () => ctx.openBehavior(b.id) }))),
        ...systems.map((s) => ({ word: 'System', id: s.id, name: s.name, open: () => ctx.openRecord('system', s.id) })),
        ...rhythms.map((r) => ({ word: 'Rhythm', id: r.id, name: r.name, open: () => ctx.openRecord('rhythm', r.id) }))
      ]} />
    </>
  );

  return (
    <>
      <PracticeFrame ctx={ctx} kind="ritual" id={ritual.id} head={head} desc={desc} details={details}
        banner={(rec, rel) => <RitualChanges ctx={ctx} rec={rec} reload={rel} onPublished={reload} />}>
        {() => <>
          <RunList ctx={ctx} runs={runs} title="Sessions" />
        </>}
      </PracticeFrame>
      {asyncing && <AsyncStart ctx={ctx} ritual={full} onClose={() => setAsyncing(false)} />}
      {practicing && (
        <RecordIteration ctx={ctx} ritual={full}
          readFor={ritual.applies_to_all ? [ctx.org.weekly_behavior_id].filter(Boolean) : (ritual.behaviors ?? []).map((b) => b.id)}
          toast={toast} onClose={() => setPracticing(false)}
          onDone={() => { setPracticing(false); listIterations(ctx.org.id, { ritualId: ritual.id }).then(setRuns).catch(() => {}); }} />
      )}
      {editing && (
        <RitualForm title="Edit ritual" ctx={ctx} term={ctx.term} initial={ritual} toast={toast}
          behaviors={ritual.applies_to_all ? null : ctx.behaviors} selected={(ritual.behaviors ?? []).map((b) => b.id)}
          systems={ctx.systems} onClose={() => setEditing(false)}
          onSave={async (fields, behaviorIds, systemIds) => {
            await updateRitual(ritual.id, fields);
            if (behaviorIds) await setRitualBehaviors(ritual.id, behaviorIds);
            if (systemIds) await setRitualSystems(ritual.id, systemIds);
            toast('Ritual updated.'); setEditing(false); reload(); ctx.reload();
          }} />
      )}
    </>
  );
}

/**
 * One behavior as built into one system: the system's counterpart to a
 * ritual's page, with its template and the runs recorded against it.
 */
export function PlacementPage({ ctx, id }) {
  const [modal, setModal] = useState(null);
  const toast = useToast();
  const b = ctx.behaviors.find((x) => (x.placements ?? []).some((p) => p.id === id));
  const p = b?.placements.find((x) => x.id === id);
  const sys = p ? ctx.systems.find((s) => s.id === p.systemId) : null;
  if (!p) return <div className="empty">That system placement is no longer here.</div>;
  const runs = (ctx.activity?.iterations ?? [])
    .filter((it) => it.system_category_id === p.systemId && (it.behavior_ids ?? []).includes(b.id))
    .sort((x, y) => String(y.held_at).localeCompare(String(x.held_at)));

  return (
    <article className="record">
      <ItemHead back={ctx.back} backLabel={ctx.backLabel} marker="System" title={sys?.name ?? p.system}
        actions={<>
          {!ctx.viewOnly?.('system', p.systemId) && <RunMenu here={() => setModal('run')} />}
          {ctx.canEdit && !ctx.viewOnly?.('system', p.systemId) && <button className="btn ghost small" onClick={() => setModal('edit')}><Icon name="pencil" size={14} /> Edit</button>}
          <MoreMenu items={[ctx.canEdit && !ctx.viewOnly?.('system', p.systemId) && { label: 'Remove', danger: true, onClick: async () => { if (await dropPlacement(ctx, b, sys, p, toast)) ctx.back(); } }]} />
        </>} />
      <p className="recordbody">{p.artifact}</p>
      <p className="byline">{p.cadence}</p>
      <div className="tagrow"><BehaviorTag behavior={b} onClick={() => ctx.openBehavior(b.id)} /></div>

      <Section k="placement.template" title="The template">
        {p.template ? <pre>{p.template}</pre> : <p className="quiet">No template written yet.{ctx.canEdit ? ' Use Edit to add one.' : ''}</p>}
      </Section>

      <RunList ctx={ctx} runs={runs} title="Sessions" />

      {modal === 'run' && (
        <RecordIteration ctx={ctx} system={sys} placement={p} readFor={[b.id]}
          onClose={() => setModal(null)} onDone={() => { setModal(null); ctx.reload(); }} toast={toast} />
      )}
      {modal === 'edit' && (
        <PlacementForm system={sys} placement={p} behavior={b} toast={toast}
          onClose={() => setModal(null)} onDone={() => { setModal(null); ctx.reload(); }} />
      )}
    </article>
  );
}
