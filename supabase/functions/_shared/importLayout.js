/*
 * Start from a document, or your own AI (R11.2): the one fixed layout both
 * answer in, the instructions that ask for it, and the reader that turns the
 * answer into suggestions. Miles gets the same instructions as any other AI,
 * so there is one reader and one review screen. Runs in the browser and in Deno.
 */

const BEHAVIOR_FIELDS = {
  title: ['title', 'name'], description: ['description'], values: ['values', 'value'], categories: ['6cs', '6c', 'categories', 'category'],
  quick_tip: ['try this', 'quick tip'], hard_rule: ['rule', 'the rule', 'the rule that makes it real', 'hard rule'], failure_state: ['when we miss', 'failure looks like'],
  coaching_tips: ['coaching tips', 'coaching tip'], teaching_points: ['teaching points', 'teaching point'], questions: ['questions', 'questions for discussion'], source: ['source']
};
const RITUAL_FIELDS = {
  title: ['name', 'title'], cadence: ['cadence', 'how often'], description: ['description'], minutes: ['minutes'], practice: ['practice', 'the practice', 'steps'],
  behaviors: ['behaviors', 'behavior', 'behavior numbers'], source: ['source']
};
const SESSION_FIELDS = {
  title: ['ritual or system', 'ritual', 'system', 'title'], date: ['date'], notes: ['notes'], behaviors: ['behaviors', 'behavior', 'behavior numbers'], source: ['source']
};
const FIELDS = { new: BEHAVIOR_FIELDS, update: BEHAVIOR_FIELDS, ritual: RITUAL_FIELDS, session: SESSION_FIELDS };
const LISTS = new Set(['coaching_tips', 'teaching_points', 'questions']);
const LONG = new Set(['notes', 'practice']);
export const BEHAVIOR_KEYS = ['title', 'description', 'quick_tip', 'coaching_tips', 'teaching_points', 'questions', 'failure_state', 'hard_rule'];
export const FIELD_NAMES = {
  title: 'Title', description: 'Description', values: 'Values', categories: '6Cs', quick_tip: 'Try this', coaching_tips: 'Coaching tips',
  teaching_points: 'Teaching points', questions: 'Questions', failure_state: 'When we miss', hard_rule: 'The rule that makes it real'
};
export const WANTS = [['new', 'New behaviors'], ['update', 'Updates to ours'], ['ritual', 'Rituals'], ['session', 'Session notes']];

const LAYOUT = {
  new: `=== NEW BEHAVIOR ===
Title: a verb phrase
Description: what people do, in one to three sentences
Values: names from VALUES, separated by commas
6Cs: names from 6CS, separated by commas
Try this: one thing to try this week
The rule: what you always do
When we miss: what it looks like when we don't
Coaching tips:
- one per line
Teaching points:
- one per line
Questions:
- one per line
Source: "the exact words it came from"`,
  update: `=== UPDATE BEHAVIOR 7 ===
(use its number from OUR BEHAVIORS, then only the lines that change, each written out in full, with the same names as above)
Description: the new wording in full
Source: "the exact words it came from"`,
  ritual: `=== RITUAL ===
Name: a short name
Cadence: how often, such as Weekly or Every Monday
Minutes: a whole number
Description: one sentence on what it is for
Practice:
the steps people follow, one per line
Behaviors: numbers from OUR BEHAVIORS, separated by commas
Source: "the exact words it came from"`,
  session: `=== SESSION ===
Date: YYYY-MM-DD
Ritual or system: a name from OUR RITUALS AND SYSTEMS
Notes:
what happened, what was decided, who does what by when
Behaviors: numbers from OUR BEHAVIORS that were practiced, separated by commas
Source: "the exact words it came from"`
};

/** The instructions, with the organization's own behaviors, values and rituals in them. */
export function importInstructions({ org, behaviors = [], values = [], categories = [], practices = [], want = ['new', 'update'], from = 'what I give you' }) {
  const kinds = WANTS.map(([k]) => k).filter((k) => want.includes(k));
  const asks = { new: 'new behaviors we do not have yet', update: 'changes to behaviors we already have', ritual: 'rituals (repeated practices)', session: 'notes from sessions we held' };
  // An update is laid out like a new behavior, so it shows the full set of lines when "new" is not asked for.
  const layouts = kinds.map((k) => (k === 'update' && !kinds.includes('new') ? `${LAYOUT.new.replace('NEW BEHAVIOR', 'UPDATE BEHAVIOR 7').replace('Title: a verb phrase', 'Title: a verb phrase')}\n(use its number from OUR BEHAVIORS; keep only the lines that change)` : LAYOUT[k]));
  return [
    `You are helping ${org || 'an organization'} set up its culture portal. A behavior is something people can be seen doing, written as a verb phrase such as "Say it to the person first".`,
    `From ${from}, find ${kinds.map((k) => asks[k]).join('; ')}.`,
    'Rules:',
    '- Use only what is there. Leave out any line it says nothing about; never make up a tip, a rule, a question, a date or a name.',
    '- Keep their own words where you can. Plain text only: no tables, no bold, no commentary before or after.',
    ...(kinds.includes('update') || kinds.includes('new') ? ['- If something matches a behavior in OUR BEHAVIORS, even in other words, it is an update to that number, not a new behavior. If it says nothing new, leave it out.'] : []),
    '- Give the exact words each one came from on its Source line, under 30 words, copied without changes.',
    '- Answer in exactly this layout, repeating a block for each one:',
    '', layouts.join('\n\n'), '',
    `OUR BEHAVIORS:\n${behaviors.length ? behaviors.map((b) => `${b.number}. ${b.title}: ${String(b.description ?? '').replace(/\s+/g, ' ').trim()}`).join('\n') : '(none yet)'}`,
    '', `VALUES: ${values.map((v) => v.name).join(', ') || '(none)'}`,
    `6CS: ${categories.map((c) => c.name).join(', ') || '(none)'}`,
    ...(kinds.includes('ritual') || kinds.includes('session') ? [`OUR RITUALS AND SYSTEMS: ${practices.join(', ') || '(none yet)'}`] : [])
  ].join('\n');
}

const BLANK = /^(none|n\/?a|not (stated|given|mentioned|specified)|blank|unknown|-+|\(.*\b(none|blank|not stated)\b.*\))\.?$/i;
const plain = (s) => String(s ?? '').replace(/\*\*|__|`/g, '').trim();
const unquote = (s) => s.replace(/^["\u201c\u201d']+|["\u201c\u201d']+$/g, '').trim();

/** Which block a line opens: { kind, number } or null. Markdown around it is fine. */
function header(line) {
  const t = plain(line).replace(/^[\s#=*>\-]+|[\s#=*:\-]+$/g, '').trim();
  const marked = /^\s*(?:[>*_]*\s*)(#{1,6}\s|={2,}|\*\*)/.test(line) || t === t.toUpperCase();
  if (!marked) return null;
  if (/^new behavior(\s+\d+)?$/i.test(t)) return { kind: 'new' };
  const up = t.match(/^updated? (?:to )?behavior\s*#?\s*(\d+)?\b.{0,120}$/i);
  if (up) return { kind: 'update', number: up[1] ? Number(up[1]) : null };
  if (/^(new )?ritual(\s+\d+)?$/i.test(t)) return { kind: 'ritual' };
  if (/^session( notes)?(\s+\d+)?$/i.test(t)) return { kind: 'session' };
  return null;
}

/** An answer in the layout, as suggestions. Lines it can't place are counted, never guessed at. */
export function parseImport(text) {
  const out = [];
  let cur = null, key = null, stray = 0;
  for (const raw of String(text ?? '').replace(/\r/g, '').split('\n')) {
    if (/^\s*```/.test(raw)) continue;
    const h = header(raw);
    if (h) { cur = { kind: h.kind, number: h.number ?? null, got: {} }; out.push(cur); key = null; continue; }
    const line = plain(raw);
    if (!cur) { if (line) stray += 1; continue; }
    const bullet = /^\s*(?:[-*\u2022]|\d+[.)])\s+/.test(raw);
    const m = line.replace(/^[-*\u2022]\s+/, '').match(/^([A-Za-z0-9 ]{2,30}?)\s*:\s*(.*)$/);
    const found = m && !(bullet && (LISTS.has(key) || LONG.has(key)))
      ? Object.entries(FIELDS[cur.kind]).find(([, names]) => names.includes(m[1].trim().toLowerCase()))?.[0] : null;
    if (found) { key = found; (cur.got[key] ??= []); if (m[2].trim()) cur.got[key].push(m[2].trim()); continue; }
    if (!line) { if (LONG.has(key) && cur.got[key]?.length) cur.got[key].push(''); continue; }
    if (key) cur.got[key].push(LONG.has(key) ? plain(raw) : line.replace(/^(?:[-*\u2022]|\d+[.)])\s+/, ''));
    else stray += 1;
  }
  const names = (xs) => (xs ?? []).join(',').split(/[,;]/).map((x) => x.trim()).filter((x) => x && !BLANK.test(x));
  const list = out.map((b, i) => {
    const g = b.got;
    const one = (k) => { const t = (g[k] ?? []).join(' ').trim(); return !t || BLANK.test(t) ? '' : t; };
    const s = { key: `s${i}`, kind: b.kind, number: b.number, title: unquote(one('title')), description: one('description'), source: unquote(one('source')) };
    if (b.kind === 'new' || b.kind === 'update') {
      for (const k of ['quick_tip', 'hard_rule', 'failure_state']) s[k] = one(k);
      for (const k of LISTS) s[k] = (g[k] ?? []).map((x) => x.trim()).filter((x) => x && !BLANK.test(x));
      s.valueNames = names(g.values); s.categoryNames = names(g.categories);
    } else {
      s.behaviorNumbers = [...new Set(names(g.behaviors).flatMap((x) => (x.match(/\d+/g) ?? []).map(Number)))];
      const long = (k) => { const t = (g[k] ?? []).join('\n').trim(); return BLANK.test(t) ? '' : t; };
      if (b.kind === 'ritual') { s.cadence = one('cadence'); s.practice = long('practice'); const n = parseInt(one('minutes'), 10); s.minutes = n > 0 && n < 1000 ? n : null; }
      else { s.notes = long('notes'); const d = one('date').match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null; s.date = d && !Number.isNaN(Date.parse(d)) ? d : null; }
    }
    return s;
  }).filter((s) => (s.kind === 'session' ? s.notes : s.kind === 'update' ? s.number !== null || s.title || s.description : s.title));
  return { list, stray };
}

const STOP = new Set('a an and are as at be by for from in is it of on or our the their them they this to we what when who with you your'.split(' '));
const words = (s) => new Set(String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, '')));
const overlap = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; for (const w of a) if (b.has(w)) n += 1; return n / Math.min(a.size, b.size); };

/** The behavior a "new" one looks like, so an update doesn't become a duplicate; null when none does. */
export function looksLike(s, behaviors) {
  const norm = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const same = behaviors.find((b) => norm(b.title) === norm(s.title));
  if (same) return same;
  const t = words(s.title);
  const best = behaviors.map((b) => {
    const bt = words(b.title);
    return { b, n: Math.min(t.size, bt.size) < 2 ? 0 : overlap(t, bt) };
  }).sort((x, y) => y.n - x.n)[0];
  return best && best.n >= 0.75 ? best.b : null;
}

/** Whether the words a suggestion says it came from are in the text. */
export function inSource(quote, text) {
  const flat = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const parts = String(quote ?? '').split(/\u2026|\.\.\./).map(flat).filter(Boolean);
  const hay = flat(text);
  return parts.length > 0 && parts.every((p) => hay.includes(p));
}
