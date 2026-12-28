import './landing.js';
import { note, rows, sizes, terms } from './prices.js';

const el = (tag, text) => { const e = document.createElement(tag); e.textContent = text; return e; };
const chosen = { size: sizes[0].id, cycle: terms[0].id };
const prices = [];

const trs = rows(chosen.size, chosen.cycle).map((r) => {
  const tr = document.createElement('tr');
  const name = el('th', r.name);
  name.scope = 'row';
  const price = el('td', r.price);
  prices.push(price);
  tr.append(name, price, el('td', r.adds));
  return tr;
});
document.getElementById('price-rows').append(...trs);
document.getElementById('price-note').textContent = note;

function show() {
  const now = rows(chosen.size, chosen.cycle);
  now.forEach((r, i) => { prices[i].textContent = r.price; });
  document.getElementById('price-said').textContent = now.map((r) => `${r.name}: ${r.price}.`).join(' ');
}

function choices(id, key, options) {
  const buttons = options.map((o) => {
    const b = el('button', o.label);
    b.type = 'button';
    b.className = 'lp-pick';
    b.setAttribute('aria-pressed', String(o.id === chosen[key]));
    b.addEventListener('click', () => {
      chosen[key] = o.id;
      buttons.forEach((other) => other.setAttribute('aria-pressed', String(other === b)));
      show();
    });
    return b;
  });
  document.getElementById(id).append(...buttons);
}
choices('size-choices', 'size', sizes);
choices('term-choices', 'cycle', terms);
