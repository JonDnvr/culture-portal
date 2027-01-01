// supabase/functions/rhythm-emails/weekly.ts
// R11.10: the weekly email. The organization's own cron job calls it each day
// at its time: on the last weekday before a send date it drafts the edition and
// tells the champion and DRIs; on the send date it re-checks every line, keeps
// each person's copy in weekly_issues, puts it in their Inbox and emails it.
// Miles writes at most one edition for the organization and one per team.

import { cardEmail } from '../_shared/card.ts';
import { optOut } from '../_shared/unsubscribe.js';
import { weeklyConfig, due, nextSend, addDays, prompt, parseLines, draftOrg, draftTeam, recheck, compose, prefsOf, renderHtml, renderText, shortDay } from '../_shared/weekly.js';

// deno-lint-ignore no-explicit-any
type Row = any;
export type Deps = {
  admin: Row; from: string; link: (open: string) => string;
  write: (orgId: string, job: string, system: string, user: string, maxTokens?: number) => Promise<string | null>;
  deliver: (mails: Row[]) => Promise<void>;
  replyToken: (org: Row, p: Row, kind: string, f: { on_date?: string }, expires: string) => Promise<string | null>;
};

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const DAY = 86400000;
const timeWord = (t: string) => new Date(`2000-01-01T${t}:00Z`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const whenWords = (date: string, time: string) => `${shortDay(date)} at ${timeWord(time)} Mountain`;

const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };

/** Who can sign in and so may be sent it: everyone active, or the champion alone when the plan has lapsed. */
async function people(d: Deps, orgId: string) {
  const full = must(await d.admin.rpc('access_full', { p_org: orgId }));
  return (must(await d.admin.from('memberships').select('user_id, display_name, email, role, email_opt_out, email_replies, inactive, week_emails, weekly_off, weekly_teams, weekly_me').eq('org_id', orgId)) as Row[])
    .filter((m) => m.user_id && (m.role === 'champion' || (full && !m.inactive)));
}
const teamsOf = async (d: Deps, orgId: string) =>
  must(await d.admin.from('teams').select('id, name, private, dri_id').eq('org_id', orgId).eq('archived', false).eq('is_example', false).order('name')) as Row[];
const membersOfTeams = async (d: Deps, orgId: string) =>
  must(await d.admin.from('team_members').select('team_id, user_id').eq('org_id', orgId).is('left_on', null)) as Row[];
// With Execute off, no measure is news.
const orgFacts = async (d: Deps, org: Row, from: string, to: string, behavior: string | null = null) =>
  (must(await d.admin.rpc('weekly_org_facts', { p_org: org.id, p_from: from, p_to: to, p_behavior: behavior })) as Row[])
    .filter((f) => org.execute_enabled || f.kind !== 'measure');
const teamFacts = async (d: Deps, teamId: string, from: string, to: string) => must(await d.admin.rpc('weekly_team_facts', { p_team: teamId, p_from: from, p_to: to })) as Row[];
const editionsFor = async (d: Deps, orgId: string, date: string) => must(await d.admin.from('weekly_editions').select('*').eq('org_id', orgId).eq('on_date', date)) as Row[];

/** Since the last issue that went, or a week for the first; never more than 45 days. */
async function periodFrom(d: Deps, orgId: string, date: string) {
  const last = must(await d.admin.from('weekly_editions').select('drafted_at').eq('org_id', orgId).is('team_id', null).eq('state', 'sent').lt('on_date', date)
    .order('on_date', { ascending: false }).limit(1)) as Row[];
  const from = last[0] ? Date.parse(last[0].drafted_at) : Date.now() - 7 * DAY;
  return new Date(Math.max(from, Date.now() - 45 * DAY)).toISOString();
}

/** The organization's lines and each team's (or only those in `only`), from the facts; Miles words them when there is room. */
async function write(d: Deps, org: Row, from: string, only: Set<string> | null = null) {
  const to = new Date().toISOString();
  const members = (await people(d, org.id)).map((m) => m.display_name).filter(Boolean);
  let asked = false;
  const ask = async (scope: string, facts: Row[], team: string | null = null) => {
    // A behavior alone, or a team's numbers alone, needs no writer.
    if (!facts.some((f) => f.kind !== 'behavior' && f.kind !== 'numbers')) return [];
    asked = true;
    const p = prompt(scope, org, facts, team);
    const text = await d.write(org.id, 'weekly', p.system, p.user, 1200).catch(() => null);
    return text ? parseLines(text) : [];
  };
  const facts = await orgFacts(d, org, from, to);
  const lines = draftOrg(facts, org, await ask('org', facts), { members });
  const teams = [];
  const on = new Set((await membersOfTeams(d, org.id)).map((m) => m.team_id));
  for (const t of await teamsOf(d, org.id)) {
    if (!on.has(t.id) || (only && !only.has(t.id))) continue;
    const tf = await teamFacts(d, t.id, from, to);
    teams.push({ team: t, lines: draftTeam(tf, org, await ask('team', tf, t.name), { members }) });
  }
  const worded = [...lines, ...teams.flatMap((t) => t.lines)].some((l: Row) => l.miles);
  return { lines, teams, to, plain: asked && !worded };
}

/** Drafts the edition for a date, once. */
export async function draft(d: Deps, org: Row, date: string) {
  const had = await editionsFor(d, org.id, date);
  if (had.some((e) => !e.team_id)) return false;
  const from = await periodFrom(d, org.id, date);
  const w = await write(d, org, from);
  // Teams first: the organization's row marks the date as drafted.
  for (const t of w.teams) {
    if (had.some((e) => e.team_id === t.team.id)) continue;
    const { error } = await d.admin.from('weekly_editions').insert({ org_id: org.id, on_date: date, team_id: t.team.id, lines: t.lines, period_from: from, drafted_at: w.to });
    if (error && error.code !== '23505') throw new Error(error.message);
  }
  const { error } = await d.admin.from('weekly_editions').insert({ org_id: org.id, on_date: date, lines: w.lines, period_from: from, drafted_at: w.to });
  if (error && error.code !== '23505') throw new Error(error.message);
  return !error;
}

/** One Inbox notice and one short email to the champion and each DRI: what's planned, when, and the way in. */
export async function tell(d: Deps, org: Row, date: string) {
  const eds = (await editionsFor(d, org.id, date)).filter((e) => !e.told_at && e.state === 'draft');
  const main = eds.find((e) => !e.team_id);
  if (!main) return 0;
  const teams = await teamsOf(d, org.id);
  const everyone = await people(d, org.id);
  let champions = everyone.filter((m) => m.role === 'champion');
  if (!champions.length) champions = everyone.filter((m) => m.role === 'admin' || m.role === 'owner');
  const planned = eds.filter((e) => e.lines.length);
  const time = weeklyConfig(org).time;
  const said = (l: Row) => (l.topic === 'big' ? `${l.head}: ${l.under ?? l.text}` : l.text);
  const list = (e: Row) => `<ul style="margin:4px 0;padding-left:20px">${e.lines.map((l: Row) => `<li>${esc(said(l))}</li>`).join('')}</ul>`;
  const dri = (e: Row) => teams.find((t) => t.id === e.team_id)?.dri_id ?? null;
  const mails: Row[] = [];
  let told = 0;
  for (const p of planned.length ? everyone : []) {
    const champ = champions.some((c) => c.user_id === p.user_id);
    const mine = planned.filter((e) => e.team_id && dri(e) === p.user_id);
    if (!champ && !mine.length) continue;
    const show = [...(champ ? [main] : []), ...mine];
    // A team with no DRI is the champion's to look after.
    const orphans = champ ? planned.filter((e) => e.team_id && !dri(e)) : [];
    const name = (e: Row) => (e.team_id ? teams.find((t) => t.id === e.team_id)?.name ?? 'A team' : org.name);
    const open = `weekly_preview:${(champ ? main : mine[0]).id}`;
    const when = whenWords(date, time);
    const title = `The weekly email goes ${when}`;
    await d.admin.from('notifications').insert({ org_id: org.id, user_id: p.user_id, kind: 'weekly_preview', record_kind: 'weekly_preview', record_id: (champ ? main : mine[0]).id, text: title, digested_at: new Date().toISOString() });
    told += 1;
    if (!p.email || p.email_opt_out) continue;
    const body = `<p>Here is what's planned. It goes out ${esc(when)} unless you hold it.</p>` +
      show.map((e) => `<p style="margin:14px 0 2px"><b>${esc(name(e))}</b></p>${e.lines.length ? list(e) : '<p>Nothing drafted.</p>'}`).join('') +
      (orphans.length ? `<p>No DRI, so these are yours to look over too: ${esc(orphans.map(name).join(', '))}.</p>` : '') +
      `<p><a href="${esc(d.link(open))}">Look it over</a></p>`;
    mails.push(optOut({
      from: d.from, to: [p.email], subject: title,
      html: cardEmail({ accent: org.accent, orgName: org.name, kicker: 'Weekly email', title: "What's planned", inner: `<div style="padding:12px 30px 20px;font-size:16px">${body}</div>` }),
      text: `It goes out ${when} unless you hold it.\n\n${show.map((e) => `${name(e)}\n${e.lines.map((l: Row) => `- ${said(l)}`).join('\n') || 'Nothing drafted.'}`).join('\n\n')}\n\nLook it over: ${d.link(open)}\n\nSent by Horizon Line Group for ${org.name}.`
    }, org.id, p.user_id, 'email_opt_out'));
  }
  await d.admin.from('weekly_editions').update({ told_at: new Date().toISOString() }).in('id', eds.map((e) => e.id));
  if (mails.length) await d.deliver(mails).catch((e) => console.error(org.name, 'weekly preview', e));
  return told;
}

/** The stored editions as they may go right now: rechecked against the record. */
async function ready(d: Deps, org: Row, eds: Row[]) {
  const main = eds.find((e) => !e.team_id);
  // The same span as the draft: what arrived since waits for the next issue, and can't crowd out what was previewed.
  const to = (e: Row) => e.drafted_at ?? new Date().toISOString();
  const behavior = main.lines.flatMap((l: Row) => l.facts).find((f: string) => f.startsWith('behavior:'))?.slice(9) ?? null;
  const teams = await teamsOf(d, org.id);
  const own = eds.filter((e) => e.team_id && teams.some((t) => t.id === e.team_id));
  const keepOut = own.flatMap((e) => e.keep_out ?? []);
  const lines = recheck(main.lines, await orgFacts(d, org, main.period_from, to(main), behavior), org, keepOut);
  const offers = (main.offers_used ?? []).map((id: string) => {
    const t = teams.find((x) => x.id === id);
    const e = own.find((x) => x.team_id === id);
    return t && !t.private && e?.offer && !e.held ? { team: t.name, text: e.offer } : null;
  }).filter(Boolean);
  const byTeam = [];
  for (const e of own.filter((x) => !x.held)) {
    const t = teams.find((x) => x.id === e.team_id)!;
    byTeam.push({ id: t.id, name: t.name, lines: recheck(e.lines, await teamFacts(d, t.id, e.period_from, to(e)), org), lead: e.lead, note: e.note });
  }
  return { edition: { lines, lead: main.lead, note: main.note, offers }, teams: byTeam };
}

async function issueFor(d: Deps, org: Row, p: Row, content: Row, teamIds: Set<string>, date: string) {
  const prefs = prefsOf(p);
  const week = prefs.me && !prefs.off.includes('top3') ? must(await d.admin.rpc('week_for', { p_org: org.id, p_user: p.user_id })) as Row : null;
  // Miles's recommendations waiting on the champion (R11.11) can be one of their three.
  if (week && org.recommend_enabled && (must(await d.admin.rpc('miles_champions', { p_org: org.id })) as string[]).includes(p.user_id)) {
    week.miles = must(await d.admin.rpc('miles_undecided', { p_org: org.id }));
  }
  // The week's changes on the behaviors they follow (R11.30). None before the database has them.
  const follows = prefs.off.includes('behavior') ? null : (await d.admin.rpc('behavior_lines', { o: org.id, p_user: p.user_id, p_since: new Date(Date.parse(`${date}T12:00:00Z`) - 7 * DAY).toISOString() })).data;
  return compose({ follows: follows ?? [], org, edition: content.edition, teams: content.teams.filter((t: Row) => teamIds.has(t.id)), week, prefs, date });
}

/** The email for one person's copy. */
function mailOf(d: Deps, org: Row, p: Row, c: Row, replyTo: string | null, test = false) {
  const url = (l: string) => d.link(l);
  const foot = `You get this because you belong to ${esc(org.name)}. A copy is in your portal Inbox. <a href="${esc(d.link('emailprefs'))}" style="color:#5F6C67">Email preferences</a> changes what it covers or turns this email off.`;
  return {
    from: d.from, to: [p.email], subject: `${test ? '[Test] ' : ''}${c.subject}`, ...(replyTo ? { reply_to: replyTo } : {}),
    html: cardEmail({ accent: org.accent, orgName: org.name, kicker: shortDay(c.date), title: `Your week at ${org.name}`, inner: `<div style="padding:0 30px 18px;font-size:16px">${renderHtml(c, { url, reply: !!replyTo })}</div>`, foot }),
    text: `${renderText(c, { url, reply: !!replyTo })}\n\n---\nA copy is in your portal Inbox. Email preferences: ${d.link('emailprefs')}\n\nSent by Horizon Line Group for ${org.name}.`
  };
}

/** Emails the copies not yet sent. Claimed first, so two runs never send one twice; a failure gives the claim back. */
async function emailIssues(d: Deps, org: Row, since: string) {
  const open = must(await d.admin.from('weekly_issues').select('id, user_id, on_date, content').eq('org_id', org.id).eq('email_wanted', true).is('emailed_at', null).gte('on_date', since)) as Row[];
  if (!open.length) return { sent: 0, failed: null as string | null };
  const everyone = await people(d, org.id);
  const mails: Row[] = [], ids: string[] = [];
  for (const i of open) {
    const p = everyone.find((m) => m.user_id === i.user_id);
    if (!p?.email || p.week_emails === false) continue;
    const { data: claimed } = await d.admin.from('weekly_issues').update({ emailed_at: new Date().toISOString() }).eq('id', i.id).is('emailed_at', null).select('id');
    if (!claimed?.length) continue;
    const replyTo = await d.replyToken(org, p, 'week', { on_date: i.on_date }, new Date(Date.now() + 10 * DAY).toISOString());
    mails.push(optOut(mailOf(d, org, p, i.content, replyTo), org.id, p.user_id, 'week_emails')); ids.push(i.id);
  }
  let sent = 0;
  for (let k = 0; k < mails.length; k += 100) {
    try { await d.deliver(mails.slice(k, k + 100)); sent += mails.slice(k, k + 100).length; }
    catch (e) {
      await d.admin.from('weekly_issues').update({ emailed_at: null }).in('id', ids.slice(k));
      console.error(org.name, 'weekly email', e);
      return { sent, failed: e instanceof Error ? e.message : String(e) };
    }
  }
  return { sent, failed: null };
}

/** Sends the date's edition: each person's copy is kept and put in their Inbox, then emailed. */
export async function send(d: Deps, org: Row, date: string) {
  const eds = await editionsFor(d, org.id, date);
  const main = eds.find((e) => !e.team_id);
  // Never drafted means never seen, so nothing goes; held means nothing goes.
  if (!main || main.held) return { kept: 0, sent: 0, held: !!main?.held };
  await d.admin.from('weekly_editions').update({ state: 'sent' }).eq('org_id', org.id).eq('on_date', date);
  const content = await ready(d, org, eds);
  const had = new Set((must(await d.admin.from('weekly_issues').select('user_id').eq('org_id', org.id).eq('on_date', date)) as Row[]).map((x) => x.user_id));
  const tm = await membersOfTeams(d, org.id);
  let kept = 0;
  for (const p of (await people(d, org.id)).filter((m) => !had.has(m.user_id))) {
    try {
      const c = await issueFor(d, org, p, content, new Set(tm.filter((m) => m.user_id === p.user_id).map((m) => m.team_id)), date);
      if (!c) continue;
      const { data: row, error } = await d.admin.from('weekly_issues').insert({ org_id: org.id, user_id: p.user_id, on_date: date, subject: c.subject, content: c, email_wanted: p.week_emails !== false && !!p.email }).select('id').single();
      if (error) { if (error.code === '23505') continue; throw new Error(error.message); }
      await d.admin.from('notifications').insert({ org_id: org.id, user_id: p.user_id, kind: 'weekly', record_kind: 'weekly', record_id: row.id, text: c.subject, digested_at: new Date().toISOString() });
      kept += 1;
    } catch (e) { console.error(org.name, 'weekly', p.user_id, e); }
  }
  const mailed = await emailIssues(d, org, date);
  return { kept, held: false, ...mailed };
}

/** The organization's job: draft, tell, send, and retry an email that failed. */
export async function run(d: Deps, orgId: string, now: string) {
  const org = must(await d.admin.from('organizations').select('*').eq('id', orgId).single()) as Row;
  const cfg = weeklyConfig(org);
  const out: string[] = [];
  if (!cfg.enabled) return out;
  const what = due(cfg, now);
  if (what.send) {
    const r = await send(d, org, what.send);
    out.push(`${org.name}: ${r.held ? 'held' : `${r.kept} kept, ${r.sent} emailed`}`);
  }
  if (what.draft) {
    if (await draft(d, org, what.draft)) out.push(`${org.name}: drafted ${what.draft}`);
    const n = await tell(d, org, what.draft);
    if (n) out.push(`${org.name}: told ${n}`);
  }
  // Yesterday's or today's copies whose email did not go.
  const again = await emailIssues(d, org, addDays(now.slice(0, 10), -1));
  if (again.sent) out.push(`${org.name}: ${again.sent} emailed on retry`);
  return out;
}

/** Miles's wording for someone's own preview, reused for an hour. No edition is saved. */
async function ownWording(d: Deps, org: Row, userId: string, date: string) {
  const kept = must(await d.admin.from('weekly_previews').select('on_date, editions, made_at').eq('org_id', org.id).eq('user_id', userId)) as Row[];
  if (kept[0]?.on_date === date && Date.now() - Date.parse(kept[0].made_at) < 3600000) return { eds: kept[0].editions as Row[], plain: false };
  const mine = new Set((await membersOfTeams(d, org.id)).filter((m) => m.user_id === userId).map((m) => m.team_id));
  const from = await periodFrom(d, org.id, date);
  const w = await write(d, org, from, mine);
  const stamp = { period_from: from, drafted_at: w.to };
  const eds: Row[] = [{ lines: w.lines, ...stamp }, ...w.teams.map((t) => ({ team_id: t.team.id, lines: t.lines, ...stamp }))];
  // Plain words aren't kept, so the next look can ask Miles again.
  if (!w.plain) must(await d.admin.from('weekly_previews').upsert({ org_id: org.id, user_id: userId, on_date: date, editions: eds, made_at: w.to }, { onConflict: 'org_id,user_id' }));
  return { eds, plain: w.plain };
}

/**
 * A champion's or admin's own copy, as it would read: from the next drafted
 * edition, or worded now from the record. No edition is saved, and a test goes
 * only to whoever asked.
 */
export async function preview(d: Deps, orgId: string, user: { id: string; email?: string }, now: string, test: boolean) {
  const org = must(await d.admin.from('organizations').select('*').eq('id', orgId).single()) as Row;
  const cfg = weeklyConfig(org);
  const today = now.slice(0, 10);
  const next = nextSend(cfg, now) ?? nextSend({ ...cfg, anchor: null }, now) ?? today;
  let eds = (await editionsFor(d, orgId, next)).filter((e) => e.state === 'draft');
  const drafted = eds.some((e) => !e.team_id);
  let plain = false;
  if (!drafted) ({ eds, plain } = await ownWording(d, org, user.id, next));
  const content = await ready(d, org, eds);
  const me = (await people(d, orgId)).find((m) => m.user_id === user.id) ?? { user_id: user.id, email: user.email };
  const tm = await membersOfTeams(d, orgId);
  const c = await issueFor(d, org, me, content, new Set(tm.filter((m) => m.user_id === user.id).map((m) => m.team_id)), next);
  const out = { date: next, drafted, plain, held: !!eds.find((e) => !e.team_id)?.held, content: c };
  if (!test) return out;
  if (!c) return { ...out, sent: 0 };
  const to = (me as Row).email || user.email;
  await d.deliver([mailOf(d, org, { ...me, email: to }, c, null, true)]);
  return { ...out, sent: 1, to };
}
