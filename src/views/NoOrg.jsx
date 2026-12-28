import React, { useEffect, useState } from 'react';
import { getMyRequest, cancelMyRequest, requestAccess, createPortal, listOrganizationNames, signOut } from '../lib/api.js';
import { TRIAL_DAYS } from '../lib/billing.js';
import { choiceFrom, planScreen } from '../../supabase/functions/_shared/planChoice.js';

/** For someone signed in who belongs to no organization: join one, start one, or carry on with the surveys. */
export default function NoOrg({ email, name, onJoined }) {
  const [asked, setAsked] = useState(undefined);
  const [orgs, setOrgs] = useState([]);
  const [pick, setPick] = useState('');
  const [note, setNote] = useState('');
  const [f, setF] = useState({ orgName: '', championName: name ?? '' });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState({});
  const load = () => getMyRequest().then(setAsked).catch(() => setAsked(null));
  useEffect(() => { load(); listOrganizationNames().then(setOrgs).catch(() => {}); }, []);

  const run = async (what, fn) => {
    setBusy(what); setErr({});
    try { await fn(); } catch (e) { setErr({ [what]: e.message }); } finally { setBusy(''); }
  };

  // From a "start your trial" link, starting a portal comes first.
  const startFirst = new URLSearchParams(window.location.search).get('mode') === 'create';
  const join = (
    <div className="panel">
      <h2>Join your organization</h2>
      {asked ? (
        <>
          <p>Your request to join {orgs.find((o) => o.id === asked.org_id)?.name ?? 'your organization'} is waiting for an admin there.</p>
          <div className="btnrow">
            <button className="btn" onClick={() => run('join', onJoined)} disabled={!!busy}>Check again</button>
            <button className="btn ghost" disabled={!!busy} onClick={() => run('join', async () => { await cancelMyRequest(); setAsked(null); })}>Cancel the request</button>
          </div>
        </>
      ) : (
        <>
          <label className="fl" htmlFor="noOrgPick">Organization</label>
          <select id="noOrgPick" className="field" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose one</option>
            {orgs.map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}
          </select>
          <label className="fl" htmlFor="noOrgNote">Anything they should know, optional</label>
          <input id="noOrgNote" type="text" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="btnrow"><button className="btn" disabled={!pick || !!busy || asked === undefined}
            onClick={() => run('join', async () => { await requestAccess({ orgName: pick, note, name }); await load(); })}>{busy === 'join' ? 'Sending…' : 'Request access'}</button></div>
        </>
      )}
      {err.join && <p className="err" role="alert">{err.join}</p>}
    </div>
  );
  const start = (
    <div className="panel">
      <h2>Start a portal</h2>
      <p className="meta">Free for {TRIAL_DAYS} days, with no card. You run it for your organization. Keep what you build whether or not you subscribe: you can still sign in and print or save it as a PDF.</p>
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

  return (
    <div className="pad noorg">
      <h1 className="pagetitle">You're signed in</h1>
      <p className="lede">{email} isn't part of an organization's portal yet.</p>

      {startFirst ? <>{start}{join}</> : <>{join}{start}</>}

      <div className="panel">
        <h2>Your surveys</h2>
        <p>Take the Team Culture Check or run it for your team. Your results stay private to you, even after you join an organization.</p>
        <div className="btnrow"><a className="btn ghost" href="/checks?account=1">Open your surveys</a></div>
      </div>
      <div className="btnrow"><button className="btn ghost" onClick={signOut}>Sign out</button></div>
    </div>
  );
}
