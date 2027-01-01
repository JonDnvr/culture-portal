import Section from './Section.jsx';
import { MilesAsk } from './MilesAskButton.jsx';
import React, { useEffect, useState } from 'react';
import { hasOwner } from './OwnerField.jsx';
import { useToast, Grow } from './ui.jsx';
import { labelsFor, personName } from './items.jsx';
import PersonPicker from './PersonPicker.jsx';
import { saveItem, settleScribeImport, setSessionPerson, setSessionRituals, listSessionDrafts, addTranscript, listSessionRituals } from '../lib/api.js';
import { keepsKind } from '../lib/itemCore.js';
import { transcriptText, isTranscriptFile } from '../../supabase/functions/_shared/transcript.js';
import { isOneToOne } from '../lib/agenda.js';
import { keptBetween } from '../../supabase/functions/_shared/oneToOne.js';
import { fmtDay, fmtDayTime } from '../lib/dates.js';
import { liveCredit } from './startSession.jsx';

/**
 * Capture (R10.5): a transcript or meeting summary becomes a draft of the
 * session's record, for a person to approve. Every line shows the quote and
 * time it came from. Approving saves the ticked items as yours, made with
 * Miles; marks who was there; adds the rituals that ran to the session's
 * practice record; and puts Miles's recap in the notes. Recognition is only
 * suggested: Recognize opens the form for you to finish and post.
 */

const fmtDate = fmtDay;
const Quote = ({ x }) => (x?.quote ? <span className="capquote">“{x.quote}”{x.at ? <span className="meta"> · {x.at}</span> : null}</span> : null);

// A draft made before Execute went off may hold issues or decisions: offered
// unticked, as action items.
const forOrg = (org, draft) => ({ ...draft, proposals: (draft.proposals ?? []).map((p) => (keepsKind(org, p.kind) ? p : { ...p, kind: 'commitment', keep: false, was: p.kind })) });

export function CaptureDraft({ ctx, draft, sessionId = null, rhythm = null, onDone }) {
  const toast = useToast();
  const labels = labelsFor(ctx.org);
  const [d, setD] = useState(() => forOrg(ctx.org, draft));
  const [busy, setBusy] = useState(false);
  useEffect(() => setD(forOrg(ctx.org, draft)), [draft.id]);
  const sid = d.iteration_id ?? sessionId;
  const set = (list, i, field, value) => setD((x) => ({ ...x, [list]: x[list].map((p, k) => (k === i ? { ...p, [field]: value } : p)) }));
  const fromTranscript = d.source && d.source !== 'email';

  async function settle(status) {
    setBusy(true);
    try {
      let n = 0;
      if (status === 'applied') {
        const bare = (d.proposals ?? []).find((x) => x.keep && x.title?.trim() && x.kind !== 'decision' && !hasOwner(ctx, x.owner_id));
        if (bare) { toast(`Choose an owner for “${bare.title.trim()}”.`); setBusy(false); return; }
        const level = rhythm?.audience === 'team' && rhythm?.team_id ? 'team' : 'org';
        const pairOnly = isOneToOne((ctx.allSystems ?? ctx.systems ?? []).find((s) => s.id === rhythm?.system_category_id));
        for (const p of (d.proposals ?? []).filter((x) => x.keep && x.title?.trim())) {
          // Made with Miles: its history says so, with Undo on the session's lists.
          const item = {
            kind: p.kind, title: p.title.trim(), body: [p.details, p.quote ? `“${p.quote}”${p.at ? ` (${p.at})` : ''}` : null].filter(Boolean).join('\n\n') || null,
            owner_id: p.owner_id ?? (p.kind === 'decision' ? ctx.userId : null), due_on: p.due_on ?? null, priority: p.kind === 'issue' ? p.priority ?? 2 : null,
            source_iteration_id: sid, source: 'coach', behavior_ids: [], level, team_id: level === 'team' ? rhythm.team_id : null
          };
          await saveItem(ctx.org.id, pairOnly ? keptBetween(item, ctx.userId, (rhythm.people ?? []).map((x) => x.user_id)) : item);
          n += 1;
        }
        if (sid) {
          for (const a of (d.attendance ?? []).filter((x) => x.keep)) await setSessionPerson(sid, a.user_id, 'present').catch(() => {});
          const ran = (d.rituals ?? []).filter((x) => x.keep);
          if (ran.length) {
            const have = await listSessionRituals(sid).catch(() => []);
            const ids = [...new Set([...have.map((h) => h.ritual_id), ...ran.map((x) => x.ritual_id)])];
            await setSessionRituals(ctx.org.id, sid, ids.map((rid) => ({ ritualId: rid, behaviorIds: liveCredit(ctx, [{ ritual_id: rid }]) })));
          }
        }
      }
      await settleScribeImport(d.id, status, sid, { recap: d.recap ?? null, proposals: d.proposals });
      toast(status === 'applied' ? `Approved: ${n} item${n === 1 ? '' : 's'} saved${sid ? ', the session updated' : ''}.` : 'Draft dismissed.');
      await ctx.refreshItems?.();
      onDone?.();
    } catch (e) { toast(e.message); setBusy(false); }
  }

  const recognize = (x) => window.dispatchEvent(new CustomEvent('cp-recognize', { detail: { seed: { recipientId: x.to_user_id, body: x.text } } }));
  const kept = (list) => (d[list] ?? []).filter((x) => x.keep).length;
  return (
    <div className="scribedraft capdraft">
      <div className="fl">
        {d.subject || (fromTranscript ? 'Transcript' : 'Notes')} · {d.source === 'summary' ? 'session summary' : d.source === 'email' ? `from ${d.from_addr ?? 'email'}` : d.source === 'transcript' ? `transcript from ${d.from_addr ?? 'email'}` : `added by ${personName(ctx, d.from_user) || 'someone'}`}
        {' · '}{fmtDayTime(d.received_at)}
      </div>
      {d.summary && <p className="milessum">{d.summary}</p>}

      {(d.attendance ?? []).length > 0 && (
        <>
          <div className="partlabel">Who was there ({kept('attendance')})</div>
          <ul className="mchanges">
            {d.attendance.map((a, i) => (
              <li key={a.user_id}><label><input type="checkbox" checked={!!a.keep} onChange={(e) => set('attendance', i, 'keep', e.target.checked)} /> {a.name}</label> <Quote x={a} /></li>
            ))}
          </ul>
        </>
      )}

      {(d.proposals ?? []).length > 0 && (
        <>
          <div className="partlabel">{keepsKind(ctx.org, 'issue') ? 'Decisions, issues, and action items' : labels.commitment.many} ({kept('proposals')})</div>
          {d.proposals.some((p) => p.was) && <p className="meta">Unticked lines were drafted as something {ctx.org.name} does not track. Tick one to add it to {labels.commitment.many.toLowerCase()}.</p>}
          <ul className="mchanges">
            {d.proposals.map((p, i) => (
              <li key={i}>
                <label><input type="checkbox" checked={!!p.keep} onChange={(e) => set('proposals', i, 'keep', e.target.checked)} /> <span className="meta">{labels[p.kind]?.one ?? p.kind}</span></label>{' '}
                <Grow oneLine className="inline" value={p.title} onChange={(e) => set('proposals', i, 'title', e.target.value)} aria-label="Title" />{' '}
                {p.kind !== 'decision' && (
                  <PersonPicker ctx={ctx} compact value={p.owner_id ?? ''} onChange={(v) => set('proposals', i, 'owner_id', v || null)} label="Owner" placeholder="None" />
                )}
                {p.kind === 'commitment' && <input type="date" className="inline" value={p.due_on ?? ''} onChange={(e) => set('proposals', i, 'due_on', e.target.value || null)} aria-label="Due" />}
                {p.kind !== 'commitment' && p.due_on && <span className="meta"> due {fmtDate(p.due_on)}</span>}
                <div><Quote x={p} /></div>
              </li>
            ))}
          </ul>
        </>
      )}

      {(d.rituals ?? []).length > 0 && (
        <>
          <div className="partlabel">Rituals that ran ({kept('rituals')})</div>
          <ul className="mchanges">
            {d.rituals.map((x, i) => (
              <li key={x.ritual_id}><label><input type="checkbox" checked={!!x.keep} onChange={(e) => set('rituals', i, 'keep', e.target.checked)} /> {x.name}</label> <Quote x={x} /></li>
            ))}
          </ul>
        </>
      )}

      {(d.recognitions ?? []).length > 0 && (
        <>
          <div className="partlabel">Worth recognizing? Suggestions only</div>
          <ul className="mchanges">
            {d.recognitions.map((x, i) => (
              <li key={i}>
                <b>{x.to_name}</b>: {x.text} <Quote x={x} />
                {' '}<button type="button" className="xlink" onClick={() => recognize(x)}>Recognize{x.by_name ? ` (suggested for ${x.by_name})` : ''}</button>
              </li>
            ))}
          </ul>
        </>
      )}

      {fromTranscript && (
        <>
          <label className="fl" htmlFor={`recap-${d.id}`}>Recap for the notes, in the agenda's order</label>
          <textarea id={`recap-${d.id}`} rows={5} value={d.recap ?? ''} onChange={(e) => setD((x) => ({ ...x, recap: e.target.value }))} />
        </>
      )}
      {d.body && <details><summary className="meta">See the {fromTranscript ? (d.source === 'summary' ? 'summary' : 'transcript') : 'notes'}{fromTranscript ? ' (deleted three days after it came in)' : ''}</summary><div className="emailbody">{d.body}</div></details>}
      <div className="mcardbtns">
        <button className="btn small" disabled={busy} onClick={() => settle('applied')}>{busy ? 'Saving…' : 'Approve'}</button>
        <button className="btn ghost small" disabled={busy} onClick={() => settle('dismissed')}>Dismiss</button>
        {!sid && <span className="meta">No session matched yet: the notes go nowhere until one is recorded.</span>}
      </div>
    </div>
  );
}

/**
 * On a session's recap: its drafts waiting, and Add a transcript (paste it, or
 * a .vtt, .docx or .txt file). Only whoever runs or recorded it sees this.
 */
export function SessionCapture({ ctx, it, onChanged }) {
  const toast = useToast();
  const [drafts, setDrafts] = useState([]);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState('transcript');
  const [busy, setBusy] = useState(false);
  const found = keepsKind(ctx.org, 'issue') ? 'decisions, issues, and action items' : labelsFor(ctx.org).commitment.many.toLowerCase();
  const rhythm = it.rhythm_id ? (ctx.rhythms ?? []).find((r) => r.id === it.rhythm_id) : null;
  const load = () => listSessionDrafts(it.id).then(setDrafts).catch(() => setDrafts([]));
  useEffect(() => { load(); }, [it.id]);
  // A one-to-one needs both people's yes, which only a rhythm can hold.
  const noPair = !it.rhythm_id && isOneToOne((ctx.allSystems ?? ctx.systems ?? []).find((s) => s.id === it.system_category_id),
    it.system_category_id ? null : (ctx.allRituals ?? ctx.rituals ?? []).find((r) => r.id === it.ritual_id));
  const off = noPair || (rhythm && !rhythm.capture);

  async function pick(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!isTranscriptFile(f.name)) return toast('A .vtt, .docx or .txt file.');
    try { setText(await transcriptText(f.name, await f.arrayBuffer())); setName(f.name); } catch (err) { toast(err.message); }
  }
  async function send() {
    setBusy(true);
    try {
      await addTranscript(it.id, { text, name: name || null, kind });
      toast('Miles drafted the record. Check it below, then approve.');
      setText(''); setName(''); setOpen(false); load();
    } catch (e) { toast(e.message); }
    setBusy(false);
  }
  return (
    <Section k="session.capture" className="sessioncapture" title={`Capture${drafts.length ? ` (${drafts.length} to review)` : ''}`}
      actions={!open && <button type="button" className="capadd" onClick={() => setOpen(true)} disabled={off}>+ Transcript</button>}>
      {noPair && <p className="meta">A one-to-one needs both people to turn Capture on, in a rhythm. This session has none.</p>}
      {off && !noPair && <p className="meta">Capture is off for {rhythm.name}. Turn it on in the rhythm's Fine-tune to add a transcript or forward a session summary; everyone invited is told.</p>}
      {open && (
        <div className="capadd">
          <div className="tagrow">
            {[['transcript', 'Transcript'], ['summary', 'Session summary']].map(([v, t]) => <button key={v} type="button" className="pill" aria-pressed={kind === v} onClick={() => setKind(v)}>{t}</button>)}
            <label className="btn ghost small">Upload .vtt, .docx or .txt<input type="file" accept=".vtt,.docx,.txt,.md" hidden onChange={pick} /></label>
          </div>
          <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the transcript or the summary Zoom, Teams, or Gemini sent." aria-label="Transcript" />
          <p className="meta">{name ? `${name} · ` : ''}Miles drafts who was there, {found}, which rituals ran and the recap, each with the words it came from. Nothing is saved until you approve it. The raw text is deleted after three days. You can also forward the summary email to the rhythm's own address.</p>
          <div className="btnrow">
            <MilesAsk label={busy ? 'Miles is reading…' : 'Draft the record'} disabled={busy || text.trim().length < 40} onClick={send} />
            <button className="btn ghost small" onClick={() => { setOpen(false); setText(''); setName(''); }}>Cancel</button>
          </div>
        </div>
      )}
      {drafts.map((d) => <CaptureDraft key={d.id} ctx={ctx} draft={d} sessionId={it.id} rhythm={rhythm} onDone={() => { load(); onChanged?.(); }} />)}
    </Section>
  );
}
