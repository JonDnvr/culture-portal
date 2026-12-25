import Section from '../components/Section.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/icons.jsx';
import { ListSocial, sendThread, clickOpen } from '../components/ListSocial.jsx';
import {
  createRitual, updateRitual, deleteRitual, setRitualBehaviors, setRitualSystems, setSessionRituals,
  recordIteration, updateIteration,
  reorderBehaviors, createBehavior, markFluency,
  updatePlacement, removePlacement, saveSystem, setSystemAgenda,
  seedSystem, archiveSystem, deleteSystem, saveRitualFilter, deleteRitualFilter, setSessionPeople, listSessionPeople, listRhythmAttendance, rateSession
} from '../lib/api.js';
import RitualScreen, { filterOf } from '../components/FilterView.jsx';
import { agendaOf, inSystem, systemsHolding, PART_ORDER, PART_NAME } from '../lib/agenda.js';
import Rhythms, { RhythmForm } from './Rhythms.jsx';
import TeamPage, { TeamEdit } from './TeamPage.jsx';
import { unreadNotices, liveForMe } from '../lib/teams.js';
import { goLive, AsyncStart } from './LiveSession.jsx';
import { setActiveSession } from '../lib/sessionScope.js';
import { IN_ROOM, occurrences, todayISO, addDays, scheduleWords, clock } from '../lib/rhythm.js';
import { addToTeam, leaveTeam } from '../lib/api.js';
export { agendaOf, systemsHolding };
import { ItemDialog, labelsFor, personName } from '../components/items.jsx';
import { PracticeFrame, SideBox, TiedBox, KIND } from '../components/RecordShell.jsx';
import { AskButton, aboutOfRun } from '../components/DecideAsync.jsx';
import { PracticeChanges } from '../components/BehaviorThread.jsx';
import { openThread } from '../lib/socialKinds.js';
import { PostForm } from './Connection.jsx';
import { linkItem } from '../lib/api.js';
import { pad, N, Tag, BNum, BehaviorTag, Modal, Avatar, findPerson, useToast, confirmAction, confirmDelete, celebrate, BackLink, CheckOption, Empty, ItemHead, Pencil, MoreMenu, RunMenu, RUN_WAYS, copyLink } from '../components/ui.jsx';
import PersonPicker from '../components/PersonPicker.jsx';
import { FormButtons, FileEditor, formMode } from '../components/records.jsx';
import { DraftsPanel } from './RecordEditor.jsx';
import { BehaviorForm } from './Behavior.jsx';
import { tagWord } from '../lib/drafts.js';
import { Attachments } from './Details.jsx';
import { useListTools, MoreButton, searchable, behaviorWords, behaviorPicks, ListBar, ALL, useRecent } from '../components/listTools.jsx';
import { termFor } from '../lib/term.js';
import { plainText } from '../lib/format.js';
import { RichTextArea, Rich } from '../components/RichText.jsx';
import { FILTERS, FILTER_GROUPS, filterName, filterAbout } from '../lib/filters.js';
import { cadenceOf, UNIT } from '../lib/gamify.js';
import { inCategory, categoriesOf } from '../lib/categories.js';
import { fmtDay, fmtDayTime } from '../lib/dates.js';
import { ISSUE_TYPE, keepsKind } from '../lib/itemCore.js';

const tabFor = (t) => ({ rituals: 'playbook', systems: 'playbook', sessions: 'calendar' }[t] ?? t);

/** The filters Playbook's rituals and systems share: one bar for both. */
function usePlaybookFilters(initialBehavior = null) {
  const [value, setValue] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [behavior, setBehavior] = useState(initialBehavior ?? ALL);
  const [system, setSystem] = useState(ALL);
  const [q, setQ] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  return { value, setValue, category, setCategory, behavior, setBehavior, system, setSystem, q, setQ, showArchived, setShowArchived };
}

export default function Cadence({ ctx }) {
  const { term } = ctx;
  // A tag clicked elsewhere lands here on Rituals or Systems, filtered to one behavior, or on a team's page.
  // Read here, cleared after mounting: React's development mode runs this twice.
  const [hint] = useState(() => window.__cpCadence ?? null);
  useEffect(() => { window.__cpCadence = null; }, []);
  // A ritual's "In 2 systems" or "Sessions (5)" opens that list, filtered.
  const [only, setOnly] = useState(() => (hint?.teamId ? { teamId: hint.teamId } : hint?.rhythmId ? { rhythmId: hint.rhythmId, run: hint.run ?? null } : null));
  // Five tabs. Older links (Rituals, Systems, Session History) land on the tab that holds them now.
  const [tab, setTabState] = useState(() => tabFor(hint?.tab ?? window.__cpCadenceTab ?? 'week'));
  // Playbook shows systems with their rituals, or every ritual once.
  // Playbook's Show: systems, rituals, or both (both to start).
  const [pbShow, setPbShow] = useState(hint?.tab === 'rituals' ? { systems: false, rituals: true }
    : hint?.tab === 'systems' ? { systems: true, rituals: false } : { systems: true, rituals: true });
  const setTab = (t) => {
    const n = tabFor(t);
    window.__cpCadenceTab = n; setTabState(n); setOnly(null);
    if (t === 'rituals') setPbShow({ systems: false, rituals: true });
    if (t === 'systems') setPbShow({ systems: true, rituals: false });
  };
  const show = (t, o) => { setTab(t); setOnly(o); window.scrollTo(0, 0); };
  // Fluency rings and streaks read from recorded activity; opening Cadence,
  // or coming back to it, brings them up to date.
  useEffect(() => { ctx.refreshActivity({ ifStale: true }); }, []);
  // The Practice switch, as Execute's works: off, Practice is This Week alone.
  const on = !!ctx.org.rhythms_enabled;
  const shown = on ? tab : 'week';
  return (
    <>
      <div className="dateline">
        {hint?.back
          ? <BackLink onClick={ctx.back}>{ctx.backLabel}</BackLink>
          : `Week of ${new Date().toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`}
      </div>
      <h1 className="pagetitle">Practice</h1>
      <p className="lede">Practices to build strong culture and significance.</p>
      <div className="tabs">
        <button className="tab" aria-pressed={shown === 'week'} onClick={() => setTab('week')}>{UNIT[cadenceOf(ctx.org).kind].this.replace(/(^|\s)\S/g, (c) => c.toUpperCase())}</button>
        {on && (
          <>
            <button className="tab" aria-pressed={shown === 'teams'} onClick={() => setTab('teams')}>Teams</button>
            <button className="tab" aria-pressed={shown === 'calendar'} onClick={() => setTab('calendar')}>Calendar</button>
            <button className="tab" aria-pressed={shown === 'playbook'} onClick={() => setTab('playbook')}>Playbook</button>
            <button className="tab" aria-pressed={shown === 'rhythms'} onClick={() => setTab('rhythms')}>Rhythms</button>
          </>
        )}
      </div>
      {shown === 'week' && <ThisWeek ctx={ctx} />}
      {shown === 'teams' && <TeamsTab key={only?.teamId ?? 'all'} ctx={ctx} only={only} onShowAll={() => setOnly(null)} />}
      {shown === 'rhythms' && <Rhythms key={only?.rhythmId ?? 'all'} ctx={ctx} only={only} onShowAll={() => setOnly(null)} />}
      {shown === 'calendar' && <Calendar ctx={ctx} only={only} onShowAll={() => setOnly(null)} onRhythm={(id) => show('rhythms', { rhythmId: id })} />}
      {shown === 'playbook' && (
        <Playbook ctx={ctx} initialBehavior={['rituals', 'systems'].includes(hint?.tab) ? hint.behavior : null}
          mode={pbShow} setMode={setPbShow} only={only} onShowAll={() => setOnly(null)} onShow={show} />
      )}
    </>
  );
}

/* ---------------------------------------------------------------- playbook */

/**
 * Rituals and the systems that put them in order, on one tab with one filter
 * bar. Show picks systems (each opening to its agenda, then the rituals no
 * system holds) or every ritual once, A to Z.
 */
function Playbook({ ctx, initialBehavior, mode, setMode, only, onShowAll, onShow }) {
  const fl = usePlaybookFilters(initialBehavior);
  // A system or ritual opens as its own page here, with the way back to the list.
  const open = (kind, id) => ctx.openRecord(kind === 'ritual' ? 'ritual' : 'system', id);
  return (
    <section>
      <ListBar q={fl.q} setQ={fl.setQ} placeholder="Search rituals and systems" rows picks={behaviorPicks(ctx, fl)}
        shows={[
          { label: 'Systems', on: mode.systems, set: (v) => setMode((m) => ({ ...m, systems: v })), def: true },
          { label: 'Rituals', on: mode.rituals, set: (v) => setMode((m) => ({ ...m, rituals: v })), def: true },
          { label: 'Archived', on: fl.showArchived, set: fl.setShowArchived }
        ]} />
      {mode.systems && <Systems ctx={ctx} filters={fl} embedded only={only} onShowAll={onShowAll} onOpen={open} />}
      {mode.rituals && !only?.ids && <Rituals ctx={ctx} filters={fl} embedded onShow={onShow} onOpen={open} />}
      {!mode.systems && !mode.rituals && <p className="empty">Tick Systems or Rituals to see them.</p>}
    </section>
  );
}

/* ---------------------------------------------------------------- teams */

/**
 * Every team you can see, yours first: who's on it, why it exists, Join or
 * Leave, with Join a team and Start a team above. Rhythms have their own tab.
 */
function TeamsTab({ ctx, only, onShowAll }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [tq, setTq] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const [editTeam, setEditTeam] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const rows = ctx.teamMembers ?? [];
  const [teamId, setTeamId] = useState(only?.teamId ?? null);
  const [rhythmId, setRhythmId] = useState(null);
  const [modal, setModal] = useState(null);
  const modals = (
    <>
      {modal?.kind === 'start' && <StartNow ctx={ctx} teamId={modal.teamId} onClose={() => setModal(null)} />}
      {modal?.kind === 'rhythm' && <RhythmForm ctx={ctx} presetTeamId={modal.teamId} toast={toast}
        onClose={() => setModal(null)} onDone={async () => { setModal(null); await ctx.reload(); }} />}
    </>
  );
  // A rhythm opened from a team's page comes back to that page.
  if (rhythmId && ctx.org.rhythms_enabled) {
    const from = ctx.teams.find((t) => t.id === teamId);
    return <Rhythms key={rhythmId} ctx={ctx} only={{ rhythmId }} backLabel={from ? `Back to ${from.name}` : 'Back to all teams'} onShowAll={() => setRhythmId(null)} />;
  }
  if (teamId) {
    return (
      <>
        <TeamPage ctx={ctx} teamId={teamId} onBack={() => { setTeamId(null); onShowAll?.(); window.scrollTo(0, 0); }}
          onOpenRhythm={(id) => { setRhythmId(id); window.scrollTo(0, 0); }}
          onStartNow={(id) => setModal({ kind: 'start', teamId: id })}
          onNewRhythm={(id) => setModal({ kind: 'rhythm', teamId: id })}
          sessions={<Calendar ctx={ctx} teamId={teamId} heading={<div className="foldtools">
            {(ctx.canLead || (ctx.teamMembers ?? []).some((m) => m.team_id === teamId && m.user_id === ctx.userId && !m.left_on)) && <button type="button" className="capadd" onClick={() => setModal({ kind: 'start', teamId })}>+ Session</button>}</div>} />} />
        {modals}
      </>
    );
  }
  const mine = (t) => rows.find((m) => m.team_id === t.id && m.user_id === ctx.userId && !m.left_on);
  const onIt = (t) => rows.filter((m) => m.team_id === t.id && !m.left_on)
    .map((m) => ctx.people.find((p) => p.user_id === m.user_id)).filter(Boolean);
  const all = ctx.allTeams ?? ctx.teams;
  const words = tq.trim().toLowerCase();
  const teams = all.filter((t) => (showArchived || !t.archived) && (!mineOnly || !!mine(t)) && (!words || `${t.name} ${t.purpose ?? ''} ${onIt(t).map((p) => p.display_name).join(' ')}`.toLowerCase().includes(words)))
    .sort((a, b) => (!!mine(b) - !!mine(a)) || a.name.localeCompare(b.name));
  const unreadList = unreadNotices(ctx);
  const unread = (t) => unreadList.filter((n) => n.team_id === t.id).length + (ctx.teamUnread ?? []).filter((n) => n.record_id === t.id).length;
  const run = async (fn, msg) => {
    setBusy(true);
    try { const r = await fn(); await ctx.refreshTeams(); toast(typeof msg === 'function' ? msg(r) : msg); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <section>
        {!ctx.isSuper && (
          <div className="tabactions">
            <button type="button" className="capadd" onClick={() => ctx.openTeams('start')}>+ Team</button>
          </div>
        )}
        {all.length > 0 && (
          <ListBar q={tq} setQ={setTq} placeholder="Search teams: a name, a person"
            shows={[{ label: 'Mine', on: mineOnly, set: setMineOnly, hidden: ctx.isSuper }, { label: 'Archived', on: showArchived, set: setShowArchived, hidden: !all.some((t) => t.archived) }]}
            rows shown={teams.length} total={all.filter((t) => showArchived || !t.archived).length} />
        )}
        {!all.length && <Empty action={!ctx.isSuper && <button type="button" className="capadd" onClick={() => ctx.openTeams('start')}>+ Team</button>}>No teams yet. A team gets its own page, notices, items and sessions.</Empty>}
        {all.length > 0 && !teams.length && <Empty match onClear={() => { setTq(''); setShowArchived(false); }} />}
        <div className="teamgrid">
          {teams.map((t) => {
            const people = onIt(t);
            const me = mine(t);
            return (
              <div key={t.id} className={me ? 'teamcard mine' : 'teamcard'} {...clickOpen(() => { setTeamId(t.id); window.scrollTo(0, 0); })}>
                <span className="tnrow">
                  <button type="button" className="tn linkbtn" onClick={() => { setTeamId(t.id); window.scrollTo(0, 0); }}>{t.name}</button>
                  {(ctx.canEdit || t.created_by === ctx.userId) && <button type="button" className="pencil" title="Rename it and say what it's for" aria-label={`Edit ${t.name}`} onClick={() => setEditTeam(t)}><Pencil /></button>}
                  {t.private ? <Tag>Private</Tag> : t.closed ? <Tag>Ask to join</Tag> : <Tag type="ritual">Open</Tag>}
                </span>
                {t.archived && <Tag type="warn">Archived</Tag>}
                {unread(t) > 0 && <span className="meta"><b>{unread(t)} new {unread(t) === 1 ? 'post' : 'posts'}</b></span>}
                {t.purpose && <p className="meta">{t.purpose}</p>}
                <div className="people">
                  {people.slice(0, 8).map((p) => <Avatar key={p.user_id} person={p} name={p.display_name} size={24} />)}
                  {people.length > 8 && <span className="meta">+{people.length - 8}</span>}
                </div>
                <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="team" id={t.id} title={t.name} onOpen={(id, a) => { setTeamId(id); window.scrollTo(0, 0); if (a) sendThread('team', id, a); }} /></div>
                <div className="tf">
                  <span className="meta">{people.length} {people.length === 1 ? 'person' : 'people'}{me ? " · you're on it" : ''}</span>
                  <span className="teamacts">
                  <button className="btn ghost small" onClick={() => { setTeamId(t.id); window.scrollTo(0, 0); }}>Open</button>
                  {!ctx.isSuper && (me
                    ? <button className="btn ghost small" disabled={busy} onClick={() => run(() => leaveTeam(t.id),
                        (how) => (how === 'removed' ? `You're off ${t.name}, as if you were never added.` : `You left ${t.name}.`))}>Leave</button>
                    : !t.private && !t.closed && !t.archived && <button className="btn small" disabled={busy} onClick={() => run(() => addToTeam(ctx.org.id, t.id, ctx.userId), `You joined ${t.name}.`)}>Join</button>)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      {editTeam && <TeamEdit ctx={ctx} team={editTeam} toast={toast} onClose={() => setEditTeam(null)} onDone={async () => { setEditTeam(null); await ctx.refreshTeams(); }} />}
      {modals}
    </>
  );
}

/**
 * Start now: run any ritual or system with anyone, no rhythm needed. The run
 * says who was there, starting with the team it was started from.
 */
function StartNow({ ctx, teamId = null, onClose }) {
  const toast = useToast();
  const [pick, setPick] = useState('');
  const [go, setGo] = useState(null);
  const [way, setWay] = useState('live');
  const [own, setOwn] = useState(null);   // { system } or { ritual }, run on everyone's own time
  if (own) return <AsyncStart ctx={ctx} system={own.system ?? null} ritual={own.ritual ?? null} teamId={teamId} onClose={onClose} />;
  if (go) {
    return (
      <RecordIteration ctx={ctx} ritual={go.ritual} system={go.system} teamFor={teamId} readFor={[]} record={!!go.record}
        onClose={onClose} onDone={() => { onClose(); ctx.reload(); }} toast={toast} />
    );
  }
  const picked = () => {
    const [kind, id] = pick.split(':');
    return kind === 's' ? { system: ctx.systems.find((s) => s.id === id) } : { ritual: ctx.rituals.find((r) => r.id === id) };
  };
  const start = (record = false) => setGo({ ...picked(), record });
  const runnable = ctx.systems.filter((s) => agendaOf(ctx, s.id).length);
  const live = async () => {
    try { onClose(); await goLive(ctx, { ...picked(), teamId }); } catch (e) { toast(e.message); }
  };
  return (
    <Modal title="Start a Session" onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={!pick} onClick={() => (way === 'live' ? live() : way === 'here' ? start(false) : setOwn(picked()))}>Run</button></>}>
      <p className="meta">Run a system or a single ritual now.{teamId ? ` It starts with everyone on ${(ctx.teams ?? []).find((t) => t.id === teamId)?.name ?? 'the team'}.` : ''}</p>
      <label className="fl" htmlFor="sn-pick">What you're running</label>
      <select id="sn-pick" className="field" value={pick} onChange={(e) => setPick(e.target.value)}>
        <option value="">Pick a system or a ritual</option>
        <optgroup label="Systems">{runnable.map((s) => <option key={s.id} value={`s:${s.id}`}>{s.name}</option>)}</optgroup>
        <optgroup label="Rituals">{[...ctx.rituals].sort((a, b) => a.name.localeCompare(b.name)).map((r) => <option key={r.id} value={`r:${r.id}`}>{r.name}</option>)}</optgroup>
      </select>
      <label className="fl">How to run it</label>
      {Object.entries(RUN_WAYS).map(([k, [name, what]]) => (
        <label key={k} className="runway"><input type="radio" name="sn-way" checked={way === k} onChange={() => setWay(k)} /> <span><b>{name}</b><small>{what}</small></span></label>
      ))}
      <p className="meta" style={{ marginTop: 10 }}>Already held it without the portal? <button type="button" className="xlink" disabled={!pick} onClick={() => start(true)}>Record a past session</button> with its date and who was there.</p>
    </Modal>
  );
}

/* ---------------------------------------------------------------- calendar */

const dayWords = (d) => fmtDay(`${d}T12:00:00`);

/** A system page's sessions: the recent window, and Older for the rest. */
function SystemSessions({ ctx, runs }) {
  const recent = useRecent(ctx, runs);
  return (
    <Section k="system.sessions" title={`${recent.older ? 'Sessions' : 'Recent sessions'} (${recent.shown.length})`} actions={recent.box}>
      {recent.shown.length ? (
        <div className="rowlist">
          {recent.shown.map((it) => (
            <div key={it.id} className="row sessrow" {...clickOpen(() => ctx.openRecord('iteration', it.id))}>
              <div>
                <div className="t"><button type="button" className="xlink strong" onClick={() => ctx.openRecord('iteration', it.id)}>{fmtDay(it.held_at)}</button>
                  {(ctx.rhythms ?? []).find((r) => r.id === it.rhythm_id) && <> <Tag type="plain">{(ctx.rhythms ?? []).find((r) => r.id === it.rhythm_id).name}</Tag></>}</div>
                <div className="s">{it.run_by_name ?? it.recorded_by_name}{it.run_seconds != null ? ` · ran ${fmtClock(it.run_seconds)}` : ''}{it.notes ? ` · ${plainText(it.notes).slice(0, 90)}` : ''}</div>
              </div>
              <button className="btn ghost small" onClick={() => ctx.openRecord('iteration', it.id)}>Recap</button>
            </div>
          ))}
        </div>
      ) : <p className="meta">{runs.length ? `Not run in the last ${recent.days} days.` : 'Not run yet. Run, at the top, starts the first session.'}</p>}
    </Section>
  );
}

/**
 * Sessions coming up from the rhythms, then every past run, under one filter
 * bar: search, value, category and behavior reach both lists, and Show picks
 * which. A team's page lists its own past sessions the same way, without the
 * team dropdown. Archived sessions show only with Archived ticked.
 */
export function Calendar({ ctx, only = null, onShowAll, onRhythm, teamId = null, heading = null }) {
  const { behaviors, teams, openRecord, openBehavior } = ctx;
  const iterations = ctx.activity?.iterations ?? [];
  const [value, setValue] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [behavior, setBehavior] = useState(ALL);
  const [q, setQ] = useState('');
  const START = { coming: true, past: true, systems: true, rituals: true, archived: false, older: false };
  const [shows, setShows] = useState(START);
  const show = (k) => (v) => setShows((s) => ({ ...s, [k]: v }));
  const toast = useToast();
  const byId = Object.fromEntries(behaviors.map((b) => [b.id, b]));
  const teamName = (id) => teams.find((t) => t.id === id)?.name;
  const isSystem = (it) => !!(it.system_category_id ?? it.system);
  const narrowed = value !== ALL || category !== ALL || behavior !== ALL;
  const fits = (bs) => (behavior === ALL || bs.some((b) => b.id === behavior))
    && (category === ALL || bs.some((b) => inCategory(b, category)))
    && (value === ALL || bs.some((b) => b.values.some((v) => v.name === value)));

  // Coming up: each rhythm's next two weeks not yet run. A rhythm runs a
  // system, so it matches through the behaviors its agenda's rituals carry.
  const today = todayISO();
  const ran = new Set(iterations.filter((it) => it.rhythm_id && it.scheduled_for).map((it) => `${it.rhythm_id}:${it.scheduled_for}`));
  const systemOf = (id) => (ctx.allSystems ?? ctx.systems).find((x) => x.id === id);
  const carried = (sysId) => {
    const ids = new Set(agendaOf(ctx, sysId).filter((x) => !x.ritual.applies_to_all).map((x) => x.ritual.id));
    return behaviors.filter((b) => (b.rituals ?? []).some((r) => ids.has(r.id)));
  };
  const allComing = !teamId && !only && ctx.org.rhythms_enabled
    ? (ctx.rhythms ?? []).filter((r) => !r.archived)
      .flatMap((r) => occurrences(r, today, addDays(today, 14)).filter((d) => !ran.has(`${r.id}:${d}`)).map((d) => ({ r, d })))
      .sort((a, b) => a.d.localeCompare(b.d) || String(a.r.starts_at ?? '').localeCompare(String(b.r.starts_at ?? '')))
    : [];
  const coming = shows.coming && shows.systems
    ? allComing.filter(({ r, d }) => (!narrowed || fits(carried(r.system_category_id)))
      && matches(q, [r.name, systemOf(r.system_category_id)?.name, scheduleWords(r), dayWords(d), teamName(r.team_id)].join(' '))).slice(0, 20)
    : [];

  const [ownTime, setOwnTime] = useState(null); // a coming-up rhythm to run on everyone's own time
  // Past: every run, a ritual run inside a session shown on its session's row.
  const kind = shows.systems && shows.rituals ? ALL : shows.systems ? 'system' : shows.rituals ? 'ritual' : 'none';
  const listed = new Set(iterations.map((it) => it.id));
  const includedIn = {};
  for (const it of iterations) if (it.parent_id) (includedIn[it.parent_id] ??= []).push(it);
  const mine = teamId ? iterations.filter((it) => it.team_id === teamId || (it.practiced_team_ids ?? []).includes(teamId)) : iterations;
  // Past shows the organization's recent window; Older shows the rest.
  const recentDays = ctx.org?.recent_days ?? 45;
  const since = Date.now() - recentDays * 86400000;
  const isOld = (it) => new Date(it.held_at).getTime() < since;
  const hasOld = mine.some((it) => !it.archived && isOld(it));
  const rows = !shows.past ? [] : mine.filter((it) => {
    if (only?.ritualId) return it.ritual_id === only.ritualId;
    if (it.archived && !shows.archived) return false;
    if (isOld(it) && !shows.older) return false;
    // A ritual run inside a system session stays on that session's row, and goes with it.
    if (it.parent_id && listed.has(it.parent_id)) return false;
    if (kind === 'none' || (kind === 'ritual' && isSystem(it)) || (kind === 'system' && !isSystem(it))) return false;
    return !narrowed || fits((it.behavior_ids ?? []).map((id) => byId[id]).filter(Boolean));
  });
  const tools = useListTools({
    ctx, rows, q, setQ, scoped: !teamId,
    onTeam: (it, tid) => it.team_id === tid || (it.practiced_team_ids ?? []).includes(tid),
    text: (it) => searchable(ctx, [
      it.ritual?.name, it.system?.name, it.system ? 'system' : 'ritual', it.notes, it.recorded_by_name, it.run_by_name,
      (includedIn[it.id] ?? []).map((k) => k.ritual?.name), it.parentSystem?.name,
      teamName(it.team_id), fmtDay(it.held_at), dayWords(String(it.held_at).slice(0, 10)),
      (it.behavior_ids ?? []).map((id) => behaviorWords(byId[id]))
    ])
  });

  return (
    <section>
      {heading}
      <ListBar q={q} setQ={setQ} placeholder={teamId ? 'Search sessions' : 'Search sessions, coming up and past'}
        picks={behaviorPicks(ctx, { value, setValue, category, setCategory, behavior, setBehavior }, teamId ? null : tools)}
        shows={[
          { label: 'Coming up', on: shows.coming, set: show('coming'), def: true, hidden: !allComing.length },
          { label: 'Past', on: shows.past, set: show('past'), def: true, hidden: !allComing.length },
          { label: 'Systems', on: shows.systems, set: show('systems'), def: true },
          { label: 'Rituals', on: shows.rituals, set: show('rituals'), def: true },
          { label: 'Archived', on: shows.archived, set: show('archived') },
          { label: `Older than ${recentDays} days`, on: shows.older, set: show('older'), hidden: !hasOld }
        ]}
        rows shown={coming.length + tools.total} total={allComing.length + mine.filter((it) => (shows.archived || !it.archived) && !(it.parent_id && listed.has(it.parent_id))).length} />
      {!teamId && <DraftsPanel ctx={ctx} kind="iteration" title="Your draft sessions" />}
      {only?.ritualId && <p className="countedbar">Showing {only.label}. <button className="xlink" onClick={onShowAll}>Show all</button></p>}

      {coming.length > 0 && (
        <>
          <div className="sectionhead">
            <h2>Coming up</h2>
            <span className="note">The next two weeks, from your rhythms</span>
          </div>
          <div className="rowlist">
            {coming.map(({ r, d }) => (
              <div key={`${r.id}:${d}`} className="row sessrow" {...clickOpen(() => onRhythm(r.id))}>
                <div>
                  <div className="t"><button type="button" className="xlink strong" onClick={() => onRhythm(r.id)}>{dayWords(d)}{r.starts_at ? `, ${clock(r.starts_at)}` : ''} · {r.name}</button></div>
                  <div className="s">{[systemOf(r.system_category_id)?.name, scheduleWords(r)].filter(Boolean).join(' · ')}</div>
                </div>
                <div className="rowactions">
                  <button className="btn ghost small" onClick={() => onRhythm(r.id)}>Open</button>
                  {ctx.canLead && systemOf(r.system_category_id) && (
                    <RunMenu live={() => goLive(ctx, { system: systemOf(r.system_category_id), rhythm: r, date: d }).catch((e) => toast(e.message))}
                      here={() => goLive(ctx, { system: systemOf(r.system_category_id), rhythm: r, date: d, here: true })}
                      async={() => setOwnTime({ system: systemOf(r.system_category_id), rhythm: r, date: d })} />
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {shows.past && (
        <>
          {!teamId && (
            <div className="sectionhead" style={{ marginTop: coming.length ? 22 : 0 }}>
              <h2>{allComing.length ? 'Past' : 'Sessions'}</h2>
              <span className="note">Every ritual and system run.</span>
            </div>
          )}
          <div className="rowlist">
            {tools.shown.map((it) => (
              <div key={it.id} className="row sessrow" {...clickOpen(() => openRecord('iteration', it.id))}>
                <div>
                  <div className="t">
                    <button type="button" className="xlink strong" onClick={() => openRecord('iteration', it.id)}>{it.ritual?.name ?? it.system?.name ?? 'Run'}</button>
                    <Tag type={it.system ? 'system' : 'ritual'}>{it.system ? 'System' : 'Ritual'}</Tag>
                    {it.parent_id && <Tag type="system">in {it.parentSystem?.name ?? 'a system session'}</Tag>}
                    {!teamId && teamName(it.team_id) && <Tag type="plain">{teamName(it.team_id)}</Tag>}
                    {it.archived && <Tag type="warn">Archived</Tag>}
                    {it.status === 'open' && <Tag type="live">Open until {fmtDayTime(it.async_until)}</Tag>}
                  </div>
                  {it.about_id && (() => {
                    // Decide Async or Ask for proposals: the record it was about.
                    const about = aboutOfRun(ctx, it);
                    const word = it.about_kind === 'behavior' ? ctx.term.One : labelsFor(ctx.org)[about?.kind ?? it.about_kind]?.one ?? KIND[it.about_kind] ?? 'Record';
                    return (
                      <div className="tagrow">
                        <span className="meta">{word}:</span>
                        <Tag type="ritual" onClick={about ? () => openThread(it.about_kind, it.about_id) : undefined}>{about?.title ?? 'no longer here'}</Tag>
                      </div>
                    );
                  })()}
                  {(includedIn[it.id] ?? []).length > 0 && (
                    <div className="tagrow">
                      <span className="meta">Included:</span>
                      {includedIn[it.id].map((k) => <Tag key={k.id} type="ritual">{k.ritual?.name ?? 'Ritual'}</Tag>)}
                    </div>
                  )}
                  <div className="s who2">
                    <Avatar person={findPerson(ctx.people, { id: it.run_by ?? it.recorded_by, name: it.run_by_name ?? it.recorded_by_name })}
                      name={it.run_by_name ?? it.recorded_by_name} size={18} />
                    {it.run_by_name ?? it.recorded_by_name} &nbsp;/&nbsp; {fmtDay(it.held_at)}
                    {it.run_seconds != null && <span className="runtime"> · ran {fmtClock(it.run_seconds)}</span>}
                  </div>
                  <div className="tagrow">
                    {(it.behavior_ids ?? []).map((id) => byId[id]).filter(Boolean).map((b) => (
                      <BehaviorTag key={b.id} behavior={b} onClick={() => openBehavior(b.id)} />
                    ))}
                  </div>
                  {it.notes && <p className="quiet sessnotes" style={{ margin: '6px 0 0' }}>{plainText(it.notes).slice(0, 220)}</p>}
                  {(it.attachments ?? []).length > 0 && <Attachments files={it.attachments} compact />}
                  {it.status !== 'open' && <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="iteration" id={it.id} title={it.ritual?.name ?? 'Session'} /></div>}
                </div>
                <div className="rowactions">
                  {it.status === 'live' && liveForMe(ctx, it)
                    ? <button className="btn small" onClick={() => ctx.openLive(it.id)}>{it.live_here ? 'Resume' : 'Join'}</button>
                    : it.status === 'open'
                    ? it.about_id
                      ? <button className="btn small" onClick={() => openThread(it.about_kind, it.about_id, 'proposals')}>Weigh in</button>
                      : <button className="btn small" onClick={() => ctx.openLive(it.id)}>Answer</button>
                    : <button className="btn ghost small" onClick={() => openRecord('iteration', it.id)}>Recap</button>}
                </div>
              </div>
            ))}
            {!tools.shown.length && (teamId && !mine.length
              ? <Empty>No sessions credited to this team yet. + Session runs one now.</Empty>
              : <Empty match onClear={() => { setValue(ALL); setCategory(ALL); setBehavior(ALL); setShows(START); tools.setQ(''); }} />)}
          </div>
          <MoreButton tools={tools} />
        </>
      )}
      {ownTime && <AsyncStart ctx={ctx} {...ownTime} onClose={() => setOwnTime(null)} />}
    </section>
  );
}

/* ---------------------------------------------------------------- this week */

function ThisWeek({ ctx }) {
  const { org, behaviors, rituals, canEdit, reload, openRecord, term } = ctx;
  const week = behaviors.find((b) => b.id === org.weekly_behavior_id) ?? behaviors[0];
  // The session script is a ritual that applies to every behavior, so editing
  // it here changes the practice everywhere.
  const session = rituals.find((r) => r.applies_to_all) ?? null;
  const [modal, setModal] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const toast = useToast();
  // Runs are already loaded with the org; a run saved here refreshes them.
  const runs = session ? (ctx.activity?.iterations ?? []).filter((x) => x.ritual_id === session.id) : [];

  if (!week) return <div className="empty">No {term.many} yet. {canEdit ? `+ ${term.One} on Name adds the first.` : 'An admin adds them.'}</div>;

  return (
    <>
      <div className="weekwrap">
        <div className="bigcard">
          <h2><BNum n={week.number} /> {week.title}</h2>
          <div className="tagrow">
            {week.values.map((v) => <Tag key={v.id} type="value">{v.name}</Tag>)}
            {categoriesOf(week).map((c) => <Tag key={c} type="category">{c}</Tag>)}
            {week.is_example && <Tag type="warn">{tagWord(ctx.org)}</Tag>}
          </div>
          <p className="desc">{week.description}</p>
          <div className="rulebox"><div className="lbl">Try this</div><div className="val">{week.quick_tip}</div></div>
          <div className="rulebox"><div className="lbl">The rule that makes it real</div><div className="val">{week.hard_rule}</div></div>

          <div className="btnrow">
            <button className="btn ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Hide the detail' : `Show the full ${term.one}`}
            </button>
          </div>

          {expanded && (
            <div className="expand">
              {week.coaching_tips?.length > 0 && (
                <div className="block"><h4>Coaching tips</h4>
                  <ul>{week.coaching_tips.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
              )}
              {week.teaching_points?.length > 0 && (
                <div className="block"><h4>Teaching points</h4>
                  <ul>{week.teaching_points.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
              )}
              {week.questions?.length > 0 && (
                <div className="block"><h4>Questions for discussion</h4>
                  <ul>{week.questions.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
              )}
              <div className="block"><h4>When we miss</h4><p>{week.failure_state}</p></div>
              <div className="block"><h4>Values it carries</h4>
                <div className="tagrow">{week.values.map((v) => <span key={v.id} className="tag">{v.name}</span>)}</div>
              </div>
              <div className="block"><h4>Systems that hold it</h4>
                {systemsHolding(ctx, week).length
                  ? <div className="tagrow">{systemsHolding(ctx, week).map(({ system: s, via }) => (
                      <span key={s.id} className="tag" title={`Through ${via.map((x) => x.ritual.name).join(', ')}`}>{s.name}</span>))}</div>
                  : <p className="quiet">None of its rituals is on a system's agenda yet. On Playbook, open a system and choose Edit.</p>}
              </div>
            </div>
          )}
        </div>

        <div>
          {week.questions?.[0] && (
            <div className="panel" style={{ marginBottom: 15 }}>
              <div className="sectionhead"><h2 className="small">This week's question</h2></div>
              <p className="bigq">{week.questions[0]}</p>
            </div>
          )}

          <div className="panel">
            <div className="sectionhead">
              <h2 className="small">Practice It</h2>
              <span className="note">
                {canEdit && session && (
                  <button className="btn ghost small" onClick={() => setModal({ kind: 'editSession' })}><Icon name="pencil" size={14} /> Edit the ritual</button>
                )}
              </span>
            </div>
            {session ? (
              <>
                {session.practice ? <div className="practicewhole"><Rich text={session.practice} /></div> : <p className="quiet">No practice written yet.{canEdit ? ' Edit the ritual to write what people do.' : ''}</p>}
                <p className="meta">
                  This is a ritual that applies to every {term.one}. Editing it changes the session for all of them.
                </p>
                <div className="btnrow">
                  <button className="btn ghost" onClick={() => ctx.openRecord('ritual', session.id)}>Open</button>
                  <RunMenu small={false} here={() => setModal({ kind: 'run', ritual: session, readFor: [week.id], preselect: [week.id] })}
                    live={ctx.canLead && (() => goLive(ctx, { ritual: session }).catch((e) => toast(e.message)))}
                    async={ctx.canLead && (() => setModal({ kind: 'async', ritual: session }))} />
                </div>
              </>
            ) : <div className="empty">No ritual applies to every {term.one} yet. On Playbook, + Ritual writes one; tick that it applies to every {term.one}.</div>}
          </div>


          {runs.some((r) => (r.behavior_ids ?? []).includes(week.id)) && (
            <div className="panel" style={{ marginTop: 15 }}>
              <div className="sectionhead">
                <h2 className="small">Recent sessions</h2>
                <span className="note">For <N n={week.number} /> ({runs.filter((r) => (r.behavior_ids ?? []).includes(week.id)).length})</span>
              </div>
              <div className="rowlist flat">
                {runs.filter((r) => (r.behavior_ids ?? []).includes(week.id)).slice(0, 5).map((r) => (
                  <div key={r.id} className="row">
                    <div>
                      <div className="t">{fmtDay(r.held_at)}</div>
                      <div className="tagrow">
                        {(r.behaviors ?? []).map((b) => <BehaviorTag key={b.id} behavior={b} />)}
                      </div>
                      <div className="s who2">
                        <Avatar person={findPerson(ctx.people, { id: r.recorded_by, name: r.recorded_by_name })}
                          name={r.recorded_by_name} size={18} />
                        {r.recorded_by_name}
                      </div>
                      <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="iteration" id={r.id} title={r.ritual?.name ?? r.name ?? 'Session'} /></div>
                    </div>
                    <button className="btn small" onClick={() => openRecord('iteration', r.id)}>Open</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {modal?.kind === 'editSession' && (
        <RitualForm title={`Edit ritual: ${session.name}`} ctx={ctx} initial={session} toast={toast}
          onClose={() => setModal(null)}
          onSave={async (fields) => { await updateRitual(session.id, fields); toast('Practice updated.'); setModal(null); reload(); }} />
      )}
      {modal?.kind === 'async' && <AsyncStart ctx={ctx} ritual={modal.ritual} onClose={() => setModal(null)} />}
      {modal?.kind === 'run' && (
        <RecordIteration ctx={ctx} ritual={modal.ritual} readFor={modal.readFor ?? []} preselect={modal.preselect ?? []}
          onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} toast={toast} />
      )}
    </>
  );
}

/* ----------------------------------------------------------------- rotation */

export function Rotation({ ctx }) {
  const { org, behaviors, values, categories, canEdit, openBehavior, reload, term } = ctx;
  const [order, setOrder] = useState(behaviors.map((b) => b.id));
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState(null);
  const [adding, setAdding] = useState(false);
  const toast = useToast();

  useEffect(() => { setOrder(behaviors.map((b) => b.id)); }, [behaviors.map((b) => b.id).join(',')]);

  const byId = Object.fromEntries(behaviors.map((b) => [b.id, b]));

  function drop(targetId) {
    if (!dragging || dragging === targetId) return;
    const next = order.filter((id) => id !== dragging);
    next.splice(next.indexOf(targetId), 0, dragging);
    setOrder(next);
  }

  async function save() {
    try {
      await reorderBehaviors(org.id, order);
      toast('Order saved. Numbers follow the order.');
      setEditing(false);
      reload();
    } catch (e) { toast(e.message); }
  }

  return (
    <section>
      <div className="sectionhead">
        <h2>Rotation</h2>
        <span className="note">
          {canEdit && (editing
            ? <>
                <button className="btn small" onClick={save}>Save order</button>{' '}
                <button className="btn ghost small" onClick={() => { setOrder(behaviors.map((b) => b.id)); setEditing(false); }}>Cancel</button>
              </>
            : <>
                <button className="btn ghost small" onClick={() => setEditing(true)}>Reorder</button>{' '}
                <button type="button" className="capadd" onClick={() => setAdding(true)}>+ {term.One}</button>
              </>)}
        </span>
      </div>

      {editing && (
        <div className="notice">Drag a {term.one} to move it. Saving renumbers the list, so the number always matches the order.</div>
      )}

      <div className="rowlist">
        {order.map((id, i) => {
          const b = byId[id];
          if (!b) return null;
          return (
            <div key={id}
              className={`row${editing ? ' draggable' : ''}${dragging === id ? ' dragging' : ''}`}
              draggable={editing}
              onDragStart={() => setDragging(id)}
              onDragEnd={() => setDragging(null)}
              onDragOver={(e) => { e.preventDefault(); drop(id); }}>
              <div>
                <div className="t rotline">
                  {editing && <span className="grip">⠿</span>}
                  <span className="rottitle"><span className="bnum">{editing ? pad(i + 1) : pad(b.number)}.</span> {b.title}</span>
                  {b.description && <span className="rotdesc">{b.description}</span>}
                </div>
                <div className="tagrow">
                  {b.values.map((v) => <Tag key={v.id} type="value">{v.name}</Tag>)}
                  {categoriesOf(b).map((c) => <Tag key={c} type="category">{c}</Tag>)}
                  {b.id === org.weekly_behavior_id && <Tag type="live">Featured now</Tag>}
                  {b.is_example && <Tag type="warn">{tagWord(ctx.org)}</Tag>}
                </div>
              </div>
              <div className="rowactions">
                {!editing && <button className="btn small" onClick={() => openBehavior(b.id)}>Open</button>}
              </div>
            </div>
          );
        })}
      </div>

      {adding && (
        <BehaviorForm title={`New ${term.one}`} term={term} values={values} categories={categories} toast={toast} wide
          onClose={() => setAdding(false)}
          onSave={async (fields) => {
            const b = await createBehavior(org.id, fields);
            toast(`${term.One} added.`);
            setAdding(false);
            await reload();
            openBehavior(b.id);
          }} />
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ filters */

/** Every word typed has to appear somewhere in the text. */
const matches = (q, text) => {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = String(text ?? '').toLowerCase();
  return words.every((w) => hay.includes(w));
};

/* ------------------------------------------------------------------ rituals */

function Rituals({ ctx, initialBehavior = null, onShow, onOpen = null, filters = null, loose = false, embedded = false }) {
  const { org, behaviors, canEdit, openBehavior, openRecord, reload } = ctx;
  // In Playbook the filters are Playbook's; on their own, the list keeps its own.
  const own = usePlaybookFilters(initialBehavior);
  const { value, setValue, category, setCategory, behavior, setBehavior, system, setSystem, q, setQ, showArchived, setShowArchived } = filters ?? own;
  const rituals = showArchived ? (ctx.allRituals ?? ctx.rituals) : ctx.rituals;
  const [modal, setModal] = useState(null);
  const toast = useToast();

  const runs = ctx.activity?.iterations ?? [];
  const openIt = (id) => (onOpen ? onOpen('ritual', id) : openRecord('ritual', id));

  const carriers = (r) => behaviors.filter((b) => r.applies_to_all || b.rituals.some((x) => x.id === r.id));
  const runsFor = (r) => runs.filter((x) => x.ritual_id === r.id);

  // A ritual matches when any behavior it carries does.
  const list = rituals.filter((r) => {
    // "Rituals on their own": the ones no system holds.
    if (loose && (r.systemIds ?? []).length) return false;
    const bs = carriers(r);
    if (behavior !== ALL && !bs.some((b) => b.id === behavior)) return false;
    if (category !== ALL && !bs.some((b) => inCategory(b, category))) return false;
    if (value !== ALL && !bs.some((b) => b.values.some((v) => v.name === value))) return false;
    // A system shows the rituals its sessions can include; the weekly practice goes with every system.
    if (system !== ALL && !r.applies_to_all && !(r.systemIds ?? []).includes(system)) return false;
    if (q && !matches(q, [r.name, r.practice, filterOf(ctx, r).name, bs.map((b) => `${b.number} ${b.title}`).join(' ')].join(' '))) return false;
    return true;
  });

  if (embedded && loose && !list.length) return null;
  return (
    <section>
      <div className="sectionhead">
        <h2>{embedded && loose ? 'Rituals on their own' : 'Rituals'}</h2>
        <span className="note">
          {(canEdit || ctx.canLead) && <button type="button" className="capadd" onClick={() => setModal({ kind: 'new' })}>+ Ritual</button>}
        </span>
      </div>

      {(embedded && !loose ? [...list].sort((a, b) => a.name.localeCompare(b.name)) : list).map((r) => {
        const bs = carriers(r);
        const mine = runsFor(r);
        const last = mine[0];
        return (
          <div key={r.id} className="placement rit" {...clickOpen(() => openIt(r.id))}>
            <div className="ph">
              <button type="button" className="psys linkbtn" onClick={() => openIt(r.id)}>{r.name}</button>
              <span>{r.is_example && <> <Tag type="warn">Example</Tag></>}{r.archived && <> <Tag type="warn">Archived</Tag></>}</span>
            </div>
            {r.practice && <div className="pact firstline"><Rich text={String(r.practice).split(/\n\s*\n/)[0]} /></div>}
            <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="ritual" id={r.id} title={r.name} onOpen={(id, a) => { openIt(id); if (a) sendThread('ritual', id, a); }} /></div>
            <div className="tagrow">
              <Tag type="system">{filterOf(ctx, r).name}</Tag>
              {r.minutes ? <Tag type="plain">{r.minutes} min</Tag> : null}
              {(r.systemIds ?? []).length
                ? <Tag type="system" onClick={() => onShow?.('systems', { ids: r.systemIds, label: `the ${r.systemIds.length === 1 ? 'system' : `${r.systemIds.length} systems`} ${r.name} is in` })}>In {r.systemIds.length} {r.systemIds.length === 1 ? 'system' : 'systems'}</Tag>
                : <Tag type="plain">Not in a system</Tag>}
            </div>
            <div className="tagrow">
              {r.applies_to_all
                ? <Tag type="ritual">Every {ctx.term.one}</Tag>
                : bs.length
                  ? bs.map((b) => <BehaviorTag key={b.id} behavior={b} onClick={() => openBehavior(b.id)} />)
                  : <Tag type="warn">Not applied to any {ctx.term.one}</Tag>}
            </div>
            <div className="tagrow">
              <Tag type="ritual" onClick={mine.length ? () => onShow?.('sessions', { ritualId: r.id, label: `sessions of ${r.name}` }) : undefined}>Sessions ({mine.length})</Tag>
              {last
                ? <Tag type="plain" onClick={() => openRecord('iteration', last.id)}>Last run {fmtDay(last.held_at)}</Tag>
                : <Tag type="warn">Never run</Tag>}
            </div>
            {/* As on a system's card: Open and Run. Edit, Archive and Delete are on its page. */}
            <div className="btnrow">
              <button className="btn ghost small" onClick={() => openIt(r.id)}>Open</button>
              {!r.archived && <RunMenu live={ctx.canLead && (() => goLive(ctx, { ritual: r }).catch((e) => toast(e.message)))}
                here={() => setModal({ kind: 'run', ritual: r, readFor: r.applies_to_all ? [org.weekly_behavior_id].filter(Boolean) : bs.map((b) => b.id) })}
                async={ctx.canLead && (() => setModal({ kind: 'async', ritual: r }))} />}
            </div>
          </div>
        );
      })}
      {!list.length && (rituals.length
        ? <Empty match onClear={() => { setValue(ALL); setCategory(ALL); setBehavior(ALL); setSystem(ALL); setQ(''); setShowArchived(false); }} />
        : <Empty>No rituals yet. A ritual is a practice written once and run in any session.</Empty>)}

      {modal?.kind === 'new' && (
        <RitualForm title="New ritual" ctx={ctx} toast={toast} term={ctx.term} behaviors={behaviors} systems={ctx.systems} onClose={() => setModal(null)}
          onSave={async (fields, behaviorIds, systemIds) => {
            const r = await createRitual(org.id, fields);
            if (behaviorIds?.length) await setRitualBehaviors(r.id, behaviorIds);
            if (systemIds?.length) await setRitualSystems(r.id, systemIds);
            toast('Ritual created.'); setModal(null); reload();
          }} />
      )}
      {modal?.kind === 'edit' && (
        <RitualForm title="Edit ritual" ctx={ctx} term={ctx.term} initial={modal.ritual} behaviors={modal.ritual.applies_to_all ? null : behaviors}
          selected={carriers(modal.ritual).map((b) => b.id)} systems={ctx.systems} toast={toast} onClose={() => setModal(null)}
          onSave={async (fields, behaviorIds, systemIds) => {
            await updateRitual(modal.ritual.id, fields);
            if (behaviorIds) await setRitualBehaviors(modal.ritual.id, behaviorIds);
            if (systemIds) await setRitualSystems(modal.ritual.id, systemIds);
            toast('Ritual updated.'); setModal(null); reload();
          }} />
      )}
      {modal?.kind === 'run' && (
        <RecordIteration ctx={ctx} ritual={modal.ritual} readFor={modal.readFor ?? []} preselect={modal.preselect ?? []}
          onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} toast={toast} />
      )}
      {modal?.kind === 'async' && <AsyncStart ctx={ctx} ritual={modal.ritual} onClose={() => setModal(null)} />}
    </section>
  );
}

/**
 * Removes a ritual from the organization, after asking. Its recorded
 * iterations stay in the record; the practice session is never deleted,
 * because This Week depends on it.
 */
export async function dropRitual(ctx, r, toast) {
  const how = await confirmDelete({ name: `the ritual "${r.name}"`, canArchive: !r.archived && !r.applies_to_all,
    body: `It comes off every ${ctx.term.one} it is applied to. Sessions already recorded stay in the record.` });
  if (!how) return false;
  if (how === 'archive') {
    try { await updateRitual(r.id, { archived: true }); toast("Ritual archived. Playbook's Archived box shows it again."); await ctx.reload(); }
    catch (e) { toast(e.message); }
    return false;
  }
  try { await deleteRitual(r.id); toast('Ritual deleted.'); await ctx.reload(); return true; }
  catch (e) { toast(e.message); return false; }
}

/** A system as its own page (R10.10), at /record/system/<id>, with Back to where you came from. */
export function SystemPage({ ctx, id }) {
  return <section className="syspage"><Systems ctx={ctx} single={id} onOpen={(kind, rid) => ctx.openRecord(kind === 'ritual' ? 'ritual' : 'system', rid)} /></section>;
}

/* ------------------------------------------------------------------ systems */

function Systems({ ctx, initialBehavior = null, only = null, onShowAll, onOpen = null, single = null, filters = null, embedded = false, onBack = null }) {
  const { org, behaviors, canEdit, openBehavior, reload } = ctx;
  const own = usePlaybookFilters(initialBehavior);
  const { value, setValue, category, setCategory, behavior, setBehavior, system, setSystem, q, setQ, showArchived, setShowArchived } = filters ?? own;
  const systems = showArchived || single ? (ctx.allSystems ?? ctx.systems) : ctx.systems;
  const openRitual = (id) => (onOpen ? onOpen('ritual', id) : ctx.openRecord('ritual', id));
  const [modal, setModal] = useState(null);
  const toast = useToast();

  // Older placements still on a system (orgs that haven't moved to rituals).
  const rows = behaviors.flatMap((b) => b.placements.map((p) => ({ b, p })));
  // A system matches a value, category or behavior through the behaviors its
  // rituals carry. The weekly practice ritual carries every behavior, so it
  // doesn't count here, or every system would match everything.
  const carried = (s) => {
    const ids = new Set(agendaOf(ctx, s.id).filter((x) => !x.ritual.applies_to_all).map((x) => x.ritual.id));
    return behaviors.filter((b) => (b.rituals ?? []).some((r) => ids.has(r.id)) || rows.some(({ b: pb, p }) => pb.id === b.id && p.systemId === s.id));
  };
  const grouped = systems.filter((s) => {
    if (single) return s.id === single;
    if (only?.ids && !only.ids.includes(s.id)) return false;
    if (system !== ALL && s.id !== system) return false;
    const bs = (value !== ALL || category !== ALL || behavior !== ALL) ? carried(s) : null;
    // The same systems a behavior's Systems pill names (the weekly practice included), so the pill and the list agree.
    if (behavior !== ALL && !bs.some((b) => b.id === behavior) && !systemsHolding(ctx, behaviors.find((b) => b.id === behavior)).some((g) => g.system.id === s.id)) return false;
    if (category !== ALL && !bs.some((b) => inCategory(b, category))) return false;
    if (value !== ALL && !bs.some((b) => b.values.some((v) => v.name === value))) return false;
    if (q && !matches(q, [s.name, s.description, agendaOf(ctx, s.id).map((x) => x.ritual.name).join(' ')].join(' '))) return false;
    return true;
  }).map((s) => ({ system: s, items: rows.filter(({ p }) => p.systemId === s.id) }));

  const canMake = ctx.canEdit || ctx.canLead;
  const runSystem = (s) => (
    <RunMenu live={ctx.canLead && (() => goLive(ctx, { system: s }).catch((e) => toast(e.message)))}
      here={() => setModal({ kind: 'runSystem', s, p: null, b: null })}
      async={ctx.canLead && (() => setModal({ kind: 'async', system: s }))} />
  );
  // A system's own sessions, newest first; not ritual runs inside them, nor archived ones.
  const sessionsOf = (sid) => (ctx.activity?.iterations ?? [])
    .filter((it) => it.system_category_id === sid && !it.parent_id && !it.archived && it.status !== 'live')
    .sort((a, b) => String(b.held_at).localeCompare(String(a.held_at)));
  const canEditSys = (s) => ctx.canEdit || (ctx.canLead && s.created_by === ctx.userId);
  const [openPl, setOpenPl] = useState({});

  async function archiveSys(s) {
    const on = !s.archived;
    if (on && !(await confirmAction({ title: `Archive ${s.name}?`, body: 'It comes off Playbook, with its rituals that sit on no other system. Recorded sessions stay. The Archived box shows it again, with Restore.', action: 'Archive' }))) return;
    try { const n = await archiveSystem(s.id, on); toast(`${s.name} ${on ? 'archived' : 'restored'}${n ? `, with ${n} ${n === 1 ? 'ritual' : 'rituals'}` : ''}.`); reload(); }
    catch (e) { toast(e.message); }
  }
  async function deleteSys(s) {
    const how = await confirmDelete({ name: s.name, canArchive: !s.archived, body: `It is deleted for ${org.name}, with any seeded rituals used nowhere else. A system that has been run can only be archived${s.seeded_from ? '; the system library brings a seeded system back' : ''}.` });
    if (!how) return;
    if (how === 'archive') { await archiveSys(s); return; }
    try { const n = await deleteSystem(s.id); toast(`${s.name} deleted${n ? `, with ${n} ${n === 1 ? 'ritual' : 'rituals'}` : ''}.`); reload(); }
    catch (e) { toast(e.message); }
  }

  return (
    <section>
      {!single && (
        <div className="sectionhead">
          <h2>Systems</h2>
          <span className="note">
            {canMake && <button type="button" className="capadd" onClick={() => setModal({ kind: 'newSystem' })}>+ System</button>}
          </span>
        </div>
      )}

      {only?.ids && <p className="countedbar">Showing {only.label}. <button className="xlink" onClick={onShowAll}>Show all</button></p>}
      {!grouped.length && (single ? <Empty>That system is no longer here.</Empty>
        : <Empty match onClear={() => { setValue(ALL); setCategory(ALL); setBehavior(ALL); setSystem(ALL); setQ(''); setShowArchived(false); }} />)}

      {grouped.map(({ system: s, items }) => {
        const slots = agendaOf(ctx, s.id);
        const mins = slots.filter((x) => x.part === 'meeting').reduce((a, x) => a + (x.min ?? 0), 0);
        const runs = sessionsOf(s.id);
        const canRunIt = !s.archived && slots.some((x) => x.part === 'meeting');
        // On Playbook, each system is a card like a ritual's; its name and Open go to its own page.
        if (embedded && !single) {
          const carries = carried(s);
          const rhythmsOn = (ctx.rhythms ?? []).filter((r) => r.system_category_id === s.id && !r.archived);
          const open = () => (onOpen ? onOpen('system', s.id) : null);
          return (
            <div key={s.id} className="placement sys" {...clickOpen(open)}>
              <div className="ph">
                <button type="button" className="psys linkbtn" onClick={open}>{s.name}</button>
                <span>{s.is_example && <> <Tag type="warn">Example</Tag></>}{s.archived && <> <Tag type="warn">Archived</Tag></>}</span>
              </div>
              {s.description && <div className="pact firstline">{String(s.description).split(/\n\s*\n/)[0]}</div>}
              <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="system" id={s.id} title={s.name} /></div>
              <div className="tagrow">
                <Tag type="system">{slots.filter((x) => x.part === 'meeting').length} in the session{mins ? `, ${mins} min` : ''}</Tag>
                {['before', 'after'].map((part) => {
                  const n = slots.filter((x) => x.part === part).length;
                  return n ? <Tag key={part} type="plain">{n} {part}</Tag> : null;
                })}
                {rhythmsOn.length > 0 && <Tag type="plain">{rhythmsOn.length === 1 ? `Rhythm: ${rhythmsOn[0].name}` : `In ${rhythmsOn.length} rhythms`}</Tag>}
              </div>
              <div className="tagrow">
                {carries.length
                  ? <>{carries.slice(0, 6).map((b) => <BehaviorTag key={b.id} behavior={b} onClick={() => openBehavior(b.id)} />)}{carries.length > 6 && <Tag type="plain">+{carries.length - 6} more</Tag>}</>
                  : <Tag type="warn">Its rituals carry no {ctx.term.one} yet</Tag>}
              </div>
              <div className="tagrow">
                <Tag type="system">Sessions ({runs.length})</Tag>
                {runs[0]
                  ? <Tag type="plain" onClick={() => ctx.openRecord('iteration', runs[0].id)}>Last run {fmtDay(runs[0].held_at)}</Tag>
                  : <Tag type="warn">Never run</Tag>}
              </div>
              <div className="btnrow">
                <button className="btn ghost small" onClick={open}>Open</button>
                {canRunIt && runSystem(s)}
                {canRunIt && ctx.canLead && <button className="btn ghost small" title="Make it a rhythm: pick the day and time; the rest comes from the system" onClick={() => setModal({ kind: 'schedule', system: s })}>Schedule Rhythm</button>}
              </div>
            </div>
          );
        }
        const head = single ? (rec, rel) => (
              <ItemHead back={onBack ?? ctx.back} backLabel={onBack ? 'Back to Practice' : ctx.backLabel} marker="Playbook" title={s.name}
                pills={<>
                  <Tag type="plain">{slots.length} {slots.length === 1 ? 'ritual' : 'rituals'}{mins ? ` · ${mins} min` : ''}</Tag>
                  {s.archived && <Tag type="warn">Archived</Tag>}
                </>}
                actions={<>
                  {canRunIt && runSystem(s)}
                  <AskButton ctx={ctx} rec={rec} reload={rel} />
                  {canEditSys(s) && !s.archived && <button className="btn ghost small" onClick={() => setModal({ kind: 'agenda', s })}><Icon name="pencil" size={14} /> Edit</button>}
                  <MoreMenu items={[
                    !s.archived && slots.some((x) => x.part === 'meeting') && ctx.canLead && { label: 'Schedule Rhythm', onClick: () => setModal({ kind: 'schedule', system: s }) },
                    { label: 'Copy link', onClick: () => copyLink(`${window.location.origin}/system/${s.id}`) },
                    canEditSys(s) && { label: s.archived ? 'Restore' : 'Archive', onClick: () => archiveSys(s) },
                    canEditSys(s) && { label: 'Delete', danger: true, onClick: () => deleteSys(s) }
                  ]} />
                </>} />
            ) : (
              <div className="sectionhead">
                <h2 className="small">
                  {s.name}
                  {s.archived && <> <Tag type="warn">Archived</Tag></>}
                </h2>
                <span className="note">
                  {slots.length} {slots.length === 1 ? 'ritual' : 'rituals'}{mins ? ` · ${mins} min in the session` : ''}
                </span>
              </div>
            );
        const body = (
              <>
            {!single && s.description && <p className="meta">{s.description}</p>}
            {slots.length ? ['before', 'meeting', 'after'].map((part) => {
              const list = slots.filter((x) => x.part === part);
              if (!list.length && part !== 'meeting') return null;
              return (
                <div key={part} className={`agendapart part-${part}`}>
                  <div className="partlabel partrow">
                    <span>{PART_NAME[part]}{part === 'meeting' && mins ? ` · ${mins} min` : ''}</span>
                    {part === 'meeting' && !s.archived && list.length > 0 && !single && (
                      <span className="teamacts">{runSystem(s)}</span>
                    )}
                  </div>
                  {list.length ? (
                    <ol className={`agendalist ${part === 'meeting' ? 'numbered' : ''}`}>
                      {list.map((x) => (
                        <li key={x.id}>
                          <button className="xlink strong" onClick={() => openRitual(x.ritual.id)}>{x.ritual.name}</button>
                          <Tag type="system">{filterOf(ctx, x.ritual).name}</Tag>
                          <span className="meta agendawhen">{minWords(x.min)}</span>
                          {part !== 'meeting' && !s.archived && (
                            <RunMenu ghost here={() => setModal({ kind: 'runRitual', ritual: x.ritual, slotMin: x.min, fromSystem: s.id })}
                              async={ctx.canLead && (() => setModal({ kind: 'async', ritual: x.ritual, fromSystem: s.id }))} />
                          )}
                        </li>
                      ))}
                    </ol>
                  ) : <p className="meta">Nothing in the session yet.{canEditSys(s) ? ' Edit adds rituals to it.' : ''}</p>}
                </div>
              );
            }) : <div className="empty">No rituals on this system's agenda yet.{canEditSys(s) ? ' Edit, at the top, adds them.' : ''}</div>}
            {items.length > 0 && (
              <div className="plblock">
                <button className="xlink" aria-expanded={!!openPl[s.id]} onClick={() => setOpenPl({ ...openPl, [s.id]: !openPl[s.id] })}>
                  {openPl[s.id] ? '▾' : '▸'} {ctx.term.Many} built into it ({items.length})
                </button>
                {openPl[s.id] && items.map(({ b, p }) => (
                  <div key={p.id} className="placement">
                    <div className="ph">
                      <span className="psys btn2" onClick={() => openBehavior(b.id)}>
                        <span className="bnum">{pad(b.number)}.</span> {b.title}
                      </span>
                      <span className="pmeta">{p.owner} / {p.cadence}</span>
                    </div>
                    <p className="pact">{p.artifact}</p>
                    <div className="btnrow">
                      <RunMenu here={() => setModal({ kind: 'runSystem', s, p, b })} />
                      <button className="btn ghost small" onClick={() => ctx.openRecord('placement', p.id)}>Details</button>
                      {canEdit && <button className="btn ghost small" onClick={() => setModal({ kind: 'editPlacement', s, p, b })}><Icon name="pencil" size={14} /> Edit</button>}
                      {canEdit && <button className="btn ghost small danger" onClick={() => dropPlacement(ctx, b, s, p, toast)}>Remove</button>}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {canEditSys(s) && !single && (
              <div className="btnrow">
                {!s.archived && <button className="btn ghost small" onClick={() => setModal({ kind: 'agenda', s })}><Icon name="pencil" size={14} /> Edit</button>}
                <button className="btn ghost small" onClick={() => archiveSys(s)}>{s.archived ? 'Restore' : 'Archive'}</button>
                <button className="btn ghost small danger" onClick={() => deleteSys(s)}>Delete</button>
              </div>
            )}
              </>
        );
        if (!single) return <div key={s.id} className="sysgroup">{head}{body}</div>;
        // A system's own page (R10.11): the item layout, with the agenda and its sessions in the main column.
        const sysRhythms = (ctx.rhythms ?? []).filter((r) => r.system_category_id === s.id && !r.archived);
        const carriedBs = [...new Set(slots.flatMap((x) => (x.ritual.applies_to_all ? [] : behaviors.filter((b) => b.rituals.some((r) => r.id === x.ritual.id)))))];
        return (
          <PracticeFrame key={s.id} ctx={ctx} kind="system" id={s.id} head={head}
            banner={(rec, rel) => <PracticeChanges rec={rec} reload={rel} onMake={(made) => setModal({ kind: 'agenda', s, made })} />}
            desc={s.description ? <p>{s.description}</p> : <p className="quiet">No description yet.{canEditSys(s) ? ' Choose Edit to add one.' : ''}</p>}
            details={<>
              <SideBox title="Details" rows={[
                ['Owner', personName(ctx, s.owner_id) || 'Nobody'],
                s.created_by && ['Added by', personName(ctx, s.created_by)],
                ['Rituals', slots.length],
                mins && ['In the session', `${mins} min`],
                ['Sessions', runs.length]
              ]} />
              <TiedBox links={[
                ...sysRhythms.map((r) => ({ word: 'Rhythm', id: r.id, name: r.name, open: () => ctx.openRecord('rhythm', r.id) })),
                ...carriedBs.slice(0, 8).map((b) => ({ kind: 'behavior', word: ctx.term.One, id: b.id, name: `${pad(b.number)}. ${b.title}`, open: () => openBehavior(b.id) }))
              ]} />
            </>}>
            {() => <>
            <Section k="system.agenda" title="Agenda">{body}</Section>
            <SystemSessions ctx={ctx} runs={runs} />
            </>}
          </PracticeFrame>
        );
      })}

      {modal?.kind === 'library' && (
        <SystemLibrary ctx={ctx} toast={toast} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />
      )}
      {modal?.kind === 'newSystem' && (
        <SystemForm ctx={ctx} toast={toast} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />
      )}
      {modal?.kind === 'agenda' && (
        <AgendaEditor ctx={ctx} system={modal.s} toast={toast} onClose={() => setModal(null)} onDone={async () => { await modal.made?.(); setModal(null); reload(); }} />
      )}

      {modal?.kind === 'runRitual' && (
        <RecordIteration ctx={ctx} ritual={modal.ritual} suggested={modal.slotMin} fromSystem={modal.fromSystem}
          readFor={modal.ritual.applies_to_all ? [org.weekly_behavior_id].filter(Boolean) : behaviors.filter((b) => b.rituals.some((x) => x.id === modal.ritual.id)).map((b) => b.id)}
          onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} toast={toast} />
      )}
      {modal?.kind === 'runSystem' && (
        <RecordIteration ctx={ctx} system={modal.s} placement={modal.p} readFor={modal.b ? [modal.b.id] : []}
          onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} toast={toast} />
      )}
      {modal?.kind === 'async' && <AsyncStart ctx={ctx} system={modal.system ?? null} ritual={modal.ritual ?? null} fromSystem={modal.fromSystem ?? null} onClose={() => setModal(null)} />}
      {modal?.kind === 'schedule' && <RhythmForm ctx={ctx} presetSystemId={modal.system.id} toast={toast}
        onClose={() => setModal(null)} onDone={async () => { setModal(null); await ctx.reload(); }} />}
      {modal?.kind === 'editPlacement' && (
        <PlacementForm ctx={ctx} system={modal.s} placement={modal.p} behavior={modal.b} toast={toast}
          onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />
      )}
    </section>
  );
}

/** A slot's own questions and wording as they're saved: empty fields fall back to the ritual's. */
function ownWords({ prompts, practice, talk, ...rest } = {}) {
  const ask = (prompts ?? []).map((x) => x.trim()).filter(Boolean);
  const text = String(practice ?? '').trim();
  return { ...rest, ...(ask.length ? { prompts: ask } : {}), ...(text ? { practice: text } : {}), ...(talk ? { talk: true } : {}) };
}

/** One agenda row's "For this system only": questions and text used instead of the ritual's. */
function SlotWords({ row, ritual, filter, onChange }) {
  const st = row.settings ?? {};
  const set = (k, v) => onChange({ ...st, [k]: v });
  const id = `slot-${row.key}`;
  const changed = Object.keys(ownWords(st)).length > 0;
  return (
    <details className="slotwords">
      <summary>For this system only{changed ? <span className="meta"> · changed</span> : ''}<span className="srword"> ({ritual.name})</span></summary>
      <label className="fl" htmlFor={`${id}-ask`}>Questions, one a line</label>
      <textarea id={`${id}-ask`} rows={3} value={(st.prompts ?? []).join('\n')} placeholder={(filter.settings.prompts ?? []).join('\n')} onChange={(e) => set('prompts', linesOf(e.target.value))} />
      <label className="fl" htmlFor={`${id}-text`}>Text, in place of the ritual's own</label>
      <textarea id={`${id}-text`} rows={4} value={st.practice ?? ''} placeholder={ritual.practice ?? ''} onChange={(e) => set('practice', e.target.value)} />
      {(filter.key === 'check_in' || st.talk) && <CheckOption on={!!st.talk} set={(v) => set('talk', v)}>Talk these through, with no boxes to fill</CheckOption>}
    </details>
  );
}

/** A slot's suggested run time, as words. */
const minWords = (m) => (m ? `${m} min` : '');
/** The seeded systems, from the Rhythm Meeting Cheat Sheets. */
export const SYSTEM_LIBRARY = [
  { key: 'leadership_team', name: 'Leadership Team Meeting', about: 'Weekly, 90 minutes: the scorecard, rocks, to-dos and issues.' },
  { key: 'standup', name: 'Standup', about: 'Weekdays, 15 minutes. Meets, or only checks in.' },
  { key: 'pact', name: 'PACT one-to-one', about: 'Weekly, about 50 minutes. The direct report leads.' },
  { key: 'leadership_council', name: 'Leadership Council', about: 'Monthly, 60 minutes: headlines, insights and one or two topics.' },
  { key: 'team_council', name: 'Team Council', about: 'Monthly, 60 minutes: context, progress and relevance.' },
  { key: 'strategy_refresh', name: 'Quarterly Strategy Refresh', about: 'Quarterly, half to a full day: close the quarter and set the next one.' },
  { key: 'strategy_annual', name: 'Annual Strategy Refresh', about: 'Yearly, a one or two day offsite: renew the vision, close the year and set the next one.' },
  { key: 'same_page', name: 'Same Page Meeting', about: 'Monthly, 2 to 4 hours, for the visionary and the integrator.' }
];

/** Add a seeded system back, or restore an archived one. */
function SystemLibrary({ ctx, toast, onClose, onDone }) {
  const [busy, setBusy] = useState(null);
  const have = (k) => (ctx.allSystems ?? ctx.systems).find((s) => s.seeded_from === k);
  async function add(item) {
    setBusy(item.key);
    try {
      const s = have(item.key);
      if (s?.archived) await archiveSystem(s.id, false); else await seedSystem(ctx.org.id, item.key);
      toast(`${item.name} is on Systems.`); onDone();
    } catch (e) { toast(e.message); setBusy(null); }
  }
  return (
    <Modal title="System library" onClose={onClose} wide footer={<button className="btn ghost" onClick={onClose}>Close</button>}>
      <p className="meta">Each comes with its rituals in order, before, in and after the session. Rituals {ctx.org.name} already has, by the same name, are reused.</p>
      <div className="rowlist flat">
        {SYSTEM_LIBRARY.map((item) => {
          const s = have(item.key);
          return (
            <div key={item.key} className="row">
              <div><div className="t">{item.name}</div><div className="s">{item.about}</div></div>
              {s && !s.archived
                ? <span className="meta">On Systems</span>
                : <button className="btn small" disabled={busy === item.key} onClick={() => add(item)}>{s?.archived ? 'Restore' : 'Add'}</button>}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

/** A new system: a name and what it's for. Its agenda is edited after. */
function SystemForm({ ctx, toast, onClose, onDone }) {
  const [f, setF] = useState({ name: '', description: '', owner_id: null });
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!f.name.trim()) return toast('Give the system a name.');
    setBusy(true);
    try { await saveSystem(ctx.org.id, { name: f.name.trim(), description: f.description.trim() || null, owner_id: f.owner_id }); toast('System created. Open it and choose Edit to add its rituals.'); onDone(); }
    catch (e) { toast(e.message); setBusy(false); }
  }
  return (
    <Modal title="New system" onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={save} disabled={busy}>Save system</button></>}>
      <label className="fl" htmlFor="sys-name">Name</label>
      <input id="sys-name" type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Monthly Peer Meeting" />
      <label className="fl" htmlFor="sys-desc">What it's for, optional</label>
      <input id="sys-desc" type="text" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      <label className="fl" htmlFor="sys-owner">Owner, optional</label>
      <PersonPicker ctx={ctx} id="sys-owner" value={f.owner_id ?? ''} onChange={(v) => setF({ ...f, owner_id: v || null })} noneLabel="Nobody" placeholder="Nobody" label="Owner" />
    </Modal>
  );
}

/** Pick a ritual by typing part of its name, its filter or its practice. */
function RitualPicker({ ctx, value, onPick }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const all = [...(ctx.rituals ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const chosen = all.find((r) => r.id === value);
  const list = all.filter((r) => matches(q, [r.name, filterOf(ctx, r).name, r.practice].join(' '))).slice(0, 40);
  return (
    <div className="picker" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <input type="search" className="field inline" aria-label="Find a ritual to add" placeholder="Find a ritual to add…"
        value={open ? q : (chosen ? chosen.name : q)} onFocus={() => { setOpen(true); setQ(''); }}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) { e.preventDefault(); onPick(list[0].id); setOpen(false); } if (e.key === 'Escape') setOpen(false); }} />
      {open && (
        <div className="pickerlist" role="listbox">
          {list.length ? list.map((r) => (
            <button key={r.id} type="button" role="option" aria-selected={r.id === value} className="pickeropt"
              onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(r.id); setOpen(false); }}>
              <span>{r.name}</span><span className="meta">{filterOf(ctx, r).name}{r.minutes ? ` · ${r.minutes} min` : ''}</span>
            </button>
          )) : <p className="meta" style={{ margin: 6 }}>No ritual matches.</p>}
        </div>
      )}
    </div>
  );
}

/**
 * Edit a system's agenda: which rituals, in which section, in what order, and
 * how many minutes each gets here. Rows drag up and down, and between
 * sections. Minutes start from the ritual's suggested run time. Who leads and
 * how many days before or after belong to a rhythm, not to the system.
 */
function AgendaEditor({ ctx, system, toast, onClose, onDone }) {
  const [meta, setMeta] = useState({ name: system.name ?? '', description: system.description ?? '', rules: system.rules ?? '', owner_id: system.owner_id ?? null });
  const [rows, setRows] = useState(() => agendaOf(ctx, system.id).map((x) => ({
    key: x.id, id: x.id, ritual_id: x.ritual.id, part: x.part, delay_minutes: x.delay_minutes, minutes: x.min ?? '', settings: x.settings ?? {}
  })));
  const [pick, setPick] = useState('');
  const [pickPart, setPickPart] = useState('meeting');
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const ritual = (id) => (ctx.allRituals ?? ctx.rituals ?? []).find((r) => r.id === id);
  const upd = (key, k, v) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [k]: v } : r)));
  // Drop a row before another (taking that row's section), or at the end of a section.
  const moveTo = (key, part, beforeKey) => setRows((rs) => {
    const item = rs.find((r) => r.key === key);
    if (!item || key === beforeKey) return rs;
    const rest = rs.filter((r) => r.key !== key);
    let idx = beforeKey ? rest.findIndex((r) => r.key === beforeKey) : -1;
    if (idx < 0) { const last = rest.map((r) => r.part).lastIndexOf(part); idx = last >= 0 ? last + 1 : rest.length; }
    rest.splice(idx, 0, { ...item, part });
    return rest;
  });
  const endDrag = () => { setDrag(null); setOver(null); };
  const add = () => {
    if (!pick) return;
    if (rows.some((r) => r.ritual_id === pick && r.part === pickPart)) return toast('That ritual is already in that section.');
    setRows([...rows, { key: `n${Date.now()}`, ritual_id: pick, part: pickPart, delay_minutes: null, minutes: ritual(pick)?.minutes ?? '' }]);
    setPick('');
  };
  async function save() {
    if (!meta.name.trim()) return toast('Give the system a name.');
    setBusy(true);
    const ordered = [...rows].sort((a, b) => PART_ORDER[a.part] - PART_ORDER[b.part]);
    const pos = {};
    try {
      if (meta.name.trim() !== system.name || (meta.description.trim() || null) !== (system.description ?? null) || meta.rules.trim() !== (system.rules ?? '').trim() || (meta.owner_id ?? null) !== (system.owner_id ?? null)) {
        await saveSystem(ctx.org.id, { id: system.id, name: meta.name.trim(), description: meta.description.trim() || null, rules: meta.rules.trim() || null, owner_id: meta.owner_id });
      }
      await setSystemAgenda(system.id, ordered.map((r) => {
        const m = r.minutes === '' || r.minutes == null ? null : Math.max(0, Number(r.minutes) || 0);
        return {
          id: r.id, settings: ownWords(r.settings),
          ritual_id: r.ritual_id, part: r.part, position: (pos[r.part] = (pos[r.part] ?? -1) + 1),
          delay_minutes: r.delay_minutes,
          // Kept only when it differs from the ritual's own, so the ritual's changes still flow here.
          minutes: m === (ritual(r.ritual_id)?.minutes ?? null) ? null : m
        };
      }));
      toast('System saved.'); onDone();
    } catch (e) { toast(e.message); setBusy(false); }
  }
  const total = rows.filter((r) => r.part === 'meeting').reduce((a, r) => a + (Number(r.minutes) || 0), 0);
  return (
    <Modal title={`Edit system: ${system.name}`} onClose={onClose} wide
      footer={<><span className="meta" style={{ marginRight: 'auto' }}>{total ? `${total} min in the session` : ''}</span>
        <button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save system'}</button></>}>
      <label className="fl" htmlFor="sysed-name">Name</label>
      <input id="sysed-name" type="text" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />
      <label className="fl" htmlFor="sysed-desc">What it's for</label>
      <input id="sysed-desc" type="text" value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} />
      <label className="fl" htmlFor="sysed-owner">Owner</label>
      <PersonPicker ctx={ctx} id="sysed-owner" value={meta.owner_id ?? ''} onChange={(v) => setMeta({ ...meta, owner_id: v || null })} noneLabel="Nobody" placeholder="Nobody" label="Owner" />
      <label className="fl" htmlFor="sysed-rules">Rules to keep in view, one a line, optional</label>
      <textarea id="sysed-rules" rows={meta.rules ? 4 : 2} value={meta.rules} onChange={(e) => setMeta({ ...meta, rules: e.target.value })} placeholder="They stay beside the agenda while it runs." />
      <label className="fl">The agenda</label>
      <p className="meta" style={{ marginTop: 0 }}>Drag a ritual up or down, or into another section.</p>
      {['before', 'meeting', 'after'].map((part) => (
        <div key={part} className={`agendapart dropzone${over === `part:${part}` ? ' dragover' : ''}`}
          onDragOver={(e) => { if (drag) { e.preventDefault(); if (over !== `part:${part}` && !String(over).startsWith('row:')) setOver(`part:${part}`); } }}
          onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(null); }}
          onDrop={(e) => { e.preventDefault(); if (drag && !String(over).startsWith('row:')) moveTo(drag, part, null); endDrag(); }}>
          <div className="partlabel">{PART_NAME[part]}</div>
          {rows.filter((r) => r.part === part).map((r) => (
            <React.Fragment key={r.key}>
            <div className={`agendarow${drag === r.key ? ' dragging' : ''}${over === `row:${r.key}` ? ' dragover' : ''}`}
              draggable onDragStart={(e) => { setDrag(r.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.key); }}
              onDragEnd={endDrag}
              onDragOver={(e) => { if (drag) { e.preventDefault(); e.stopPropagation(); if (over !== `row:${r.key}`) setOver(`row:${r.key}`); } }}
              onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (drag) moveTo(drag, r.part, r.key); endDrag(); }}>
              <span className="draghandle" aria-hidden="true">⠿</span>
              <span className="grow">{ritual(r.ritual_id)?.name ?? 'A deleted ritual'} <span className="meta">· {ritual(r.ritual_id) ? filterOf(ctx, ritual(r.ritual_id)).name : ''}</span></span>
              <label className="meta delayfield">
                <input type="number" min="0" className="field inline" value={r.minutes} placeholder={String(ritual(r.ritual_id)?.minutes ?? '')}
                  onChange={(e) => upd(r.key, 'minutes', e.target.value)} aria-label="Minutes" />{' '}min
              </label>
              <select className="field inline" value={r.part} aria-label="Section" onChange={(e) => moveTo(r.key, e.target.value, null)}>
                <option value="before">Before</option><option value="meeting">In the session</option><option value="after">After</option>
              </select>
              <button className="btn ghost small danger" onClick={() => setRows(rows.filter((x) => x.key !== r.key))} aria-label="Remove from the agenda" title="Remove from the agenda">✕</button>
            </div>
            {ritual(r.ritual_id) && <SlotWords row={r} ritual={ritual(r.ritual_id)} filter={filterOf(ctx, ritual(r.ritual_id))} onChange={(v) => upd(r.key, 'settings', v)} />}
            </React.Fragment>
          ))}
          {!rows.some((r) => r.part === part) && <p className="meta">Nothing here yet. Drop a ritual here.</p>}
        </div>
      ))}
      <div className="agendaadd">
        <RitualPicker ctx={ctx} value={pick} onPick={setPick} />
        <select className="field inline" value={pickPart} onChange={(e) => setPickPart(e.target.value)} aria-label="Section to add it to">
          <option value="before">Before</option><option value="meeting">In the session</option><option value="after">After</option>
        </select>
        <button className="btn small" onClick={add} disabled={!pick}>Add</button>
      </div>
      <p className="meta">Minutes start from each ritual's suggested run time; change them here for this system only. Who leads it, and how many days before or after, are set when the system becomes a rhythm.</p>
    </Modal>
  );
}

/** Takes a behavior out of a system, after asking. Recorded runs stay. */
export async function dropPlacement(ctx, b, s, p, toast) {
  const ok = await confirmAction({
    title: `Remove ${pad(b.number)}. ${b.title} from ${s?.name ?? p.system}?`,
    body: 'Its template for this system goes with it. Runs already recorded stay in the record. This cannot be undone.', action: 'Remove'
  });
  if (!ok) return false;
  try { await removePlacement(p.id); toast('Removed from the system.'); await ctx.reload(); return true; }
  catch (e) { toast(e.message); return false; }
}

/** Edit how a behavior is built into a system: who, how often, what happens, the template. */
export function PlacementForm({ ctx, system, placement, behavior, toast, onClose, onDone }) {
  const [f, setF] = useState({
    owner: placement.owner ?? '', cadence: placement.cadence ?? '',
    artifact: placement.artifact ?? '', template: placement.template ?? ''
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save() {
    if (!f.owner.trim() || !f.cadence.trim() || !f.artifact.trim()) return toast('Owner, cadence and what happens are all required.');
    try { await updatePlacement(placement.id, { ...f, template: f.template.trim() || null }); toast('System placement saved.'); onDone(); }
    catch (e) { toast(e.message); }
  }
  return (
    <Modal title={`Edit ${system?.name ?? placement.system}: ${pad(behavior.number)}. ${behavior.title}`} onClose={onClose} wide
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
      <div className="tworow">
        <div><label className="fl">Owner</label><input type="text" value={f.owner} onChange={set('owner')} /></div>
        <div><label className="fl">Cadence</label><input type="text" value={f.cadence} onChange={set('cadence')} /></div>
      </div>
      <label className="fl">What happens (the artifact)</label>
      <input type="text" value={f.artifact} onChange={set('artifact')} />
      <label className="fl">Template, optional</label>
      <textarea rows={8} value={f.template} onChange={set('template')}
        placeholder="The questions, checklist or script people follow when they run it." />
    </Modal>
  );
}

/* --------------------------------------------------------- shared modals */

/**
 * Writing or editing a ritual (R9): its name, the practice (formatted), the
 * behaviors it reinforces, and the filter it shows when it runs, with that
 * filter's settings and its minutes in a session. onSave gets
 * (fields, behaviorIds or null, null).
 */
export function RitualForm({ ctx = null, title, initial, behaviors, selected = [], note, onSave, onClose, toast, term = termFor(null) }) {
  const [f, setF] = useState({
    name: initial?.name ?? '', practice: initial?.practice ?? '',
    filter: initial?.filter ?? 'discussion', minutes: initial?.minutes ?? '',
    practice_shows: initial?.practice_shows ?? 'collapsed', settings: initial?.settings ?? {},
    custom_filter_id: initial?.custom_filter_id ?? null,
    owner_id: initial?.owner_id ?? null, owner: initial?.owner ?? ''
  });
  const [filterEdit, setFilterEdit] = useState(null);   // a custom filter being made or edited
  const custom = (ctx?.ritualFilters ?? []).filter((x) => !x.archived || x.id === f.custom_filter_id);
  const pickBuiltIn = (key) => setF((x) => ({ ...x, filter: key, custom_filter_id: null }));
  const pickCustom = (cf) => setF((x) => ({ ...x, filter: cf.base, custom_filter_id: cf.id }));
  const chosenCustom = custom.find((x) => x.id === f.custom_filter_id) ?? null;
  const [ids, setIds] = useState(selected);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const setting = (k, v) => setF((x) => ({ ...x, settings: { ...x.settings, [k]: v } }));
  const toggle = (id) => setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const usedIn = (initial?.systemIds ?? []).length;

  async function save() {
    if (!f.name.trim()) return toast('Give the ritual a name.');
    setBusy(true);
    try {
      await onSave({
        name: f.name.trim(), practice: f.practice.trim() || null, filter: f.filter,
        minutes: f.minutes === '' || f.minutes == null ? null : Math.max(0, Number(f.minutes) || 0),
        practice_shows: f.practice_shows, settings: f.settings, custom_filter_id: f.custom_filter_id ?? null,
        ...(ctx ? { owner_id: f.owner_id || null, owner: f.owner.trim() || null } : {})
      }, behaviors ? ids : null, null);
    }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  const st = f.settings ?? {};
  return (
    <Modal title={title} onClose={onClose} wide
      footer={<>
        {usedIn > 0 && <span className="meta" style={{ marginRight: 'auto' }}>In {usedIn} {usedIn === 1 ? 'system' : 'systems'}. Saving changes it there from the next session.</span>}
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save ritual'}</button>
      </>}>
      {note && <p className="quiet">{note}</p>}
      <label className="fl" htmlFor="rit-name">Name</label>
      <input id="rit-name" type="text" value={f.name} onChange={(e) => set('name', e.target.value)} />
      {ctx && (
        <div className="tworow">
          <div>
            <label className="fl" htmlFor="rit-owner">Owner</label>
            <PersonPicker ctx={ctx} id="rit-owner" value={f.owner_id ?? ''} onChange={(v) => set('owner_id', v || null)} noneLabel="Nobody" placeholder="Nobody" label="Owner" />
          </div>
          <div>
            <label className="fl" htmlFor="rit-role">Role that looks after it, optional</label>
            <input id="rit-role" type="text" value={f.owner} onChange={(e) => set('owner', e.target.value)} placeholder="Chair" />
          </div>
        </div>
      )}
      <label className="fl">The practice</label>
      <RichTextArea value={f.practice} onChange={(v) => set('practice', v)} rows={7}
        placeholder="What it is and how to run it, in the words people will actually use" />
      {behaviors && (
        <>
          <label className="fl">{term.Many} it reinforces</label>
          <div className="tagrow">
            {behaviors.map((b) => (
              <button key={b.id} type="button" className="pill" aria-pressed={ids.includes(b.id)} onClick={() => toggle(b.id)}>
                <N n={b.number} /> {b.title}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="filterzone">
        <label className="fl">Filter: what it shows when it runs</label>
        <div className="filtertiles">
          {FILTER_GROUPS.map((g) => (
            <React.Fragment key={g}>
              <span className="tg">{g}</span>
              {FILTERS.filter((x) => x.group === g && (!x.retired || x.key === f.filter)).map((x) => (
                <button key={x.key} type="button" className="ftile" aria-pressed={!f.custom_filter_id && f.filter === x.key} title={filterAbout(x.key, labelsFor(ctx.org), ctx.org)} onClick={() => pickBuiltIn(x.key)}>{filterName(x.key, labelsFor(ctx.org))}</button>
              ))}
            </React.Fragment>
          ))}
          {ctx && (
            <>
              <span className="tg">Your filters</span>
              {custom.map((x) => (
                <button key={x.id} type="button" className="ftile" aria-pressed={f.custom_filter_id === x.id} title={x.purpose ?? ''} onClick={() => pickCustom(x)}>{x.name}{x.archived ? ' (archived)' : ''}</button>
              ))}
              {(ctx.canEdit || ctx.canLead) && <button type="button" className="ftile newtile" onClick={() => setFilterEdit({})}>+ Filter</button>}
            </>
          )}
        </div>
        <p className="meta">
          {chosenCustom ? <>{chosenCustom.purpose || `Based on ${filterName(chosenCustom.base, labelsFor(ctx.org))}.`} {(ctx.canEdit || chosenCustom.created_by === ctx.userId) && <button type="button" className="xlink" onClick={() => setFilterEdit(chosenCustom)}><Icon name="pencil" size={14} /> Edit this filter</button>}</> : filterAbout(f.filter, labelsFor(ctx.org))}
        </p>
        {st.view && (
          <p className="meta savedview">Shows the list as it was set in Execute{st.view.q ? `, searching "${st.view.q}"` : ''}{Object.keys(st.view.filters ?? {}).length ? `, with ${Object.entries(st.view.filters).map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}.{' '}
            <button type="button" className="xlink" onClick={() => { const { view, ...rest } = st; set('settings', rest); }}>Clear the saved view</button></p>
        )}
        <FilterSettings ctx={ctx} filter={f.filter} st={st} setting={setting} labels={labelsFor(ctx.org)} />
        <div className="tworow">
          <div>
            <label className="fl" htmlFor="rit-min">Suggested run time, minutes</label>
            <input id="rit-min" type="number" min="0" value={f.minutes ?? ''} onChange={(e) => set('minutes', e.target.value)} placeholder="5" />
          </div>
          <div>
            <label className="fl" htmlFor="rit-shows">The practice shows</label>
            <select id="rit-shows" className="field" value={f.practice_shows} onChange={(e) => set('practice_shows', e.target.value)}>
              <option value="open">Open at the top</option><option value="collapsed">Collapsed at the top</option><option value="hidden">Hidden</option>
            </select>
          </div>
        </div>
      </div>
      {filterEdit && ctx && (
        <FilterForm ctx={ctx} initial={filterEdit} toast={toast} onClose={() => setFilterEdit(null)}
          onSaved={(cf) => { setFilterEdit(null); if (cf && !cf.archived) pickCustom(cf); else if (cf?.archived || cf === false) pickBuiltIn(f.filter); }} />
      )}
    </Modal>
  );
}

/** The built-in filters a custom one can start from. */
const FILTER_BASES = ['discussion', 'check_in', 'measures', 'rocks', 'issues', 'commitments', 'headlines', 'rsvp'];

/**
 * A filter an org makes for itself: a name, what it's for, a built-in filter
 * to start from, and that filter's settings. Rituals pick it like a built-in
 * one; editing it changes every ritual that uses it.
 */
function FilterForm({ ctx, initial, toast, onClose, onSaved }) {
  const [f, setF] = useState({
    id: initial.id ?? null, name: initial.name ?? '', purpose: initial.purpose ?? '', base: initial.base ?? 'issues',
    settings: initial.settings ?? {}, practice_shows: initial.practice_shows ?? 'collapsed', archived: !!initial.archived
  });
  const [busy, setBusy] = useState(false);
  const setting = (k, v) => setF((x) => ({ ...x, settings: { ...x.settings, [k]: v } }));
  const using = (ctx.allRituals ?? ctx.rituals).filter((r) => f.id && r.custom_filter_id === f.id);
  async function save(extra = {}) {
    if (!f.name.trim()) return toast('Give the filter a name.');
    setBusy(true);
    try {
      const cf = await saveRitualFilter(ctx.org.id, { ...f, ...extra, name: f.name.trim(), purpose: f.purpose.trim() || null });
      await ctx.reload(); toast(extra.archived ? 'Filter archived.' : 'Filter saved.'); onSaved(cf);
    } catch (e) { toast(e.message); setBusy(false); }
  }
  async function drop() {
    if (!(await confirmAction({ title: `Delete the filter "${f.name}"?`, body: using.length ? `${using.length} ${using.length === 1 ? 'ritual uses' : 'rituals use'} it; they go back to ${filterName(f.base, labelsFor(ctx.org))}.` : 'No ritual uses it.' }))) return;
    try { await deleteRitualFilter(f.id); await ctx.reload(); toast('Filter deleted.'); onSaved(false); }
    catch (e) { toast(e.message); }
  }
  return (
    <Modal title={f.id ? 'Edit filter' : 'New filter'} onClose={onClose}
      footer={<>
        {f.id && <button className="btn ghost small danger" style={{ marginRight: 'auto' }} onClick={drop}>Delete</button>}
        {f.id && <button className="btn ghost" onClick={() => save({ archived: !f.archived })} disabled={busy}>{f.archived ? 'Restore' : 'Archive'}</button>}
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={() => save()} disabled={busy}>Save filter</button>
      </>}>
      <label className="fl" htmlFor="flt-name">Name</label>
      <input id="flt-name" type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="High-priority blockers" />
      <label className="fl" htmlFor="flt-purpose">What it's for, optional</label>
      <input id="flt-purpose" type="text" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />
      <label className="fl">Starts from</label>
      <div className="filtertiles">
        {FILTER_BASES.map((k) => (
          <button key={k} type="button" className="ftile" aria-pressed={f.base === k} title={filterAbout(k, labelsFor(ctx.org))} onClick={() => setF({ ...f, base: k })}>{filterName(k, labelsFor(ctx.org))}</button>
        ))}
      </div>
      <FilterSettings ctx={ctx} filter={f.base} st={f.settings} setting={setting} labels={labelsFor(ctx.org)} />
      {EXECUTE_LIST.has(f.base) && (
        <>
          <label className="fl" htmlFor="flt-q">Only rows that mention, optional</label>
          <input id="flt-q" type="text" value={f.settings.view?.q ?? ''} onChange={(e) => setting('view', { ...(f.settings.view ?? {}), q: e.target.value })} />
          <p className="meta">"Save as ritual" on an Execute list saves the whole view: search, dropdown filters and sort.</p>
        </>
      )}
      {using.length > 0 && <p className="meta">Used by {using.map((r) => r.name).join(', ')}. Saving changes it for each.</p>}
    </Modal>
  );
}
const EXECUTE_LIST = new Set(['measures', 'rocks', 'issues', 'commitments', 'headlines']);

const linesOf = (text) => String(text ?? '').split('\n');

/** The few settings each filter keeps on its ritual. Each one changes what the ritual shows when it runs. */
function FilterSettings({ ctx, filter, st, setting, labels }) {
  const room = (
    <select className="field inline" value={st.owners ?? (st.owners_in_room ? 'room' : 'all')} onChange={(e) => setting('owners', e.target.value)} aria-label="Whose rows, in a session with people invited">
      <option value="all">Everyone's</option><option value="invited">Owners invited</option><option value="room">Owners in the room</option>
    </select>
  );
  const themes = (ctx?.strategy?.themes ?? []).filter((t) => t.active || t.id === st.theme_id);
  const theme = themes.length > 0 && (
    <select className="field inline" value={st.theme_id ?? ''} onChange={(e) => setting('theme_id', e.target.value || null)} aria-label={labels.theme.one}>
      <option value="">Every {labels.theme.one.toLowerCase()}</option>
      {themes.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
    </select>
  );
  const prompts = (
    <>
      <label className="fl" htmlFor="rit-ask">Questions to work through, one a line, optional</label>
      <textarea id="rit-ask" rows={3} value={(st.prompts ?? []).join('\n')} onChange={(e) => setting('prompts', linesOf(e.target.value))} />
    </>
  );
  if (filter === 'discussion') {
    return (
      <>
        {prompts}
        <div className="tagrow"><CheckOption on={st.items === 'same_people'} set={(v) => setting('items', v ? 'same_people' : null)}>In a one-to-one, list the open {labels.commitment.many.toLowerCase()} between you from before</CheckOption></div>
      </>
    );
  }
  if (filter === 'strategy') return <div className="tagrow"><CheckOption on={!!st.plan_ahead} set={(v) => setting('plan_ahead', v)}>Plan next quarter: its {labels.rock.many.toLowerCase()} and {labels.measure.many.toLowerCase()} show under the strategy</CheckOption></div>;
  if (['rocks', 'measures', 'status_request'].includes(filter)) {
    const col = filter === 'rocks' ? 'by_theme' : 'all_themes';
    return (
      <>
        <div className="tagrow">{room}{filter !== 'status_request' && theme}</div>
        {filter !== 'status_request' && (
          <div className="tagrow">
            {filter === 'rocks' && <CheckOption on={st.open_only !== false} set={(v) => setting('open_only', v)}>Open {labels.rock.many.toLowerCase()} only</CheckOption>}
            <CheckOption on={!!st[col]} set={(v) => setting(col, v)}>Show the {labels.theme.one.toLowerCase()} column</CheckOption>
            <CheckOption on={!!st.plan_ahead} set={(v) => setting('plan_ahead', v)}>Start on next quarter</CheckOption>
          </div>
        )}
        {filter === 'rocks' && prompts}
      </>
    );
  }
  if (filter === 'commitments') {
    return (
      <>
        <div className="tagrow">
          <select className="field inline" value={st.from === 'sessions' ? 'sessions' : st.due ?? 'since_last'} aria-label={`Which ${labels.commitment.many.toLowerCase()}`}
            onChange={(e) => { const v = e.target.value; setting('from', v === 'sessions' ? v : null); setting('due', v === 'sessions' ? 'open' : v); }}>
            <option value="since_last">Due since the last session</option><option value="today">Due today or overdue</option><option value="open">Every open one</option>
            <option value="sessions">Made in these sessions</option>
          </select>
          {st.from !== 'sessions' && room}
        </div>
        {prompts}
      </>
    );
  }
  if (filter === 'issues') {
    const all = ['blocker', 'idea', 'insight'];
    const types = [st.type ?? []].flat().filter(Boolean);
    const flip = (t, on) => { const next = all.filter((x) => (x === t ? on : (types.length ? types : all).includes(x))); setting('type', next.length === all.length ? [] : next.length ? next : types); };
    return (
      <>
        <div className="tagrow">
          {all.map((t) => <CheckOption key={t} on={!types.length || types.includes(t)} set={(v) => flip(t, v)}>{ISSUE_TYPE[t]}s</CheckOption>)}
        </div>
        <div className="tagrow">
          <select className="field inline" value={st.pick === 'today' ? 'today' : 'all'} onChange={(e) => setting('pick', e.target.value)} aria-label="What it starts with">
            <option value="today">Starts with what's picked today</option><option value="all">Starts with every open one</option>
          </select>
          <label className="meta">Time for <input type="number" min="1" max="20" className="field inline" style={{ width: 64 }} value={st.limit ?? ''} placeholder="3" onChange={(e) => setting('limit', e.target.value ? Number(e.target.value) : null)} aria-label="How many there is time for" /></label>
          <select className="field inline" value={st.high_first === false ? 'old' : 'high'} onChange={(e) => setting('high_first', e.target.value === 'high')} aria-label="Order">
            <option value="high">High priority first</option><option value="old">Oldest first</option>
          </select>
        </div>
        <div className="tagrow">{room}{theme}
          <CheckOption on={st.raised === 'today'} set={(v) => setting('raised', v ? 'today' : null)}>Only ones raised today</CheckOption>
          <CheckOption on={!!st.from_councils} set={(v) => setting('from_councils', v || null)}>Show what the Team Councils sent up, above the list</CheckOption>
        </div>
      </>
    );
  }
  if (filter === 'wrap_up') {
    return (
      <>
        <label className="fl" htmlFor="rit-tell">Who usually needs to hear, optional</label>
        <input id="rit-tell" type="text" value={st.tell ?? ''} onChange={(e) => setting('tell', e.target.value)} placeholder="The name of a team, a rhythm or a system" />
      </>
    );
  }
  if (filter === 'check_in') {
    return (
      <>
        <label className="fl" htmlFor="rit-prompts">Prompts, one a line</label>
        <textarea id="rit-prompts" rows={3} value={(st.prompts ?? ['Yesterday', 'Today', 'Blocked']).join('\n')} onChange={(e) => setting('prompts', linesOf(e.target.value))} />
      </>
    );
  }
  if (filter === 'rsvp') {
    return (
      <>
        <label className="fl" htmlFor="rit-links">Links, one a line: label | address</label>
        <textarea id="rit-links" rows={3} value={(st.links ?? []).map((l) => `${l.label} | ${l.url}`).join('\n')}
          onChange={(e) => setting('links', linesOf(e.target.value).map((x) => { const [label, url] = x.split('|').map((y) => (y ?? '').trim()); return { label, url: url ?? '' }; }).filter((l) => l.label || l.url))}
          placeholder="RSVP on MyVistage | https://…" />
      </>
    );
  }
  return null;
}

/**
 * Which behaviors a ritual or system can be recorded against: the ones it is
 * connected to. The practice session applies to every behavior.
 */
export function connectedBehaviors(behaviors, { ritual, system }) {
  const active = behaviors.filter((b) => !b.archived);
  if (ritual) return ritual.applies_to_all ? active : active.filter((b) => b.rituals.some((r) => r.id === ritual.id));
  if (system) return active.filter((b) => b.placements.some((p) => p.systemId === system.id));
  return [];
}

/**
 * Under every ritual being run: add an issue, commitment, decision or award
 * from it, open its notes, or ask Miles. Items save as soon as they're added
 * and are tied to the run when it's saved.
 */
export function CaptureBar({ ctx, ritual, added, onAdded, onNotes, notesOpen, pair = null }) {
  const labels = labelsFor(ctx.org);
  const [open, setOpen] = useState(null);
  const toast = useToast();
  const mine = added.filter((x) => x.ritualId === (ritual?.id ?? null));
  const behaviorIds = ritual && !ritual.applies_to_all
    ? ctx.behaviors.filter((b) => (b.rituals ?? []).some((x) => x.id === ritual.id)).map((b) => b.id)
    : [ctx.org.weekly_behavior_id].filter(Boolean);
  return (
    <div className="capturebar">
      <div className="caprow">
        <span className="meta">Add from this block:</span>
        {['issue', 'decision', 'commitment'].filter((k) => keepsKind(ctx.org, k)).map((k) => (
          <button key={k} type="button" className="capadd" onClick={() => setOpen({ kind: k })}>+ {labels[k].one}</button>
        ))}
        <button type="button" className="capadd" onClick={() => setOpen({ kind: 'award' })}>+ Award</button>
        <button type="button" className="capadd" aria-pressed={!!notesOpen} onClick={onNotes}>Notes</button>
        {ctx.openMiles && (
          <button type="button" className="capadd miles" onClick={() => ctx.openMiles()}>
            <img className="milesmark" src="/miles.webp" alt="" /> Ask Miles
          </button>
        )}
      </div>
      {mine.length > 0 && (
        <ul className="plainlist capadded">
          {mine.map((x) => <li key={x.id}><span className={`kindtag k-${x.kind}`}>{x.kind === 'award' ? 'Award' : labels[x.kind].one}</span> {x.title}</li>)}
        </ul>
      )}
      {open && open.kind !== 'award' && (
        <ItemDialog ctx={ctx} item={null} seed={{ kind: open.kind, level: pair ? 'person' : 'org', ...(pair ? { requested_by: pair } : {}), behavior_ids: behaviorIds, title: '' }}
          strategy={ctx.strategy} items={ctx.items} onClose={() => setOpen(null)}
          onSaved={(saved) => { if (saved?.id) onAdded({ id: saved.id, kind: saved.kind, title: saved.title, ritualId: ritual?.id ?? null }); ctx.refreshItems?.(); }} />
      )}
      {open?.kind === 'award' && (
        <PostForm ctx={ctx} kind="recognition" toast={toast} onClose={() => setOpen(null)}
          onDone={() => { setOpen(null); onAdded({ id: `a${Date.now()}`, kind: 'award', title: 'Recognition posted', ritualId: ritual?.id ?? null }); ctx.refreshActivity(); }} />
      )}
    </div>
  );
}

export const fmtClock = (secs) => { const t = Math.max(0, Math.floor(secs)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

/** Time so far against the suggested minutes; red once it runs over. */
/**
 * The clock for one run: the session's total and each block's time, kept
 * outside React state so a tick redraws only the clock faces, not the run
 * window and whatever lists are open in it.
 */
function makeRunClock(running) {
  const c = { running, total: 0, blocks: {}, current: null, last: Date.now(), subs: new Set() };
  c.tick = () => {
    const now = Date.now(); const d = (now - c.last) / 1000; c.last = now;
    if (!c.running) return;
    c.total += d;
    if (c.current) c.blocks[c.current] = (c.blocks[c.current] ?? 0) + d;
    c.subs.forEach((f) => f());
  };
  c.setRunning = (on) => { c.tick(); c.running = on; c.last = Date.now(); c.subs.forEach((f) => f()); };
  c.setCurrent = (id) => { c.tick(); c.current = id; };
  return c;
}

/** Redraws its caller once a second while the clock runs. */
function useClockTick(clock) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!clock) return undefined;
    const f = () => setN((n) => n + 1);
    clock.subs.add(f);
    return () => clock.subs.delete(f);
  }, [clock]);
}

/** The session's clock face, with Pause. */
function TotalClock({ clock, min, label }) {
  useClockTick(clock);
  return (
    <div className="runclockbar">
      <RunClock secs={clock.total} min={min} label={label} />
      <button type="button" className="btn ghost small" onClick={() => clock.setRunning(!clock.running)}>{clock.running ? 'Pause' : 'Resume'}</button>
    </div>
  );
}

/** One block's clock face, or its suggested minutes before it has run. */
function BlockClock({ clock, id, min, isCurrent }) {
  useClockTick(clock);
  return clock.blocks[id] || isCurrent
    ? <RunClock secs={clock.blocks[id] ?? 0} min={min} small />
    : <span className="meta">{minWords(min)}</span>;
}

function RunClock({ secs, min, label, small = false }) {
  const over = min && secs > min * 60;
  return (
    <span className={`runclock${small ? ' small' : ''}${over ? ' over' : ''}`} title={min ? `Suggested ${min} min` : 'No suggested run time'}>
      {label && <span className="rclabel">{label}</span>}
      <b>{fmtClock(secs)}</b>{min ? <span className="rcof"> of {min}:00</span> : null}
    </span>
  );
}

/**
 * One dialog for running a ritual or a system session. Opened from Cadence, a
 * behavior page, a Details page or Conviction, it behaves the same everywhere.
 *
 * A ritual run shows the practice and records one iteration.
 *
 * A system session (R6) shows every template placed in the system as a list
 * to expand, and the rituals the system can include, each opening its details
 * when ticked. Saving records one iteration of the system, with the behaviors
 * picked from its templates, plus one iteration for each ritual ticked, on the
 * session's date and team. Templates are guidance; which ones were used is
 * not recorded.
 *
 * Nothing is pre-selected: the person recording says which behaviors the
 * session actually covered.
 */
export function RecordIteration(props) {
  const { initial = null, record = false, scheduledFor = null } = props;
  // Run It Here runs on the one session screen (Live mode's), private to you
  // and whoever you invite. Editing a session, or recording one already held
  // (a past date, or Record a past session), uses the form.
  const past = scheduledFor && scheduledFor < todayISO();
  if (!initial && !record && !past) return <RunHere {...props} />;
  return <RecordForm {...props} />;
}

/** Starts Run It Here on the session screen, then gets out of the way. */
function RunHere({ ctx, ritual, system, rhythm = null, scheduledFor = null, teamFor = null, parentSession = null, suggested = null, fromSystem = null, onClose, toast }) {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    goLive(ctx, { system, ritual, rhythm, date: scheduledFor, teamId: teamFor ?? parentSession?.team_id ?? null, here: true, parentId: parentSession?.id ?? null, min: suggested, fromSystem: fromSystem ?? parentSession?.system_category_id ?? null })
      .catch((e) => toast?.(e.message)).finally(() => onClose?.());
  }, []);
  return null;
}

function RecordForm({ ctx, ritual, system, placement, readFor = [], preselect = [], initial = null, suggested = null, parentSession = null, rhythm: rhythmIn = null, scheduledFor = null, teamFor = null, fromSystem = null, onClose, onDone, toast }) {
  const { org, behaviors, myTeamId, term } = ctx;
  const mode = formMode(initial);
  const isSession = !!system;
  // A ritual run that was part of a system session takes its date and team from it.
  const inSession = !!initial?.parent_id;
  const connected = connectedBehaviors(behaviors, { ritual, system });
  // Editing keeps whatever the run already covered, even if a ritual has
  // since been taken off one of them.
  const extra = initial ? behaviors.filter((b) => (initial.behavior_ids ?? []).includes(b.id) && !connected.includes(b)) : [];
  const options = [...connected, ...extra]
    .slice()
    .sort((a, b) => (b.id === org.weekly_behavior_id) - (a.id === org.weekly_behavior_id) || a.number - b.number);
  // This Week pre-selects the behavior of the week, and so does the weekly
  // practice itself, whose filter shows it (and can switch to another).
  const [ids, setIds] = useState(() => initial ? [...(initial.behavior_ids ?? [])]
    : (preselect.length ? preselect : ritual?.applies_to_all ? [org.weekly_behavior_id] : [])
      .filter((id) => options.some((x) => x.id === id)));
  // A run from a team's rhythm credits that team; one from another rhythm, no team; else your team in view.
  const teamId = initial ? (initial.team_id ?? '') : rhythmIn ? (rhythmIn.team_id ?? '') : (teamFor ?? myTeamId ?? '');
  // Any run outside a rhythm (Start a Session, Run It Here) says who was
  // there: the whole org, teams and people, any mix. A rhythm's session has its room.
  const askWhoAny = !!(ritual || system) && !initial?.parent_id && !parentSession && !rhythmIn && !initial?.rhythm_id;
  const membersOf = (tid) => (ctx.teamMembers ?? []).filter((m) => m.team_id === tid && !m.left_on).map((m) => m.user_id);
  const [practiced, setPracticed] = useState(() => {
    if (initial && (initial.practiced_org || initial.practiced_team_ids?.length || initial.practiced_user_ids?.length)) {
      return { org: !!initial.practiced_org, teams: initial.practiced_team_ids ?? [], people: initial.practiced_user_ids ?? [] };
    }
    // A team starts with everyone on it ticked; a run already recorded keeps who it named.
    return teamId ? { org: false, teams: [teamId], people: membersOf(teamId) } : { org: true, teams: [], people: [] };
  });
  const flipWho = (k, id) => setPracticed((p) => ({ ...p, [k]: p[k].includes(id) ? p[k].filter((x) => x !== id) : [...p[k], id] }));
  // Picking a team ticks everyone on it; taking it off takes off those on no other team picked.
  const flipTeam = (tid) => setPracticed((p) => {
    if (!p.teams.includes(tid)) return { ...p, teams: [...p.teams, tid], people: [...new Set([...p.people, ...membersOf(tid)])] };
    const teams = p.teams.filter((x) => x !== tid);
    const keep = new Set(teams.flatMap(membersOf));
    const gone = new Set(membersOf(tid).filter((u) => !keep.has(u)));
    return { ...p, teams, people: p.people.filter((u) => !gone.has(u)) };
  });
  const setTeamPeople = (tid, all) => setPracticed((p) => {
    const ids = membersOf(tid);
    return { ...p, people: all ? [...new Set([...p.people, ...ids])] : p.people.filter((u) => !ids.includes(u)) };
  });
  // Team credit: the one team picked, else none.
  const practicedTeam = practiced.teams.length === 1 ? practiced.teams[0] : null;
  // Run from a rhythm: its attendees, its date and its facilitator come with it.
  const rhythm = rhythmIn ?? (initial?.rhythm_id ? (ctx.rhythms ?? []).find((r) => r.id === initial.rhythm_id) ?? null : null);
  const atSchedule = !initial && scheduledFor && scheduledFor <= new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' }) && rhythm?.starts_at;
  const [when, setWhen] = useState(() => {
    const d = initial ? new Date(initial.held_at) : atSchedule ? new Date(`${scheduledFor}T${String(rhythm.starts_at).slice(0, 5)}`) : new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  });
  const [notes, setNotes] = useState(initial?.notes ?? '');
  // The behavior picked in a Behavior of the week block, per ritual; this week's until changed.
  const [weekPick, setWeekPick] = useState({});
  // Who led it; whoever saves it is the recorder.
  const [runBy, setRunBy] = useState(initial ? (initial.run_by ?? initial.recorded_by ?? '') : (rhythm?.facilitator_id ?? ctx.userId ?? ''));
  // Who was invited and who was in the room: a rhythm's session has its people
  // (its team's, or the ones it names); a run started from a team has the team's.
  const teamRoster = !rhythm && !inSession && !parentSession && (teamFor || initial?.team_id) ? (teamFor || initial.team_id) : null;
  const rosterIds = system && rhythm ? (rhythm.audience === 'team' && rhythm.team_id ? membersOf(rhythm.team_id) : (rhythm.people ?? []).map((p) => p.user_id))
    : teamRoster ? membersOf(teamRoster) : [];
  const withPeople = rosterIds.length > 0;
  const rosterName = rhythm?.name ?? (ctx.teams ?? []).find((t) => t.id === teamRoster)?.name ?? '';
  const [room, setRoom] = useState(() => Object.fromEntries(rosterIds.map((u) => [u, !initial || !teamRoster || !(initial.practiced_user_ids ?? []).length || initial.practiced_user_ids.includes(u) ? 'present' : 'absent'])));
  const [roomTouched, setRoomTouched] = useState(false);
  useEffect(() => {
    if (!withPeople) return;
    // A new session: anyone who declined that date starts as absent, told us.
    if (!initial) {
      if (scheduledFor && rhythm) listRhythmAttendance(rhythm.id, []).then(({ rsvps }) => {
        const no = rsvps.filter((x) => x.on_date === scheduledFor && x.response === 'declined').map((x) => x.user_id);
        if (no.length) setRoom((m) => Object.fromEntries(Object.entries(m).map(([u, st]) => [u, no.includes(u) ? 'absent_notice' : st])));
      }).catch(() => {});
      return;
    }
    listSessionPeople(initial.id).then((rows) => { if (rows.length) setRoom(Object.fromEntries(rows.map((x) => [x.user_id, x.status]))); }).catch(() => {});
  }, []);
  // From a team, Who's here says who was there: the team, and those in the room.
  const askWho = askWhoAny && !teamRoster;
  const inRoomIds = Object.entries(room).filter(([, st]) => IN_ROOM.includes(st)).map(([u]) => u);
  const who = teamRoster ? { org: false, teams: [teamRoster], people: inRoomIds } : practiced;
  const people = withPeople
    ? { invited: Object.keys(room), room: Object.entries(room).filter(([, st]) => IN_ROOM.includes(st)).map(([u]) => u) }
    : null;
  const runByName = () => (ctx.people ?? []).find((p) => p.user_id === runBy)?.display_name ?? (runBy === ctx.userId ? org.displayName : null);
  const [files, setFiles] = useState([]);
  const [removeIds, setRemoveIds] = useState([]);
  const [busy, setBusy] = useState(false);

  // A session's guidance: every template placed in the system, each with its
  // behavior. The one it was opened from starts open.
  const templates = isSession
    ? behaviors.flatMap((b) => (b.placements ?? []).filter((p) => p.systemId === system.id).map((p) => ({ p, b })))
      .sort((x, y) => x.b.number - y.b.number)
    : [];
  const [openTpl, setOpenTpl] = useState(() => new Set(placement ? [placement.id] : []));

  // The system's agenda (R9). The rituals in the session are offered in
  // order; the weekly practice goes with every system even when it isn't on it.
  const agenda = isSession ? agendaOf(ctx, system.id).filter((x) => !x.ritual.archived) : [];
  const inMeeting = agenda.filter((x) => x.part === 'meeting');
  const practiceRitual = ctx.rituals.find((r) => r.applies_to_all);
  const offered = isSession
    ? [...inMeeting.map((x) => x.ritual), ...(practiceRitual && !inMeeting.some((x) => x.ritual.id === practiceRitual.id) ? [practiceRitual] : [])]
      .filter((r, i, a) => a.findIndex((y) => y.id === r.id) === i)
    : [];
  // What was typed into a filter (check-in answers, wrap-up), saved with the run.
  const [filterNotes, setFilterNotes] = useState('');
  const [ritNotes, setRitNotes] = useState({});
  const [blockNotes, setBlockNotes] = useState({});      // ritual id -> formatted notes typed in its block
  const [notesFor, setNotesFor] = useState({});          // which blocks have Notes open
  const [added, setAdded] = useState([]);                // items added from blocks, tied to the run on save
  const addItem = (x) => setAdded((a) => [...a, x]);
  // While this run is open, what Miles adds belongs to it: tied now when editing a saved run, at save otherwise.
  useEffect(() => setActiveSession(initial ? { id: initial.id } : { onItem: addItem }), []);
  // A Rating and recap block's rating, saved for this run once it's recorded.
  const [rating, setRating] = useState(null);
  const [showTpl, setShowTpl] = useState(!!placement);
  const included = initial && isSession
    ? [...(ctx.activity?.iterations ?? []), ...(ctx.drafts?.iterations ?? [])].filter((k) => k.parent_id === initial.id)
    : [];
  const [ritIds, setRitIds] = useState(() => [...new Set(included.map((k) => k.ritual_id))]);
  const [openRit, setOpenRit] = useState(() => new Set());

  // Run time (R9.4): a clock for the whole run, and in a session one for each
  // ritual while it's the one open. Each ritual's suggested minutes come with it.
  // The form records or edits a session; running one happens on the session screen.
  const live = false;
  const [clock] = useState(() => makeRunClock(live));
  const [current, setCurrentState] = useState(null);
  const setCurrent = (id) => { clock.setCurrent(id); setCurrentState(id); };
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(clock.tick, 1000);
    return () => clearInterval(t);
  }, [clock, live]);
  const slotMin = Object.fromEntries(agenda.filter((x) => x.part === 'meeting').map((x) => [x.ritual.id, x.min]));
  const minOf = (r) => slotMin[r.id] ?? r.minutes ?? null;
  const planned = isSession ? offered.filter((r) => !r.applies_to_all || inMeeting.some((x) => x.ritual.id === r.id)).reduce((a, r) => a + (minOf(r) ?? 0), 0)
    : (suggested ?? ritual?.minutes ?? null);
  const openBlock = (r) => {
    const isOpen = openRit.has(r.id);
    flip(openRit, setOpenRit, r.id);
    if (isOpen) { if (clock.current === r.id) setCurrent(null); return; }
    setCurrent(r.id);
    if (!ritIds.includes(r.id)) setRitIds((ids2) => [...ids2, r.id]);
  };

  // Opening the practice or the template is the reading step of fluency.
  useEffect(() => {
    if (initial) return;
    Promise.all(readFor.map((id) => markFluency(org.id, id, 'template').catch(() => {})))
      .then(() => ctx.refreshActivity());
  }, []);

  const toggle = (id) => setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const flip = (set, setter, id) => { const next = new Set(set); next.has(id) ? next.delete(id) : next.add(id); setter(next); };
  // Ticking a ritual only ticks it; Details opens and closes its practice.
  const toggleRit = (id) => setRitIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  // What an included ritual credits: the behavior of the week for the weekly
  // practice, otherwise the behaviors the ritual carries.
  const creditFor = (r) => r.applies_to_all
    ? (weekPick[r.id] ?? [org.weekly_behavior_id]).filter(Boolean)
    : behaviors.filter((b) => (b.rituals ?? []).some((x) => x.id === r.id)).map((b) => b.id);
  const wantedRituals = () => ritIds
    .map((id) => offered.find((r) => r.id === id) ?? ctx.rituals.find((r) => r.id === id))
    .filter(Boolean)
    .map((r) => ({ ritualId: r.id, behaviorIds: creditFor(r), runSeconds: clock.blocks[r.id] ? Math.round(clock.blocks[r.id]) : null }));

  const name = ritual?.name ?? system?.name;
  const script = ritual ? ritual.practice : null;
  const typed = () => [
    filterNotes.trim(),
    ...offered.filter((r) => ritIds.includes(r.id) && ((ritNotes[r.id] ?? '').trim() || (blockNotes[r.id] ?? '').trim()))
      .map((r) => [`**${r.name}**`, (ritNotes[r.id] ?? '').trim(), (blockNotes[r.id] ?? '').trim()].filter(Boolean).join('\n\n')),
    notes.trim()
  ].filter(Boolean).join('\n\n');
  // Items added during the run point back to it once it's saved.
  const tieItems = async (iterationId) => {
    for (const x of added.filter((y) => y.kind !== 'award')) {
      try { await linkItem(x.id, { source_iteration_id: iterationId, ...(x.ritualId ? { source_ritual_id: x.ritualId } : {}) }); } catch { /* the item stays; only the link is missing */ }
    }
    if (added.some((y) => y.kind !== 'award')) ctx.refreshItems?.();
  };

  async function save(asDraft) {
    // A session can name no behaviors; a ritual run says which it covered,
    // unless the ritual carries none (a seeded invite or RSVP).
    if (!isSession && options.length && !ids.length) return toast(`Pick the ${term.many} this run covered.`);
    if (askWho && !practiced.org && !practiced.teams.length && !practiced.people.length) return toast('Say who was there: the org, a team or people.');
    setBusy(true);
    try {
      if (initial) {
        await updateIteration(initial.id, {
          behaviorIds: ids,
          // An included ritual's date and team are its session's; the database keeps them in step.
          teamId: teamRoster ? teamRoster : askWho ? practicedTeam : undefined,
          practiced: askWhoAny ? who : undefined,
          heldAt: inSession ? undefined : new Date(when).toISOString(),
          notes: typed(),
          isDraft: mode === 'published' ? undefined : asDraft, addFiles: files, removeFileIds: removeIds,
          runBy: runBy || null, runByName: runBy ? runByName() : null
        });
        if (isSession) await setSessionRituals(org.id, initial.id, wantedRituals());
        if (withPeople) await setSessionPeople(initial.id, Object.entries(room).map(([user_id, status]) => ({ user_id, status })));
        await tieItems(initial.id);
      } else {
        const id = await recordIteration(org.id, {
          ritualId: ritual?.id ?? null, systemId: system?.id ?? null, teamId: teamRoster ? teamRoster : askWho ? practicedTeam : (teamId || null), practiced: askWhoAny ? who : null,
          behaviorIds: ids, heldAt: new Date(when).toISOString(), notes: typed(), files, isDraft: asDraft,
          runSeconds: null, runBy: runBy || null, runByName: runBy ? runByName() : null,
          parentId: parentSession?.id ?? null,
          rhythmId: rhythm?.id ?? null, scheduledFor: system && rhythm ? scheduledFor : null
        });
        if (withPeople) await setSessionPeople(id, Object.entries(room).map(([user_id, status]) => ({ user_id, status })));
        if (isSession && ritIds.length) await setSessionRituals(org.id, id, wantedRituals());
        await tieItems(id);
        if (rating?.rating && !asDraft) await rateSession(id, rating.rating, rating.comment).catch(() => {});
      }
      const withRituals = isSession && ritIds.length ? `, with ${ritIds.length} ritual${ritIds.length === 1 ? '' : 's'}` : '';
      toast(mode === 'published' ? 'Changes saved.'
        : asDraft ? 'Saved as a draft. Publish it from your top account dropdown.'
          : isSession ? `${name} session published${withRituals}.` : 'Session published.');
      if (!asDraft && mode !== 'published') celebrate();
      await ctx.refreshActivity();
      onDone();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  // Notes, formatted, with files attached to this run (never to the ritual).
  const notesBlock = (
    <div className="notesblock" id="run-notes">
      <label className="fl">{isSession ? 'Session notes' : 'Notes'}</label>
      <RichTextArea value={notes} onChange={setNotes} rows={4} placeholder="What happened, decisions in words, anything to remember" />
      <FileEditor id="runFiles" existing={initial?.attachments ?? []} removeIds={removeIds}
        setRemoveIds={setRemoveIds} files={files} setFiles={setFiles} />
    </div>
  );

  // Cancelling asks first only when it would lose something: notes, answers,
  // ticks, picks, files or items added. The clock alone isn't worth keeping.
  const snap = () => JSON.stringify([ids, notes, when, runBy, practiced, files.length, removeIds, ritIds, filterNotes, ritNotes, blockNotes, roomTouched, rating]);
  const first = useRef(null);
  if (first.current === null) first.current = snap();
  async function cancel() {
    if (busy) return;
    if ((added.length || snap() !== first.current) && !(await confirmAction({
      title: initial ? 'Leave without saving?' : isSession ? 'Discard this session?' : 'Discard this run?',
      body: initial ? 'Changes you made here are not saved.' : `Nothing from it is saved: the clock${isSession ? ', the rituals ticked' : ''} and the notes.${added.length ? ` The ${added.length === 1 ? 'item' : `${added.length} items`} you added stay, without a link to this run.` : ''} Save as draft keeps it instead.`,
      action: 'Discard'
    }))) return;
    onClose();
  }

  const heading = initial
    ? `${mode === 'draft' ? 'Draft' : 'Edit'}: ${name ?? 'session'}`
    : `Record a session: ${name}`;

  return (
    <Modal title={heading} onClose={cancel} asksOnLeave={false} wide
      footer={<FormButtons mode={mode} busy={busy} onCancel={cancel} onSave={save} publishLabel="Publish Session" />}>
      {parentSession && <p className="meta">Part of the {parentSession.system?.name ?? 'system'} session on {fmtDay(parentSession.held_at)}: its date follows that session.</p>}
      {live
        ? <TotalClock clock={clock} min={planned} label={isSession ? 'Session' : 'Run time'} />
        : initial?.run_seconds ? <p className="meta">Ran {fmtClock(initial.run_seconds)}.</p> : null}
      {ritual && (initial
        ? (script ? <div className="practicewhole"><Rich text={script} /></div> : <p className="quiet">No practice written yet.</p>)
        : <RitualScreen ctx={ctx} ritual={inSystem(ctx, ritual, fromSystem ?? parentSession?.system_category_id ?? rhythm?.system_category_id)} parentId={parentSession?.id ?? null} onNotes={setFilterNotes} people={people} added={added} onRate={setRating}
            behaviorIds={ritual.applies_to_all ? ids : null} onBehaviors={ritual.applies_to_all ? setIds : null} />)}
      {ritual && (
        <CaptureBar ctx={ctx} ritual={ritual} added={added} onAdded={addItem} notesOpen
          onNotes={() => document.getElementById('run-notes')?.scrollIntoView({ block: 'center', behavior: 'smooth' })} />
      )}
      {ritual && notesBlock}

      {withPeople && (
        <div className="whoshere">
          <label className="fl">Who's here <span className="meta">· {rosterName}{scheduledFor ? `, ${fmtDay(`${scheduledFor}T12:00:00`)}` : ''}</span></label>
          {Object.keys(room).map((u) => (
            <div key={u} className="whorow">
              <span className="grow whoname"><Avatar person={(ctx.people ?? []).find((p) => p.user_id === u)} name={(ctx.people ?? []).find((p) => p.user_id === u)?.display_name} size={24} /> {(ctx.people ?? []).find((p) => p.user_id === u)?.display_name ?? 'Someone'}</span>
              {[['present', 'Here'], ['late', 'Arrived late'], ['early', 'Left early'], ['absent_notice', 'Absent, told us'], ['absent', 'Absent']].map(([v, t]) => (
                <button key={v} type="button" className="pill small" aria-pressed={room[u] === v} onClick={() => { setRoomTouched(true); setRoom((m) => ({ ...m, [u]: v })); }}>{t}</button>
              ))}
            </div>
          ))}
          <p className="meta">Lists in the session can show the owners invited, or only those in the room.</p>
        </div>
      )}
      {isSession && (
        <>
          {agenda.some((x) => x.part === 'before') && (
            <p className="meta agendanote"><b>Before:</b> {agenda.filter((x) => x.part === 'before').map((x) => x.ritual.name).join(' · ')}. Run, beside each on the system's page, does it.</p>
          )}
          <label className="fl">In the session</label>
          {offered.length ? (
            <>
              <div className="xlist">
                {offered.map((r, i) => {
                  const on = ritIds.includes(r.id);
                  const open = openRit.has(r.id);
                  return (
                    <div key={r.id} className={`xitem${current === r.id ? ' current' : ''}`}>
                      <div className="xrow">
                        <span className="agnum">{i + 1}.</span>
                        <button type="button" className="pill" aria-pressed={on} onClick={() => toggleRit(r.id)}>
                          {on ? '✓ ' : ''}{r.name}
                        </button>
                        <span className="meta">{filterOf(ctx, r).name}</span>
                        {live ? <BlockClock clock={clock} id={r.id} min={minOf(r)} isCurrent={current === r.id} /> : <span className="meta">{minWords(minOf(r))}</span>}
                        <button type="button" className="linkbtn xmore" aria-expanded={open}
                          onClick={() => openBlock(r)}>{open ? 'Close' : clock.blocks[r.id] && current !== r.id ? 'Back to it' : 'Open'}</button>
                      </div>
                      {open && (
                        <div className="xbody">
                          <RitualScreen ctx={ctx} ritual={inSystem(ctx, r, system?.id)} people={people} added={added} onRate={setRating} onNotes={(t) => setRitNotes((m) => ({ ...m, [r.id]: t }))}
                            behaviorIds={weekPick[r.id] ?? null} onBehaviors={(ids) => setWeekPick((m) => ({ ...m, [r.id]: ids }))} />
                          <CaptureBar ctx={ctx} ritual={r} added={added} onAdded={addItem} notesOpen={!!notesFor[r.id]}
                            onNotes={() => setNotesFor((m) => ({ ...m, [r.id]: !m[r.id] }))} />
                          {notesFor[r.id] && (
                            <div className="blocknotes">
                              <RichTextArea value={blockNotes[r.id] ?? ''} onChange={(v) => setBlockNotes((m) => ({ ...m, [r.id]: v }))} rows={4}
                                placeholder={`Notes from ${r.name}`} />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="meta">
                Open a ritual to run it: its clock runs while it's the one open, and the session clock runs throughout. Each one ticked is recorded as its own iteration on this session's date, and
                credits the {term.many} it carries ({term.one} of the week for the weekly practice).
              </p>
            </>
          ) : (
            <p className="quiet">Nothing is on {system.name}'s agenda yet. Edit, on its own page, adds its rituals.</p>
          )}
          {agenda.some((x) => x.part === 'after') && (
            <p className="meta agendanote"><b>After:</b> {agenda.filter((x) => x.part === 'after').map((x) => x.ritual.name).join(' · ')}.</p>
          )}

          {templates.length > 0 && (
            <button type="button" className="xlink" aria-expanded={showTpl} onClick={() => setShowTpl(!showTpl)}>
              {showTpl ? '▾' : '▸'} Templates from {term.many} built into it ({templates.length})
            </button>
          )}
          {showTpl && templates.length ? (
            <div className="xlist">
              {templates.map(({ p, b }) => {
                const open = openTpl.has(p.id);
                return (
                  <div key={p.id} className="xitem">
                    <button type="button" className="xhead" aria-expanded={open} onClick={() => flip(openTpl, setOpenTpl, p.id)}>
                      <span className="xcaret">{open ? '▾' : '▸'}</span>
                      <span><N n={b.number} /> {b.title}<span className="meta"> · {p.artifact}</span></span>
                    </button>
                    {open && (
                      <div className="xbody">
                        <p className="meta">{p.owner} / {p.cadence}</p>
                        {p.template ? <div className="practicewhole"><Rich text={p.template} /></div> : <p className="quiet">No template written yet.</p>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      )}

      {isSession && notesBlock}

      <div className="tworow">
        <div>
          <label className="fl" htmlFor="run-when">When it was run</label>
          <input id="run-when" type="datetime-local" value={when} disabled={inSession || !!parentSession} onChange={(e) => setWhen(e.target.value)} />
        </div>
        <div>
          <label className="fl" htmlFor="run-by">Run by</label>
          <PersonPicker ctx={ctx} id="run-by" value={runBy} onChange={setRunBy} noneLabel="Not said" placeholder="Not said" label="Run by" />
        </div>
      </div>
      {askWho && (
        <>
          <label className="fl">Who was there</label>
          <div className="tagrow">
            <button type="button" className="pill" aria-pressed={practiced.org} onClick={() => setPracticed((p) => ({ ...p, org: !p.org }))}>{org.name ?? 'Whole org'}</button>
            {(ctx.teams ?? []).map((t) => (
              <button key={t.id} type="button" className="pill" aria-pressed={practiced.teams.includes(t.id)} onClick={() => flipTeam(t.id)}>{t.name}</button>
            ))}
          </div>
          {/* Each team picked shows everyone on it; pick the ones who were there. */}
          {practiced.teams.map((tid) => {
            const team = (ctx.teams ?? []).find((t) => t.id === tid);
            const members = (ctx.teamMembers ?? []).filter((m) => m.team_id === tid && !m.left_on)
              .map((m) => (ctx.people ?? []).find((p) => p.user_id === m.user_id)).filter(Boolean);
            if (!team || !members.length) return null;
            return (
              <div key={tid} className="whoteam">
                <span className="meta">{team.name}:</span>
                <button type="button" className="linkbtn2" disabled={members.every((p) => practiced.people.includes(p.user_id))} onClick={() => setTeamPeople(tid, true)}>All</button>
                <button type="button" className="linkbtn2" disabled={!members.some((p) => practiced.people.includes(p.user_id))} onClick={() => setTeamPeople(tid, false)}>None</button>
                {members.map((p) => (
                  <button key={p.user_id} type="button" className="whochip" aria-pressed={practiced.people.includes(p.user_id)}
                    onClick={() => flipWho('people', p.user_id)} title={practiced.people.includes(p.user_id) ? 'There. Click to take off.' : 'Click if they were there'}>
                    <Avatar person={p} name={p.display_name} size={26} /><span>{p.display_name}</span>
                  </button>
                ))}
              </div>
            );
          })}
          <div className="tagrow" style={{ marginTop: 6 }}>
            {practiced.people.filter((u) => !practiced.teams.some((tid) => (ctx.teamMembers ?? []).some((m) => m.team_id === tid && m.user_id === u && !m.left_on))).map((u) => {
              const p = (ctx.people ?? []).find((x) => x.user_id === u);
              return (
                <button key={u} type="button" className="whochip" aria-pressed="true" title="Remove" onClick={() => flipWho('people', u)}>
                  <Avatar person={p} name={p?.display_name} size={26} /><span>{p?.display_name ?? 'Someone'} ×</span>
                </button>
              );
            })}
            <PersonPicker ctx={ctx} exclude={practiced.people} onPick={(p) => flipWho('people', p.user_id)} placeholder="+ Person: find someone…" label="Add a person who practiced" />
          </div>
          <p className="meta">Pick the teams, then the people on them who were there, or add anyone else. A team picked here gets the credit on its badges; the whole org counts for every team.</p>
        </>
      )}
      <p className="meta" style={{ marginTop: 6 }}>
        {inSession
          ? `Part of the ${initial.parentSystem?.name ?? 'system'} session: its date follows that session.`
          : `Recorded by ${initial ? initial.recorded_by_name : org.displayName}.`}
      </p>

      <label className="fl">{isSession ? `${term.Many} that were strong in this session` : `${term.Many} this run covered`}</label>
      {isSession && <p className="meta" style={{ marginTop: 0 }}>Optional. Pick any that stood out; none is fine.</p>}
      {options.length ? (
        <div className="tagrow">
          {options.map((b) => (
            <button key={b.id} className="pill" aria-pressed={ids.includes(b.id)} onClick={() => toggle(b.id)}>
              <N n={b.number} /> {b.title}{b.id === org.weekly_behavior_id ? ' (this week)' : ''}
            </button>
          ))}
        </div>
      ) : (
        <div className="empty">
          {ritual ? `This ritual is not connected to any ${term.one} yet.` : `This system is not applied to any ${term.one} yet.`}
        </div>
      )}

    </Modal>
  );
}

