import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Tag, useToast, confirmAction } from '../components/ui.jsx';
import RitualScreen from '../components/FilterView.jsx';
import { CaptureBar, fmtClock } from './Cadence.jsx';
import { agendaOf } from '../lib/agenda.js';
import { saveItem } from '../lib/execute.js';
import { labelsFor, isOpen, personName } from '../components/items.jsx';
import { Rich } from '../components/RichText.jsx';
import { setActiveSession } from '../lib/sessionScope.js';
import {
  getLiveSession, liveSet, joinLive, setRoomStatus, listSessionPeople, rateSession, listRatings, listRatingsShown,
  closeRating, subscribeLive, setSessionRituals, startLive, liveInvite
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
 */
export default function LiveSession({ ctx, iterationId, onClose }) {
  const toast = useToast();
  const [it, setIt] = useState(null);
  const [room, setRoom] = useState([]);
  const [online, setOnline] = useState([]);
  const [look, setLook] = useState(null);        // a block someone looks at ahead of the facilitator
  const [added, setAdded] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [mine, setMine] = useState({ rating: null, comment: '' });
  const [ratings, setRatings] = useState([]);    // all, with comments: the facilitator's view
  const [shown, setShown] = useState([]);        // everyone's numbers, once revealed
  const [adding, setAdding] = useState(false);
  const [rateErr, setRateErr] = useState(null);   // stays beside the button until the next try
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
    })();
    const stop = subscribeLive(iterationId, ctx.org.id, ctx.userId, {
      onSession: (row) => { if (row?.id) setIt(row); },
      onRoom: () => { loadRoom(); },
      // Items change often in a session; one refetch after a quiet moment.
      onItems: () => { clearTimeout(itemsTimer.current); itemsTimer.current = setTimeout(() => ctx.refreshItems?.(), 500); },
      onPresence: (ids) => setOnline(ids)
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
  const current = it?.current_block ?? null;
  const viewing = look ?? current;
  const block = blocks.find((b) => b.ritual_id === viewing) ?? blocks[0];
  const idx = blocks.findIndex((b) => b.ritual_id === current);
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
  // While it's live, what Miles adds belongs to it.
  useEffect(() => (it?.id && it.status === 'live' ? setActiveSession({ id: it.id }) : undefined), [it?.id, it?.status]);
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
        {ended ? <Tag>Ended</Tag> : <span className="livedot">Live</span>}
        <b>{title}</b>
        <span className="meta">{new Date(it.started_at ?? it.held_at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}{system && rhythm ? ` · ${system.name}` : ''}</span>
        <span className={plannedMin && sessionSecs > plannedMin * 60 ? 'liveclock over' : 'liveclock'} title="Session time">
          {fmtClock(ended ? it.run_seconds ?? sessionSecs : sessionSecs)}{plannedMin ? ` / ${plannedMin} min` : ''}
        </span>
        <span className="people liveppl" title="In the room">
          {inRoom.map((p) => (
            <span key={p.user_id} className={online.includes(p.user_id) ? 'on' : 'off'}>
              <Avatar person={ctx.people.find((x) => x.user_id === p.user_id)} name={nameOf(p.user_id)} size={24} />
            </span>
          ))}
          <span className="meta">{inRoom.length} here</span>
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
                  onClick={() => (isLead && !ended ? move(b.ritual_id) : setLook(b.ritual_id === current ? null : b.ritual_id))}>
                  <span className="n">{i + 1}</span>
                  <span className="nm">{b.ritual.name}{b.added && <span className="meta"> · added</span>}</span>
                  <span className="mins">{b.seconds ? fmtClock(b.seconds) : b.min ? `${b.min} min` : ''}</span>
                </button>
                {isLead && !ended && <button type="button" className="linkbtn2 skipbtn" onClick={() => skip(b.ritual_id)}>{b.skipped ? 'Unskip' : 'Skip'}</button>}
              </li>
            ))}
          </ol>
          {isLead && !ended && (adding ? (
            <select className="field inline" value="" aria-label="Add a ritual for this run" onChange={(e) => addBlock(e.target.value)}>
              <option value="">Add a ritual…</option>
              {[...ctx.rituals].filter((r) => !it.live_blocks.some((b) => b.ritual_id === r.id)).sort((a, b) => a.name.localeCompare(b.name))
                .map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          ) : <button type="button" className="btn ghost small" onClick={() => setAdding(true)}>Add a ritual</button>)}
          <p className="meta" style={{ marginTop: 10 }}>{isLead ? 'You lead: click a block to move everyone there.' : 'Click a block to look ahead.'}</p>

          <div className="partlabel" style={{ marginTop: 16 }}>Who's here</div>
          {isLead && !ended && (inviting ? (
            <select className="field inline" value="" aria-label="Invite someone to this session" onChange={(e) => { if (e.target.value) invite(e.target.value); setInviting(false); }}>
              <option value="">Invite someone…</option>
              {(ctx.people ?? []).filter((p) => p.user_id && p.in_org !== false && !invited.includes(p.user_id))
                .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name)))
                .map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
            </select>
          ) : <button type="button" className="btn ghost small" onClick={() => setInviting(true)}>Invite someone</button>)}
          {isLead && !ended && <p className="meta">Whoever you invite sees it is live at the top of the portal and can join.</p>}
          <ul className="liveroom">
            {[...new Set([...invited, ...room.map((p) => p.user_id)])].map((uid) => {
              const st = room.find((p) => p.user_id === uid)?.status;
              return (
                <li key={uid}>
                  <span className={online.includes(uid) ? 'dot on' : 'dot'} aria-hidden="true" />
                  {nameOf(uid)}
                  {isLead ? (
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
                  <div className="partlabel">{viewing === current ? `Now · block ${idx + 1} of ${blocks.length}` : 'Looking ahead'}</div>
                  <h2>{block.ritual.name}</h2>
                </div>
                {viewing === current && (
                  <span className={block.min && blockSecs > block.min * 60 ? 'liveclock over' : 'liveclock'} title="Block time">
                    {fmtClock(blockSecs)}{block.min ? ` / ${block.min} min` : ''}
                  </span>
                )}
                {look && <button className="btn small" onClick={() => setLook(null)}>Follow along</button>}
              </div>
              <RitualScreen ctx={ctx} ritual={block.ritual} people={invited.length ? { invited, room: inRoom.map((p) => p.user_id) } : null}
                live={{ it, ratings, shown, mine, setMine, rate, err: rateErr, isLead, inRoom: inRoom.length, nameOf,
                  close: () => closeRating(it.id).then(loadRoom).catch((e) => toast(e.message)) }} />
              <CaptureBar ctx={ctx} ritual={block.ritual} added={added} onAdded={onAdded} onNotes={() => {}} notesOpen={false} />
              {isLead && (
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
