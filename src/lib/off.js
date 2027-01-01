/**
 * Features that are off (R11.23): which they are and the way to turn each on.
 * The database says what is off (off_state); this only words it.
 */
import { BUNDLE, BUNDLES, priceAt } from '../../supabase/functions/_shared/bundles.js';
import { money } from '../../supabase/functions/_shared/billing.js';

export const LAUNCH_NOTE = 'Included with any annual plan, or with Complete.';

// rank: the lowest plan it comes with. pkg: the package switch that turns it on once the plan includes it.
export const FEATURES = [
  { key: 'execute', name: 'Execute', rank: 3, line: 'Work organized by theme: rocks, measures, issues, and decisions.' },
  { key: 'live', name: 'Live and async sessions', rank: 2, line: 'Start a session everyone joins, or one each person answers on their own time.' },
  { key: 'standup', name: 'Standup', rank: 2, pkg: 'team_rhythm', systems: ['standup'], line: 'A short team check-in, met or written.' },
  { key: 'one_to_ones', name: 'One-to-ones', rank: 2, pkg: 'one_to_ones', systems: ['light_check_in', 'pact'], line: 'A manager and one person, on a set day.' },
  { key: 'thinking_time', name: 'Thinking time', rank: 2, pkg: 'thinking_time', systems: ['thinking_time'], line: 'Time set aside to think, on your own.' },
  { key: 'leadership_team', name: 'Leadership Team Session', rank: 3, pkg: 'leadership', systems: ['leadership_team'], line: 'The weekly session on the scorecard, rocks, and issues.' },
  { key: 'strategy', name: 'Quarterly Strategy Refresh', rank: 3, pkg: 'strategy', systems: ['strategy_refresh'], line: 'Close the quarter and set the next one.' },
  { key: 'annual_strategy', name: 'Annual Strategy Refresh', rank: 4, pkg: 'strategy', systems: ['strategy_annual'], line: 'Renew the vision, close the year, and set the next one.' },
  { key: 'brainstorm', name: 'Brainstorm', rank: 4, pkg: 'brainstorm', systems: ['brainstorm'], line: 'Write, share, group, vote on, and choose ideas, on one board.' },
  { key: 'councils', name: 'Councils', rank: 4, pkg: 'councils', systems: ['leadership_council', 'team_council'], line: 'A monthly hour for context and one or two topics.' },
  { key: 'same_page', name: 'Same Page Session', rank: 4, pkg: 'leadership', systems: ['same_page'], line: 'A monthly session for the visionary and the integrator.' },
  { key: 'context', name: 'Three-year context', rank: 4, line: 'Where you are headed in three years, kept beside your work.' },
  { key: 'build', name: 'Build your culture', rank: 4, pkg: 'define_culture', systems: ['build_culture', 'culture_gather', 'culture_refine'], line: 'Gather what people see, then write your behaviors.' },
  { key: 'launch', name: 'Launch your culture', rank: 4, pkg: 'define_culture', systems: ['culture_launch'], line: 'One session to read the behaviors and start one.' },
  { key: 'review', name: 'Culture review', rank: 4, pkg: 'define_culture', systems: ['culture_refresh'], line: 'Keep, reword, or retire each value and behavior, any time.' }
];
export const FEATURE = Object.fromEntries(FEATURES.map((f) => [f.key, f]));

/** The feature a held system or ritual belongs to. */
export const featureOfSystem = (k) => FEATURES.find((f) => f.systems?.includes(k))?.key ?? null;

const offered = (s, pkg) => !s.not_offered?.includes(pkg) && !s.refused?.includes(pkg);

/** One feature: null when on or not offered here, else { ...feature, how: 'plan'|'switch', plan }. */
function offOne(s, f) {
  const inSystems = (list) => (f.systems ?? []).some((k) => list?.includes(k));
  const isOff = f.key === 'execute' ? s.execute_off
    : f.key === 'context' ? s.context_off
      : f.key === 'live' ? s.live_off
      : f.key === 'launch' ? s.launch_held || inSystems(s.systems_off)
        : f.key === 'build' ? s.build_off || inSystems(s.systems_off)
        : inSystems(s.systems_off);
  if (!isOff) return null;
  // A super user's switch: nothing to buy, only Horizon Line turns it back on.
  if (f.key === 'execute' && s.execute_switched) return { ...f, how: 'horizon' };
  if (s.refused?.includes(f.key === 'context' ? 'three_year_context' : f.pkg)) return null;
  if (f.pkg && !offered(s, f.pkg)) return null;
  const locked = s.no_plan || (f.key === 'execute'
    ? !s.legacy && s.effective !== null && BUNDLE[s.effective].rank < f.rank
    : f.key === 'context' || f.key === 'live' ? true
      : f.key === 'launch' ? s.launch_held
        : f.key === 'build' && s.build_off ? true
        : inSystems(s.bundle_off));
  if (locked) return { ...f, how: 'plan', plan: BUNDLES[f.rank - 1].id };
  return f.pkg ? { ...f, how: 'switch' } : null;
}

export function offFeatures(s) {
  const list = s ? FEATURES.map((f) => offOne(s, f)).filter(Boolean) : [];
  // One package switch turns both refreshes on: offer it once.
  const both = list.some((f) => f.key === 'strategy' && f.how === 'switch');
  return list.filter((f) => !(both && f.key === 'annual_strategy' && f.how === 'switch'));
}

export const LIVE_OFF = 'Live and async sessions come with the Practice plan. Run It Here works on yours.';
/** Whether a session of this system runs on one screen only, as live_guard decides. Build and Launch keep every way. */
export const oneScreen = (s, system = null) => !!s?.live_off
  && !(system?.seeded_from?.startsWith('culture_') && !s.systems_off?.includes(system.seeded_from));

/** What this person can do about one: 'on', 'see', 'ask' or null (members). */
export function wayOn(f, { canLead, canBuy, canSwitch }) {
  if (!canLead) return null;
  if (f.how === 'horizon') return 'horizon';
  // Packages are the admins' (R11.24); a leader asks.
  if (f.how === 'switch') return canSwitch ? 'on' : 'ask';
  return canBuy ? 'see' : 'ask';
}

/** The plan and term "See the change" picks out. */
export function change(s, f) {
  // Launch comes with a year of any plan, so theirs billed annually is enough.
  // Build your culture contains Launch, so it has Launch's rule.
  if (f.key === 'launch' || f.key === 'build') return { plan: s.bundle ?? 'complete', billing: 'yearly' };
  return { plan: f.plan, billing: s.cycle ?? 'monthly' };
}

/** What it costs, from this organization's own prices. */
export function priceLine(s, f) {
  const { plan, billing } = change(s, f);
  const per = billing === 'yearly' ? 'a year' : 'a month';
  const price = priceAt(s.offer, plan, billing, s.people);
  const paying = s.bundle && !s.no_plan && s.status !== 'trial' && s.status !== 'override';
  const now = paying ? ` You pay ${money(priceAt(s.prices, s.bundle, s.cycle ?? 'monthly', s.people))} ${s.cycle === 'yearly' ? 'a year' : 'a month'} now.` : '';
  if (f.key === 'launch' || (f.key === 'build' && s.build_off)) return `${LAUNCH_NOTE} ${BUNDLE[plan].name}, billed annually: ${money(price)} a year for your size.${now}`;
  return `Included in the ${BUNDLE[plan].name} plan: ${money(price)} ${per} for your size.${now}`;
}

/** What it includes: the plan's own list. */
export const includes = (f) => BUNDLES[f.rank - 1].adds;

/* ---------------------------------------------------------------- view only */

export const VIEW_ONLY = 'View only. Your team built this before the plan changed. Nothing was deleted.';
export const SWITCHED_OFF = 'View only. This is switched off for your organization. Nothing was deleted.';
export const CONTACT_HORIZON = 'Contact Horizon Line to turn this on.';

/**
 * Who to ask about something that is off. A super user turns it on in Admin; the
 * champion has nobody above them but Horizon Line (or, with no plan, the plan
 * screen); everyone else asks the champion, by email.
 */
export function askWho({ isSuper, role, people, off }) {
  if (isSuper) return { who: 'super' };
  if (role === 'champion') return { who: off?.no_plan ? 'choose' : 'horizon' };
  return { who: 'champion', email: people?.find((p) => p.role === 'champion' && p.email)?.email ?? null };
}
/** What Practice covers, said when it is switched off. */
export const PRACTICE_LINE = 'Practice covers Calendar, Playbook, Teams, and Rhythms. This Week keeps working.';
/** Practice's tabs after This week or month, in order (R11.31). Recent sessions, last, is for leaders and up (R11.33). */
export const PRACTICE_TABS = [['calendar', 'Calendar'], ['playbook', 'Playbook'], ['teams', 'Teams'], ['rhythms', 'Rhythms'], ['recent', 'Recent sessions']];
const OPEN_KINDS = ['commitment', 'notice'];   // always editable

// ritual_always, as the database has it.
const ALWAYS = (r) => ['rsvp', 'invite', 'attendance', 'decide_async', 'highlights', 'awards', 'behavior_week'].includes(r.filter)
  || (r.filter === 'wrap_up' && r.seeded_from !== 'team_council') || (r.filter === 'workshop_board' && r.seeded_from === 'brainstorm');

/** Whether there is Practice work to keep in view: teams, rhythms, or a system's past sessions. */
export const hasPracticeWork = (data) => !!((data?.allTeams ?? data?.teams ?? []).length || (data?.rhythms ?? []).length
  || (data?.activity?.iterations ?? []).some((i) => i.system_category_id && !i.is_example));

/** What Practice's tabs and records are given while it is switched off: the same screens, with nothing to change. */
export const readOnly = (ctx) => ({
  ...ctx, readOnly: true, canLead: false, canEdit: false, rhythms: ctx.offRhythms ?? ctx.rhythms,
  org: { ...ctx.org, rhythms_enabled: true },
  // Action items stay editable.
  viewOnly: (kind, id) => (kind === 'item' ? ctx.viewOnly(kind, id) : true)
});

/** Whether a record is view only, as the database will decide it (off_state). */
export function isViewOnly(s, data, kind, id) {
  if (!s) return false;
  const held = (sys) => !!sys && !!s.view_systems?.includes(sys);
  if (kind === 'theme' || kind === 'measure' || kind === 'execute') return !!s.execute_view;
  if (kind === 'practice' || kind === 'team') return !!s.practice_view;
  // Without Practice the weekly and culture rituals stay editable, as the database has it.
  if (kind === 'ritual') {
    // The database lists them: held, off the plan, or Practice off.
    if (s.view_rituals) return s.view_rituals.includes(id);
    const r = (data?.allRituals ?? data?.rituals ?? []).find((x) => x.id === id);
    return !!s.practice_view && !!r && !r.applies_to_all && !ALWAYS(r);
  }
  if (kind === 'item') {
    const i = (data?.items ?? []).find((x) => x.id === id);
    return !!s.execute_view && !!i && !OPEN_KINDS.includes(i.kind);
  }
  if (kind === 'system') return held(id);
  if (kind === 'placement') return held((data?.behaviors ?? []).flatMap((b) => b.placements ?? []).find((p) => p.id === id)?.systemId);
  if (kind === 'rhythm') return !!s.practice_view || held((data?.rhythms ?? []).find((r) => r.id === id)?.system_category_id);
  if (kind === 'iteration') {
    const it = (data?.activity?.iterations ?? []).find((x) => x.id === id);
    if (!it) return false;
    return held(it.system_category_id) || (it.about_kind === 'item' && isViewOnly(s, data, 'item', it.about_id))
      || (['theme', 'measure'].includes(it.about_kind) && !!s.execute_view);
  }
  return false;
}

/** Whether there is earlier Execute work to show (examples don't count). */
export const hasExecuteWork = (data) => (data?.items ?? []).some((i) => !OPEN_KINDS.includes(i.kind) && !i.is_example)
  || (data?.strategy?.themes ?? []).some((t) => !t.is_example) || (data?.measures ?? []).some((m) => !m.is_example);

/** The feature that would make a view-only record changeable again. */
export function featureFor(data, kind, id) {
  const rituals = data?.allRituals ?? data?.rituals ?? [];
  if (kind === 'ritual') {
    const r = rituals.find((x) => x.id === id);
    if (r?.seeded_from === 'brainstorm' && r.filter === 'workshop_board') return 'brainstorm';
    const held = (data?.allSystems ?? data?.systems ?? []).find((s) => s.held_by_package && (r?.ritual_systems ?? r?.slots ?? []).some((x) => x.system_category_id === s.id));
    return (held?.seeded_from && featureOfSystem(held.seeded_from)) || 'execute';
  }
  const sys = kind === 'system' ? id
    : kind === 'rhythm' ? (data?.rhythms ?? []).find((r) => r.id === id)?.system_category_id
      : kind === 'iteration' ? (data?.activity?.iterations ?? []).find((x) => x.id === id)?.system_category_id : null;
  const k = (data?.allSystems ?? data?.systems ?? []).find((x) => x.id === sys)?.seeded_from;
  return (k && featureOfSystem(k)) || 'execute';
}
