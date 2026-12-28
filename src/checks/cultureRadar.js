// The Team Culture Check's spider graph: Heart down the right side, Head up the left. Kept apart from team.js so it
// can be tested.
import { radarSVG, radarLegend } from './radar.js';
import { CS } from './cultureQuestions.js';

export const CULTURE_AXES = CS.map((c) => ({ key: c.key, name: c.name, color: c.dark }));

/* Sized to stay readable on a narrow phone, with room for the longest name on each side. */
const SIZE = { W: 380, H: 282, cy: 132, R: 88, gap: 26, nameSize: 14, scoreSize: 12.5, centered: false, allScores: true };

/* shapes: [{label, of (a result with a score for each C), color}], the leader first when there are two. */
export function cultureRadar(shapes, esc) {
  const series = shapes.map((s) => ({ label: s.label, color: s.color, vals: CS.map((c) => s.of[c.key]) }));
  const said = series.map((s) => `${s.label}: ${CS.map((c, i) => `${c.name} ${s.vals[i].toFixed(1)}`).join(', ')}`).join('. ');
  return {
    html: radarSVG(CULTURE_AXES, series, { ...SIZE, aria: esc(`Spider graph of the six Cs. ${said}.`) }) + radarLegend(series, esc),
    note: series.length > 1 ? 'Where the two shapes differ most is where you and your team see it most differently.'
      : 'A dent in the shape is a C to work on.'
  };
}
