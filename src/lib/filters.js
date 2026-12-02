/**
 * R9 ritual filters: the pre-built view a ritual shows when it runs, live, in
 * the portal or by email. A ritual picks one and keeps its settings.
 */
export const FILTERS = [
  { key: 'discussion', name: 'Discussion guide', group: 'Talk and culture', about: 'The practice leads the discussion; notes and the capture bar.' },
  { key: 'behavior_week', name: 'Behavior of the week', group: 'Talk and culture', about: "The current fundamental, its rule and question, and how to run it." },
  { key: 'awards', name: 'Awards', group: 'Talk and culture', about: 'Recognize people for behaviors; each award posts as soon as it is added.' },
  { key: 'check_in', name: 'Written check-in', group: 'Talk and culture', about: 'Each person answers the prompts; a Blocked answer can become an issue.' },
  { key: 'measures', name: 'Measures', group: 'Execute', about: "This week's numbers and zones, as on the Measures tab." },
  { key: 'rocks', name: 'Rocks', group: 'Execute', about: "This week's codes, as on the Rocks tab." },
  { key: 'issues', name: 'Issues', group: 'Execute', about: 'Work issues to decisions and commitments.' },
  { key: 'commitments', name: 'Commitments', group: 'Execute', about: 'Status from each owner, as on the Commitments tab.' },
  { key: 'headlines', name: 'Headlines', group: 'Execute', about: 'Decisions told to this rhythm, and short headlines.' },
  { key: 'strategy', name: 'Strategy', group: 'Execute', about: 'Themes, initiatives, rocks and measures together.' },
  { key: 'wrap_up', name: 'Wrap-up', group: 'Closing', about: 'Read back what was decided, who else needs to hear, and ratings.' },
  { key: 'invite', name: 'Meeting invite', group: 'Before and after', about: 'A calendar invite with the link and agenda.' },
  { key: 'rsvp', name: 'RSVP and links', group: 'Before and after', about: "Are you coming? plus links, such as an outside RSVP page." },
  { key: 'status_request', name: 'Status request', group: 'Before and after', about: 'Each owner updates their rocks, measures and commitments.' },
  { key: 'items_owned', name: 'New items owned', group: 'Before and after', about: 'Each person gets what they now own.' },
  { key: 'recap', name: 'Recap', group: 'Before and after', about: 'The session recap, to edit and share.' }
];
export const FILTER = Object.fromEntries(FILTERS.map((f) => [f.key, f]));
export const FILTER_GROUPS = [...new Set(FILTERS.map((f) => f.group))];
export const EXECUTE_FILTERS = new Set(['measures', 'rocks', 'issues', 'commitments', 'headlines', 'strategy', 'status_request']);
export const filterName = (key) => FILTER[key]?.name ?? 'Discussion guide';

/** Delay in minutes (negative before) as words: "5 days before", "right after". */
export function delayWords(min, part) {
  if (min == null || min === 0) return part === 'after' ? 'Right after' : part === 'before' ? 'Any time before' : '';
  const a = Math.abs(min);
  const n = a % 1440 === 0 ? `${a / 1440} day${a === 1440 ? '' : 's'}` : a % 60 === 0 ? `${a / 60} hour${a === 60 ? '' : 's'}` : `${a} min`;
  return `${n} ${min < 0 ? 'before' : 'after'}`;
}
