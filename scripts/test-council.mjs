// The council loop's logic (R12.0). node --test scripts/test-council.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pulseRows, rowTitle, sessionTeam, sessionName, themeWork, periodRange, periodBounds, periodChoices,
  councilSystemIds, councilSessions, groupNotes, sessionIssues, milesMessage, issueFromNote, openToEveryone, noteIncoming, keepBoth, mergeNotes, noteKey, MILES_MAX
} from '../src/lib/council.js';

const themes = [
  { id: 't2', title: 'Second', position: 2, active: true },
  { id: 't1', title: 'First', position: 1, active: true },
  { id: 'old', title: 'Old', position: 0, active: false }
];
const note = (iteration_id, theme_id, question, body) => ({ iteration_id, theme_id, question, body });

test('a pulse walks the active themes; one general row without Execute or themes', () => {
  assert.deepEqual(pulseRows({ execute: true, themes }).map((r) => r.id), ['t1', 't2']);
  assert.deepEqual(pulseRows({ execute: false, themes }).map((r) => r.id), [null]);
  assert.deepEqual(pulseRows({ execute: true, themes: [] }).map((r) => r.id), [null]);
  assert.deepEqual(pulseRows({ execute: true, themes: [themes[2]] }).map((r) => r.id), [null]);
});

test('notes on an archived or removed theme stay in sight', () => {
  const rows = pulseRows({ execute: true, themes, notes: [note('s', 'old', 'mood', 'x'), note('s', 'gone', 'mood', 'y'), note('s', null, 'mood', '  ')] });
  assert.deepEqual(rows.map((r) => r.id), ['t1', 't2', 'old', 'gone']);
  assert.equal(rowTitle('gone', null, 'Priority'), 'A priority that was removed');
  assert.equal(rowTitle(null, null), 'General');
});

test("a session's team, and what to call it", () => {
  const rhythms = [{ id: 'r', name: 'Ops monthly', audience: 'team', team_id: 'ops' }, { id: 'p', name: 'Mixed', audience: 'people' }];
  assert.equal(sessionTeam({ rhythm_id: 'r' }, rhythms), 'ops');
  assert.equal(sessionTeam({ team_id: 'sales', rhythm_id: 'r' }, rhythms), 'sales');
  assert.equal(sessionName({ rhythm_id: 'r' }, { teams: [{ id: 'ops', name: 'Operations' }], rhythms }), 'Operations');
  assert.equal(sessionName({ rhythm_id: 'p' }, { teams: [], rhythms }), 'Mixed');
  assert.equal(sessionName({}, { teams: [], rhythms }), 'Team Council');
});

test("beside a theme: open initiatives and this team's open rocks", () => {
  const initiatives = [
    { id: 'd', theme_id: 't1', is_default: true, state: 'open' },
    { id: 'i', theme_id: 't1', state: 'open' },
    { id: 'done', theme_id: 't1', state: 'done' },
    { id: 'other', theme_id: 't2', state: 'open' }
  ];
  const rock = (id, x) => ({ id, kind: 'rock', state: 'open', theme_id: 't1', team_id: 'ops', ...x });
  const items = [
    rock('mine'), rock('byInit', { theme_id: null, initiative_id: 'd' }), rock('byOwner', { team_id: null, owner_id: 'u' }),
    rock('done', { state: 'done' }), rock('later', { quarter_start: '2027-01-01' }), rock('elsewhere', { team_id: 'sales', owner_id: 'z' }),
    rock('draft', { is_draft: true }), rock('t2', { theme_id: 't2' })
  ];
  const teamMembers = [{ team_id: 'ops', user_id: 'u' }, { team_id: 'ops', user_id: 'z', left_on: '2026-01-01' }];
  const w = themeWork('t1', { initiatives, items, teamId: 'ops', teamMembers, today: '2026-12-24' });
  assert.deepEqual(w.initiatives.map((i) => i.id), ['i']);
  assert.deepEqual(w.rocks.map((i) => i.id), ['mine', 'byInit', 'byOwner']);
  assert.ok(themeWork('t1', { initiatives, items, teamId: null, today: '2026-12-24' }).rocks.some((r) => r.id === 'elsewhere'));
});

test('the period: a month, 90 days or chosen dates', () => {
  assert.deepEqual(periodRange({ kind: 'month', days: 31 }, '2026-12-24'), { from: '2026-11-23', to: '2026-12-24' });
  assert.deepEqual(periodRange({ kind: 'quarter' }, '2026-12-24'), { from: '2026-09-25', to: '2026-12-24' });
  assert.deepEqual(periodRange({ kind: 'dates', from: '2026-12-10', to: '2026-12-01' }, '2026-12-24'), { from: '2026-12-01', to: '2026-12-10' });
  assert.deepEqual(periodRange({ kind: 'dates', from: '', to: '' }, '2026-12-24'), { from: '2026-11-23', to: '2026-12-24' });
  assert.deepEqual(periodBounds({ from: '2026-12-01', to: '2026-12-31' }), { since: '2026-11-30T00:00:00Z', before: '2027-01-02T00:00:00Z' });
  assert.equal(periodChoices(31)[0][1], 'Last month');
  assert.equal(periodChoices(14)[0][1], 'Last 14 days');
});

test('only ended Team Councils in the period, newest first', () => {
  const systemIds = councilSystemIds([{ id: 'tc', seeded_from: 'team_council' }, { id: 'lc', seeded_from: 'leadership_council' }]);
  assert.deepEqual(systemIds, ['tc']);
  const s = (id, held_at, x) => ({ id, held_at, system_category_id: 'tc', status: 'closed', ...x });
  const rows = [
    s('a', '2026-12-01T18:00:00Z'), s('b', '2026-12-20T18:00:00Z', { status: null }), s('live', '2026-12-20T18:00:00Z', { status: 'live' }),
    s('open', '2026-12-20T18:00:00Z', { status: 'open' }), s('draft', '2026-12-20T18:00:00Z', { is_draft: true }),
    s('child', '2026-12-20T18:00:00Z', { parent_id: 'a' }), s('lc', '2026-12-20T18:00:00Z', { system_category_id: 'lc' }),
    s('old', '2026-10-01T18:00:00Z'), s('arch', '2026-12-20T18:00:00Z', { archived: true }),
    // Nine at night on Dec 31 in Denver is still in December.
    s('late', '2027-01-01T04:00:00Z')
  ];
  assert.deepEqual(councilSessions(rows, { systemIds, from: '2026-12-01', to: '2026-12-31' }).map((x) => x.id), ['late', 'b', 'a']);
});

test('notes group by theme then question, and nothing from another session gets in', () => {
  const sessions = [{ id: 'new', held_at: '2026-12-20T18:00:00Z' }, { id: 'was', held_at: '2026-12-01T18:00:00Z' }];
  const notes = [
    note('was', 't2', 'mood', 'B mood'), note('was', 't1', 'mood', 'A mood, earlier'), note('new', 't1', 'mood', 'A mood'),
    note('new', 't1', 'progress', 'A progress'), note('new', null, 'progress', 'loose'), note('new', 'old', 'progress', 'old one'),
    note('hidden', 't1', 'progress', 'SECRET'), note('new', 't2', 'progress', '   ')
  ];
  const g = groupNotes(notes, { sessions, themes });
  assert.deepEqual(g.map((x) => x.title), ['First', 'Second', 'Old', 'General']);
  assert.deepEqual(g[0].questions.map((q) => q.key), ['progress', 'mood']);
  assert.deepEqual(g[0].questions[1].entries.map((e) => e.note.body), ['A mood', 'A mood, earlier']);
  const sent = milesMessage(g, { period: 'Nov 23 to Dec 24', nameOf: (s) => `Team ${s.id}` });
  assert.ok(!sent.text.includes('SECRET'));
  assert.equal(sent.shortened, false);
  assert.ok(sent.text.includes('## First\nProgress:\n- Team new, 2026-12-20: A progress'));
});

test('the message to Miles fits, and says when it was cut down', () => {
  const sessions = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, held_at: '2026-12-20T18:00:00Z' }));
  const notes = sessions.flatMap((s) => ['progress', 'relevance', 'mood'].map((q) => note(s.id, 't1', q, 'word '.repeat(300))));
  for (const n of [3, 30, 90]) {
    const out = milesMessage(groupNotes(notes.slice(0, n), { sessions, themes }), { period: 'x to y', nameOf: () => 'Operations' });
    assert.ok(out.text.length <= MILES_MAX, `${n} notes: ${out.text.length}`);
    assert.equal(out.shortened, true);
  }
});

test("issues: only those sessions', open ones first, by type", () => {
  const issue = (id, x) => ({ id, kind: 'issue', state: 'open', source_iteration_id: 's', created_at: id, ...x });
  const items = [
    issue('1-solved', { state: 'solved', priority: 1 }), issue('2-low', { priority: 3 }), issue('3-idea', { issue_type: 'idea', priority: 1 }),
    issue('4-plain'), issue('5-hidden', { source_iteration_id: 'private' }), issue('6-archived', { archived: true }),
    { id: '7', kind: 'rock', source_iteration_id: 's' }
  ];
  assert.deepEqual(sessionIssues(items, { sessionIds: ['s'] }).map((i) => i.id), ['3-idea', '2-low', '4-plain', '1-solved']);
  assert.deepEqual(sessionIssues(items, { sessionIds: ['s'], type: 'blocker' }).map((i) => i.id), ['2-low', '4-plain', '1-solved']);
});

test('an issue from a note keeps the team session as its source', () => {
  const short = issueFromNote({ note: note('s', 't1', 'mood', 'Worried about hiring'), session: { id: 's' } }, themes);
  assert.equal(short.source_iteration_id, 's');
  assert.equal(short.theme_id, 't1');
  assert.equal(short.level, 'org');
  assert.equal(short.title, 'Worried about hiring');
  assert.equal(short.body, '');
  const long = issueFromNote({ note: note('s', 'old', 'mood', `${'x'.repeat(200)}\nand more`), session: { id: 's' } }, themes);
  assert.equal(long.theme_id, null);
  assert.equal(long.title.length, 120);
  assert.ok(long.body.endsWith('and more'));
});

test('a note from a session not everyone can open is not copied into an issue', () => {
  const rhythms = [{ id: 'all', visibility: 'org' }, { id: 'unset' }, { id: 'theirs', visibility: 'attendees_only' }, { id: 'admins', visibility: 'private' }];
  const from = (session) => issueFromNote({ note: note('s', 't1', 'mood', 'Sam may leave\nKeep it close'), session: { id: 's', ...session } }, themes, rhythms);
  for (const session of [{}, { rhythm_id: 'all' }, { rhythm_id: 'unset' }]) {
    assert.equal(openToEveryone(session, rhythms), true);
    assert.equal(from(session).title, 'Sam may leave');
  }
  // Private, about a private rhythm, or a rhythm that can't be found.
  for (const session of [{ rhythm_id: 'theirs' }, { rhythm_id: 'admins' }, { rhythm_id: 'gone' }, { rhythm_id: 'all', about_rhythm_id: 'theirs' }]) {
    assert.equal(openToEveryone(session, rhythms), false);
    const got = from(session);
    assert.deepEqual([got.title, got.body, got.theme_id, got.source_iteration_id], ['', '', 't1', 's']);
  }
  assert.equal(openToEveryone({ rhythm_id: 'all' }, undefined), false);
});

test('a note box takes in what others save without losing what is typed', () => {
  const clean = { text: 'a', base: 'a', sending: null };
  assert.deepEqual(noteIncoming(clean, 'b'), { text: 'b', base: 'b', sending: null });
  const dirty = { text: 'mine', base: 'a', sending: null };
  assert.deepEqual(noteIncoming(dirty, 'theirs'), dirty);   // base stays, so the save is refused and both are shown
  assert.equal(noteIncoming(dirty, 'mine').base, 'mine');
  assert.equal(noteIncoming({ text: 'mine and more', base: 'a', sending: 'mine' }, 'mine').base, 'mine');
  assert.equal(keepBoth('theirs\n', ' mine'), 'theirs\nmine');
});

test('an older copy of a note never replaces a newer one', () => {
  const row = (body, updated_at) => ({ theme_id: 't1', question: 'mood', body, updated_at });
  let all = mergeNotes({}, [row('new', '2026-12-24T10:00:02Z')]);
  all = mergeNotes(all, [row('old', '2026-12-24T10:00:01Z')]);
  assert.equal(all[noteKey('t1', 'mood')].body, 'new');
});
