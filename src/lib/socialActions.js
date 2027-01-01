import { recordLink } from './socialKinds.js';

/**
 * The actions beyond React, Comment and Follow, shared by rows, cards and
 * pages. Each opens the app's own form through an event, so any screen can
 * offer it without loading the form.
 */
import { agendaOf, canStart, launchHeld, runOff } from './agenda.js';

const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

export const tellStory = (behaviorId, from = null, body = '') => fire('cp-post', { kind: 'story', seed: { behaviorId, from, body } });
// Practice it: a run of the weekly practice ritual, credited to this behavior. `way` is live, here or async.
const practiceIt = (behaviorId, way = 'here') => fire('cp-practice', { behaviorId, way });
/** The ways this person can practice a behavior, for RunMenu: starting one others join is for leaders. */
export const practiceWays = (behaviorId, canLead) => ({
  live: canLead ? () => practiceIt(behaviorId, 'live') : null,
  here: () => practiceIt(behaviorId, 'here'),
  async: canLead ? () => practiceIt(behaviorId, 'async') : null
});
/** The ways this person can run a ritual, system or rhythm, for RunMenu; none when there is nothing to run. */
export function runWays(ctx, kind, id) {
  const x = ({ ritual: ctx.allRituals ?? ctx.rituals, system: ctx.allSystems ?? ctx.systems, rhythm: ctx.rhythms }[kind] ?? []).find((y) => y.id === id);
  const sys = kind === 'system' ? id : kind === 'rhythm' ? x?.system_category_id : null;
  if (!x || x.archived || launchHeld(ctx, kind === 'ritual' ? { ritual: x } : { system: (ctx.allSystems ?? ctx.systems).find((s) => s.id === sys) })) return {};
  const may = canStart(ctx, kind === 'ritual' ? { ritual: x } : { system: { id: sys } });
  if (kind === 'rhythm' && !may) return {};
  if (runOff(ctx, kind === 'ritual' ? { ritual: x } : { system: sys ? { id: sys } : null })) return {};
  if (kind !== 'ritual' && !agendaOf(ctx, sys).some((s) => s.part === 'meeting')) return {};
  const go = (way) => () => fire('cp-run', { kind, id, way });
  const system = sys ? (ctx.allSystems ?? ctx.systems).find((s) => s.id === sys) : null;
  return { ...(system ? { system } : {}), live: may ? go('live') : null, here: go('here'), async: may ? go('async') : null };
}
export const recognizeFor = (behaviorId) => fire('cp-recognize', { seed: { behaviorId } });
// An issue raised from a session, a measure or a rock starts linked to it.
export const raiseIssue = (id, kind = 'iteration') => fire('cp-new-item', { seed: { kind: 'issue', level: 'org', ...(kind === 'measure' ? { measure_id: id } : kind === 'item' ? { parent_id: id } : { source_iteration_id: id }) } });
export const revisitDecision = (d) => fire('cp-new-item', { seed: { kind: 'issue', title: `Revisit: ${d.title ?? ''}`.slice(0, 200), body: `Revisits the decision "${d.title ?? ''}".`, behavior_ids: d.behavior_ids ?? [] } });
// Done asks which behaviors were used first; resolves true once it is saved.
export const markDone = (item) => new Promise((resolve) => fire('cp-done', { item, resolve }));

/** A phone has its own share sheet, and Send there stays the link. */
export const onPhone = () => !!navigator.share && /Mobi/i.test(navigator.userAgent);

/** Off phones, Send is the same dialog as "Email it" on Recognize, with "Copy link" in it (R11.30). */
export const sendRecord = (kind, id, title, toast) => (onPhone() ? sendLink(recordLink(kind, id), title, toast)
  : fire('cp-send', { kind, id, title }));

export async function sendLink(link, title, toast) {
  try {
    if (onPhone()) { await navigator.share({ title, url: link }); return; }
    await navigator.clipboard.writeText(link);
    toast?.('Link copied.');
  } catch { toast?.(link); }
}
