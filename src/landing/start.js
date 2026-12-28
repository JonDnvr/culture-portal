// The free trial's sign-up. The same createPortal call as the portal's own "start a portal" screen.
import './pages.js';
import { createPortal, getSession } from '../lib/api.js';
import { captureInvite } from '../lib/invited.js';
import { signedInAddress } from '../lib/startLink.js';
import { BUNDLE } from '../../supabase/functions/_shared/bundles.js';
import { choiceFrom } from '../../supabase/functions/_shared/planChoice.js';
import { submitTrial } from './trialForm.js';

const $ = (id) => document.getElementById(id);
const form = $('trial');
const sent = $('sent');
const button = form.querySelector('button[type="submit"]');
const choice = choiceFrom(window.location.search);
let again = false;

captureInvite(document.referrer, window.location.origin);
if (choice) {
  $('chosen').textContent = `You chose ${BUNDLE[choice.plan].name}. You can set up payment once your portal opens.`;
  $('chosen').hidden = false;
}

const showError = (box, message) => { const p = box.querySelector('[role="alert"]'); p.textContent = message ?? ''; p.hidden = !message; };

async function send(box, btn, waiting) {
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = waiting;
  showError(box, ''); $('sent-again').hidden = true;
  const r = await submitTrial(createPortal, Object.fromEntries(new FormData(form)), choice);
  if (r.go) { window.location.assign(r.go); return; }
  btn.disabled = false; btn.textContent = label;
  if (r.error) { showError(box, r.error); return; }
  if (!r.sent) return;
  $('sent-to').textContent = r.sent;
  $('sent-again').hidden = !again;
  again = true;
  form.hidden = true; sent.hidden = false;
  if (box === form) sent.focus();
}

form.addEventListener('submit', (e) => { e.preventDefault(); send(form, button, 'One moment…'); });
$('again').addEventListener('click', () => send(sent, $('again'), 'Sending…'));
$('change').addEventListener('click', () => { again = false; showError(sent, ''); sent.hidden = true; form.hidden = false; $('championEmail').focus(); });

if (window.self !== window.top) {
  // Framed in another site: the trial opens in the whole window, like signing in.
  form.hidden = true; $('framed').hidden = false;
  $('framed').querySelector('a').href = window.location.href;
} else {
  // Someone signed in goes to the portal, which offers to start one if they have none.
  getSession().then((s) => {
    if (s) window.location.replace(signedInAddress(window.location.search));
    else button.disabled = false;
  }, () => { button.disabled = false; });
}
