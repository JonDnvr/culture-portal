import './landing.js';
import { CS_GROUP, SIX, hexSVG } from '../checks/six.js';

document.getElementById('hex').innerHTML = hexSVG();
document.getElementById('six').append(...SIX.map((c) => {
  const li = document.createElement('li');
  li.style.borderTopColor = CS_GROUP[c.grp].color;
  const h = document.createElement('h3'); h.textContent = c.name;
  const p = document.createElement('p'); p.textContent = c.ask;
  li.append(h, p);
  return li;
}));
