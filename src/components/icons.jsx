import React from 'react';

/**
 * The thread icons (R10.7), drawn from the design mockup: one stroke style,
 * 1.8 wide with round caps, the same as badges.jsx.
 */
const P = {
  thumb: ['M7 11v9H4v-9z', 'M7 11l4-7c1.3 0 2.2 1 2 2.3L12.5 10H18a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7'],
  comment: ['M4 5h16v11H9l-5 4z'],
  bulb: ['M9 18h6', 'M10 21h4', 'M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z'],
  bell: ['M6 16v-5a6 6 0 0 1 12 0v5l1.6 2.2H4.4z', 'M10 20.5a2.2 2.2 0 0 0 4 0'],
  send: ['M21 3 10 14', 'M21 3l-7 18-4-7-7-4z'],
  up: ['M6 15l6-6 6 6'],
  down: ['M6 9l6 6 6-6'],
  reply: ['M10 8 5 12l5 4', 'M5 12h9a5 5 0 0 1 5 5v1'],
  hash: ['M5 9h14M5 15h14M10 4 8 20M16 4l-2 16'],
  image: ['M3.5 5h17v14h-17z', 'm20.5 16-5-5-8 8'],
  flag: ['M5 21V4', 'M5 4h11l-2 4 2 4H5'],
  edit: ['M4 20h4L19 9l-4-4L4 16z'],
  pencil: ['M4 20h4L19 9l-4-4L4 16z', 'm13.5 6.5 4 4'],
  clock: ['M12 7v5l3 2'],
  people: ['M3.5 19a5.5 5.5 0 0 1 11 0', 'M15.5 14.5a4.5 4.5 0 0 1 5 4.5'],
  check: ['m6 12 4 4 8-8'],
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z'],
  medal: ['M8 3h8l-2 6h-4z', 'M10 9 8 3', 'M14 9l2-6'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
  book: ['M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z', 'M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5'],
  refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 4v7h-7'],
  search: ['m20 20-4.5-4.5'],
  undo: ['M9 14 4 9l5-5', 'M4 9h10a6 6 0 0 1 0 12h-3'],
  play: ['M8 5.5v13l10.5-6.5z'],
  // The portal's recognition star (GoldStar), as a line icon.
  star: ['M12 2.6l2.86 5.8 6.4.93-4.63 4.5 1.1 6.37L12 17.2l-5.73 3 1.1-6.37-4.63-4.5 6.4-.93z']
};
const CIRCLES = {
  clock: [[12, 12, 8.5]],
  people: [[9, 8, 3], [17, 9, 2.5]],
  at: [[12, 12, 3.5]],
  image: [[9, 10, 1.6]],
  eye: [[12, 12, 3]],
  medal: [[12, 15, 5]],
  search: [[11, 11, 6.5]]
};
const EXTRA = { at: ['M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.3 6.7'] };

export function Icon({ name, size = 18, width = 1.8 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="ic">
      {(P[name] ?? []).concat(EXTRA[name] ?? []).map((d) => <path key={d} d={d} />)}
      {(CIRCLES[name] ?? []).map(([cx, cy, r]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} />)}
    </svg>
  );
}
