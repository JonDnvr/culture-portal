// The surveys app at /checks: its own page and look, with the portal's sign-in. ?check= picks a leader check.
import './checks.css';
import { auth } from './core.js';

const kind = new URLSearchParams(window.location.search).get('check');
const root = document.getElementById('hlg-pact-root');
const page = ['inspire', 'maturity'].includes(kind)
  ? Promise.all([import('./leader.js'), import('./leader.css')]).then(([m]) => () => { document.title = kind === 'inspire' ? 'Inspirational Leadership Check' : 'Leadership Maturity Check'; m.start(root, kind); })
  : import('./team.js').then((m) => () => m.start(root));
Promise.all([page, auth.start()]).then(([start]) => start())
  .catch(() => { root.innerHTML = '<p class="hlg-wait">This page didn’t load. Check your connection, then refresh.</p>'; });
