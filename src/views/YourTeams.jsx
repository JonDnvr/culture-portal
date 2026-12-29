import React, { useState } from 'react';
import { Icon } from '../components/icons.jsx';
import { Modal, useToast, Tag, CheckOption } from '../components/ui.jsx';
import { Rich } from '../components/RichText.jsx';
import { addToTeam, askToJoin, leaveTeam, keepTeam, createTeam, markNoticesRead } from '../lib/api.js';
import { unreadNotices, newTeamRows } from '../lib/teams.js';
import { fmtDay } from '../lib/dates.js';
import { AddPeople, TeamEdit } from '../components/lazy.jsx';

const fmt = fmtDay;

/**
 * Your teams, from the name badge: new notices to read, teams you were just
 * added to (Keep or Leave), every team you're on, open teams to join,
 * starting a team, and the teams you've left. Leaders and up, and whoever
 * started a team, add people. Everything here saves as it's pressed, so
 * closing asks first only while a team being started has a name typed.
 */
export default function YourTeams({ ctx, section = null, onClose }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(section);        // 'join' | 'start' | 'past'
  const [adding, setAdding] = useState(null);       // team id
  const [editing, setEditing] = useState(null);     // a team
  const [reading, setReading] = useState([]);       // notices opened here, kept in view once read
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
  // Teams are view only with Practice off: nothing joins, leaves, or changes.
  const locked = !!ctx.viewOnly?.('team');
  const canAdd = (t) => !locked && (ctx.canLead || t.created_by === userId);
  const unreadList = unreadNotices(ctx);
  const unreadOn = (tid) => unreadList.filter((n) => n.team_id === tid).length + (ctx.teamUnread ?? []).filter((n) => n.record_id === tid).length;
  const canManage = (t) => !locked && (ctx.canEdit || t.created_by === userId);
  const dri = (t) => t.dri_id && <> · <abbr title="Directly responsible individual">DRI</abbr>: {nameOf(t.dri_id)}</>;
  const noticeList = [...unreadList, ...(ctx.items ?? []).filter((i) => reading.includes(i.id) && !unreadList.includes(i))]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const readIt = async (n) => {
    setReading((r) => [...r, n.id]);
    try { await markNoticesRead([n.id]); ctx.noticesRead([n.id]); } catch (e) { toast(e.message); }
  };

  const run = async (fn, done) => {
    setBusy(true);
    try { await fn(); await ctx.refreshTeams(); if (done) toast(done); } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const leave = (t) => run(async () => {
    const how = await leaveTeam(t.id);
    toast(how === 'removed' ? `You're off ${t.name}, as if you were never added.` : `You left ${t.name}. What you did there stays on your record.`);
  });

  // Pictures and names to pick from, under the team's row.
  const adder = (t) => adding === t.id && (
    <div className="rowextra">
      <AddPeople ctx={ctx} team={t} busy={busy} onTeam={new Set(rows.filter((m) => m.team_id === t.id && !m.left_on).map((m) => m.user_id))}
        onAdd={(p) => run(() => addToTeam(org.id, t.id, p.user_id), `${p.display_name} is on ${t.name} now. They'll see it on their name badge.`)}
        label="Add people" />
    </div>
  );
  const addBtn = (t) => canAdd(t) && (
    <button type="button" className="capadd" aria-pressed={adding === t.id} onClick={() => setAdding(adding === t.id ? null : t.id)}>+ People</button>
  );

  const Row = ({ t, sub, children, extra }) => (
    <div className="row wrap">
      <div><div className="t">{t.name}{t.id && <> {t.private ? <Tag>Private</Tag> : t.closed ? <Tag>Ask to join</Tag> : <Tag type="ritual">Open</Tag>}</>}</div><div className="s">{sub}</div></div>
      <div className="rowactions">{children}</div>
      {extra}
    </div>
  );

  return (
    <Modal title="Your teams" onClose={onClose} asksOnLeave={show === 'start' && !!f.name.trim()}
      footer={<button className="btn ghost" onClick={onClose}>Close</button>}>
      <div className="yourteams">
      {noticeList.length > 0 && (
        <>
          <div className="scopelabel">New notices</div>
          <div className="rowlist" style={{ marginTop: 6, marginBottom: 14 }}>
            {noticeList.map((n) => {
              const t = teamOf(n.team_id);
              const open = reading.includes(n.id);
              return (
                <div key={n.id} className="row wrap">
                  <div>
                    <div className="t">{n.title}</div>
                    <div className="s">{t?.name ?? 'A team'} · {nameOf(n.created_by)} · {fmtDay(n.created_at)}</div>
                  </div>
                  <div className="rowactions">
                    <span className="teamacts">
                      {!open && <button className="btn small" onClick={() => readIt(n)}>Read it</button>}
                      {t && <button className="btn ghost small" onClick={() => ctx.openTeam(t.id)}>Open the team</button>}
                    </span>
                  </div>
                  {open && <div className="rowextra noticebody">{n.body ? <Rich text={n.body} /> : <span className="meta">No more to it than the title.</span>}</div>}
                </div>
              );
            })}
          </div>
        </>
      )}
      {fresh.length > 0 && (
        <>
          <div className="scopelabel">New</div>
          <div className="rowlist" style={{ marginTop: 6 }}>
            {fresh.map((m) => {
              const t = teamOf(m.team_id);
              return (
                <Row key={m.id} t={t} sub={`${nameOf(m.added_by)} added you on ${fmt(m.joined_on)} · ${countOn(t.id)} people`}>
                  <span className="teamacts">
                    {!locked && <button className="btn small" disabled={busy} onClick={() => run(() => keepTeam(m.id), `You're on ${t.name}.`)}>Keep</button>}
                    <button className="btn ghost small" onClick={() => ctx.openTeam(t.id)}>Open</button>
                    {!locked && <button className="btn ghost small" disabled={busy} onClick={() => leave(t)}>Leave</button>}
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
              <Row key={m.id} t={t} sub={<>{`${unreadOn(t.id) ? `${unreadOn(t.id)} new ${unreadOn(t.id) === 1 ? 'post' : 'posts'} · ` : ''}Since ${fmt(m.joined_on)} · ${countOn(t.id)} people${t.purpose ? ` · ${t.purpose}` : ''}`}{dri(t)}</>} extra={adder(t)}>
                <span className="teamacts">
                  {addBtn(t)}
                  {canManage(t) && <button className="btn ghost small" onClick={() => setEditing(t)}><Icon name="pencil" size={14} /> Edit</button>}
                  <button className="btn small" onClick={() => ctx.openTeam(t.id)}>Open</button>
                  {!locked && <button className="btn ghost small" disabled={busy} onClick={() => leave(t)}>Leave</button>}
                </span>
              </Row>
            );
          })}
        </div>
      ) : <p className="meta">You're not on a team.{!locked && ' Join one, or start one.'}</p>}

      <div className="btnrow" style={{ marginTop: 12 }}>
        {!locked && <button className="btn ghost small" aria-pressed={show === 'join'} onClick={() => setShow(show === 'join' ? null : 'join')}>Join a team</button>}
        {!locked && <button type="button" className="capadd" aria-pressed={show === 'start'} onClick={() => setShow(show === 'start' ? null : 'start')}>+ Team</button>}
        {past.length > 0 && <button className="btn ghost small" aria-pressed={show === 'past'} onClick={() => setShow(show === 'past' ? null : 'past')}>Past teams</button>}
      </div>

      {!locked && show === 'join' && (open.length ? (
        <div className="rowlist">
          {open.map((t) => (
            <Row key={t.id} t={t} sub={<>{`${countOn(t.id)} people${t.purpose ? ` · ${t.purpose}` : ''}`}{dri(t)}</>} extra={adder(t)}>
              <span className="teamacts">
                {addBtn(t)}
                <button className="btn ghost small" onClick={() => ctx.openTeam(t.id)}>Open</button>
                {t.closed
                  ? <button className="btn small" disabled={busy} onClick={() => run(() => askToJoin(org.id, t.id), `You asked to join ${t.name}.`)}>Ask to join</button>
                  : <button className="btn small" disabled={busy} onClick={() => run(() => addToTeam(org.id, t.id, userId), `You joined ${t.name}.`)}>Join</button>}
              </span>
            </Row>
          ))}
        </div>
      ) : <p className="meta">There are no other open teams. Private teams aren't listed.</p>)}

      {!locked && show === 'start' && (
        <div className="panel" style={{ marginTop: 8 }}>
          <label className="fl" htmlFor="nt-name">Name</label>
          <input id="nt-name" type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Holiday drive" />
          <label className="fl" htmlFor="nt-purpose">Why it exists, in a line</label>
          <input id="nt-purpose" type="text" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}
            placeholder="Raise $40,000 for the food bank by Christmas" />
          <CheckOption on={f.isPrivate} set={(v) => setF({ ...f, isPrivate: v })}>Private: only its people see it</CheckOption>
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
      {editing && <TeamEdit ctx={ctx} team={editing} toast={toast} onClose={() => setEditing(null)}
        onDone={async () => { setEditing(null); await ctx.refreshTeams(); }} />}
    </Modal>
  );
}
