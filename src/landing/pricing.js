import './pages.js';
import { lede, plans, sizeLabels, termLabels, yearlyNote } from './prices.js';

const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
let size = 'small';
let cycle = 'monthly';

function draw() {
  document.querySelectorAll('[data-people]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.people === size)));
  document.querySelectorAll('[data-billing]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.billing === cycle)));
  document.getElementById('yearly').hidden = cycle !== 'yearly';
  document.getElementById('plans').replaceChildren(...plans(size, cycle).map((p) => el('div', { className: 'fp-plan' },
    el('h2', { textContent: p.name }),
    el('div', { className: 'fp-amt' }, `${p.price} `, el('small', { textContent: p.per })),
    el('ul', {}, ...p.bullets.map((t) => el('li', { textContent: t })),
      ...(p.past ? [el('li', { className: 'fp-past', textContent: p.past })] : [])),
    el('a', { className: 'fp-btn', href: p.href, textContent: `Choose ${p.name}` }))));
}

document.getElementById('lede').textContent = lede;
document.getElementById('yearly').textContent = yearlyNote;
document.querySelectorAll('[data-people]').forEach((b) => { b.textContent = sizeLabels[b.dataset.people]; b.addEventListener('click', () => { size = b.dataset.people; draw(); }); });
document.querySelectorAll('[data-billing]').forEach((b) => { b.textContent = termLabels[b.dataset.billing]; b.addEventListener('click', () => { cycle = b.dataset.billing; draw(); }); });
draw();
