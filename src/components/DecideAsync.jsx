import React, { useEffect, useState } from 'react';
import { Modal, useToast } from './ui.jsx';
import { IssueCloseDialog, labelsFor } from './items.jsx';
import { saveItem } from '../lib/execute.js';
import { RoundMenu } from './Round.jsx';
import { atFive, isoDate, endOf, emailIt } from './AskForm.jsx';
import { decideSummary, sendDecided, reopenDecide, closeAsync } from '../lib/api.js';
export { measureAsItem, themeAsItem, aboutOfRun } from './AskForm.jsx';

/**
 * Decide Async (R10.2). Anyone can ask for written input on any item: the
 * people asked comment by replying to the email or on the site. For an issue
 * its owner decides, with the close prompts an issue already has, once the
 * input is in; the issue then closes and everyone asked hears the decision.
 */
/** Opens the Ask for proposals form in the record's Proposals block, on its own page. */
export const openAsk = (kind, id) => window.dispatchEvent(new CustomEvent('cp-propose-open', { detail: { kind, id } }));

/** On a behavior's, ritual's, system's or rhythm's page: Ask for proposals, or the open round's menu. */
export function AskButton({ ctx, rec, reload }) {
  if (!rec || rec.draft) return null;
  if (rec.round) return <RoundMenu ctx={ctx} rec={rec} reload={reload} />;
  if (rec.archived) return null;
  return (
    <button type="button" className="btn ghost small" title="Ask people to propose, support or comment by a date"
      onClick={() => openAsk(rec.kind, rec.id)}>
      Ask for proposals
    </button>
  );
}

/** In a measure or theme dialog: goes to its page, with the form open there. */
export function AskForInputButton({ item, onClose }) {
  if (!item?.id || item.state === 'done') return null;
  return (
    <button className="btn ghost" title="Ask people to propose, support or comment by a date"
      onClick={() => { onClose?.(); window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind: item.kind, id: item.id, action: 'propose' } })); }}>
      Ask for proposals
    </button>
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
      onDone={async (ok, comment = '') => {
        if (!ok) return onDone(false);
        try {
          if (item.kind === 'issue') await saveItem(ctx.org.id, { id: item.id, state: 'solved' });
          await closeAsync(it.id).catch(() => {});
          const r = await sendDecided(it.id, comment).catch(() => null);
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
