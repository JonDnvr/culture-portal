import './pages.js';
import { ledeFor, livePrices, plans, sizeLabelsFor, termLabels, yearlyNote } from './prices.js';
import { DEFAULT_BUNDLE_PRICES } from '../../supabase/functions/_shared/bundles.js';

const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
let size = 'small';
let cycle = 'monthly';
let prices = DEFAULT_BUNDLE_PRICES;   // laid out unseen until the live ones answer

function draw() {
  document.querySelectorAll('[data-people]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.people === size)));
  document.querySelectorAll('[data-billing]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.billing === cycle)));
  document.getElementById('yearly').hidden = cycle !== 'yearly';
  document.getElementById('plans').replaceChildren(...plans(size, cycle, prices).map((p) => el('div', { className: 'fp-plan' },
    el('h2', { textContent: p.name }),
    el('div', { className: 'fp-amt' }, `${p.price} `, el('small', { textContent: p.per })),
    el('ul', {}, ...p.bullets.map((t) => el('li', { textContent: t })),
      ...(p.past ? [el('li', { className: 'fp-past', textContent: p.past })] : [])),
    el('a', { className: 'fp-btn', href: p.href, textContent: `Choose ${p.name}` }))));
}

function words() {
  document.getElementById('lede').textContent = ledeFor(prices);
  const sizes = sizeLabelsFor(prices);
  document.querySelectorAll('[data-people]').forEach((b) => { b.textContent = sizes[b.dataset.people]; });
}

document.body.classList.add('fp-waiting');
words();
document.getElementById('yearly').textContent = yearlyNote;
document.querySelectorAll('[data-people]').forEach((b) => { b.addEventListener('click', () => { size = b.dataset.people; draw(); }); });
document.querySelectorAll('[data-billing]').forEach((b) => { b.textContent = termLabels[b.dataset.billing]; b.addEventListener('click', () => { cycle = b.dataset.billing; draw(); }); });
draw();

livePrices({ url: import.meta.env.VITE_SUPABASE_URL, key: import.meta.env.VITE_SUPABASE_ANON_KEY }).then((got) => {
  prices = got;
  words();
  draw();
  document.body.classList.remove('fp-waiting');
});
