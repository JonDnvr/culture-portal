/**
 * Ask Miles, beside a box in the Culture review (R11.33). He opens beside the review, which stays as it was, and
 * offers up to three wordings. "Use this" puts one in the box to edit; nothing is saved or sent by that alone.
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { MilesAsk } from './MilesAskButton.jsx';
import { getAiUsage, wordingHelp } from '../lib/api.js';

// The organization's Miles switch, asked once. Limits are the server's to say, when asked.
const switches = new Map();
function useMilesOn(orgId) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    if (!switches.has(orgId)) switches.set(orgId, getAiUsage(orgId).then((u) => !!u?.enabled && u.allowance > 0).catch(() => { switches.delete(orgId); return false; }));
    switches.get(orgId).then((x) => { if (live) setOn(x); });
    return () => { live = false; };
  }, [orgId]);
  return on;
}

export default function AskWording({ ctx, about, ask, now, onUse }) {
  const on = useMilesOn(ctx.org.id);
  const me = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const from = useRef(null);
  const panel = useRef(null);
  const run = useRef(0);
  const go = async () => {
    const n = ++run.current;
    setBusy(true); setErr(''); setList(null);
    try {
      const r = await wordingHelp(ctx.org.id, ask);
      if (n === run.current) setList(r?.wordings ?? []);
    } catch (e) { if (n === run.current) setErr(e.message || String(e)); }
    if (n === run.current) setBusy(false);
  };
  const close = () => { run.current += 1; setOpen(false); setBusy(false); from.current?.focus({ preventScroll: true }); };
  // One Miles at a time.
  useEffect(() => {
    const other = (e) => { if (e.detail !== me) { run.current += 1; setOpen(false); setBusy(false); } };
    window.addEventListener('cp-ask-wording', other);
    return () => window.removeEventListener('cp-ask-wording', other);
  }, [me]);
  useEffect(() => { if (open) panel.current?.focus({ preventScroll: true }); }, [open]);
  if (!on) return null;
  return (
    <>
      <MilesAsk className="rvask" onClick={(e) => { from.current = e.currentTarget; window.dispatchEvent(new CustomEvent('cp-ask-wording', { detail: me })); setOpen(true); go(); }} />
      {open && (
        <aside className="milespanel rvmiles" aria-label="Miles" tabIndex={-1} ref={panel} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
          <div className="mileshead">
            <div>
              <div className="milestitle"><img className="milesmark big" src="/miles.webp" alt="" aria-hidden="true" />Miles</div>
              <div className="milessub">Wording for {about}</div>
            </div>
            <button type="button" className="btn ghost small" onClick={close} aria-label="Close Miles">✕</button>
          </div>
          <div className="milesbody">
            {now && <div><div className="partlabel">Wording now</div><p>{now}</p></div>}
            {ask.typed && <div><div className="partlabel">What you typed</div><p>{ask.typed}</p></div>}
            <div aria-live="polite">
              {busy && <p className="meta">Miles is thinking…</p>}
              {err && <p className="milesErr" role="alert">{err}</p>}
              {list?.length === 0 && <p className="meta">Miles had nothing to offer. Write your own.</p>}
              {list?.map((t) => (
                <div key={t} className="rvmcard">
                  <p>{t}</p>
                  <button type="button" className="btn small" onClick={() => { run.current += 1; setOpen(false); onUse(t); }}>Use this</button>
                </div>
              ))}
            </div>
            {!busy && <div><MilesAsk label="Ask again" onClick={go} /></div>}
            <p className="meta">Nothing is saved until you save it.</p>
          </div>
        </aside>
      )}
    </>
  );
}

/** Focus a box once the words are in it, so leaving it saves them like any typing. */
export const focusBox = (id) => setTimeout(() => document.getElementById(id)?.focus(), 0);
