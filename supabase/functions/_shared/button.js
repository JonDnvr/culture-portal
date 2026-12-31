// The organization's highlight color, in emails and in the portal. Without one
// it starts as the landing page's navy (.fp-btn.navy, the Sign in button).

export const START = '#0E3A52';

const valid = (accent) => typeof accent === 'string' && /^#[0-9a-f]{6}$/i.test(accent);
/** The color to use. Only a checked color ever reaches a style. */
export const colorOr = (accent) => (valid(accent) ? accent : START);
/** The organization's own color, or null when it has the starting one. */
export const ownColor = (accent) => (valid(accent) && accent.toLowerCase() !== START.toLowerCase() ? accent : null);

const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How far apart two colors are, from 1 to 21. */
export const contrast = (a, b) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

/** White or near-black, whichever reads better on a color. The same rule as textOn in src/App.jsx. */
export const textOn = (hex) => (valid(hex) && 1.05 / (light(hex) + 0.05) < (light(hex) + 0.05) / 0.06 ? '#111614' : '#fff');

/** A filled button's colors. */
export function buttonColors(accent) {
  const fill = colorOr(accent);
  return { fill, text: textOn(fill) };
}
