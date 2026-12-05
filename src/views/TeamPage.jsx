import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Tag, Avatar, useToast, confirmAction } from '../components/ui.jsx';
import { Rich, RichTextArea } from '../components/RichText.jsx';
import { FileEditor } from '../components/records.jsx';
import { Attachments } from './Details.jsx';
import { labelsFor, isOpen } from '../lib/itemCore.js';
import { scheduleWords, nextOccurrence } from '../lib/rhythm.js';
import {
  addToTeam, leaveTeam, removeFromTeam, updateTeam, saveNotice, pinNotice, deleteItem,
  listItemFiles, listNoticeReads, markNoticesRead, archiveTeam
} from '../lib/api.js';

const fmt = (d) => (d ? new Date(String(d).length === 10 ? `${d}T12:00:00` : d)
  .toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');

/** Notices first: the pinned one, then newest. */
export const teamNotices = (ctx, teamId) => (ctx.items ?? [])
  .filter((i) => i.kind === 'notice' && i.team_id === teamId && !i.archived)
  .sort((a, b) => (!!b.pinned_at - !!a.pinned_at) || String(b.pinned_at ?? '').localeCompare(String(a.pinned_at ?? ''))
    || String(b.created_at).localeCompare(String(a.created_at)));

/** Notices on your teams, posted by someone else, that you haven't read. */
export const unreadNotices = (ctx) => {
  const read = new Set(ctx.noticeReads ?? []);
  const mine = new Set(ctx.myTeamIds ?? []);
  return (ctx.items ?? []).filter((i) => i.kind === 'notice' && mine.has(i.team_id) && !i.archived
    && i.created_by !== ctx.userId && !read.has(i.id));
};

/**
 * A team's own page, with no tabs of its own: notices, then the people, the
 * team's items, its sessions and the files shared in its notices.
 */
export default function TeamPage({ ctx, teamId, onBack, onOpenRhythm, onStartNow, onNewRhythm }) {
  const toast = useToast();
  const team = ctx.teams.find((t) => t.id === teamId);
  const [files, setFiles] = useState([]);
  const [reads, setReads] = useState([]);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loads, setLoads] = useState(0);        // bumps after a notice is saved, to fetch its files again
  const labels = labelsFor(ctx.org);
  const rows = ctx.teamMembers ?? [];
  const nameOf = (uid) => ctx.people.find((p) => p.user_id === uid)?.display_name ?? 'Someone';
  const current = rows.filter((m) => m.team_id === teamId && !m.left_on);
  const past = rows.filter((m) => m.team_id === teamId && m.left_on);
  const me = current.find((m) => m.user_id === ctx.userId);
  const notices = teamNotices(ctx, teamId);
  const noticeIds = notices.map((n) => n.id).join(',');
  const canManage = !!team && (ctx.canEdit || team.created_by === ctx.userId);
  const canAdd = !!team && (ctx.canLead || team.created_by === ctx.userId);
  const canPost = !!me || ctx.canEdit;

  // Files and who has read each notice; opening the page marks yours read.
  useEffect(() => {
    if (!notices.length) { setFiles([]); setReads([]); return; }
    const ids = notices.map((n) => n.id);
    listItemFiles(ids).then(setFiles).catch(() => setFiles([]));
    listNoticeReads(ids).then(setReads).catch(() => setReads([]));
    if (me) {
      const read = new Set(ctx.noticeReads ?? []);
      const fresh = ids.filter((id) => !read.has(id));
      if (fresh.length) markNoticesRead(fresh).then(() => ctx.noticesRead(fresh)).catch(() => {});
    }
  }, [noticeIds, !!me, loads]);

  const items = useMemo(() => (ctx.items ?? [])
    .filter((i) => i.team_id === teamId && i.kind !== 'notice' && !i.archived && isOpen(i))
    .sort((a, b) => a.kind.localeCompare(b.kind) || String(a.due_on ?? '9').localeCompare(String(b.due_on ?? '9'))), [ctx.items, teamId]);
  const rhythms = (ctx.rhythms ?? []).filter((r) => r.team_id === teamId && !r.archived);
  const sessions = useMemo(() => (ctx.activity?.iterations ?? [])
    .filter((it) => !it.parent_id && (it.team_id === teamId || (it.practiced_team_ids ?? []).includes(teamId)))
    .sort((a, b) => String(b.held_at).localeCompare(String(a.held_at))).slice(0, 8), [ctx.activity, teamId]);

  if (!team) {
    return (
      <section>
        <button className="btn ghost small" onClick={onBack}>All teams</button>
        <p className="empty">This team isn't there any more, or it's private.</p>
      </section>
    );
  }

  const run = async (fn, msg) => {
    setBusy(true);
    try { const r = await fn(); await ctx.refreshTeams(); if (msg) toast(typeof msg === 'function' ? msg(r) : msg); return r; }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const refreshNotices = async () => { await ctx.refreshItems(); setLoads((n) => n + 1); };

  return (
    <section className="teampage">
      <button className="btn ghost small" onClick={onBack}>All teams</button>
      <div className="dateline" style={{ marginTop: 10 }}>
        Team · started {fmt(team.created_at)}{team.created_by ? ` by ${nameOf(team.created_by)}` : ''} · {team.private ? 'private' : 'open to join'}
      </div>
      <div className="detailhead">
        <h2 className="teamtitle">{team.name}</h2>
        <div className="btnrow" style={{ marginTop: 0 }}>
          {canPost && <button className="btn small" onClick={() => setModal({ kind: 'notice' })}>Post a {labels.notice.one.toLowerCase()}</button>}
          {canPost && onStartNow && <button className="btn ghost small" onClick={() => onStartNow(team.id)}>Start a Session</button>}
          {!ctx.isSuper && (me
            ? <button className="btn ghost small" disabled={busy} onClick={() => run(() => leaveTeam(team.id),
                (how) => (how === 'removed' ? `You're off ${team.name}, as if you were never added.` : `You left ${team.name}.`))}>Leave</button>
            : !team.private && <button className="btn small" disabled={busy} onClick={() => run(() => addToTeam(ctx.org.id, team.id, ctx.userId), `You joined ${team.name}.`)}>Join</button>)}
          {canManage && <button className="btn ghost small" onClick={() => setModal({ kind: 'edit' })}>Edit</button>}
          {canManage && <button className="btn ghost small" onClick={() => setModal({ kind: 'archive' })}>Archive</button>}
        </div>
      </div>
      {team.purpose && <p className="lede">{team.purpose}</p>}

      <div className="sectionhead"><h3>{labels.notice.many} ({notices.length})</h3></div>
      {!notices.length && <p className="meta">No {labels.notice.many.toLowerCase()} yet.{canPost ? ` Post a ${labels.notice.one.toLowerCase()} for everyone on the team.` : ''}</p>}
      {notices.map((n, i) => {
        const nFiles = files.filter((f) => f.item_id === n.id);
        const readBy = new Set(reads.filter((r) => r.item_id === n.id).map((r) => r.user_id));
        const onTeamRead = current.filter((m) => readBy.has(m.user_id)).length;
        const mineToChange = ctx.canEdit || n.created_by === ctx.userId;
        return (
          <article key={n.id} className={n.pinned_at && i === 0 ? 'notice pinned' : 'notice'}>
            <div className="noticehead">
              <div>
                {n.pinned_at && i === 0 && <span className="pinlabel">Pinned</span>}
                <h4>{n.title}</h4>
                <div className="meta">{nameOf(n.created_by)} · {fmt(n.created_at)} · read by {onTeamRead} of {current.length}</div>
              </div>
              {mineToChange && (
                <span className="teamacts">
                  <button className="btn ghost small" onClick={async () => {
                    try { await pinNotice(n.id, !n.pinned_at); await refreshNotices(); toast(n.pinned_at ? 'Unpinned.' : 'Pinned above the rest.'); } catch (e) { toast(e.message); }
                  }}>{n.pinned_at ? 'Unpin' : 'Pin'}</button>
                  <button className="btn ghost small" onClick={() => setModal({ kind: 'notice', notice: n, files: nFiles })}>Edit</button>
                  <button className="btn ghost small danger" onClick={async () => {
                    if (!(await confirmAction({ title: `Delete "${n.title}"?`, body: 'It comes off the team page, with its files. This cannot be undone.' }))) return;
                    try { await deleteItem(n.id); await refreshNotices(); toast('Deleted.'); } catch (e) { toast(e.message); }
                  }}>Delete</button>
                </span>
              )}
            </div>
            {n.body && <Rich text={n.body} />}
            <Attachments files={nFiles} compact />
          </article>
        );
      })}

      {ctx.org.rhythms_enabled && (
        <>
          <div className="sectionhead" style={{ marginTop: 18 }}>
            <h3>Rhythms</h3>
            <span className="note">{ctx.canLead && onNewRhythm && <button className="btn ghost small" onClick={() => onNewRhythm(team.id)}>New rhythm</button>}</span>
          </div>
          {rhythms.length ? (
            <div className="rowlist">
              {rhythms.map((r) => {
                const next = nextOccurrence(r, undefined, ctx.activity?.iterations ?? []);
                return (
                  <div key={r.id} className="row">
                    <div>
                      <div className="t">{r.name}</div>
                      <div className="s">{scheduleWords(r)}{next ? ` · next ${fmt(next)}` : ''}</div>
                    </div>
                    <button className="btn ghost small" onClick={() => onOpenRhythm?.(r.id)}>Open</button>
                  </div>
                );
              })}
            </div>
          ) : <p className="meta">No rhythm yet. A rhythm for this team invites whoever is on it.</p>}
        </>
      )}

      <div className="two teamcols">
        <div>
          <div className="sectionhead"><h3>People ({current.length})</h3></div>
          <div className="rowlist">
            {current.map((m) => {
              const p = ctx.people.find((x) => x.user_id === m.user_id);
              return (
                <div key={m.id} className="row">
                  <div className="who2">
                    <Avatar person={p} name={p?.display_name} size={26} />
                    <div>
                      <div className="t">{p?.display_name ?? 'Someone'}</div>
                      <div className="s">Since {fmt(m.joined_on)}{m.added_by ? ` · added by ${nameOf(m.added_by)}` : ''}</div>
                    </div>
                  </div>
                  {canAdd && m.user_id !== ctx.userId && (
                    <button className="btn ghost small" disabled={busy}
                      onClick={() => run(() => removeFromTeam(m), `${p?.display_name ?? 'They'} are off ${team.name}.`)}>Remove</button>
                  )}
                </div>
              );
            })}
          </div>
          {canAdd && (
            <select className="field inline" style={{ marginTop: 8 }} value="" disabled={busy} aria-label={`Add someone to ${team.name}`}
              onChange={(e) => e.target.value && run(() => addToTeam(ctx.org.id, team.id, e.target.value),
                `${nameOf(e.target.value)} is on ${team.name} now. They'll see it on their name badge.`)}>
              <option value="">Add someone…</option>
              {ctx.people.filter((p) => p.in_org && !current.some((m) => m.user_id === p.user_id))
                .map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
            </select>
          )}
          {past.length > 0 && <p className="meta" style={{ marginTop: 8 }}>Before: {past.map((m) => `${nameOf(m.user_id)} (${fmt(m.joined_on)} to ${fmt(m.left_on)})`).join(', ')}</p>}
        </div>
        <div>
          <div className="sectionhead"><h3>Open items ({items.length})</h3></div>
          {items.length ? (
            <div className="rowlist">
              {items.map((i) => (
                <div key={i.id} className="row">
                  <div>
                    <div className="t"><Tag>{labels[i.kind]?.one ?? i.kind}</Tag> {i.title}</div>
                    <div className="s">{nameOf(i.owner_id)}{i.due_on ? ` · due ${fmt(i.due_on)}` : ''}</div>
                  </div>
                </div>
              ))}
            </div>
          ) : <p className="meta">Nothing open is on this team. A team item is one whose "Who can see it" is this team.</p>}

          <div className="sectionhead" style={{ marginTop: 16 }}><h3>Sessions</h3></div>
          {sessions.length ? (
            <div className="rowlist">
              {sessions.map((it) => (
                <div key={it.id} className="row">
                  <div>
                    <div className="t">{it.system?.name ?? it.ritual?.name ?? 'A run'}</div>
                    <div className="s">{fmt(it.held_at)}{it.recorded_by_name ? ` · ${it.recorded_by_name}` : ''}</div>
                  </div>
                  <button className="btn ghost small" onClick={() => ctx.openRecord('iteration', it.id)}>Recap</button>
                </div>
              ))}
            </div>
          ) : <p className="meta">No sessions credited to this team yet.</p>}

          {files.length > 0 && (
            <>
              <div className="sectionhead" style={{ marginTop: 16 }}><h3>Files</h3></div>
              <Attachments files={files} compact />
            </>
          )}
        </div>
      </div>

      {modal?.kind === 'notice' && (
        <NoticeForm ctx={ctx} team={team} notice={modal.notice} existing={modal.files ?? []} toast={toast}
          onClose={() => setModal(null)} onDone={async () => { setModal(null); await refreshNotices(); }} />
      )}
      {modal?.kind === 'edit' && <TeamEdit team={team} toast={toast} onClose={() => setModal(null)}
        onDone={async () => { setModal(null); await ctx.refreshTeams(); }} />}
      {modal?.kind === 'archive' && <TeamArchive ctx={ctx} team={team} openCount={items.length} toast={toast}
        onClose={() => setModal(null)} onDone={async () => { setModal(null); await ctx.refreshTeams(); await ctx.refreshItems(); onBack(); }} />}
    </section>
  );
}

function NoticeForm({ ctx, team, notice, existing, toast, onClose, onDone }) {
  const labels = labelsFor(ctx.org);
  const [title, setTitle] = useState(notice?.title ?? '');
  const [body, setBody] = useState(notice?.body ?? '');
  const [pinned, setPinned] = useState(!!notice?.pinned_at);
  const [files, setFiles] = useState([]);
  const [removeIds, setRemoveIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await saveNotice(ctx.org.id, { id: notice?.id ?? null, teamId: team.id, title, body, pinned, addFiles: files, removeFileIds: removeIds });
      toast(notice ? 'Saved.' : `Posted to ${team.name}. Its people will see it on their name badge.`);
      await onDone();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={notice ? `Edit ${labels.notice.one.toLowerCase()}` : `${labels.notice.one} to ${team.name}`} onClose={onClose} wide
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy || !title.trim()}>{busy ? 'Saving…' : notice ? 'Save' : 'Post'}</button>
      </>}>
      <label className="fl" htmlFor="nt-title">Title</label>
      <input id="nt-title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Match-day plan for Dec 15" />
      <label className="fl">What everyone on the team should know</label>
      <RichTextArea value={body} onChange={setBody} rows={6} />
      <FileEditor id="nt-files" existing={existing} removeIds={removeIds} setRemoveIds={setRemoveIds} files={files} setFiles={setFiles}
        label="Files or pictures, optional" />
      <label className="checkrow">
        <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
        <span>Pin it above the other {labels.notice.many.toLowerCase()}</span>
      </label>
    </Modal>
  );
}

function TeamEdit({ team, toast, onClose, onDone }) {
  const [f, setF] = useState({ name: team.name, purpose: team.purpose ?? '', isPrivate: !!team.private });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await updateTeam(team.id, f); toast('Saved.'); await onDone(); } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Edit ${team.name}`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={save} disabled={busy || !f.name.trim()}>Save</button></>}>
      <label className="fl" htmlFor="te-name">Name</label>
      <input id="te-name" type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <label className="fl" htmlFor="te-purpose">Why it exists, in a line</label>
      <input id="te-purpose" type="text" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />
      <label className="checkrow">
        <input type="checkbox" checked={f.isPrivate} onChange={(e) => setF({ ...f, isPrivate: e.target.checked })} />
        <span>Private: only its people see it</span>
      </label>
    </Modal>
  );
}

function TeamArchive({ ctx, team, openCount, toast, onClose, onDone }) {
  const others = ctx.teams.filter((t) => t.id !== team.id);
  const [move, setMove] = useState(openCount ? 'org' : 'keep');
  const [to, setTo] = useState(others[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const n = await archiveTeam(team.id, move, move === 'team' ? to : null);
      toast(`${team.name} is archived${n ? `, and ${n} open ${n === 1 ? 'item' : 'items'} moved` : ''}. Its page and records stay.`);
      await onDone();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Archive ${team.name}?`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={go} disabled={busy || (move === 'team' && !to)}>Archive</button></>}>
      <p>It comes off the Teams list and people's teams. Its sessions, {labelsFor(ctx.org).notice.many.toLowerCase()} and records stay, and everyone keeps the credit they earned on it.</p>
      {openCount > 0 ? (
        <>
          <label className="fl" htmlFor="ta-move">Its {openCount} open {openCount === 1 ? 'item' : 'items'}</label>
          <select id="ta-move" className="field" value={move} onChange={(e) => setMove(e.target.value)}>
            <option value="org">Make them org items, seen by everyone</option>
            {others.length > 0 && <option value="team">Move them to another team</option>}
            <option value="keep">Leave them on this team</option>
          </select>
          {move === 'team' && (
            <select className="field" style={{ marginTop: 8 }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Which team">
              {others.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
        </>
      ) : <p className="meta">It has no open items.</p>}
    </Modal>
  );
}
