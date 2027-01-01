/** The words of the daily notice about the behaviors a person follows (R11.30): the Inbox and the emails say the same. */
const HEAD = {
  quick_tip: 'New “Try this”', coaching_tips: 'New coaching tip', teaching_points: 'New teaching point', questions: 'New question',
  hard_rule: 'New rule that makes it real', failure_state: 'New “When we miss”', practice: 'New ways to practice',
  story: 'New story', recognition: 'New recognition'
};
export const updateLine = (l) => `${HEAD[l.part] ?? 'Update'} on ${l.number}. ${l.title}${l.quote ? `: “${l.quote}”` : ''}`;
export const updatesTitle = (lines, plural = 'behaviors') =>
  lines.length === 1 ? updateLine(lines[0]) : `${lines.length} updates on ${String(plural || 'behaviors').toLowerCase()} you follow`;
/** Where a line goes: the story or recognition itself, or the behavior at that part. */
export const updateOpen = (l) => l.part === 'story' || l.part === 'recognition' ? `${l.part}:${l.source_id}` : `behavior:${l.behavior_id}:practice:${l.part}`;
