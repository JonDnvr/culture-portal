import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Tag, useToast, confirmAction, Modal } from '../components/ui.jsx';
import RitualScreen, { filterOf } from '../components/FilterView.jsx';
import { CaptureBar, fmtClock } from './Cadence.jsx';
import { agendaOf } from '../lib/agenda.js';
import { saveItem } from '../lib/execute.js';
import { labelsFor, isOpen, personName } from '../components/items.jsx';
import { Rich, RichTextArea } from '../components/RichText.jsx';
import { setActiveSession } from '../lib/sessionScope.js';
import {
  getLiveSession, liveSet, joinLive, setRoomStatus, listSessionPeople, rateSession, listRatings, listRatingsShown,
  closeRating, subscribeLive, setSessionRituals, startLive, liveInvite, startAsync, listAnswers, saveAnswer, closeAsync, sendRhythmEmail, listAsyncEmails
} from '../lib/api.js';
import { liveAudience } from '../lib/teams.js';

const IN_ROOM = ['present', 'late', 'early'];
const ROOM_WORDS = { present: 'Here', late: 'Arrived late', early: 'Left early', absent_notice: 'Absent, told us', absent: 'Absent' };

/** A system's In the session blocks, or the one ritual, as a live session's agenda. */
export function liveBlocksFor(ctx, { system = null, ritual = null }) {
  if (ritual) return [{ ritual_id: ritual.id, min: ritual.minutes ?? null }];
  return agendaOf(ctx, system.id).filter((x) => x.part === 'meeting' && !x.ritual.archived)
    .map((x) => ({ ritual_id: x.ritual.id, min: x.min ?? null }));
}

/**
 * Start a live session and open it: a system or one ritual, for a rhythm's
 * date, for a team, or on its own (then only whoever is invited sees it).
 */
export async function goLive(ctx, { system = null, ritual = null, rhythm = null, date = null, teamId = null }) {
  const blocks = liveBlocksFor(ctx, { system, ritual });
  const row = await startLive(ctx.org.id, {
    systemId: system?.id ?? null, ritualId: ritual?.id ?? null, rhythmId: rhythm?.id ?? null,
    scheduledFor: rhythm ? date : null, teamId: teamId ?? (rhythm?.audience === 'team' ? rhythm.team_id : null) ?? null,
    blocks, behaviorIds: liveCredit(ctx, blocks)
  });
  ctx.openLive(row.id);
  return row;
}

/**
 * Start an async run: open until `until` for whoever it's for, answered on
 * each person's own time. Returns the session; the caller emails it.
 */
export async function goAsync(ctx, { system = null, ritual = null, rhythm = null, date = null, teamId = null, until, note = null }) {
  const blocks = liveBlocksFor(ctx, { system, ritual }).map((b) => ({ ...b, behavior_ids: liveCredit(ctx, [b]) }));
  const team = teamId ?? (rhythm?.audience === 'team' ? rhythm.team_id : null) ?? null;
  const audience = liveAudience(ctx, { rhythm_id: rhythm?.id ?? null, team_id: team, recorded_by: ctx.userId });
  return startAsync(ctx.org.id, {
    systemId: system?.id ?? null, ritualId: ritual?.id ?? null, rhythmId: rhythm?.id ?? null, scheduledFor: rhythm ? date : null,
    teamId: team, blocks, behaviorIds: liveCredit(ctx, blocks), until, note,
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
export default function LiveSession({ ctx, iterationId, onClose, startAt = null }) {
  const toast = useToast();
  const [it, setIt] = useState(null);
  const [room, setRoom] = useState([]);
  const [online, setOnline] = useState([]);
  // A block someone looks at ahead of the facilitator; async, the ritual an email link opened.
  const [look, setLook] = useState(startAt?.ritualId ?? null);
  const [added, setAdded] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [mine, setMine] = useState({ rating: null, comment: '' });
  const [ratings, setRatings] = useState([]);    // all, with comments: the facilitator's view
  const [shown, setShown] = useState([]);        // everyone's numbers, once revealed
  const [adding, setAdding] = useState(false);
  const [rateErr, setRateErr] = useState(null);   // stays beside the button until the next try
  const [answers, setAnswers] = useState([]);     // async: everyone's answers, by ritual
  const [draft, setDraft] = useState({});         // async: yours, by ritual, until saved
  const loadAnswers = () => listAnswers(iterationId).then(setAnswers).catch(() => {});
  const itemsTimer = useRef(null);

  const loadRoom = async () => {
    const [p, r, s] = await Promise.all([listSessionPeople(iterationId), listRatings(iterationId), listRatingsShown(iterationId)]);
    setRoom(p ?? []); setRatings(r); setShown(s);
    const me = r.find((x) => x.user_id === ctx.userId);
    if (me) setMine((m) => (m.rating == null ? { rating: me.rating, comment: me.comment ?? '' } : m));
  };

  useEffect(() => {
    let live = true;
    (async () => {
      const row = await getLiveSession(iterationId);
      if (!live) return;
      setIt(row);
      if (row?.status === 'live' && !ctx.isSuper) {
        const late = Date.now() - new Date(row.started_at).getTime() > 5 * 60000;
        await joinLive(iterationId, late).catch(() => {});
      }
      await loadRoom();
      if (row?.status === 'open' || row?.async_until) loadAnswers();
    })();
    const stop = subscribeLive(iterationId, ctx.org.id, ctx.userId, {
      onSession: (row) => { if (row?.id) setIt(row); },
      onRoom: () => { loadRoom(); },
      // Items change often in a session; one refetch after a quiet moment.
      onItems: () => { clearTimeout(itemsTimer.current); itemsTimer.current = setTimeout(() => ctx.refreshItems?.(), 500); },
      onPresence: (ids) => setOnline(ids),
      onAnswers: () => loadAnswers()
    });
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { live = false; stop(); clearInterval(tick); clearTimeout(itemsTimer.current); };
  }, [iterationId]);

  const rhythm = it?.rhythm_id ? (ctx.rhythms ?? []).find((r) => r.id === it.rhythm_id) : null;
  const system = it?.system_category_id ? (ctx.allSystems ?? ctx.systems).find((s) => s.id === it.system_category_id) : null;
  const solo = it?.ritual_id ? (ctx.allRituals ?? ctx.rituals).find((r) => r.id === it.ritual_id) : null;
  const ritualOf = (id) => (ctx.allRituals ?? ctx.rituals).find((r) => r.id === id);
  const blocks = (it?.live_blocks ?? []).map((b) => ({ ...b, ritual: ritualOf(b.ritual_id) })).filter((b) => b.ritual);
  const isLead = !!it && (it.recorded_by === ctx.userId || it.run_by === ctx.userId || ctx.canEdit
    || (rhythm && (ctx.canEdit || (ctx.canLead && (rhythm.created_by === ctx.userId || rhythm.facilitator_id === ctx.userId)))));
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
  const until = it?.async_until ? new Date(it.async_until).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const nameOf = (uid) => ctx.people.find((p) => p.user_id === uid)?.display_name ?? 'Someone';
  // Who it's for: the rhythm or team's people and anyone invited (the whole org shows only the room).
  const invited = useMemo(() => (it ? [...(liveAudience(ctx, it) ?? [])] : []), [it, ctx.teamMembers, ctx.rhythms]);
  const [inviting, setInviting] = useState(false);
  const invite = (uid) => liveInvite(it.id, [...new Set([...(it.live_invites ?? []), uid])]).catch((e) => toast(e.message));
  const inRoom = room.filter((p) => IN_ROOM.includes(p.status));
  const sessionSecs = it?.started_at ? (now - new Date(it.started_at).getTime()) / 1000 : 0;
  const blockSecs = it?.block_started_at ? (now - new Date(it.block_started_at).getTime()) / 1000 : 0;
  const plannedMin = blocks.filter((b) => !b.skipped).reduce((a, b) => a + (b.min ?? 0), 0);
  const ended = it?.status === 'closed';
  const answered = new Set([...answers.map((a) => a.user_id), ...inRoom.map((p) => p.user_id)]);
  const iAmDone = inRoom.some((p) => p.user_id === ctx.userId);
  // While it's live or open, what Miles adds belongs to it.
  useEffect(() => (it?.id && ['live', 'open'].includes(it.status) ? setActiveSession({ id: it.id }) : undefined), [it?.id, it?.status]);
  // Once it ends, everyone lands on the recap.
  useEffect(() => { if (ended) { onClose(); ctx.openRecord('iteration', it.id); } }, [ended]);

  const move = async (ritualId, nextBlocks = null) => {
    // The block being left keeps the time it ran.
    const kept = (nextBlocks ?? it.live_blocks).map((b) => (b.ritual_id === current
      ? { ...b, seconds: Math.round((b.seconds ?? 0) + blockSecs) } : b));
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
  const end = async () => {
    if (!(await confirmAction({ title: 'End the session for everyone?', body: 'The recap opens on every screen. Items saved in it stay, and the ratings so far show on it.', action: 'End session', danger: false }))) return;
    const done = it.live_blocks.map((b) => (b.ritual_id === current ? { ...b, seconds: Math.round((b.seconds ?? 0) + blockSecs) } : b));
    try {
      await liveSet(it.id, current, done, true);
      if (ratings.length) await closeRating(it.id).catch(() => {});
      // A system session credits each block that ran, as a run of its ritual.
      if (it.system_category_id) {
        const ran = done.filter((b) => !b.skipped && (b.seconds || b.ritual_id === current));
        await setSessionRituals(ctx.org.id, it.id, ran.map((b) => ({ ritualId: b.ritual_id, behaviorIds: liveCredit(ctx, [b]), runSeconds: b.seconds ?? null })))
          .catch(() => {});
      }
    } catch (e) { toast(e.message); }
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
    if (x.kind !== 'award') { try { await saveItem(ctx.org.id, { id: x.id, source_iteration_id: it.id }); } catch { /* the item stays; only the link is missing */ } }
  };
  const rate = async () => {
    setRateErr(null);
    if (!mine.rating) return setRateErr('Pick a number from 1 to 10.');
    try { await rateSession(it.id, mine.rating, mine.comment); toast('Thanks. Your rating is in.'); await loadRoom(); } catch (e) { setRateErr(e.message); }
  };

  if (!it) return <div className="liveoverlay"><div className="livewrap"><p className="meta">Opening the session…</p></div></div>;

  const title = rhythm?.name ?? system?.name ?? solo?.name ?? 'Session';
  return (
    <div className="liveoverlay" role="dialog" aria-modal="true" aria-label={`Live: ${title}`}>
      <div className="livebar">
        {ended ? <Tag>Ended</Tag> : isAsync ? <Tag type="live">Open until {until}</Tag> : <span className="livedot">Live</span>}
        <b>{title}</b>
        <span className="meta">{new Date(it.started_at ?? it.held_at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}{system && rhythm ? ` · ${system.name}` : ''}</span>
        {!isAsync && (
          <span className={plannedMin && sessionSecs > plannedMin * 60 ? 'liveclock over' : 'liveclock'} title="Session time">
            {fmtClock(ended ? it.run_seconds ?? sessionSecs : sessionSecs)}{plannedMin ? ` / ${plannedMin} min` : ''}
          </span>
        )}
        <span className="people liveppl" title="In the room">
          {inRoom.map((p) => (
            <span key={p.user_id} className={online.includes(p.user_id) ? 'on' : 'off'}>
              <Avatar person={ctx.people.find((x) => x.user_id === p.user_id)} name={nameOf(p.user_id)} size={24} />
            </span>
          ))}
          <span className="meta">{isAsync ? `${answered.size} of ${invited.length || answered.size} responded` : `${inRoom.length} here`}</span>
        </span>
        <button className="btn ghost small" onClick={onClose}>{ended ? 'Close' : 'Leave'}</button>
      </div>

      <div className="livebody">
        <aside className="liveagenda">
          <div className="partlabel">In the session</div>
          <ol>
            {blocks.map((b, i) => (
              <li key={b.ritual_id} className={[b.ritual_id === current ? 'cur' : '', b.ritual_id === viewing && b.ritual_id !== current ? 'look' : '', b.skipped ? 'skip' : ''].join(' ')}>
                <button type="button" className="liveblock" disabled={ended}
                  onClick={() => (isAsync ? setLook(b.ritual_id) : isLead && !ended ? move(b.ritual_id) : setLook(b.ritual_id === current ? null : b.ritual_id))}>
                  <span className="n">{i + 1}</span>
                  <span className="nm">{b.ritual.name}{b.added && <span className="meta"> · added</span>}</span>
                  <span className="mins">{isAsync ? (answers.some((a) => a.ritual_id === b.ritual_id && a.user_id === ctx.userId) ? '✓' : '') : b.seconds ? fmtClock(b.seconds) : b.min ? `${b.min} min` : ''}</span>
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
          ) : <button type="button" className="btn ghost small" onClick={() => setAdding(true)}>Add a ritual</button>)}
          <p className="meta" style={{ marginTop: 10 }}>{isAsync ? `On your own time: answer each one. It closes ${until}.` : isLead ? 'You lead: click a block to move everyone there.' : 'Click a block to look ahead.'}</p>

          <div className="partlabel" style={{ marginTop: 16 }}>{isAsync ? 'Who has responded' : "Who's here"}</div>
          {isLead && !ended && (inviting ? (
            <select className="field inline" value="" aria-label="Invite someone to this session" onChange={(e) => { if (e.target.value) invite(e.target.value); setInviting(false); }}>
              <option value="">Invite someone…</option>
              {(ctx.people ?? []).filter((p) => p.user_id && p.in_org !== false && !invited.includes(p.user_id))
                .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name)))
                .map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
            </select>
          ) : <button type="button" className="btn ghost small" onClick={() => setInviting(true)}>Invite someone</button>)}
          {isLead && !ended && <p className="meta">Whoever you invite sees it at the top of the portal and can {isAsync ? 'answer' : 'join'}.</p>}
          <ul className="liveroom">
            {[...new Set([...invited, ...room.map((p) => p.user_id)])].map((uid) => {
              const st = room.find((p) => p.user_id === uid)?.status;
              return (
                <li key={uid}>
                  <span className={online.includes(uid) ? 'dot on' : 'dot'} aria-hidden="true" />
                  {nameOf(uid)}
                  {isAsync ? <span className="meta"> · {inRoom.some((p) => p.user_id === uid) ? 'Done' : answered.has(uid) ? 'Answering' : 'Not yet'}</span> : isLead ? (
                    <select className="field inline mini" value={st ?? ''} aria-label={`${nameOf(uid)}: attendance`}
                      onChange={(e) => setRoomStatus(it.id, uid, e.target.value).then(loadRoom).catch((er) => toast(er.message))}>
                      <option value="" disabled>Not here</option>
                      {Object.entries(ROOM_WORDS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                    </select>
                  ) : <span className="meta"> · {ROOM_WORDS[st] ?? 'Not here'}</span>}
                </li>
              );
            })}
          </ul>
          <LastSession ctx={ctx} it={it} />
        </aside>

        <main className="livemain">
          {ended ? <p className="meta">The session has ended. Opening the recap…</p> : block ? (
            <>
              <div className="liveblockhead">
                <div>
                  <div className="partlabel">{isAsync ? `Ritual ${idx + 1} of ${blocks.length}` : viewing === current ? `Now · block ${idx + 1} of ${blocks.length}` : 'Looking ahead'}</div>
                  <h2>{block.ritual.name}</h2>
                </div>
                {viewing === current && !isAsync && (
                  <span className={block.min && blockSecs > block.min * 60 ? 'liveclock over' : 'liveclock'} title="Block time">
                    {fmtClock(blockSecs)}{block.min ? ` / ${block.min} min` : ''}
                  </span>
                )}
                {look && !isAsync && <button className="btn small" onClick={() => setLook(null)}>Follow along</button>}
              </div>
              <RitualScreen key={block.ritual_id} ctx={ctx} ritual={block.ritual} people={invited.length ? { invited, room: inRoom.map((p) => p.user_id) } : null}
                onNotes={isAsync ? (t) => setDraft((d) => ({ ...d, [block.ritual_id]: t })) : undefined}
                live={{ it, ratings, shown, mine, setMine, rate, err: rateErr, isLead, inRoom: inRoom.length, nameOf,
                  close: () => closeRating(it.id).then(loadRoom).catch((e) => toast(e.message)) }} />
              {isAsync && filterOf(ctx, block.ritual).key !== 'wrap_up' && (() => {
                const all = answers.filter((a) => a.ritual_id === block.ritual_id);
                const mineNow = all.find((a) => a.user_id === ctx.userId)?.answer ?? '';
                const val = draft[block.ritual_id] ?? mineNow;
                return (
                  <div className="asyncanswer">
                    <label className="fl" htmlFor="as-answer">Your answer</label>
                    <textarea id="as-answer" rows={4} value={val} onChange={(e) => setDraft((d) => ({ ...d, [block.ritual_id]: e.target.value }))}
                      placeholder="What you'd say if you were in the room" />
                    <div className="btnrow">
                      <button className="btn small" disabled={val === mineNow} onClick={() => save(block.ritual_id)}>{mineNow ? 'Save changes' : 'Save my answer'}</button>
                    </div>
                    {all.length > 0 && (
                      <>
                        <div className="partlabel" style={{ marginTop: 12 }}>Answers so far ({all.length})</div>
                        <ul className="plainlist">{all.map((a) => <li key={a.user_id}><b>{nameOf(a.user_id)}</b>: <span style={{ whiteSpace: 'pre-wrap' }}>{a.answer}</span></li>)}</ul>
                      </>
                    )}
                  </div>
                );
              })()}
              <CaptureBar ctx={ctx} ritual={block.ritual} added={added} onAdded={onAdded} onNotes={() => {}} notesOpen={false} />
              {isAsync && (
                <div className="btnrow livectl">
                  <button className="btn ghost" onClick={() => go(-1)} disabled={idx <= 0}>Back</button>
                  <button className="btn ghost" onClick={() => go(1)} disabled={idx >= blocks.length - 1}>Next</button>
                  {!iAmDone && <button className="btn" onClick={done}>I'm done</button>}
                  {isLead && <button className="btn ghost" style={{ marginLeft: 'auto' }} onClick={() => offerAsyncShare(it)}>Email it</button>}
                  {isLead && <button className="btn ghost danger" onClick={closeNow}>Close it now</button>}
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
    </div>
  );
}

/**
 * The last session at hand: the one before this, of the same rhythm (or the
 * same system), with what it decided and raised, which of those are still
 * open, and its notes on request.
 */
function LastSession({ ctx, it }) {
  const [notes, setNotes] = useState(false);
  const same = (x) => (it.rhythm_id ? x.rhythm_id === it.rhythm_id : it.system_category_id ? x.system_category_id === it.system_category_id : x.ritual_id === it.ritual_id);
  const last = (ctx.activity?.iterations ?? [])
    .filter((x) => x.id !== it.id && !x.parent_id && !x.is_draft && x.status !== 'live' && same(x) && String(x.held_at) < String(it.started_at ?? it.held_at))
    .sort((a, b) => String(b.held_at).localeCompare(String(a.held_at)))[0];
  if (!last) return null;
  const labels = labelsFor(ctx.org);
  const raised = (ctx.items ?? []).filter((i) => i.source_iteration_id === last.id && i.kind !== 'notice');
  return (
    <div className="lastsession">
      <div className="partlabel" style={{ marginTop: 16 }}>Last session · {new Date(last.held_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</div>
      {raised.length ? (
        <ul className="plainlist">
          {raised.map((i) => (
            <li key={i.id}>
              <span className={`kindtag k-${i.kind}`}>{labels[i.kind]?.one ?? i.kind}</span> {i.title}
              <span className="meta">{i.owner_id ? ` · ${personName(ctx, i.owner_id)}` : ''}{i.kind !== 'decision' ? (isOpen(i) ? ' · still open' : ' · done') : ''}</span>
            </li>
          ))}
        </ul>
      ) : <p className="meta">Nothing was raised in it.</p>}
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
export function AsyncStart({ ctx, system = null, ritual = null, rhythm = null, date = null, teamId = null, onClose }) {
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
      const row = await goAsync(ctx, { system, ritual, rhythm, date, teamId: teamFor, until: new Date(until).toISOString(), note });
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
      <label className="toggle" style={{ marginTop: 12 }}>
        <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
        <span>Email it to my team. After it is posted you can check who it goes to, add a note, and send it.</span>
      </label>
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
    status_request: `Help me update my ${w('rock')}, measures and ${w('commitment')} before it closes. Here's where things stand: `,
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
  const teams = (ctx.teams ?? []).filter((t) => !t.archived);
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

  const addresses = () => to.split(/[,;\s]+/).filter(Boolean);
  const add = (teamId) => {
    const have = new Set(addresses().map((a) => a.toLowerCase()));
    const more = (people ?? []).filter((m) => m.on && (teamId === 'all' || m.teamIds.includes(teamId)) && m.userId !== ctx.userId)
      .map((m) => m.email).filter((e) => !have.has(e.toLowerCase()));
    setTo([...addresses(), ...more].join(', '));
  };
  const off = forThem(people ?? []).filter((m) => !m.on);
  const send = async (asPreview) => {
    const list = addresses();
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
      <p className="meta">Open for answers until {it.async_until ? new Date(it.async_until).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'its deadline'}.</p>
      <label className="fl" htmlFor="asyncTo">Send to</label>
      <textarea id="asyncTo" rows={3} placeholder="Email addresses, separated by commas" value={to} onChange={(e) => setTo(e.target.value)} />
      <p className="meta" style={{ marginTop: 4 }}>
        {people === null ? 'Finding who it is for…' : 'Started with the people it is for, without you. Add or remove anyone in the organization.'}
        {off.length > 0 && ` ${off.map((m) => m.name ?? m.email).join(', ')} turned these emails off; they still see it at the top of the portal.`}
      </p>
      {(people ?? []).length > 0 && (
        <div className="tagrow">
          <span className="meta">Add:</span>
          {teams.map((t) => <button key={t.id} type="button" className="btn ghost small" onClick={() => add(t.id)}>{t.name}</button>)}
          <button type="button" className="btn ghost small" onClick={() => add('all')}>Everyone in {org.name}</button>
        </div>
      )}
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
