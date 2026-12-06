/*
 * What a story is about. Most are about a behavior; a story can instead be
 * about the organization's Purpose, its Vision, one of its Values, or one of
 * its Themes (stories.tie, with value_id or theme_id).
 */

export const TIE_LABEL = { purpose: 'Purpose', vision: 'Vision', value: 'Value', theme: 'Theme' };

/** { kind, label, title, text, behavior } for a story, or null when it has nothing. */
export function storyAbout(ctx, s) {
  if (!s) return null;
  if (s.tie === 'purpose') return { kind: 'purpose', label: 'Purpose', title: 'Our purpose', text: ctx.org?.mission ?? '' };
  if (s.tie === 'vision') return { kind: 'vision', label: 'Vision', title: 'Our vision', text: ctx.org?.vision ?? '' };
  if (s.tie === 'value') {
    const v = (ctx.values ?? []).find((x) => x.id === s.value_id);
    return { kind: 'value', label: 'Value', title: v?.name ?? 'A value no longer here', text: v?.description ?? '', name: v?.name };
  }
  if (s.tie === 'theme') {
    const t = (ctx.strategy?.themes ?? []).find((x) => x.id === s.theme_id);
    return { kind: 'theme', label: 'Theme', title: t?.title ?? 'A theme no longer here', text: t?.description ?? '' };
  }
  const b = (ctx.behaviors ?? []).find((x) => x.id === s.behavior_id) ?? s.behaviors ?? s.behavior ?? null;
  return b ? { kind: 'behavior', behavior: b } : null;
}

/** Words for search: what the story is about. */
export const aboutWords = (ctx, s) => {
  const a = storyAbout(ctx, s);
  return a && a.kind !== 'behavior' ? `${a.label} ${a.title}` : '';
};
