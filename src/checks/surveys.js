// The rules behind My surveys and the invite form, with no screen and no server, so they can be tested.
import { score as cultureScore } from './cultureSurvey.js';
import { TEAM_SURVEY } from './teamSurvey.js';
import { CS } from './leaderQuestions.js';

export const KINDS = {
  culture: { name: 'Team Culture', questions: 24, minutes: 8 },
  inspire: { name: 'Inspirational Leadership', questions: 18, minutes: 7 },
  maturity: { name: 'Leadership Maturity', questions: 10, minutes: 4 },
  team: { name: 'Team Culture (original)', questions: 24, minutes: 8 }
};
export const isLeader = (kind) => kind === 'inspire' || kind === 'maturity';
export const inviteTitle = (kind) => (isLeader(kind) ? 'Invite others to rate me' : 'Invite others to rate the team');

const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;

/** A saved result in a few words: { pill, tone, text }. */
export function resultLine(kind, answers) {
  if (kind === 'inspire') return { text: `Centeredness ${avg(CS.map((c) => avg(c.items.map((i) => answers[i])))).toFixed(1)} of 5` };
  if (kind === 'maturity') {
    const t = avg(answers);
    const stage = t < 2.3 ? 'Doing' : t < 3.8 ? 'Managing' : 'Leading';
    return { pill: stage, tone: stage.toLowerCase(), text: `${t.toFixed(1)} of 5` };
  }
  const r = (kind === 'team' ? TEAM_SURVEY.score : cultureScore)(answers);
  const pill = r.zone ? 'Stalled' : r.quadrant;
  return { pill, tone: pill.toLowerCase(), text: `Heart ${r.heart.toFixed(1)}, Head ${r.head.toFixed(1)}` };
}

export const longDay = (ts) => new Date(ts).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

export function parseEmails(text) {
  const all = [...new Set(String(text ?? '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const ok = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
  return { valid: all.filter(ok), invalid: all.filter((x) => !ok(x)) };
}

const month = (d) => d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
export const autoName = (kind, d = new Date()) => (isLeader(kind) ? `360 feedback, ${month(d)}` : `Team survey ${month(d)}`);
export const autoCode = (name, rand = Math.random) => `${String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'survey'}-${rand().toString(36).slice(2, 6).padEnd(4, '0')}`;

const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Number(v) === Number(b[i]));
/** The newest survey of this kind that compares with these answers. surveys: as my_checks returns them, newest first. */
export const surveyFor = (surveys, kind, answers, { closed = false } = {}) => surveys.find((s) => s.kind === kind && (closed || !s.closed) && same(s.base, answers)) ?? null;

/**
 * The survey to invite people to: the one already made for this result, else a new one. Asked again while the first
 * call is still out, or after it, it gives the same answer, so pressing twice makes one survey.
 */
export function makeEnsure({ list, create }) {
  const known = new Map();
  return (kind, answers, options = {}) => {
    const key = `${kind}:${answers.join('')}`;
    if (!known.has(key)) {
      known.set(key, (async () => surveyFor(await list(kind), kind, answers) ?? create(kind, answers, options))()
        .catch((e) => { known.delete(key); throw e; }));
    }
    return known.get(key);
  };
}

/** One card for each kind: the latest result and the surveys run. The retired kind shows only to someone who has some. */
export function cards(results, surveys) {
  return ['culture', 'inspire', 'maturity', 'team'].map((kind) => ({
    kind, latest: results.filter((r) => r.kind === kind).sort((a, b) => String(b.taken_at).localeCompare(String(a.taken_at)))[0] ?? null,
    surveys: surveys.filter((s) => s.kind === kind)
  })).filter((c) => c.kind !== 'team' || c.latest || c.surveys.length);
}

/** The one survey whose people a new portal is offered: the newest team survey with 3 answers, else the newest leader one. */
export function trialSurvey(surveys) {
  const ready = surveys.filter((s) => s.responses >= (s.small ? 1 : 3)).sort((a, b) => String(b.created).localeCompare(String(a.created)));
  return ready.find((s) => !isLeader(s.kind)) ?? ready[0] ?? null;
}

/* ---- addresses typed before signing in ---- */

const PENDING = 'hlg_pending_invite';
const local = () => { try { return window.localStorage; } catch { return null; } };
/** { kind, answers, emails, to: the email signing up }. Held for a day, for that account only. */
export function holdInvite(invite, s = local(), now = Date.now()) {
  try { s?.setItem(PENDING, JSON.stringify({ ...invite, at: now })); } catch { /* storage full or blocked */ }
}
/** Takes what was held, once, and only for the account it was held for. */
export function takeInvite(email, kind, s = local(), now = Date.now()) {
  try {
    const p = JSON.parse(s?.getItem(PENDING) ?? 'null');
    if (!p) return null;
    if (now - p.at >= 86400000) { s.removeItem(PENDING); return null; }
    if (p.to !== String(email).toLowerCase() || (kind && p.kind !== kind)) return null;
    s.removeItem(PENDING);
    return p;
  } catch { return null; }
}
