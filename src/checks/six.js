// The six Cs and their hexagon: the leader check and its landing page both draw from here. Nothing else is imported,
// so the landing page stays small.

export const CS_GROUP = { heart: { label: 'Heart', color: '#4E9055' }, bridge: { label: 'Bridge', color: '#A1742C' }, head: { label: 'Head', color: '#1F75AE' } };

/* In the order the hexagon draws them. */
export const SIX = [
  { key: 'character', name: 'Character', ask: 'Who are we when it costs us?', grp: 'bridge' },
  { key: 'connection', name: 'Connection', ask: 'How do we treat people?', grp: 'heart' },
  { key: 'cheer', name: 'Cheer', ask: 'How do we celebrate and recharge?', grp: 'heart' },
  { key: 'craft', name: 'Craft', ask: 'How do we create clarity and build capability?', grp: 'bridge' },
  { key: 'change', name: 'Change', ask: 'How do we stay significant?', grp: 'head' },
  { key: 'cause', name: 'Cause', ask: 'Who is this for and why does it matter?', grp: 'head' }
];

/** Colors follow the Heart / Bridge / Head groups. */
export function hexSVG() {
  const W = 300; const H = 220; const cx = 150; const cy = 110; const R = 62;
  const pt = (i, r) => { const a = -Math.PI / 2 + i * Math.PI / 3; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
  const poly = (r) => [0, 1, 2, 3, 4, 5].map((i) => pt(i, r).map((v) => v.toFixed(1)).join(',')).join(' ');
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Hexagon of the six Cs around a centered core">`;
  s += `<polygon points="${poly(R)}" fill="#F4F1EA" stroke="#1B3A5C" stroke-width="1.6"/><polygon points="${poly(R * 0.55)}" fill="#E6EDF4" stroke="#1B3A5C" stroke-width="1.2"/>`;
  SIX.forEach((c, i) => {
    const o = pt(i, R); const n = pt(i, R * 0.55); const col = CS_GROUP[c.grp].color;
    s += `<line x1="${o[0].toFixed(1)}" y1="${o[1].toFixed(1)}" x2="${n[0].toFixed(1)}" y2="${n[1].toFixed(1)}" stroke="${col}" stroke-width="1.6"/><circle cx="${o[0].toFixed(1)}" cy="${o[1].toFixed(1)}" r="5.5" fill="${col}" stroke="#fff" stroke-width="1.5"/>`;
  });
  s += `<text x="${cx}" y="${cy + 3}" text-anchor="middle" font-size="8.5" font-weight="800" letter-spacing=".06em" fill="#1B3A5C">CENTERED</text>`;
  SIX.forEach((c, i) => {
    const q = pt(i, R + 18); const a = -Math.PI / 2 + i * Math.PI / 3; const an = Math.cos(a) > 0.3 ? 'start' : Math.cos(a) < -0.3 ? 'end' : 'middle';
    s += `<text x="${q[0].toFixed(1)}" y="${(q[1] + (Math.sin(a) > 0.3 ? 9 : Math.sin(a) < -0.3 ? -2 : 4)).toFixed(1)}" text-anchor="${an}" font-size="12.5" font-weight="800" fill="${CS_GROUP[c.grp].color}">${c.name}</text>`;
  });
  return `${s}</svg>`;
}
