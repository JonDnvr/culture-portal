// The surveys app at /checks: its own page and look, with the portal's sign-in.
import './checks.css';
import { auth } from './core.js';
import { start } from './team.js';

auth.start().then(() => start(document.getElementById('hlg-pact-root')));
