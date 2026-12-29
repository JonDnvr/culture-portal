import Section from '../components/Section.jsx';
import Checkup from '../components/Checkup.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/icons.jsx';
import { saveRhythm, updateRhythm, deleteRhythm, listRhythmAttendance, setSessionPerson, setRsvp, sendRhythmEmail, listRhythmSends, listAsyncEmails,
  getNotesAddress, listScribeImports, listRhythmAnswers, parseRhythm, setCapture, listMembers } from '../lib/api.js';
import { rhythmFromIcs } from '../lib/ics.js';
import { CaptureDraft } from '../components/Capture.jsx';
import { canCapture } from '../../supabase/functions/_shared/capture.js';
import { setOnScreen } from '../lib/sessionScope.js';
import { Modal, Tag, useToast, confirmDelete, Emailed, Empty, Switch, ItemHead, MoreMenu, RunMenu, copyLink } from '../components/ui.jsx';
import { clickOpen, ListSocial } from '../components/ListSocial.jsx';
import { AskButton } from '../components/DecideAsync.jsx';
import { AddToCalendar } from '../components/CalendarLink.jsx';
import { PracticeChanges } from '../components/BehaviorThread.jsx';
import { PracticeFrame, SideBox, TiedBox } from '../components/RecordShell.jsx';
import { Metronome, WeekMarks } from '../components/badges.jsx';
import Recipients, { splitAddresses } from '../components/Recipients.jsx';
import { RichTextArea } from '../components/RichText.jsx';
import PersonPicker from '../components/PersonPicker.jsx';
import { ItemList, labelsFor, personName } from '../components/items.jsx';
import { isOpen, keepsKind } from '../lib/itemCore.js';
import { agendaOf, isOneToOne, isOwnTime, canStart, launchHeld, PART_NAME } from '../lib/agenda.js';
import LaunchNote from '../components/LaunchNote.jsx';
import { keptBetween } from '../../supabase/functions/_shared/oneToOne.js';
import { filterOf } from '../components/FilterView.jsx';
import { useRecent, ListBar } from '../components/listTools.jsx';
import { REPEATS, WEEKDAYS, WEEK_OF_MONTH, occurrences, nextOccurrence, scheduleWords, clockRange, heldOf, todayISO, addDays, sessionDay, ATTEND, IN_ROOM } from '../lib/rhythm.js';
import { fmtDay, fmtDayTime, fmtClock } from '../lib/dates.js';
import OpenItem from '../components/OpenItem.jsx';
import { goLive as startLiveSession, AsyncStart } from '../components/startSession.jsx';
import { RecordIteration } from '../components/lazy.jsx';

const VIS = [['org', 'Everyone in the org'], ['private', 'Its people, admins and the champion'], ['attendees_only', 'Its people only']];
const FOR = [['team', 'A team'], ['people', 'Chosen people'], ['org', 'The whole org']];
const fmtDate = fmtDay;
const time = (r) => (r.starts_at ? ` · ${clockRange(r.starts_at, r.ends_at)}` : '');

/** Days before or after, as words. Null on an invite means "when the rhythm is saved". */
/** When a Before or After ritual goes out: whole days; Before 1 or more, After 0 (when the session is saved) or more. */
function whenWords(min, part) {
  const days = min == null ? null : Math.round(Math.abs(min) / 1440);
  if (part === 'before') return days == null ? 'By hand' : `${Math.max(1, days)} day${Math.max(1, days) === 1 ? '' : 's'} before`;
  if (part === 'after') return days ? `${days} day${days === 1 ? '' : 's'} after` : 'When the session is saved';
  return '';
}
const dayOffset = (min, part) => (min == null ? (part === 'after' ? 0 : null) : (part === 'before' ? -Math.max(1, Math.round(Math.abs(min) / 1440)) : Math.round(Math.abs(min) / 1440)));

const people = (ctx) => [...(ctx.people ?? [])].filter((p) => p.user_id && p.in_org !== false)
  .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name)));

const canRunRhythm = (ctx, r) => ctx.canEdit || (ctx.canLead && (r.created_by === ctx.userId || r.facilitator_id === ctx.userId));
const sessionsOf = (ctx, r) => (ctx.activity?.iterations ?? []).filter((it) => it.rhythm_id === r.id && !it.parent_id && it.system_category_id);

/** The Rhythms tab: every rhythm you can see, with search and filters, and one opened as its own page. */
/** A rhythm as its own page (R10.10), at /record/rhythm/<id>. */
export function RhythmRecord({ ctx, id }) {
  const r = (ctx.rhythms ?? []).find((x) => x.id === id);
  if (!r) return <div className="empty">{ctx.rhythms ? 'That rhythm is no longer here.' : 'Loading…'}</div>;
  return <RhythmPage ctx={ctx} r={r} backLabel={ctx.backLabel} onBack={ctx.back} />;
}

export default function Rhythms({ ctx, only, onShowAll, backLabel = 'Back to all rhythms' }) {
  const rhythms = ctx.rhythms ?? [];
  const [openId, setOpenId] = useState(only?.rhythmId ?? null);
  const [modal, setModal] = useState(null);
  const toast = useToast();
  const opened = rhythms.find((r) => r.id === openId);
  if (opened) return <RhythmPage ctx={ctx} r={opened} backLabel={backLabel} autoRun={only?.run ?? null} onBack={() => { setOpenId(null); onShowAll?.(); window.scrollTo(0, 0); }} />;
  return (
    <section>
      <RhythmList ctx={ctx} rhythms={rhythms} onOpen={(id) => ctx.openRecord('rhythm', id)}
        add={ctx.canLead && <button type="button" className="capadd" onClick={() => setModal({ kind: 'new' })}>+ Rhythm</button>}
        empty="No rhythms yet. A rhythm runs a system on a schedule, with the same people each time." />
      {modal?.kind === 'new' && <RhythmForm ctx={ctx} toast={toast} onClose={() => setModal(null)} onDone={(id) => { setModal(null); ctx.reload(); if (id) setOpenId(id); }} />}
    </section>
  );
}

const ANY = 'any';
const forWords = (ctx, r) => (r.audience === 'org' ? 'The whole org'
  : r.audience === 'team' ? (ctx.teams.find((t) => t.id === r.team_id)?.name ?? 'A team') : 'Chosen people');

/**
 * Rhythms as cards, with search and filters above. On a team's page the list
 * is already that team's, so it drops the who-it's-for and team filters.
 */
export function RhythmList({ ctx, rhythms, teamId = null, onOpen, add = null, empty = 'No rhythms.' }) {
  const [q, setQ] = useState('');
  const [aud, setAud] = useState(ANY);
  const [team, setTeam] = useState(ANY);
  const [sysId, setSysId] = useState(ANY);
  const [mine, setMine] = useState(false);
  const [paused, setPaused] = useState(false);
  const [archived, setArchived] = useState(false);
  const systems = ctx.allSystems ?? ctx.systems;
  const sysOf = (r) => systems.find((s) => s.id === r.system_category_id);
  const usedSystems = systems.filter((s) => rhythms.some((r) => r.system_category_id === s.id));
  const usedTeams = ctx.teams.filter((t) => rhythms.some((r) => r.audience === 'team' && r.team_id === t.id));
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const live = rhythms.filter((r) => archived || !r.archived);
  const shown = live.filter((r) => {
    if (aud !== ANY && r.audience !== aud) return false;
    if (team !== ANY && !(r.audience === 'team' && r.team_id === team)) return false;
    if (sysId !== ANY && r.system_category_id !== sysId) return false;
    if (mine && !(r.people ?? []).some((p) => p.user_id === ctx.userId) && r.facilitator_id !== ctx.userId) return false;
    if (!paused && r.paused_at) return false;
    if (!words.length) return true;
    const hay = [r.name, sysOf(r)?.name, scheduleWords(r), forWords(ctx, r)].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  }).sort((a, b) => a.name.localeCompare(b.name));
  if (!rhythms.length) return <Empty action={add}>{empty}</Empty>;
  return (
    <>
      <ListBar q={q} setQ={setQ} placeholder="Search rhythms"
        picks={[
          ...(teamId ? [] : [{ label: 'For', value: aud, set: setAud, all: ANY, options: FOR }]),
          ...(teamId ? [] : [{ label: 'Team', value: team, set: setTeam, all: ANY, options: usedTeams.map((t) => [t.id, t.name]) }]),
          { label: 'System', value: sysId, set: setSysId, all: ANY, options: usedSystems.map((s) => [s.id, s.name]) }
        ]}
        shows={[
          { label: "Ones I'm in", on: mine, set: setMine },
          { label: 'Paused', on: paused, set: setPaused },
          { label: 'Archived', on: archived, set: setArchived }
        ]}
        rows add={add} shown={shown.length} total={live.length} />
      {!shown.length && <Empty match onClear={() => { setQ(''); setAud(ANY); setTeam(ANY); setSysId(ANY); setMine(false); setPaused(false); setArchived(false); }} />}
      {shown.map((r) => {
        const next = nextOccurrence(r, undefined, ctx.activity?.iterations ?? []);
        const held = heldOf(r, ctx.activity?.iterations ?? []);
        return (
          <div key={r.id} className="placement sys" {...clickOpen(() => onOpen(r.id))}>
            <div className="ph">
              <button type="button" className="psys linkbtn" onClick={() => onOpen(r.id)}>{r.name}</button>
              {r.paused_at && <Tag type="warn">Paused</Tag>}
              {r.archived && <Tag type="warn">Archived</Tag>}
            </div>
            <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="rhythm" id={r.id} title={r.name} /></div>
            <div className="tagrow">
              <Tag type="system">{sysOf(r)?.name ?? 'A system'}</Tag>
              {!teamId && <Tag type="plain">For {r.audience === 'team' ? forWords(ctx, r) : forWords(ctx, r).toLowerCase()}</Tag>}
              <Tag type="plain">{scheduleWords(r)}</Tag>
              <Tag type="plain">{r.people.length} {r.people.length === 1 ? 'attendee' : 'attendees'}</Tag>
              {next && !r.paused_at && <Tag type="ritual">Next {fmtDate(next)}{time(r)}</Tag>}
            </div>
            <div className="tagrow"><HeldBadge held={held} /></div>
            <div className="btnrow">
              <button className="btn ghost small" onClick={() => onOpen(r.id)}>Open</button>
            </div>
          </div>
        );
      })}
    </>
  );
}


/** One rhythm: its schedule and people, the next session, what its sessions raised, past sessions and attendance. */
function RhythmPage({ ctx, r, onBack, backLabel, autoRun = null }) {
  const [run, setRun] = useState(null);           // { system } or { ritual, min }
  const [editing, setEditing] = useState(false);   // true, or { made }: an adopted change this edit makes
  const [openItem, setOpenItem] = useState(null);
  const [agendaOpen, setAgendaOpen] = useState(false);
  const toast = useToast();
  const labels = labelsFor(ctx.org);
  const sys = (ctx.allSystems ?? ctx.systems).find((s) => s.id === r.system_category_id);
  const agenda = sys ? agendaOf(ctx, sys.id).filter((x) => !x.ritual.archived) : [];
  const lead = (x) => r.leads.find((l) => l.ritual_id === x.ritual.id && l.part === x.part);
  const sessions = sessionsOf(ctx, r).sort((a, b) => String(b.held_at).localeCompare(String(a.held_at)));
  const pastShown = useRecent(ctx, sessions);
  const ids = new Set(sessions.map((s) => s.id));
  const raised = (ctx.items ?? []).filter((i) => ids.has(i.source_iteration_id));
  const next = nextOccurrence(r, undefined, ctx.activity?.iterations ?? []);
  const held = heldOf(r, ctx.activity?.iterations ?? []);
  const canRun = canRunRhythm(ctx, r);
  const today = todayISO();
  const runDate = next ?? today;
  const meetingMin = agenda.filter((x) => x.part === 'meeting').reduce((a, x) => a + (x.min ?? 0), 0);
  // What this rhythm has emailed, and the date each part sends for: Before, the
  // next session; After, the last one held.
  const [sends, setSends] = useState([]);
  const loadSends = () => listRhythmSends(r.id).then(setSends).catch(() => setSends([]));
  useEffect(() => { loadSends(); }, [r.id]);
  const lastDate = sessions[0] ? sessionDay(sessions[0]) : null;
  const dateFor = (part) => (part === 'after' ? lastDate ?? runDate : runDate);
  const [mailing, setMailing] = useState(null);   // { x, onDate }: the Email it dialog for one Before or After ritual
  const [asyncOpen, setAsyncOpen] = useState(false);
  // Miles starts from this rhythm while its page is open.
  useEffect(() => setOnScreen({ rhythm: r.id }), [r.id]);
  // A link from an email ("Answer in the portal") opens that ritual's Run It Here.
  useEffect(() => {
    if (!autoRun) return;
    const x = agenda.find((y) => y.ritual.id === autoRun.ritualId) ?? null;
    const ritual = x?.ritual ?? (ctx.allRituals ?? ctx.rituals).find((y) => y.id === autoRun.ritualId);
    if (ritual) { setAgendaOpen(true); setRun({ ritual, min: x?.min ?? null }); }
  }, []);
  async function pause() {
    try {
      if (r.paused_at) await updateRhythm(r.id, { paused_at: null, pauses: [...(r.pauses ?? []), { from: r.paused_at, to: today }] });
      else await updateRhythm(r.id, { paused_at: today });
      toast(r.paused_at ? 'Resumed.' : 'Paused. Its Held streak waits until you resume.'); ctx.reload();
    } catch (e) { toast(e.message); }
  }
  // RSVP in the portal, into the same table the attendance grid reads (and the RSVP email's buttons write).
  const invitedHere = r.audience === 'org' || (r.people ?? []).some((p) => p.user_id === ctx.userId)
    || (r.audience === 'team' && (ctx.teamMembers ?? []).some((m) => m.team_id === r.team_id && m.user_id === ctx.userId && !m.left_on));
  const [myRsvp, setMyRsvp] = useState(null);
  const [gridKey, setGridKey] = useState(0);
  useEffect(() => {
    if (!next) return;
    listRhythmAttendance(r.id, []).then((d) => setMyRsvp(d.rsvps.find((x) => x.on_date === next && x.user_id === ctx.userId)?.response ?? null)).catch(() => {});
  }, [r.id, next]);
  async function rsvp(response) {
    try {
      const v = myRsvp === response ? null : response;
      await setRsvp(r.id, next, ctx.userId, v); setMyRsvp(v); setGridKey((k) => k + 1);
      toast(v === 'accepted' ? "You're coming. Thanks for saying." : v === 'declined' ? "Thanks for saying. You're marked as absent, told us." : 'Your RSVP is cleared.');
    } catch (e) { toast(e.message); }
  }
  async function archive() {
    try {
      await updateRhythm(r.id, { archived: !r.archived });
      toast(r.archived ? 'Rhythm restored.' : 'Rhythm archived: off Calendar and the lists until Archived is ticked.'); ctx.reload();
    } catch (e) { toast(e.message); }
  }
  async function remove() {
    const how = await confirmDelete({ name: r.name, canArchive: !r.archived, body: 'Its sessions stay in the Calendar, without the rhythm.' });
    if (!how) return;
    if (how === 'archive') { await archive(); return; }
    try { await deleteRhythm(r.id); toast('Rhythm deleted.'); ctx.reload(); onBack(); } catch (e) { toast(e.message); }
  }
  async function goLive() {
    try { await startLiveSession(ctx, { system: sys, rhythm: r, date: next ?? null }); } catch (e) { toast(e.message); }
  }

  // The next session's date and time, always in view; the agenda opens below it.
  const whenLine = r.repeats === 'none' ? 'No schedule: run it when it is needed.'
    : next ? `${new Date(`${next}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}${time(r)}`
      : 'No date ahead on its schedule.';

  const head = (rec, rel) => (
      <ItemHead back={onBack} backLabel={backLabel} marker="Rhythms" title={r.name}
        pills={<>
          <Tag type="system">{sys?.name ?? 'A system'}</Tag>
          {r.paused_at && <Tag type="warn">Paused</Tag>}
          {r.archived && <Tag type="warn">Archived</Tag>}
        </>}
        actions={<>
          {sys && launchHeld(ctx, { system: sys }) && <LaunchNote ctx={ctx} />}
          {sys && canStart(ctx, { system: sys }) && !r.archived && <RunMenu system={sys} live={goLive} here={() => setRun({ system: sys })} async={() => setAsyncOpen(true)} />}
          <AskButton ctx={ctx} rec={rec} reload={rel} />
          {canRun && <button className="btn ghost small" onClick={() => setEditing(true)}><Icon name="pencil" size={14} /> Edit</button>}
          <MoreMenu items={[
            { label: 'Copy link', onClick: () => copyLink(`${window.location.origin}/record/rhythm/${r.id}`) },
            canRun && { label: r.paused_at ? 'Resume' : 'Pause', onClick: pause },
            canRun && { label: r.archived ? 'Restore' : 'Archive', onClick: archive },
            canRun && { label: 'Delete', danger: true, onClick: remove }
          ]} />
        </>} />
  );
  const team = r.audience === 'team' ? (ctx.teams ?? []).find((t) => t.id === r.team_id) : null;
  const details = (
    <>
      <SideBox title="Details" rows={[
        ['Owner', personName(ctx, r.owner_id) || 'Nobody'],
        ['Facilitator', personName(ctx, r.facilitator_id) || 'Nobody'],
        ['For', forWords(ctx, r)],
        ['Repeats', scheduleWords(r)],
        next && !r.paused_at && ['Next', `${fmtDate(next)}${time(r)}`],
        ['Attendees', r.people.length],
        ['Sessions', sessions.length]
      ]} />
      <TiedBox links={[
        sys && { word: 'System', id: sys.id, name: sys.name, open: () => ctx.openRecord('system', sys.id) },
        team && { word: 'Team', id: team.id, name: team.name, open: () => ctx.openTeam?.(team.id) }
      ]} />
    </>
  );
  const desc = (
    <>
      <div className="kvrow">
        <span><b>{scheduleWords(r)}</b></span>
        <span>For <b>{forWords(ctx, r)}</b></span>
        <span>{VIS.find(([v]) => v === r.visibility)?.[1]}</span>
      </div>
      <div className="tagrow"><HeldBadge held={held} />{r.people.map((p) => <Tag key={p.user_id} type="plain">{personName(ctx, p.user_id)}</Tag>)}</div>
    </>
  );

  return (
    <>
      <PracticeFrame ctx={ctx} kind="rhythm" id={r.id} head={head} desc={desc} details={details}
        banner={(rec, rel) => <PracticeChanges rec={rec} reload={rel} onMake={(made) => setEditing({ made })} />}
        after={canRun ? <ScribeNotes ctx={ctx} r={r} sessions={sessions} toast={toast} />
          : canCapture(ctx.org) && isOneToOne((ctx.systems ?? []).find((x) => x.id === r.system_category_id)) && r.people.some((p) => p.user_id === ctx.userId) && <MyCapture ctx={ctx} r={r} toast={toast} />}>

      {() => <>
      {/* One page, no tabs: the next session, what was raised, past sessions, then attendance. */}
      <Section k="rhythm.next" title="Next session">
      <div className="nextsession">
        <div className="nextrow">
          <div>
            <div className="nextwhen">{r.paused_at ? `Paused since ${fmtDate(r.paused_at)}` : whenLine}</div>
            {r.paused_at && next && <div className="meta">On its schedule it would be {fmtDate(next)}{time(r)}. Resume to hold it.</div>}
          </div>
          {next && !r.paused_at && invitedHere && (
            <span className="teamacts rsvpbox">
              <span className="meta">{myRsvp ? (myRsvp === 'accepted' ? "You're coming." : "You can't make it.") : 'Are you coming?'}</span>
              <button className={`btn small${myRsvp === 'accepted' ? '' : ' ghost'}`} onClick={() => rsvp('accepted')}>I'm coming</button>
              <button className={`btn small${myRsvp === 'declined' ? '' : ' ghost'}`} onClick={() => rsvp('declined')}>Can't make it</button>
            </span>
          )}
        </div>
        {next && !r.paused_at && invitedHere && <AddToCalendar ctx={ctx} />}
        {agenda.length > 0 ? (
          <button type="button" className="xlink" aria-expanded={agendaOpen} onClick={() => setAgendaOpen(!agendaOpen)}>
            {agendaOpen ? 'Hide the agenda ▴' : `Show the agenda ▾ · ${agenda.filter((x) => x.part === 'meeting').length} in the session${meetingMin ? `, ${meetingMin} min` : ''}`}
          </button>
        ) : <div className="meta">{sys?.name ?? 'This system'} has nothing on its agenda yet.</div>}
        {agendaOpen && ['before', 'meeting', 'after'].map((part) => {
          const list = agenda.filter((x) => x.part === part);
          if (!list.length) return null;
          const mins = list.reduce((a, x) => a + (x.min ?? 0), 0);
          return (
            <div key={part} className={`agendapart part-${part}`}>
              <div className="partlabel partrow"><span>{PART_NAME[part]}{part === 'meeting' && mins ? ` · ${mins} min` : ''}</span></div>
              <ol className={`agendalist ${part === 'meeting' ? 'numbered' : ''}`}>
                {list.map((x) => {
                  const l = lead(x);
                  return (
                    <li key={x.id}>
                      <button className="xlink strong" onClick={() => ctx.openRecord('ritual', x.ritual.id)}>{x.ritual.name}</button>
                      <Tag type="system">{filterOf(ctx, x.ritual).name}</Tag>
                      {l?.lead_user_id && <span className="meta">led by {personName(ctx, l.lead_user_id)}</span>}
                      <span className="meta agendawhen">{part === 'meeting' ? (x.min ? `${x.min} min` : '') : `${whenWords((l ? l.delay_minutes : x.delay_minutes), part)}${next && dayOffset((l ? l.delay_minutes : x.delay_minutes), part) ? ` · ${fmtDate(addDays(next, dayOffset((l ? l.delay_minutes : x.delay_minutes), part)))}` : ''}`}</span>
                      {part !== 'meeting' && canStart(ctx, { ritual: x.ritual }) && <RunMenu ghost here={() => setRun({ ritual: x.ritual, min: x.min })} />}
                      {part !== 'meeting' && canRun && (() => {
                        const s = sends.find((y) => y.ritual_id === x.ritual.id && y.part === part && y.on_date === dateFor(part));
                        return (
                          <span className="sendrow">
                            {s && <Emailed at={s.sent_at} n={s.recipients} />}
                            <button className="btn ghost small" onClick={() => setMailing({ x, onDate: dateFor(part) })}>Email it</button>
                          </span>
                        );
                      })()}
                    </li>
                  );
                })}
              </ol>
            </div>
          );
        })}
      </div>
      </Section>

      {next && !r.paused_at && <RhythmCheckins ctx={ctx} r={r} onDate={next} agenda={agenda} />}

      {/* New items tie to the last session, so they come up at the next one. */}
      <Section k="rhythm.items" title={`Items raised (${raised.filter(isOpen).length} open)`}
        actions={ctx.canLead || r.people.some((p) => p.user_id === ctx.userId) ? (
          <span className="caprow">
            {['issue', 'decision', 'commitment'].filter((k) => keepsKind(ctx.org, k)).map((k) => (
              <button key={k} type="button" className="capadd" onClick={() => setOpenItem({ seed: {
                kind: k, title: '', behavior_ids: [], source_iteration_id: sessions[0]?.id ?? null,
                ...(isOneToOne((ctx.systems ?? []).find((x) => x.id === r.system_category_id))
                  ? keptBetween({}, ctx.userId, r.people.map((p) => p.user_id))
                  : isOwnTime((ctx.systems ?? []).find((x) => x.id === r.system_category_id)) ? { level: 'private', team_id: null }
                    : { level: r.audience === 'team' && r.team_id ? 'team' : 'org', team_id: r.audience === 'team' ? r.team_id : null })
              } })}>+ {labels[k].one}</button>
            ))}
          </span>
        ) : null}>
      <ItemList ctx={ctx} items={raised} labels={labels} onOpen={setOpenItem} miles empty="Nothing raised in its sessions yet. Add one above, or raise it while a session runs, and it comes up at the next one." />
      </Section>

      <Section k="rhythm.past" title={`Past sessions (${pastShown.shown.length})`} actions={pastShown.box}>
      {(pastShown.shown.length ? (
        <div className="rowlist">
          {pastShown.shown.map((it) => (
            <div key={it.id} className="row sessrow" {...clickOpen(() => ctx.openRecord('iteration', it.id))}>
              <div>
                <div className="t"><button type="button" className="xlink strong" onClick={() => ctx.openRecord('iteration', it.id)}>{fmtDate(it.scheduled_for ?? String(it.held_at).slice(0, 10))}</button></div>
                <div className="s">{it.run_by_name ?? it.recorded_by_name}{it.run_seconds != null ? ` · ran ${fmtClock(it.run_seconds)}` : ''}</div>
              </div>
              <button className="btn ghost small" onClick={() => ctx.openRecord('iteration', it.id)}>Recap</button>
            </div>
          ))}
        </div>
      ) : <div className="empty">{sessions.length ? `None in the last ${pastShown.days} days.` : 'No sessions run yet. Run, at the top, starts the first.'}</div>)}
      </Section>

      <Section k="rhythm.checkup" title="Check-up">
        <Checkup ctx={ctx} sessions={sessions} agenda={agenda} />
      </Section>

      <Section k="rhythm.attendance" title="Attendance">
      <AttendanceGrid key={gridKey} ctx={ctx} r={r} sessions={sessions} canRun={canRun} toast={toast} />
      </Section>
      </>}
      </PracticeFrame>

      {run?.system && (
        <RecordIteration ctx={ctx} system={run.system} rhythm={r} scheduledFor={next ?? null} toast={toast}
          onClose={() => setRun(null)} onDone={() => { setRun(null); ctx.reload(); }} />
      )}
      {asyncOpen && <AsyncStart ctx={ctx} system={sys} rhythm={r} date={next ?? null} onClose={() => setAsyncOpen(false)} />}
      {mailing && <RhythmEmail ctx={ctx} r={r} x={mailing.x} onDate={mailing.onDate} onClose={() => setMailing(null)} onSent={loadSends} />}
      {run?.ritual && (
        <RecordIteration ctx={ctx} ritual={run.ritual} suggested={run.min} rhythm={r} toast={toast}
          readFor={run.ritual.applies_to_all ? [ctx.org.weekly_behavior_id].filter(Boolean) : ctx.behaviors.filter((b) => (b.rituals ?? []).some((x) => x.id === run.ritual.id)).map((b) => b.id)}
          onClose={() => setRun(null)} onDone={() => { setRun(null); ctx.refreshActivity(); }} />
      )}
      {editing && <RhythmForm ctx={ctx} initial={r} toast={toast} onClose={() => setEditing(false)} onDone={async () => { await editing.made?.(); setEditing(false); ctx.reload(); }} />}
      <OpenItem ctx={ctx} open={openItem} onClose={() => setOpenItem(null)} />
    </>
  );
}

/** Check-ins and comments people sent ahead of the next session, by email or the portal, under each ritual. */
function RhythmCheckins({ ctx, r, onDate, agenda }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { listRhythmAnswers(r.id, onDate).then(setRows).catch(() => setRows([])); }, [r.id, onDate]);
  if (!rows?.length) return null;
  const byRitual = [...new Set(rows.map((x) => x.ritual_id))];
  const nameOf = (id) => agenda.find((x) => x.ritual.id === id)?.ritual.name ?? (ctx.allRituals ?? ctx.rituals).find((x) => x.id === id)?.name ?? 'A ritual';
  return (
    <Section k="rhythm.before" title={`Before ${fmtDate(onDate)} (${rows.length})`} actions={<span className="meta">Sent ahead of the session</span>}>
      {byRitual.map((rid) => (
        <div key={rid} className="checkins">
          <div className="fl">{nameOf(rid)}</div>
          {rows.filter((x) => x.ritual_id === rid).map((x) => (
            <div key={x.user_id} className="checkin">
              <div className="meta histline">{personName(ctx, x.user_id)} · {fmtDayTime(x.answered_at)}{x.via === 'email' ? ' · by email' : ''}</div>
              <div className="emailbody">{x.answer}</div>
            </div>
          ))}
        </div>
      ))}
    </Section>
  );
}

/** Where Capture stands in a one-to-one, which needs a yes from both people. */
function captureState(ctx, r) {
  const waiting = r.people.map((p) => p.user_id).filter((u) => !(r.capture_ok ?? []).includes(u));
  if (!waiting.length) return r.capture ? 'Both of you said yes, so it works.' : 'Whoever runs this one-to-one has it off.';
  if (waiting.length === r.people.length) return 'It needs a yes from both of you.';
  return waiting.includes(ctx.userId) ? 'It needs your yes.' : `Waiting for ${waiting.map((u) => personName(ctx, u)).join(' and ')} to say yes.`;
}

/** The other person in a one-to-one: their own yes to Capture, and nothing else. */
function MyCapture({ ctx, r, toast }) {
  const [busy, setBusy] = useState(false);
  const change = async (on) => {
    setBusy(true);
    try { await setCapture(r.id, on); toast(on ? 'You said yes to Capture.' : 'Capture is off.'); await ctx.reload(); } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return (
    <Section k="rhythm.email" title="Email options">
      <div className="byemail"><div className="emailopt">
        <Switch on={(r.capture_ok ?? []).includes(ctx.userId)} set={change} disabled={busy} title="Capture">
          Miles drafts the record from notes, a summary or a transcript, and a person approves it. The raw transcript is deleted after three days. <b>{captureState(ctx, r)}</b>
        </Switch>
      </div></div>
    </Section>
  );
}

/**
 * Email options, below Activity: Capture (with the rhythm's own address for notes,
 * summaries and transcripts), Miles's brief the day before, and drafts waiting. Applying saves the
 * items ticked (as you) and adds the notes to the session's notes.
 */
function ScribeNotes({ ctx, r, sessions, toast }) {
  const [addr, setAddr] = useState(undefined);     // null: the org has replies by email off
  const [drafts, setDrafts] = useState([]);
  const [busy, setBusy] = useState(false);
  const load = () => listScribeImports(r.id).then(setDrafts).catch(() => setDrafts([]));
  useEffect(() => { load(); }, [r.id]);
  const copy = async () => { try { await navigator.clipboard.writeText(addr); toast('Address copied.'); } catch { /* shown anyway */ } };
  const change = async (fn, said) => {
    setBusy(true);
    try { await fn(); toast(said); await ctx.reload(); } catch (e) { toast(e.message); }
    setBusy(false);
  };
  const setBrief = (on) => change(() => updateRhythm(r.id, { brief: on }), on ? "Miles's brief is on." : "Miles's brief is off.");
  // A one-to-one captures only once both people say yes; the switch is your own yes.
  const pact = isOneToOne((ctx.systems ?? []).find((x) => x.id === r.system_category_id));
  const captureOn = canCapture(ctx.org) && !!r.capture && (!pact || (r.capture_ok ?? []).includes(ctx.userId));
  // The address shows while Capture is on (made on first ask).
  useEffect(() => {
    if (!captureOn) return undefined;
    let here = true;
    getNotesAddress(r.id).then((a) => { if (here) setAddr(a ?? null); }).catch((e) => { if (here) toast(e.message); });
    return () => { here = false; };
  }, [r.id, captureOn]);
  const setCaptureTo = (on) => change(() => setCapture(r.id, on),
    !on ? 'Capture is off.' : pact ? 'Capture is on. It works once both of you say yes.' : 'Capture is on. Everyone invited is told.');
  return (
    <Section k="rhythm.email" title={`Email options${canCapture(ctx.org) && drafts.length ? ` (${drafts.length} draft${drafts.length === 1 ? '' : 's'})` : ''}`}>
      <div className="byemail">
        {canCapture(ctx.org) && <div className="emailopt">
          <Switch on={captureOn} set={setCaptureTo} disabled={busy} title="Capture">
            Email session notes, a meeting summary or a transcript to this rhythm's address. Miles drafts the record for you to approve.
            {pact && <> <b>{captureState(ctx, r)}</b></>}
          </Switch>
          {captureOn && addr && <div className="addrrow"><code className="addr">{addr}</code><button type="button" className="xlink" onClick={copy}>Copy</button></div>}
          {captureOn && addr === null && <div className="addrrow meta">No address: replies by email are off for {ctx.org.name}.</div>}
        </div>}
        <div className="emailopt">
          <Switch on={r.brief !== false} set={setBrief} disabled={busy} title="Miles's brief">
            The day before, everyone invited gets what's due{keepsKind(ctx.org, 'issue') ? `, what's at risk and the top ${labelsFor(ctx.org).issue.many.toLowerCase()}` : ''}.
            {!ctx.org.rhythm_emails_enabled && <> <b>Not sending yet: rhythm emails are off for {ctx.org.name}.</b></>}
          </Switch>
        </div>
        {canCapture(ctx.org) && drafts.map((d) => <CaptureDraft key={d.id} ctx={ctx} draft={d} sessionId={d.iteration_id ?? sessions[0]?.id ?? null} rhythm={r} onDone={load} />)}
      </div>
    </Section>
  );
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SESSION_MARKS = ['present', 'late', 'early', 'absent_notice', 'absent', 'invited'];

/**
 * Attendance: each attendee down the side, each session date across, newest at
 * the right. A session run is marked here, late, left early or absent; a date
 * still to come shows RSVPs. Set by hand until Live mode and email set them.
 */
function AttendanceGrid({ ctx, r, sessions, canRun, toast }) {
  const [data, setData] = useState(null);
  const [menu, setMenu] = useState(null);         // { d, u, it, x, y }
  const scroller = useRef(null);
  const today = todayISO();
  const iterIds = sessions.map((it) => it.id).join(',');
  const load = () => listRhythmAttendance(r.id, sessions.map((it) => it.id)).then(setData).catch((e) => { toast(e.message); setData({ people: [], rsvps: [] }); });
  useEffect(() => { load(); }, [r.id, iterIds]);
  useEffect(() => { if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth; }, [data]);

  const byDay = new Map();
  for (const it of [...sessions].sort((a, b) => String(a.held_at).localeCompare(String(b.held_at)))) byDay.set(sessionDay(it), it);
  const dates = useMemo(() => {
    const from = r.starts_on && r.starts_on > addDays(today, -365) ? r.starts_on : addDays(today, -365);
    const set = new Set([...occurrences(r, from, today), ...byDay.keys()]);
    const next = r.paused_at ? null : nextOccurrence(r, addDays(today, 1));
    if (next) { set.add(next); const after = nextOccurrence(r, addDays(next, 1)); if (after && r.repeats !== 'daily' && r.repeats !== 'weekdays') set.add(after); }
    return [...set].sort();
  }, [r, iterIds, today]);

  if (!data) return <p className="meta">Loading attendance…</p>;
  const mark = new Map(data.people.map((x) => [`${x.iteration_id}|${x.user_id}`, x.status]));
  const rsvp = new Map(data.rsvps.map((x) => [`${x.on_date}|${x.user_id}`, x.response]));
  const current = (r.people ?? []).slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map((p) => p.user_id);
  const former = [...new Set(data.people.map((x) => x.user_id))].filter((u) => !current.includes(u))
    .sort((a, b) => personName(ctx, a).localeCompare(personName(ctx, b)));
  const rows = [...current, ...former];

  const cell = (d, u) => {
    const it = byDay.get(d);
    if (it) {
      const st = mark.get(`${it.id}|${u}`);
      if (!st) return 'notinvited';
      if (st === 'invited') return rsvp.get(`${d}|${u}`) ?? 'invited';
      return st;
    }
    const rs = rsvp.get(`${d}|${u}`);
    if (d >= today) return rs ?? (current.includes(u) ? 'norsvp' : 'notinvited');
    return 'notheld';
  };
  const canSet = (d, u) => {
    const it = byDay.get(d);
    if (it) return canRun || ctx.canEdit || it.recorded_by === ctx.userId;
    return d >= today && (canRun || u === ctx.userId);
  };
  const rate = (u) => {
    const marked = dates.map((d) => byDay.get(d) && cell(d, u)).filter((v) => v && !['notinvited', 'invited', 'accepted', 'declined'].includes(v));
    if (!marked.length) return null;
    return Math.round((100 * marked.filter((v) => IN_ROOM.includes(v)).length) / marked.length);
  };

  async function choose(value) {
    const { d, u } = menu;
    const it = byDay.get(d);
    setMenu(null);
    try {
      if (it) await setSessionPerson(it.id, u, value);
      else await setRsvp(r.id, d, u, value);
      await load();
    } catch (e) { toast(e.message); }
  }

  // Year and month header groups.
  const groups = (key) => dates.reduce((a, d) => {
    const k = key(d);
    if (a.length && a[a.length - 1].k === k) a[a.length - 1].n += 1; else a.push({ k, n: 1 });
    return a;
  }, []);
  const years = groups((d) => d.slice(0, 4));
  const months = groups((d) => d.slice(0, 7));
  const legend = ['present', 'late', 'early', 'absent_notice', 'absent', 'invited', 'accepted', 'declined', 'norsvp', 'notinvited', 'notheld'];

  return (
    <div className="attend">
      <div className="attlegend">
        {legend.map((k) => <span key={k}><span className={`att at-${k}`} aria-hidden="true" />{ATTEND[k]}</span>)}
      </div>
      {!dates.length ? <div className="empty">No session dates yet. Attendance fills in as sessions are run.</div> : (
        <div className="attscroll" ref={scroller}>
          <table className="attgrid">
            <thead>
              <tr><th className="attname" />{years.map((g) => <th key={g.k} colSpan={g.n} className="attyear">{g.k}</th>)}<th /></tr>
              <tr><th className="attname" />{months.map((g) => <th key={g.k} colSpan={g.n} className="attmon">{MON[Number(g.k.slice(5)) - 1]}</th>)}<th /></tr>
              <tr>
                <th className="attname">Name</th>
                {dates.map((d) => <th key={d} className={`attday${d === today ? ' today' : ''}${d > today ? ' future' : ''}`} title={fmtDate(d)}>{Number(d.slice(8))}</th>)}
                <th className="attrate" title="Share of marked sessions in the room">In room</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const pct = rate(u);
                return (
                  <tr key={u}>
                    <th className="attname" scope="row">{personName(ctx, u)}{!current.includes(u) && <span className="meta"> · former</span>}</th>
                    {dates.map((d) => {
                      const v = cell(d, u);
                      const can = canSet(d, u);
                      const label = `${personName(ctx, u)}, ${fmtDate(d)}: ${ATTEND[v]}`;
                      return (
                        <td key={d}>
                          {can
                            ? <button type="button" className={`att at-${v}`} title={label} aria-label={label}
                                onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu({ d, u, x: b.left, y: b.bottom }); }} />
                            : <span className={`att at-${v}`} title={label} aria-label={label} role="img" />}
                        </td>
                      );
                    })}
                    <td className="attrate">{pct == null ? '' : `${pct}%`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="meta">Sessions run from this rhythm fill in from Who's here. Click a square to set it by hand: attendance on a session that was run, an RSVP on a date to come. A date that has passed without a session shows as not held.</p>
      {menu && (
        <>
          <div className="attmenuback" onClick={() => setMenu(null)} />
          <div className="attmenu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y + 4, window.innerHeight - 280) }}>
            <div className="meta attmenuhead">{personName(ctx, menu.u)} · {fmtDate(menu.d)}</div>
            {(byDay.get(menu.d)
              ? [...SESSION_MARKS.map((k) => [k, ATTEND[k]]), [null, 'Not invited']]
              : [['accepted', 'RSVP accepted'], ['declined', 'RSVP declined'], [null, 'No RSVP']]
            ).map(([k, t]) => (
              <button key={t} type="button" role="menuitem" className="attopt" onClick={() => choose(k)}>
                <span className={`att at-${k ?? (byDay.get(menu.d) ? 'notinvited' : 'norsvp')}`} aria-hidden="true" />{t}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Systems whose rhythms only their people see. */
const inward = (s) => isOneToOne(s) || isOwnTime(s);
/** What a seeded system already knows about its rhythm: how often, and how long. */
const SYSTEM_DEFAULTS = {
  leadership_team: { repeats: 'weekly', minutes: 90 },
  standup: { repeats: 'weekdays', minutes: 15 },
  pact: { repeats: 'weekly', minutes: 55 },
  leadership_council: { repeats: 'monthly', minutes: 60 },
  team_council: { repeats: 'monthly', minutes: 60 },
  strategy_refresh: { repeats: 'quarterly', minutes: 240 },
  strategy_annual: { repeats: 'yearly', minutes: 480 },
  same_page: { repeats: 'monthly', minutes: 180 },
  light_check_in: { repeats: 'weekly', minutes: 15 },
  thinking_time: { repeats: 'weekly', minutes: 120 },
  // Build your culture's sessions are run once each, when the team is ready.
  culture_gather: { repeats: 'none', minutes: 105 },
  culture_refine: { repeats: 'none', minutes: 110 },
  culture_launch: { repeats: 'none', minutes: 135 }
};
/** A system's usual length: its seed's, or its session rituals' minutes. */
function systemMinutes(ctx, sys) {
  if (!sys) return null;
  const seeded = SYSTEM_DEFAULTS[sys.seeded_from]?.minutes;
  if (seeded) return seeded;
  const m = agendaOf(ctx, sys.id).filter((x) => x.part === 'meeting' && !x.ritual.archived).reduce((a, x) => a + (x.min ?? 0), 0);
  return m || null;
}
const plusMinutes = (hhmm, min) => {
  if (!hhmm || !min) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const t = Math.min(23 * 60 + 59, h * 60 + m + min);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

/**
 * Setting up a rhythm. Up front, When and Who; the name, length, visibility
 * and email timing are filled in from the system. Fine-tune, closed, holds
 * visibility, who leads each ritual and when its emails go. A sentence
 * ("Ops, every Tuesday 9:00–10:25 from Dec 15; the agenda goes out Monday
 * morning") can fill the form through Miles. `presetSystemId` comes from a
 * system card's Schedule Rhythm; `fill` from Miles or a calendar invite.
 */
export function RhythmForm({ ctx, initial = null, presetTeamId = null, presetSystemId = null, fill = null, toast, onClose, onDone }) {
  // Build your culture is steps by week, with nothing of its own to schedule.
  const systems = (ctx.systems ?? []).filter((s) => s.seeded_from !== 'build_culture');
  const everyone = people(ctx);
  const firstSys = systems.find((s) => s.id === (initial?.system_category_id ?? presetSystemId)) ?? systems[0];
  const [f, setF] = useState(() => ({
    id: initial?.id ?? null, system_category_id: firstSys?.id ?? '',
    name: initial?.name ?? '', repeats: initial?.repeats ?? SYSTEM_DEFAULTS[firstSys?.seeded_from]?.repeats ?? 'weekly', on_day: initial?.on_day ?? 2, on_week: initial?.on_week ?? null,
    starts_on: initial?.starts_on ?? todayISO(), starts_at: initial?.starts_at ? String(initial.starts_at).slice(0, 5) : '',
    ends_at: initial?.ends_at ? String(initial.ends_at).slice(0, 5) : '',
    // No longer asked for; an older rhythm keeps what it had.
    owner_id: initial?.owner_id ?? null,
    facilitator_id: initial?.facilitator_id ?? null, scribe: initial?.scribe ?? 'facilitator', scribe_id: initial?.scribe_id ?? null,
    // A one-to-one starts out seen by its two people, Thinking time by its one.
    visibility: initial?.visibility ?? (inward(firstSys) ? 'attendees_only' : 'org'),
    audience: initial?.audience ?? (!isOwnTime(firstSys) && (presetTeamId || (ctx.myTeamId && !isOneToOne(firstSys))) ? 'team' : 'people'),
    team_id: initial?.team_id ?? presetTeamId ?? ctx.myTeamId ?? '',
    calendar_uid: initial?.calendar_uid ?? null
  }));
  // In a one-to-one the switch is your own yes.
  const captureWas = !!initial?.capture && (!isOneToOne(firstSys) || (initial.capture_ok ?? []).includes(ctx.userId));
  const [capture, setCaptureOn] = useState(captureWas);
  const [ids, setIds] = useState(() => (!initial && isOwnTime(firstSys) ? [ctx.userId] : (initial?.people ?? []).sort((a, b) => a.position - b.position).map((p) => p.user_id)));
  const [leads, setLeads] = useState(() => Object.fromEntries((initial?.leads ?? []).map((l) => [`${l.ritual_id}|${l.part}`, l])));
  const [busy, setBusy] = useState(false);
  // The name and end time follow the system, team and start until someone types their own.
  const [named, setNamed] = useState(!!initial);
  const [ended, setEnded] = useState(!!initial?.ends_at);
  const [sentence, setSentence] = useState('');
  const [reading, setReading] = useState(false);
  const [tune, setTune] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const sys = systems.find((s) => s.id === f.system_category_id);
  const length = systemMinutes(ctx, sys);
  const team = f.audience === 'team' ? ctx.teams.find((t) => t.id === f.team_id) : null;
  const autoName = sys ? `${team ? `${team.name} ` : ''}${sys.name}` : '';
  const name = named ? f.name : autoName;
  const endsAt = ended ? f.ends_at : plusMinutes(f.starts_at, length);
  const agenda = useMemo(() => (sys ? agendaOf(ctx, sys.id).filter((x) => !x.ritual.archived) : []), [sys?.id, ctx.allRituals]);
  const [delays, setDelays] = useState({ before: null, after: null });   // whole days from a sentence, for every ritual of that part
  const leadOf = (x) => leads[`${x.ritual.id}|${x.part}`] ?? { ritual_id: x.ritual.id, part: x.part, lead_user_id: null,
    delay_minutes: x.part === 'meeting' ? null : delays[x.part] != null ? (x.part === 'before' ? -1 : 1) * delays[x.part] * 1440 : (x.delay_minutes ?? null) };
  const setLead = (x, k, v) => setLeads((m) => ({ ...m, [`${x.ritual.id}|${x.part}`]: { ...leadOf(x), [k]: v } }));
  const toggle = (u) => setIds((cur) => (cur.includes(u) ? cur.filter((x) => x !== u) : [...cur, u]));
  const onTeamNow = (ctx.teamMembers ?? []).filter((m) => m.team_id === f.team_id && !m.left_on).map((m) => m.user_id);
  const attendees = f.audience === 'org' ? everyone
    : f.audience === 'team' ? everyone.filter((p) => onTeamNow.includes(p.user_id))
      : everyone.filter((p) => ids.includes(p.user_id));
  const dayPicker = ['weekly', 'biweekly'].includes(f.repeats) ? 'weekday' : ['monthly', 'quarterly', 'yearly'].includes(f.repeats) ? 'monthday' : null;
  const byWeek = ['monthly', 'quarterly'].includes(f.repeats) && !!f.on_week;
  const onWeek = byWeek ? Number(f.on_week) : null;

  // A system picked: its usual cadence comes with it, for a new rhythm, and a one-to-one is just its people.
  const pickSystem = (id) => {
    const to = systems.find((s) => s.id === id);
    if (!initial && isOwnTime(to)) setIds([ctx.userId]);
    setF((x) => {
      const was = inward(systems.find((s) => s.id === x.system_category_id));
      const now = inward(to);
      const swap = !initial && (now !== was || isOwnTime(to));
      return { ...x, system_category_id: id, repeats: initial ? x.repeats : SYSTEM_DEFAULTS[to?.seeded_from]?.repeats ?? x.repeats,
        ...(swap ? { visibility: now ? 'attendees_only' : 'org', audience: !now && ctx.myTeamId ? 'team' : 'people' } : {}) };
    });
  };

  /** Puts what Miles read (or a calendar invite held) into the form. */
  function apply(v) {
    if (!v) return;
    setF((x) => ({
      ...x,
      ...(v.system_category_id ? { system_category_id: v.system_category_id } : {}),
      ...(v.repeats ? { repeats: v.repeats } : {}),
      ...(v.on_day != null ? { on_day: v.on_day } : {}),
      ...('on_week' in v ? { on_week: v.on_week } : {}),
      ...(v.starts_on ? { starts_on: v.starts_on } : {}),
      ...(v.starts_at ? { starts_at: v.starts_at } : {}),
      ...(v.ends_at ? { ends_at: v.ends_at } : {}),
      ...(v.team_id ? { audience: 'team', team_id: v.team_id } : v.people?.length ? { audience: 'people' } : {}),
      ...(v.calendar_uid ? { calendar_uid: v.calendar_uid } : {}),
      ...(v.name ? { name: v.name } : {})
    }));
    if (v.ends_at) setEnded(true);
    if (v.name) setNamed(true);
    if (!v.team_id && v.people?.length) setIds(v.people);
    if (v.before_days != null || v.after_days != null) setDelays({ before: v.before_days ?? null, after: v.after_days ?? null });
  }
  useEffect(() => { if (fill) apply(fill); }, []);

  // A calendar invite (.ics): its day, time, length, people and series id.
  async function readInvite(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const members = await listMembers(ctx.org.id).catch(() => ctx.people ?? []);
      const v = rhythmFromIcs(await file.text(), members.filter((m) => m.user_id && !m.inactive));
      const { unmatched, length, ...fields } = v;
      if (fields.name && named) delete fields.name;
      apply(fields);
      toast(`Filled in from the invite${length ? ` (${length} min)` : ''}, and linked to its calendar series.${unmatched.length ? ` ${unmatched.length} invitee${unmatched.length === 1 ? " isn't" : "s aren't"} in the portal: ${unmatched.slice(0, 3).join(', ')}${unmatched.length > 3 ? '…' : ''}.` : ''}`);
    } catch (err) { toast(err.message); }
  }

  async function readSentence() {
    if (!sentence.trim()) return;
    setReading(true);
    try {
      const r = await parseRhythm(ctx.org.id, sentence.trim());
      if (r.off) toast("Miles isn't available just now. Fill in the form instead.");
      else { apply(r.fields); toast(r.note || 'Filled in. Check it, then save.'); }
    } catch (e) { toast(e.message); }
    setReading(false);
  }

  async function save() {
    if (!f.system_category_id) return toast('Pick the system it runs.');
    if (!name.trim()) return toast('Give the rhythm a name.');
    if (f.audience === 'team' && !f.team_id) return toast('Pick the team it is for.');
    if (f.audience === 'people' && !ids.length) return toast('Add its people.');
    setBusy(true);
    try {
      const rows = agenda.map(leadOf).map((l) => ({ ritual_id: l.ritual_id, part: l.part, lead_user_id: l.lead_user_id || null, delay_minutes: l.part === 'meeting' ? null : l.delay_minutes }));
      const saved = await saveRhythm(ctx.org.id, { ...f, name: name.trim(), ends_at: endsAt, on_day: dayPicker ? Number(f.on_day) : null, on_week: onWeek, team_id: f.audience === 'team' ? f.team_id : null },
        f.audience === 'people' ? ids : [], rows);
      if (saved?.id && capture !== captureWas) await setCapture(saved.id, capture).catch((e) => toast(e.message));
      toast(initial ? 'Rhythm saved.' : 'Rhythm created.'); onDone(saved?.id);
    } catch (e) { toast(e.message); setBusy(false); }
  }

  return (
    <Modal title={initial ? `Edit rhythm: ${initial.name}` : presetSystemId && sys ? `Schedule ${sys.name}` : 'New rhythm'} onClose={onClose} wide
      footer={<><span className="meta" style={{ marginRight: 'auto' }}>{sys ? `From ${sys.name}: ${agenda.filter((x) => x.part === 'before').length} before, ${agenda.filter((x) => x.part === 'meeting').length} in the session, ${agenda.filter((x) => x.part === 'after').length} after.` : ''}</span>
        <button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save rhythm'}</button></>}>
      {!initial && (
        <div className="rhsentence">
          <label className="fl" htmlFor="rh-say">Say it in a sentence, optional</label>
          <div className="inlineform">
            <input id="rh-say" type="text" value={sentence} onChange={(e) => setSentence(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); readSentence(); } }}
              placeholder="Ops, every Tuesday 9:00–10:25 from Dec 15. The agenda goes out Monday morning." />
            <button type="button" className="btn ghost" disabled={reading || !sentence.trim()} onClick={readSentence}>
              <img className="milesmini" src="/miles.webp" alt="" /> {reading ? 'Reading…' : 'Fill it in'}
            </button>
          </div>
          <p className="meta">
            Or from a calendar meeting:{' '}
            <label className="xlink">upload its invite (.ics)<input type="file" accept=".ics,text/calendar" hidden onChange={readInvite} /></label>
            {' '}· In Google Calendar or Outlook, open the meeting and download or forward the invite. Day, time, length and attendees come with it.
          </p>
        </div>
      )}

      <h3 className="formpart">When</h3>
      <div className="tworow">
        <div>
          <label className="fl" htmlFor="rh-sys">System</label>
          <select id="rh-sys" className="field" value={f.system_category_id} onChange={(e) => pickSystem(e.target.value)} disabled={!!initial}>
            {systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div>
          <label className="fl" htmlFor="rh-name">Name</label>
          <input id="rh-name" type="text" value={name} onChange={(e) => { setNamed(true); set('name', e.target.value); }} placeholder={autoName} />
        </div>
      </div>
      <label className="fl">Repeats</label>
      <div className="tagrow">{REPEATS.map(([v, t]) => <button key={v} type="button" className="pill" aria-pressed={f.repeats === v} onClick={() => set('repeats', v)}>{t}</button>)}</div>
      <div className="fourrow">
        {dayPicker === 'weekday' && (
          <div><label className="fl" htmlFor="rh-on">On</label>
            <select id="rh-on" className="field" value={f.on_day} onChange={(e) => set('on_day', e.target.value)}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></div>
        )}
        {dayPicker === 'monthday' && f.repeats !== 'yearly' && (
          <div><label className="fl" htmlFor="rh-by">On</label>
            <select id="rh-by" className="field" value={byWeek ? 'week' : 'day'}
              onChange={(e) => setF((x) => (e.target.value === 'week'
                ? { ...x, on_week: 1, on_day: Math.min(6, Number(x.on_day) || 2) }
                : { ...x, on_week: null, on_day: Number(x.on_day) || 1 }))}>
              <option value="day">A day of the month</option>
              <option value="week">A weekday: the 2nd Tuesday</option>
            </select></div>
        )}
        {dayPicker === 'monthday' && !byWeek && (
          <div><label className="fl" htmlFor="rh-on">Day of the month</label>
            <input id="rh-on" type="number" min="1" max="31" value={f.on_day} onChange={(e) => set('on_day', e.target.value)} /></div>
        )}
        {byWeek && (
          <div><label className="fl" htmlFor="rh-nth">Which</label>
            <div className="tworow tight">
              <select id="rh-nth" className="field" value={f.on_week} onChange={(e) => set('on_week', Number(e.target.value))}>
                {WEEK_OF_MONTH.map(([n, t]) => <option key={n} value={n}>{t}</option>)}
              </select>
              <select className="field" aria-label="Weekday" value={f.on_day} onChange={(e) => set('on_day', e.target.value)}>
                {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </div></div>
        )}
        <div><label className="fl" htmlFor="rh-start">Starting</label><input id="rh-start" type="date" value={f.starts_on} onChange={(e) => set('starts_on', e.target.value)} /></div>
        <div><label className="fl" htmlFor="rh-from">From</label><input id="rh-from" type="time" value={f.starts_at} onChange={(e) => set('starts_at', e.target.value)} /></div>
        <div><label className="fl" htmlFor="rh-to">To</label><input id="rh-to" type="time" value={endsAt} onChange={(e) => { setEnded(true); set('ends_at', e.target.value); }} /></div>
      </div>
      <p className="meta">Times are Mountain time.{length && !ended ? ` ${sys.name} runs ${length} minutes, so the end follows the start.` : ''}{f.repeats !== 'none' ? ` Next: ${fmtDate(nextOccurrence({ ...f, on_day: dayPicker ? Number(f.on_day) : null, on_week: onWeek }) ?? '') || 'none'}.` : ''}{f.calendar_uid ? ' Linked to its calendar meeting.' : ''}</p>

      <h3 className="formpart">Who</h3>
      <div className="tagrow">{FOR.map(([v, t]) => <button key={v} type="button" className="pill" aria-pressed={f.audience === v} onClick={() => set('audience', v)}>{t}</button>)}</div>
      {f.audience === 'team' && (
        <>
          <select className="field" style={{ marginTop: 6 }} value={f.team_id} onChange={(e) => set('team_id', e.target.value)} aria-label="Which team">
            <option value="">Pick the team</option>
            {ctx.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <p className="meta">Whoever is on the team is invited, from the day they join. {attendees.length ? `Now: ${attendees.map((p) => p.display_name).join(', ')}.` : 'Nobody is on it yet.'}</p>
        </>
      )}
      {f.audience === 'people' && (
        <div className="tagrow">{everyone.map((p) => <button key={p.user_id} type="button" className="pill" aria-pressed={ids.includes(p.user_id)} onClick={() => toggle(p.user_id)}>{p.display_name}</button>)}</div>
      )}
      {f.audience === 'org' && <p className="meta">Everyone in {ctx.org.name} is invited, such as an all-hands.</p>}
      <label className="fl" htmlFor="rh-owner">Owner, optional</label>
      <PersonPicker ctx={ctx} id="rh-owner" value={f.owner_id ?? ''} onChange={(v) => set('owner_id', v || null)} noneLabel="Nobody" placeholder="Nobody" label="Owner" />

      <details className="finetune" open={tune} onToggle={(e) => setTune(e.currentTarget.open)}>
        <summary>Fine-tune <span className="meta">· {VIS.find(([v]) => v === f.visibility)?.[1] ?? ''}; ritual leads and email timing from {sys?.name ?? 'the system'}</span></summary>
        {f.calendar_uid && <p className="meta">Linked to a calendar series, so transcripts and summaries from it find this rhythm. <button type="button" className="xlink" onClick={() => set('calendar_uid', null)}>Unlink</button></p>}
        <label className="fl">Who can see it</label>
        <div className="tagrow">{VIS.map(([v, t]) => <button key={v} type="button" className="pill" aria-pressed={f.visibility === v} onClick={() => set('visibility', v)}>{t}</button>)}</div>
        {canCapture(ctx.org) && (
          <>
          <label className="fl">Capture</label>
          <label className="checkline"><input type="checkbox" checked={capture} onChange={(e) => setCaptureOn(e.target.checked)} /> Draft the record from notes, a transcript or a meeting summary</label>
          <p className="meta">Miles drafts who was there, {keepsKind(ctx.org, 'issue') ? 'decisions, issues, action items' : labelsFor(ctx.org).commitment.many.toLowerCase()} and the recap; a person approves it. Everyone invited is told when it goes on. The raw transcript is deleted after three days.{isOneToOne(sys) ? ' A one-to-one captures only once both of you say yes.' : ''}</p>
          </>
        )}
        {agenda.length > 0 && (
          <>
            <label className="fl">Rituals: who leads, and when before and after go out</label>
            <div className="rhythmleads">
              {agenda.map((x) => {
                const l = leadOf(x);
                return (
                  <div key={x.id} className="agendarow">
                    <span className="grow">{x.ritual.name} <span className="meta">· {PART_NAME[x.part].replace(' the session', '')}</span></span>
                    {x.part !== 'meeting' && (
                      <label className="meta delayfield">
                        <input type="number" min={x.part === 'before' ? 1 : 0} step="1" className="field inline" aria-label="Days"
                          value={l.delay_minutes == null ? '' : Math.round(Math.abs(l.delay_minutes) / 1440)}
                          placeholder={x.part === 'before' ? 'by hand' : '0'}
                          onChange={(e) => setLead(x, 'delay_minutes', e.target.value === '' ? null
                            : x.part === 'before' ? -Math.max(1, Math.round(Number(e.target.value) || 1)) * 1440 : Math.max(0, Math.round(Number(e.target.value) || 0)) * 1440)} />
                        {' '}days {x.part === 'before' ? 'before' : 'after'}
                      </label>
                    )}
                    <PersonPicker ctx={ctx} compact people={attendees} value={l.lead_user_id ?? ''} onChange={(v) => setLead(x, 'lead_user_id', v || null)}
                      noneLabel={x.part === 'meeting' ? 'Whoever runs it' : 'Sent to everyone'} placeholder={x.part === 'meeting' ? 'Whoever runs it' : 'Sent to everyone'} label={`Who leads ${x.ritual.name}`} />
                  </div>
                );
              })}
            </div>
            <p className="meta">Whole days from the session date: Before 1 or more (empty sends it by hand only), After 0 or more, where 0 goes out when the session is saved. With rhythm emails on, everything due for a person that day goes in one email, at the time set in Admin, Settings ({String(ctx.org.rhythm_email_time ?? '07:30').slice(0, 5)} Mountain).</p>
          </>
        )}
      </details>
    </Modal>
  );
}

/**
 * Email it, for one of a rhythm's Before or After rituals on a date: the same
 * pop-up as a story's. The addresses start as everyone the rhythm invites for
 * that date who takes meeting emails; add or remove anyone, add a note,
 * preview the first person's (admins), send yourself a test, or send. Each
 * person's email is their own. It doesn't wait for the org's Rhythm emails
 * switch: that only governs the emails that go on their own.
 */
export function RhythmEmail({ ctx, r, x, onDate, onClose, onSent }) {
  const toast = useToast();
  const [people, setPeople] = useState(null);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const base = { rhythmId: r.id, ritualId: x.ritual.id, part: x.part, onDate };
  useEffect(() => {
    Promise.all([listAsyncEmails(ctx.org.id), sendRhythmEmail({ ...base, recipients: true })]).then(([all, inv]) => {
      setPeople(all.map((m) => ({ ...m, off: !m.meetingOn })));
      setTo((inv.recipients ?? []).map((m) => m.email).join(', '));
    }).catch((e) => { toast(e.message); setPeople([]); });
  }, []);
  const off = (people ?? []).filter((m) => m.off);
  const go = async (mode) => {
    const list = splitAddresses(to);
    if (mode !== 'test' && !list.length) return toast('Add at least one email address.');
    setBusy(true);
    try {
      const res = await sendRhythmEmail({ ...base, to: list, note: note.trim() || null, preview: mode === 'preview', test: mode === 'test' });
      if (mode === 'preview') { setPreview(res.preview?.[0] ?? { none: true, needsSession: res.needsSession }); return; }
      toast(res.sent ? (mode === 'test' ? 'A test is in your inbox.' : `Sent to ${res.sent} ${res.sent === 1 ? 'person' : 'people'}.`)
        : res.needsSession ? `Nothing to send yet: the ${onDate} session hasn't been recorded.` : 'Nobody had anything to get from it.');
      if (mode === 'send') { onSent?.(); onClose(); }
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Email ${x.ritual.name}`} onClose={onClose} wide
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        {ctx.canEdit && <button className="btn ghost" onClick={() => go('preview')} disabled={busy}>Preview</button>}
        {ctx.canEdit && <button className="btn ghost" onClick={() => go('test')} disabled={busy}>Send me a test</button>}
        <button className="btn" onClick={() => go('send')} disabled={busy}>{busy ? 'Working…' : 'Send'}</button>
      </>}>
      <p className="meta">{r.name} · {x.part === 'before' ? 'before' : 'after'} the {onDate} session.</p>
      <Recipients ctx={ctx} people={people} value={to} onChange={setTo}
        hint={<>{people === null ? 'Finding who it invites…' : 'Started with everyone the rhythm invites for that date. Add or remove anyone.'}
          {off.length > 0 && ` ${off.length} in the organization turned meeting emails off and won't get it.`}</>} />
      <label className="fl" htmlFor="rhNote">Add a note, optional</label>
      <RichTextArea id="rhNote" rows={3} value={note} onChange={setNote} />
      <p className="meta" style={{ marginTop: 12 }}>Each person gets their own: what this ritual asks of them, with their own items where it has them.</p>
      {preview && (preview.none
        ? <p className="meta">{preview.needsSession ? 'Nothing yet: it sends once that session is recorded.' : 'Nobody on the list has anything for it.'}</p>
        : <div className="mailpreview"><div className="meta">To {preview.to} · {preview.subject}{preview.ics ? ' · invite.ics attached' : ''}</div><iframe title="Email preview" sandbox="" srcDoc={preview.html} /></div>)}
    </Modal>
  );
}

/** How often a rhythm was held lately, as the Name page shows practice: Held 6 of 8 weeks, a dot for each. */
function HeldBadge({ held }) {
  if (!held?.of) return null;
  const u = held.unit === 'day' ? 'days' : `${held.unit}s`;
  return <span className="chip gold"><Metronome size={13} /> Held {held.count} of {held.of} {held.of === 1 ? held.unit : u} <WeekMarks marks={held.marks} /></span>;
}
