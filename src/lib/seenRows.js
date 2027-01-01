// What a behavior's story, recognition, and seen-in-action counts are made of (R11.33). The same rule as
// record_counts: published and not archived stories and recognition, and comments tagged in the last 30 days.

export const TAGGED_DAYS = 30;
export const taggedSince = (now = Date.now()) => new Date(now - TAGGED_DAYS * 86400000).toISOString();

const posted = (x) => !x.is_draft && !x.archived;

/** Newest first. `only` is 'story' or 'recognition' for one kind; null lists everything seen in action. */
export function seenRows({ stories = [], recognitions = [], comments = [] }, only = null, now = Date.now()) {
  const since = now - TAGGED_DAYS * 86400000;
  return [
    ...(only === 'recognition' ? [] : stories.filter(posted)
      .map((x) => ({ kind: 'story', id: x.id, who: x.author_name, text: x.title || x.body, at: x.created_at }))),
    ...(only === 'story' ? [] : recognitions.filter(posted)
      .map((x) => ({ kind: 'recognition', id: x.id, who: `${x.author_name ?? 'Someone'} → ${x.recipient ?? ''}`, text: x.title || x.body, at: x.created_at }))),
    ...(only ? [] : comments.filter((c) => +new Date(c.created_at) > since)
      .map((c) => ({ kind: 'comment', id: c.id, who: c.who, text: c.body, at: c.created_at, on: { kind: c.kind, id: c.record_id } })))
  ].sort((a, b) => +new Date(b.at) - +new Date(a.at));
}
