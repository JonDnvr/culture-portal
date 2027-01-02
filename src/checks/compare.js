// "Leader and team side by side": the leader's latest result, or what 3 or more others said, next to a team survey
// they run. Ported from the website's plugin. Everything it reads belongs to the person signed in.
import { supabase, rpc } from './client.js';
import { auth, el, esc } from './core.js';
import { QS as ORIGINAL } from './questions.js';
import { QS as CULTURE, HEART_BLOCKS } from './cultureQuestions.js';
import { CI, QS as MQ } from './leaderQuestions.js';

const LEADER = [...CI.map((c) => c.code), ...MQ.map((_, i) => String(i + 8))];
/* each team survey's questions, and which of them are Heart */
const SURVEYS = {
  team: { QS: ORIGINAL, isHeart: (q) => q.s === 'p' || q.h },
  culture: { QS: CULTURE, isHeart: (q) => HEART_BLOCKS.includes(q.blk) }
};
const leaderName = (k) => { const i = LEADER.indexOf(k); return i < CI.length ? CI[i].short : MQ[i - CI.length].title; };
/* leader items, and the team items that show whether the behavior reaches the culture */
const MAP = [
  [['1a', '1b', '15'], ['P6', 'P8']], [['2a'], ['P1', 'P2', 'P3']], [['2b'], ['T2', 'T3', 'T4']], [['3a', '14'], ['A1', 'A4', 'P5']], [['3b'], ['T1']],
  [['4a', '4b'], ['P5']], [['5a'], ['C5']], [['5b'], ['T3']], [['6a'], ['P7', 'C1']], [['6b'], ['P4']], [['9'], ['C7']], [['11'], ['C2', 'C3', 'C4', 'C5']],
  [['12'], ['A3']], [['13'], ['A2', 'A4']], [['16'], ['C6', 'T2']]
];
const STRONG_LEADER = 3.9; const LOW_TEAM = 3.0; const MIN = 3;
const MATCH = { Kind: 'Elite', Nice: 'Soulful', Brutal: 'Mercenary', Insincere: 'Decline' };
const mean = (a) => { const v = a.filter((x) => x > 0); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : 0; };
const columns = (rows) => rows[0].map((_, i) => mean(rows.map((r) => r[i])));
const quadOf = (h, d) => (h >= 3.5 ? (d >= 3.5 ? 'Elite' : 'Soulful') : d >= 3.5 ? 'Mercenary' : h >= 2 && d >= 2 ? 'Stalled' : 'Decline');
const typeOf = (h, d) => (h >= 3.5 ? (d >= 3.5 ? 'Kind' : 'Nice') : d >= 3.5 ? 'Brutal' : 'Insincere');
const names = (keys, name) => keys.map((k) => esc(name(k))).join(', ');

/** One check's values: others' average once 3 have answered, else the leader's own latest. */
async function side(kind, results, surveys) {
  const s = surveys.find((x) => x.kind === kind && x.shown >= (x.small ? 1 : MIN));
  if (s) { const rows = (await rpc('check_full', { p_code: s.code })).answers.map((a) => a.answers); return { vals: columns(rows), n: rows.length }; }
  const own = results.find((r) => r.kind === kind);
  return own ? { vals: own.answers, n: 0 } : null;
}

/** Fills host when the account has a leader result and a team survey with 3 answers; otherwise leaves it empty. */
export async function comparePanel(host, only) {
  if (!auth.current()) return;
  try {
    const [surveys, { data: results }] = await Promise.all([rpc('my_checks', { p_kind: null }), supabase.from('check_results').select('kind, answers').in('kind', ['inspire', 'maturity']).order('taken_at', { ascending: false })]);
    const teams = surveys.filter((s) => SURVEYS[s.kind] && s.shown >= (s.small ? 1 : MIN) && (!only || s.code === only));
    if (!teams.length) return;
    const [cen, mat] = await Promise.all([side('inspire', results ?? [], surveys), side('maturity', results ?? [], surveys)]);
    if (!cen && !mat) return;
    const L = [...(cen?.vals ?? CI.map(() => 0)), ...(mat?.vals ?? MQ.map(() => 0))];
    const inner = el('<div class="compare-panel"></div>');
    const draw = async (t) => { const rows = (await rpc('check_full', { p_code: t.code })).answers.map((a) => a.answers); inner.innerHTML = ''; paint(inner, L, cen, mat, t.label, rows, SURVEYS[t.kind]); };
    if (teams.length > 1) {
      const pick = el(`<div class="fg" style="margin-top:20px"><label for="cmp_pick">Compare with team survey</label><select id="cmp_pick">${teams.map((t, i) => `<option value="${i}">${esc(t.label)} (${t.shown} responses)</option>`).join('')}</select></div>`);
      pick.querySelector('select').onchange = (e) => draw(teams[+e.target.value]);
      host.appendChild(pick);
    }
    host.appendChild(inner);
    await draw(teams[0]);
  } catch { host.innerHTML = ''; }
}

function paint(host, L, cen, mat, label, rows, { QS, isHeart }) {
  const TEAM = QS.map((q) => q.code); const teamName = (k) => QS[TEAM.indexOf(k)].title;
  const T = columns(rows); const lv = (k) => L[LEADER.indexOf(k)]; const tv = (k) => T[TEAM.indexOf(k)];
  const heartQ = QS.map(isHeart);
  const heart = mean(T.filter((_, i) => heartQ[i])); const head = mean(T.filter((_, i) => !heartQ[i]));
  const lh = mean(['2a', '2b', '2c', '6a', '6b', '6c'].map(lv)); const ld = mean(['4a', '4b', '4c', '5a', '5b', '5c'].map(lv));
  const type = cen ? typeOf(lh, ld) : null; const quad = quadOf(heart, head);
  const match = !!type && (MATCH[type] === quad || (type === 'Insincere' && quad === 'Stalled'));
  const others = [cen, mat].filter((x) => x?.n);
  const who = !others.length ? 'your own view' : others.length === (cen ? 1 : 0) + (mat ? 1 : 0) ? 'how others rate you' : 'part others’ ratings, part your own';
  const green = 'background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33'; const blue = 'background:#E6EDF4;border-color:#B5CFE2;color:#1B3A5C';
  const add = (h) => host.appendChild(el(h));
  add('<div class="section-h">Leader and team side by side</div>');
  add(`<p class="hint" style="margin:0 0 10px">Your leadership (${who}) next to the team result for <b>${esc(label)}</b> (${rows.length} responses). Heart is Connection and Cheer; Head is Cause and Change. Only you see this.</p>`);
  add(`<div class="two">${type ? `<div class="callout" style="${blue}"><b>You lead as: ${type}</b><br>Heart ${lh.toFixed(1)} · Head ${ld.toFixed(1)}</div>` : `<div class="callout" style="${blue}"><b>Leader type</b><br>Take the Inspirational Leadership Check to see how you lead.</div>`}<div class="callout"><b>Your team sits in: ${quad}</b><br>Heart ${heart.toFixed(1)} · Head ${head.toFixed(1)}</div></div>`);
  // A survey asks only some of the questions a behavior is matched with; one with none of them is left out.
  const pairs = MAP.map(([li, all]) => { const ti = all.filter((k) => TEAM.includes(k)); return { li: li.filter((k) => lv(k) > 0), ti, l: mean(li.map(lv)), t: mean(ti.map(tv)) }; }).filter((x) => x.ti.length);
  const flagged = pairs.filter((x) => x.l >= STRONG_LEADER && x.t < LOW_TEAM);
  add('<div class="section-h">Is it reaching the culture?</div>');
  if (type) add(`<div class="callout" style="margin:0 0 12px;${match ? green : ''}">${match ? `Your leadership and your team’s culture point the same way: ${type} leadership, ${quad} team.` : `You lead as ${type}, but your team sits in ${quad}. Your leadership is not yet reaching the culture.`}</div>`);
  add(`<p class="hint" style="margin:0 0 8px">Listed here: behaviors you score ${STRONG_LEADER} or higher on, where the matching team questions average below ${LOW_TEAM.toFixed(1)}.</p>`);
  add(flagged.length ? `<div class="callout">${flagged.map((x) => `<p style="margin:0 0 6px"><b>${names(x.li, leaderName)}</b> is a strength for you (${x.l.toFixed(1)}), but your team rates ${names(x.ti, teamName)} at ${x.t.toFixed(1)}.</p>`).join('')}</div>`
    : `<div class="callout" style="${green}">None. No strong behavior of yours matches a low team score.</div>`);
}
