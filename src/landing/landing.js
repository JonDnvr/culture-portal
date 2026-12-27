// What every landing page does: its look, counting a tracked link, and the booking link.
// Plain script, no React and no Supabase, so the pages load fast.
import '../front.css';
import './landing.css';
import { captureSource, DEBRIEF_URL } from '../lib/campaign.js';
import logo from '../assets/hlg-logo.webp';

captureSource(window.location.search);
document.querySelectorAll('img[data-logo]').forEach((i) => { i.src = logo; });
document.querySelectorAll('a[data-debrief]').forEach((a) => {
  if (DEBRIEF_URL) a.href = DEBRIEF_URL; else a.hidden = true;
});
