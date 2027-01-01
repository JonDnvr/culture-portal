// Practice ideas (R11.8.2): the three kinds, and where each one goes.
export const PARTS = {
  tip: { label: 'Coaching tip', one: 'coaching tip', title: 'Coaching tips', list: 'coaching tips', field: 'coaching_tips', add: '+ Add a coaching tip', placeholder: 'What helps someone do this well?' },
  point: { label: 'Teaching point', one: 'teaching point', title: 'Teaching points', list: 'teaching points', field: 'teaching_points', add: '+ Add a teaching point', placeholder: 'What should people understand about it?' },
  question: { label: 'Question', one: 'question', title: 'Questions for discussion', list: 'questions', field: 'questions', add: '+ Add a question', placeholder: 'What would you ask the team?' }
};

/** Ideas open once the wording is final: not a draft or an example, published and not archived. */
export const isFinal = (b) => !!b && !b.is_example && !b.is_draft && !b.archived;
/** Who may write how to practice it: once final, its owner, champions, and admins; before that, any leader (R11.33). */
export const canPractice = (ctx, b) => !!b && !b.archived && (isFinal(b) ? !!ctx.canEdit || (!!b.owner_id && b.owner_id === ctx.userId) : !!ctx.canLead);

/** The list's questions take turns, a week each. The Monday email picks the same way. */
export const questionOfWeek = (list, now = Date.now()) => (list?.length ? list[Math.floor(now / 6048e5) % list.length] : null);
