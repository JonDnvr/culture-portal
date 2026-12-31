// "How to practice it" (R11.8.5): the server's research and the card's Save and
// Undo, with the model and the database stubbed. npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { planSave, planUndo } from '../supabase/functions/_shared/practice.js';

// practice.ts as the server runs it, with the Anthropic SDK replaced by a script of responses.
const bundled = await build({
  stdin: { contents: "export * from './practice.ts';\nexport { autoSkills } from './skills.ts';", resolveDir: 'supabase/functions/ai-coach', loader: 'ts' },
  bundle: true, write: false, format: 'esm',
  plugins: [{
    name: 'stub-sdk',
    setup(b) {
      b.onResolve({ filter: /^npm:/ }, (a) => ({ path: a.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: `export default class Anthropic { messages = { create: (p, o) => globalThis.model(p, o) }; }
          Anthropic.APIError = class extends Error {};`
      }));
    }
  }]
});
globalThis.Deno = { env: { get: () => 'test-key' } };
const { draftPracticeCard, autoSkills } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const BEHAVIOR = {
  id: 'b1', number: 3, title: 'Say the next step', description: 'End every talk with who does what.',
  quick_tip: 'Old tip.', hard_rule: '', failure_state: null, coaching_tips: ['Ask who owns it.'], teaching_points: [], questions: null
};
const PAGE = 'https://example.org/about';
const found = (...urls) => ({ type: 'web_search_tool_result', tool_use_id: 's1', content: urls.map((url) => ({ type: 'web_search_result', url, title: `Page ${url}`, encrypted_content: 'x' })) });
const search = { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'Acme Pumps follow through' } };
const DRAFT = {
  quick_tip: 'Close your next call with one owner and one date <cite index="1-1">today</cite>.',
  hard_rule: 'No meeting ends without an owner.',
  failure_state: 'People leave agreeing, and nothing moves. See [this](https://evil.example/x).',
  coaching_tips: ['Ask who owns it!', 'Write the date down.', 'Write the date down.', 'Ask for it back.', 'Praise a clear close.', 'A fifth.'],
  teaching_points: ['Peter Drucker put decisions down to named people.'],
  questions: ['Where did we guess last week?'],
  sources: [{ url: PAGE }, { url: 'https://made-up.example/story' }, { url: 'http://plain.example/a' }]
};
const submit = (input = DRAFT) => ({ type: 'tool_use', id: 't1', name: 'submit_practice', input });
const reply = (content, stop = 'tool_use', searches = 0, input = 1000, output = 500) =>
  ({ content, stop_reason: stop, usage: { input_tokens: input, output_tokens: output, server_tool_use: { web_search_requests: searches } } });

/** A database that answers the reads practice.ts makes, and keeps the meter's rows. */
function fake(rows) {
  const runs = [], reads = [];
  return {
    runs, reads,
    from(table) {
      reads.push(table);
      const q = {
        select: () => q, eq: () => q, lte: () => q, order: () => q, limit: () => q,
        insert: (row) => { runs.push(row); return q; },
        maybeSingle: async () => ({ data: rows[table] ?? null }),
        single: async () => ({ data: { id: 'run1' } }),
        then: (ok) => ok({ data: rows[table] ?? [] })
      };
      return q;
    }
  };
}

function setup({ responses, canEdit = true, provider = 'anthropic', behavior = BEHAVIOR, args = {}, said = ['Draft how to practice behavior 3'], deadline = Date.now() + 60_000 }) {
  const calls = [];
  globalThis.model = async (params, opts) => {
    calls.push({ params: structuredClone(params), opts });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  const db = fake({ organizations: { name: 'Acme Pumps' }, behaviors: behavior, behavior_values: [{ value_id: 'v1' }] });
  db.rpc = async () => ({ data: canEdit });   // can_practice (R11.30)
  const svc = fake({ ai_models: { provider, model: 'claude-haiku-5-5' }, ai_prices: { input_per_m: 0.1, output_per_m: 0.5 } });
  const run = () => draftPracticeCard({
    db, svc, orgId: 'o', userId: 'u', said, deadline, once: { used: false },
    ctx: { canEdit, behaviors: [behavior], values: [{ id: 'v1', name: 'Ownership' }, { id: 'v2', name: 'Care' }], items: [{ title: 'SECRET ITEM' }], people: [{ display_name: 'Pat Private' }] },
    args: { behavior_number: 3, ...args }
  });
  return { run, calls, db, svc };
}
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const part = (card, field) => card.parts.find((p) => p.field === field);

test('a normal draft: one card, metered with its searches, and nothing private sent', async () => {
  const s = setup({ responses: [reply([search, found(PAGE, 'http://plain.example/a'), submit()], 'tool_use', 3)] });
  const { card, reply: said } = await s.run();
  assert.equal(card.type, 'behavior_practice');
  assert.equal(card.lookedUp, true);
  assert.equal(part(card, 'quick_tip').current, 'Old tip.');
  assert.equal(part(card, 'quick_tip').proposed, 'Close your next call with one owner and one date today.');
  assert.equal(part(card, 'failure_state').proposed, 'People leave agreeing, and nothing moves. See this.');
  // Lists add only what's new, three at most.
  assert.deepEqual(part(card, 'coaching_tips').proposed, ['Write the date down.', 'Ask for it back.', 'Praise a clear close.']);
  // A made-up page and a plain http one are dropped.
  assert.deepEqual(card.sources.map((x) => x.url), [PAGE]);
  // Cost: tokens plus a cent a search.
  const [row] = s.svc.runs;
  assert.equal(row.job, 'practice');
  assert.equal(row.ok, true);
  close(row.cost_usd, (1000 * 0.1 + 500 * 0.5) / 1e6 + 0.03);
  const { params } = s.calls[0];
  assert.deepEqual(params.tools[0], { type: 'web_search_20250305', name: 'web_search', max_uses: 5 });
  const sent = JSON.stringify(params);
  assert.ok(sent.includes('Acme Pumps') && sent.includes('Ownership') && !sent.includes('Care"'));
  assert.ok(!/SECRET ITEM|Pat Private/.test(sent));
  assert.deepEqual([...new Set(s.db.reads)].sort(), ['behavior_values', 'behaviors', 'organizations']);
  // Nothing from the web goes back to Miles.
  assert.ok(!said.includes('example.org') && !said.includes('owner and one date'));
});

test('a website and note count only when the person typed them', async () => {
  const s = setup({
    responses: [reply([search, found(PAGE), submit()], 'tool_use', 1)],
    said: ['Draft it. Our site is www.acmepumps.com and focus on the night shift'],
    args: { website: 'acmepumps.com', note: 'focus on the night shift' }
  });
  await s.run();
  assert.ok(s.calls[0].params.messages[0].content.includes('https://acmepumps.com'));
  assert.ok(s.calls[0].params.messages[0].content.includes('focus on the night shift'));
  const t = setup({ responses: [reply([submit()])], args: { website: 'leak.example/pat', note: 'Pat keeps missing dates' } });
  await t.run();
  assert.ok(!/leak\.example|Pat keeps/.test(JSON.stringify(t.calls[0].params)));
});

test('pause_turn: the paused content goes back unchanged and searches add up', async () => {
  const paused = [{ type: 'thinking', thinking: '', signature: 'sig' }, search, found(PAGE)];
  const s = setup({ responses: [reply(paused, 'pause_turn', 2), reply([submit()], 'tool_use', 1)] });
  const { card } = await s.run();
  assert.deepEqual(s.calls[1].params.messages[1], { role: 'assistant', content: paused });
  assert.equal(s.calls[1].params.messages.length, 2);
  assert.deepEqual(card.sources.map((x) => x.url), [PAGE]);
  close(s.svc.runs[0].cost_usd, 2 * (1000 * 0.1 + 500 * 0.5) / 1e6 + 0.03);
});

test('long prompts cost five times as much on Haiku', async () => {
  const s = setup({ responses: [reply([submit()], 'tool_use', 0, 120_000, 1000)] });
  await s.run();
  close(s.svc.runs[0].cost_usd, (120_000 * 0.1 + 1000 * 0.5) * 5 / 1e6);
});

test('a failed search: the card says nothing was looked up and lists no source', async () => {
  const failed = { type: 'web_search_tool_result', tool_use_id: 's1', content: { type: 'web_search_tool_result_error', error_code: 'unavailable' } };
  const s = setup({ responses: [reply([search, failed, submit()])] });
  const { card, reply: said } = await s.run();
  assert.equal(card.lookedUp, false);
  assert.deepEqual(card.sources, []);
  assert.match(said, /Nothing could be looked up/);
});

test('web search turned off for the account: draft without it', async () => {
  const off = Object.assign(new Error('400 web search is not enabled for this organization'), { status: 400 });
  const s = setup({ responses: [off, reply([submit()])] });
  const { card } = await s.run();
  assert.equal(card.lookedUp, false);
  assert.deepEqual(s.calls[1].params.tools.map((t) => t.name), ['submit_practice']);
  assert.match(s.calls[1].params.system, /no web search this time/);
});

test('a draft written as text is read, asked for once if missing', async () => {
  const s = setup({ responses: [reply([{ type: 'text', text: 'Here you go.' }], 'end_turn'), reply([{ type: 'text', text: '{"quick_tip":"Name ' }, { type: 'text', text: 'one owner.","sources":[]}' }], 'end_turn')] });
  const { card } = await s.run();
  assert.equal(part(card, 'quick_tip').proposed, 'Name one owner.');
  assert.deepEqual(s.calls[1].params.tool_choice, { type: 'none' });
});

test('refusal and time-out give a clear message and are still metered', async () => {
  const s = setup({ responses: [reply([], 'refusal', 1)] });
  await assert.rejects(s.run(), /declined/);
  assert.equal(s.svc.runs[0].ok, false);
  const t = setup({ responses: [Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' })] });
  await assert.rejects(t.run(), /ran out of time/);
  close(t.svc.runs[0].cost_usd, 0.05);
  assert.ok(t.calls[0].opts.timeout > 0 && t.calls[0].opts.maxRetries === 0);
});

test('someone who is not a champion or admin is refused before any call', async () => {
  const s = setup({ responses: [], canEdit: false });
  await assert.rejects(s.run(), /suggest a practice idea/);
  assert.equal(s.calls.length, 0);
  assert.equal(s.svc.runs.length, 0);
});

test('only the parts asked for', async () => {
  const s = setup({ responses: [reply([submit()])], args: { parts: ['questions'] } });
  const { card } = await s.run();
  assert.deepEqual(card.parts.map((p) => p.field), ['questions']);
});

test('save then undo: current text is kept unless chosen, and undo restores exactly', async () => {
  const s = setup({ responses: [reply([search, found(PAGE), submit()], 'tool_use', 1)] });
  const { card } = await s.run();
  const fresh = structuredClone(BEHAVIOR);
  // Untouched card: the current tip stays; empty parts and lists are filled.
  const plan = planSave(card.parts, fresh);
  assert.deepEqual(plan.conflicts, []);
  assert.ok(!plan.writes.some((w) => w.field === 'quick_tip'));
  const saved = { ...fresh, ...Object.fromEntries(plan.writes.map((w) => [w.field, w.after])) };
  assert.equal(saved.coaching_tips[0], 'Ask who owns it.');
  assert.equal(saved.coaching_tips.length, 4);
  const back = planUndo(plan.writes, saved);
  assert.deepEqual({ ...saved, ...Object.fromEntries(back.updates.map((u) => [u.field, u.to])) }, fresh);
  // Choosing the new tip, editing a list and leaving a part out.
  const picked = card.parts.map((p) => (p.field === 'quick_tip' ? { ...p, use: true } : p.field === 'questions' ? { ...p, use: false } : p.field === 'coaching_tips' ? { ...p, use: true, text: 'Ask who owns it\n- My own line' } : p));
  const two = planSave(picked, fresh);
  assert.equal(two.writes.find((w) => w.field === 'quick_tip').after, card.parts[0].proposed);
  assert.deepEqual(two.writes.find((w) => w.field === 'coaching_tips').added, ['My own line']);
  assert.ok(!two.writes.some((w) => w.field === 'questions'));
});

test('changed since the draft: text is not overwritten, and later edits survive undo', async () => {
  const s = setup({ responses: [reply([submit()])] });
  const { card } = await s.run();
  const parts = card.parts.map((p) => (p.field === 'quick_tip' ? { ...p, use: true } : p));
  const changed = { ...BEHAVIOR, quick_tip: 'Someone else wrote this.' };
  const plan = planSave(parts, changed);
  assert.deepEqual(plan.writes, []);
  assert.deepEqual(plan.conflicts, [{ field: 'quick_tip', now: 'Someone else wrote this.' }]);
  const ok = planSave(parts, BEHAVIOR);
  const later = { ...BEHAVIOR, ...Object.fromEntries(ok.writes.map((w) => [w.field, w.after])) };
  later.quick_tip = 'Rewritten after saving.';
  later.coaching_tips = [...later.coaching_tips, 'Added after saving.'];
  const undo = planUndo(ok.writes, later);
  assert.deepEqual(undo.left, ['quick_tip']);
  assert.deepEqual(undo.updates.find((u) => u.field === 'coaching_tips').to, ['Ask who owns it.', 'Added after saving.']);
});

test('the skill loads for practice questions, not for writing a behavior', () => {
  for (const q of ['Draft "How to practice it" for behavior 03, Say the next step.', 'Write coaching tips for this one', 'Help people practice this', 'What questions for discussion would fit?']) {
    assert.ok(autoSkills({ view: 'behavior' }, q).includes('practice_content'), q);
    assert.ok(!autoSkills({ view: 'behavior' }, q).includes('write_culture'), q);
  }
  assert.ok(autoSkills({}, 'Help us write a new behavior.').includes('write_culture'));
  assert.ok(!autoSkills({}, 'Help us write a new behavior.').includes('practice_content'));
});
