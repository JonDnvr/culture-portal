import React, { useState } from 'react';
import { Modal, useToast, Avatar } from './ui.jsx';
import PersonPicker, { pickablePeople, pickableTeams } from './PersonPicker.jsx';
import { sendRhythmEmail, roundEdit, closeAsync } from '../lib/api.js';
import { fmtDay } from '../lib/dates.js';

/**
 * A Decide Async round, on the item itself (R10.7 phase 3). The strip tops the
 * Proposals box; the menu sits in the item's header. Proposals, support,
 * concerns and comments all count as input.
 */

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const endOf = (date) => new Date(`${date}T17:00:00`).toISOString();
const emailOf = (ctx, uid) => (ctx.people ?? []).find((p) => p.user_id === uid)?.email;
const personOf = (ctx, uid) => (ctx.people ?? []).find((p) => p.user_id === uid);

/** "input by Fri, Dec 19 · 5 of 7 in · Jordan P. chooses after", with who is in. */
export function RoundStrip({ ctx, rec }) {
  const r = rec.round;
  if (!r) return null;
  const asked = r.invited ?? [];
  const done = asked.filter((i) => i.in).length;
  const due = r.until && new Date(r.until).getTime() <= Date.now();
  const open = (rec.proposals ?? []).filter((p) => p.state === 'open');
  // The date has come, or everyone is in: the owner chooses now (R10.8).
  const ready = rec.can_choose && open.length > 0 && (due || (asked.length > 0 && done === asked.length));
  function chooseNow() {
    const top = [...open].sort((a, b) => (b.totals?.support ?? 0) - (a.totals?.support ?? 0))[0];
    window.dispatchEvent(new CustomEvent('cp-choose', { detail: { recId: rec.id, proposalId: top.id } }));
  }
  return (
    <div className="threadround">
      {r.note && <div className="threadroundq"><b>The question:</b> {String(r.note).replace(/<[^>]+>/g, ' ').slice(0, 400)}</div>}
      {ready && <div className="threadroundready"><span>{due ? 'The date has come.' : 'Everyone has weighed in.'} Choose a proposal to close the round.</span><button type="button" className="btn small" onClick={chooseNow}>Choose now</button></div>}
      <span><b>Asked for proposals</b> · by {fmtDay(r.until)} · {done} of {asked.length} in · {r.chooser_name ?? 'The owner'} chooses after</span>
      <span className="threadavatars">
        {asked.map((i) => (
          <span key={i.user_id} className={i.in ? 'in' : 'out'} title={`${i.name ?? 'Someone'}${i.in ? ' has weighed in' : ' has not yet'}`}>
            <Avatar person={personOf(ctx, i.user_id)} name={i.name} size={22} />
          </span>
        ))}
      </span>
      <span className="meta">Propose something, support a proposal, raise a concern or comment: each counts as weighing in.</span>
    </div>
  );
}

/** The header button while a round is open: Open, and what you can do to it. */
export function RoundMenu({ ctx, rec, reload, onWrite, onClose }) {
  const toast = useToast();
  const r = rec.round;
  const [open, setOpen] = useState(false);
  const [dlg, setDlg] = useState(null);
  if (!r) return null;
  const out = (r.invited ?? []).filter((i) => !i.in);
  const lead = r.can_lead || rec.can_choose;

  async function remind() {
    setOpen(false);
    const to = out.map((i) => emailOf(ctx, i.user_id)).filter(Boolean);
    if (!to.length) return toast('Everyone asked has weighed in.');
    try { const res = await sendRhythmEmail({ asyncId: r.id, to, remind: true }); toast(res?.sent ? `Reminded ${res.sent}.` : 'Nobody could be emailed.'); } catch (e) { toast(e.message); }
  }
  function closeAndChoose() {
    setOpen(false);
    const first = (rec.proposals ?? []).some((p) => p.state === 'open');
    if (first) {
      // Opens the Choose form on the proposal with the most support.
      const top = [...rec.proposals].filter((p) => p.state === 'open').sort((a, b) => (b.totals?.support ?? 0) - (a.totals?.support ?? 0))[0];
      onClose?.('proposals');
      window.dispatchEvent(new CustomEvent('cp-choose', { detail: { recId: rec.id, proposalId: top.id } }));
    }
    else onWrite?.();
  }
  const anyOpen = (rec.proposals ?? []).some((p) => p.state === 'open');
  async function closeOnly() {
    setOpen(false);
    try { await closeAsync(r.id); toast('Closed. Proposals still open can be chosen later.'); await ctx.refreshActivity?.(); reload(); } catch (e) { toast(e.message); }
  }
  return (
    <span className="threadmenuwrap">
      <button type="button" className="btn ghost" aria-expanded={open} onClick={() => setOpen(!open)} title="This round is open for input">
        Asked for proposals ▾
      </button>
      {open && (
        <div className="threadmenu" role="menu">
          <div className="meta">Input by {fmtDay(r.until)} · {(r.invited ?? []).filter((i) => i.in).length} of {(r.invited ?? []).length} in</div>
          {lead && <>
            <button type="button" role="menuitem" onClick={remind}>Remind the people who haven't answered</button>
            <button type="button" role="menuitem" onClick={() => { setOpen(false); setDlg('more'); }}>Ask more people</button>
            <button type="button" role="menuitem" onClick={() => { setOpen(false); setDlg('date'); }}>Move the date</button>
            {rec.can_choose && (anyOpen || onWrite) && <button type="button" role="menuitem" onClick={closeAndChoose}>Close it now and choose</button>}
            {!onWrite && <button type="button" role="menuitem" onClick={closeOnly}>Close it without choosing</button>}
          </>}
        </div>
      )}
      {dlg === 'more' && <AskMore ctx={ctx} rec={rec} onDone={(ok) => { setDlg(null); if (ok) reload(); }} />}
      {dlg === 'date' && <MoveDate rec={rec} onDone={(ok) => { setDlg(null); if (ok) reload(); }} />}
    </span>
  );
}

function AskMore({ ctx, rec, onDone }) {
  const toast = useToast();
  const r = rec.round;
  const have = new Set([...(r.invited ?? []).map((i) => i.user_id), r.chooser]);
  const [ids, setIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const add = (u) => setIds((xs) => (xs.includes(u) || have.has(u) ? xs : [...xs, u]));
  async function go() {
    if (!ids.length) return toast('Pick at least one person.');
    setBusy(true);
    try {
      await roundEdit(r.id, { add: ids });
      const to = ids.map((u) => emailOf(ctx, u)).filter(Boolean);
      const res = to.length ? await sendRhythmEmail({ asyncId: r.id, to }).catch(() => null) : null;
      toast(res?.sent ? `Asked ${res.sent} more.` : 'Added. Nobody could be emailed.');
      onDone(true);
    } catch (e) { toast(e.message); setBusy(false); }
  }
  return (
    <Modal title="Ask more people" onClose={() => onDone(false)}
      footer={<><button className="btn ghost" onClick={() => onDone(false)}>Cancel</button><button className="btn" onClick={go} disabled={busy}>{busy ? 'Asking…' : `Ask ${ids.length || ''}`.trim()}</button></>}>
      {ids.length > 0 && (
        <div className="pchips">
          {ids.map((u) => (
            <span key={u} className="pchip">{personOf(ctx, u)?.display_name ?? 'Someone'}
              <button type="button" className="x" aria-label="Remove" onClick={() => setIds((xs) => xs.filter((x) => x !== u))}>×</button></span>
          ))}
        </div>
      )}
      <PersonPicker ctx={ctx} people={pickablePeople(ctx)} exclude={new Set([...have, ...ids])} onPick={(p) => add(p.user_id)}
        teams={pickableTeams(ctx)} onTeam={(t) => t.ids.forEach(add)} placeholder="Add someone or a team…" label="Ask more people" />
    </Modal>
  );
}

function MoveDate({ rec, onDone }) {
  const toast = useToast();
  const r = rec.round;
  const [date, setDate] = useState(r.until ? iso(new Date(r.until)) : iso(new Date()));
  async function go() {
    if (endOf(date) <= new Date().toISOString()) return toast('Pick a date still to come.');
    try { await roundEdit(r.id, { until: endOf(date) }); toast(`Input now by ${fmtDay(date)}.`); onDone(true); } catch (e) { toast(e.message); }
  }
  return (
    <Modal title="Move the date" onClose={() => onDone(false)}
      footer={<><button className="btn ghost" onClick={() => onDone(false)}>Cancel</button><button className="btn" onClick={go}>Move it</button></>}>
      <label className="fl" htmlFor="rd-date">Input by</label>
      <input id="rd-date" type="date" className="field" value={date} min={iso(new Date())} onChange={(e) => setDate(e.target.value)} />
    </Modal>
  );
}
