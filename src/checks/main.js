// The surveys app at /checks: its own page and look, with the portal's sign-in. ?check= picks a check, or all of them on
// one page. With none, a survey code picks its own kind, someone whose saved work is all in the original team check
// gets that one, and everyone else gets the current one.
import '../front.css';
import './checks.css';
import { auth, startAll, startUnsubscribe } from './core.js';
import { supabase, rpc } from './client.js';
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
const page = params.has('unsubscribe') ? Promise.resolve(() => { document.title = 'Unsubscribe'; startUnsubscribe(root); })
  : kind === 'all' ? Promise.resolve(() => { document.title = 'Free culture and leadership checks'; startAll(root); })
  : ['inspire', 'maturity'].includes(kind)
  ? Promise.all([import('./leader.js'), import('./leader.css')]).then(([m]) => () => { document.title = kind === 'inspire' ? 'Inspirational Leadership Check' : 'Leadership Maturity Check'; m.start(root, kind); })
  : null;
const signedIn = auth.start();
Promise.all([page ?? teamPage(), signedIn]).then(([start]) => { movedNote(); return start(); })
  .catch(failed);

/** The team check's two versions share their screens (team.js). */
async function teamPage() {
  const which = await teamKind();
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
    // A sign-in return or an account link: whoever has only original results or surveys lands on them.
    if (auth.current() && !params.has('team')) {
      const has = async (k) => {
        const [results, surveys] = await Promise.all([supabase.from('check_results').select('id').eq('kind', k).limit(1), rpc('my_checks', { p_kind: k })]);
        return !!(results.data?.length || surveys?.length);
      };
      if (!(await has('culture')) && await has('team')) return 'team';
    }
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
