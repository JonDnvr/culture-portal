// The Team Culture Check: scoring and texts. No screens here, so it can be tested; team.js draws it.
import { QS, CS, HEART_BLOCKS, qIndex } from './cultureQuestions.js';
import { QUAD, STALL, FOCUS as ORIGINAL_FOCUS } from './teamSurvey.js';
import { SECS, BLOCKS, BLOCK_ORDER } from './questions.js';

export const PACT_ORDER = ['p', 'a', 'c', 't'];
const C = Object.fromEntries(CS.map((c) => [c.key, c]));

/* The original focus areas, with the lines that named the original survey's scores put in this survey's words. */
const reword = (f, from, to) => ({ ...f, why: f.why.replace(from, to), first90: f.first90.map((x) => x.replace(from, to)) });
export const FOCUS = {
  ...ORIGINAL_FOCUS,
  Execute: reword(ORIGINAL_FOCUS.Execute, 'People-First score', 'Heart score'),
  Culture: reword(ORIGINAL_FOCUS.Culture, 'covering all PACT elements', 'covering both heart and head'),
  Balance: reword(ORIGINAL_FOCUS.Balance, 'PACT items', 'items'),
  Accelerate: reword(ORIGINAL_FOCUS.Accelerate, 'PACT items', 'items')
};

/* One paragraph for each C: its question, what goes wrong when it's thin, and its three practices (practices.js). */
export const ADVICE = {
  character: 'Who are we when it costs us? Trust rests on what the team does when the right thing is hard. Name your values as behaviors you can see, check hard decisions against them before you act, and own your misses out loud.',
  connection: 'How do we treat people? People speak up and give their best when they are known and heard. Open with the person before the work, listen to understand before you respond, and thank the person who raises the hard issue.',
  cheer: 'What brings us joy? Energy runs down when good work goes unmarked. Celebrate something that went well each day, thank people specifically when you catch them doing something right, and protect what recharges you the way you would protect a client meeting.',
  cause: 'Who is this for and why does it matter? Effort holds when people can see who their work helps. Show each person how their work reaches the customer or the mission, ask “Who did your work help this week?”, and repeat the strategy until people can say it back.',
  craft: 'How do we create clarity and build capability? Good intent turns into results through clear owners and good habits. Before a big decision, name the owner, what good looks like and whether it can be undone. Ask “What would you do?” first, and write priorities so anyone can repeat them.',
  change: 'How do we stay significant? Teams stall when hard truths arrive late and new ideas have no room. Name what is true, even when it is unwelcome, keep a “stop doing” list so new work has room, and ask “What would we do if we were starting fresh?”'
};

/* One decimal, halves up, the same as the database's round(numeric, 1). */
const r1 = (x) => Math.round(x * 10 + 1e-7) / 10;
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const isHeart = (q) => HEART_BLOCKS.includes(q.blk);

/* The mean of every answer to the matching questions, across one or many sets of answers. */
const pooled = (sets, pick) => {
  const v = [];
  sets.forEach((a) => QS.forEach((q, i) => { if (a[i] > 0 && pick(q)) v.push(a[i]); }));
  return r1(mean(v));
};

function derive(sets, answers) {
  const heart = pooled(sets, isHeart);
  const head = pooled(sets, (q) => !isHeart(q));
  const overall = pooled(sets, () => true);
  const quadrant = heart >= 3.5 ? (head >= 3.5 ? 'Elite' : 'Soulful') : head >= 3.5 ? 'Mercenary' : 'Decline';
  const zone = quadrant === 'Decline' && heart >= 2 && head >= 2 ? 'Stalled' : null;
  const focus = zone ? 'Balance' : quadrant === 'Decline' ? 'Rebuild' : quadrant === 'Soulful' ? 'Execute'
    : quadrant === 'Mercenary' ? 'Culture' : overall >= 4.2 ? 'Sustain' : 'Accelerate';
  const r = { heart, head, overall, quadrant, zone, focus, answers, n: sets.length };
  CS.forEach((c) => { r[c.key] = pooled(sets, (q) => q.c === c.key); });
  PACT_ORDER.forEach((k) => { r[k] = pooled(sets, (q) => q.pact === k); });
  r.blocks = Object.fromEntries(BLOCK_ORDER.map((k) => [k, pooled(sets, (q) => q.blk === k)]));
  // The two lowest Cs; a tie goes to the one shown first.
  r.lowest = CS.map((c) => ({ k: c.key, v: r[c.key] })).sort((a, b) => a.v - b.v).slice(0, 2);
  return r;
}

export function score(answers) { return derive([answers], answers.slice()); }

/** A team result from stored entries: the same pooled means the portal gets from check_combined. */
export function aggregate(entries) {
  if (!entries.length) return null;
  const sets = entries.map((e) => e.r.answers);
  const agg = derive(sets, QS.map((_, i) => r1(mean(sets.map((a) => a[i] || 0)))));
  const span = (v) => [Math.min(...v), Math.max(...v)];
  const spread = (k) => span(entries.map((e) => e.r[k]));
  agg.range = Object.fromEntries([...CS.map((c) => c.key), ...PACT_ORDER].map((k) => [k, spread(k)]));
  agg.qstats = QS.map((_, i) => {
    const v = sets.map((a) => a[i] || 0).filter(Boolean);
    const m = mean(v);
    return { avg: r1(m), sd: Math.sqrt(mean(v.map((x) => (x - m) * (x - m)))), min: Math.min(...v), max: Math.max(...v) };
  });
  agg.points = entries.map((e) => ({ heart: e.r.heart, head: e.r.head }));
  agg.hhRange = { heart: spread('heart'), head: spread('head') };
  agg.blockRange = Object.fromEntries(BLOCK_ORDER.map((k) => [k, span(entries.map((e) => e.r.blocks[k]))]));
  return agg;
}

/* What the two scores say together. Scores have one decimal, so the gap between them is rounded to one too. */
function gapSentence(heart, head) {
  const gap = r1(Math.abs(heart - head));
  const h = heart >= 3.5;
  const d = head >= 3.5;
  if (gap > 0.4) {
    const ahead = heart > head ? 'Heart' : 'Head';
    if (h && d) return `Both are strong, with ${ahead} ahead.`;
    return ahead === 'Heart' ? 'Heart is ahead of Head: people care, and the discipline to turn that into results is the gap.'
      : 'Head is ahead of Heart: results are being delivered, but the foundation under them is thin.';
  }
  if (h && d) return 'Heart and head are both strong, so the work is to protect and compound that.';
  if (h) return 'Heart is strong and Head is just short of it, so the work is follow-through.';
  if (d) return 'Head is strong and Heart is just short of it, so the work is the foundation under the results.';
  return 'Neither heart nor head is yet strong, so the opportunity is to build both together.';
}

export function summary(r) {
  const q = QUAD[r.quadrant];
  const who = r.n > 1 ? `Across ${r.n} responses, your team` : 'Your team';
  const label = r.zone ? 'the Stalled zone of Decline' : r.quadrant;
  const gap = gapSentence(r.heart, r.head);
  const [a, b] = r.lowest;
  const first = FOCUS[r.focus].first90[0];
  return {
    opening: `${who} sits in ${label}: ${(r.zone ? STALL.tag : q.tag).toLowerCase()}. Heart scores ${r.heart.toFixed(1)} and Head scores ${r.head.toFixed(1)} out of 5. ${gap}`,
    pact_analysis: `Your two lowest areas are ${C[a.k].name} at ${a.v.toFixed(1)} and ${C[b.k].name} at ${b.v.toFixed(1)}. ${C[a.k].name} asks: ${C[a.k].ask} Your overall score is ${r.overall.toFixed(1)}.`,
    symptoms: (r.zone ? STALL.bullets : r.quadrant === 'Elite' && r.focus === 'Sustain' ? q.bulletsSustain : q.bullets).slice(),
    focus: `Your focus area is ${r.focus}: ${FOCUS[r.focus].tagline} In the first 14 days, ${first.charAt(0).toLowerCase()}${first.slice(1)}, and talk through your lowest-rated items together.`
  };
}

export function withTeamNote(s, r, extra) {
  if (r.n > 1) {
    const g = extra?.spread ?? [];
    s.team_note = g.length ? `Your team sees ${g.slice(0, 3).join(', ')} most differently. The spread between responses is worth a conversation before you act on the averages.`
      : 'Responses are fairly consistent across your team, so the averages are a reliable read of where you stand.';
  }
  return s;
}

export const MATRIX_LABELS = {
  aria: 'Matrix: Heart (Character, Connection, Cheer) horizontal, Head (Cause, Craft, Change) vertical',
  x: 'HEART: CHARACTER · CONNECTION · CHEER →',
  y: ['HEAD: CAUSE · CRAFT', '· CHANGE →']
};

/* What the screens in team.js need to know about this survey. */
export const CULTURE_SURVEY = {
  kind: 'culture', QS, draftKey: 'hlg_cc_draft_v1',
  sub: 'An inspirational culture combines heart and head. Find out where your team stands on each, and where to focus next.',
  lede: 'An inspirational culture combines heart and head. <strong>Heart</strong> is how it feels to be on this team: Character, Connection and Cheer. <strong>Head</strong> is how the team gets things done: Cause, Craft and Change.',
  QUAD, STALL, FOCUS, ADVICE, matrixLabels: MATRIX_LABELS, score, aggregate, summary, withTeamNote,
  qIndex, isHeart, groupOf: (q) => q.c, order: CS.map((c) => c.key),
  dim: (k) => C[k], dimLabel: (k) => C[k].name, chipLabel: (k) => C[k].name, deltaLabel: (k) => C[k].name,
  exportSummary: [['Heart', (e) => e.r.heart], ['Head', (e) => e.r.head],
    ...CS.map((c) => [c.name, (e) => e.r[c.key]]), ...PACT_ORDER.map((k) => [`${SECS[k].letter} ${SECS[k].name}`, (e) => e.r[k]])],
  exportColumns: [['Heart', (r) => r.heart], ['Head', (r) => r.head], ...CS.map((c) => [c.name, (r) => r[c.key]]),
    ...PACT_ORDER.map((k) => [SECS[k].letter, (r) => r[k]]), ...BLOCK_ORDER.map((k) => [BLOCKS[k].name, (r) => r.blocks?.[k] ?? ''])]
};
