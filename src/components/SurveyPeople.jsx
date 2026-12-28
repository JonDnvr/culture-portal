/**
 * The people invited to the surveys brought into a new portal (check_invited), for the champion to look over. Every
 * address can be changed or taken out, and nothing is sent until they press Send. Everyone invited is listed; who
 * answered is never known here. Each is added the usual way (createUser), so the usual limits apply.
 */
import React, { useEffect, useState } from 'react';
import { createUser, listInvitedPeople, dismissNotice, isDismissed } from '../lib/api.js';

export default function SurveyPeople({ org }) {
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    let live = true;
    isDismissed(`invitelist:${org.id}`).then((closed) => (closed ? [] : listInvitedPeople(org.id)))
      .then((list) => live && setRows((list ?? []).map((email, i) => ({ id: i, email })))).catch(() => {});
    return () => { live = false; };
  }, [org.id]);
  if (!rows.length && !note) return null;
  const send = async () => {
    setBusy(true);
    setNote('');
    const left = [];
    let sent = 0; let problem = '';
    for (const r of rows.filter((x) => x.email.trim())) {
      try {
        const res = await createUser(org.id, { email: r.email.trim(), name: '', role: 'member', sendWelcome: true });
        if (res?.welcome && res.welcome.sent === false) problem = `Added, but the email didn’t go: ${res.welcome.reason}`;
        sent += 1;
      } catch (e) {
        left.push(r);
        problem = e.message;
      }
    }
    setRows(left);
    setNote([sent ? `Invited ${sent} ${sent === 1 ? 'person' : 'people'}.` : '', problem].filter(Boolean).join(' '));
    setBusy(false);
  };
  const close = () => { setRows([]); setNote(''); dismissNotice(`invitelist:${org.id}`).catch((e) => setNote(e.message)); };
  return (
    <section className="panel trialpeople" aria-label="Invite the people from your survey">
      {rows.length > 0 && (
        <>
          <div className="trialhead">
            <h3>Invite the people from your survey</h3>
            <button type="button" className="dismissx" aria-label="Close this list, and don't show it again" title="Don't show this again" disabled={busy} onClick={close}>×</button>
          </div>
          <p className="meta">Everyone you invited is here, whether or not they answered. Change or remove any. No email goes until you press Send.</p>
          <ul>
            {rows.map((r) => (
              <li key={r.id}>
                <input type="email" aria-label="Email address" value={r.email} disabled={busy}
                  onChange={(e) => setRows(rows.map((x) => (x.id === r.id ? { ...x, email: e.target.value } : x)))} />
                <button type="button" className="btn ghost small" disabled={busy} onClick={() => setRows(rows.filter((x) => x.id !== r.id))}>Remove</button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn small" disabled={busy || !rows.some((r) => r.email.trim())} onClick={send}>{busy ? 'Sending…' : 'Send invitations'}</button>
        </>
      )}
      {note && <p className="meta" role="status">{note}</p>}
    </section>
  );
}
