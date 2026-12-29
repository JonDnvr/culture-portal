// R11.20: the Team Culture Check that joins the six Cs with PACT, beside the original team check, which must not
// change. The database tests need PGlite, like test-packages.mjs:
//   PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { QS as ORIGINAL, qIndex as originalIndex } from '../src/checks/questions.js';
import { TEAM_SURVEY } from '../src/checks/teamSurvey.js';
import { QS, CS, HEART_BLOCKS, qIndex } from '../src/checks/cultureQuestions.js';
import { CULTURE_SURVEY, score, aggregate } from '../src/checks/cultureSurvey.js';
import { matrixSVG } from '../src/checks/matrix.js';
import { radarSVG } from '../src/checks/radar.js';
import { cultureRadar } from '../src/checks/cultureRadar.js';
import { CS as LEADER_CS, CS_GROUP } from '../src/checks/leaderQuestions.js';
import { CHECK_PAGES } from '../src/lib/checkPages.js';
import { SIX } from '../src/checks/six.js';
import { beforeOf, lowestCs, ritualsFor, PACT_RITUALS } from '../src/lib/teamChecks.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-02-02-r11.20-culture-check.sql';
const SIX_ORDER = ['Character', 'Connection', 'Craft', 'Cause', 'Change', 'Cheer'];   // the board's order
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';
const source = (f) => readFileSync(join(repo, f), 'utf8');
const pinned = JSON.parse(source('scripts/fixtures/team-check-pinned.json'));

/* ---------------------------------------------------------- the original */

test('the original team check scores and sums up as it did before this survey was added', () => {
  const plain = (x) => JSON.parse(JSON.stringify(x));
  pinned.sets.forEach((answers, i) => {
    const r = TEAM_SURVEY.score(answers);
    assert.deepEqual(plain(r), pinned.one[i].r);
    assert.deepEqual(plain(TEAM_SURVEY.summary(r)), pinned.one[i].s);
  });
  const agg = TEAM_SURVEY.aggregate([5, 6, 7].map((i) => ({ r: TEAM_SURVEY.score(pinned.sets[i]) })));
  assert.deepEqual(plain(agg), pinned.team.r);
  assert.deepEqual(plain(TEAM_SURVEY.withTeamNote(TEAM_SURVEY.summary(agg), agg, { spread: ['Energy', 'Trust'] })), pinned.team.s);
});

test('the original matrix is drawn as before; the new one names its Cs', () => {
  const draw = (labels) => matrixSVG(TEAM_SURVEY.QUAD, String, [], { heart: 3, head: 4 }, 'Mercenary', false, null, null, labels);
  assert.match(draw(), /aria-label="PACT matrix: Heart \(Connecting, Belonging, Coaching Care\) horizontal, Head \(Coaching Challenge, Accountability, Transparency\) vertical"/);
  assert.match(draw(), /HEART: PEOPLE-FIRST · CARE →<\/text>/);
  assert.match(draw(), /HEAD: CHALLENGE · ACCOUNTABILITY<\/text>/);
  const mine = draw(CULTURE_SURVEY.matrixLabels);
  assert.match(mine, /Heart \(Character, Connection, Cheer\) horizontal, Head \(Cause, Craft, Change\) vertical/);
  assert.doesNotMatch(mine, /PACT|PEOPLE-FIRST/);
  for (const name of ['Elite', 'Soulful', 'Mercenary', 'Decline', 'Stalled']) assert.ok(mine.includes(`>${name}</text>`), name);
});

/* ------------------------------------------------------------- the survey */

test('24 questions: 12 Heart and 12 Head, four for each C, and P 9, A 4, C 6, T 5', () => {
  assert.equal(QS.length, 24);
  assert.equal(new Set(QS.map((q) => q.code)).size, 24);
  assert.equal(QS.filter((q) => HEART_BLOCKS.includes(q.blk)).length, 12);
  assert.ok(QS.slice(0, 12).every((q) => HEART_BLOCKS.includes(q.blk)));
  assert.deepEqual(CS.map((c) => c.name), ['Character', 'Connection', 'Cheer', 'Cause', 'Craft', 'Change']);
  for (const c of CS) assert.equal(QS.filter((q) => q.c === c.key).length, 4, c.name);
  const by = (k) => QS.filter((q) => q.pact === k).length;
  assert.deepEqual([by('p'), by('a'), by('c'), by('t')], [9, 4, 6, 5]);
  assert.deepEqual(QS.map((q) => q.code), ['P8', 'P6', 'OWN', 'C3', 'P1', 'P3', 'SAFE', 'C4', 'P4', 'JOY', 'P7', 'C1',
    'A1', 'A2', 'A3', 'SIGHT', 'C7', 'T3', 'T1', 'SKILL', 'A4', 'T2', 'TRY', 'C5']);
  assert.ok(!QS.some((q) => q.code === 'C6'));
  assert.deepEqual(QS[qIndex('SKILL')], { code: 'SKILL', blk: 'chal', title: 'Building capability', t: 'How we build each other\'s skills:', a1: 'We learn as situations come up.',
    a3: 'Through periodic training and formal reviews.', a5: 'Through deliberate learning, coaching, and work chosen to stretch us.', c: 'craft', pact: 'c' });
});

test('kept questions carry the original wording; only learning and improving has a new 5', () => {
  for (const q of QS.filter((x) => originalIndex(x.code) >= 0)) {
    const o = ORIGINAL[originalIndex(q.code)];
    assert.deepEqual([q.title, q.t, q.a1, q.a3], [o.title, o.t, o.a1, o.a3], q.code);
    assert.equal(q.blk, o.blk, q.code);
    if (q.code !== 'T3') assert.equal(q.a5, o.a5, q.code);
  }
  assert.equal(QS[qIndex('T3')].a5, 'We review wins and misses without blame, and change how we work because of it.');
  assert.match(ORIGINAL[originalIndex('T3')].a5, /anyone can propose/);
});

test('scoring: Heart and Head are 12 answers each, the lowest areas are the two lowest Cs', () => {
  const answers = QS.map((q) => (q.c === 'craft' ? 1 : q.c === 'cheer' ? 2 : HEART_BLOCKS.includes(q.blk) ? 5 : 4));
  const r = score(answers);
  assert.deepEqual([r.heart, r.head, r.cheer, r.craft, r.character], [4, 3, 2, 1, 5]);
  assert.equal(r.quadrant, 'Soulful');
  assert.equal(r.focus, 'Execute');
  assert.deepEqual(r.lowest, [{ k: 'craft', v: 1 }, { k: 'cheer', v: 2 }]);
  const s = CULTURE_SURVEY.summary(r);
  assert.match(s.pact_analysis, /Craft at 1\.0 and Cheer at 2\.0/);
  assert.equal(score(Array(24).fill(5)).quadrant, 'Elite');
  assert.equal(score(Array(24).fill(3)).zone, 'Stalled');
  const team = aggregate([{ r }, { r: score(Array(24).fill(3)) }, { r }]);
  assert.equal(team.n, 3);
  assert.equal(team.points.length, 3);
});

test('nothing the new survey says before its results mentions PACT, and its texts name no old score', () => {
  assert.doesNotMatch(`${CULTURE_SURVEY.sub} ${CULTURE_SURVEY.lede}`, /PACT/);
  assert.doesNotMatch(JSON.stringify([CULTURE_SURVEY.FOCUS, CULTURE_SURVEY.ADVICE]), /PACT|People-First/);
  assert.deepEqual(Object.keys(CULTURE_SURVEY.ADVICE).sort(), CS.map((c) => c.key).sort());
  for (const c of CS) assert.ok(CULTURE_SURVEY.ADVICE[c.key].startsWith(c.ask), c.name);
});

test('the new check is the front door, and the original stays listed last', () => {
  assert.equal(CHECK_PAGES[0].kind, 'culture');
  assert.equal(CHECK_PAGES[0].run, '/checks?check=culture');
  const original = CHECK_PAGES.at(-1);
  assert.deepEqual([original.kind, original.title, original.href], ['team', 'Team Culture Check (original)', '/checks?check=team']);
  assert.match(source('team-culture.html'), /href="\/checks\?check=culture&amp;start=1"/);
  assert.doesNotMatch(source('team-culture.html'), /href="\/checks"/);
});

test('in the portal: the two lowest Cs, rituals for the lowest of the four, and a change only against its own kind', () => {
  const result = { kind: 'culture', character: 4, connection: 2, cheer: 3, cause: 4, craft: 2.5, change: 4, p: 4, a: 2, c: 3, t: 3 };
  assert.deepEqual(lowestCs(result).map((c) => c.name), ['Connection', 'Craft']);
  assert.deepEqual(lowestCs({ heart: 3 }), []);
  const rituals = [{ id: 1, seeded_from: 'todos' }, { id: 2, seeded_from: 'accountability' }, { id: 3, seeded_from: 'scorecard_review', archived: true }];
  assert.deepEqual(ritualsFor(result, rituals), { name: 'Accountability', rituals: [rituals[1], rituals[0]] });
  assert.equal(ritualsFor({ heart: 3 }, rituals), null);
  // Every ritual named is one the library has.
  const sql = ['2027-01-16-r12.0-ritual-library.sql', '2027-01-22-r11.11.1-one-to-one-rituals.sql'].map((f) => source(`supabase/migrations/${f}`)).join();
  for (const key of Object.values(PACT_RITUALS).flat()) assert.ok(sql.includes(`('${key}',`), key);
  const rows = [{ team: 1, result: { kind: 'culture' } }, { team: 1, result: {} }, { team: 1, result: { kind: 'culture', n: 3 } }];
  assert.equal(beforeOf(rows, 0), rows[2]);
});

test('the summary reads Heart and Head together, whichever side of 3.5 each is on', () => {
  const said = (heart, head) => CULTURE_SURVEY.summary({ ...score(Array(24).fill(3)), heart, head }).opening.split('out of 5. ')[1];
  const cases = [
    [3.7, 3.5, 'Heart and head are both strong, so the work is to protect and compound that.'],
    [3.7, 3.4, 'Heart is strong and Head is just short of it, so the work is follow-through.'],
    [3.7, 3.3, 'Heart is strong and Head is just short of it, so the work is follow-through.'],
    [3.4, 3.7, 'Head is strong and Heart is just short of it, so the work is the foundation under the results.'],
    [3.2, 3.0, 'Neither heart nor head is yet strong, so the opportunity is to build both together.'],
    [4.0, 3.0, 'Heart is ahead of Head: people care, and the discipline to turn that into results is the gap.'],
    [3.0, 4.0, 'Head is ahead of Heart: results are being delivered, but the foundation under them is thin.'],
    [4.5, 3.6, 'Both are strong, with Heart ahead.'],
    [3.6, 4.5, 'Both are strong, with Head ahead.']
  ];
  for (const [heart, head, want] of cases) assert.equal(said(heart, head), want, `${heart} ${head}`);
});

test('the current survey’s results name questions by title, never by code', () => {
  const screens = source('src/checks/team.js');
  assert.match(screens, /culture\?'':' \(A1\)'/);
  assert.match(screens, /culture\?'':' \(A4\)'/);
  assert.match(screens, /var kept=culture\?QS\[a4i\]\.title:'A4'/);
});

test('the original summary also says which side of 3.5 each score is on', () => {
  const said = (heart, head) => TEAM_SURVEY.summary({ ...TEAM_SURVEY.score(Array(24).fill(3)), heart, head }).opening.split('out of 5. ')[1];
  assert.equal(said(3.7, 3.4), 'Heart is strong and Head is just short of it, so the work is follow-through.');
  assert.equal(said(3.7, 3.3), 'Heart is strong and Head is just short of it, so the work is follow-through.');
  assert.equal(said(3.4, 3.7), 'Head is strong and Heart is just short of it, so the work is the foundation under the results.');
  assert.equal(said(3.7, 3.5), 'Heart and head are both strong, so the work is to protect and compound that.');
  assert.equal(said(4.5, 3.6), 'Both are strong, with Heart ahead.');
  assert.equal(said(3.6, 4.5), 'Both are strong, with Head ahead.');
  assert.equal(said(4, 2), 'The heart is ahead of the head: people care, and the discipline to turn that into results is the gap.');
  assert.equal(said(2, 4), 'The head is ahead of the heart: results are being delivered, but the foundation under them is thin.');
  assert.equal(said(3.2, 3), 'Neither heart nor head is yet strong, so the opportunity is to build both together.');
});

/* ----------------------------------------------------------- the database */

const all = async (db, sql, args) => (await db.query(sql, args)).rows;
const val = async (db, sql, args) => Object.values((await all(db, sql, args))[0] ?? { v: null })[0];
/** Runs signed in as a user, under RLS. */
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const call = (db, user, fn, ...args) => as(db, user, () => val(db, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args));
const account = (db, name) => val(db, 'insert into auth.users (email) values ($1) returning id', [`${name}@x.test`]);
async function organization(db, name, members = []) {
  const org = await val(db, 'insert into organizations (slug, name) values ($1, $1) returning id', [name]);
  for (const [user, role] of members) {
    await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3::member_role, $3::text, $3::text || $4)', [org, user, role, `.${name}@x.test`]);
  }
  return org;
}
const create = (db, owner, code, kind, base = null, team = null) => call(db, owner, 'check_create', 'Our survey', code, base, team, kind);
const submit = (db, code, answers) => db.query('select check_submit($1, $2)', [code, answers]);
const fill = (n) => Array.from({ length: 3 }, (_, p) => QS.map((_, i) => 1 + ((i * 7 + p * 3 + n) % 5)));

test('the database takes culture surveys and results, keeps the old codes, and may be run twice', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const owner = await account(db, 'owner');
  await call(db, owner, 'check_create', 'Before', 'old-team', null, null, 'team');
  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));
  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));

  assert.equal((await call(db, owner, 'check_info', 'old-team')).kind, 'team');
  for (let i = 0; i < 3; i++) await submit(db, 'old-team', Array(24).fill(4));
  const full = await call(db, owner, 'check_full', 'old-team');
  assert.equal(full.answers.length, 3);

  await create(db, owner, 'new-one', 'culture', Array(24).fill(3));
  assert.equal((await call(db, owner, 'check_info', 'new-one')).kind, 'culture');
  await call(db, owner, 'check_lead_answers', 'new-one', Array(24).fill(5));
  await assert.rejects(submit(db, 'new-one', Array(23).fill(3)), /every question/);
  await as(db, owner, () => db.query(`insert into check_results (kind, answers) values ('culture', $1)`, [Array(24).fill(3)]));
  assert.equal((await call(db, owner, 'my_checks', 'culture')).length, 1);
  assert.equal((await call(db, owner, 'my_checks', 'team')).length, 1);
  await db.query('select campaign_completed($1)', ['culture']);
  assert.equal(await val(db, `select count(*)::int from campaign_events where check_kind = 'culture'`), 1);
});

test('the database’s scores equal the page’s for the same answers, and the original’s are as they were', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const owner = await account(db, 'owner');
  for (const n of [0, 1, 2, 3, 4]) {
    const code = `same-${n}`;
    await create(db, owner, code, 'culture');
    const sets = fill(n);
    for (const a of sets) await submit(db, code, a);
    const got = await val(db, 'select check_combined(id) from check_surveys where code = $1', [code]);
    const want = aggregate(sets.map((a) => ({ r: score(a) })));
    assert.equal(got.kind, 'culture');
    for (const k of ['heart', 'head', 'p', 'a', 'c', 't', ...CS.map((c) => c.key)]) assert.equal(Number(got[k]), want[k], `${code} ${k}`);
    assert.equal(got.items.length, 24);
  }
  await create(db, owner, 'first-kind', 'team');
  for (const a of fill(0)) await submit(db, 'first-kind', a);
  const old = await val(db, 'select check_combined(id) from check_surveys where code = $1', ['first-kind']);
  assert.equal(old.kind, undefined);
  assert.equal(old.character, undefined);
  assert.equal(old.items.length, 24);
  // Earlier averages come from surveys of the same kind only.
  await db.query(`update check_surveys set created_at = now() - interval '1 day' where code <> 'same-4'`);
  assert.equal((await call(db, owner, 'check_full', 'same-4')).earlier.length, 4);
});

test('a culture survey is shared, carried and claimed like a team survey, and counts in the trial guide', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const owner = await account(db, 'owner');
  await create(db, owner, 'mine-1', 'culture');
  for (const a of fill(1)) await submit(db, 'mine-1', a);
  await call(db, owner, 'check_carry', 'mine-1');
  const org = await organization(db, 'fresh', [[owner, 'champion']]);
  assert.equal(await call(db, owner, 'check_claim', org), 1);
  const shown = await call(db, owner, 'team_checks', org);
  assert.equal(shown[0].result.kind, 'culture');
  const team = shown[0].team;
  await call(db, owner, 'check_share', 'mine-1', null);
  assert.equal((await call(db, owner, 'team_checks', org)).length, 0);
  await call(db, owner, 'check_share', 'mine-1', team);
  await create(db, owner, 'direct-1', 'culture', null, team);
  assert.equal((await call(db, owner, 'team_checks', org)).length, 2);
  await db.query(`update organizations set plan = 'unlimited', trial_ends_at = portal_today() + 29, trial_used = true where id = $1`, [org]);
  await db.query('insert into rollouts (org_id, trial_path) values ($1, true) on conflict (org_id) do update set trial_path = true', [org]);
  assert.equal((await call(db, owner, 'trial_state', org)).guide.check, true);
  // A leader check is still never shared.
  await create(db, owner, 'lead-1', 'inspire', Array(18).fill(3));
  await assert.rejects(call(db, owner, 'check_share', 'lead-1', team), /stays private/);
  // Carrying one is for its invited people only (R11.23); the claim leaves it where it is.
  await call(db, owner, 'check_carry', 'lead-1');
  await call(db, owner, 'check_claim', org);
  assert.equal(await val(db, `select org_id from check_surveys where code = 'lead-1'`), null);
  for (const f of ['check_carry(text)', 'check_claim(uuid)', 'check_share(text, uuid)', 'team_checks(uuid)', 'check_combined(uuid)']) {
    assert.equal(await val(db, `select has_function_privilege('anon', '${f}', 'execute')`), false, f);
  }
  assert.equal(await val(db, `select has_function_privilege('authenticated', 'check_combined(uuid)', 'execute')`), false);
});

test('the culture board asks the six questions of six.js, and only unedited copies change', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  // What R11.20 gave. R11.24 asks Cheer a new way (test-front-pages.mjs has that change).
  const asked = SIX_ORDER.map((name) => ({ name, question: name === 'Cheer' ? 'What brings us joy?' : SIX.find((c) => c.name === name).ask }));
  const slot = async () => val(db, `select board_slot('culture_refine', 'bs_gaps') -> 'areas'`);
  const old = await slot();
  const edited = old.map((a, i) => (i === 0 ? { ...a, question: 'Our own words?' } : a));
  const org = await organization(db, 'held');
  const system = await val(db, `insert into system_categories (org_id, name, seeded_from) values ($1, 'Refine', 'culture_refine') returning id`, [org]);
  const agenda = async (areas) => {
    const ritual = await val(db, `insert into rituals (org_id, name, filter, settings) values ($1, $2, 'workshop_board', $3) returning id`, [org, `r${Math.random()}`, { step: 'cover', areas }]);
    await db.query(`insert into ritual_systems (ritual_id, system_category_id, part, position, settings) values ($1, $2, 'meeting', 0, $3)`, [ritual, system, { areas }]);
    return ritual;
  };
  const plain = await agenda(old);
  const mine = await agenda(edited);
  const board = (areas, status) => val(db, 'insert into boards (org_id, areas, status) values ($1, $2, $3) returning id', [org, JSON.stringify(areas), status]);
  const open = await board(old, 'open');
  const closed = await board(old, 'closed');
  const changed = await board(edited, 'open');

  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));
  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));
  assert.deepEqual(await slot(), asked);
  assert.equal(await val(db, `select has_function_privilege('authenticated', 'board_slot(text, text)', 'execute')`), false);
  for (const [table, key] of [['rituals', 'id'], ['ritual_systems', 'ritual_id']]) {
    const areas = (id) => val(db, `select settings -> 'areas' from ${table} where ${key} = $1`, [id]);
    assert.deepEqual(await areas(plain), asked, table);
    assert.deepEqual(await areas(mine), edited, table);
  }
  const on = (id) => val(db, 'select areas from boards where id = $1', [id]);
  assert.deepEqual(await on(open), asked);
  assert.deepEqual(await on(closed), old);
  assert.deepEqual(await on(changed), edited);
});

test('new organizations show the 6C tags; existing ones are not changed', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < NAME);
  const old = await organization(db, 'old');
  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));
  const tags = (id) => val(db, 'select show_categories from organizations where id = $1', [id]);
  assert.equal(await tags(old), false);
  assert.equal(await tags(await organization(db, 'fresh')), true);
});

/* ------------------------------------------------------------- the graphs */

test('the spider graph draws the six Cs in order, Heart then Head, as one shape or two', () => {
  const mine = score(QS.map((q, i) => 1 + (i % 5)));
  const team = score(Array(24).fill(4));
  const one = cultureRadar([{ label: 'You', of: mine, color: '#A1742C' }], String);
  const names = [...one.html.matchAll(/font-size="14" font-weight="800" fill="(#\w+)">(\w+)</g)];
  assert.deepEqual(names.map((m) => m[2]), ['Character', 'Connection', 'Cheer', 'Cause', 'Craft', 'Change']);
  assert.deepEqual(names.map((m) => m[1]), ['#3A7242', '#3A7242', '#3A7242', '#175A87', '#175A87', '#175A87']);
  assert.equal(one.html.match(/stroke-width="2.2"/g).length, 1);
  assert.doesNotMatch(one.html, /stroke-dasharray|CENTERED|radar-legend/);
  assert.equal(one.note, 'A dent in the shape is a C to work on.');
  for (const c of CS) assert.ok(one.html.includes(`${c.name} ${mine[c.key].toFixed(1)}`), c.name);

  const two = cultureRadar([{ label: 'My result', of: mine, color: '#1B3A5C' }, { label: 'Latest average (3)', of: team, color: '#A1742C' }], String);
  assert.equal(two.html.match(/stroke-width="2.2"/g).length, 2);
  assert.equal(two.html.match(/stroke-width="2.2"[^>]*stroke-dasharray/g).length, 1);
  assert.match(two.html, /aria-label="[^"]*My result: Character [\d.]+,[^"]*Latest average \(3\): Character 4\.0,[^"]*Change 4\.0\."/);
  assert.match(two.html, /<tspan fill="#1B3A5C">[\d.]+<\/tspan> \/ <tspan fill="#A1742C">4\.0<\/tspan>/);
  assert.match(two.html, /dashed #A1742C[^>]*><\/i>Latest average \(3\)/);
  assert.match(two.note, /^Where the two shapes differ most/);
});

test('the leadership check’s spider graph is drawn exactly as before the drawing was shared', () => {
  const axes = LEADER_CS.map((c) => ({ name: c.name, color: CS_GROUP[c.grp].color }));
  for (const k of JSON.parse(source('scripts/fixtures/leader-radar.json'))) {
    assert.equal(radarSVG(axes, k.series, { center: k.center, showFirst: k.showFirst }), k.svg);
  }
});

test('every Heart by Head graph shows the Stalled zone', () => {
  const draw = (on) => matrixSVG(TEAM_SURVEY.QUAD, String, [], { heart: 3, head: 3 }, 'Decline', on);
  for (const svg of [draw(true), draw(false), matrixSVG(TEAM_SURVEY.QUAD, String, [], null, 'Elite', false, null, null, CULTURE_SURVEY.matrixLabels)]) {
    assert.match(svg, /stroke-dasharray="4,3"\/>/);
    assert.match(svg, />Stalled<\/text>/);
    assert.match(svg, />Losing people<\/text>/);
    assert.match(svg, />and results<\/text>/);
  }
  assert.notEqual(draw(true), draw(false));
  // On the results only: the owner asked for none on the landing page.
  assert.doesNotMatch(source('team-culture.html'), /Stalled/i);
});
