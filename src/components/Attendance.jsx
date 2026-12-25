import React, { useEffect, useState } from 'react';
import PersonPicker from './PersonPicker.jsx';
import { useToast } from './ui.jsx';
import { getLiveSession, listSessionPeople, setRoomStatus } from '../lib/api.js';
import { liveAudience } from '../lib/teams.js';
import { agendaOf } from '../lib/agenda.js';
import { IN_ROOM } from '../lib/rhythm.js';

/** What each mark reads as, in a session's list and in the Attendance ritual. */
export const ROOM_WORDS = { present: 'Here', late: 'Arrived late', early: 'Left early', absent_notice: 'Absent, told us', absent: 'Absent' };

/** Who leads a session: whoever started or runs it, an admin, or a leader of its rhythm. The database checks too. */
export function leadsSession(ctx, it) {
  if (!it) return false;
  const r = it.rhythm_id ? (ctx.rhythms ?? []).find((x) => x.id === it.rhythm_id) : null;
  return it.recorded_by === ctx.userId || it.run_by === ctx.userId || !!ctx.canEdit
    || !!(r && ctx.canLead && (r.created_by === ctx.userId || r.facilitator_id === ctx.userId));
}

/**
 * Run on its own as an After ritual (from the rhythm's page or its email), the
 * session it belongs to is the rhythm's latest one, held in the last two weeks.
 */
function afterOf(ctx, it) {
  if (!it?.ritual_id || it.parent_id || !it.rhythm_id) return null;
  const sys = (ctx.rhythms ?? []).find((r) => r.id === it.rhythm_id)?.system_category_id;
  if (!sys || !agendaOf(ctx, sys).some((x) => x.ritual.id === it.ritual_id && x.part === 'after')) return null;
  return (ctx.activity?.iterations ?? [])
    .filter((x) => x.rhythm_id === it.rhythm_id && !x.parent_id && x.system_category_id && !x.is_draft && x.status !== 'live' && Date.now() - new Date(x.held_at) < 14 * 86400000)
    .sort((a, b) => String(b.held_at).localeCompare(String(a.held_at)))[0]?.id ?? null;
}

/**
 * The Attendance filter: everyone invited, each marked, and anyone else who
 * came. Run after a session, it marks that session, not its own run. Leads
 * mark; everyone else reads.
 */
export default function Attendance({ ctx, live = null, parentId = null }) {
  const toast = useToast();
  const of = live?.it?.parent_id ?? parentId ?? afterOf(ctx, live?.it);
  const [parent, setParent] = useState(null);
  const [theirs, setTheirs] = useState([]);
  const load = (id) => listSessionPeople(id).then((rows) => setTheirs(rows ?? []));
  useEffect(() => {
    if (!of) return undefined;
    let on = true;
    getLiveSession(of).then((x) => { if (on && x) { setParent(x); return load(of); } return null; }).catch((e) => toast(e.message));
    return () => { on = false; };
  }, [of]);

  if (!of && !live) return <p className="meta">Attendance is marked in a session, or from a session's recap.</p>;
  const session = of ? parent : live.it;
  if (!session) return <p className="meta">Loading…</p>;
  const room = of ? theirs : live.room;
  const lead = of ? leadsSession(ctx, session) : live.isLead;
  const mark = of ? (uid, status) => setRoomStatus(of, uid, status).then(() => load(of)) : live.mark;

  const people = ctx.people ?? [];
  const nameOf = (uid) => people.find((p) => p.user_id === uid)?.display_name ?? 'Someone';
  // Invited: the rhythm's or team's people; for a whole-org rhythm, everyone.
  const audience = liveAudience(ctx, session) ?? new Set(people.filter((p) => p.user_id && p.in_org !== false).map((p) => p.user_id));
  const listed = [...new Set([...audience, ...room.map((p) => p.user_id)])].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const statusOf = (uid) => room.find((p) => p.user_id === uid)?.status ?? null;
  const here = listed.filter((u) => IN_ROOM.includes(statusOf(u))).length;
  const run = (p) => p.catch((e) => toast(e.message));
  // Marks someone chose (late, left early, told us) stay as they are.
  const allHere = () => run(Promise.all([...audience].filter((u) => [null, 'invited', 'absent'].includes(statusOf(u))).map((u) => mark(u, 'present'))));

  return (
    <div className="attendance">
      <div className="btnrow">
        <span className="meta">{here} of {listed.length} here</span>
        {lead && <button type="button" className="btn ghost small" onClick={allHere}>All here</button>}
      </div>
      <ul className="plainlist attlist">
        {listed.map((uid) => {
          const st = statusOf(uid);
          return (
            <li key={uid}>
              <span className="grow">{nameOf(uid)}</span>
              {lead ? (
                <select className="field inline" value={ROOM_WORDS[st] ? st : ''} aria-label={`${nameOf(uid)}: attendance`} onChange={(e) => run(mark(uid, e.target.value))}>
                  <option value="" disabled>Not marked</option>
                  {Object.entries(ROOM_WORDS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                </select>
              ) : <span className="meta">{ROOM_WORDS[st] ?? 'Not marked'}</span>}
            </li>
          );
        })}
      </ul>
      {lead && <PersonPicker ctx={ctx} exclude={listed} onPick={(p) => run(mark(p.user_id, 'present'))} placeholder="Add someone else who came…" label="Add someone else who came" />}
    </div>
  );
}
