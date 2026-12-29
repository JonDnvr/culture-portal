import React, { useState } from 'react';
import { createPortal, signOut } from '../lib/api.js';
import { TRIAL_DAYS } from '../lib/billing.js';
import { choiceFrom, planScreen } from '../../supabase/functions/_shared/planChoice.js';

/** For someone signed in who belongs to no organization: join one, start one, or carry on with the surveys. */
export default function NoOrg({ email, name, onJoined, superAdmin = false }) {
  const [f, setF] = useState({ orgName: '', championName: name ?? '' });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState({});
  const run = async (what, fn) => {
    setBusy(what); setErr({});
    try { await fn(); } catch (e) { setErr({ [what]: e.message }); } finally { setBusy(''); }
  };

  // From a "start your trial" link, starting a portal comes first.
  const startFirst = new URLSearchParams(window.location.search).get('mode') === 'create';
  const join = (
    <div className="panel">
      <h2>Join your organization</h2>
      <p>Ask your culture champion to invite you, or start a free trial.</p>
      <div className="btnrow"><button className="btn ghost" disabled={!!busy} onClick={() => run('join', onJoined)}>Check again</button></div>
      {err.join && <p className="err" role="alert">{err.join}</p>}
    </div>
  );
  const start = (
    <div className="panel">
      <h2>Start a portal</h2>
      <p className="meta">Free for {TRIAL_DAYS} days, with no card. You run it for your organization. Keep what you build whether or not you subscribe: you can still sign in, keep refining it, and run and track your behavior of the week.</p>
      <label className="fl" htmlFor="noOrgName">Organization name</label>
      <input id="noOrgName" type="text" value={f.orgName} onChange={(e) => setF({ ...f, orgName: e.target.value })} />
      <label className="fl" htmlFor="noOrgMe">Your name</label>
      <input id="noOrgMe" type="text" value={f.championName} onChange={(e) => setF({ ...f, championName: e.target.value })} />
      <div className="btnrow"><button className="btn" disabled={!!busy || !f.orgName.trim() || !f.championName.trim()}
        onClick={() => run('start', async () => {
          await createPortal(f);
          // With a plan chosen on /pricing, the new portal opens on its plan screen.
          const choice = choiceFrom(window.location.search);
          if (choice) window.location.assign(planScreen(choice)); else await onJoined();
        })}>{busy === 'start' ? 'Setting it up…' : 'Start the free trial'}</button></div>
      {err.start && <p className="err" role="alert">{err.start}</p>}
    </div>
  );

  // A super user belongs to no organization and sees them all, so here there are none to choose.
  if (superAdmin) {
    return (
      <div className="pad noorg">
        <h1 className="pagetitle">No organizations yet</h1>
        <p className="lede">You're signed in as a super admin, and there is no organization to open.</p>
        {err.join && <p className="err" role="alert">{err.join}</p>}
        <div className="btnrow">
          <button className="btn" disabled={!!busy} onClick={() => run('join', onJoined)}>Try again</button>
          <button className="btn ghost" onClick={signOut}>Sign out</button>
        </div>
      </div>
    );
  }

  return (
    <div className="pad noorg">
      <h1 className="pagetitle">You're signed in</h1>
      <p className="lede">{email} isn't part of an organization's portal yet.</p>

      <div className="panel">
        <h2>Your surveys</h2>
        <p>Take the Team Culture Check or run it for your team. Your results stay private to you, even after you join an organization.</p>
        <div className="btnrow"><a className="btn ghost" href="/checks?account=1">Open your surveys</a></div>
      </div>

      {startFirst ? <>{start}{join}</> : <>{join}{start}</>}

      <div className="btnrow"><button className="btn ghost" onClick={signOut}>Sign out</button></div>
    </div>
  );
}
