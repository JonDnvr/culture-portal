import React, { useEffect, useState } from 'react';
import { makeCalendarLink, myCalendar, dismissNotice } from '../lib/api.js';
import { showToast } from './ui.jsx';

const APPS = [['google', 'Google'], ['outlook', 'Outlook'], ['apple', 'Apple']];

/** Where each calendar takes a subscription from a link. */
export function subscribeUrl(app, link, name) {
  const cal = link.replace(/^https?:/, 'webcal:');
  if (app === 'google') return `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(cal)}`;
  if (app === 'outlook') return `https://outlook.office.com/calendar/0/addfromweb?url=${encodeURIComponent(link)}&name=${encodeURIComponent(name)}`;
  return cal;
}

/**
 * Put your sessions on your own calendar (R11.3), beside Are you coming? One
 * link covers every session you're in, so once a calendar reads it, or you
 * close this, it stops showing on every rhythm.
 */
export function AddToCalendar({ ctx }) {
  const [show, setShow] = useState(false);
  const [waiting, setWaiting] = useState(null);
  const check = () => myCalendar().then((c) => setShow(!c.links && !c.hidden)).catch(() => setShow(false));
  useEffect(() => { check(); }, []);
  // Back from the calendar: if it has read the link, this is done.
  useEffect(() => {
    if (!waiting) return undefined;
    const on = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', on);
    window.addEventListener('focus', on);
    return () => { document.removeEventListener('visibilitychange', on); window.removeEventListener('focus', on); };
  }, [waiting]);
  if (!show) return null;
  async function add(app, label) {
    // The window opens on the click itself; browsers block one opened later.
    const w = app === 'copy' || app === 'apple' ? null : window.open('', '_blank');
    try {
      const link = await makeCalendarLink(app === 'copy' ? 'other' : app);
      if (app === 'copy') { await navigator.clipboard.writeText(link); showToast('Link copied. In your calendar, choose Subscribe or Add from URL, and paste it.'); }
      else {
        const to = subscribeUrl(app, link, `${ctx.org.name} sessions`);
        if (w) { w.opener = null; w.location.href = to; } else window.location.href = to;
      }
      setWaiting(label);
    } catch (e) { w?.close(); showToast(e.message); }
  }
  const done = () => { setShow(false); dismissNotice('calendar').catch(() => {}); };
  return (
    <div className="calrow">
      <span className="meta">{waiting ? `Finish adding it in ${waiting}. This goes away once your calendar has it.` : 'Put your sessions on your calendar. New dates and changes follow on their own.'}</span>
      <span className="btnrow">
        {APPS.map(([k, label]) => <button key={k} type="button" className="btn ghost small" onClick={() => add(k, `${label} Calendar`)}>{label}</button>)}
        <button type="button" className="btn ghost small" onClick={() => add('copy', 'your calendar')}>Copy link</button>
        <button type="button" className="xlink" onClick={done}>It's on my calendar</button>
      </span>
    </div>
  );
}
