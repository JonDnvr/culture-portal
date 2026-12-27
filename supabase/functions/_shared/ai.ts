// supabase/functions/_shared/ai.ts
// The one place the portal talks to an AI provider. Every job names itself
// ("coach", later "import", "reply", ...); ai_models says which provider and
// model does it, and ai_prices turns the tokens used into dollars, so plan
// allowances hold if the model or provider changes.
//
//   supabase secrets set MISTRAL_API_KEY=...
//   supabase secrets set MISTRAL_BASE_URL=...   (optional; defaults to Mistral's API)
//   supabase secrets set ANTHROPIC_API_KEY=...  (for jobs set to provider 'anthropic')

// deno-lint-ignore-file no-explicit-any
import Anthropic from 'npm:@anthropic-ai/sdk';

// A user turn can carry a PDF beside its text (R11.2); only Claude reads those.
export type Msg = { role: 'system' | 'user' | 'assistant'; content: string | Anthropic.ContentBlockParam[] };

export type Usage = {
  allowance: number; spent: number; mine_today: number; daily_cap: number;
  enabled: boolean; coach_name: string; can_buy?: boolean;
};

export class AiError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

/** Refuses before any call is made when the org or the person is out of allowance. */
export function checkAllowance(u: Usage) {
  if (!u.enabled) throw new AiError(`${u.coach_name} is turned off for your organization.`, 403);
  const more = u.can_buy ? 'You can buy more in Admin, Plan and billing.' : 'Ask your culture champion to buy more.';
  if (u.allowance <= 0) throw new AiError(`Your plan has no ${u.coach_name} allowance.`, 402);
  if (u.spent >= u.allowance) {
    throw new AiError(`Your organization has used this month's ${u.coach_name} allowance. It resets on the 1st. ${more}`, 402);
  }
  if (u.daily_cap > 0 && u.mine_today >= u.daily_cap) {
    throw new AiError(`You've reached today's limit for ${u.coach_name}. It resets tomorrow.`, 429);
  }
}

/** Which model does this job, and what it costs per million tokens. */
export async function modelFor(svc: any, job: string) {
  const { data: m } = await svc.from('ai_models').select('provider, model').eq('job', job).maybeSingle();
  if (!m) throw new AiError(`No model is set for ${job}.`, 500);
  const { data: p } = await svc.from('ai_prices').select('input_per_m, output_per_m')
    .eq('provider', m.provider).eq('model', m.model)
    .lte('effective_on', new Date().toISOString().slice(0, 10))
    .order('effective_on', { ascending: false }).limit(1).maybeSingle();
  if (!p) throw new AiError(`No price is set for ${m.model}, so it can't be metered.`, 500);
  return { provider: m.provider as string, model: m.model as string, inPerM: Number(p.input_per_m), outPerM: Number(p.output_per_m) };
}

/** One chat completion. Returns the text and the tokens used. */
export type Tool = { name: string; description: string; input_schema: Record<string, unknown> };
export type ChatOpts = {
  maxTokens?: number; temperature?: number;
  // Tools the model may call. Each call's input goes to onTool, whose string
  // goes back to the model as the result. Providers without tools ignore them.
  tools?: Tool[]; onTool?: (name: string, input: any) => Promise<string>;
};

export async function chat(provider: string, model: string, messages: Msg[], opts: ChatOpts = {}) {
  if (provider === 'anthropic') return chatAnthropic(model, messages, opts);
  if (provider !== 'mistral') throw new AiError(`Provider ${provider} isn't supported yet.`, 500);
  const key = Deno.env.get('MISTRAL_API_KEY');
  if (!key) throw new AiError('The AI provider key is not set on the server yet.', 503);
  const base = (Deno.env.get('MISTRAL_BASE_URL') ?? 'https://api.mistral.ai/v1').replace(/\/+$/, '');

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, messages,
      max_tokens: opts.maxTokens ?? 1200,
      temperature: opts.temperature ?? 0.3
    })
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = body?.message || body?.error?.message || body?.detail || res.statusText;
    throw new AiError(`The AI provider refused the request: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`, 502);
  }
  return {
    text: String(body?.choices?.[0]?.message?.content ?? '').trim(),
    cut: body?.choices?.[0]?.finish_reason === 'length',
    inputTokens: Number(body?.usage?.prompt_tokens ?? 0),
    outputTokens: Number(body?.usage?.completion_tokens ?? 0)
  };
}

/** One raw Claude request, for a job that runs its own loop (R11.8.5: web search). */
export async function claude(params: Record<string, unknown>, options?: { timeout?: number; maxRetries?: number }): Promise<any> {
  const key = Deno.env.get('ANTHROPIC_API_KEY');
  if (!key) throw new AiError('The AI provider key is not set on the server yet.', 503);
  anthropic ??= new Anthropic({ apiKey: key });
  return await anthropic.messages.create(params as any, options);
}

/** Writes one run to the meter. Failed calls are kept too, at no cost. */
export async function recordRun(svc: any, r: {
  orgId: string; userId: string | null; job: string; provider: string; model: string;
  inputTokens?: number; outputTokens?: number; inPerM?: number; outPerM?: number; error?: string; skills?: string[];
  costUsd?: number;   // when the cost is more than the tokens (web searches)
}) {
  const inT = r.inputTokens ?? 0, outT = r.outputTokens ?? 0;
  const cost = r.costUsd ?? (inT * (r.inPerM ?? 0) + outT * (r.outPerM ?? 0)) / 1e6;
  const { data } = await svc.from('ai_runs').insert({
    org_id: r.orgId, user_id: r.userId, job: r.job, provider: r.provider, model: r.model,
    input_tokens: inT, output_tokens: outT, cost_usd: cost, ok: !r.error, error: r.error ?? null,
    ...(r.skills ? { skills: r.skills } : {})
  }).select('id').single();
  return { id: data?.id as string | undefined, cost };
}

let anthropic: Anthropic | null = null;
const MAX_TOOL_ROUNDS = 4;

// Claude: the system prompt goes in `system`, not in the messages. Current
// models reject temperature and think on their own, so the output budget
// leaves room for that. Tool calls loop up to MAX_TOOL_ROUNDS times; the
// assistant's full content, thinking included, goes back unchanged each round.
async function chatAnthropic(model: string, messages: Msg[], opts: ChatOpts) {
  const key = Deno.env.get('ANTHROPIC_API_KEY');
  if (!key) throw new AiError('The AI provider key is not set on the server yet.', 503);
  anthropic ??= new Anthropic({ apiKey: key });
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const convo: Anthropic.MessageParam[] = messages.filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
  const tools = opts.tools?.length && opts.onTool ? opts.tools : undefined;

  let inputTokens = 0, outputTokens = 0;
  const texts: string[] = [];
  let cut = false;   // it ran out of room before it finished
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let res: Anthropic.Message;
    try {
      res = await anthropic.messages.create({
        model,
        max_tokens: Math.max(opts.maxTokens ?? 0, 8000),
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: convo,
        ...(tools ? { tools: tools as Anthropic.Tool[] } : {})
      });
    } catch (e) {
      if (e instanceof Anthropic.APIError) throw new AiError(`The AI provider refused the request: ${e.message}`, 502);
      throw e;
    }
    const u: any = res.usage ?? {};
    // Cached input is billed lower; counting it at the full rate keeps the meter on the safe side.
    inputTokens += Number(u.input_tokens ?? 0) + Number(u.cache_read_input_tokens ?? 0) + Number(u.cache_creation_input_tokens ?? 0);
    outputTokens += Number(u.output_tokens ?? 0);
    if (res.stop_reason === 'refusal') { texts.push("I can't help with that one. Try asking another way."); break; }
    const text = res.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').trim();
    if (text) texts.push(text);
    if (res.stop_reason === 'max_tokens') cut = true;
    if (res.stop_reason === 'max_tokens' && !texts.length) { texts.push('That one took more working out than I have room for. Try asking about one part at a time.'); break; }
    const calls = res.content.filter((b: any) => b.type === 'tool_use') as Anthropic.ToolUseBlock[];
    if (res.stop_reason !== 'tool_use' || !calls.length) break;
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const c of calls) {
      let out: string;
      try { out = await opts.onTool!(c.name, c.input); } catch (e) { out = `Not done: ${(e as Error).message}`; }
      results.push({ type: 'tool_result', tool_use_id: c.id, content: out });
    }
    convo.push({ role: 'assistant', content: res.content as any }, { role: 'user', content: results });
  }
  return { text: texts.join('\n\n').trim(), inputTokens, outputTokens, cut };
}
