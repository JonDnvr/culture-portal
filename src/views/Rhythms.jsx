import React, { useEffect, useMemo, useRef, useState } from 'react';
import { saveRhythm, updateRhythm, deleteRhythm, listRhythmAttendance, setSessionPerson, setRsvp, startLive } from '../lib/api.js';
import { liveBlocksFor, liveCredit } from './LiveSession.jsx';
import { Modal, Tag, useToast, confirmAction } from '../components/ui.jsx';
import { ItemRow, ItemDialog, labelsFor, personName } from '../components/items.jsx';
import { agendaOf } from '../lib/agenda.js';
import { filterOf } from '../components/FilterView.jsx';
import { REPEATS, WEEKDAYS, occurrences, nextOccurrence, scheduleWords, heldStreak, nextScribe, todayISO, addDays, sessionDay, ATTEND, IN_ROOM } from '../lib/rhythm.js';
import { RecordIteration, fmtClock } from './Cadence.jsx';

const PART_NAME = { before: 'Before the session', meeting: 'In the session', after: 'After the session' };
const VIS = [['org', 'Everyone in the org'], ['private', 'Its people, admins and the champion'], ['attendees_only', 'Its people only']];
const FOR = [['team', 'A team'], ['people', 'Chosen people'], ['org', 'The whole org']];
const fmtDate = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '');
const time = (r) => (r.starts_at ? ` · ${String(r.starts_at).slice(0, 5)}${r.ends_at ? `–${String(r.ends_at).slice(0, 5)}` : ''}` : '');

/** Days before or after, as words. Null on an invite means "when the rhythm is saved". */
function whenWords(min, part, filter) {
  if (min == null) return part === 'before' ? (filter === 'invite' ? 'When saved' : 'Not set') : part === 'after' ? 'Right after' : '';
  const days = Math.round(Math.abs(min) / 1440);
  if (!days) return part === 'after' ? 'Right after' : 'Same day';
  return `${days} day${days === 1 ? '' : 's'} ${min < 0 ? 'before' : 'after'}`;
}

const people = (ctx) => [...(ctx.people ?? [])].filter((p) => p.user_id && p.in_org !== false)
  .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name)));

export const canRunRhythm = (ctx, r) => ctx.canEdit || (ctx.canLead && (r.created_by === ctx.userId || r.facilitator_id === ctx.userId));
const sessionsOf = (ctx, r) => (ctx.activity?.iterations ?? []).filter((it) => it.rhythm_id === r.id && !it.parent_id && it.system_category_id);

/** The Rhythms tab: every rhythm you can see, and one opened as its own page. */
export default function Rhythms({ ctx, only, onShowAll }) {
  const rhythms = (ctx.rhythms ?? []).filter((r) => !r.archived);
  const [openId, setOpenId] = useState(only?.rhythmId ?? null);
  const [modal, setModal] = useState(null);
  const toast = useToast();
  const opened = rhythms.find((r) => r.id === openId);
  if (opened) return <RhythmPage ctx={ctx} r={opened} onBack={() => { setOpenId(null); onShowAll?.(); }} />;
  return (
    <section>
      <div className="sectionhead">
        <h2>Rhythms</h2>
        <span className="note">{ctx.canLead && <button className="btn small" onClick={() => setModal({ kind: 'new' })}>New rhythm</button>}</span>
      </div>
      <p className="lede small">A rhythm runs one system on a schedule for its attendees: who leads each ritual, and when the before and after rituals go out.</p>
      {!rhythms.length && <div className="empty">No rhythms yet.{ctx.canLead ? ' New rhythm sets one up from any system.' : ''}</div>}
      {rhythms.map((r) => {
        const sys = (ctx.allSystems ?? ctx.systems).find((s) => s.id === r.system_category_id);
        const next = nextOccurrence(r, undefined, ctx.activity?.iterations ?? []);
        const held = heldStreak(r, ctx.activity?.iterations ?? []);
        return (
          <div key={r.id} className="placement sys">
            <div className="ph">
              <span className="psys">{r.name}</span>
              {r.paused_at && <Tag type="warn">Paused</Tag>}
            </div>
            <div className="tagrow">
              <Tag type="system">{sys?.name ?? 'A system'}</Tag>
              <Tag type="plain">{scheduleWords(r)}</Tag>
              {r.facilitator_id && <Tag type="plain">Facilitator {personName(ctx, r.facilitator_id)}</Tag>}
              <Tag type="plain">{r.people.length} {r.people.length === 1 ? 'attendee' : 'attendees'}</Tag>
              {next && !r.paused_at && <Tag type="ritual">Next {fmtDate(next)}</Tag>}
              <Tag type={held ? 'ritual' : 'plain'}>Held {held}</Tag>
            </div>
            <div className="btnrow">
              <button className="btn small" onClick={() => setOpenId(r.id)}>Open</button>
            </div>
          </div>
        );
      })}
      {modal?.kind === 'new' && <RhythmForm ctx={ctx} toast={toast} onClose={() => setModal(null)} onDone={(id) => { setModal(null); ctx.reload(); if (id) setOpenId(id); }} />}
    </section>
  );
}

/** One rhythm: its schedule and people, the next session's agenda, its sessions and what they raised. */
function RhythmPage({ ctx, r, onBack }) {
  const [run, setRun] = useState(null);           // { system } or { ritual, min }
  const [editing, setEditing] = useState(false);
  const [openItem, setOpenItem] = useState(null);
  const toast = useToast();
  const labels = labelsFor(ctx.org);
  const sys = (ctx.allSystems ?? ctx.systems).find((s) => s.id === r.system_category_id);
  const agenda = sys ? agendaOf(ctx, sys.id).filter((x) => !x.ritual.archived) : [];
  const lead = (x) => r.leads.find((l) => l.ritual_id === x.ritual.id && l.part === x.part);
  const sessions = sessionsOf(ctx, r);
  const ids = new Set(sessions.map((s) => s.id));
  const raised = (ctx.items ?? []).filter((i) => ids.has(i.source_iteration_id));
  const next = nextOccurrence(r, undefined, ctx.activity?.iterations ?? []);
  const held = heldStreak(r, ctx.activity?.iterations ?? []);
  const scribe = nextScribe(r, ctx.activity?.iterations ?? []);
  const canRun = canRunRhythm(ctx, r);
  const today = todayISO();
  const runDate = next ?? today;

  async function pause() {
    try {
      if (r.paused_at) await updateRhythm(r.id, { paused_at: null, pauses: [...(r.pauses ?? []), { from: r.paused_at, to: today }] });
      else await updateRhythm(r.id, { paused_at: today });
      toast(r.paused_at ? 'Resumed.' : 'Paused. Its Held streak waits until you resume.'); ctx.reload();
    } catch (e) { toast(e.message); }
  }
  async function remove() {
    if (!(await confirmAction({ title: `Delete ${r.name}?`, body: 'The rhythm goes. Its sessions stay in the Calendar, without the rhythm. This cannot be undone.' }))) return;
    try { await deleteRhythm(r.id); toast('Rhythm deleted.'); ctx.reload(); onBack(); } catch (e) { toast(e.message); }
  }

  return (
    <section>
      <div className="dateline"><button className="btn ghost small" onClick={onBack}>All rhythms</button></div>
      <div className="sectionhead">
        <h2>{r.name}{r.paused_at && <> <Tag type="warn">Paused</Tag></>}</h2>
        <span className="note"><Tag type="system">{sys?.name ?? 'A system'}</Tag></span>
      </div>
      <div className="kvrow">
        <span><b>{scheduleWords(r)}</b></span>
        {r.facilitator_id && <span>Facilitator <b>{personName(ctx, r.facilitator_id)}</b></span>}
        {scribe && <span>Scribe {r.scribe === 'rotate' ? 'rotates · next ' : ''}<b>{personName(ctx, scribe)}</b></span>}
        <span>{VIS.find(([v]) => v === r.visibility)?.[1]}</span>
        <span>Held <b>{held}</b> in a row</span>
      </div>
      <div className="tagrow">{r.people.map((p) => <Tag key={p.user_id} type="plain">{personName(ctx, p.user_id)}</Tag>)}</div>
      {canRun && (
        <div className="btnrow">
          <button className="btn ghost small" onClick={() => setEditing(true)}>Edit</button>
          <button className="btn ghost small" onClick={pause}>{r.paused_at ? 'Resume' : 'Pause'}</button>
          <button className="btn ghost small danger" onClick={remove}>Delete</button>
        </div>
      )}

      {/* One page, no tabs: the next session, then past sessions, attendance and what was raised. */}
      <div className="sectionhead rhsec"><h3>Next session</h3></div>
      {(
        <>
          <p className="meta">{r.paused_at ? `Paused since ${fmtDate(r.paused_at)}.` : next ? <>Next: <b>{fmtDate(next)}{time(r)}</b>.</> : 'No schedule: run it when it is needed.'}</p>
          {['before', 'meeting', 'after'].map((part) => {
            const list = agenda.filter((x) => x.part === part);
            if (!list.length) return null;
            const mins = list.reduce((a, x) => a + (x.min ?? 0), 0);
            return (
              <div key={part} className={`agendapart part-${part}`}>
                <div className="partlabel partrow">
                  <span>{PART_NAME[part]}{part === 'meeting' && mins ? ` · ${mins} min` : ''}</span>
                  {part === 'meeting' && ctx.canLead && (
                    <span className="teamacts">
                      <button className="btn small" onClick={async () => {
                        try {
                          const row = await startLive(ctx.org.id, { systemId: sys.id, rhythmId: r.id, scheduledFor: next ?? null, teamId: r.team_id ?? null, blocks: liveBlocksFor(ctx, { system: sys }), behaviorIds: liveCredit(ctx, liveBlocksFor(ctx, { system: sys })) });
                          ctx.openLive(row.id);
                        } catch (e) { toast(e.message); }
                      }}>Start Live</button>
                      <button className="btn ghost small" onClick={() => setRun({ system: sys })}>Run a Session{next ? ` for ${fmtDate(runDate)}` : ''}</button>
                    </span>
                  )}
                </div>
                <ol className={`agendalist ${part === 'meeting' ? 'numbered' : ''}`}>
                  {list.map((x) => {
                    const l = lead(x);
                    return (
                      <li key={x.id}>
                        <button className="xlink strong" onClick={() => ctx.openRecord('ritual', x.ritual.id)}>{x.ritual.name}</button>
                        <Tag type="system">{filterOf(ctx, x.ritual).name}</Tag>
                        {l?.lead_user_id && <span className="meta">led by {personName(ctx, l.lead_user_id)}</span>}
                        <span className="meta agendawhen">{part === 'meeting' ? (x.min ? `${x.min} min` : '') : `${whenWords(l?.delay_minutes, part, x.ritual.filter)}${next && l?.delay_minutes != null ? ` · ${fmtDate(addDays(next, Math.round(l.delay_minutes / 1440)))}` : ''}`}</span>
                        {part !== 'meeting' && ctx.canLead && <button className="btn ghost small" onClick={() => setRun({ ritual: x.ritual, min: x.min })}>Practice It</button>}
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
          {!agenda.length && <div className="empty">{sys?.name ?? 'This system'} has nothing on its agenda yet.</div>}
        </>
      )}

      <div className="sectionhead rhsec"><h3>Sessions ({sessions.length})</h3></div>
      {(sessions.length ? (
        <div className="rowlist">
          {sessions.map((it) => (
            <div key={it.id} className="row">
              <div>
                <div className="t">{fmtDate(it.scheduled_for ?? String(it.held_at).slice(0, 10))}</div>
                <div className="s">{it.run_by_name ?? it.recorded_by_name}{it.run_seconds != null ? ` · ran ${fmtClock(it.run_seconds)}` : ''}</div>
              </div>
              <button className="btn ghost small" onClick={() => ctx.openRecord('iteration', it.id)}>Recap</button>
            </div>
          ))}
        </div>
      ) : <div className="empty">No sessions run yet.</div>)}

      <div className="sectionhead rhsec"><h3>Attendance</h3></div>
      <AttendanceGrid ctx={ctx} r={r} sessions={sessions} canRun={canRun} toast={toast} />

      <div className="sectionhead rhsec"><h3>Items raised ({raised.length})</h3></div>
      {(raised.length
        ? <div className="rowlist">{raised.map((i) => <ItemRow key={i.id} ctx={ctx} item={i} labels={labels} onOpen={setOpenItem} />)}</div>
        : <div className="empty">Nothing raised in its sessions yet.</div>)}

      {run?.system && (
        <RecordIteration ctx={ctx} system={run.system} rhythm={r} scheduledFor={next ?? null} toast={toast}
          onClose={() => setRun(null)} onDone={() => { setRun(null); ctx.reload(); }} />
      )}
      {run?.ritual && (
        <RecordIteration ctx={ctx} ritual={run.ritual} suggested={run.min} rhythm={r} toast={toast}
          readFor={run.ritual.applies_to_all ? [ctx.org.weekly_behavior_id].filter(Boolean) : ctx.behaviors.filter((b) => (b.rituals ?? []).some((x) => x.id === run.ritual.id)).map((b) => b.id)}
          onClose={() => setRun(null)} onDone={() => { setRun(null); ctx.refreshActivity(); }} />
      )}
      {editing && <RhythmForm ctx={ctx} initial={r} toast={toast} onClose={() => setEditing(false)} onDone={() => { setEditing(false); ctx.reload(); }} />}
      {openItem && <ItemDialog ctx={ctx} item={openItem} strategy={ctx.strategy} items={ctx.items} onClose={() => setOpenItem(null)} onSaved={() => ctx.refreshItems()} />}
    </section>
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
      {!dates.length ? <div className="empty">No session dates yet.</div> : (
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

/**
 * Setting up a rhythm: a system, a schedule, who it's for (a team, whose
 * people it follows; chosen people; or the whole org), and per ritual who
 * leads and when.
 */
export function RhythmForm({ ctx, initial = null, presetTeamId = null, toast, onClose, onDone }) {
  const systems = ctx.systems ?? [];
  const everyone = people(ctx);
  const [f, setF] = useState(() => ({
    id: initial?.id ?? null, system_category_id: initial?.system_category_id ?? systems[0]?.id ?? '',
    name: initial?.name ?? '', repeats: initial?.repeats ?? 'weekly', on_day: initial?.on_day ?? 2,
    starts_on: initial?.starts_on ?? todayISO(), starts_at: initial?.starts_at ? String(initial.starts_at).slice(0, 5) : '',
    ends_at: initial?.ends_at ? String(initial.ends_at).slice(0, 5) : '', facilitator_id: initial?.facilitator_id ?? '',
    scribe: initial?.scribe ?? 'facilitator', scribe_id: initial?.scribe_id ?? '', visibility: initial?.visibility ?? 'org',
    audience: initial?.audience ?? (presetTeamId || ctx.myTeamId ? 'team' : 'people'),
    team_id: initial?.team_id ?? presetTeamId ?? ctx.myTeamId ?? ''
  }));
  const [ids, setIds] = useState(() => (initial?.people ?? []).sort((a, b) => a.position - b.position).map((p) => p.user_id));
  const [leads, setLeads] = useState(() => Object.fromEntries((initial?.leads ?? []).map((l) => [`${l.ritual_id}|${l.part}`, l])));
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const sys = systems.find((s) => s.id === f.system_category_id);
  const agenda = useMemo(() => (sys ? agendaOf(ctx, sys.id).filter((x) => !x.ritual.archived) : []), [sys?.id, ctx.allRituals]);
  const leadOf = (x) => leads[`${x.ritual.id}|${x.part}`] ?? { ritual_id: x.ritual.id, part: x.part, lead_user_id: null, delay_minutes: x.part === 'meeting' ? null : (x.delay_minutes ?? null) };
  const setLead = (x, k, v) => setLeads((m) => ({ ...m, [`${x.ritual.id}|${x.part}`]: { ...leadOf(x), [k]: v } }));
  const toggle = (u) => setIds((cur) => (cur.includes(u) ? cur.filter((x) => x !== u) : [...cur, u]));
  // Who it's for decides who is invited: the team's people now, everyone, or the people chosen.
  const onTeamNow = (ctx.teamMembers ?? []).filter((m) => m.team_id === f.team_id && !m.left_on).map((m) => m.user_id);
  const attendees = f.audience === 'org' ? everyone
    : f.audience === 'team' ? everyone.filter((p) => onTeamNow.includes(p.user_id))
      : everyone.filter((p) => ids.includes(p.user_id));
  const dayPicker = ['weekly', 'biweekly'].includes(f.repeats) ? 'weekday' : ['monthly', 'quarterly', 'yearly'].includes(f.repeats) ? 'monthday' : null;

  async function save() {
    if (!f.system_category_id) return toast('Pick the system it runs.');
    if (!f.name.trim()) return toast('Give the rhythm a name.');
    if (f.audience === 'team' && !f.team_id) return toast('Pick the team it is for.');
    if (f.audience === 'people' && !ids.length) return toast('Add its people.');
    if (f.facilitator_id && !attendees.some((p) => p.user_id === f.facilitator_id)) return toast('The facilitator should be one of its people.');
    setBusy(true);
    try {
      const rows = agenda.map(leadOf).map((l) => ({ ritual_id: l.ritual_id, part: l.part, lead_user_id: l.lead_user_id || null, delay_minutes: l.part === 'meeting' ? null : l.delay_minutes }));
      const saved = await saveRhythm(ctx.org.id, { ...f, name: f.name.trim(), on_day: dayPicker ? Number(f.on_day) : null, team_id: f.audience === 'team' ? f.team_id : null },
        f.audience === 'people' ? ids : [], rows);
      toast(initial ? 'Rhythm saved.' : 'Rhythm created.'); onDone(saved?.id);
    } catch (e) { toast(e.message); setBusy(false); }
  }

  return (
    <Modal title={initial ? `Edit rhythm: ${initial.name}` : 'New rhythm'} onClose={onClose} wide
      footer={<><span className="meta" style={{ marginRight: 'auto' }}>{sys ? `From ${sys.name}: ${agenda.filter((x) => x.part === 'before').length} before, ${agenda.filter((x) => x.part === 'meeting').length} in the session, ${agenda.filter((x) => x.part === 'after').length} after.` : ''}</span>
        <button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save rhythm'}</button></>}>
      <div className="tworow">
        <div>
          <label className="fl" htmlFor="rh-sys">System</label>
          <select id="rh-sys" className="field" value={f.system_category_id} onChange={(e) => set('system_category_id', e.target.value)} disabled={!!initial}>
            {systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div>
          <label className="fl" htmlFor="rh-name">Name</label>
          <input id="rh-name" type="text" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder={sys ? `${sys.name}, weekly` : ''} />
        </div>
      </div>
      <label className="fl">Repeats</label>
      <div className="tagrow">{REPEATS.map(([v, t]) => <button key={v} type="button" className="pill" aria-pressed={f.repeats === v} onClick={() => set('repeats', v)}>{t}</button>)}</div>
      <div className="fourrow">
        {dayPicker === 'weekday' && (
          <div><label className="fl" htmlFor="rh-on">On</label>
            <select id="rh-on" className="field" value={f.on_day} onChange={(e) => set('on_day', e.target.value)}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></div>
        )}
        {dayPicker === 'monthday' && (
          <div><label className="fl" htmlFor="rh-on">Day of the month</label>
            <input id="rh-on" type="number" min="1" max="31" value={f.on_day} onChange={(e) => set('on_day', e.target.value)} /></div>
        )}
        <div><label className="fl" htmlFor="rh-start">Starting</label><input id="rh-start" type="date" value={f.starts_on} onChange={(e) => set('starts_on', e.target.value)} /></div>
        <div><label className="fl" htmlFor="rh-from">From</label><input id="rh-from" type="time" value={f.starts_at} onChange={(e) => set('starts_at', e.target.value)} /></div>
        <div><label className="fl" htmlFor="rh-to">To</label><input id="rh-to" type="time" value={f.ends_at} onChange={(e) => set('ends_at', e.target.value)} /></div>
      </div>
      <p className="meta">Times are Mountain time.{f.repeats !== 'none' ? ` Next: ${fmtDate(nextOccurrence({ ...f, on_day: dayPicker ? Number(f.on_day) : null }) ?? '') || 'none'}.` : ''}</p>

      <label className="fl">Who it's for</label>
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
      <div className="tworow">
        <div>
          <label className="fl" htmlFor="rh-fac">Facilitator</label>
          <select id="rh-fac" className="field" value={f.facilitator_id} onChange={(e) => set('facilitator_id', e.target.value)}>
            <option value="">Not set</option>{attendees.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
          </select>
        </div>
        <div>
          <label className="fl" htmlFor="rh-scribe">Scribe</label>
          <select id="rh-scribe" className="field" value={f.scribe} onChange={(e) => set('scribe', e.target.value)}>
            <option value="facilitator">Same as the facilitator</option><option value="rotate">Rotates through its people</option><option value="fixed">One person</option>
          </select>
          {f.scribe === 'fixed' && (
            <select className="field" style={{ marginTop: 6 }} value={f.scribe_id} onChange={(e) => set('scribe_id', e.target.value)} aria-label="Scribe">
              <option value="">Pick the scribe</option>{attendees.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
            </select>
          )}
        </div>
      </div>
      <label className="fl">Who can see it</label>
      <div className="tagrow">{VIS.map(([v, t]) => <button key={v} type="button" className="pill" aria-pressed={f.visibility === v} onClick={() => set('visibility', v)}>{t}</button>)}</div>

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
                      <input type="number" min="0" className="field inline" aria-label="Days"
                        value={l.delay_minutes == null ? '' : Math.round(Math.abs(l.delay_minutes) / 1440)}
                        placeholder={x.part === 'before' && x.ritual.filter === 'invite' ? 'saved' : '0'}
                        onChange={(e) => setLead(x, 'delay_minutes', e.target.value === '' ? null : (x.part === 'before' ? -1 : 1) * Math.max(0, Number(e.target.value) || 0) * 1440)} />
                      {' '}days {x.part === 'before' ? 'before' : 'after'}
                    </label>
                  )}
                  <select className="field inline" value={l.lead_user_id ?? ''} onChange={(e) => setLead(x, 'lead_user_id', e.target.value || null)} aria-label={`Who leads ${x.ritual.name}`}>
                    <option value="">{x.part === 'meeting' ? 'Led by the facilitator' : 'Sent to everyone'}</option>
                    {attendees.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
          <p className="meta">Days before and after are counted from the session date. Before and After rituals send by email once that's built; until then, Practice It runs them by hand.</p>
        </>
      )}
    </Modal>
  );
}

/** This Week: the rhythms with a session in this span. */
export function RhythmsThisSpan({ ctx, from, to, onOpen }) {
  const rows = (ctx.rhythms ?? []).filter((r) => !r.archived && !r.paused_at)
    .flatMap((r) => occurrences(r, from, to).map((d) => ({ r, d })))
    .sort((a, b) => a.d.localeCompare(b.d) || String(a.r.starts_at ?? '').localeCompare(String(b.r.starts_at ?? '')));
  if (!rows.length) return null;
  const held = new Set((ctx.activity?.iterations ?? []).filter((it) => it.rhythm_id && !it.parent_id).map((it) => `${it.rhythm_id}|${it.scheduled_for}`));
  return (
    <div className="panel" style={{ marginTop: 15 }}>
      <div className="sectionhead"><h2 className="small">Rhythms</h2><span className="note">{rows.length} {rows.length === 1 ? 'session' : 'sessions'}</span></div>
      <div className="rowlist flat">
        {rows.map(({ r, d }) => (
          <div key={`${r.id}|${d}`} className="row">
            <div>
              <div className="t">{r.name}</div>
              <div className="s">{fmtDate(d)}{time(r)}{held.has(`${r.id}|${d}`) ? ' · held' : ''}</div>
            </div>
            <button className="btn ghost small" onClick={() => onOpen(r.id)}>Open</button>
          </div>
        ))}
      </div>
    </div>
  );
}
