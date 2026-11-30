// supabase/functions/ai-coach/detail.ts
// The detailed Execute record, worked out with the same rules as the screens:
// rock codes week by week, weeks off, initiative and theme statuses, measure
// zones and trends, and what's due. Added only when a skill needs it.

// deno-lint-ignore-file no-explicit-any

const CODE: Record<string, string> = { G: 'on schedule', Y: 'at risk', R: 'blocked', C: 'complete', D: 'dropped' };
const STATUS: Record<string, string> = { off: 'Off track', risk: 'At risk', on: 'On track', done: 'Complete' };
const ZONE: Record<string, string> = { unacceptable: 'Unacc', satisfactory: 'Sat', good: 'Good', outstanding: 'Great' };
const PRIORITY: Record<string, string> = { '1': 'High', '2': 'Medium', '3': 'Low' };

const toD = (s: string) => new Date(`${s}T00:00:00Z`);
const toS = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = toD(s); d.setUTCDate(d.getUTCDate() + n); return toS(d); };
/** The Friday that ends the week holding this date. */
export const weekEnding = (s: string) => { const d = toD(s); d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7)); return toS(d); };
const md = (s: string) => `${s.slice(5, 7)}/${s.slice(8, 10)}`;

const codeOf = (r: any) => r.status_code ?? (r.state === 'done' ? 'C' : null);
/** Any R off track; any Y or unreported rock at risk; else on track. Dropped rocks don't count. */
export function initiativeStatus(rocks: any[]) {
  const codes = rocks.map(codeOf).filter((c) => c !== 'D');
  if (!codes.length) return null;
  if (codes.includes('R')) return 'off';
  if (codes.includes('Y') || codes.includes(null)) return 'risk';
  return 'on';
}
/** Worst wins; complete only when everything is. */
function rollup(statuses: Array<string | null>) {
  const s = statuses.filter(Boolean) as string[];
  if (!s.length) return null;
  if (s.includes('off')) return 'off';
  if (s.includes('risk')) return 'risk';
  if (s.every((x) => x === 'done')) return 'done';
  return 'on';
}

export function statusDetail(d: {
  today: string; userId: string; themes: any[]; initiatives: any[]; items: any[]; weeks: any[]; versions: any[];
  measures: any[]; values: any[]; goals: any[]; who: (id: string | null) => string; zoneOf: (v: number, g: any, dir: string) => string | null;
}) {
  const ref = (id: string) => String(id).slice(0, 8);
  const L: string[] = [];
  const qv = d.versions.find((v) => v.scope === 'rocks' && v.kind === 'quarter' && v.status === 'current');
  const yv = d.versions.find((v) => v.scope === 'rocks' && v.kind === 'year' && v.status === 'current');
  const thisWeek = weekEnding(d.today);
  L.push(`STATUS DETAIL (worked out with the Execute rules)${qv ? `: quarter ${qv.name || qv.fiscal_start} from ${qv.starts_on}` : ''}${yv ? `, year ${yv.name || yv.fiscal_start}` : ''}; this week ends ${thisWeek}.`);
  const ahead = d.versions.filter((v) => v.status === 'ahead').map((v) => `${v.scope} ${v.kind} ${v.name || v.fiscal_start}`);
  if (ahead.length) L.push(`Planned ahead: ${ahead.join(', ')}.`);

  // Weeks of the current quarter up to now, newest first.
  const weeks: string[] = [];
  if (qv) for (let w = weekEnding(qv.starts_on); w <= thisWeek; w = addDays(w, 7)) weeks.unshift(w);
  const codes = new Map<string, string>();
  for (const w of d.weeks) codes.set(`${w.item_id}|${w.week_ending}`, w.code);
  const weeksOff = (r: any) => {
    let n = 0, started = false;
    for (const w of [...weeks].reverse()) {
      const c = codes.get(`${r.id}|${w}`);
      if (c === 'C' || c === 'D') break;
      if (c === 'Y' || c === 'R') n += 1;
      else if (!c && started && w !== thisWeek) n += 1;
      if (c) started = true;
    }
    return n;
  };
  const rocks = d.items.filter((i) => i.kind === 'rock' && !i.archived && qv && i.version_id === qv.id && !['carried', 'dropped'].includes(i.state));
  const rockLine = (r: any) => {
    const hist = weeks.slice(0, 6).map((w) => `${md(w)} ${codes.get(`${r.id}|${w}`) ?? '-'}`).join(', ');
    const c = codeOf(r);
    // The week of the latest code, and how many due weeks have gone unreported since.
    const lastW = weeks.find((w) => codes.get(`${r.id}|${w}`));
    const missed = lastW && r.state !== 'done' ? weeks.filter((w) => w > lastW && w !== thisWeek).length : 0;
    const now = c
      ? `latest code ${c} (${CODE[c]})${lastW ? ` reported week ending ${md(lastW)}` : ''}${missed ? `, NOT REPORTED for the ${missed} week(s) since` : ''}`
      : 'no weekly report yet';
    const tw = codes.get(`${r.id}|${thisWeek}`);
    return `    rock [[i:${ref(r.id)}]] ${r.title} | owner ${d.who(r.owner_id)} | ${now}${r.state === 'done' ? ', done' : ''}`
      + ` | THIS WEEK (ending ${md(thisWeek)}): ${tw ? `coded ${tw}` : 'not coded yet'}`
      + ` | weeks newest first: ${hist || 'none yet'} | weeks off ${weeksOff(r)}${r.due_on ? ` | due ${r.due_on}` : ''}${r.done_means ? ` | done means: ${r.done_means}` : ''}`;
  };

  const loose = new Set(d.initiatives.filter((i) => i.is_default).map((i) => i.id));
  const themeOrder = [...d.themes, { id: null, title: 'No theme' }];
  for (const t of themeOrder) {
    const inits = t.id ? d.initiatives.filter((i) => i.theme_id === t.id && !i.is_default && yv && i.version_id === yv.id && ['open', 'done'].includes(i.state)) : [];
    const noInit = rocks.filter((r) => (r.theme_id ?? null) === t.id && (!r.initiative_id || loose.has(r.initiative_id)));
    if (!t.id && !noInit.length) continue;
    const iStatus = (i: any) => (i.state === 'done' ? 'done' : initiativeStatus(rocks.filter((r) => r.initiative_id === i.id)));
    const tStatus = rollup([...inits.map(iStatus), initiativeStatus(noInit)]);
    L.push(`${t.id ? `theme [[t:${ref(t.id)}]] ` : ''}${t.title}: ${tStatus ? STATUS[tStatus] : 'no status (no rocks this quarter)'}`);
    for (const i of inits) {
      const s = iStatus(i);
      L.push(`  initiative [[n:${ref(i.id)}]] ${i.title} | owner ${d.who(i.owner_id)} | ${s ? STATUS[s] : 'no rocks this quarter'}${i.state === 'done' ? ' (closed as done)' : ''}`);
      for (const r of rocks.filter((r) => r.initiative_id === i.id)) L.push(rockLine(r));
    }
    if (noInit.length) {
      const s = initiativeStatus(noInit);
      L.push(`  no initiative (rocks straight under the theme) | ${s ? STATUS[s] : ''}`);
      for (const r of noInit) L.push(rockLine(r));
    }
  }

  // Measures: sum type, recent weeks, zone against the current quarter's bands, trend.
  const mq = d.versions.find((v) => v.scope === 'measures' && v.kind === 'quarter' && v.status === 'current');
  if (d.measures.length) L.push('', 'MEASURES DETAIL (sum type | weeks newest first | zone now | trend):');
  for (const m of d.measures) {
    const vs = d.values.filter((v) => v.measure_id === m.id && v.value !== null).sort((a, b) => b.week_ending.localeCompare(a.week_ending));
    const g = d.goals.find((x) => x.measure_id === m.id && x.version_id === mq?.id);
    const now = vs[0] ? Number(vs[0].value) : null;
    const z = g && now !== null ? d.zoneOf(now, g, m.direction) : null;
    let trend = 'not enough numbers';
    if (vs.length >= 2) {
      const a = Number(vs[0].value), b = Number(vs[1].value);
      trend = a === b ? 'flat' : ((a > b) === (m.direction !== 'down') ? 'improving' : 'worsening');
    }
    L.push(`  [[m:${ref(m.id)}]] "${m.name}" | ${m.rollup ?? 'last'} | ${vs.slice(0, 13).map((v) => `${md(v.week_ending)} ${v.value}`).join(', ') || 'no numbers yet'}`
      + ` | ${z ? ZONE[z] : g ? 'no number yet' : 'no bands this quarter'}${g ? ` (bands ${g.threshold}/${g.target}/${g.stretch})` : ''} | ${trend} | owner ${d.who(m.owner_id)}`);
  }

  // What's due, open issues and recent decisions.
  const open = (i: any) => !['done', 'cancelled', 'dropped', 'solved', 'carried'].includes(i.state) && !i.archived;
  const title = (id: string | null) => d.items.find((x) => x.id === id)?.title;
  const soon = addDays(d.today, 7);
  const commits = d.items.filter((i) => i.kind === 'commitment' && open(i) && i.due_on).sort((a, b) => a.due_on.localeCompare(b.due_on));
  const overdue = commits.filter((c) => c.due_on < d.today), dueSoon = commits.filter((c) => c.due_on >= d.today && c.due_on <= soon);
  const cLine = (c: any) => `  [[i:${ref(c.id)}]] ${c.title} | owner ${d.who(c.owner_id)} | due ${c.due_on}${c.parent_id && title(c.parent_id) ? ` | toward "${title(c.parent_id)}"` : ''}`;
  L.push('', `COMMITMENTS: ${overdue.length} overdue, ${dueSoon.length} due in the next 7 days.`);
  for (const c of overdue) L.push(`${cLine(c)} | OVERDUE`);
  for (const c of dueSoon) L.push(cLine(c));
  const issues = d.items.filter((i) => i.kind === 'issue' && open(i)).sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9));
  L.push('', `OPEN ISSUES (${issues.length}):`);
  for (const i of issues) {
    const tied = i.parent_id ? `rock "${title(i.parent_id)}"` : i.measure_id ? `measure "${d.measures.find((m) => m.id === i.measure_id)?.name ?? ''}"` : i.theme_id ? `theme "${d.themes.find((t) => t.id === i.theme_id)?.title ?? ''}"` : 'nothing';
    const decided = d.items.filter((x) => x.kind === 'decision' && x.parent_id === i.id).length;
    L.push(`  [[i:${ref(i.id)}]] ${i.title} | ${PRIORITY[String(i.priority)] ?? 'no'} priority | owner ${d.who(i.owner_id)} | tied to ${tied} | opened ${String(i.created_at ?? '').slice(0, 10)}${decided ? ` | ${decided} decision(s)` : ''}`);
  }
  const since = addDays(d.today, -30);
  const decisions = d.items.filter((i) => i.kind === 'decision' && String(i.created_at ?? '') >= since);
  if (decisions.length) {
    L.push('', 'DECISIONS IN THE LAST 30 DAYS:');
    for (const x of decisions) L.push(`  [[i:${ref(x.id)}]] ${x.title}${x.parent_id && title(x.parent_id) ? ` | solves "${title(x.parent_id)}"` : ''}`);
  }
  // Wins: completed in this week or the two reported weeks before it.
  const recent = [thisWeek, addDays(thisWeek, -7), addDays(thisWeek, -14)];
  const won = rocks.filter((r) => recent.some((w) => codes.get(`${r.id}|${w}`) === 'C'));
  if (won.length) L.push('', `ROCKS COMPLETED IN THE LAST TWO WEEKS: ${won.map((r) => `"${r.title}" (${md(recent.find((w) => codes.get(`${r.id}|${w}`) === 'C')!)})`).join(', ')}`);
  const earlier = rocks.filter((r) => r.state === 'done' && !won.includes(r));
  if (earlier.length) L.push(`ROCKS COMPLETED EARLIER THIS QUARTER: ${earlier.map((r) => `"${r.title}"`).join(', ')}`);
  return L.join('\n');
}
