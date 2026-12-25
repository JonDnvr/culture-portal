import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Tag, useToast, confirmAction, Modal, CheckOption, Emailed } from '../components/ui.jsx';
import PersonPicker, { pickableTeams } from '../components/PersonPicker.jsx';
import RitualScreen, { filterOf } from '../components/FilterView.jsx';
import { CaptureBar, fmtClock } from './Cadence.jsx';
import { agendaOf, inSystem, isOneToOne } from '../lib/agenda.js';
import { ROOM_WORDS, leadsSession } from '../components/Attendance.jsx';
import { IN_ROOM } from '../lib/rhythm.js';
import { SessionRun } from '../lib/sessionRun.js';
import { saveItem } from '../lib/execute.js';
import Section from '../components/Section.jsx';
import { labelsFor, isOpen, personName } from '../components/items.jsx';
import { Rich, RichTextArea } from '../components/RichText.jsx';
import { setActiveSession } from '../lib/sessionScope.js';
import {
  getLiveSession, liveSet, joinLive, setRoomStatus, listSessionPeople, rateSession, listRatings, listRatingsShown,
  closeRating, subscribeLive, setSessionRituals, startLive, liveInvite, startAsync, listAnswers, saveAnswer, closeAsync, sendRhythmEmail, listAsyncEmails, updateIteration, deleteIteration, listMyEmailChanges, undoEmailChange,
  listRhythmAnswers, sessionPick, sessionFocus, sessionTell, addComment, linkItem
} from '../lib/api.js';
import { liveAudience } from '../lib/teams.js';
import { offerNext } from '../components/NextStep.jsx';
import { DecideDialog, KeepOpenDialog, aboutOfRun } from '../components/DecideAsync.jsx';
import Recipients, { splitAddresses } from '../components/Recipients.jsx';
import { fmtDay, fmtDayTime } from '../lib/dates.js';

/**
 * A clock counting up from `from`: only it re-renders each second, not the
 * screen around it. `stopped` (seconds) shows a fixed time instead.
 */
function LiveClock({ from, min, title, stopped = null }) {
  const [now, setNow] = useState(Date.now());
  const ticking = stopped == null && !!from;
  useEffect(() => {
    if (!ticking) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking]);
  const secs = stopped ?? (from ? Math.max(0, (now - new Date(from).getTime()) / 1000) : 0);
  return (
    <span className={min && secs > min * 60 ? 'liveclock over' : 'liveclock'} title={title}>
      {fmtClock(secs)}{min ? ` / ${min} min` : ''}
    </span>
  );
}

/** A system's In the session blocks, or the one ritual, as a live session's agenda. */
export function liveBlocksFor(ctx, { system = null, ritual = null, fromSystem = null }) {
  // One ritual run from a system's agenda keeps that system's wording.
  if (ritual) return [{ ritual_id: ritual.id, min: ritual.minutes ?? null, ...(fromSystem ? { system_id: fromSystem } : {}) }];
  return agendaOf(ctx, system.id).filter((x) => x.part === 'meeting' && !x.ritual.archived)
    .map((x) => ({ ritual_id: x.ritual.id, min: x.min ?? null }));
}

/**
 * Start a live session and open it: a system or one ritual, for a rhythm's
 * date, for a team, or on its own (then only whoever is invited sees it).
 */
export async function goLive(ctx, { system = null, ritual = null, rhythm = null, date = null, teamId = null, here = false, parentId = null, min = null, behaviorIds = null, fromSystem = null }) {
  const blocks = liveBlocksFor(ctx, { system, ritual, fromSystem: fromSystem ?? rhythm?.system_category_id ?? null }).map((b) => (min && ritual ? { ...b, min } : b));
  if (here) {
    // Run It Here: the same screen, run in this browser; saved at the first change.
    const now = new Date().toISOString();
    ctx.openLive(null, { draft: {
      org_id: ctx.org.id, system_category_id: system?.id ?? null, ritual_id: ritual?.id ?? null, rhythm_id: rhythm?.id ?? null,
      scheduled_for: rhythm ? date : null, team_id: teamId ?? (rhythm?.audience === 'team' ? rhythm.team_id : null) ?? null,
      parent_id: parentId, live_here: true, status: 'live', is_draft: false, held_at: now, started_at: now, block_started_at: now,
      recorded_by: ctx.userId, run_by: ctx.userId, live_blocks: blocks, current_block: blocks[0]?.ritual_id ?? null,
      behavior_ids: behaviorIds ?? liveCredit(ctx, blocks), notes: ''
    } });
    return null;
  }
  const row = await startLive(ctx.org.id, {
    systemId: system?.id ?? null, ritualId: ritual?.id ?? null, rhythmId: rhythm?.id ?? null,
    scheduledFor: rhythm ? date : null, teamId: teamId ?? (rhythm?.audience === 'team' ? rhythm.team_id : null) ?? null,
    blocks, behaviorIds: behaviorIds ?? liveCredit(ctx, blocks), here, parentId
  });
  ctx.openLive(row.id);
  return row;
}

/**
 * Start an async run: open until `until` for whoever it's for, answered on
 * each person's own time. Returns the session; the caller emails it.
 */
export async function goAsync(ctx, { system = null, ritual = null, rhythm = null, date = null, teamId = null, until, note = null, behaviorIds = null, fromSystem = null }) {
  const blocks = liveBlocksFor(ctx, { system, ritual, fromSystem: fromSystem ?? rhythm?.system_category_id ?? null }).map((b) => ({ ...b, behavior_ids: behaviorIds ?? liveCredit(ctx, [b]) }));
  const team = teamId ?? (rhythm?.audience === 'team' ? rhythm.team_id : null) ?? null;
  const audience = liveAudience(ctx, { rhythm_id: rhythm?.id ?? null, team_id: team, recorded_by: ctx.userId });
  return startAsync(ctx.org.id, {
    systemId: system?.id ?? null, ritualId: ritual?.id ?? null, rhythmId: rhythm?.id ?? null, scheduledFor: rhythm ? date : null,
    teamId: team, blocks, behaviorIds: behaviorIds ?? liveCredit(ctx, blocks), until, note,
    invited: audience ? audience.size : (ctx.people ?? []).filter((p) => p.user_id && p.in_org !== false).length
  });
}

/** The behaviors a live session credits: each ritual's, and this week's for the weekly practice. */
export function liveCredit(ctx, blocks) {
  const ids = new Set();
  for (const b of blocks) {
    const r = (ctx.allRituals ?? ctx.rituals).find((x) => x.id === b.ritual_id);
    if (!r) continue;
    if (r.applies_to_all) { if (ctx.org.weekly_behavior_id) ids.add(ctx.org.weekly_behavior_id); }
    else ctx.behaviors.filter((x) => (x.rituals ?? []).some((y) => y.id === r.id)).forEach((x) => ids.add(x.id));
  }
  return [...ids];
}

/**
 * Live mode: one shared session. The facilitator moves through the agenda and
 * everyone sees the same block through its ritual's filter; anything saved
 * shows on every screen. Joining marks you in the room. Rating and recap is a
 * ritual on the agenda like any other; ending the session opens the recap on
 * every screen.
 *
 * An async run (status open) uses the same screen on each person's own time:
 * anyone moves through the rituals, answers each one, adds items, rates it
 * and says they're done. It closes at its deadline, or when its facilitator
 * closes it.
 */
export default function LiveSession({ ctx, iterationId, onClose, startAt = null, draftRun = null }) {
  const toast = useToast();
  // Run It Here starts as a draft in this browser: nothing is saved until the
  // first change (a block move, a note, someone marked, an item, a rating).
  const [it, setIt] = useState(() => (draftRun ? { ...draftRun, id: null } : null));
  const idRef = useRef(iterationId ?? null);
  const creating = useRef(null);
  const [leaving, setLeaving] = useState(false);
  // Phone layout: the block's share of the screen, set by dragging its top bar.
  const bodyRef = useRef(null);
  const [mainH, setMainH] = useState(null);
  const startDrag = (e) => {
    const body = bodyRef.current;
    if (!body) return;
    e.preventDefault();
    const box = body.getBoundingClientRect();
    const move = (ev) => setMainH(Math.round(Math.min(box.height * 0.85, Math.max(box.height * 0.2, box.bottom - ev.clientY))));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const [room, setRoom] = useState([]);
  const [online, setOnline] = useState([]);
  // A block someone looks at ahead of the facilitator; async, the ritual an email link opened.
  const [look, setLook] = useState(startAt?.ritualId ?? null);
  const [added, setAdded] = useState([]);
  const [mine, setMine] = useState({ rating: null, comment: '' });
  const [ratings, setRatings] = useState([]);    // all, with comments: the facilitator's view
  const [shown, setShown] = useState([]);        // everyone's numbers, once revealed
  const [adding, setAdding] = useState(false);
  const [rateErr, setRateErr] = useState(null);   // stays beside the button until the next try
  const [answers, setAnswers] = useState([]);     // async: everyone's answers, by ritual
  const [draft, setDraft] = useState({});         // async: yours, by ritual, until saved
  const [emailLog, setEmailLog] = useState({ changes: [], mails: [] }); // async: what your emailed replies changed
  const [gone, setGone] = useState(false);       // the link's session was deleted
  // While a session is open, Miles's panel sits beside it rather than under it.
  useEffect(() => { document.body.classList.add('in-session'); return () => document.body.classList.remove('in-session'); }, []);
  const loadAnswers = () => (idRef.current ? Promise.all([
    listAnswers(idRef.current).then(setAnswers).catch(() => {}),
    listMyEmailChanges(idRef.current).then(setEmailLog).catch(() => {})
  ]) : null);
  const itemsTimer = useRef(null);

  const loadRoom = async () => {
    const id = idRef.current;
    if (!id) return;
    const [p, r, s] = await Promise.all([listSessionPeople(id), listRatings(id), listRatingsShown(id)]);
    setRoom(p ?? []); setRatings(r); setShown(s);
    const me = r.find((x) => x.user_id === ctx.userId);
    if (me) setMine((m) => (m.rating == null ? { rating: me.rating, comment: me.comment ?? '' } : m));
  };

  useEffect(() => {
    if (!iterationId) return undefined;   // a Run It Here draft: nothing to load or watch
    let live = true;
    let stop = () => {};
    (async () => {
      const row = await getLiveSession(iterationId).catch(() => null);
      if (!live) return;
      if (!row) { setGone(true); return; }
      setIt(row);
      if (row?.status === 'live' && !ctx.isSuper && !row.live_here) {
        const late = Date.now() - new Date(row.started_at).getTime() > 5 * 60000;
        await joinLive(iterationId, late).catch(() => {});
      }
      await loadRoom();
      if (row?.status === 'open' || row?.async_until) loadAnswers();
      // Run It Here runs in this browser alone: no live connection.
      if (row?.live_here || !live) return;
      stop = subscribeLive(iterationId, ctx.org.id, ctx.userId, {
        onSession: (r) => { if (r?.id) setIt(r); },
        onRoom: () => { loadRoom(); },
        // Items change often in a session; one refetch after a quiet moment.
        onItems: () => { clearTimeout(itemsTimer.current); itemsTimer.current = setTimeout(() => ctx.refreshItems?.(), 500); },
        onPresence: (ids) => setOnline(ids),
        onHighlights: () => window.dispatchEvent(new Event('cp-highlights')),
        onAnswers: () => loadAnswers()
      });
    })();
    return () => { live = false; stop(); clearTimeout(itemsTimer.current); };
  }, [iterationId]);

  const isHere = !!it?.live_here;
  // A Run It Here draft becomes a saved session at its first change; later changes reuse it.
  const ensureRow = async () => {
    if (idRef.current) return idRef.current;
    if (!creating.current) {
      creating.current = startLive(ctx.org.id, {
        systemId: it.system_category_id ?? null, ritualId: it.ritual_id ?? null, rhythmId: it.rhythm_id ?? null,
        scheduledFor: it.scheduled_for ?? null, teamId: it.team_id ?? null, blocks: it.live_blocks, behaviorIds: it.behavior_ids ?? [],
        here: true, parentId: it.parent_id ?? null, startedAt: it.started_at
      }).then((row) => { idRef.current = row.id; setIt((cur) => ({ ...cur, id: row.id })); loadRoom(); ctx.refreshActivity?.(); return row.id; })
        .catch((e) => { creating.current = null; throw e; });
    }
    return creating.current;
  };

  const rhythm = it?.rhythm_id ? (ctx.rhythms ?? []).find((r) => r.id === it.rhythm_id) : null;
  const system = it?.system_category_id ? (ctx.allSystems ?? ctx.systems).find((s) => s.id === it.system_category_id) : null;
  const solo = it?.ritual_id ? (ctx.allRituals ?? ctx.rituals).find((r) => r.id === it.ritual_id) : null;
  const ritualOf = (id) => (ctx.allRituals ?? ctx.rituals).find((r) => r.id === id);
  const blocks = (it?.live_blocks ?? []).map((b) => ({ ...b, ritual: inSystem(ctx, ritualOf(b.ritual_id), b.system_id ?? it.system_category_id) })).filter((b) => b.ritual);
  const isLead = leadsSession(ctx, it);
  const isAsync = it?.status === 'open';
  // Async, nobody leads the agenda: each person is on the ritual they picked.
  const current = isAsync ? (look ?? blocks[0]?.ritual_id ?? null) : it?.current_block ?? null;
  const viewing = look ?? current;
  const block = blocks.find((b) => b.ritual_id === viewing) ?? blocks[0];
  const idx = blocks.findIndex((b) => b.ritual_id === current);
  // An email's Update with Miles: open Miles with the question started, once the session has loaded.
  const asked = useRef(false);
  useEffect(() => {
    if (!it || !startAt?.miles || asked.current) return;
    const r = ritualOf(startAt.ritualId);
    if (!r) return;
    asked.current = true;
    ctx.openMilesAsk?.(milesAsk(ctx, r, rhythm?.name ?? system?.name ?? solo?.name ?? 'this session'));
  }, [it?.id]);
  // Decide Async: a run about one item. Its owner decides (an issue) or reads (anything else).
  const about = aboutOfRun(ctx, it);
  const decider = !!about && about.owner_id === ctx.userId;
  const [deciding, setDeciding] = useState(null);   // 'decide' | 'keep'
  const opened = useRef(false);
  useEffect(() => {
    if (!it || !startAt?.decide || opened.current || !about) return;
    opened.current = true;
    if (decider && about.kind === 'issue' && isOpen(about) && it.status === 'open') setDeciding('decide');
  }, [it?.id, about?.id]);
  const until = it?.async_until ? fmtDayTime(it.async_until) : '';
  const nameOf = (uid) => ctx.people.find((p) => p.user_id === uid)?.display_name ?? 'Someone';
  // Who it's for: the rhythm or team's people and anyone invited (the whole org shows only the room).
  const invited = useMemo(() => (it ? [...(liveAudience(ctx, it) ?? [])] : []), [it, ctx.teamMembers, ctx.rhythms]);
  const invite = (...uids) => liveInvite(it.id, [...new Set([...(it.live_invites ?? []), ...uids])]).catch((e) => toast(e.message));
  const inRoom = room.filter((p) => IN_ROOM.includes(p.status));
  // The clocks tick on their own (LiveClock); the block's time is read when a block is left.
  const blockSecs = () => (it?.block_started_at ? (Date.now() - new Date(it.block_started_at).getTime()) / 1000 : 0);
  const plannedMin = blocks.filter((b) => !b.skipped).reduce((a, b) => a + (b.min ?? 0), 0);
  const ended = it?.status === 'closed';
  // Session notes: whoever leads keeps them, as Run It Here's notes were; they go on the recap.
  const [notesOpen, setNotesOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const notesFor = useRef(null);
  useEffect(() => { if (it && notesFor.current !== it.id) { notesFor.current = it.id; setNotes(it.notes ?? ''); } else if (it && !isLead) setNotes(it.notes ?? ''); }, [it?.id, it?.notes]);
  const saveNotes = async () => {
    if (!it || notes === (it.notes ?? '')) return;
    try { const id = await ensureRow(); await updateIteration(id, { notes }); setIt((cur) => ({ ...cur, notes })); } catch (e) { toast(e.message); }
  };
  // Marking someone in the room: a Run It Here draft is saved first.
  const markRoom = async (uid, status) => { const id = await ensureRow(); await setRoomStatus(id, uid, status); };
  // Mark everyone it's for here, or nobody, in one go.
  const markAll = async (status) => {
    try { await ensureRow(); await Promise.all(invited.filter((u) => (room.find((p) => p.user_id === u)?.status ?? null) !== status).map((u) => markRoom(u, status))); loadRoom(); }
    catch (e) { toast(e.message); }
  };
  // A comment Miles saved for you: show it.
  useEffect(() => {
    const on = (e) => { if (e.detail?.iterationId === it?.id) loadAnswers(); };
    window.addEventListener('cp-answers', on);
    return () => window.removeEventListener('cp-answers', on);
  }, [it?.id]);
  const answered = new Set([...answers.map((a) => a.user_id), ...inRoom.map((p) => p.user_id)]);
  const iAmDone = inRoom.some((p) => p.user_id === ctx.userId);
  // While it's live or open, what Miles adds belongs to it.
  useEffect(() => {
    if (it?.id && ['live', 'open'].includes(it.status)) return setActiveSession({ id: it.id, ritual: it.status === 'open' ? viewing : null });
    // A draft: whatever Miles adds saves the run first, then ties to it.
    if (it && !it.id) return setActiveSession({ onItem: async (x) => { try { const id = await ensureRow(); await saveItem(ctx.org.id, { id: x.id, source_iteration_id: id }); } catch { /* the item stays */ } } });
    return undefined;
  }, [it?.id, it?.status, viewing]);
  // Once it ends, everyone lands on the recap.
  const sawOpen = useRef(false);
  useEffect(() => {
    if (!ended) { if (it) sawOpen.current = true; return; }
    onClose(); ctx.openRecord('iteration', it.id);
    // It ended while you were here, and it was a session, not a round of proposals.
    if (sawOpen.current && !it.about_id) offerNext({ session: { id: it.id, name: title } });
  }, [ended, it?.id]);

  // What the lists in it work with (R11.1): today's picks, the issue being worked, and what came of earlier sessions.
  const [mineFocus, setMineFocus] = useState(null);   // async, or looking ahead on your own: { item, step }
  const picks = it?.picks ?? [];
  const mayMove = !ended && (isAsync || isLead);
  const focus = mineFocus ?? (isAsync ? null : it?.focus ?? null);
  const pick = async (itemId, on = true) => {
    const id = await ensureRow();
    const next = await sessionPick(id, itemId, on);
    setIt((cur) => ({ ...cur, picks: next, focus: !on && cur.focus?.item === itemId ? null : cur.focus }));
    if (!on && mineFocus?.item === itemId) setMineFocus(null);
  };
  const focusOn = async (itemId, stepKey = null) => {
    const f = itemId ? { item: itemId, step: stepKey ?? 'how_to' } : null;
    if (isAsync || !isLead) { setMineFocus(f); return; }
    const was = it.focus ?? null;
    setIt((cur) => ({ ...cur, focus: f }));
    try { const id = await ensureRow(); await sessionFocus(id, itemId, f?.step ?? null); }
    catch (e) { toast(e.message); setIt((cur) => ({ ...cur, focus: was })); }
  };
  const tell = async (t) => {
    setIt((cur) => ({ ...cur, tell: t }));
    try { const id = await ensureRow(); await sessionTell(id, t); } catch (e) { toast(e.message); }
  };
  const inIt = useMemo(() => new Set([...invited, ...room.map((p) => p.user_id), ctx.userId].filter(Boolean)), [invited, room, ctx.userId]);
  // A one-to-one: what it makes starts out between the two people.
  const oneToOne = isOneToOne(system);
  const pair = oneToOne && inIt.size === 2 && inIt.has(ctx.userId) ? [...inIt].find((u) => u !== ctx.userId) : null;
  const past = useMemo(() => earlierSessions(ctx, it), [ctx.activity, it?.id, it?.rhythm_id, it?.system_category_id]);
  const pastIds = useMemo(() => new Set(past.map((x) => x.id)), [past]);
  // Under a rhythm its sessions say it all; without one, the same system with these people in it.
  const fromSessions = (i) => !!i.source_iteration_id && (i.source_iteration_id === it?.id || (pastIds.has(i.source_iteration_id)
    && (!!it?.rhythm_id || (inIt.has(i.owner_id) && [i.created_by, i.requested_by].some((u) => u && inIt.has(u))))));

  // The behaviors the weekly practice is on: this session's, less what its other rituals carry.
  const carriedHere = liveCredit(ctx, (it?.live_blocks ?? []).filter((b) => !ritualOf(b.ritual_id)?.applies_to_all));
  const practicing = (it?.behavior_ids ?? []).filter((id) => !carriedHere.includes(id));
  const setPracticing = async (ids) => {
    const behavior_ids = [...new Set([...carriedHere, ...ids])];
    setIt((cur) => ({ ...cur, behavior_ids }));
    try { if (idRef.current) await updateIteration(idRef.current, { behaviorIds: behavior_ids }); } catch (e) { toast(e.message); }
  };

  const move = async (ritualId, nextBlocks = null) => {
    // The block being left keeps the time it ran.
    const kept = (nextBlocks ?? it.live_blocks).map((b) => (b.ritual_id === current
      ? { ...b, seconds: Math.round((b.seconds ?? 0) + blockSecs()) } : b));
    if (isHere) {
      // This browser keeps the run; every block move saves it.
      setIt((cur) => ({ ...cur, current_block: ritualId, live_blocks: kept, block_started_at: new Date().toISOString() }));
      setLook(null);
      try { const id = await ensureRow(); await liveSet(id, ritualId, kept); } catch (e) { toast(e.message); }
      return;
    }
    try { await liveSet(it.id, ritualId, kept); setLook(null); } catch (e) { toast(e.message); }
  };
  const step = (d) => {
    const live = blocks.filter((b) => !b.skipped);
    const at = live.findIndex((b) => b.ritual_id === current);
    const to = live[at + d];
    if (to) move(to.ritual_id);
  };
  const skip = (rid) => {
    const next = it.live_blocks.map((b) => (b.ritual_id === rid ? { ...b, skipped: !b.skipped } : b));
    const live = next.filter((b) => !b.skipped);
    move(rid === current ? (live.find((b) => it.live_blocks.findIndex((x) => x.ritual_id === b.ritual_id) > idx)?.ritual_id ?? current) : current, next);
  };
  const addBlock = (rid) => {
    if (!rid || it.live_blocks.some((b) => b.ritual_id === rid)) return;
    const r = ritualOf(rid);
    const next = [...it.live_blocks];
    next.splice(Math.max(0, idx) + 1, 0, { ritual_id: rid, min: r?.minutes ?? null, added: true });
    move(current, next); setAdding(false);
  };
  const tellNames = () => (it.tell?.people ?? []).map((u) => ctx.people.find((p) => p.user_id === u)?.display_name).filter(Boolean);
  const end = async () => {
    const hear = tellNames();
    const told = hear.length ? ` ${hear.join(', ')} ${hear.length === 1 ? 'is' : 'are'} told in their Inbox.` : '';
    if (!(await confirmAction(isHere
      ? { title: 'End the session?', body: `It saves anything not yet saved, then the recap opens.${told}`, action: 'End session', danger: false }
      : { title: 'End the session for everyone?', body: `The recap opens on every screen. Items saved in it stay, and the ratings so far show on it.${told}`, action: 'End session', danger: false }))) return;
    const done = it.live_blocks.map((b) => (b.ritual_id === current ? { ...b, seconds: Math.round((b.seconds ?? 0) + blockSecs()) } : b));
    try {
      const id = isHere ? await ensureRow() : it.id;
      await saveNotes();
      // Everyone it was for who never came in is marked Absent, so the rhythm's attendance shows them.
      if (!isAsync) await Promise.all(invited.filter((u) => !room.some((p) => p.user_id === u)).map((u) => setRoomStatus(id, u, 'absent').catch(() => {})));
      await liveSet(id, current, done, true);
      if (ratings.length) await closeRating(id).catch(() => {});
      // Who else needs to hear: named in a comment on the recap, so it reaches their Inbox.
      const hear = tellNames();
      if (hear.length) await addComment(ctx.org.id, 'iteration', id, `${hear.map((n) => `@${n}`).join(' ')} ${it.tell.note?.trim() || `This is for you, from ${title}.`}`).catch((e) => toast(`They weren't told: ${e.message}`));
      // A system session credits each block that ran, as a run of its ritual.
      if (it.system_category_id) {
        const ran = done.filter((b) => !b.skipped && (b.seconds || b.ritual_id === current));
        await setSessionRituals(ctx.org.id, id, ran.map((b) => ({ ritualId: b.ritual_id, behaviorIds: ritualOf(b.ritual_id)?.applies_to_all && practicing.length ? practicing : liveCredit(ctx, [b]), runSeconds: b.seconds ?? null })))
          .catch(() => {});
      }
      // No live connection to say it ended: this screen moves to the recap itself.
      if (isHere) setIt((cur) => ({ ...cur, id, status: 'closed' }));
    } catch (e) { toast(e.message); }
  };
  // Leaving Run It Here partway: keep it to finish later, or discard it; nothing is left half-done unknowingly.
  const leave = () => { if (isHere && !ended) setLeaving(true); else onClose(); };
  const discard = async () => {
    try { if (idRef.current) await deleteIteration(idRef.current); toast('Discarded.'); ctx.refreshActivity?.(); } catch (e) { toast(e.message); }
    setLeaving(false); onClose();
  };
  const closeNow = async () => {
    if (!(await confirmAction({ title: 'Close it now?', body: `It closes for everyone and the recap is made from the answers so far: ${answered.size} of ${invited.length || answered.size} responded.`, action: 'Close it', danger: false }))) return;
    try { if (ratings.length) await closeRating(it.id).catch(() => {}); await closeAsync(it.id); } catch (e) { toast(e.message); }
  };
  const done = async () => {
    try { await joinLive(it.id, false); await loadRoom(); toast("Thanks. You're marked as done; you can still change your answers until it closes."); } catch (e) { toast(e.message); }
  };
  const save = async (rid) => {
    const text = draft[rid] ?? '';
    try { await saveAnswer(it.id, rid, text); setDraft((d) => { const n = { ...d }; delete n[rid]; return n; }); await loadAnswers(); toast(text.trim() ? 'Answer saved.' : 'Answer taken off.'); }
    catch (e) { toast(e.message); }
  };
  const go = (d) => { const to = blocks[idx + d]; if (to) setLook(to.ritual_id); };

  // Anything added here points back to the session.
  const onAdded = async (x) => {
    setAdded((a) => [...a, x]);
    if (x.kind !== 'award') { try { const id = isHere ? await ensureRow() : it.id; await linkItem(x.id, { source_iteration_id: id, ...(x.ritualId ? { source_ritual_id: x.ritualId } : {}) }); } catch { /* the item stays; only the link is missing */ } }
  };
  // An issue raised by Pick it: saved, and tied to this session.
  const raise = async (x) => {
    const id = await ensureRow();
    const saved = await saveItem(ctx.org.id, { state: 'open', ...x, ...(pair ? { level: 'person', requested_by: pair } : {}), source_iteration_id: id });
    setAdded((a) => [...a, { id: saved.id, kind: saved.kind, title: saved.title, ritualId: block?.ritual_id ?? null }]);
    if (block) await linkItem(saved.id, { source_ritual_id: block.ritual_id }).catch(() => {});
    await ctx.refreshItems?.();
    return saved;
  };
  const session = {
    id: it?.id ?? null, lead: isLead, running: !!it && !ended, people: inIt, pair, oneToOne, solo: !!it?.ritual_id && !it.system_category_id, picks, pick, focus, focusOn, mayMove,
    looking: !!mineFocus && !isAsync && !isLead, follow: () => setMineFocus(null), ensure: ensureRow, raise, fromSessions, lastAt: past[0]?.held_at ?? null,
    added: (x) => onAdded({ id: x.id, kind: x.kind, title: x.title, ritualId: block?.ritual_id ?? null })
  };
  const issuesBlock = blocks.find((b) => !b.skipped && filterOf(ctx, b.ritual).key === 'issues');
  // From the list beside the agenda: everyone goes to the issues block with that one open.
  const work = (i) => { if (isAsync) setLook(issuesBlock.ritual_id); else if (issuesBlock.ritual_id !== current) move(issuesBlock.ritual_id); else setLook(null); focusOn(i.id, i.work?.step); };
  // Only people who can open this session can be told about it.
  const openToAll = !rhythm || rhythm.visibility === 'org' || !rhythm.visibility;

  const rate = async () => {
    setRateErr(null);
    if (!mine.rating) return setRateErr('Pick a number from 1 to 10.');
    try { const id = isHere ? await ensureRow() : it.id; await rateSession(id, mine.rating, mine.comment); toast('Thanks. Your rating is in.'); await loadRoom(); } catch (e) { setRateErr(e.message); }
  };

  if (!it && gone) {
    return (
      <div className="liveoverlay"><div className="livewrap">
        <p>That session isn't there any more. It may have been deleted.</p>
        <button className="btn" onClick={onClose}>Back to the portal</button>
      </div></div>
    );
  }
  if (!it) return <div className="liveoverlay"><div className="livewrap"><p className="meta">Opening the session…</p></div></div>;

  const title = about ? `Proposals: ${about.title}` : rhythm?.name ?? system?.name ?? solo?.name ?? 'Session';
  return (
    <div className="liveoverlay" role="dialog" aria-modal="true" aria-label={`Live: ${title}`}>
      <div className="livebar">
        {ended ? <Tag>Ended</Tag> : isAsync ? <Tag type="live">Open until {until}</Tag> : <span className="livedot">{it.live_here ? 'Run here' : 'Live'}</span>}
        <b>{title}</b>
        <span className="meta">{fmtDay(it.started_at ?? it.held_at)}{system && rhythm ? ` · ${system.name}` : ''}</span>
        {!isAsync && (
          <LiveClock from={it.started_at} min={plannedMin} title="Session time" stopped={ended ? it.run_seconds : null} />
        )}
        <span className="people liveppl" title="In the room">
          {inRoom.map((p) => (
            <span key={p.user_id} className={online.includes(p.user_id) ? 'on' : 'off'}>
              <Avatar person={ctx.people.find((x) => x.user_id === p.user_id)} name={nameOf(p.user_id)} size={24} />
            </span>
          ))}
          <span className="meta">{isAsync ? `${answered.size} of ${invited.length || answered.size} responded` : `${inRoom.length} here`}</span>
        </span>
        {ctx.openMiles && (
          <button type="button" className="btn ghost small livemiles" onClick={() => ctx.openMiles()} title="Ask Miles about this session">
            <img className="milesmark" src="/miles.webp" alt="" /> Miles
          </button>
        )}
        <button className="btn ghost small" onClick={leave}>{ended ? 'Close' : 'Leave'}</button>
      </div>

      {deciding === 'decide' && about && <DecideDialog ctx={ctx} it={it} item={about} onDone={(ok) => { setDeciding(null); if (ok) onClose(); }} />}
      {deciding === 'keep' && about && <KeepOpenDialog ctx={ctx} it={it} item={about}
        onDone={(ok) => { setDeciding(null); if (ok) getLiveSession(it.id).then((x) => x && setIt(x)).catch(() => {}); }} />}
      {leaving && (
        <Modal title="Leave this run?" onClose={() => setLeaving(false)}
          footer={<>
            <button className="btn ghost" onClick={() => setLeaving(false)}>Keep running</button>
            <button className="btn ghost danger" onClick={discard}>Discard it</button>
            {idRef.current && <button className="btn" onClick={() => { setLeaving(false); onClose(); }}>Finish it later</button>}
          </>}>
          <p className="confirmbody">{idRef.current
            ? 'It is saved up to the last block you moved to. Finish it later from the Unfinished run note at the top of the portal, or discard it.'
            : 'Nothing has been saved yet. Discard it, or keep running.'}</p>
        </Modal>
      )}
      <SessionRun.Provider value={session}>
      <div className="livebody" ref={bodyRef} style={mainH ? { '--mainh': `${mainH}px` } : undefined}>
        <aside className="liveagenda">
          <div className="partlabel">In the session</div>
          <ol>
            {blocks.map((b, i) => (
              <li key={b.ritual_id} className={[b.ritual_id === current ? 'cur' : '', b.ritual_id === viewing && b.ritual_id !== current ? 'look' : '', b.skipped ? 'skip' : ''].join(' ')}>
                <button type="button" className="liveblock" disabled={ended}
                  onClick={() => (isAsync ? setLook(b.ritual_id) : isLead && !ended ? move(b.ritual_id) : setLook(b.ritual_id === current ? null : b.ritual_id))}>
                  <span className="n">{i + 1}</span>
                  <span className="nm">{b.ritual.name}{b.added && <span className="meta"> · added</span>}</span>
                  <span className="mins">{isAsync ? (answers.some((a) => a.ritual_id === b.ritual_id && a.user_id === ctx.userId) || emailLog.changes.some((c) => c.ritual_id === b.ritual_id && !c.undone_at) ? '✓' : '') : b.seconds ? fmtClock(b.seconds) : b.min ? `${b.min} min` : ''}</span>
                </button>
                {isLead && !ended && !isAsync && <button type="button" className="linkbtn2 skipbtn" onClick={() => skip(b.ritual_id)}>{b.skipped ? 'Unskip' : 'Skip'}</button>}
              </li>
            ))}
          </ol>
          {isLead && !ended && !isAsync && (adding ? (
            <select className="field inline" value="" aria-label="Add a ritual for this run" onChange={(e) => addBlock(e.target.value)}>
              <option value="">Add a ritual…</option>
              {[...ctx.rituals].filter((r) => !it.live_blocks.some((b) => b.ritual_id === r.id)).sort((a, b) => a.name.localeCompare(b.name))
                .map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          ) : <button type="button" className="capadd" onClick={() => setAdding(true)}>+ Ritual</button>)}
          <p className="meta" style={{ marginTop: 10 }}>{isAsync ? `On your own time: answer each one. It closes ${until}.` : isLead ? 'You lead: click a block to move everyone there.' : 'Click a block to look ahead.'}</p>

          {system?.rules && (
            <div className="siderules">
              <div className="partlabel">Rules to keep in view</div>
              <ul>{system.rules.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          )}
          {picks.length > 0 && <PickedSide ctx={ctx} picks={picks} focus={focus} onWork={mayMove && issuesBlock ? work : null} hasBlock={!!issuesBlock} />}

          <div className="partlabel" style={{ marginTop: 16 }}>{isAsync ? 'Who has responded' : "Who's here"}</div>
          {isLead && !ended && !isHere && (
            <PersonPicker ctx={ctx} exclude={invited} onPick={(p) => invite(p.user_id)} teams={pickableTeams(ctx)} onTeam={(t) => invite(...t.ids)} placeholder="Invite someone or a team…" label="Invite someone to this session" />
          )}
          {isLead && !ended && !isHere && <p className="meta">Whoever you invite sees it at the top of the portal and can {isAsync ? 'answer' : 'join'}.</p>}
          {isHere && !ended && <p className="meta">Run here: just you, on this screen. Start Live is for a session others join.</p>}
          {isLead && !ended && !isAsync && invited.length > 1 && (
            <div className="btnrow" style={{ marginTop: 4 }}>
              <button type="button" className="btn ghost small" onClick={() => markAll('present')}>All here</button>
              <button type="button" className="btn ghost small" onClick={() => markAll('absent')}>None</button>
            </div>
          )}
          <ul className="liveroom">
            {[...new Set([...invited, ...room.map((p) => p.user_id)])].map((uid) => {
              const st = room.find((p) => p.user_id === uid)?.status;
              return (
                <li key={uid}>
                  <span className={online.includes(uid) ? 'dot on' : 'dot'} aria-hidden="true" />
                  {nameOf(uid)}
                  {isAsync ? <span className="meta"> · {inRoom.some((p) => p.user_id === uid) ? 'Done' : answered.has(uid) ? 'Answering' : 'Not yet'}</span> : isLead ? (
                    <select className="field inline mini" value={st ?? ''} aria-label={`${nameOf(uid)}: attendance`}
                      onChange={(e) => markRoom(uid, e.target.value).then(loadRoom).catch((er) => toast(er.message))}>
                      <option value="" disabled>Not here</option>
                      {Object.entries(ROOM_WORDS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                    </select>
                  ) : <span className="meta"> · {ROOM_WORDS[st] ?? 'Not here'}</span>}
                </li>
              );
            })}
          </ul>
          {oneToOne && (invited.length ? invited : [...inIt]).includes(ctx.userId) && <PartsCovered ctx={ctx} blocks={blocks} past={past} />}
          <LastSession ctx={ctx} it={it} />
          <SentAhead ctx={ctx} it={it} nameOf={nameOf} />
        </aside>

        <main className="livemain">
          {/* On a phone the block sits in the bottom half; drag this bar to give it more or less room. */}
          <div className="mainhandle" role="separator" aria-orientation="horizontal" aria-label="Drag to resize the block" onPointerDown={startDrag} />
          {!ended && <FromLastTime ctx={ctx} it={it} />}
          {ended ? <p className="meta">The session has ended. Opening the recap…</p> : block ? (
            <>
              <div className="liveblockhead">
                <div>
                  <div className="partlabel">{isAsync ? `Ritual ${idx + 1} of ${blocks.length}` : viewing === current ? `Now · block ${idx + 1} of ${blocks.length}` : 'Looking ahead'}</div>
                  <h2>{block.ritual.name}</h2>
                </div>
                {viewing === current && !isAsync && (
                  <LiveClock from={it.block_started_at} min={block.min} title="Block time" stopped={ended ? 0 : null} />
                )}
                {look && !isAsync && <button className="btn small" onClick={() => setLook(null)}>Follow along</button>}
              </div>
              <RitualScreen key={block.ritual_id} ctx={ctx} ritual={block.ritual} behaviorIds={practicing} onBehaviors={isLead && !isAsync && !ended ? setPracticing : null} people={invited.length ? { invited, room: inRoom.map((p) => p.user_id) } : null}
                onNotes={isAsync ? (t) => setDraft((d) => ({ ...d, [block.ritual_id]: t })) : undefined}
                initial={isAsync ? answers.find((a) => a.ritual_id === block.ritual_id && a.user_id === ctx.userId)?.answer ?? null : null}
                live={{ it, room, mark: (uid, status) => markRoom(uid, status).then(loadRoom), ratings, shown, mine, setMine, rate, err: rateErr, isLead, inRoom: inRoom.length, nameOf, tell: isLead && !isAsync && openToAll && !oneToOne ? tell : null,
                  close: () => closeRating(it.id).then(loadRoom).catch((e) => toast(e.message)) }} />
              {oneToOne && /coach/i.test(block.ritual.name) && (
                <p className="meta coachlinks">Working on how you lead? Take the <a className="quietlink" href="/checks?check=inspire" target="_blank" rel="noopener">Inspirational Leadership</a> or <a className="quietlink" href="/checks?check=maturity" target="_blank" rel="noopener">Leadership Maturity</a> check. Only you see your result.</p>
              )}
              {isAsync && filterOf(ctx, block.ritual).key !== 'wrap_up' && (() => {
                const all = answers.filter((a) => a.ritual_id === block.ritual_id);
                const mineNow = all.find((a) => a.user_id === ctx.userId)?.answer ?? '';
                const val = draft[block.ritual_id] ?? mineNow;
                const checkIn = filterOf(ctx, block.ritual).key === 'check_in';
                return (
                  <div className="asyncanswer">
                    {!checkIn && (
                      <>
                        <label className="fl" htmlFor="as-answer">Comments</label>
                        <textarea id="as-answer" rows={4} value={val} onChange={(e) => setDraft((d) => ({ ...d, [block.ritual_id]: e.target.value }))}
                          placeholder="Anything you'd say about this if you were in the room" />
                      </>
                    )}
                    <div className="btnrow">
                      <button className="btn small" disabled={val === mineNow} onClick={() => save(block.ritual_id)}>{mineNow ? 'Save changes' : checkIn ? 'Save my check-in' : 'Save my comments'}</button>
                    </div>
                    <EmailLog log={emailLog} ritualId={block.ritual_id} first={idx === 0} toast={toast}
                      onUndone={() => { loadAnswers(); ctx.refreshItems?.(); }} />
                    {all.length > 0 && (
                      <>
                        <div className="partlabel" style={{ marginTop: 12 }}>{checkIn ? 'Check-ins' : 'Comments'} so far ({all.length})</div>
                        <ul className="plainlist">{all.map((a) => <li key={a.user_id}><b>{nameOf(a.user_id)}</b>{a.via === 'email' && <span className="meta"> · by email</span>}: <span style={{ whiteSpace: 'pre-wrap' }}>{a.answer}</span></li>)}</ul>
                      </>
                    )}
                  </div>
                );
              })()}
              <CaptureBar ctx={ctx} ritual={block.ritual} added={added} onAdded={onAdded} onNotes={() => setNotesOpen(!notesOpen)} notesOpen={notesOpen} pair={pair} />
              {!isAsync && (notesOpen || notes) && (
                <div className="livenotes">
                  <label className="fl" htmlFor="live-notes">Session notes{isLead ? '' : ', kept by whoever leads'}</label>
                  {isLead && !ended
                    ? <textarea id="live-notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={saveNotes}
                        placeholder="What was said and decided, for the recap." />
                    : <Rich text={notes || 'No notes yet.'} />}
                </div>
              )}
              {isAsync && (
                <div className="btnrow livectl">
                  <button className="btn ghost" onClick={() => go(-1)} disabled={idx <= 0}>Back</button>
                  <button className="btn ghost" onClick={() => go(1)} disabled={idx >= blocks.length - 1}>Next</button>
                  {!iAmDone && <button className="btn" onClick={done}>I'm done</button>}
                  {isLead && <span style={{ marginLeft: 'auto' }}><Emailed at={it.async_emailed_at} n={it.async_emailed} /></span>}
                  {isLead && <button className="btn ghost" onClick={() => offerAsyncShare(it)}>Email it</button>}
                  {isLead && !about && <button className="btn ghost danger" onClick={closeNow}>Close it now</button>}
                  {about && (decider || isLead) && <button className="btn ghost" onClick={() => setDeciding('keep')}>Keep it open</button>}
                  {about && decider && about.kind === 'issue' && isOpen(about) && <button className="btn" onClick={() => setDeciding('decide')}>Decide</button>}
                  {about && decider && about.kind !== 'issue' && <button className="btn ghost danger" onClick={closeNow}>Close it</button>}
                </div>
              )}
              {isLead && !isAsync && (
                <div className="btnrow livectl">
                  <button className="btn ghost" onClick={() => step(-1)} disabled={idx <= 0}>Back</button>
                  <button className="btn" onClick={() => step(1)} disabled={idx >= blocks.filter((b) => !b.skipped).length - 1}>Next block</button>
                  <button className="btn ghost danger" style={{ marginLeft: 'auto' }} onClick={end}>End session</button>
                </div>
              )}
            </>
          ) : <p className="empty">This session has no blocks.</p>}
        </main>
      </div>
      </SessionRun.Provider>
    </div>
  );
}

/**
 * The last session at hand: the one before this, of the same rhythm (or the
 * same system), with what it decided and raised, which of those are still
 * open, and its notes on request.
 */
/** Check-ins and comments people sent ahead of this date (by email or the rhythm's page), for a rhythm's session. */
function SentAhead({ ctx, it, nameOf }) {
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (it?.rhythm_id && it.scheduled_for) listRhythmAnswers(it.rhythm_id, it.scheduled_for).then(setRows).catch(() => setRows([]));
  }, [it?.rhythm_id, it?.scheduled_for]);
  if (!rows.length) return null;
  const ritualName = (id) => (ctx.allRituals ?? ctx.rituals).find((r) => r.id === id)?.name ?? 'A ritual';
  return (
    <div className="lastsession">
      <div className="partlabel" style={{ marginTop: 16 }}>Sent ahead ({rows.length})</div>
      <button type="button" className="xlink" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide them ▴' : 'Show them ▾'}</button>
      {open && (
        <ul className="plainlist">
          {rows.map((a) => <li key={`${a.ritual_id}${a.user_id}`}><b>{nameOf(a.user_id)}</b><span className="meta"> · {ritualName(a.ritual_id)}</span>: <span style={{ whiteSpace: 'pre-wrap' }}>{a.answer}</span></li>)}
        </ul>
      )}
    </div>
  );
}

/** The sessions before this one, newest first: of the same rhythm, or the same system. */
function earlierSessions(ctx, it) {
  if (!it) return [];
  const same = (x) => (it.rhythm_id ? x.rhythm_id === it.rhythm_id : it.system_category_id ? x.system_category_id === it.system_category_id : x.ritual_id === it.ritual_id);
  return (ctx.activity?.iterations ?? [])
    .filter((x) => x.id !== it.id && !x.parent_id && !x.is_draft && x.status !== 'live' && same(x) && String(x.held_at) < String(it.started_at ?? it.held_at))
    .sort((a, b) => String(b.held_at).localeCompare(String(a.held_at)));
}

/** Today's picks beside the agenda, so they stay in view from block to block. */
function PickedSide({ ctx, picks, focus, onWork, hasBlock }) {
  const items = picks.map((id) => (ctx.items ?? []).find((x) => x.id === id)).filter(Boolean);
  if (!items.length) return null;
  return (
    <div className="pickedside">
      <div className="partlabel">Picked for today ({items.length})</div>
      <ol>
        {items.map((i) => (
          <li key={i.id} className={[isOpen(i) ? '' : 'done', focus?.item === i.id ? 'cur' : ''].join(' ').trim()}>
            {onWork && isOpen(i) ? <button type="button" className="xlink" onClick={() => onWork(i)}>{i.title}</button> : i.title}
          </li>
        ))}
      </ol>
      {!hasBlock && <p className="meta">Nothing on this agenda works through {labelsFor(ctx.org).issue.many.toLowerCase()}. They stay open for next time.</p>}
    </div>
  );
}

/** How often each part of a one-to-one was covered lately. Only the people in it see this. */
function PartsCovered({ ctx, blocks, past }) {
  const last = past.slice(0, 6);
  if (last.length < 2) return null;
  const ids = new Set(last.map((x) => x.id));
  const kids = (ctx.activity?.iterations ?? []).filter((x) => ids.has(x.parent_id));
  const rows = blocks.map((b) => ({ b, n: new Set(kids.filter((k) => k.ritual_id === b.ritual_id).map((k) => k.parent_id)).size }));
  return (
    <div className="partscovered">
      <div className="partlabel" style={{ marginTop: 16 }}>Covered in the last {last.length}</div>
      <ul className="plainlist">{rows.map(({ b, n }) => <li key={b.ritual_id}><span>{b.ritual.name}</span> <span className={n * 2 < last.length ? 'meta low' : 'meta'}>{n} of {last.length}</span></li>)}</ul>
      <p className="meta">Only the people in this one-to-one see this.</p>
    </div>
  );
}

/** What the last session raised, above the agenda's first block. */
function FromLastTime({ ctx, it }) {
  const last = earlierSessions(ctx, it)[0];
  if (!last) return null;
  const labels = labelsFor(ctx.org);
  const raised = (ctx.items ?? []).filter((i) => i.source_iteration_id === last.id && i.kind !== 'notice' && !i.archived);
  if (!raised.length) return null;
  const open = raised.filter((i) => i.kind !== 'decision' && isOpen(i)).length;
  return (
    <Section k="live.last" level={4} className="lasttime" title={`From last time, ${fmtDay(last.held_at)} (${raised.length}${open ? `, ${open} still open` : ''})`}>
      <ul className="plainlist">
        {raised.map((i) => (
          <li key={i.id}>
            <span className={`kindtag k-${i.kind}`}>{labels[i.kind]?.one ?? i.kind}</span> {i.title}
            <span className="meta">{i.owner_id ? ` · ${personName(ctx, i.owner_id)}` : ''}{i.kind !== 'decision' ? (isOpen(i) ? ' · still open' : ' · done') : ''}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function LastSession({ ctx, it }) {
  const [notes, setNotes] = useState(false);
  const last = earlierSessions(ctx, it)[0];
  // An older session comes without its notes; ask for them.
  useEffect(() => { if (last?.slim) ctx.ensure?.('history').catch(() => {}); }, [last?.slim]);
  if (!last?.notes) return null;
  return (
    <div className="lastsession">
      <div className="partlabel" style={{ marginTop: 16 }}>Last session · {fmtDay(last.held_at)}</div>
      {last.notes && (
        <>
          <button type="button" className="xlink" aria-expanded={notes} onClick={() => setNotes(!notes)}>{notes ? 'Hide its notes ▴' : 'Its notes ▾'}</button>
          {notes && <div className="lastnotes"><Rich text={last.notes} /></div>}
        </>
      )}
    </div>
  );
}

/**
 * Run it on everyone's own time: pick when it closes and add a note. It opens
 * at once for whoever it's for (they see it at the top of the portal), and
 * with rhythm emails on, each of them gets an email with the link.
 */
export function AsyncStart({ ctx, system = null, ritual = null, rhythm = null, date = null, teamId = null, behaviorIds = null, fromSystem = null, onClose }) {
  const toast = useToast();
  const local = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
  const [until, setUntil] = useState(() => {
    const t = rhythm?.ends_at ?? rhythm?.starts_at;
    const at = date && t ? new Date(`${date}T${String(t).slice(0, 5)}`) : null;
    return local(at && at > new Date(Date.now() + 3600000) ? at : Date.now() + 24 * 3600000);
  });
  const [note, setNote] = useState('');
  const [share, setShare] = useState(true);
  const [busy, setBusy] = useState(false);
  const name = rhythm?.name ?? system?.name ?? ritual?.name ?? 'This session';
  // Started from Playbook, with no rhythm or team behind it: pick the team it's for.
  const pickTeam = !rhythm && !teamId;
  const teams = (ctx.teams ?? []).filter((t) => !t.archived);
  const [forTeam, setForTeam] = useState(() => (pickTeam ? (ctx.myTeamId ?? '') : ''));
  const teamFor = pickTeam ? (forTeam || null) : teamId;
  const team = (ctx.teams ?? []).find((t) => t.id === (teamFor ?? (rhythm?.audience === 'team' ? rhythm.team_id : null)));
  const forWords = rhythm ? `${rhythm.name}'s people` : team ? `everyone on ${team.name}` : 'whoever you invite once it opens';
  const go = async () => {
    if (new Date(until) <= new Date()) return toast('Pick a time to close it that is still to come.');
    setBusy(true);
    try {
      const row = await goAsync(ctx, { system, ritual, rhythm, date, teamId: teamFor, until: new Date(until).toISOString(), note, behaviorIds, fromSystem });
      toast('Open. They see it at the top of the portal.');
      onClose(); ctx.openLive(row.id);
      // As a story does: once it's open, offer the email, to check who it goes to and add a note.
      if (share) offerAsyncShare(row);
    } catch (e) { toast(e.message); setBusy(false); }
  };
  return (
    <Modal title={`Run ${name} on everyone's own time`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={go} disabled={busy}>{busy ? 'Opening…' : 'Open it'}</button></>}>
      <p className="meta">It opens now for {forWords}. Each person answers its rituals, adds items and rates it in the portal, then says they're done. It closes at the time below, or when you close it, and counts as held if at least half respond.</p>
      {pickTeam && (
        <>
          <label className="fl" htmlFor="as-team">Who is it for?</label>
          <select id="as-team" className="field" value={forTeam} onChange={(e) => setForTeam(e.target.value)}>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            <option value="">Only people I invite once it opens</option>
          </select>
        </>
      )}
      <label className="fl" htmlFor="as-until">It closes</label>
      <input id="as-until" type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
      <label className="fl" htmlFor="as-note">A note at the top, optional</label>
      <textarea id="as-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Short week, so we're doing this one on our own time. Please answer by Thursday noon." />
      <CheckOption on={share} set={setShare}>Email it to my team. After it is posted you can check who it goes to, add a note, and send it.</CheckOption>
    </Modal>
  );
}

/** Asks for the async email once a run is open, as a story asks for the team email. */
export function offerAsyncShare(it) {
  window.dispatchEvent(new CustomEvent('cp-share', { detail: { kind: 'async', record: it } }));
}

/** What Miles is asked when an email's Update with Miles opens a ritual: the start of a question to finish. */
export function milesAsk(ctx, ritual, name) {
  const key = filterOf(ctx, ritual).key;
  const lead = `I'm answering "${ritual.name}" in ${name} on my own time. `;
  // The organization's own words for each kind, as the email uses.
  const l = labelsFor(ctx.org);
  const w = (k) => l[k]?.many?.toLowerCase() ?? `${k}s`;
  return lead + ({
    rocks: `Help me give each of my ${w('rock')} this week's code (G, Y, R or C), with a short note on any that aren't G. Here's where they stand: `,
    commitments: `Help me update my open ${w('commitment')}: which are done, and new due dates for any that moved. Here's where they stand: `,
    issues: `Help me update the ${w('issue')} I own, and raise any new ones. Here's what changed: `,
    measures: "Help me enter this week's numbers for the measures I own: ",
    status_request: `Help me update my ${ctx.org.execute_enabled ? `${w('rock')}, ` : ''}measures and ${w('commitment')} before it closes. Here's where things stand: `,
    headlines: 'Help me add my headlines: '
  }[key] ?? '');
}

/**
 * Emails an async run, as a story is emailed: the addresses start as the
 * people it's for (without you, and without anyone who turned these emails
 * off); add a team or everyone, or type addresses. Each person's email is made
 * for them: every ritual, with their own rocks, commitments, issues and
 * measures, and links straight to each ritual and to Miles. Preview shows one.
 */
export function AsyncShareDialog({ ctx, it, onClose }) {
  const toast = useToast();
  const { org } = ctx;
  const [people, setPeople] = useState(null);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const rhythm = it.rhythm_id ? (ctx.rhythms ?? []).find((r) => r.id === it.rhythm_id) : null;
  const name = rhythm?.name ?? (ctx.allSystems ?? ctx.systems).find((s) => s.id === it.system_category_id)?.name
    ?? (ctx.allRituals ?? ctx.rituals).find((r) => r.id === it.ritual_id)?.name ?? 'This session';
  const audience = liveAudience(ctx, it);
  const forThem = (list) => list.filter((m) => !audience || audience.has(m.userId));

  useEffect(() => {
    listAsyncEmails(org.id).then((list) => {
      setPeople(list);
      setTo(forThem(list).filter((m) => m.on && m.userId !== ctx.userId).map((m) => m.email).join(', '));
    }).catch(() => setPeople([]));
  }, [it.id]);

  const off = forThem(people ?? []).filter((m) => !m.on);
  const send = async (asPreview) => {
    const list = splitAddresses(to);
    if (!list.length) return toast('Add at least one email address.');
    setBusy(true);
    try {
      const res = await sendRhythmEmail({ asyncId: it.id, to: asPreview ? [list[0]] : list, note: note.trim() || null, preview: asPreview });
      const extra = [
        res.missing?.length ? `${res.missing.length} not in ${org.name} (${res.missing.join(', ')})` : '',
        res.optedOut?.length ? `${res.optedOut.length} turned these emails off` : ''
      ].filter(Boolean).join('; ');
      if (asPreview) { setPreview(res.mails?.[0] ?? null); if (!res.mails?.length) toast(extra || 'Nobody to preview.'); }
      else { toast(`Sent to ${res.sent} ${res.sent === 1 ? 'person' : 'people'}${extra ? `. Skipped ${extra}` : ''}.`); onClose(); }
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal title={`Email ${name}`} onClose={onClose} wide
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn ghost" onClick={() => send(true)} disabled={busy}>Preview</button>
        <button className="btn" onClick={() => send(false)} disabled={busy}>{busy ? 'Working…' : 'Send'}</button>
      </>}>
      <p className="meta">Open for answers until {it.async_until ? fmtDayTime(it.async_until) : 'its deadline'}.</p>
      <Recipients ctx={ctx} id="asyncTo" value={to} onChange={setTo} exclude={ctx.userId}
        people={people?.map((m) => ({ ...m, off: !m.on }))}
        hint={<>{people === null ? 'Finding who it is for…' : 'Started with the people it is for, without you. Add or remove anyone in the organization.'}
          {off.length > 0 && ` ${off.map((m) => m.name ?? m.email).join(', ')} turned these emails off; they still see it at the top of the portal.`}</>} />
      <label className="fl" htmlFor="asyncNote">Add a note, optional</label>
      <RichTextArea id="asyncNote" rows={3} value={note} onChange={setNote} />
      <p className="meta" style={{ marginTop: 12 }}>
        Each person gets their own email: every ritual in it, with their own rocks, commitments, issues and measures
        where a ritual asks for them, and links that open the portal right at each ritual. Update with Miles opens Miles
        there to make the updates. Preview shows the first person's.
      </p>
      {preview && (
        <div className="mailpreview">
          <div className="meta">To {preview.to} · {preview.subject}</div>
          <iframe title="Email preview" srcDoc={preview.html} sandbox="" />
        </div>
      )}
    </Modal>
  );
}

/**
 * What your emailed replies did to this ritual, as a log rather than an
 * answer box: when each email came, every change it made with Undo, and what
 * you wrote. Changes tied to no ritual (marked done, items) show under the first.
 */
function EmailLog({ log, ritualId, first, toast, onUndone }) {
  const [seen, setSeen] = useState(null);
  const mine = log.changes.filter((c) => c.ritual_id === ritualId || (first && !c.ritual_id));
  if (!mine.length) return null;
  const byMail = [...new Set(mine.map((c) => c.inbound_id))].map((id) => ({ mail: log.mails.find((m) => m.id === id), changes: mine.filter((c) => c.inbound_id === id) }));
  const undo = async (c) => {
    try {
      const r = await undoEmailChange(c.id);
      toast(r.ok ? 'Undone.' : r.message);
      onUndone();
    } catch (e) { toast(e.message); }
  };
  return (
    <div className="emaillog">
      {byMail.map(({ mail, changes }) => (
        <div key={mail?.id ?? changes[0].inbound_id} className="emaillogentry">
          <div className="fl">By email{mail ? ` · ${fmtDayTime(mail.received_at)}` : ''} · Miles</div>
          {changes.map((c) => (
            <div key={c.id} className={`meta histline${c.undone_at ? ' undone' : ''}`}>
              {c.label}
              {c.undone_at ? ' · undone' : <> · <button type="button" className="xlink" onClick={() => undo(c)}>Undo</button></>}
            </div>
          ))}
          {mail?.body && (
            <>
              <button type="button" className="xlink" aria-expanded={seen === mail.id} onClick={() => setSeen(seen === mail.id ? null : mail.id)}>
                {seen === mail.id ? 'Hide what you wrote ▴' : 'See what you wrote ▾'}
              </button>
              {seen === mail.id && <div className="meta emailbody">{mail.body}</div>}
            </>
          )}
        </div>
      ))}
    </div>
  );
}
