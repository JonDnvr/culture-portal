/**
 * Long press on a compact card (R11.28). A tap still opens the card; holding it
 * about half a second marks it `data-peek`, and the CSS shows it as Expanded
 * would. The mark is an attribute, not a React class, so a re-render keeps it.
 */
const CARDS = '.placement,.sessrow,.teamcard';
const HOLD_MS = 450;
const SLOP = 10;

export const clearPeek = (doc = typeof document === 'undefined' ? null : document) =>
  doc?.querySelectorAll?.('[data-peek]').forEach((el) => el.removeAttribute('data-peek'));

/** One set of listeners for the whole page. Returns the function that removes them. */
export function installLongPress(doc = document) {
  let press = null;       // { card, id, x, y, timer, moved }
  let swallow = false;    // the click after a long press is not a click
  const stop = () => { if (press) clearTimeout(press.timer); };
  const cancel = () => { stop(); if (press) press.moved = true; };

  const down = (e) => {
    if (e.isPrimary === false) { cancel(); return; }   // a second finger
    stop();
    press = null;
    swallow = false;
    const card = e.target.closest?.(CARDS) ?? null;
    press = { card, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, timer: 0 };
    if (e.pointerType !== 'touch' || !card || !doc.documentElement.classList.contains('rv-compact')
      || e.target.closest('input,select,textarea')) return;
    press.timer = setTimeout(() => {
      if (!card.hasAttribute('data-peek')) { clearPeek(doc); card.setAttribute('data-peek', ''); }
      swallow = true;
    }, HOLD_MS);
  };
  const move = (e) => {
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) cancel();
  };
  const up = (e) => {
    stop();
    // A click, if one comes, comes right after this.
    if (swallow) setTimeout(() => { swallow = false; }, 350);
    else if (press && e.pointerId === press.id && !press.moved) {
      // A tap or press anywhere else closes what was open, once its own click has gone through.
      const at = e.target;
      setTimeout(() => doc.querySelectorAll('[data-peek]').forEach((el) => { if (!el.contains(at)) el.removeAttribute('data-peek'); }), 80);
    }
    press = null;
  };
  const gone = () => { cancel(); press = null; if (swallow) setTimeout(() => { swallow = false; }, 350); };
  const click = (e) => {
    if (!swallow) return;
    swallow = false;
    e.preventDefault();
    e.stopPropagation();
  };
  const menu = (e) => {
    if ((swallow || press?.timer) && e.target.closest?.(CARDS) && !e.target.closest('input,textarea')) e.preventDefault();
  };

  const on = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', gone], ['scroll', cancel], ['click', click], ['contextmenu', menu]];
  on.forEach(([type, f]) => doc.addEventListener(type, f, true));
  return () => { stop(); on.forEach(([type, f]) => doc.removeEventListener(type, f, true)); };
}
