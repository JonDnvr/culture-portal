// supabase/functions/_shared/ai.ts
// The one place the portal talks to an AI provider. Every job names itself
// ("coach", later "import", "reply", ...); ai_models says which provider and
// model does it, and ai_prices turns the tokens used into dollars, so plan
// allowances hold if the model or provider changes.
//
//   supabase secrets set MISTRAL_API_KEY=...
//   supabase secrets set MISTRAL_BASE_URL=...   (optional; defaults to Mistral's API)

// deno-lint-ignore-file no-explicit-any

export type Msg = { role: 'system' | 'user' | 'assistant'; content: string };

export type Usage = {
  allowance: number; spent: number; mine_today: number; daily_cap: number;
  enabled: boolean; coach_name: string;
};

export class AiError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

/** Refuses before any call is made when the org or the person is out of allowance. */
export function checkAllowance(u: Usage) {
  if (!u.enabled) throw new AiError(`${u.coach_name} is turned off for your organization.`, 403);
  if (u.allowance <= 0) throw new AiError(`Your plan has no ${u.coach_name} allowance.`, 402);
  if (u.spent >= u.allowance) {
    throw new AiError(`Your organization has used this month's ${u.coach_name} allowance. It resets on the 1st, or an owner can add more.`, 402);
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
export async function chat(provider: string, model: string, messages: Msg[], opts: { maxTokens?: number; temperature?: number } = {}) {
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
    inputTokens: Number(body?.usage?.prompt_tokens ?? 0),
    outputTokens: Number(body?.usage?.completion_tokens ?? 0)
  };
}

/** Writes one run to the meter. Failed calls are kept too, at no cost. */
export async function recordRun(svc: any, r: {
  orgId: string; userId: string | null; job: string; provider: string; model: string;
  inputTokens?: number; outputTokens?: number; inPerM?: number; outPerM?: number; error?: string;
}) {
  const inT = r.inputTokens ?? 0, outT = r.outputTokens ?? 0;
  const cost = (inT * (r.inPerM ?? 0) + outT * (r.outPerM ?? 0)) / 1e6;
  const { data } = await svc.from('ai_runs').insert({
    org_id: r.orgId, user_id: r.userId, job: r.job, provider: r.provider, model: r.model,
    input_tokens: inT, output_tokens: outT, cost_usd: cost, ok: !r.error, error: r.error ?? null
  }).select('id').single();
  return { id: data?.id as string | undefined, cost };
}
