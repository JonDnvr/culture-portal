// The surveys app at /checks: its own page and look, with the portal's sign-in. ?check= picks a check, or all of them on
// one page. With none, a survey code picks its own kind, and everyone else gets the current team check. The original
// team check is retired: it opens only for its own codes and ?check=team.
import '../front.css';
import './checks.css';
import '../landing/front-pages.css';
import { auth, startAll, startUnsubscribe } from './core.js';
import { landingFor } from './direct.js';
import { rpc } from './client.js';
import { captureSource } from '../lib/campaign.js';
import { isChunkError, mayRecover, recover, UPDATING } from '../lib/reload.js';

captureSource(window.location.search);
const params = new URLSearchParams(window.location.search);
const kind = params.get('check');
const root = document.getElementById('hlg-pact-root');

/** Someone who followed an old website link, and isn't signed in, hears where their saved work went. */
function movedNote() {
  if (new URLSearchParams(window.location.search).get('from') !== 'site' || auth.current()) return;
  const p = document.createElement('p');
  p.className = 'hlg-moved';
  p.textContent = 'Our surveys moved here. Saved results from the website are kept by email address: create a free account with the same email and choose a password once. If you already have an account, use “Forgot password” once.';
  root.before(p);
  // Each screen scrolls to the top of the app, so leave room for this above it.
  root.style.scrollMarginTop = `${p.offsetHeight + 32}px`;
}
const signedIn = auth.start();
const page = params.has('unsubscribe') ? Promise.resolve(() => { document.title = 'Unsubscribe'; startUnsubscribe(root); })
  : kind === 'all' || (!kind && params.has('account') && !['code', 'results', 'team', 'k'].some((k) => params.has(k))) ? signedIn.then(() => (kind === 'all' && !auth.current()
    ? () => { document.title = 'Free culture and leadership checks'; startAll(root); }
    : import('./mine.js').then((m) => () => { document.title = 'My surveys'; m.startMine(root); })))
  : ['inspire', 'maturity'].includes(kind)
  ? Promise.all([import('./leader.js'), import('./leader.css')]).then(([m]) => () => { document.title = kind === 'inspire' ? 'Inspirational Leadership Check' : 'Leadership Maturity Check'; m.start(root, kind); })
  : null;
/** Signed out, a bare survey address goes to its landing page. */
const landing = signedIn.then(() => (auth.current() ? null : landingFor(window.location.search, window.sessionStorage)));
landing.then((to) => {
  if (to) return window.location.replace(to);
  return Promise.all([page ?? teamPage(), signedIn]).then(([start]) => { movedNote(); return start(); });
}).catch(failed);

/** The team check's two versions share their screens (team.js). */
async function teamPage() {
  const which = await teamKind();
  // The retired version stays out of search results.
  if (which === 'team') document.head.append(Object.assign(document.createElement('meta'), { name: 'robots', content: 'noindex' }));
  const [screens, survey] = await Promise.all([import('./team.js'), which === 'team' ? import('./teamSurvey.js').then((m) => m.TEAM_SURVEY) : import('./cultureSurvey.js').then((m) => m.CULTURE_SURVEY)]);
  return () => screens.start(root, survey);
}

/** Which version this address is for. A lookup that fails means the current one; its screens say what went wrong. */
async function teamKind() {
  try {
    await signedIn;
    const code = (params.get('code') || params.get('results') || '').trim().toLowerCase();
    // The code's own kind wins, so every link already sent opens its survey.
    if (code) {
      const info = await rpc('check_info', { p_code: code });
      if (info?.kind === 'team' || info?.kind === 'culture') return info.kind;
    }
    if (kind === 'team' || kind === 'culture') return kind;
  } catch { /* the current one */ }
  return 'culture';
}

/** A file that didn't arrive, often mid-release, is fetched afresh and the page reloaded. */
function failed(error) {
  const say = (text) => { root.innerHTML = `<p class="hlg-wait">${text}</p>`; };
  const gaveUp = () => {
    say('This page didn’t load. Check your connection, then refresh.');
    if (!isChunkError(error)) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Reload';
    b.onclick = () => { say(UPDATING); recover(error, { manual: true }); };
    root.append(b);
  };
  if (!isChunkError(error) || !mayRecover()) return gaveUp();
  say(UPDATING);
  recover(error).then((ok) => { if (!ok) gaveUp(); });
}
