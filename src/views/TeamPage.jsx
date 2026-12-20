import React, { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/icons.jsx';
import { setOnScreen } from '../lib/sessionScope.js';
import { Modal, Avatar, Tag, useToast, confirmAction, confirmDelete, BackLink, CheckOption, ItemHead, Pencil } from '../components/ui.jsx';
import PersonPicker from '../components/PersonPicker.jsx';
import { Rich, RichTextArea } from '../components/RichText.jsx';
import { FileEditor } from '../components/records.jsx';
import { Attachments } from './Details.jsx';
import { labelsFor, isOpen } from '../lib/itemCore.js';
import { teamNotices } from '../lib/teams.js';
import { fmtDay } from '../lib/dates.js';
import { ItemDialog, ItemList } from '../components/items.jsx';
import { RhythmList } from './Rhythms.jsx';
import {
  addToTeam, removeFromTeam, updateTeam, saveNotice, pinNotice, deleteItem,
  listItemFiles, listNoticeReads, markNoticesRead, archiveTeam, deleteTeam, listJoinRequests, askToJoin, dropJoinRequest,
  listTeamCards, makeTeamCard
} from '../lib/api.js';

const fmt = fmtDay;

const monthWord = (m) => new Date(`${m}T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; };

/**
 * What the record says: once a month, three patterns and one suggestion from
 * the team's own record, written by Miles. Earlier months on request.
 */
function RecordCard({ ctx, team, canAsk, toast }) {
  const [cards, setCards] = useState(null);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const load = () => listTeamCards(team.id).then(setCards).catch(() => setCards([]));
  useEffect(() => { load(); setAt(0); }, [team.id]);
  if (cards === null) return null;
  const c = cards[at];
  const missing = !cards.some((x) => x.month === lastMonth());
  async function ask() {
    setBusy(true);
    try {
      const r = await makeTeamCard(team.id);
      if (!r.card) toast(r.reason ?? 'No card for last month.');
      await load(); setAt(0);
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }
  if (!c && !(canAsk && missing)) return null;
  return (
    <>
      <div className="sectionhead" style={{ marginTop: 18 }}>
        <h3>What the record says{c ? ` · ${monthWord(c.month)}` : ''}</h3>
        <span className="note">
          {cards.length > 1 && (
            <select className="field inline mini" aria-label="Month" value={at} onChange={(e) => setAt(Number(e.target.value))}>
              {cards.map((x, i) => <option key={x.id} value={i}>{monthWord(x.month)}</option>)}
            </select>
          )}
          {canAsk && missing && <button type="button" className="capadd" disabled={busy} onClick={ask}>{busy ? 'Miles is reading…' : `Write ${monthWord(lastMonth())}`}</button>}
        </span>
      </div>
      {c ? (
        <div className="recordcard">
          <ol>{(c.patterns ?? []).map((p, i) => <li key={i}>{p}</li>)}</ol>
          {c.suggestion && <p className="recordtry"><b>Try this</b> {c.suggestion}</p>}
          <div className="meta"><img className="milesmark" src="/miles.webp" alt="" /> Written by Miles from {team.name}'s sessions, items and follow-through. About the team, never one person.</div>
        </div>
      ) : <p className="meta">Once a month Miles reads {team.name}'s record (sessions, items raised, follow-through) and writes three patterns and one suggestion.</p>}
    </>
  );
}

/**
 * Add people by picture and name: a search box over everyone in the org not
 * already on the team. Each click adds one, and they drop off the list.
 */
export function AddPeople({ ctx, team, onTeam, busy, onAdd, label = 'Add people' }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="btn ghost small" onClick={() => setOpen(true)}>{label}</button>;
  return (
    <div className="addpeoplehead">
      <PersonPicker ctx={ctx} exclude={onTeam} onPick={onAdd} disabled={busy} autoFocus placeholder="Find someone to add…" label={`Find someone to add to ${team.name}`} />
      <button type="button" className="btn ghost small" onClick={() => setOpen(false)}>Done</button>
    </div>
  );
}

/**
 * A team's own page, with no tabs of its own: who's on it under its name,
 * then notices, open items, its rhythms, its sessions (searched and filtered
 * as on Calendar), then its people and the files shared in its notices.
 */
export default function TeamPage({ ctx, teamId, onBack, onOpenRhythm, onStartNow, onNewRhythm, sessions = null }) {
  const toast = useToast();
  const team = (ctx.allTeams ?? ctx.teams).find((t) => t.id === teamId);
  // Miles starts from this team while its page is open.
  useEffect(() => setOnScreen({ team: teamId }), [teamId]);
  const [files, setFiles] = useState([]);
  const [reads, setReads] = useState([]);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [openItem, setOpenItem] = useState(null);   // an item, or { seed } for a new one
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
  const [adding, setAdding] = useState(false);
  // Asking to join a closed team.
  const [requests, setRequests] = useState([]);
  const loadRequests = () => listJoinRequests(ctx.org.id).then((r) => setRequests(r.filter((x) => x.team_id === teamId))).catch(() => setRequests([]));
  useEffect(() => { loadRequests(); }, [teamId]);
  const asked = requests.some((x) => x.user_id === ctx.userId);
  // Delete for good, only once archived, for admins and up.
  const removeTeam = async () => {
    const how = await confirmDelete({ name: team.name, canArchive: false, body: 'Its notices and items stay with the organization; Value awards given to the team come off its wall.' });
    if (how !== 'delete') return;
    try { await deleteTeam(team.id); toast(`${team.name} is deleted.`); await ctx.refreshTeams(); onBack(); } catch (e) { toast(e.message); }
  };
  const exec = !!ctx.org.execute_enabled;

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
    .filter((i) => i.team_id === teamId && i.kind !== 'notice')
    .sort((a, b) => a.kind.localeCompare(b.kind) || String(a.due_on ?? '9').localeCompare(String(b.due_on ?? '9'))), [ctx.items, teamId]);
  // Only rhythms for this team: one for chosen people, the org or another team stays off, wherever it was made.
  const rhythms = (ctx.rhythms ?? []).filter((r) => r.audience === 'team' && r.team_id === teamId);

  if (!team) {
    return (
      <section>
        <BackLink onClick={onBack}>Back to all teams</BackLink>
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
  const seedFor = (kind) => ({ kind, level: 'team', team_id: team.id, title: '', behavior_ids: [] });

  return (
    <section className="teampage">
      <ItemHead back={onBack} backLabel="Back to all teams" marker="Teams · Team"
        title={<>{team.name}{canManage && <button type="button" className="pencil" title="Rename it and say what it's for" aria-label="Edit the team's name and description" onClick={() => setModal({ kind: 'edit' })}><Pencil /></button>}</>}
        pills={<>
          {team.private && <Tag type="plain">Private</Tag>}
          {team.closed && <Tag type="plain">Ask to join</Tag>}
          {team.archived && <Tag type="warn">Archived</Tag>}
        </>}
        actions={<>
          {(canPost || ctx.canLead) && onStartNow && !team.archived && <button className="btn small" onClick={() => onStartNow(team.id)}>Start a Session</button>}
          {!ctx.isSuper && !me && !team.private && !team.archived && (team.closed
            ? (asked
              ? <button className="btn ghost small" disabled={busy} onClick={() => run(() => dropJoinRequest(team.id, ctx.userId).then(loadRequests), 'Your request is withdrawn.')}>Asked · withdraw</button>
              : <button className="btn small" disabled={busy} onClick={() => run(() => askToJoin(ctx.org.id, team.id).then(loadRequests), `You asked to join ${team.name}.`)}>Ask to join</button>)
            : <button className="btn small" disabled={busy} onClick={() => run(() => addToTeam(ctx.org.id, team.id, ctx.userId), `You joined ${team.name}.`)}>Join</button>)}
          {canManage && !team.archived && <button className="btn ghost small" onClick={() => setModal({ kind: 'archive' })}>Archive</button>}
          {team.archived && ctx.canEdit && (
            <button className="btn ghost small" disabled={busy} onClick={() => run(() => updateTeam(team.id, { archived: false }), `${team.name} is restored.`)}>Restore</button>
          )}
          {team.archived && ctx.canEdit && <button className="btn ghost small danger" disabled={busy} onClick={removeTeam}>Delete</button>}
        </>} />
      <p className="meta">Started {fmt(team.created_at)}{team.created_by ? ` by ${nameOf(team.created_by)}` : ''}</p>
      {team.purpose && <p className="lede">{team.purpose}</p>}
      <div className="people teamfaces" aria-label={`On ${team.name}`}>
        {current.map((m) => {
          const p = ctx.people.find((x) => x.user_id === m.user_id);
          return <span key={m.id} title={p?.display_name ?? 'Someone'}><Avatar person={p} name={p?.display_name} size={30} /></span>;
        })}
        <span className="meta">{current.length} {current.length === 1 ? 'person' : 'people'}{me ? " · you're on it" : ''}</span>
      </div>

      <div className="sectionhead">
        <h3>{labels.notice.many} ({notices.length})</h3>
        {canPost && <span className="note"><button type="button" className="capadd" onClick={() => setModal({ kind: 'notice' })}>+ {labels.notice.one}</button></span>}
      </div>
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
                  <button className="btn ghost small" onClick={() => setModal({ kind: 'notice', notice: n, files: nFiles })}><Icon name="pencil" size={14} /> Edit</button>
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

      <RecordCard ctx={ctx} team={team} canAsk={ctx.canLead || current.some((m) => m.user_id === ctx.userId)} toast={toast} />

      <div className="sectionhead" style={{ marginTop: 18 }}>
        <h3>Open items ({items.filter((i) => !i.archived && isOpen(i)).length})</h3>
        {exec && canPost && (
          <span className="note caprow">
            <span className="meta">Add to {team.name}:</span>
            {['issue', 'decision', 'commitment'].map((k) => (
              <button key={k} type="button" className="capadd" onClick={() => setOpenItem({ seed: seedFor(k) })}>+ {labels[k].one}</button>
            ))}
          </span>
        )}
      </div>
      {items.length
        ? <ItemList ctx={ctx} items={items} labels={labels} onOpen={setOpenItem} />
        : <p className="meta">Nothing is on this team yet. A team item is one whose "Who can see it" is this team.</p>}

      {ctx.org.rhythms_enabled && (
        <>
          <div className="sectionhead" style={{ marginTop: 18 }}>
            <h3>Rhythms ({rhythms.filter((r) => !r.archived).length})</h3>
            <span className="note">{ctx.canLead && onNewRhythm && <button type="button" className="capadd" onClick={() => onNewRhythm(team.id)}>+ Rhythm</button>}</span>
          </div>
          <RhythmList ctx={ctx} rhythms={rhythms} teamId={team.id} onOpen={(id) => onOpenRhythm?.(id)}
            empty={`No rhythm for ${team.name} yet. A rhythm whose "Who it's for" is this team shows here and invites whoever is on it.`} />
        </>
      )}

      {sessions}

      <div className="two teamcols">
        <div>
          <div className="sectionhead" style={{ marginTop: 18 }}>
            <h3>People ({current.length})</h3>
            {canAdd && <span className="note"><button type="button" className="capadd" aria-pressed={adding} onClick={() => setAdding(!adding)}>+ People</button></span>}
          </div>
          {canAdd && requests.length > 0 && (
            <div className="rowlist" style={{ marginBottom: 8 }}>
              {requests.map((x) => (
                <div key={x.id} className="row">
                  <div className="who2"><Avatar person={ctx.people.find((p) => p.user_id === x.user_id)} name={nameOf(x.user_id)} size={22} /><span><b>{nameOf(x.user_id)}</b> <span className="meta">asked to join · {fmt(x.asked_at)}</span></span></div>
                  <span className="btnrow" style={{ margin: 0 }}>
                    <button className="btn small" disabled={busy} onClick={() => run(() => addToTeam(ctx.org.id, team.id, x.user_id).then(() => dropJoinRequest(team.id, x.user_id)).then(loadRequests), `${nameOf(x.user_id)} is on ${team.name} now.`)}>Add</button>
                    <button className="btn ghost small" disabled={busy} onClick={() => run(() => dropJoinRequest(team.id, x.user_id).then(loadRequests), 'Declined.')}>Decline</button>
                  </span>
                </div>
              ))}
            </div>
          )}
          {canAdd && adding && (
            <div className="addpeoplehead" style={{ marginBottom: 8 }}>
              <PersonPicker ctx={ctx} exclude={new Set(current.map((m) => m.user_id))} onPick={(p) => run(() => addToTeam(ctx.org.id, team.id, p.user_id), `${p.display_name} is on ${team.name} now. They'll see it on their name badge.`)}
                disabled={busy} autoFocus placeholder="Find someone to add…" label={`Find someone to add to ${team.name}`} />
              <button type="button" className="btn ghost small" onClick={() => setAdding(false)}>Done</button>
            </div>
          )}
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
                      onClick={() => run(() => removeFromTeam(m), `${p?.display_name ? `${p.display_name} is` : 'They are'} off ${team.name}.`)}>Remove</button>
                  )}
                </div>
              );
            })}
          </div>
          {past.length > 0 && <p className="meta" style={{ marginTop: 8 }}>Before: {past.map((m) => `${nameOf(m.user_id)} (${fmt(m.joined_on)} to ${fmt(m.left_on)})`).join(', ')}</p>}
        </div>
        <div>
          {files.length > 0 && (
            <>
              <div className="sectionhead" style={{ marginTop: 18 }}><h3>Files</h3></div>
              <Attachments files={files} compact />
            </>
          )}
        </div>
      </div>

      {modal?.kind === 'notice' && (
        <NoticeForm ctx={ctx} team={team} notice={modal.notice} existing={modal.files ?? []} toast={toast}
          onClose={() => setModal(null)} onDone={async () => { setModal(null); await refreshNotices(); }} />
      )}
      {modal?.kind === 'edit' && <TeamEdit ctx={ctx} team={team} toast={toast} onClose={() => setModal(null)} onDone={async () => { setModal(null); await ctx.refreshTeams(); }} />}
      {modal?.kind === 'archive' && <TeamArchive ctx={ctx} team={team} openCount={items.length} toast={toast}
        onClose={() => setModal(null)} onDone={async () => { setModal(null); await ctx.refreshTeams(); await ctx.refreshItems(); onBack(); }} />}
      {openItem && (
        <ItemDialog ctx={ctx} item={openItem.seed ? null : openItem} seed={openItem.seed} strategy={ctx.strategy} items={ctx.items}
          onClose={() => setOpenItem(null)} onSaved={() => ctx.refreshItems()} />
      )}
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
      <CheckOption on={pinned} set={setPinned}>Pin it above the other {labels.notice.many.toLowerCase()}</CheckOption>
    </Modal>
  );
}

export function TeamEdit({ ctx = null, team, toast, onClose, onDone }) {
  const [f, setF] = useState({ name: team.name, purpose: team.purpose ?? '', isPrivate: !!team.private, closed: !!team.closed });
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
      <label className="fl" htmlFor="te-purpose">A brief description: why it exists</label>
      <input id="te-purpose" type="text" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />
      <CheckOption on={f.isPrivate} set={(v) => setF({ ...f, isPrivate: v })}>Private: only its people see it</CheckOption>
      {ctx?.canLead && <CheckOption on={f.closed} set={(v) => setF({ ...f, closed: v })}>Closed to joining: people ask, and whoever adds people says yes</CheckOption>}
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
