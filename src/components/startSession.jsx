import React, { useEffect, useState } from 'react';
import { useToast, Modal, CheckOption } from './ui.jsx';
import { agendaOf, runOff } from '../lib/agenda.js';
import { liveAudience } from '../lib/teams.js';
import { startLive, startAsync } from '../lib/api.js';
import { LIVE_OFF, VIEW_ONLY } from '../lib/off.js';
import SearchPick from './SearchPick.jsx';
import { openReview } from './reviewEvent.js';

// Starting a session, live or on everyone's own time. The session screen itself is views/LiveSession.jsx,
// which only loads once one is open.

/** A system's In the session blocks, or the one ritual, as a live session's agenda. */
function liveBlocksFor(ctx, { system = null, ritual = null, fromSystem = null }) {
  // One ritual run from a system's agenda keeps that system's wording.
  if (ritual) return [{ ritual_id: ritual.id, min: ritual.minutes ?? null, ...(fromSystem ? { system_id: fromSystem } : {}) }];
  return agendaOf(ctx, system.id).filter((x) => x.part === 'meeting' && !x.ritual.archived)
    .map((x) => ({ ritual_id: x.ritual.id, min: x.min ?? null }));
}

/**
 * Start a live session and open it: a system or one ritual, for a rhythm's
 * date, for a team, or on its own (then only whoever is invited sees it).
 */
export async function goLive(ctx, { system = null, ritual = null, rhythm = null, date = null, teamId = null, here = false, parentId = null, min = null, behaviorIds = null, fromSystem = null, about = null }) {
  if (runOff(ctx, { ritual, system })) throw new Error(VIEW_ONLY);
  // The Culture review is set up first: what, how, and who.
  if (system?.seeded_from === 'culture_refresh' && !here && !rhythm) { openReview('setup'); return null; }
  const blocks = liveBlocksFor(ctx, { system, ritual, fromSystem: fromSystem ?? rhythm?.system_category_id ?? null }).map((b) => (min && ritual ? { ...b, min } : b));
  if (!here && ctx.oneScreen?.(system ?? (ctx.allSystems ?? ctx.systems).find((s) => s.id === (fromSystem ?? rhythm?.system_category_id)))) throw new Error(LIVE_OFF);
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
    blocks, behaviorIds: behaviorIds ?? liveCredit(ctx, blocks), here, parentId, about
  });
  ctx.openLive(row.id);
  return row;
}

/**
 * Start an async run: open until `until` for whoever it's for, answered on
 * each person's own time. Returns the session; the caller emails it.
 */
async function goAsync(ctx, { system = null, ritual = null, rhythm = null, date = null, teamId = null, until, note = null, behaviorIds = null, fromSystem = null }) {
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
 * Run it on everyone's own time: pick when it closes and add a note. It opens
 * at once for whoever it's for (they see it at the top of the portal), and
 * with rhythm emails on, each of them gets an email with the link.
 */
export function AsyncStart({ ctx, system = null, ritual = null, rhythm = null, date = null, teamId = null, behaviorIds = null, fromSystem = null, onClose }) {
  const toast = useToast();
  const isReview = system?.seeded_from === 'culture_refresh' && !rhythm;
  useEffect(() => { if (isReview) { onClose(); openReview('setup'); } }, [isReview]);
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
  if (isReview) return null;
  return (
    <Modal title={`Run ${name} on everyone's own time`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={go} disabled={busy}>{busy ? 'Opening…' : 'Open it'}</button></>}>
      <p className="meta">It opens now for {forWords}. Each person answers its rituals, adds items, and rates it in the portal, then says they're done. It closes at the time below, or when you close it, and counts as held if at least half respond.</p>
      {pickTeam && (
        <>
          <label className="fl" htmlFor="as-team">Who is it for?</label>
          <SearchPick id="as-team" value={forTeam} onChange={setForTeam} label="Who is it for?" noneLabel="Only people I invite once it opens"
            items={teams.map((t) => ({ id: t.id, name: t.name }))} />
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
