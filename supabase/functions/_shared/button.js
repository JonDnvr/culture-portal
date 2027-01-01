// The organization's highlight color, in emails and in the portal. Without one
// it starts as the blue of the Horizon Line home page.

export const START = '#278ED1';
/** The darker shade: hover, and small words and links on white, where START is too light to read. */
export const DEEP = '#1B6FA8';
/** Starting colors of earlier releases: a saved one still counts as not chosen. */
const EARLIER = ['#0E3A52'];
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

const valid = (accent) => typeof accent === 'string' && /^#[0-9a-f]{6}$/i.test(accent);
/** The color to use. Only a checked color ever reaches a style. */
export const colorOr = (accent) => ownColor(accent) ?? START;
/** The organization's own color, or null when it has the starting one. */
export const ownColor = (accent) => (valid(accent) && ![START, ...EARLIER].some((c) => same(c, accent)) ? accent : null);
/** The color for small words on white. */
export const inkOf = (accent) => ownColor(accent) ?? DEEP;

const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How far apart two colors are, from 1 to 21. */
export const contrast = (a, b) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

/** White or near-black, whichever reads better on a color. The starting blue always carries white, as on the
 *  home page. The one rule for the portal and the emails. */
export const textOn = (hex) => (valid(hex) && !same(hex, START) && 1.05 / (light(hex) + 0.05) < (light(hex) + 0.05) / 0.06 ? '#111614' : '#fff');

/** A filled button's colors. */
export function buttonColors(accent) {
  const fill = colorOr(accent);
  return { fill, text: textOn(fill) };
}
