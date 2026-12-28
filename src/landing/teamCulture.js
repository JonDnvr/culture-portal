// /team-culture: the survey code box. A plain request to the public check_info function, so the page loads without the
// Supabase library.
import './pages.js';
import { useCode } from './surveyCode.js';

async function lookup(code) {
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/rest/v1/rpc/check_info`, {
    method: 'POST',
    headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_code: code })
  });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

const form = document.getElementById('usecode');
const input = form.querySelector('input');
const button = form.querySelector('button');
const error = form.querySelector('[role="alert"]');
const say = (text) => { error.textContent = text; error.hidden = !text; };

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  button.disabled = true; say('');
  const r = await useCode(lookup, input.value);
  if (r.go) { window.location.assign(r.go); return; }
  button.disabled = false;
  say(r.error); input.focus();
});
// Coming back with the Back button finds the button usable again.
window.addEventListener('pageshow', () => { button.disabled = false; });
