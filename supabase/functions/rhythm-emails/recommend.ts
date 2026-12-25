// supabase/functions/rhythm-emails/recommend.ts
// R11.11: Miles's recommendations. The organization's own cron job calls it
// early on one weekday; "Look now" in Settings calls it too. At most one AI
// call a look, and none when there is nothing to show Miles.

import { candidates, prompt, parseReply, checkItems, resultWords } from '../_shared/recommend.js';

// deno-lint-ignore no-explicit-any
type Row = any;
export type Deps = {
  admin: Row;
  write: (orgId: string, job: string, system: string, user: string, maxTokens?: number) => Promise<string | null>;
};

const DAY = 86400000;
const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };

async function look(d: Deps, org: Row) {
  const done = (result: string, looked = true) => d.admin.from('organizations')
    .update({ recommend_last_result: result, ...(looked ? { recommend_last_at: new Date().toISOString() } : {}) }).eq('id', org.id)
    .then(must).then(() => result);
  if (must(await d.admin.rpc('miles_undecided', { p_org: org.id })) >= 5) return done('5 recommendations are still waiting, so Miles didn’t look for more.');
  const cands = candidates(must(await d.admin.rpc('miles_signals', { p_org: org.id })) as Row[]);
  if (!cands.length) return done(resultWords({}));
  const p = prompt(org, cands);
  const text = await d.write(org.id, 'recommend', p.system, p.user, 2000).catch(() => null);
  // Not looked: the next run tries again.
  if (!text) return done('Miles couldn’t look just now. This can happen when the AI allowance is used up.', false);
  const members = (must(await d.admin.from('memberships').select('display_name').eq('org_id', org.id)) as Row[]).map((m) => m.display_name).filter(Boolean);
  const items = checkItems(parseReply(text), cands, { members, org });
  const saved = items.length ? must(await d.admin.rpc('miles_save', { p_org: org.id, p_items: items })) as Row : { new: 0, added: 0 };
  return done(resultWords({ made: saved.new, added: saved.added, candidates: cands.length }));
}

const orgOf = async (d: Deps, orgId: string) => must(await d.admin.from('organizations').select('*').eq('id', orgId).single()) as Row;

/** The job: once a week, whichever of its two hourly runs comes first. */
export async function run(d: Deps, orgId: string) {
  const org = await orgOf(d, orgId);
  if (!org.recommend_enabled) return [];
  if (org.recommend_last_at && Date.now() - Date.parse(org.recommend_last_at) < 6 * DAY) return [];
  return [`${org.name}: ${await look(d, org)}`];
}

/** "Look now": once a day, Mountain time. The caller has been checked. */
export async function lookNow(d: Deps, orgId: string, today: string) {
  const org = await orgOf(d, orgId);
  if (!org.recommend_enabled) return { error: 'Turn on Miles’s recommendations first.' };
  const claimed = must(await d.admin.from('organizations').update({ recommend_looked_on: today }).eq('id', orgId)
    .or(`recommend_looked_on.is.null,recommend_looked_on.neq.${today}`).select('id')) as Row[];
  if (!claimed.length) return { error: 'Miles has already had a look today. Try again tomorrow.' };
  return { result: await look(d, org) };
}
