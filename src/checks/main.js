// The surveys app at /checks: its own page and look, with the portal's sign-in. ?check= picks a leader check, or all of them on one page.
import '../front.css';
import './checks.css';
import { auth, startAll, startUnsubscribe, startConfirm } from './core.js';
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
const page = params.has('confirm') ? Promise.resolve(() => { document.title = 'Confirm your email'; startConfirm(root); })
  : params.has('unsubscribe') ? Promise.resolve(() => { document.title = 'Unsubscribe'; startUnsubscribe(root); })
  : kind === 'all' ? Promise.resolve(() => { document.title = 'Free culture and leadership checks'; startAll(root); })
  : ['inspire', 'maturity'].includes(kind)
  ? Promise.all([import('./leader.js'), import('./leader.css')]).then(([m]) => () => { document.title = kind === 'inspire' ? 'Inspirational Leadership Check' : 'Leadership Maturity Check'; m.start(root, kind); })
  : import('./team.js').then((m) => () => m.start(root));
Promise.all([page, auth.start()]).then(([start]) => { movedNote(); return start(); })
  .catch(failed);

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
