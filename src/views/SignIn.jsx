import React, { useEffect, useState } from 'react';
import stone from '../assets/horizon-stone.webp';
import hlgLogo from '../assets/hlg-logo.webp';
import { PasswordInput } from '../components/ui.jsx';
import { TRIAL_DAYS, money } from '../lib/billing.js';
import { BUNDLES, DEFAULT_BUNDLE_PRICES } from '../../supabase/functions/_shared/bundles.js';
import { ALL_CHECKS, CHECK_PAGES, checkIcon } from '../lib/checkPages.js';
import {
  signIn, signOut, createPortal, linkInfo, openLink, renewLink, requestAccess, requestPasswordReset, resetPassword,
  listOrganizationNames, getBundlePricing
} from '../lib/api.js';

/**
 * The front door, in Horizon Line Group's own look since nobody has picked an
 * organization yet. Written for a prospect first (what this is, why it works,
 * start a trial) and for members second (sign in).
 *
 * It can sit in an iframe on horizonlinegroup.com. Framed, the buttons open
 * the portal at full size instead of signing in inside the frame, because
 * Stripe and the portal itself need the whole window.
 */
// The team check is the one front door; the leadership checks sit behind one link.
const FRONT = CHECK_PAGES.filter((c) => c.kind === 'culture');
const FRAMED = (() => { try { return window.self !== window.top; } catch { return true; } })();
const startMode = () => {
  const m = new URLSearchParams(window.location.search).get('mode');
  return ['signin', 'create', 'request', 'forgot'].includes(m) ? m : 'signin';
};
const fullUrl = (mode) => `${window.location.origin}${window.location.pathname}?mode=${mode}`;

/** The header the free checks also have, so moving between them feels like one site. */
function FrontHeader({ onSignIn }) {
  return (
    <header className="hlg-top">
      <div className="hlg-bar">
        <a className="hlg-mark" href="https://horizonlinegroup.com" target="_top" rel="noopener">
          <img className="hlg-logo" src={hlgLogo} alt="" />
          <span>Horizon Line Group</span>
        </a>
        <div className="hlg-acct">
          {FRAMED
            ? <a className="btn small" href={fullUrl('signin')} target="_top">Sign in</a>
            : <button className="btn small" onClick={onSignIn}>Sign in</button>}
        </div>
      </div>
      <nav className="hlg-nav" aria-label="Culture Portal and free checks">
        <a href="/" target="_top" aria-current="page"><span className="lg">Culture Portal</span><span className="sm">Portal</span></a>
        <a className="hlg-navk" href={ALL_CHECKS} target="_top"><span className="w">Free&nbsp;</span>checks</a>
        {FRONT.map((c) => (
          <a key={c.kind} href={c.href} target="_top"><span className="lg">{c.name}</span><span className="sm">{c.short}</span></a>
        ))}
      </nav>
    </header>
  );
}

export default function SignIn({ invite = null }) {
  const [mode, setMode] = useState(startMode);
  const go = (m) => {
    setMode(m);
    document.querySelector('.hlg-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className={FRAMED ? 'hlg framed' : 'hlg'}>
      <FrontHeader onSignIn={() => go('signin')} />

      <div className="hlg-grid">
        <section className="hlg-pitch" aria-labelledby="hlg-h1">
          <img className="hlg-hero" src={stone} width="1400" height="283"
            alt="A stone with a single white line across it, the sea behind." />
          <h1 id="hlg-h1" className="hlg-h1">Your culture, practiced regularly.</h1>
          <p className="hlg-lede">
            Most culture lives on a wall. The Culture Portal defines behaviors people can name, and runs
            the follow-through where those behaviors show up, with a coach that keeps the record. A few
            minutes a week is enough.
          </p>
        </section>

        <section className="hlg-more" aria-label="What you get">
          <div className="hlg-trial">
            <div>
              <h2>Try it free for 30 days</h2>
              <p>
                <strong>Build your culture in 30 days. Keep it, whether or not you subscribe.</strong> No card
                to start. Gather what your team sees, turn it into values and behaviors, and practice them.
                Launch your culture is included with any annual plan, or with Complete.
              </p>
              <p>
                If you don't subscribe, nothing is deleted. The culture champion can still sign in and
                print or save your purpose, values and behaviors as a PDF. Teammates lose access.
              </p>
            </div>
            {FRAMED
              ? <a className="btn hlg-gold" href={fullUrl('create')} target="_top">Start your free trial</a>
              : <button className="btn hlg-gold" onClick={() => go('create')}>Start your free trial</button>}
          </div>

          <h2 className="hlg-youget">You get</h2>
          <ul className="hlg-four">
            <li><strong>Name</strong> Values turned into behaviors, with tips and questions that bring
              them to life.</li>
            <li><strong>Practice</strong> Run team rhythms live, in the room, or on everyone's own time
              outside the app.</li>
            <li><strong>Execute</strong> Rocks, measures, issues, decisions and commitments, each with
              an owner. Review shows what was delivered.</li>
            <li><strong>Track</strong> Recognize someone in seconds and tell the stories. The awards
              wall tracks streaks and promises kept.</li>
            <li><strong>Miles, your AI coach</strong> Ask anything about your culture or your work.
              Drafts behaviors, agendas, and recaps what the record says.</li>
          </ul>

          <p className="hlg-members">
            <strong>Already part of a portal?</strong> Sign in with the account set up for you or
            request access from your company.
          </p>
        </section>

        <section className="hlg-panel" aria-label="Sign in, or take a free check">
          {FRAMED ? (
            <div className="panel hlg-framed">
              <h2 className="hlg-panelh">Open the portal</h2>
              <p className="meta">It opens full size, so you can work in it comfortably.</p>
              <div className="btnrow">
                <a className="btn" href={fullUrl('signin')} target="_top">Sign in</a>
                <a className="btn ghost" href={fullUrl('create')} target="_top">Start a free trial</a>
                <a className="btn ghost" href={fullUrl('request')} target="_top">Request access</a>
              </div>
            </div>
          ) : (
            <>
              <div className="tabs hlg-tabs">
                <button className="tab" aria-pressed={mode === 'signin' || mode === 'forgot'} onClick={() => setMode('signin')}>Sign in</button>
                <button className="tab" aria-pressed={mode === 'create'} onClick={() => setMode('create')}>Start a free trial</button>
                <button className="tab" aria-pressed={mode === 'request'} onClick={() => setMode('request')}>Request access</button>
              </div>

              {invite && !invite.used && !invite.expired && (
                <p className="hlg-invite" role="status"><strong>You're invited to join {invite.orgName}.</strong> Sign in as {invite.email} to accept.</p>
              )}
              {mode === 'signin' && <SignInForm onForgot={() => setMode('forgot')} />}
              {mode === 'create' && <CreatePortal />}
              {mode === 'request' && <RequestAccess onDone={() => setMode('signin')} />}
              {mode === 'forgot' && <ForgotPassword onDone={() => setMode('signin')} />}
            </>
          )}

          <div className="hlg-try">
            <h2 className="hlg-youget">Free checks, no account needed</h2>
            <ul>
              {FRONT.map((c) => (
                <li key={c.kind}><a href={c.href} target="_top">
                  <span className="ico" dangerouslySetInnerHTML={{ __html: checkIcon(c.kind) }} />
                  <span><strong>{c.name}</strong>{c.blurb}</span><span className="go">{c.minutes} min →</span>
                </a></li>
              ))}
            </ul>
            <p className="hlg-morechecks"><a href={ALL_CHECKS} target="_top">More leadership checks</a></p>
          </div>
        </section>
      </div>

      <footer className="hlg-foot">
        Built to drive high performing culture: name the behaviors, practice them with rhythm, and
        integrate them into how you already run.{' '}
        <a href="https://horizonlinegroup.com" target="_top" rel="noopener">horizonlinegroup.com</a>
      </footer>
    </div>
  );
}

function Field({ label, hint, ...rest }) {
  return (
    <>
      <label className="fl">{label}</label>
      <input type="text" {...rest} />
      {hint && <p className="meta">{hint}</p>}
    </>
  );
}

function SignInForm({ onForgot }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  async function submit() {
    setBusy(true); setErr(null);
    try { await signIn(email, password); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }
  const onEnter = (e) => e.key === 'Enter' && submit();

  return (
    <>
      <div className="panel">
        <Field label="Email" autoComplete="username" value={email}
          onChange={(e) => setEmail(e.target.value)} onKeyDown={onEnter} />
        <label className="fl">Password</label>
        <PasswordInput autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} onKeyDown={onEnter} />
        <div className="btnrow">
          <button className="btn" onClick={submit} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <button className="btn ghost" onClick={onForgot}>Forgot password</button>
        </div>
        {err && <p className="err">{err}</p>}
      </div>
      <p className="meta" style={{ marginTop: 12 }}>
        Your organization and your role are assigned by your culture champion or administrator. The account you use
        for the free checks works here too.
      </p>
    </>
  );
}

function CreatePortal() {
  const [f, setF] = useState({ orgName: '', subtitle: '', championName: '', championEmail: '' });
  const [sentTo, setSentTo] = useState('');
  const [again, setAgain] = useState(false);
  const [bundlePrices, setBundlePrices] = useState(DEFAULT_BUNDLE_PRICES);
  useEffect(() => { getBundlePricing().then((r) => r && setBundlePrices(r)).catch(() => {}); }, []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit() {
    setBusy(true); setErr(null); setAgain(false);
    try {
      const res = await createPortal(f);
      // Already shown to be theirs: straight to choosing a password. Otherwise the email comes first.
      if (res?.status === 'confirm') { window.location.assign(`/?verify=${res.token}`); return; }
      if (res?.status === 'check-email') { setAgain(!!sentTo); setSentTo(res.email); }
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }

  if (sentTo) {
    return (
      <div className="panel">
        <h2 className="hlg-panelh">Check your email</h2>
        <p>We sent a link to <strong style={{ overflowWrap: 'anywhere' }}>{sentTo}</strong>. Open it and press the button to open your portal. Your {TRIAL_DAYS} days start then.</p>
        <p className="meta">The link lasts 4 days and works once. It can take a few minutes; look in junk mail too.</p>
        <div className="btnrow">
          <button className="btn" onClick={submit} disabled={busy}>{busy ? 'Sending…' : 'Send it again'}</button>
          <button className="btn ghost" onClick={() => { setSentTo(''); setErr(null); setAgain(false); }}>Change the address</button>
        </div>
        {again && <p className="meta" role="status">Sent again. Use the newest email: earlier links no longer work.</p>}
        {err && <p className="err" role="alert">{err}</p>}
      </div>
    );
  }

  return (
    <>
      <div className="panel">
        <h2 className="hlg-panelh">Start your {TRIAL_DAYS}-day free trial</h2>
        <p className="meta" style={{ marginTop: 0 }}>
          You become the culture champion: you run the portal for your organization and keep access
          whatever happens to the plan.
        </p>

        <div className="pricebox">
          {BUNDLES.map((b) => (
            <div key={b.id}><strong>{b.name}</strong><span>{money(bundlePrices[b.id].small_monthly)} a month for up to 9 people, {money(bundlePrices[b.id].large_monthly)} up to {bundlePrices.included}</span></div>
          ))}
        </div>
        <p className="meta">
          A year costs ten months. Pick a bundle and set up payment only if you keep it. The trial
          runs {TRIAL_DAYS} days, with no card, and has everything except Launch your culture, which is
          included with any annual plan, or with Complete.
        </p>
        <p className="meta">
          <strong>Build your culture in 30 days. Keep it, whether or not you subscribe.</strong> Nothing
          is deleted. You can still sign in and print or save your purpose, values and behaviors as a
          PDF. Your teammates lose access.
        </p>

        <Field label="Organization name" value={f.orgName} onChange={set('orgName')} />
        <Field label="Your name" value={f.championName} onChange={set('championName')} />
        <Field label="Your email" autoComplete="username" value={f.championEmail} onChange={set('championEmail')} />
        <p className="meta">We email you a link to confirm the address. You choose your password there.</p>
        <div className="btnrow">
          <button className="btn hlg-gold" onClick={submit} disabled={busy}>
            {busy ? 'One moment…' : 'Start the free trial'}
          </button>
        </div>
        {err && <p className="err">{err}</p>}
      </div>
      <p className="meta" style={{ marginTop: 12 }}>
        It starts with three example values, three example behaviors and a practice session, all
        marked as examples until you edit them or clear them out.
      </p>
    </>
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
    try { const res = await openLink(token, password); window.location.replace(res.session ? res.next : '/?mode=signin'); }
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

  useEffect(() => { listOrganizationNames().then(setOrgs).catch(() => setOrgs([])); }, []);

  async function submit() {
    setBusy(true); setErr(null);
    try {
      const res = await requestAccess(f);
      setSent(res?.org ?? f.orgName);
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  if (sent) {
    return (
      <>
        <p className="lede">Your request has gone to {sent}.</p>
        <div className="panel" style={{ maxWidth: 480 }}>
          <p>
            Check your inbox now for a link that confirms your email and lets you choose a password. An
            admin there still has to approve you, and you get a welcome email when they do.
          </p>
          <div className="btnrow"><button className="btn ghost" onClick={onDone}>Back to sign in</button></div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="panel">
        <p className="meta" style={{ marginTop: 0 }}>Ask to join an organization already using the portal.</p>
        <Field label="Your name" value={f.name} onChange={set('name')} />
        <Field label="Your email" autoComplete="username" value={f.email} onChange={set('email')} />
        <label className="fl">Organization</label>
        {orgs.length ? (
          <select className="field" value={f.orgName} onChange={set('orgName')}>
            <option value="">Choose one</option>
            {orgs.map((o) => <option key={o.id ?? o.name} value={o.name}>{o.name}</option>)}
          </select>
        ) : (
          <input type="text" value={f.orgName} onChange={set('orgName')}
            placeholder="Type the name as your champion gave it to you" />
        )}
        <Field label="Anything they should know, optional" value={f.note} onChange={set('note')} />
        <div className="btnrow">
          <button className="btn" onClick={submit} disabled={busy}>{busy ? 'Sending…' : 'Request access'}</button>
        </div>
        {err && <p className="err">{err}</p>}
      </div>
    </>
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

  return (
    <>
      <div className="panel">
        <h2 className="hlg-panelh">Forgot password</h2>
        <p className="meta" style={{ marginTop: 0 }}>Set a new password for your account.</p>
        {step === 'email' && (
          <>
            <Field label="Your email" value={email} onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && ask()} />
            <p className="meta">
              We send a six digit code. It works once and expires in thirty minutes. If the address
              has no account, nothing is sent, and this page says the same thing either way.
            </p>
            <div className="btnrow">
              <button className="btn" onClick={ask} disabled={busy}>{busy ? 'Sending…' : 'Send the code'}</button>
              <button className="btn ghost" onClick={onDone}>Back to sign in</button>
            </div>
          </>
        )}

        {step === 'hosted' && (
          <>
            <p>Check your inbox. The link signs you in and lets you set a new password.</p>
            <div className="btnrow"><button className="btn ghost" onClick={onDone}>Back to sign in</button></div>
          </>
        )}

        {step === 'code' && (
          <>
            <Field label="Code" value={code} onChange={(e) => setCode(e.target.value)} />
            <label className="fl">New password</label>
            <PasswordInput autoComplete="new-password" value={password}
              onChange={(e) => setPassword(e.target.value)} />
            <label className="fl">Type it again</label>
            <PasswordInput autoComplete="new-password" value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && finish()} />
            <div className="btnrow">
              <button className="btn" onClick={finish} disabled={busy}>{busy ? 'Saving…' : 'Set the password'}</button>
            </div>
          </>
        )}

        {step === 'done' && (
          <>
            <p>Done. Sign in with the new password.</p>
            <div className="btnrow"><button className="btn" onClick={onDone}>Back to sign in</button></div>
          </>
        )}

        {err && <p className="err">{err}</p>}
      </div>
    </>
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
