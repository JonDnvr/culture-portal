// R12.0: the ritual library, run against real SQL on PGlite. PGlite is not a
// dependency of the app, so these are skipped unless it can be loaded:
//   npm i --no-save @electric-sql/pglite
// or PGLITE=<path to its dist/index.js> npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';
import { inSlot, slotSettings, inRunWording } from '../supabase/functions/_shared/slot.js';
import { FILTER, EXECUTE_FILTERS, filterName } from '../src/lib/filters.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const R12 = '2027-01-16-r12.0-ritual-library.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

const helpers = (db) => {
  const all = async (sql, args) => (await db.query(sql, args)).rows;
  const one = async (sql, args) => (await all(sql, args))[0];
  const val = async (sql, args) => Object.values((await one(sql, args)) ?? { v: null })[0];
  return { all, one, val };
};

/** An org as signup leaves it, with whatever the seed functions of this database give it. */
async function makeOrg(db, name = 'Test Org', { seed = true } = {}) {
  const { val } = helpers(db);
  const org = await val('insert into organizations (slug, name) values ($1, $2) returning id', [name.toLowerCase().replace(/\W+/g, '-'), name]);
  const user = await val(`insert into auth.users (email) values ($1) returning id`, [`champion@${org}.test`]);
  await db.query(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'champion', 'Champion', $3)`, [org, user, `champion@${org}.test`]);
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [org]);
  if (seed) await db.query('select seed_r9_systems($1)', [org]);
  return { org, user };
}

/** A system's agenda as "name (minutes)" lines for one part. */
const agenda = async (db, org, key, part = 'meeting') => (await db.query(
  `select r.name, coalesce(rs.minutes, r.minutes) min from ritual_systems rs
     join rituals r on r.id = rs.ritual_id join system_categories s on s.id = rs.system_category_id
    where s.org_id = $1 and s.seeded_from = $2 and rs.part = $3 order by rs.position`, [org, key, part])).rows.map((x) => x.name);
const minutes = async (db, org, key) => Object.fromEntries((await db.query(
  `select r.name, coalesce(rs.minutes, r.minutes) min from ritual_systems rs
     join rituals r on r.id = rs.ritual_id join system_categories s on s.id = rs.system_category_id
    where s.org_id = $1 and s.seeded_from = $2 and rs.part = 'meeting'`, [org, key])).rows.map((x) => [x.name, x.min]));
const slot = async (db, org, key, name, part = 'meeting') => (await db.query(
  `select rs.settings from ritual_systems rs join rituals r on r.id = rs.ritual_id join system_categories s on s.id = rs.system_category_id
    where s.org_id = $1 and s.seeded_from = $2 and r.name = $3 and rs.part = $4`, [org, key, name, part])).rows[0]?.settings;

const SNAPSHOT = ['ritual_library', 'rituals', 'ritual_systems', 'system_categories', 'behaviors', 'behavior_rituals', 'record_events', 'iterations', 'rhythm_rituals', 'items'];
const snapshot = async (db) => Object.fromEntries(await Promise.all(SNAPSHOT.map(async (t) =>
  [t, (await db.query(`select to_jsonb(x)::text j from ${t} x order by 1`)).rows.map((r) => r.j)])));

const QUARTERLY = ['Recognize', 'Vision and scorecard', 'Quarterly goal review', 'Quarterly rock review', "Quarter's focus", 'Solve the top issues', 'Wrap-up'];
const ANNUAL = ['Recognize', 'Three-year context', 'Vision and scorecard', 'Theme review', 'Annual goal review', 'Annual rock review', "Quarter's focus", 'Solve the top issues', 'Wrap-up'];
// What a new organization is given since R11.24; the older migrations still make the earlier names.
const NOW = { 'Three-year context': 'Scan the three-year context', 'Vision and scorecard': 'Review the vision and scorecard', 'Theme review': 'Keep, renew, or close each theme',
  'Quarterly goal review': "Close the quarter's goals and set the next", 'Annual goal review': "Close the year's goals and set the next",
  'Quarterly rock review': "Close the quarter's rocks and set the next", 'Annual rock review': "Close the year's initiatives and set the next",
  "Quarter's focus": "Choose the quarter's one focus", Context: 'Review our direction', 'Progress, relevance and mood': 'Progress, relevance, and mood' };
const renamed = (names) => names.map((n) => NOW[n] ?? n);

test('a new organization gets the new systems and agendas', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { all, val } = helpers(db);
  const before = await val('select count(*)::int from record_events');
  const { org } = await makeOrg(db);
  assert.deepEqual((await all('select name from system_categories where org_id = $1 order by name', [org])).map((x) => x.name), [
    'Annual Strategy Refresh', 'Leadership Council', 'Leadership Team Meeting', 'Lightweight check-in', 'PACT one-to-one', 'Quarterly Strategy Refresh', 'Same Page Meeting', 'Standup', 'Team Council', 'Thinking time']);
  assert.deepEqual(await agenda(db, org, 'strategy_refresh'), renamed(QUARTERLY));
  assert.deepEqual(await agenda(db, org, 'strategy_annual'), renamed(ANNUAL));
  assert.deepEqual(await minutes(db, org, 'strategy_annual'), {
    Recognize: 30, [NOW['Three-year context']]: 40, [NOW['Vision and scorecard']]: 90, [NOW['Theme review']]: 60, [NOW['Annual goal review']]: 90, [NOW['Annual rock review']]: 90, [NOW["Quarter's focus"]]: 30, 'Solve the top issues': 120, 'Wrap-up': 15 });
  assert.deepEqual(await agenda(db, org, 'team_council'), renamed(['Context', 'Progress, relevance and mood', 'Closure']));
  assert.deepEqual(await agenda(db, org, 'team_council', 'after'), ['Closure']);
  assert.deepEqual(await agenda(db, org, 'leadership_team', 'after'), ['Wrap-up']);
  assert.deepEqual(await minutes(db, org, 'same_page'), { 'Check-in': 20, Accountability: 15, 'Key milestones': 15, Coaching: 40, 'Transparent feedback': 20, 'Issue resolution': 60, 'Wrap-up': 10 });
  assert.equal((await slot(db, org, 'same_page', 'Check-in')).talk, true);
  assert.equal((await slot(db, org, 'same_page', 'Check-in')).prompts.length, 4);
  assert.match((await slot(db, org, 'same_page', 'Coaching')).practice, /business as a whole/);
  assert.equal((await slot(db, org, 'pact', 'Transparent feedback')).prompts.length, 3);
  assert.equal((await slot(db, org, 'strategy_annual', 'Prepare for the refresh', 'before')).prompts[0], 'What went well last year');
  const names = (await all('select name from rituals where org_id = $1', [org])).map((x) => x.name);
  assert.ok(names.includes('Attendance log') && names.includes('Highlights'));
  for (const gone of ['Rewards', 'Warm-up', 'New items owned', 'Same page check-in', 'Progress check', 'Quarterly review']) assert.ok(!names.includes(gone), gone);
  assert.equal(await val('select count(*)::int from record_events') - before, 0, 'seeding writes no history');
  // Seeding again changes nothing.
  const once = await snapshot(db);
  await db.query('select seed_r9_systems($1)', [org]);
  assert.deepEqual(await snapshot(db), once);
});

/** A database as it was before R12, with an org that has made things its own. */
async function beforeR12(name = 'Older Org') {
  const db = await replay(PGlite, repo, (f) => f < R12);
  const { val } = helpers(db);
  const { org, user } = await makeOrg(db, name);
  const rit = (n) => val('select id from rituals where org_id = $1 and name = $2', [org, n]);
  const sys = (k) => val('select id from system_categories where org_id = $1 and seeded_from = $2', [org, k]);
  return { db, org, user, rit, sys };
}

test('an organization already here is carried over, its own wording kept, and nothing run is lost', { skip }, async () => {
  const { db, org, user, rit, sys } = await beforeR12();
  const { all, one, val } = helpers(db);
  await db.query(`update rituals set practice = 'Our own opener.' where id = $1`, [await rit('People first')]);
  await db.query(`update rituals set practice = 'Sit on the porch first.' where id = $1`, [await rit('Same page check-in')]);
  // Something of their own on the quarterly agenda.
  const own = await val(`insert into rituals (org_id, name, filter) values ($1, 'Customer story', 'discussion') returning id`, [org]);
  const strategy = await sys('strategy_refresh');
  await db.query(`insert into ritual_systems (ritual_id, system_category_id, part, position) values ($1, $2, 'meeting', 8)`, [own, strategy]);
  // Runs: one Rewards on its own, a strategy session with its quarterly review, an answer, comments and a rhythm.
  const rewards = await rit('Rewards'), warm = await rit('Warm-up'), review = await rit('Quarterly review'), owned = await rit('New items owned');
  await db.query(`insert into iterations (org_id, ritual_id, recorded_by) values ($1, $2, $3)`, [org, rewards, user]);
  const blocks = JSON.stringify([{ ritual_id: warm, min: 30 }, { ritual_id: review, min: 60, seconds: 100 }]);
  const session = await val(`insert into iterations (org_id, system_category_id, recorded_by, live_blocks, current_block) values ($1, $2, $3, $4, $5) returning id`,
    [org, strategy, user, blocks, review]);
  await db.query(`insert into iterations (org_id, ritual_id, parent_id, recorded_by) values ($1, $2, $3, $4)`, [org, review, session, user]);
  await db.query(`insert into session_answers (iteration_id, ritual_id, user_id, answer) values ($1, $2, $3, 'We did well.')`, [session, review, user]);
  await db.query(`insert into record_comments (org_id, kind, record_id, user_id, body) values ($1, 'ritual', $2, $3, 'Keep this one.')`, [org, rewards, user]);
  const behavior = await val(`insert into behaviors (org_id, number, title, description) values ($1, 1, 'Listen', 'Listen first.') returning id`, [org]);
  await db.query('insert into behavior_rituals (behavior_id, ritual_id) values ($1, $2)', [behavior, warm]);
  const leadership = await sys('leadership_team');
  const rhythm = await val(`insert into rhythms (org_id, system_category_id, name) values ($1, $2, 'Weekly') returning id`, [org, leadership]);
  await db.query(`insert into rhythm_rituals (rhythm_id, ritual_id, part, lead_user_id) values ($1, $2, 'after', $3)`, [rhythm, owned, user]);
  const runs = await val('select count(*)::int from iterations');

  await applyFile(db, `${repo}/supabase/migrations/${R12}`);

  assert.equal(await val('select count(*)::int from iterations'), runs, 'every run is still here');
  assert.equal(await val('select practice from rituals where id = $1', [await rit('People first')]), 'Our own opener.');
  assert.match(await val('select practice from rituals where id = $1', [await rit('Coaching')]), /^Ask before telling to uncover/);
  assert.equal((await slot(db, org, 'same_page', 'Check-in')).practice, 'Sit on the porch first.');
  assert.match((await slot(db, org, 'same_page', 'Coaching')).practice, /business as a whole/);
  for (const gone of [rewards, warm, review, owned]) assert.equal(await val('select count(*)::int from rituals where id = $1', [gone]), 0);
  const recognize = await rit('Recognize'), rocks = await rit('Quarterly rock review');
  assert.equal(await val('select count(*)::int from iterations where ritual_id = $1', [recognize]), 1);
  assert.equal(await val('select count(*)::int from iterations where ritual_id = $1 and parent_id = $2', [rocks, session]), 1);
  assert.equal(await val('select ritual_id from session_answers where iteration_id = $1', [session]), rocks);
  assert.equal(await val('select current_block from iterations where id = $1', [session]), rocks);
  assert.deepEqual((await val('select live_blocks from iterations where id = $1', [session])).map((b) => b.ritual_id), [recognize, rocks]);
  assert.equal(await val(`select record_id from record_comments where kind = 'ritual'`), recognize);
  assert.equal(await val('select ritual_id from behavior_rituals where behavior_id = $1', [behavior]), recognize);
  const lead = await one(`select r.name, x.lead_user_id from rhythm_rituals x join rituals r on r.id = x.ritual_id where x.rhythm_id = $1 and x.part = 'after'`, [rhythm]);
  assert.deepEqual(lead, { name: 'Wrap-up', lead_user_id: user });

  assert.equal(await val('select name from system_categories where id = $1', [strategy]), 'Quarterly Strategy Refresh');
  assert.deepEqual(await agenda(db, org, 'strategy_refresh'), [...QUARTERLY.slice(0, -1), 'Customer story', 'Wrap-up']);
  assert.deepEqual(await agenda(db, org, 'strategy_refresh', 'before'), ['Session invite', 'RSVP', 'Pre-work']);
  assert.deepEqual(await agenda(db, org, 'strategy_annual'), ANNUAL.filter((n) => n !== 'Three-year context'));
  assert.deepEqual(await agenda(db, org, 'team_council'), ['Context', 'Progress, relevance and mood', 'Closure']);
  assert.deepEqual(await agenda(db, org, 'team_council', 'after'), ['Closure']);
  assert.deepEqual(await agenda(db, org, 'pact', 'after'), ['Wrap-up']);
  assert.equal(await val(`select count(*)::int from ritual_systems rs join rituals r on r.id = rs.ritual_id where r.filter = 'items_owned'`), 0);
  assert.equal(await val(`select r.settings ->> 'from_councils' from rituals r where r.id = $1`, [await rit('1–2 topics')]), 'true');
  assert.equal(await val(`select r.settings ->> 'items' from rituals r where r.id = $1`, [await rit('Coaching')]), 'same_people');
  // The history says who did it: the portal, not a person.
  const events = await all(`select distinct via, by from record_events where kind in ('ritual', 'system')`);
  assert.deepEqual(events, [{ via: 'migration', by: null }]);

  // Running it again changes nothing.
  const once = await snapshot(db);
  await applyFile(db, `${repo}/supabase/migrations/${R12}`);
  assert.deepEqual(await snapshot(db), once);
});

test('merge_ritual keeps every run, answer and agenda row, and every line of text', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { all, one, val } = helpers(db);
  const { org, user } = await makeOrg(db);
  const make = (name, practice) => val(`insert into rituals (org_id, name, filter, practice) values ($1, $2, 'discussion', $3) returning id`, [org, name, practice]);
  const from = await make('Old', 'Old words.'), to = await make('New', 'New words.');
  const sys = await val(`insert into system_categories (org_id, name) values ($1, 'Mine') returning id`, [org]);
  for (const [r, part, settings] of [[from, 'before', {}], [from, 'meeting', { prompts: ['B?'] }], [to, 'meeting', { prompts: ['A?'] }]]) {
    await db.query('insert into ritual_systems (ritual_id, system_category_id, part, settings) values ($1, $2, $3, $4)', [r, sys, part, JSON.stringify(settings)]);
  }
  const session = await val(`insert into iterations (org_id, system_category_id, recorded_by) values ($1, $2, $3) returning id`, [org, sys, user]);
  for (const r of [from, to]) {
    await db.query(`insert into iterations (org_id, ritual_id, parent_id, recorded_by) values ($1, $2, $3, $4)`, [org, r, session, user]);
    await db.query(`insert into session_answers (iteration_id, ritual_id, user_id, answer) values ($1, $2, $3, $4)`, [session, r, user, r === from ? 'old answer' : 'new answer']);
  }
  await db.query('select merge_ritual($1, $2)', [from, to]);
  assert.equal(await val('select count(*)::int from iterations where ritual_id = $1', [to]), 2);
  assert.deepEqual(await one('select count(*)::int n, min(answer) a from session_answers where ritual_id = $1', [to]), { n: 1, a: 'new answer\n\nold answer' });
  const slots = await all('select part, settings from ritual_systems where ritual_id = $1 order by part', [to]);
  assert.deepEqual(slots.map((x) => x.part), ['before', 'meeting']);
  assert.equal(slots[0].settings.practice, 'Old words.');
  assert.equal(slots[1].settings.practice, 'New words.\n\nOld words.');
  assert.deepEqual(slots[1].settings.prompts, ['A?', 'B?']);
  assert.equal(await val(`select from_val from record_events where kind = 'ritual' and record_id = $1 and field = 'merged'`, [to]) ?? null, 'Old words.', 'the merged-away text stays in the history');
});

test('Mountain Vistage: its two rituals become coaching tips, and a missing behavior stops the migration', { skip }, async () => {
  const older = async (title) => {
    const { db, org } = await beforeR12('Mountain Vistage');
    for (const [n, t] of [[2, 'Guard and respect time'], [13, title]]) {
      await db.query(`insert into behaviors (org_id, number, title, description, coaching_tips) values ($1, $2, $3, 'x', '{Already here.}')`, [org, n, t]);
    }
    await db.query(`insert into rituals (org_id, name, filter, practice) values ($1, 'Full day, protected', 'discussion', 'x'), ($1, 'Ask for help, don''t wait until struggling', 'discussion', 'x')`, [org]);
    return { db, org };
  };
  const wrong = await older('Something else');
  await assert.rejects(applyFile(wrong.db, `${repo}/supabase/migrations/${R12}`), /was not found/);
  await wrong.db.exec('rollback').catch(() => {});

  const { db, org } = await older('Speak your truth');
  const { all, val } = helpers(db);
  await applyFile(db, `${repo}/supabase/migrations/${R12}`);
  const b = await all('select number, coaching_tips, teaching_points from behaviors where org_id = $1 order by number', [org]);
  assert.equal(b[0].coaching_tips.length, 3);
  assert.equal(b[0].coaching_tips[0], 'Already here.');
  assert.equal(b[1].coaching_tips.length, 2);
  assert.equal(b[1].teaching_points.length, 1);
  assert.equal(await val(`select count(*)::int from rituals where org_id = $1 and name in ('Full day, protected', 'Ask for help, don''t wait until struggling')`, [org]), 0);
});

test('rituals and systems keep a history, and only signed-in people can seed', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { all, val } = helpers(db);
  // On a plan with everything before the systems are seeded: without one, packages are view only and these writes are refused.
  const { org, user } = await makeOrg(db, 'Test Org', { seed: false });
  await db.query(`update organizations set plan = 'unlimited', paid_through = portal_today() + 30, billing_cycle = 'yearly' where id = $1`, [org]);
  await db.query(`insert into org_billing (org_id, bundle) values ($1, 'complete') on conflict (org_id) do update set bundle = 'complete'`, [org]);
  await db.query('select seed_r9_systems($1)', [org]);
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  const ritual = await val(`select id from rituals where org_id = $1 and name = 'Coaching'`, [org]);
  const sys = await val(`select id from system_categories where org_id = $1 and seeded_from = 'leadership_team'`, [org]);
  const old = await val('select practice from rituals where id = $1', [ritual]);
  await db.query(`update rituals set practice = 'Shorter.' where id = $1`, [ritual]);
  await db.query(`insert into ritual_systems (ritual_id, system_category_id, part, position) values ($1, $2, 'meeting', 9)`, [ritual, sys]);
  const behavior = await val(`insert into behaviors (org_id, number, title, description) values ($1, 1, 'Listen', 'x') returning id`, [org]);
  await db.query('insert into behavior_rituals (behavior_id, ritual_id) values ($1, $2)', [behavior, ritual]);
  const line = (kind, id) => all('select field, from_val, to_val from record_events where kind = $1 and record_id = $2 order by field', [kind, id]);
  assert.deepEqual(await line('ritual', ritual), [{ field: 'behavior_added', from_val: null, to_val: 'Listen' }, { field: 'practice', from_val: old, to_val: null }]);
  assert.deepEqual(await line('system', sys), [{ field: 'agenda_added', from_val: 'meeting', to_val: 'Coaching' }]);
  // Taking it straight back off leaves no line; deleting the ritual says it left its agendas.
  await db.query('delete from ritual_systems where ritual_id = $1 and system_category_id = $2', [ritual, sys]);
  assert.deepEqual(await line('system', sys), []);
  const pact = await val(`select id from system_categories where org_id = $1 and seeded_from = 'pact'`, [org]);
  await db.query('delete from rituals where id = $1', [ritual]);
  assert.deepEqual(await line('system', pact), [{ field: 'agenda_removed', from_val: 'meeting', to_val: 'Coaching' }]);
  // An organization can still be deleted.
  await db.query(`select set_config('test.uid', '', false)`);
  await db.query(`delete from organizations where id = $1`, [org]);
  for (const [fn, who, can] of [['seed_system(uuid, text)', 'anon', false], ['seed_system(uuid, text)', 'authenticated', true],
    ['merge_ritual(uuid, uuid, text[])', 'authenticated', false], ['seed_ritual(uuid, text, text)', 'authenticated', false], ['decide_async_ritual(uuid)', 'anon', false]]) {
    assert.equal(await val('select has_function_privilege($1, $2, $3)', [who, fn, 'execute']), can, `${who} ${fn}`);
  }
});

test("a system's own questions and wording win over the ritual's", () => {
  const ritual = { id: 'r1', filter: 'check_in', practice: 'Say how you are.', settings: { prompts: ['Yesterday'], limit: 3 } };
  assert.equal(inSlot(ritual, {}), ritual);
  const own = inSlot(ritual, { prompts: ['Relevance'], practice: 'State of the business.' });
  assert.deepEqual(own.settings, { prompts: ['Relevance'], limit: 3 });
  assert.equal(own.practice, 'State of the business.');
  assert.equal(own.filter, 'check_in');
  // Talked through: the questions as a guide, not boxes.
  const talk = inSlot({ ...ritual, custom_filter_id: 'c1' }, { talk: true });
  assert.deepEqual([talk.filter, talk.custom_filter_id, talk.settings.prompts], ['discussion', null, ['Yesterday']]);
  const rows = [{ ritual_id: 'r1', part: 'before', settings: { practice: 'before' } }, { ritual_id: 'r1', part: 'meeting', settings: { practice: 'meeting' } }];
  assert.equal(slotSettings(rows, 'r1').practice, 'meeting');
  assert.equal(slotSettings(rows, 'r1', 'before').practice, 'before');
  assert.equal(slotSettings(rows, 'r2'), null);
});

test("a run takes the wording of its block's system, its own, or its rhythm's", async () => {
  const slots = [['s1', 'from s1'], ['s2', 'from s2']].map(([system_category_id, practice]) => ({ system_category_id, ritual_id: 'r1', part: 'meeting', settings: { practice } }));
  const db = { from: (table) => ({ select: () => ({
    in: async (column, ids) => ({ data: slots.filter((x) => ids.includes(x.system_category_id)) }),
    eq: () => ({ maybeSingle: async () => ({ data: { system_category_id: 's2' } }) })
  }) }) };
  const rituals = [{ id: 'r1', practice: 'its own' }];
  const said = async (it) => (await inRunWording(db, it, rituals))[0].practice;
  assert.equal(await said({ system_category_id: 's1' }), 'from s1');
  assert.equal(await said({ system_category_id: 's1', live_blocks: [{ ritual_id: 'r1', system_id: 's2' }] }), 'from s2');
  assert.equal(await said({ rhythm_id: 'h' }), 'from s2');
  assert.equal(await said({}), 'its own');
});

test("a slot's questions win over an org filter's, and a talked check-in keeps the filter's", async () => {
  const ritual = { id: 'r1', filter: 'check_in', custom_filter_id: 'c1', settings: {} };
  const filter = { prompts: ['Filter question'] };
  // As filterOf and the emails merge them: the filter's settings under the ritual's.
  const asked = (slot) => { const r = inSlot(ritual, slot, filter); return { ...(r.custom_filter_id ? filter : {}), ...r.settings }.prompts; };
  assert.deepEqual(asked({ prompts: ['Slot question'] }), ['Slot question']);
  assert.deepEqual(asked({ practice: 'Only wording.' }), ['Filter question']);
  assert.deepEqual(asked({ talk: true }), ['Filter question']);
  assert.deepEqual(asked({ talk: true, prompts: ['Slot question'] }), ['Slot question']);
  const rows = { ritual_systems: [{ system_category_id: 's1', ritual_id: 'r1', part: 'meeting', settings: { talk: true } }], ritual_filters: [{ id: 'c1', settings: filter }] };
  const db = { from: (table) => ({ select: () => ({ in: async () => ({ data: rows[table] }) }) }) };
  assert.deepEqual((await inRunWording(db, { system_category_id: 's1' }, [ritual]))[0].settings.prompts, ['Filter question']);
});

test('the retired filter still reads, and only the reviews that need Execute ask for it', () => {
  assert.equal(filterName('items_owned', null), 'New items owned');
  assert.equal(FILTER.items_owned.retired, true);
  assert.equal(filterName('quarter_review', null), 'Rock review');
  for (const k of ['quarter_review', 'theme_review']) assert.ok(EXECUTE_FILTERS.has(k), k);
  for (const k of ['goal_review', 'council_pulse', 'context_review', 'attendance']) assert.ok(FILTER[k] && !EXECUTE_FILTERS.has(k), k);
});
