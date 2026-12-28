// What the survey, trial, sign-up and pricing pages do on arrival: their look, counting a tracked link, the logo.
// Plain script, no React.
import './front-pages.css';
import { captureSource } from '../lib/campaign.js';
import logo from '../assets/hlg-logo.webp';

captureSource(window.location.search);
document.querySelectorAll('img[data-logo]').forEach((i) => { i.src = logo; });
