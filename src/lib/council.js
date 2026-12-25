/**
 * The council loop (R12.0): what a Team Council talks through, and what the
 * Leadership Council reads back. Grouping, the period, the words sent to Miles
 * and what a note box does when two people type. No server calls here (those
 * are in councilData.js), so all of it can be tested.
 */
import { isOpen } from './itemCore.js';
import { denverDay } from './dates.js';

export const QUESTIONS = [
  { key: 'progress', label: 'Progress', ask: 'Are we making the progress we need?' },
  { key: 'relevance', label: 'Relevance', ask: 'Is this still the right thing to work on? What trends matter?' },
  { key: 'mood', label: 'Mood', ask: 'Is everyone on board? What concerns them?' }
];
export const NOTE_MAX = 4000;
/** The most Miles takes in one message (ai-coach cuts the rest off). */
export const MILES_MAX = 4000;

/** The three-year context's groups (R11.9.1), in the order they are talked through, and the questions on each. */
export const TOPICS = [
  { key: 'employees', label: 'Employees' },
  { key: 'customers', label: 'Customers and prospects' },
  { key: 'suppliers', label: 'Suppliers and partners' },
  { key: 'competitors', label: 'Competitors and substitutes' }
];
export const TOPIC_QUESTIONS = [
  { key: 'matters', label: 'What matters most to them in 3 years' },
  { key: 'strength', label: 'Our biggest strength' },
  { key: 'gap', label: 'Our biggest gap or trend to watch' }
];
export const CONTEXT_TITLE = 'Three-year context';
/** What something raised from a group says about where it came from. */
export const contextFrom = (label) => `From ${CONTEXT_TITLE}: ${label}.`;

export const noteKey = (themeId, question, topic = null) => (topic ? `${topic}:${question}` : `${themeId ?? ''}|${question}`);

/** Notes by theme and question. An older copy of a row never replaces a newer one. */
export function mergeNotes(current, rows) {
  const next = { ...current };
  for (const row of rows ?? []) {
    if (!row?.question) continue;
    const k = noteKey(row.theme_id, row.question, row.topic);
    if (!next[k] || !(Date.parse(row.updated_at) < Date.parse(next[k].updated_at))) next[k] = row;
  }
  return next;
}

const byPosition = (a, b) => (a.position ?? 0) - (b.position ?? 0) || String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));

/** "General", a theme's title, or a theme that has since been deleted. */
export function rowTitle(id, theme, word = 'theme') {
  if (theme) return theme.title;
  return id ? `A ${word.toLowerCase()} that was removed` : 'General';
}

/**
 * What a pulse talks through: each active theme, or one general row with
 * Execute off or no themes. A theme that already holds notes stays on, even
 * once it is archived, so nothing typed goes out of sight.
 */
export function pulseRows({ execute, themes, notes }) {
  if (!execute) return [{ id: null, theme: null }];
  const all = themes ?? [];
  const rows = all.filter((t) => t.active).sort(byPosition).map((t) => ({ id: t.id, theme: t }));
  const have = new Set(rows.map((r) => r.id));
  for (const n of notes ?? []) {
    const id = n.theme_id ?? null;
    if (n.topic || !n.body?.trim() || have.has(id)) continue;
    have.add(id);
    rows.push({ id, theme: all.find((t) => t.id === id) ?? null });
  }
  return rows.length ? rows : [{ id: null, theme: null }];
}

/** The team a session is for: its own, or its rhythm's. */
export function sessionTeam(it, rhythms) {
  if (!it) return null;
  const r = it.rhythm_id ? (rhythms ?? []).find((x) => x.id === it.rhythm_id) : null;
  return it.team_id ?? (r?.audience === 'team' ? r.team_id : null) ?? null;
}

/** Who a session was with, in words. */
export function sessionName(session, { teams, rhythms }) {
  const team = (teams ?? []).find((t) => t.id === sessionTeam(session, rhythms));
  if (team) return team.name;
  return (rhythms ?? []).find((r) => r.id === session?.rhythm_id)?.name ?? 'Team Council';
}

/**
 * Beside a theme: its open initiatives and this team's open rocks. A rock
 * planned for a later quarter waits for it. With no theme, all the team's.
 */
export function themeWork(themeId, { initiatives, items, teamId, teamMembers, today }) {
  const all = initiatives ?? [];
  const under = new Set(all.filter((i) => themeId && i.theme_id === themeId).map((i) => i.id));
  const members = new Set((teamMembers ?? []).filter((m) => m.team_id === teamId && !m.left_on).map((m) => m.user_id));
  return {
    initiatives: all.filter((i) => under.has(i.id) && i.active !== false && !i.is_default && (i.state ?? 'open') === 'open'),
    rocks: (items ?? []).filter((i) => i.kind === 'rock' && !i.is_draft && isOpen(i)
      && (!themeId || i.theme_id === themeId || under.has(i.initiative_id))
      && (!i.quarter_start || !today || i.quarter_start <= today)
      && (!teamId || i.team_id === teamId || members.has(i.owner_id)))
  };
}

/* ------------------------------------------------------------ the period */

const shift = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** A moment as a day, in the portal's own time zone. */
export const dayOf = denverDay;
const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

export const periodChoices = (days) => [['month', days === 31 ? 'Last month' : `Last ${days} days`], ['quarter', 'Last 90 days'], ['dates', 'Choose dates']];

/** The first and last day a choice covers. Chosen dates the wrong way round are swapped. */
export function periodRange({ kind, days = 31, from, to }, today) {
  if (kind !== 'dates') return { from: shift(today, -(kind === 'quarter' ? 90 : days)), to: today };
  let a = DAY_SHAPE.test(from ?? '') ? from : shift(today, -days);
  let b = DAY_SHAPE.test(to ?? '') ? to : today;
  if (a > b) [a, b] = [b, a];
  return { from: a, to: b };
}

/** Moments to ask the server between: a day wider each way, then sorted out by day here. */
export const periodBounds = ({ from, to }) => ({ since: `${shift(from, -1)}T00:00:00Z`, before: `${shift(to, 2)}T00:00:00Z` });

export const councilSystemIds = (systems) => (systems ?? []).filter((s) => s.seeded_from === 'team_council').map((s) => s.id);

/** Team Councils held in the period: ended, not drafts, newest first. */
export function councilSessions(rows, { systemIds, from, to }) {
  const ids = new Set(systemIds);
  return (rows ?? []).filter((x) => {
    if (!ids.has(x.system_category_id) || x.parent_id || x.is_draft || x.archived) return false;
    if (x.status && x.status !== 'closed') return false;
    const day = dayOf(x.held_at);
    return day >= from && day <= to;
  }).sort((a, b) => String(b.held_at).localeCompare(String(a.held_at)));
}

/** Each question that has something written, its notes in the order the sessions come. */
function byQuestion(questions, notes, sessions, order) {
  return questions.map((q) => ({
    ...q,
    entries: notes.filter((n) => n.question === q.key)
      .sort((a, b) => order.get(a.iteration_id) - order.get(b.iteration_id))
      .map((note) => ({ note, session: sessions[order.get(note.iteration_id)] }))
  })).filter((q) => q.entries.length);
}
const orderOf = (sessions) => new Map((sessions ?? []).map((s, i) => [s.id, i]));

/**
 * The notes of these sessions, by theme then question, newest session first.
 * Notes of any other session are left out, and so are the three-year context's.
 */
export function groupNotes(notes, { sessions, themes, word = 'theme' }) {
  const order = orderOf(sessions);
  const all = themes ?? [];
  const kept = (notes ?? []).filter((n) => !n.topic && order.has(n.iteration_id) && n.body?.trim());
  const rank = (id) => {
    const t = all.find((x) => x.id === id);
    return t ? [t.active ? 0 : 1, t.position ?? 0, t.title] : [id ? 2 : 3, 0, ''];
  };
  return [...new Set(kept.map((n) => n.theme_id ?? null))]
    .sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]); })
    .map((id) => ({
      id,
      theme: all.find((t) => t.id === id) ?? null,
      title: rowTitle(id, all.find((t) => t.id === id), word),
      questions: byQuestion(QUESTIONS, kept.filter((n) => (n.theme_id ?? null) === id), sessions, order)
    }));
}

/** The three-year context's notes, by group then question. `prefix` goes before each group's name. */
export function topicGroups(notes, { sessions, prefix = '' }) {
  const order = orderOf(sessions);
  const kept = (notes ?? []).filter((n) => n.topic && order.has(n.iteration_id) && n.body?.trim());
  return TOPICS.map((t) => ({
    id: `topic-${t.key}`,
    title: prefix ? `${prefix}: ${t.label}` : t.label,
    questions: byQuestion(TOPIC_QUESTIONS, kept.filter((n) => n.topic === t.key), sessions, order)
  })).filter((g) => g.questions.length);
}

/** The issues these sessions raised: open ones first, by priority, then the longest waiting. */
export function sessionIssues(items, { sessionIds, type = 'all' }) {
  const ids = new Set(sessionIds);
  return (items ?? []).filter((i) => i.kind === 'issue' && !i.archived && !i.is_draft && ids.has(i.source_iteration_id)
    && (type === 'all' || (i.issue_type ?? 'blocker') === type))
    .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || (a.priority ?? 9) - (b.priority ?? 9)
      || String(a.created_at).localeCompare(String(b.created_at)));
}

/**
 * What Summarize with Miles sends: the notes on screen and nothing else. Long
 * notes are cut down to fit; `shortened` says so.
 */
export function milesMessage(groups, { period, nameOf, max = MILES_MAX }) {
  const head = `Summarize these Team Council notes from ${period} for our Leadership Council. Say what needs our attention, by theme, and name the teams. Use only these notes. Don't draft or save anything.`;
  const cut = (text, n) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);
  const build = (cap) => {
    const lines = [head];
    for (const g of groups) {
      lines.push('', `## ${g.title}`);
      for (const q of g.questions) {
        lines.push(`${q.label}:`);
        for (const { note, session } of q.entries) lines.push(`- ${nameOf(session)}, ${dayOf(session.held_at)}: ${cut(note.body.replace(/\s+/g, ' ').trim(), cap)}`);
      }
    }
    return lines.join('\n');
  };
  for (const cap of [NOTE_MAX, 600, 300, 160, 80, 40]) {
    const text = build(cap);
    if (text.length <= max) return { text, shortened: cap !== NOTE_MAX };
  }
  const end = '\n(The rest is left out: too many notes for one message.)';
  return { text: build(40).slice(0, max - end.length) + end, shortened: true };
}

/**
 * Whether everyone in the organization can open a session. Its rhythm, and the
 * rhythm it's about, must be open to the whole org. One you can't find counts
 * as private: better to ask than to publish its words.
 */
export function openToEveryone(session, rhythms) {
  return [session.rhythm_id, session.about_rhythm_id].every((id) => {
    if (!id) return true;
    const r = (rhythms ?? []).find((x) => x.id === id);
    return !!r && (!r.visibility || r.visibility === 'org');
  });
}

/**
 * An issue started from a note: the team's session is its source, so that team
 * sees it and what comes of it. The issue is for everyone, so a private
 * session's words aren't copied into it.
 */
export function issueFromNote({ note, session }, themes, rhythms) {
  const text = openToEveryone(session, rhythms) ? note.body.trim() : '';
  const first = text.split('\n')[0].trim();
  const theme = (themes ?? []).find((t) => t.id === note.theme_id && t.active);
  return {
    kind: 'issue', issue_type: 'blocker', level: 'org', source_iteration_id: session.id, theme_id: theme?.id ?? null, behavior_ids: [],
    title: first.length > 120 ? `${first.slice(0, 119).trimEnd()}…` : first,
    body: text === first && first.length <= 120 ? '' : text
  };
}

/* ------------------------------------------------- two people, one note */

/*
 * A note box holds { text, base, sending }: what's in the box, what the saved
 * note said when this person last saw it, and what is on its way. A save names
 * `base`, and the database refuses it if the note says something else by then.
 */

/** The saved note changed: show it if nothing has been typed; else leave the typing alone. */
export function noteIncoming(box, body) {
  if (body === box.base) return box;
  if (box.text === box.base) return { ...box, text: body, base: body };
  // Our own save coming back, or someone who wrote the same words.
  if (body === box.sending || body === box.text) return { ...box, base: body };
  return box;
}

/** Keep both: theirs first, then yours. */
export const keepBoth = (theirs, mine) => [theirs, mine].map((x) => String(x ?? '').trim()).filter(Boolean).join('\n');
