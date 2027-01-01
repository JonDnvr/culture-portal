/**
 * Each behavior's number beside its name in small groups (R11.33). It comes from the behavior as it is now, so it is
 * right after renumbering; a finished session (`live` false) keeps what it said. `name` is the title alone, for text
 * that gets saved. Values and lines typed into a ritual have no number.
 */
export function numbered(content, behaviors, live) {
  if (!content?.items) return content;
  const now = new Map(live ? (behaviors ?? []).map((b) => [b.id, b.number]) : []);
  return {
    ...content,
    items: content.items.map((x) => {
      const number = x.kind === 'value' ? null : now.get(x.key) ?? x.number ?? null;
      return { ...x, number, name: x.title, title: number ? `${number}. ${x.title}` : x.title };
    })
  };
}

/** For picking one: number order. Lines with no number stay as written. */
export const byNumber = (items) => [...items].sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || 0);
