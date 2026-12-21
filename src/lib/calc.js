/**
 * Simple calculations in number fields (R10.11): "=(1+2)/3+9*6" becomes 55.
 * + - * / and parentheses, decimals, and unary minus; no eval. Returns null
 * for anything it can't read.
 */
export function calc(text) {
  const s = String(text ?? '').replace(/^\s*=/, '').replace(/[\s,$]/g, '').replace(/[×x]/g, '*').replace(/÷/g, '/');
  let i = 0;
  const num = () => {
    const m = /^(\d+\.?\d*|\.\d+)(%?)/.exec(s.slice(i));
    if (!m) throw new Error('number');
    i += m[0].length;
    return Number(m[1]) / (m[2] ? 100 : 1);
  };
  const atom = () => {
    if (s[i] === '-') { i += 1; return -atom(); }
    if (s[i] === '+') { i += 1; return atom(); }
    if (s[i] === '(') { i += 1; const v = expr(); if (s[i] !== ')') throw new Error(')'); i += 1; return v; }
    return num();
  };
  const term = () => {
    let v = atom();
    while (s[i] === '*' || s[i] === '/') { const op = s[i]; i += 1; const r = atom(); v = op === '*' ? v * r : v / r; }
    return v;
  };
  function expr() {
    let v = term();
    while (s[i] === '+' || s[i] === '-') { const op = s[i]; i += 1; const r = term(); v = op === '+' ? v + r : v - r; }
    return v;
  }
  try {
    if (!s) return null;
    const v = expr();
    return i === s.length && Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null;
  } catch { return null; }
}

/** A typed number: plain ("1,200", "45%") or a calculation starting with "=". */
export function numberFrom(text) {
  const t = String(text ?? '').trim();
  if (t === '') return null;
  if (t.startsWith('=')) return calc(t);
  const n = Number(t.replace(/[,%$\s]/g, ''));
  return Number.isNaN(n) ? null : n;
}
