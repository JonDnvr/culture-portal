import './landing.js';
import { heads, note, rows } from './prices.js';

const cell = (tag, text, scope) => { const c = document.createElement(tag); c.textContent = text; if (scope) c.scope = scope; return c; };
document.getElementById('small-head').textContent = heads.small;
document.getElementById('large-head').textContent = heads.large;
document.getElementById('price-rows').append(...rows().map((r) => {
  const tr = document.createElement('tr');
  tr.append(cell('th', r.name, 'row'), cell('td', r.small), cell('td', r.large), cell('td', r.adds));
  return tr;
}));
document.getElementById('price-note').textContent = note;
