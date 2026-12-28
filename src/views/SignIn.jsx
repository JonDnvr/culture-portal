import React, { useEffect, useId, useState } from 'react';
import hlgLogo from '../assets/hlg-logo.webp';
import '../landing/front-pages.css';
import { PasswordInput } from '../components/ui.jsx';
import { TRIAL_DAYS } from '../lib/billing.js';
import { CHECK_PAGES } from '../lib/checkPages.js';
import { SURVEY_START } from '../checks/direct.js';
import { signInNext } from '../lib/startLink.js';
import {
  signIn, signOut, linkInfo, openLink, renewLink, requestAccess, requestPasswordReset, resetPassword,
  listOrganizationNames
} from '../lib/api.js';

/**
 * The front door, in Horizon Line Group's own look since nobody has picked an
 * organization yet: the two ways to begin (the free survey, the free trial) and
 * signing in. The trial's sign-up is its own page, /start.
 *
 * It can sit in an iframe on horizonlinegroup.com. Framed, the links open
 * the portal at full size instead of signing in inside the frame, because
 * Stripe and the portal itself need the whole window.
 */
const FRAMED = (() => { try { return window.self !== window.top; } catch { return true; } })();
const startMode = () => {
  const m = new URLSearchParams(window.location.search).get('mode');
  return ['signin', 'request', 'forgot'].includes(m) ? m : 'signin';
};
const fullUrl = (mode) => `${window.location.origin}${window.location.pathname}?mode=${mode}`;
const leaderPage = (kind) => CHECK_PAGES.find((c) => c.kind === kind);
const TOP = FRAMED ? '_top' : undefined;

export default function SignIn({ invite = null }) {
  const [mode, setMode] = useState(startMode);
  const toCard = () => document.getElementById('signin')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // A link straight to signing in (or asking for access) brings the form into view on a phone.
  useEffect(() => { if (new URLSearchParams(window.location.search).get('mode')) toCard(); }, []);

  return (
    <div className="fp">
      <header className="fp-top">
        <div className="fp-in">
          <a className="fp-mark" href="https://horizonlinegroup.com" target="_top" rel="noopener">
            <img src={hlgLogo} alt="" width="50" height="39" />
            <span>Horizon Line Group</span>
          </a>
          <nav className="fp-nav" aria-label="Main">
            <a href="/team-culture" target={TOP}>Free team survey</a>
            <a href="/build-your-culture" target={TOP}>Build your culture</a>
            <a href="/pricing" target={TOP}>Pricing</a>
            {FRAMED
              ? <a className="fp-phone" href={fullUrl('signin')} target="_top">Sign in</a>
              : <a className="fp-phone" href="#signin" onClick={(e) => { e.preventDefault(); setMode('signin'); toCard(); }}>Sign in</a>}
          </nav>
        </div>
      </header>

      <main>
        <section className="fp-home">
          <div className="fp-in fp-home-grid">
            <div>
              <h1>Your culture, practiced regularly.</h1>
              <p className="fp-lede">
                Name the behaviors that matter, practice them in the meetings you already have, and recognize people for
                living them.
              </p>
              <div className="fp-two">
                <div className="fp-way">
                  <h2>See where you stand</h2>
                  <p>Score your team on heart and head. 24 questions, about 8 minutes, no account needed.</p>
                  <div className="fp-acts">
                    <a className="fp-btn gold" href={SURVEY_START} target={TOP}>Take the free survey</a>
                    <a href="/team-culture" target={TOP}>What it measures</a>
                  </div>
                </div>
                <div className="fp-way">
                  <h2>Build your culture, <span className="fp-nowrap">free for {TRIAL_DAYS} days</span></h2>
                  <p>No card, and no survey needed first. Keep what you build, whether or not you subscribe.</p>
                  <div className="fp-acts">
                    <a className="fp-btn gold" href="/start" target={TOP}>Start your free trial</a>
                    <a href="/build-your-culture" target={TOP}>See how it works</a>
                  </div>
                </div>
              </div>
            </div>

            <div className="fp-card" id="signin">
              {invite && !invite.used && !invite.expired && (
                <p className="fp-invite" role="status"><strong>You're invited to join {invite.orgName}.</strong> Sign in as {invite.email} to accept.</p>
              )}
              {FRAMED ? (
                <>
                  <h2>Sign in</h2>
                  <p className="fp-note">It opens full size, so you can work in it comfortably.</p>
                  <div className="fp-actions"><a className="fp-btn navy" href={fullUrl('signin')} target="_top">Sign in</a></div>
                  <p className="fp-ask">Your company has a portal? <a className="fp-inline" href={fullUrl('request')} target="_top">Request access</a></p>
                </>
              ) : (
                <>
                  {mode === 'signin' && <SignInForm onForgot={() => setMode('forgot')} onRequest={() => setMode('request')} />}
                  {mode === 'request' && <RequestAccess onDone={() => setMode('signin')} />}
                  {mode === 'forgot' && <ForgotPassword onDone={() => setMode('signin')} />}
                </>
              )}
            </div>
          </div>
        </section>

        <section className="fp-foot">
          <div className="fp-in fp-row">
            <span>Miles, your AI culture coach, is in every plan.</span>
            <span>
              For leaders: <a className="fp-inline" href={leaderPage('inspire').href} target={TOP}>Inspirational Leadership</a> and{' '}
              <a className="fp-inline" href={leaderPage('maturity').href} target={TOP}>Leadership Maturity</a>
            </span>
          </div>
        </section>
      </main>
    </div>
  );
}

function Field({ label, ...rest }) {
  const id = useId();
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input id={id} type="text" {...rest} />
    </>
  );
}

function PasswordField({ label, ...rest }) {
  const id = useId();
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <PasswordInput id={id} {...rest} />
    </>
  );
}

function SignInForm({ onForgot, onRequest }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await signIn(email, password); }
    catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} noValidate>
      <h2>Sign in</h2>
      <Field label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
      <PasswordField label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <div className="fp-actions">
        <button className="fp-btn navy" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <button className="fp-link" type="button" onClick={onForgot}>Forgot password</button>
      </div>
      {err && <p className="fp-error" role="alert">{err}</p>}
      <p className="fp-ask">Your company has a portal? <button className="fp-link" type="button" onClick={onRequest}>Request access</button></p>
    </form>
  );
}

/** The page behind an emailed confirmation link. Nothing happens until a button is pressed. */
export function EmailLink({ token }) {
  const [info, setInfo] = useState(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => { linkInfo(token).then(setInfo).catch((e) => setInfo({ state: 'unknown', message: e.message })); }, [token]);

  async function submit() {
    setBusy(true); setErr(null);
    try { const res = await openLink(token, password); window.location.replace(res.session ? res.next : signInNext(res.next)); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  async function again() {
    setBusy(true); setErr(null);
    try { await renewLink(token); setSent(true); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }

  const live = info?.state === 'live';
  const title = !info ? 'One moment' : sent ? 'Check your email' : live ? 'Confirm your email'
    : info.state === 'used' ? 'You’re already confirmed' : info.state === 'expired' ? 'This link has expired' : 'This link can’t be used';
  return (
    <div className="pad noorg">
      <h1 className="pagetitle" style={{ marginBottom: 16 }}>{title}</h1>
      <div className="panel">
        {!info ? <p className="meta">Checking the link…</p> : sent ? <p role="status">We sent a new link to the address this one went to. It lasts 4 days; older links no longer work.</p>
          : !live ? <>
            <p>{info.message}</p>
            <div className="btnrow">
              {info.state === 'expired' && <button className="btn" onClick={again} disabled={busy}>{busy ? 'Sending…' : 'Send me a new link'}</button>}
              <a className={info.state === 'expired' ? 'btn ghost' : 'btn'} href="/?mode=signin">Sign in</a>
            </div>
            {err && <p className="err" role="alert">{err}</p>}
          </> : <>
            <p style={{ overflowWrap: 'anywhere' }}>
              {info.name ? `${info.name}, choose` : 'Choose'} a password{info.orgName ? <> for <strong>{info.orgName}</strong></> : ''}. You’ll sign in with {info.email}.
            </p>
            <label className="fl">Choose a password</label>
            <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !busy && submit()} />
            <p className="meta">At least eight characters.{info.kind === 'trial' ? ` Your ${TRIAL_DAYS}-day free trial starts when you press the button.` : info.kind === 'join' ? ' An admin still has to approve your request.' : ''}</p>
            <div className="btnrow"><button className="btn" onClick={submit} disabled={busy}>{busy ? 'One moment…' : 'Confirm my email'}</button></div>
            {err && <p className="err" role="alert">{err}</p>}
          </>}
      </div>
    </div>
  );
}

function RequestAccess({ onDone }) {
  const [f, setF] = useState({ name: '', email: '', orgName: '', note: '' });
  const [orgs, setOrgs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [sent, setSent] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const orgId = useId();

  useEffect(() => { listOrganizationNames().then(setOrgs).catch(() => setOrgs([])); }, []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const res = await requestAccess(f);
      setSent(res?.org ?? f.orgName);
    } catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  }

  if (sent) {
    return (
      <>
        <h2>Your request has gone to {sent}.</h2>
        <p>
          Check your inbox now for a link that confirms your email and lets you choose a password. An
          admin there still has to approve you, and you get a welcome email when they do.
        </p>
        <div className="fp-actions"><button className="fp-link" type="button" onClick={onDone}>Back to sign in</button></div>
      </>
    );
  }

  return (
    <form onSubmit={submit} noValidate>
      <h2>Request access</h2>
      <p className="fp-note">Ask to join an organization already using the portal.</p>
      <Field label="Your name" value={f.name} onChange={set('name')} />
      <Field label="Your email" type="email" autoComplete="username" value={f.email} onChange={set('email')} />
      <label htmlFor={orgId}>Organization</label>
      {orgs.length ? (
        <select id={orgId} value={f.orgName} onChange={set('orgName')}>
          <option value="">Choose one</option>
          {orgs.map((o) => <option key={o.id ?? o.name} value={o.name}>{o.name}</option>)}
        </select>
      ) : (
        <input id={orgId} type="text" value={f.orgName} onChange={set('orgName')}
          placeholder="Type the name as your champion gave it to you" />
      )}
      <Field label="Anything they should know, optional" value={f.note} onChange={set('note')} />
      <div className="fp-actions">
        <button className="fp-btn navy" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Request access'}</button>
        <button className="fp-link" type="button" onClick={onDone}>Back to sign in</button>
      </div>
      {err && <p className="fp-error" role="alert">{err}</p>}
    </form>
  );
}

function ForgotPassword({ onDone }) {
  const [step, setStep] = useState('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  async function ask() {
    setBusy(true); setErr(null);
    try {
      const res = await requestPasswordReset(email);
      setStep(res?.hosted ? 'hosted' : 'code');
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  async function finish() {
    if (password !== confirm) return setErr('Those two passwords do not match.');
    setBusy(true); setErr(null);
    try { await resetPassword({ email, code, password }); setStep('done'); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  const back = <button className="fp-link" type="button" onClick={onDone}>Back to sign in</button>;
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); if (step === 'email') ask(); else if (step === 'code') finish(); }}>
      <h2>Forgot password</h2>
      <p className="fp-note">Set a new password for your account.</p>
      {step === 'email' && (
        <>
          <Field label="Your email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          <p className="fp-note">
            We send a six digit code. It works once and expires in thirty minutes. If the address
            has no account, nothing is sent, and this page says the same thing either way.
          </p>
          <div className="fp-actions">
            <button className="fp-btn navy" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send the code'}</button>
            {back}
          </div>
        </>
      )}

      {step === 'hosted' && (
        <>
          <p>Check your inbox. The link signs you in and lets you set a new password.</p>
          <div className="fp-actions">{back}</div>
        </>
      )}

      {step === 'code' && (
        <>
          <Field label="Code" value={code} onChange={(e) => setCode(e.target.value)} />
          <PasswordField label="New password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <PasswordField label="Type it again" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <div className="fp-actions">
            <button className="fp-btn navy" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Set the password'}</button>
          </div>
        </>
      )}

      {step === 'done' && (
        <>
          <p>Done. Sign in with the new password.</p>
          <div className="fp-actions">{back}</div>
        </>
      )}

      {err && <p className="fp-error" role="alert">{err}</p>}
    </form>
  );
}


/**
 * Where a password reset email lands. The link has already signed the person
 * in, so this only has to take the new password. Until they set one, the
 * portal stays out of reach.
 */
export function SetNewPassword({ onDone }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (password.length < 8) return setErr('Use at least eight characters.');
    if (password !== confirm) return setErr('Those two passwords do not match.');
    setBusy(true); setErr(null);
    try { await resetPassword({ password }); onDone(); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="signin">
      <h1 className="pagetitle">Choose a new password</h1>
      <p className="lede">You followed a reset link. Set your new password to continue.</p>
      <div className="panel" style={{ maxWidth: 420 }}>
        <label className="fl">New password</label>
        <PasswordInput autoComplete="new-password" value={password}
          onChange={(e) => setPassword(e.target.value)} />
        <label className="fl">Type it again</label>
        <PasswordInput autoComplete="new-password" value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()} />
        <div className="btnrow">
          <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Set the password'}</button>
          <button className="btn ghost" onClick={() => signOut()}>Cancel</button>
        </div>
        {err && <p className="err">{err}</p>}
      </div>
      <p className="meta" style={{ maxWidth: 420, marginTop: 16 }}>
        If this page says the link has expired, go back to Forgot password and ask for a new one.
        Links work once and last about an hour.
      </p>
    </div>
  );
}
