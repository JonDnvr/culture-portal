import React, { useEffect, useState } from 'react';
import { Modal, useToast, Avatar } from './ui.jsx';
import PersonPicker, { pickablePeople, pickableTeams } from './PersonPicker.jsx';
import { RichTextArea } from './RichText.jsx';
import { IssueCloseDialog, labelsFor, personName } from './items.jsx';
import { saveItem } from '../lib/execute.js';
import { startDecideAsync, decidePrompts, decideSummary, sendDecided, reopenDecide, sendRhythmEmail, closeAsync, updateMeasure, saveStrategy } from '../lib/api.js';

/**
 * Decide Async (R10.2). Anyone can ask for written input on any item: the
 * people asked comment by replying to the email or on the site. For an issue
 * its owner decides, with the close prompts an issue already has, once the
 * input is in; the issue then closes and everyone asked hears the decision.
 */
export const decideWord = () => 'Ask for proposals';

/** A measure or theme in an item's shape, for Ask for input. */
export const measureAsItem = (m) => ({ id: m.id, kind: 'measure', title: m.name, body: m.note ?? '', owner_id: m.owner_id ?? null, state: m.active === false ? 'done' : 'open' });
export const themeAsItem = (t) => ({ id: t.id, kind: 'theme', title: t.title, body: t.description ?? '', owner_id: t.owner_id ?? null, state: t.active === false ? 'done' : 'open' });
const ABOUT_COL = { measure: 'about_measure_id', theme: 'about_theme_id' };
const aboutCol = (kind) => ABOUT_COL[kind] ?? 'about_item_id';

/** What a run is about (an item, a measure or a theme), in an item's shape; null when it isn't about one. */
export function aboutOfRun(ctx, it) {
  if (it?.about_item_id) return (ctx.items ?? []).find((x) => x.id === it.about_item_id) ?? null;
  if (it?.about_measure_id) { const m = (ctx.measures ?? []).find((x) => x.id === it.about_measure_id); return m ? measureAsItem(m) : null; }
  if (it?.about_theme_id) { const t = (ctx.strategy?.themes ?? []).find((x) => x.id === it.about_theme_id); return t ? themeAsItem(t) : null; }
  return null;
}

/** The Ask for input button for a measure or theme dialog, as items have it. */
export function AskForInputButton({ item, onClose }) {
  if (!item?.id || item.state === 'done') return null;
  return (
    <button className="btn ghost" title="Ask people to propose, support or comment by a date"
      onClick={() => { onClose?.(); window.dispatchEvent(new CustomEvent('cp-decide-async', { detail: { item } })); }}>
      Ask for proposals
    </button>
  );
}

const atFive = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(17, 0, 0, 0); return d; };
const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const endOf = (date) => new Date(`${date}T17:00:00`).toISOString();

/**
 * Miles's prompts as lines to fill in, in the description's own marks
 * (**bold**, *italic*, a blank line between): "**Outcome wanted:** *what does good look like?*"
 */
const clean = (s) => s.replace(/[*_]/g, '').trim();
const promptMarks = (prompts) => prompts.map((p) => {
  const i = p.indexOf(':');
  return i > 0 && i < 40 ? `**${clean(p.slice(0, i))}:** *${clean(p.slice(i + 1))}*` : `*${clean(p)}*`;
}).join('\n\n');

/** Emails it to the people asked and the owner. */
async function emailIt(ctx, it, item, ids) {
  const to = [...new Set([...ids, item.owner_id])].map((u) => (ctx.people ?? []).find((p) => p.user_id === u)?.email).filter(Boolean);
  if (!to.length) return 0;
  const r = await sendRhythmEmail({ asyncId: it.id, to });
  return r?.sent ?? 0;
}

/** The Decide Async already open on an item, if any: one at a time. */
export const openDecideOn = (ctx, item) => (ctx.activity?.iterations ?? [])
  .find((it) => it[aboutCol(item.kind)] === item.id && it.status === 'open' && (!it.async_until || new Date(it.async_until) > new Date()));

/** Items (not measures or themes) carry the round on their own page. */
const onItem = (item) => !!item?.id;   // R10.9: themes and measures carry their round too
const threadKind = (item) => (item?.kind === 'measure' || item?.kind === 'theme' ? item.kind : 'item');
const openRound = (item) => window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind: threadKind(item), id: item.id, action: 'proposals' } }));

export function StartDecideAsync({ ctx, item, onClose }) {
  const running = openDecideOn(ctx, item);
  if (running) {
    return (
      <Modal title={`${decideWord(item)}: ${item.title}`} onClose={onClose}
        footer={<>
          <button className="btn ghost" onClick={onClose}>Close</button>
          <button className="btn" onClick={() => { onClose(); if (onItem(item)) { openRound(item); } else ctx.openLive?.(running.id); }}>Open it</button>
        </>}>
        <p className="confirmbody">One is already open on this, from {running.recorded_by_name ?? 'someone'}, with comments due {new Date(running.async_until).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. Only one runs at a time: add to that one, or wait until it closes.</p>
      </Modal>
    );
  }
  return <StartForm ctx={ctx} item={item} onClose={onClose} />;
}

function StartForm({ ctx, item, onClose }) {
  const toast = useToast();
  const labels = labelsFor(ctx.org);
  const issue = item.kind === 'issue';
  const word = (labels[item.kind]?.one ?? item.kind ?? 'item').toLowerCase();
  const chooser = item.kind === 'theme' ? 'an admin or champion' : `${personName(ctx, item.owner_id) || 'its owner'}, who owns it,`;
  const aWord = (w) => `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}`;
  const [ids, setIds] = useState([]);
  const [date, setDate] = useState(isoDate(atFive(3)));
  const [body, setBody] = useState(item.body ?? '');
  const [note, setNote] = useState('');
  const [miles, setMiles] = useState(null);     // { busy } | { why } | { off }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const owner = personName(ctx, item.owner_id) || 'its owner';
  const add = (u) => setIds((xs) => (xs.includes(u) ? xs : [...xs, u]));

  // The prompts and who to ask come back separately, so each shows as soon as it's ready.
  async function askMiles() {
    setMiles({ busy: true });
    const people = decidePrompts(item.id, 'people', item.kind).then((r) => {
      (r.people ?? []).forEach(add);
      if (r.why) setMiles((m) => ({ ...m, why: r.why }));
    }).catch(() => {});
    try {
      const r = await decidePrompts(item.id, 'prompts', item.kind);
      if (r.off) { setMiles({ off: true }); return; }
      if (r.prompts?.length) setBody((b) => [String(b ?? '').trim(), promptMarks(r.prompts)].filter(Boolean).join('\n\n'));
      setMiles((m) => ({ ...m, busy: false, n: r.prompts?.length ?? 0 }));
    } catch (e) { setMiles(null); setErr(e.message); }
    await people;
  }

  async function start() {
    setErr('');
    const asked = ids.filter((u) => u !== item.owner_id);
    if (!asked.length) return setErr('Ask at least one person for their input.');
    if (endOf(date) <= new Date().toISOString()) return setErr('Pick a date still to come.');
    setBusy(true);
    try {
      let fallback = null;
      if ((body ?? '') !== (item.body ?? '')) {
        try {
          if (item.kind === 'measure') await updateMeasure(item.id, { note: body });
          else if (item.kind === 'theme') await saveStrategy('themes', { id: item.id, description: body });
          else await saveItem(ctx.org.id, { id: item.id, body });
        }
        catch { fallback = body.replace(/<\/p>|<br>/g, '\n').replace(/<[^>]+>/g, '').trim(); }
      }
      const run = await startDecideAsync(ctx.org.id, { item: { ...item, body }, invited: asked, until: endOf(date), note: [note.trim(), fallback].filter(Boolean).join('\n\n') || null });
      if (!(ctx.allRituals ?? ctx.rituals).some((r) => r.id === run.ritual_id)) await ctx.reload?.();
      if (item.kind === 'measure' || item.kind === 'theme') { if ((body ?? '') !== (item.body ?? '')) await ctx.reload?.(); }
      else await ctx.refreshItems?.();
      const sent = await emailIt(ctx, run, item, asked).catch(() => 0);
      toast(sent ? `Asked ${sent}. It's in their Inbox and email.` : 'Started. It is in their Inbox; nobody could be emailed.');
      onClose();
      // On an item the round lives on the item: its Proposals and Activity (R10.8).
      if (onItem(item)) openRound(item);
      else ctx.openLive?.(run.id);
    } catch (e) { setErr(e.message); setBusy(false); }
  }

  const exclude = new Set([item.owner_id, ...ids]);
  return (
    <Modal title={`${decideWord(item)}: ${item.title}`} onClose={onClose} wide
      footer={<>
        {err && <span className="err">{err}</span>}
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={start} disabled={busy}>{busy ? 'Starting…' : `Ask ${ids.length || ''} for proposals`.replace('  ', ' ')}</button>
      </>}>
      <p className="meta">
        The people you ask weigh in on the {word} itself: they propose a solution, support one or raise a concern, or comment, here or by replying to the email. It reaches their Inbox too. When the date comes, <b>{chooser}</b> chooses a proposal: {issue ? <>the {labels.decision.one.toLowerCase()} and {labels.commitment.one.toLowerCase()} follow, and it closes.</> : <>{aWord(labels.commitment.one.toLowerCase())} follows to take it on.</>}
      </p>

      <div className="sectionhead" style={{ marginTop: 10 }}>
        <label className="fl" style={{ margin: 0 }}>Write it up</label>
        <span className="note"><button type="button" className="capadd" disabled={miles?.busy} onClick={askMiles}>
          <img className="milesmini" src="/miles.webp" alt="" /> {miles?.busy ? 'Miles is reading…' : 'Prompts from Miles'}
        </button></span>
      </div>
      <RichTextArea value={body} onChange={setBody} rows={6}
        placeholder={issue ? 'The issue, the outcome wanted, the options and the one you prefer, and who or what it touches.' : 'What you want input on, and what has been tried or decided so far.'} />
      {miles?.n > 0 && <p className="meta">Miles added {miles.n} prompt{miles.n === 1 ? '' : 's'} to fill in. Write over each in your own words.</p>}
      {miles?.off && <p className="meta">Miles isn't available just now. Write it up in your own words.</p>}

      <label className="fl">Who gives input</label>
      {ids.length > 0 && (
        <div className="pchips">
          {ids.map((u) => (
            <span key={u} className="pchip">
              <Avatar person={(ctx.people ?? []).find((p) => p.user_id === u)} size={18} /> {personName(ctx, u)}
              <button type="button" className="x" aria-label={`Remove ${personName(ctx, u)}`} onClick={() => setIds((xs) => xs.filter((x) => x !== u))}>×</button>
            </span>
          ))}
        </div>
      )}
      <PersonPicker ctx={ctx} people={pickablePeople(ctx)} exclude={exclude} onPick={(p) => add(p.user_id)}
        teams={pickableTeams(ctx)} onTeam={(t) => t.ids.filter((u) => u !== item.owner_id).forEach(add)}
        placeholder="Add someone or a team…" label="Who gives input" />
      {miles?.why && <p className="meta">Miles: {miles.why}</p>}

      <div className="tworow" style={{ marginTop: 10 }}>
        <div>
          <label className="fl" htmlFor="da-date">Weigh in by</label>
          <input id="da-date" type="date" className="field" value={date} min={isoDate(new Date())} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="fl" htmlFor="da-note">A note with the email, optional</label>
          <input id="da-note" className="field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why you're asking them" />
        </div>
      </div>
    </Modal>
  );
}

/**
 * Decide: Miles's summary of the comments, then the issue's close prompts.
 * Closing the issue closes the run and tells everyone asked.
 */
export function DecideDialog({ ctx, it, item, onDone }) {
  const toast = useToast();
  const [summary, setSummary] = useState(it.ai_summary ?? null);
  const [loading, setLoading] = useState(!it.ai_summary);
  useEffect(() => {
    decideSummary(it.id).then((r) => setSummary(r.summary ?? null)).catch(() => {}).finally(() => setLoading(false));
  }, [it.id]);
  const intro = (
    <>
      <div className="decidesum">
        <img className="milesmark" src="/miles.webp" alt="" />
        <span>{summary ?? (loading ? 'Miles is reading the comments…' : 'No summary: Miles has nothing to read yet, or is not available.')}</span>
      </div>
      <p className="confirmbody">Say what was decided and add the action item that follows. The {labelsFor(ctx.org).issue.one.toLowerCase()} closes, and everyone asked gets the decision by email.</p>
    </>
  );
  return (
    <IssueCloseDialog ctx={ctx} item={item} state="solved" title={`Decide "${item.title}"`} intro={intro} cancel="Not yet"
      onDone={async (ok) => {
        if (!ok) return onDone(false);
        try {
          await saveItem(ctx.org.id, { id: item.id, state: 'solved' });
          await closeAsync(it.id).catch(() => {});
          const r = await sendDecided(it.id).catch(() => null);
          await ctx.refreshItems?.();
          toast(r?.sent ? `Decided. ${r.sent} ${r.sent === 1 ? 'person gets' : 'people get'} the decision by email.` : 'Decided.');
          onDone(true);
        } catch (e) { toast(e.message); onDone(false); }
      }} />
  );
}

/** Keep it open: ask the same people again, by a new date. */
export function KeepOpenDialog({ ctx, it, item, onDone }) {
  const toast = useToast();
  const [date, setDate] = useState(isoDate(atFive(3)));
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await reopenDecide(it.id, endOf(date));
      const sent = await emailIt(ctx, it, item, it.live_invites ?? []).catch(() => 0);
      toast(`Open until ${date}.${sent ? ` Asked ${sent} again.` : ''}`);
      onDone(true);
    } catch (e) { toast(e.message); setBusy(false); }
  };
  return (
    <Modal title="Keep it open" onClose={() => onDone(false)}
      footer={<><button className="btn ghost" onClick={() => onDone(false)}>Cancel</button><button className="btn" onClick={go} disabled={busy}>Ask again</button></>}>
      <p className="confirmbody">Ask the same people again, with the comments so far kept. Add what's still open to the description first if it helps.</p>
      <label className="fl" htmlFor="ko-date">Comments by</label>
      <input id="ko-date" type="date" className="field" value={date} min={isoDate(new Date())} onChange={(e) => setDate(e.target.value)} />
    </Modal>
  );
}
