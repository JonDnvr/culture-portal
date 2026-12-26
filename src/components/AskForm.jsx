import React, { useState } from 'react';
import { useToast, Avatar, CheckOption } from './ui.jsx';
import PersonPicker, { pickablePeople, pickableTeams } from './PersonPicker.jsx';
import { RichTextArea } from './RichText.jsx';
import { labelsFor } from '../lib/itemCore.js';
import { roundAbout, PRACTICE_KINDS } from '../lib/socialKinds.js';
import { startDecideAsync, decidePrompts, sendRhythmEmail } from '../lib/api.js';

/** A measure or theme in an item's shape, for Ask for proposals. */
export const measureAsItem = (m) => ({ id: m.id, kind: 'measure', title: m.name, body: m.note ?? '', owner_id: m.owner_id ?? null, state: m.active === false ? 'done' : 'open' });
export const themeAsItem = (t) => ({ id: t.id, kind: 'theme', title: t.title, body: t.description ?? '', owner_id: t.owner_id ?? null, state: t.active === false ? 'done' : 'open' });
/** A behavior, ritual, system or rhythm in an item's shape. Nobody owns one: an admin or champion adopts, or whoever runs the rhythm. */
const practiceAsItem = (kind, r) => ({ id: r.id, kind, title: r.title ?? r.name, body: '', owner_id: null, state: r.archived ? 'done' : 'open' });
const isPractice = (item) => PRACTICE_KINDS.includes(item?.kind);
const PRACTICE_LIST = {
  behavior: (ctx) => ctx.behaviors, ritual: (ctx) => ctx.allRituals ?? ctx.rituals, system: (ctx) => ctx.allSystems ?? ctx.systems, rhythm: (ctx) => ctx.rhythms, value: (ctx) => ctx.values
};

/** What a run is about, in an item's shape; null when it isn't about one. */
export function aboutOfRun(ctx, it) {
  const a = roundAbout(it);
  if (!a) return null;
  if (a.kind === 'item') return (ctx.items ?? []).find((x) => x.id === a.id) ?? null;
  if (a.kind === 'measure') { const m = (ctx.measures ?? []).find((x) => x.id === a.id); return m ? measureAsItem(m) : null; }
  if (a.kind === 'theme') { const t = (ctx.strategy?.themes ?? []).find((x) => x.id === a.id); return t ? themeAsItem(t) : null; }
  const r = (PRACTICE_LIST[a.kind]?.(ctx) ?? []).find((x) => x.id === a.id);
  return r ? practiceAsItem(a.kind, r) : null;
}

const teamIds = (ctx, id) => (ctx.teamMembers ?? []).filter((m) => m.team_id === id && !m.left_on).map((m) => m.user_id);

/** Who can be asked about a rhythm: only the people who can see it. */
function seesRhythm(ctx, id) {
  const r = (ctx.rhythms ?? []).find((x) => x.id === id);
  if (!r || r.visibility === 'org' || r.audience === 'org') return () => true;
  const ok = new Set([r.created_by, ...(r.people ?? []).map((p) => p.user_id), ...(r.audience === 'team' ? teamIds(ctx, r.team_id) : [])]);
  return (u) => ok.has(u);
}

/** Everyone who can already open it: Everyone never emails an item's words past the people it is for. */
function everyoneOn(ctx, item) {
  const people = pickablePeople(ctx);
  if (item.kind === 'rhythm') { const ok = seesRhythm(ctx, item.id); return people.filter((p) => ok(p.user_id)); }
  if (!item.level || item.level === 'org') return people;
  const own = new Set([item.owner_id, item.created_by, item.requested_by, ...(item.level === 'team' && item.team_id ? teamIds(ctx, item.team_id) : [])]);
  return people.filter((p) => own.has(p.user_id) || (item.level !== 'private' && ['admin', 'champion', 'owner'].includes(p.role)));
}

export const atFive = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(17, 0, 0, 0); return d; };
export const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const endOf = (date) => new Date(`${date}T17:00:00`).toISOString();
const nameOf = (ctx, u) => (ctx.people ?? []).find((p) => p.user_id === u)?.display_name ?? 'Someone';

/** Emails it to the people asked and the owner. */
export async function emailIt(ctx, it, item, ids) {
  const to = [...new Set([...ids, item.owner_id])].map((u) => (ctx.people ?? []).find((p) => p.user_id === u)?.email).filter(Boolean);
  if (!to.length) return 0;
  const r = await sendRhythmEmail({ asyncId: it.id, to });
  return r?.sent ?? 0;
}

/** Miles's prompts as lines to fill in: "**Outcome wanted:** *what does good look like?*" */
const clean = (s) => s.replace(/[*_]/g, '').trim();
const promptMarks = (prompts) => prompts.map((p) => {
  const i = p.indexOf(':');
  return i > 0 && i < 40 ? `**${clean(p.slice(0, i))}:** *${clean(p.slice(i + 1))}*` : `*${clean(p)}*`;
}).join('\n\n');

const ASK_HINT = {
  behavior: 'For example: is the wording clear, and does it match how we work?',
  ritual: 'For example: what should we change about how this runs?',
  system: 'For example: what should we drop from this agenda?',
  rhythm: 'For example: should we still meet every week?',
  value: 'For example: does this say what we mean by it?'
};

/**
 * Ask for proposals, in the Proposals block of the record's own page. The
 * button and the lightbulb both open it. It never changes the record: it takes
 * a note, who responds and a date.
 */
export function AskForm({ ctx, rec, recs = null, onCancel, onDone }) {
  const toast = useToast();
  const itemOf = (x) => aboutOfRun(ctx, { about_kind: x.kind, about_id: x.id }) ?? practiceAsItem(x.kind, x);
  // With recs, one set of choices asks about each of them, rec the first.
  const several = (recs?.length ?? 0) > 1;
  const item = itemOf(rec);
  // A value takes changes too, and nobody owns it.
  const practice = isPractice(item) || item.kind === 'value';
  const [note, setNote] = useState('');
  const [all, setAll] = useState(false);
  const [ids, setIds] = useState([]);
  const [date, setDate] = useState(isoDate(atFive((recs?.length ?? 0) > 1 ? 7 : 3)));
  const [miles, setMiles] = useState(null);     // { busy } | { why } | { off }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const labels = labelsFor(ctx.org);
  const allowed = item.kind === 'rhythm' ? seesRhythm(ctx, item.id) : () => true;
  const add = (u) => setIds((xs) => (xs.includes(u) || !allowed(u) ? xs : [...xs, u]));
  const everyone = everyoneOn(ctx, item).map((p) => p.user_id).filter((u) => u !== item.owner_id && u !== ctx.userId);
  const asked = all ? everyone : ids.filter((u) => u !== item.owner_id);
  const after = item.kind === 'value' ? 'A change applies as soon as someone adopts it.'
    : !practice ? (item.kind === 'issue' ? `The ${labels.issue.one.toLowerCase()} then closes with a ${labels.decision.one.toLowerCase()}.` : 'An action item follows, to take it on.')
    : item.kind === 'behavior' || item.kind === 'ritual' ? 'The change waits until someone publishes it.' : 'The change waits until someone makes it with Edit.';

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
      if (r.prompts?.length) setNote((b) => [b.trim(), promptMarks(r.prompts)].filter(Boolean).join('\n\n'));
      setMiles((m) => ({ ...m, busy: false }));
    } catch (e) { setMiles(null); setErr(e.message); }
    await people;
  }

  async function start() {
    setErr('');
    if (!note.trim()) return setErr('Say what you want input on.');
    if (!asked.length) return setErr('Choose at least one person to respond.');
    if (!date || endOf(date) <= new Date().toISOString()) return setErr('Pick a date still to come.');
    setBusy(true);
    let run, made = 0;
    for (const one of (recs ?? [rec]).map(itemOf)) {
      try {
        const r = await startDecideAsync(ctx.org.id, { item: one, invited: asked, until: endOf(date), note: note.trim(), quiet: made > 0 });
        run ??= r; made += 1;
      } catch (e) {
        if (several && /already open/.test(e.message)) continue;   // someone else just asked
        setErr(made ? `Asked about ${made}. ${e.message}` : e.message); setBusy(false); return;
      }
    }
    if (!run) { setErr('Each of these has already been asked about.'); setBusy(false); return; }
    // One email, about the first, however many there are.
    const sent = await emailIt(ctx, run, item, asked).catch(() => 0);
    const where = several ? `${made} in their Inbox` : "It's in their Inbox";
    toast(sent ? `Asked ${asked.length}. ${where}${several ? ', and one email' : ' and email'}.` : `Asked ${asked.length}. ${where}; nobody could be emailed.`);
    onDone();
    if (!(ctx.allRituals ?? ctx.rituals ?? []).some((r) => r.id === run.ritual_id)) await ctx.reload?.();
    ctx.refreshActivity?.();
    ctx.refreshCounts?.();
  }

  return (
    <div className="askform">
      <div className="sectionhead">
        <label className="fl">What do you want input on?</label>
        <span className="note">{!several && <button type="button" className="capadd" disabled={miles?.busy} onClick={askMiles}>
          <img className="milesmini" src="/miles.webp" alt="" /> {miles?.busy ? 'Miles is reading…' : 'Prompts from Miles'}
        </button>}</span>
      </div>
      <RichTextArea value={note} onChange={setNote} rows={4} placeholder={ASK_HINT[item.kind] ?? 'Describe the request.'} />
      {miles?.off && <p className="meta">Miles isn't available just now. Write it in your own words.</p>}

      <div className="askrow">
        <div>
          <label className="fl">Who responds</label>
          <CheckOption on={all} set={setAll} disabled={!everyone.length}>Everyone {!item.level || item.level === 'org' ? '' : 'who can see it '}({everyone.length})</CheckOption>
          {!all && (
            <>
              {ids.length > 0 && (
                <div className="pchips">
                  {ids.map((u) => (
                    <span key={u} className="pchip">
                      <Avatar person={(ctx.people ?? []).find((p) => p.user_id === u)} size={18} /> {nameOf(ctx, u)}
                      <button type="button" className="x" aria-label={`Remove ${nameOf(ctx, u)}`} onClick={() => setIds((xs) => xs.filter((x) => x !== u))}>×</button>
                    </span>
                  ))}
                </div>
              )}
              <PersonPicker ctx={ctx} people={pickablePeople(ctx).filter((p) => allowed(p.user_id))} exclude={new Set([item.owner_id, ...ids])} onPick={(p) => add(p.user_id)}
                teams={pickableTeams(ctx)} onTeam={(t) => t.ids.filter((u) => u !== item.owner_id).forEach(add)}
                placeholder="Add someone or a team…" label="Who responds" />
              {miles?.why && <p className="meta">Miles: {miles.why}</p>}
            </>
          )}
        </div>
        <div>
          <label className="fl" htmlFor={`ask-date-${rec.id}`}>Weigh in by</label>
          <input id={`ask-date-${rec.id}`} type="date" className="field" value={date} min={isoDate(new Date())} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      <p className="meta">{several ? `They're asked about each of the ${recs.length} in their Inbox, and get one email, about the first.` : "They're asked in their Inbox and by email."} {after}</p>
      <div className="btnrow">
        <button type="button" className="btn small" onClick={start} disabled={busy}>{busy ? 'Asking…' : asked.length ? `Ask ${asked.length} for proposals` : 'Ask for proposals'}</button>
        <button type="button" className="btn ghost small" onClick={onCancel}>Cancel</button>
        {err && <span className="err" role="alert">{err}</span>}
      </div>
    </div>
  );
}
