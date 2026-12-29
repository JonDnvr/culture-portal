/**
 * R9 ritual filters: the pre-built view a ritual shows when it runs, live, in
 * the portal or by email. A ritual picks one and keeps its settings.
 */
export const FILTERS = [
  { key: 'discussion', name: 'Discussion guide', group: 'Talk and culture', about: 'The practice leads the discussion; notes and the capture bar.' },
  { key: 'behavior_week', name: 'Behavior of the week', group: 'Talk and culture', about: "The current fundamental, its rule and question, and how to run it." },
  { key: 'highlights', name: 'Highlights', group: 'Talk and culture', about: 'One highlight each, good news or bad. Most just get noted; one can become a recognition, a story, an issue, or an idea.' },
  { key: 'awards', name: 'Awards', group: 'Talk and culture', about: 'Recognize people for behaviors; each award posts as soon as it is added.' },
  { key: 'check_in', name: 'Written check-in', group: 'Talk and culture', about: 'Each person answers the prompts; a Blocked answer can become an issue.' },
  { key: 'workshop_board', name: 'Idea board', group: 'Brainstorm', about: 'Collect ideas, group them, vote, and choose, together on one board.' },
  { key: 'small_groups', name: 'Small groups', group: 'Brainstorm', about: 'People talk in small groups, a few things at a time, then everyone looks together.' },
  { key: 'measures', name: 'Measures', group: 'Execute', about: "This week's numbers and zones, as on the Measures tab." },
  { key: 'rocks', name: 'Rocks', group: 'Execute', about: "This week's codes, as on the Rocks tab." },
  { key: 'goal_review', name: 'Goal review', group: 'Execute', about: 'The goals for the period, each one to close or set.' },
  { key: 'theme_review', name: 'Theme review', group: 'Execute', about: 'Each theme for the period: keep it, change it, or close it.' },
  { key: 'issues', name: 'Issues', group: 'Execute', about: 'Work issues to decisions and commitments.' },
  { key: 'commitments', name: 'Commitments', group: 'Execute', about: 'Status from each owner, as on the Commitments tab.' },
  { key: 'headlines', name: 'Headlines', group: 'Execute', about: 'Decisions told to this rhythm, and short headlines.' },
  { key: 'strategy', name: 'Strategy', group: 'Execute', about: 'Themes, initiatives, rocks, and measures together.' },
  { key: 'quarter_review', name: 'Rock review', group: 'Execute', about: 'The rocks for the period: what was delivered and what carries on.' },
  { key: 'council_pulse', name: 'Council pulse', group: 'Talk and culture', about: 'Progress, relevance, and mood on each theme, talked through together.' },
  { key: 'context_review', name: 'Three-year context', group: 'Talk and culture', about: 'Employees, customers, suppliers, and competitors, three years out.' },
  { key: 'attendance', name: 'Attendance', group: 'Talk and culture', about: 'Who is here: mark each person, and add anyone else who came.' },
  { key: 'wrap_up', name: 'Rating and recap', group: 'Talk and culture', about: 'What came out of the session, who else needs to hear, and everyone rates it 1 to 10.' },
  { key: 'invite', name: 'Meeting invite', group: 'Talk and culture', about: 'A calendar invite with the link and agenda.' },
  { key: 'rsvp', name: 'RSVP and links', group: 'Talk and culture', about: "Are you coming? plus links, such as an outside RSVP page." },
  { key: 'status_request', name: 'Status request', group: 'Execute', about: 'Each owner updates their rocks, measures, and commitments.' },
  { key: 'decide_async', name: 'Decide Async', group: 'Execute', about: "One item, its write-up and everyone's comments. For an issue, its owner decides." },
  { key: 'items_owned', name: 'New items owned', group: 'Execute', about: 'Each person gets what they now own.', retired: true }
];
export const CULTURE = 'Build your culture';
/** The Brainstorm ritual's five steps, named the same everywhere. */
export const STEP_NAMES = { write: 'Write Ideas', share: 'Share Ideas', group: 'Group Ideas', vote: 'Vote on Ideas', choose: 'Choose Ideas' };
/** The filters that are Brainstorm's: any member runs them, and they go off with it. */
export const BRAINSTORM_FILTERS = new Set(['workshop_board', 'small_groups']);
/** Rituals that rest on one of them, the organization's own filters included. */
export const isBoard = (ctx, r) => BRAINSTORM_FILTERS.has((ctx?.ritualFilters ?? []).find((f) => f.id === r.custom_filter_id)?.base ?? r.filter);
/** Those that only Build your culture uses; the general board rituals are not among them. */
export const isCulture = (ctx, r) => !!r.seeded_from?.startsWith('culture_');
/** [everything else, Build your culture], each in the order given. */
export const byCulture = (ctx, list) => [list.filter((r) => !isCulture(ctx, r)), list.filter((r) => isCulture(ctx, r))];
export const FILTER = Object.fromEntries(FILTERS.map((f) => [f.key, f]));
export const FILTER_GROUPS = [...new Set(FILTERS.map((f) => f.group))];
export const EXECUTE_FILTERS = new Set(['measures', 'rocks', 'issues', 'commitments', 'headlines', 'strategy', 'status_request', 'quarter_review', 'theme_review', 'decide_async']);
// These still work with Execute off: they read action items, or the one thing asked about.
export const WORKS_WITHOUT_EXECUTE = new Set(['commitments', 'status_request', 'decide_async']);
import { relabel } from './itemCore.js';
/** A filter's name and description, in the org's own words for each kind. */
export const filterName = (key, labels) => relabel(FILTER[key]?.name ?? 'Discussion guide', labels);
export const filterAbout = (key, labels, org = null) => relabel(key === 'status_request' && org && !org.execute_enabled
  ? 'Each owner updates their commitments.' : FILTER[key]?.about ?? '', labels);


/** Whether a package that is off holds any of the org's systems (R11.12). */
export const anyHeld = (ctx) => (ctx.allSystems ?? []).some((s) => s.held_by_package);
