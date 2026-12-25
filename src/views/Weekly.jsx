import React, { useCallback, useEffect, useState } from 'react';
import { Modal, BackLink, Loading, Tag, useToast } from '../components/ui.jsx';
import { getWeeklyDesk, weeklyEdit, getWeeklyIssue, weeklyPreview } from '../lib/api.js';
import { linkWord, shortDay, word } from '../../supabase/functions/_shared/weekly.js';

/**
 * The weekly email (R11.10): the copy you received, the desk where the next
 * one is looked over before it goes, and a champion's preview of their own.
 */

const go = (target) => window.dispatchEvent(new CustomEvent('cp-target', { detail: target }));
const timeWord = (at) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Denver' });

/** The topics as sent, with the same words and links as the email. */
function Sections({ content, links = true }) {
  return (
    <div className="weekly">
      {content.sections.map((s) => (
        <section key={s.key}>
          <h2>{s.head}</h2>
          {s.items.map((i, n) => (
            <div key={n}>
              {i.sub && <h3>{i.sub}</h3>}
              <p>
                {s.key === 'top3' && <b>{n + 1}. </b>}{i.text}
                {links && i.link && <> <button type="button" className="xlink" onClick={() => go(i.link)}>{linkWord(i.link)}</button></>}
                {i.why && <><br /><b>Why it matters:</b> {i.why}</>}
              </p>
            </div>
          ))}
          {s.more && <p>{links ? <button type="button" className="xlink" onClick={() => go(s.more.link)}>{s.more.text}</button> : s.more.text}</p>}
        </section>
      ))}
      {content.ask && <p className="meta">Have a story or a thank-you? Share it from Recognize.</p>}
    </div>
  );
}

export function WeeklyIssuePage({ ctx, id, onBack }) {
  const [issue, setIssue] = useState(undefined);
  useEffect(() => { getWeeklyIssue(id).then(setIssue).catch(() => setIssue(null)); }, [id]);
  return (
    <section>
      <BackLink onClick={onBack}>Back</BackLink>
      {issue === undefined && <Loading page />}
      {issue === null && <p className="empty">That weekly email isn't there any more.</p>}
      {issue && (
        <>
          <div className="dateline">{shortDay(issue.on_date)}</div>
          <h1 className="pagetitle">Your week at {ctx.org.name}</h1>
          <Sections content={issue.content} />
          <p className="meta"><button type="button" className="xlink" onClick={() => ctx.openEmailPrefs()}>Email preferences</button></p>
        </>
      )}
    </section>
  );
}

const TOPICS = [['big', 'The big thing'], ['behavior', 'Behavior of the week'], ['teams', null], ['celebrate', 'Worth celebrating'], ['decided', 'Decided'], ['themes', null]];
const isBig = (s, l) => !s.team_id && (s.lead ? l.id === s.lead : l.topic === 'big');

/** A one-line box that saves when you say so. */
function OwnLine({ label, saved, onSave, busy, placeholder }) {
  const [text, setText] = useState(saved ?? '');
  useEffect(() => setText(saved ?? ''), [saved]);
  return (
    <div className="weeklyown">
      <label className="fl">{label}
        <textarea rows={2} maxLength={300} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="btnrow">
        <button type="button" className="btn small" disabled={busy || text.trim() === (saved ?? '')} onClick={() => onSave(text)}>Save</button>
        {saved && <button type="button" className="btn ghost small" disabled={busy} onClick={() => onSave('')}>Remove</button>}
        <span className="meta">{text.length} of 300</span>
      </div>
    </div>
  );
}

/** One section of the next issue: its lines, its own line, and whether it goes. */
function DeskSection({ ctx, s, act, busy }) {
  const gone = new Date(s.send_at) <= new Date();
  const off = busy || gone;
  const isOrg = !s.team_id;
  const lines = s.lines ?? [];
  const topicName = (k) => (k === 'behavior' ? `${ctx.org.behavior_label || 'Behavior'} of the week` : null) ??
    (k === 'decided' && lines.some((l) => l.facts[0]?.startsWith('solved:')) ? 'Decided and solved' : null) ?? TOPICS.find(([x]) => x === k)?.[1] ?? (k === 'themes' ? word(ctx.org, 'theme', true) : 'Team news');
  const ordered = TOPICS.flatMap(([k]) => lines.filter((l) => (l.id === s.lead ? 'big' : l.topic === 'big' && s.lead ? l.home : l.topic) === k));
  // The chosen lead first, as the email will have it.
  ordered.sort((a, b) => (b.id === s.lead) - (a.id === s.lead));
  const kept = new Set(s.kept_out ?? []);
  return (
    <div className="panel weeklydesk">
      <div className="sectionhead">
        <h2>{isOrg ? ctx.org.name : s.name} {s.private && <Tag>Private</Tag>} {s.held && <Tag type="warn">Held</Tag>}</h2>
        <button type="button" className="btn ghost small" disabled={off} onClick={() => act(s.id, s.held ? 'release' : 'hold')}>{s.held ? 'Release' : 'Hold'}</button>
      </div>
      {s.held && <p className="meta">{isOrg ? 'Holding the organization section holds the whole email: nothing goes to anyone.' : 'This team\'s section will be left out.'}</p>}
      {!lines.length && <p className="meta">Nothing is drafted for this section.</p>}
      {!isOrg && lines.length > 1 && <p className="meta">Each person sees the numbers and the first two of the rest that their copy doesn't already say.</p>}
      <ul className="weeklylines">
        {ordered.map((l) => {
          const lead = l.id === s.lead;
          const out = l.out || l.facts.some((f) => kept.has(f));
          return (
            <li key={l.id} className={out ? 'out' : undefined}>
              <span className="sublabel">{lead ? 'The big thing' : topicName(l.topic === 'big' && s.lead ? l.home : l.topic)}</span>
              {isBig(s, l) && <p><b>{l.head}</b><br /><span className="meta">The headline, and the email's subject.</span></p>}
              <p>{(isBig(s, l) && l.under) || l.text}{l.why && <><br /><b>Why it matters:</b> {l.why}</>}</p>
              {l.facts.some((f) => kept.has(f)) && <p className="meta">A team's DRI is keeping this out.</p>}
              <div className="btnrow">
                <button type="button" className="btn ghost small" disabled={off} aria-label="Move up" onClick={() => act(s.id, 'up', l.id)}>↑</button>
                <button type="button" className="btn ghost small" disabled={off} aria-label="Move down" onClick={() => act(s.id, 'down', l.id)}>↓</button>
                {lead
                  ? <button type="button" className="btn ghost small" disabled={off} onClick={() => act(s.id, 'unlead')}>Undo lead</button>
                  : <button type="button" className="btn ghost small" disabled={off} onClick={() => act(s.id, 'lead', l.id)}>Lead with this</button>}
                <button type="button" className="btn ghost small" disabled={off} onClick={() => act(s.id, l.out ? 'back' : 'out', l.id)}>{l.out ? 'Put back' : 'Leave out'}</button>
              </div>
            </li>
          );
        })}
      </ul>
      <OwnLine label="Add a line in your own words" saved={s.note} busy={off} onSave={(t) => act(s.id, 'note', t)} />
      {isOrg && (s.offers ?? []).map((o) => (
        <div key={o.team_id} className="weeklyoffer">
          <p><b>{o.team} offers:</b> {o.text}</p>
          <button type="button" className="btn small ghost" disabled={off} onClick={() => act(s.id, o.used ? 'unuse' : 'use', o.team_id)}>{o.used ? 'Take it out' : 'Add it'}</button>
        </div>
      ))}
      {!isOrg && !s.private && (
        <>
          <OwnLine label="Offer the champion a line for the whole organization" saved={s.offer} busy={off} onSave={(t) => act(s.id, 'offer', t)} />
          {(s.org_lines ?? []).length > 0 && (
            <>
              <p className="sublabel">From your team, in the organization section</p>
              <ul className="weeklylines">
                {s.org_lines.map((l) => (
                  <li key={l.id} className={l.kept ? 'out' : undefined}>
                    <p>{l.text}</p>
                    <div className="btnrow">
                      <button type="button" className="btn ghost small" disabled={off} onClick={() => act(s.id, l.kept ? 'unkeep' : 'keep', l.facts[0])}>{l.kept ? 'Let it in' : 'Keep it out'}</button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** `id` is the organization's from Settings, or the draft a notice was about. */
export function WeeklyDeskPage({ ctx, id, onBack }) {
  const toast = useToast();
  const [desk, setDesk] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => getWeeklyDesk(ctx.org.id).then(setDesk).catch((e) => { toast(e.message); setDesk({ sections: [] }); }), [ctx.org.id]);
  useEffect(() => { load(); }, [load]);
  async function act(edition, op, arg = null) {
    setBusy(true);
    try { await weeklyEdit(edition, op, arg); await load(); } catch (e) { toast(e.message); } finally { setBusy(false); }
  }
  // An old notice must not open another date's draft as if it were the one it spoke of.
  const stale = desk && id && id !== ctx.org.id && !desk.sections.some((s) => s.id === id);
  const gone = desk?.send_at && new Date(desk.send_at) <= new Date();
  const day = desk?.on_date && new Date(`${desk.on_date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  return (
    <section>
      <BackLink onClick={onBack}>Back</BackLink>
      <div className="dateline">Weekly email</div>
      <h1 className="pagetitle">What's planned</h1>
      {!desk && <Loading page />}
      {stale && (
        <>
          <p className="empty">That draft isn't waiting to be looked over any more. It has gone, its date has passed, or the schedule changed.</p>
          {desk.sections.length > 0 && <div className="btnrow"><button type="button" className="btn ghost small" onClick={() => ctx.openRecord('weeklydesk', ctx.org.id)}>See what's planned now</button></div>}
        </>
      )}
      {desk && !stale && !desk.sections.length && <p className="empty">Nothing is waiting to be looked over. The next one is drafted on the last working day before it goes.</p>}
      {!stale && desk?.sections.length > 0 && (
        <>
          <p className="lede">{gone ? 'The send time has passed.' : `Goes out ${day} at ${timeWord(desk.send_at)} Mountain unless you hold it.`}</p>
          {desk.sections.map((s) => <DeskSection key={s.id} ctx={ctx} s={s} act={act} busy={busy} />)}
        </>
      )}
    </section>
  );
}

/** "Preview mine": on screen, nothing sent. */
export function PreviewMine({ ctx, onClose }) {
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { weeklyPreview(ctx.org.id).then(setRes).catch((e) => setErr(e.message)); }, [ctx.org.id]);
  return (
    <Modal title="Your weekly email" onClose={onClose} asksOnLeave={false} footer={<button className="btn ghost" onClick={onClose}>Close</button>}>
      {err && <p>{err}</p>}
      {!res && !err && <Loading />}
      {res && (
        <>
          <p className="meta">{res.drafted ? `From the draft for ${shortDay(res.date)}.` : `From the record as it stands. The draft for ${shortDay(res.date)} isn't written yet, so the wording may differ.`}{res.held ? ' It is held.' : ''} Nothing was sent.</p>
          {res.plain && <p className="meta">Miles couldn't write this one, so it is in plain words.</p>}
          {res.content
            ? <><p className="meta">Subject: {res.content.subject}</p><Sections content={res.content} links={false} /></>
            : <p>There's no real news yet, so nothing would be sent to you.</p>}
        </>
      )}
    </Modal>
  );
}
