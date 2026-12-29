/** The free checks: the portal's home page and the surveys app both list them from here, in the menu's order. */
export const ALL_CHECKS = '/checks?check=all';
export const CHECK_PAGES = [
  { kind: 'culture', name: 'Team Culture', short: 'Team', href: '/checks', run: '/checks?check=culture', blurb: 'Where your team stands on heart and head.', minutes: 8,
    who: 'For teams', about: 'See how your leadership translates to team culture and performance. Twenty-four questions on heart and head. Score yourself, with an option to run it for your whole team.' },
  { kind: 'inspire', name: 'Inspirational Leadership', short: 'Inspire', href: '/inspirational-leadership', run: '/checks?check=inspire', blurb: 'How you inspire others, and how steady you are under pressure.', minutes: 7,
    who: 'For leaders', about: 'See how you inspire others. Eighteen questions map your 6Cs and Centeredness, with an option to ask others for 360 feedback.' },
  { kind: 'maturity', name: 'Leadership Maturity', short: 'Maturity', href: '/leadership-maturity', run: '/checks?check=maturity', blurb: 'Where your energy goes: doing, managing, or leading.', minutes: 4,
    who: 'For leaders', about: 'See where your energy goes: doing, managing, or leading. Ten questions find your stage, with an option to ask others for 360 feedback.' },
  // The first team survey, retired: hidden from menus and lists, except on its own pages. Its address, every code
  // already sent and every saved result still work.
  { kind: 'team', name: 'Team Culture (original)', title: 'Team Culture Check (original)', short: 'Original', href: '/checks?check=team', blurb: 'The first version of the team check.', minutes: 8, hidden: true,
    who: 'For teams', about: 'The first version of the team check: twenty-four questions on heart and head, scored by four ways of working together.' }
];

/* One color each: they take the color of the text around them. */
const TEAM_ART = '<g fill="currentColor" stroke="currentColor"><rect x="9" y="9" width="22" height="22" rx="2.5" fill-opacity=".18"/><rect x="33" y="9" width="22" height="22" rx="2.5" fill-opacity=".4"/><rect x="9" y="33" width="22" height="22" rx="2.5" fill-opacity=".1"/><rect x="33" y="33" width="22" height="22" rx="2.5" fill-opacity=".18"/><circle cx="44" cy="20" r="4.5" stroke="none"/></g>';
const ART = {
  culture: TEAM_ART,
  team: TEAM_ART,
  inspire: '<g fill="currentColor" stroke="currentColor"><path d="M32 6 54.5 19v26L32 58 9.5 45V19Z" fill-opacity=".12"/><path d="M32 19 43.5 25.5v13L32 45 20.5 38.5v-13Z" fill-opacity=".28"/><path d="M32 6v13M54.5 19l-11 6.5M54.5 45l-11-6.5M32 58V45M9.5 45l11-6.5M9.5 19l11 6.5" stroke-opacity=".6"/></g>',
  maturity: '<g fill="none" stroke="currentColor"><rect x="5" y="5" width="54" height="54" stroke-opacity=".7"/><path d="M5 5l54 54" stroke-opacity=".35"/><path d="M5 41c10 0 18 8 18 18M5 13c25 0 45 20 45 46" stroke-opacity=".75" stroke-dasharray="4 2 1 2"/></g><g fill="currentColor"><path fill-opacity=".6" d="M5.5 56.5 14 48l-1.5-1.5L20 44l-2.5 7.5L16 50l-8.5 8.5Z"/><path fill-opacity=".8" d="M18.5 43.5 31 31l-1.5-1.5L37 27l-2.5 7.5L33 33 20.5 45.5Z"/><path d="M35.5 26.5 52 10l-1.5-1.5L59 5l-3.5 8.5L54 12 37.5 28.5Z"/></g>'
};
export const checkIcon = (kind) => `<svg class="hlg-ico" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${ART[kind]}</svg>`;
