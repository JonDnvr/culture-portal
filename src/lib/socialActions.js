
/**
 * The actions beyond React, Comment and Follow, shared by rows, cards and
 * pages. Each opens the app's own form through an event, so any screen can
 * offer it without loading the form.
 */
const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

export const tellStory = (behaviorId, from = null, body = '') => fire('cp-post', { kind: 'story', seed: { behaviorId, from, body } });
// Practice it: a run of the weekly practice ritual, credited to this behavior. `way` is live, here or async.
export const practiceIt = (behaviorId, way = 'here') => fire('cp-practice', { behaviorId, way });
/** The ways this person can practice a behavior, for RunMenu: starting one others join is for leaders. */
export const practiceWays = (behaviorId, canLead) => ({
  live: canLead ? () => practiceIt(behaviorId, 'live') : null,
  here: () => practiceIt(behaviorId, 'here'),
  async: canLead ? () => practiceIt(behaviorId, 'async') : null
});
export const recognizeFor = (behaviorId) => fire('cp-recognize', { seed: { behaviorId } });
// An issue raised from a session, a measure or a rock starts linked to it.
export const raiseIssue = (id, kind = 'iteration') => fire('cp-new-item', { seed: { kind: 'issue', level: 'org', ...(kind === 'measure' ? { measure_id: id } : kind === 'item' ? { parent_id: id } : { source_iteration_id: id }) } });
export const revisitDecision = (d) => fire('cp-new-item', { seed: { kind: 'issue', title: `Revisit: ${d.title ?? ''}`.slice(0, 200), body: `Revisits the decision "${d.title ?? ''}".`, behavior_ids: d.behavior_ids ?? [] } });
// Done asks which behaviors were used first; resolves true once it is saved.
export const markDone = (item) => new Promise((resolve) => fire('cp-done', { item, resolve }));

export async function sendLink(link, title, toast) {
  try {
    if (navigator.share && /Mobi/i.test(navigator.userAgent)) { await navigator.share({ title, url: link }); return; }
    await navigator.clipboard.writeText(link);
    toast?.('Link copied.');
  } catch { toast?.(link); }
}
