/**
 * The width of an Execute grid's title column (R11.28), kept per list in this
 * browser, with a phone's width apart from a computer's. While the grip is
 * dragged only the table's --namew changes, so no row re-renders.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export const TITLE_W = { min: 120, max: 640, computer: 260, phone: 170, step: 16 };
const PHONE = '(max-width:540px)';
const media = () => (typeof window !== 'undefined' ? window.matchMedia?.(PHONE) ?? null : null);
const read = (key) => { try { return Number(localStorage.getItem(key)) || null; } catch { return null; } };
const write = (key, v) => { try { if (v == null) localStorage.removeItem(key); else localStorage.setItem(key, String(v)); } catch { /* private mode */ } };

export function useTitleWidth(noun) {
  const [phone, setPhone] = useState(() => !!media()?.matches);
  useEffect(() => {
    const m = media();
    const on = () => setPhone(m.matches);
    m?.addEventListener?.('change', on);
    return () => m?.removeEventListener?.('change', on);
  }, []);
  const key = `cp.namew.${noun}${phone ? '.phone' : ''}`;
  const [, setSaved] = useState(0);
  // Never more than 65% of what can be seen, so the other columns stay in reach.
  const [area, setArea] = useState(null);
  const watch = useRef(null);
  const wrapRef = useCallback((el) => {
    watch.current?.disconnect();
    watch.current = null;
    if (!el) return;
    setArea(el.clientWidth);
    if (typeof ResizeObserver !== 'undefined') {
      watch.current = new ResizeObserver(() => setArea(el.clientWidth));
      watch.current.observe(el);
    }
  }, []);
  const tableRef = useRef(null);
  const drag = useRef(null);
  const max = Math.max(TITLE_W.min, Math.min(TITLE_W.max, area ? Math.floor(area * 0.65) - 16 : TITLE_W.max));
  const clamp = (v) => Math.round(Math.max(TITLE_W.min, Math.min(max, v)));
  const fallback = phone ? TITLE_W.phone : TITLE_W.computer;
  const px = clamp(read(key) ?? fallback);
  const keep = (v) => { write(key, v); setSaved((n) => n + 1); };

  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (d && d.now !== d.from) keep(d.now);
  };
  const grip = {
    role: 'separator', tabIndex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Title column width',
    'aria-valuenow': px, 'aria-valuemin': TITLE_W.min, 'aria-valuemax': max,
    onPointerDown: (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      drag.current = { x: e.clientX, from: px, now: px };
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d) return;
      d.now = clamp(d.from + e.clientX - d.x);
      tableRef.current?.style.setProperty('--namew', `${d.now}px`);
      e.currentTarget.setAttribute('aria-valuenow', d.now);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onDoubleClick: () => keep(null),
    onKeyDown: (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(e.key)) return;
      e.preventDefault();
      keep(e.key === 'Home' ? null : clamp(px + (e.key === 'ArrowLeft' ? -TITLE_W.step : TITLE_W.step)));
    }
  };
  return { px, grip, wrapRef, tableRef };
}
