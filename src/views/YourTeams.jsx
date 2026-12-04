import React, { useState } from 'react';
import { Modal, useToast, Tag } from '../components/ui.jsx';
import { addToTeam, leaveTeam, keepTeam, createTeam } from '../lib/api.js';
import { unreadNotices } from './TeamPage.jsx';

const fmt = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');

/** Teams you were just added to and haven't kept or left: the count on your name badge. */
export const newTeamRows = (ctx) => (ctx.teamMembers ?? [])
  .filter((m) => m.user_id === ctx.userId && !m.left_on && m.added_by && !m.seen_at);

/**
 * Your teams, from the name badge: teams you were just added to (Keep or
 * Leave), every team you're on, open teams to join, starting a team, and the
 * teams you've left. Leaders and up, and whoever started a team, add people.
 */
export default function YourTeams({ ctx, onClose }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(null);           // 'join' | 'start' | 'past'
  const [adding, setAdding] = useState(null);       // team id
  const [f, setF] = useState({ name: '', purpose: '', isPrivate: false });
  const { org, userId, teams, people } = ctx;
  const rows = ctx.teamMembers ?? [];
  const teamOf = (id) => teams.find((t) => t.id === id);
  const nameOf = (uid) => people.find((p) => p.user_id === uid)?.display_name ?? 'Someone';
  const countOn = (tid) => rows.filter((m) => m.team_id === tid && !m.left_on).length;
  const mine = rows.filter((m) => m.user_id === userId && !m.left_on && teamOf(m.team_id));
  const fresh = newTeamRows(ctx).filter((m) => teamOf(m.team_id));
  const current = mine.filter((m) => !fresh.includes(m));
  const past = rows.filter((m) => m.user_id === userId && m.left_on);
  const onIds = new Set(mine.map((m) => m.team_id));
  const open = teams.filter((t) => !t.private && !onIds.has(t.id));
  const canAdd = (t) => ctx.canLead || t.created_by === userId;
  const unreadList = unreadNotices(ctx);
  const unreadOn = (tid) => unreadList.filter((n) => n.team_id === tid).length;

  const run = async (fn, done) => {
    setBusy(true);
    try { await fn(); await ctx.refreshTeams(); if (done) toast(done); } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const leave = (t) => run(async () => {
    const how = await leaveTeam(t.id);
    toast(how === 'removed' ? `You're off ${t.name}, as if you were never added.` : `You left ${t.name}. What you did there stays on your record.`);
  });

  const AddPerson = ({ t }) => {
    const on = new Set(rows.filter((m) => m.team_id === t.id && !m.left_on).map((m) => m.user_id));
    const choices = people.filter((p) => p.in_org && !on.has(p.user_id));
    return (
      <select className="field inline" aria-label={`Add someone to ${t.name}`} value="" disabled={busy}
        onChange={(e) => e.target.value && run(() => addToTeam(org.id, t.id, e.target.value),
          `${nameOf(e.target.value)} is on ${t.name} now. They'll see it on their name badge.`)}>
        <option value="">Add someone…</option>
        {choices.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
      </select>
    );
  };

  const Row = ({ t, sub, children }) => (
    <div className="row">
      <div><div className="t">{t.name}{t.private && <> <Tag>Private</Tag></>}</div><div className="s">{sub}</div></div>
      <div className="rowactions">{children}</div>
    </div>
  );

  return (
    <Modal title="Your teams" onClose={onClose} footer={<button className="btn ghost" onClick={onClose}>Close</button>}>
      <div className="yourteams">
      {fresh.length > 0 && (
        <>
          <div className="scopelabel">New</div>
          <div className="rowlist" style={{ marginTop: 6 }}>
            {fresh.map((m) => {
              const t = teamOf(m.team_id);
              return (
                <Row key={m.id} t={t} sub={`${nameOf(m.added_by)} added you on ${fmt(m.joined_on)} · ${countOn(t.id)} people`}>
                  <span className="teamacts">
                    <button className="btn small" disabled={busy} onClick={() => run(() => keepTeam(m.id), `You're on ${t.name}.`)}>Keep</button>
                    <button className="btn ghost small" disabled={busy} onClick={() => leave(t)}>Leave</button>
                  </span>
                </Row>
              );
            })}
          </div>
        </>
      )}

      <div className="scopelabel" style={{ marginTop: fresh.length ? 14 : 0 }}>You're on</div>
      {current.length ? (
        <div className="rowlist">
          {current.map((m) => {
            const t = teamOf(m.team_id);
            return (
              <Row key={m.id} t={t} sub={`${unreadOn(t.id) ? `${unreadOn(t.id)} new ${unreadOn(t.id) === 1 ? 'notice' : 'notices'} · ` : ''}Since ${fmt(m.joined_on)} · ${countOn(t.id)} people${t.purpose ? ` · ${t.purpose}` : ''}`}>
                <span className="teamacts">
                  <button className="btn small" onClick={() => ctx.openTeam(t.id)}>Open</button>
                  {canAdd(t) && (adding === t.id ? <AddPerson t={t} />
                    : <button className="btn ghost small" onClick={() => setAdding(t.id)}>Add people</button>)}
                  <button className="btn ghost small" disabled={busy} onClick={() => leave(t)}>Leave</button>
                </span>
              </Row>
            );
          })}
        </div>
      ) : <p className="meta">You're not on a team. Join one, or start one.</p>}

      <div className="btnrow" style={{ marginTop: 12 }}>
        <button className="btn ghost small" aria-pressed={show === 'join'} onClick={() => setShow(show === 'join' ? null : 'join')}>Join a team</button>
        <button className="btn ghost small" aria-pressed={show === 'start'} onClick={() => setShow(show === 'start' ? null : 'start')}>Start a team</button>
        {past.length > 0 && <button className="btn ghost small" aria-pressed={show === 'past'} onClick={() => setShow(show === 'past' ? null : 'past')}>Past teams</button>}
      </div>

      {show === 'join' && (open.length ? (
        <div className="rowlist">
          {open.map((t) => (
            <Row key={t.id} t={t} sub={`${countOn(t.id)} people${t.purpose ? ` · ${t.purpose}` : ''}`}>
              <span className="teamacts">
                {canAdd(t) && (adding === t.id ? <AddPerson t={t} />
                  : <button className="btn ghost small" onClick={() => setAdding(t.id)}>Add people</button>)}
                <button className="btn small" disabled={busy} onClick={() => run(() => addToTeam(org.id, t.id, userId), `You joined ${t.name}.`)}>Join</button>
              </span>
            </Row>
          ))}
        </div>
      ) : <p className="meta">There are no other open teams. Private teams aren't listed.</p>)}

      {show === 'start' && (
        <div className="panel" style={{ marginTop: 8 }}>
          <label className="fl" htmlFor="nt-name">Name</label>
          <input id="nt-name" type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Holiday drive" />
          <label className="fl" htmlFor="nt-purpose">Why it exists, in a line</label>
          <input id="nt-purpose" type="text" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}
            placeholder="Raise $40,000 for the food bank by Christmas" />
          <label className="checkrow">
            <input type="checkbox" checked={f.isPrivate} onChange={(e) => setF({ ...f, isPrivate: e.target.checked })} />
            <span>Private: only its people see it</span>
          </label>
          <div className="btnrow">
            <button className="btn small" disabled={busy || !f.name.trim()}
              onClick={() => run(async () => { await createTeam(org.id, f.name, { purpose: f.purpose, isPrivate: f.isPrivate }); setF({ name: '', purpose: '', isPrivate: false }); setShow(null); },
                `${f.name.trim()} started. You're on it, and you can add people to it.`)}>Start the team</button>
          </div>
        </div>
      )}

      {show === 'past' && (
        <div className="rowlist">
          {past.map((m) => {
            const t = teamOf(m.team_id) ?? { name: 'A team you can no longer see' };
            return <Row key={m.id} t={t} sub={`${fmt(m.joined_on)} to ${fmt(m.left_on)}`} />;
          })}
        </div>
      )}
      </div>
    </Modal>
  );
}
