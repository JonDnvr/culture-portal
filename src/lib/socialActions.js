import { saveItem } from './api.js';

/**
 * The actions beyond React, Comment and Follow, shared by rows, cards and
 * pages. Each opens the app's own form through an event, so any screen can
 * offer it without loading the form.
 */
const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

export const tellStory = (behaviorId, from = null, body = '') => fire('cp-post', { kind: 'story', seed: { behaviorId, from, body } });
export const recognizeFor = (behaviorId) => fire('cp-recognize', { seed: { behaviorId } });
export const raiseIssue = (iterationId) => fire('cp-new-item', { seed: { kind: 'issue', source_iteration_id: iterationId } });
export const revisitDecision = (d) => fire('cp-new-item', { seed: { kind: 'issue', title: `Revisit: ${d.title ?? ''}`.slice(0, 200), body: `Revisits the decision "${d.title ?? ''}".`, behavior_ids: d.behavior_ids ?? [] } });
export const markDone = (orgId, id) => saveItem(orgId, { id, state: 'done' });

export async function sendLink(link, title, toast) {
  try {
    if (navigator.share && /Mobi/i.test(navigator.userAgent)) { await navigator.share({ title, url: link }); return; }
    await navigator.clipboard.writeText(link);
    toast?.('Link copied.');
  } catch { toast?.(link); }
}
