import React, { useState } from 'react';
import { acceptOrgInvite, signOut } from '../lib/api.js';

/** An emailed invitation to join an organization, for someone already signed in. Nothing happens until they accept. */
export default function JoinInvite({ info, token, email, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const other = info && email?.toLowerCase() !== info.email.toLowerCase();
  const gone = !info || info.used || info.expired;
  return (
    <div className="pad noorg">
      <h1 className="pagetitle">{gone ? 'This invitation no longer works' : `Join ${info.orgName}`}</h1>
      <div className="panel">
        {gone ? <p>It was already used, was replaced by a newer one, or has expired. Ask for a new one if you still need it.</p>
          : other ? <p>This invitation is for {info.email}. You're signed in as {email}.</p>
            : <p>You keep the same sign-in. Your own survey results stay private to you.</p>}
        <div className="btnrow">
          {!gone && !other && <button className="btn" disabled={busy} onClick={async () => {
            setBusy(true); setErr('');
            try { await acceptOrgInvite(token); await onDone(true); } catch (e) { setErr(e.message); setBusy(false); }
          }}>{busy ? 'Joining…' : 'Accept and join'}</button>}
          {!gone && other && <button className="btn" onClick={signOut}>Sign out and switch</button>}
          <button className="btn ghost" onClick={() => onDone(false)}>{gone ? 'Go to the portal' : 'Not now'}</button>
        </div>
        {err && <p className="err" role="alert">{err}</p>}
      </div>
    </div>
  );
}
