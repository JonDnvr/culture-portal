// R11.30: "Write how to practice each behavior". Approval is saved, drafts are kept for editors only, and the step
// never blocks Launch. The database cases need PGlite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { replay, applyFile } from './db-chain.mjs';
import { passedSteps, nextStep, tipFor } from '../supabase/functions/_shared/trialTips.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');
const NAME = '2027-02-21-r11.30d-howto.sql';
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
  .then((m) => m.PGlite, () => null);
const skip = PGlite ? false : 'PGlite is not installed';

test('the step comes after the review, never blocks Launch, and passes nothing over', () => {
  const run = { done: true, how: 'run' };
  const no = { done: false, how: null };
  const steps = { gather: no, refine: no, review: run, howto: no, launch: run, practice: no };
  assert.deepEqual(passedSteps(steps), ['gather', 'refine', 'howto']);
  assert.deepEqual(passedSteps({ ...steps, review: no, launch: no, howto: { done: true, how: null } }), [], 'old practice content passes nothing over');
  const f = { role: 'champion', real: true, surveyed: true, published: 3, input: true, settled: true, howto: { total: 3, approved: 1 }, launch_held: false, launch: false, dismissed: {}, left: 20 };
  assert.equal(nextStep(f), 'howto');
  assert.match(tipFor(f).text, /1 of 3 approved/);
  assert.equal(nextStep({ ...f, howto: { total: 3, approved: 3 } }), 'launch');
  assert.equal(nextStep({ ...f, launch: true }), 'practice', 'launched without it: passed over');
});

const all = async (db, sql, args) => (await db.query(sql, args)).rows;
const val = async (db, sql, args) => Object.values((await all(db, sql, args))[0] ?? { v: null })[0];
async function as(db, user, fn) {
  await db.query(`select set_config('test.uid', $1, false)`, [user]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}
const q = (db, user, sql, args) => as(db, user, () => all(db, sql, args));
const call = async (db, user, fn, ...args) => (await q(db, user, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) v`, args))[0].v;

async function makeOrg(db, slug) {
  const org = await val(db, `insert into organizations (slug, name, plan, paid_through, billing_cycle)
    values ($1, $1, 'unlimited', portal_today() + 30, 'yearly') returning id`, [slug]);
  const who = async (role) => {
    const id = await val(db, 'insert into auth.users (email) values ($1) returning id', [`${role}@${slug}.test`]);
    await db.query('insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3, $4, $5)', [org, id, role, role, `${role}@${slug}.test`]);
    return id;
  };
  const champion = await who('champion');
  const member = await who('member');
  await db.query(`insert into org_billing (org_id, bundle) values ($1, 'complete') on conflict (org_id) do update set bundle = 'complete'`, [org]);
  await db.query('select rollout_row($1)', [org]);
  await db.query(`update rollouts set not_offered = '{}' where org_id = $1`, [org]);
  return { org, champion, member };
}
const behavior = (db, org, n, extra = {}) => val(db, `insert into behaviors (org_id, number, title, description, hard_rule, is_draft, is_example)
  values ($1, $2, $3, 'Do it.', $4, $5, $6) returning id`, [org, n, `B${n}`, extra.rule ?? null, !!extra.draft, !!extra.example]);

test('approval is a saved fact, drafts stay with editors, and the step counts final behaviors', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < '2027-02-21');
  const { org, champion, member } = await makeOrg(db, 'howto');
  const old = await behavior(db, org, 1, { rule: 'Say it.' });
  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));
  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));
  assert.ok(await val(db, 'select practice_approved_at from behaviors where id = $1', [old]), 'what had a rule counts as approved');
  const b = await behavior(db, org, 2);
  const draft = await behavior(db, org, 3, { draft: true });
  await behavior(db, org, 4, { example: true });

  const count = async () => (await call(db, champion, 'culture_program', org)).steps.howto;
  assert.deepEqual([(await count()).total, (await count()).approved, (await count()).done], [2, 1, false]);

  const parts = { values: { quick_tip: 'Ask first.' }, suggested: {}, sources: [] };
  await call(db, champion, 'save_practice_draft', b, JSON.stringify(parts));
  assert.deepEqual((await call(db, champion, 'practice_state', org))[b].draft, parts);
  const seen = (await call(db, member, 'practice_state', org))[b];
  assert.deepEqual([seen.draft, seen.can], [null, false]);
  await assert.rejects(q(db, member, 'select * from practice_drafts'), /permission denied/);
  for (const [fn, args] of [['save_practice_draft', [b, '{}']], ['approve_practice', [b, '{"quick_tip":"x"}']], ['reopen_practice', [b]]]) {
    await assert.rejects(call(db, member, fn, ...args), /can.t write/);
  }
  assert.equal(await val(db, 'select quick_tip from behaviors where id = $1', [b]), null, 'a draft changes nothing');

  await assert.rejects(call(db, champion, 'approve_practice', b, '{"quick_tip":" ","coaching_tips":[]}'), /Write something/);
  await assert.rejects(call(db, champion, 'approve_practice', draft, '{"quick_tip":"x"}'), /wording first/);
  await call(db, champion, 'approve_practice', b, JSON.stringify({ quick_tip: 'Ask first.', coaching_tips: ['One', ' ', 'Two'] }));
  const row = (await all(db, 'select quick_tip, coaching_tips, practice_approved_by from behaviors where id = $1', [b]))[0];
  assert.deepEqual(row, { quick_tip: 'Ask first.', coaching_tips: ['One', 'Two'], practice_approved_by: champion });
  assert.equal(await val(db, 'select count(*)::int from practice_drafts'), 0);
  assert.deepEqual((await all(db, 'select field from behavior_edits where behavior_id = $1 order by field', [b])).map((x) => x.field), ['coaching_tips', 'quick_tip']);
  assert.equal((await count()).done, true);
  await call(db, champion, 'reopen_practice', b);
  assert.equal((await count()).done, false);
});

test('the Refine placement of the old ritual is removed only where untouched', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < '2027-02-21');
  const a = await makeOrg(db, 'plain');
  const z = await makeOrg(db, 'changed');
  for (const o of [a, z]) {
    await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner) values ($1, 'Behavior of the Week', true, 'Weekly', 'Everyone')`, [o.org]);
    await call(db, o.champion, 'seed_system', o.org, 'culture_refine');
  }
  const placed = (org) => val(db, `select count(*)::int from ritual_systems x join rituals r on r.id = x.ritual_id join system_categories s on s.id = x.system_category_id
    where r.library_key = 'dyc_practice' and s.org_id = $1 and s.seeded_from = 'culture_refine'`, [org]);
  assert.deepEqual([await placed(a.org), await placed(z.org)], [1, 1]);
  await db.query(`select set_config('cp.seeding', 'on', false)`);
  await db.query(`update rituals set practice = 'Our own words.' where org_id = $1 and library_key = 'dyc_practice'`, [z.org]);
  await db.query(`select set_config('cp.seeding', '', false)`);
  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));
  assert.deepEqual([await placed(a.org), await placed(z.org)], [0, 1]);
  const fresh = await makeOrg(db, 'fresh');
  await call(db, fresh.champion, 'seed_system', fresh.org, 'culture_refine');
  assert.equal(await placed(fresh.org), 0);
});

async function screen() {
  const out = await esbuild.build({
    stdin: {
      contents: `export * from './src/components/PracticeScreen.jsx'; export * from './src/lib/practiceDraft.js'; export { default as Screen } from './src/components/PracticeScreen.jsx';
        export { default as React } from 'react'; export { renderToStaticMarkup } from 'react-dom/server';`,
      resolveDir: repo, loader: 'js'
    },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'stand-ins',
      setup(b) {
        b.onResolve({ filter: /(^|\/)(api|supabase)\.js$/ }, () => ({ path: 'server', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'module.exports = {};' }));
      }
    }]
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', out.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

test('the screen lists every behavior with where it stands', async () => {
  const m = await screen();
  const b = (n, extra) => ({ id: `b${n}`, number: n, title: `Title ${n}`, description: 'Do it.', coaching_tips: [], teaching_points: [], questions: [], ...extra });
  const ctx = {
    term: { one: 'behavior', many: 'behaviors' }, org: { id: 'o' }, canEdit: true, canLead: true, people: [], userId: 'u',
    behaviors: [b(1), b(2, { hard_rule: 'x' })], draftBehaviors: [b(3, { is_draft: true })]
  };
  const state = { b1: { can: true }, b2: { can: true, approved_at: '2027-01-01T12:00:00Z', approved_by: 'Sam' } };
  const html = m.renderToStaticMarkup(m.React.createElement(m.Screen, { ctx, initial: state, onClose() {} }));
  assert.match(html, /1 of 2 approved/);
  assert.match(html, /Title 1<\/span><span class="meta">Not started/);
  assert.match(html, /Title 2<\/span><span class="meta">Approved/);
  assert.match(html, /3\. Title 3 <span[^>]*>Not published<\/span><\/span><span class="meta">Not started/);
  assert.match(html, /Try this[\s\S]*Coaching tips, one per line[\s\S]*Approve/);
  const card = { parts: [{ field: 'quick_tip', proposed: 'New' }, { field: 'hard_rule', proposed: 'Other' }, { field: 'coaching_tips', list: true, proposed: ['a', 'b'] }] };
  const filled = m.fromCard(b(1, { hard_rule: 'Mine', coaching_tips: ['a'] }), card);
  assert.deepEqual([filled.values.quick_tip, filled.values.hard_rule, filled.values.coaching_tips, filled.suggested], ['New', 'Mine', 'a\nb', { hard_rule: 'Other' }]);
});

test('only final behaviors start approved; Approve all takes what is written, as written, with one history line each', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f < '2027-02-21');
  const { org, champion, member } = await makeOrg(db, 'asis');
  const draft = await behavior(db, org, 1, { rule: 'Say it.', draft: true });
  const example = await behavior(db, org, 2, { rule: 'Say it.', example: true });
  await applyFile(db, join(repo, 'supabase', 'migrations', NAME));
  await applyFile(db, join(repo, 'supabase', 'migrations', '2027-02-22-r11.30e-owner.sql'));
  const approved = async (id) => !!(await val(db, 'select practice_approved_at from behaviors where id = $1', [id]));
  assert.deepEqual([await approved(draft), await approved(example)], [false, false]);

  await db.query('update behaviors set is_draft = false where id = $1', [draft]);
  await db.query('update behaviors set is_example = false where id = $1', [example]);
  const empty = await behavior(db, org, 3);
  const steps = async () => (await call(db, champion, 'culture_program', org)).steps.howto;
  assert.deepEqual([(await steps()).total, (await steps()).approved, (await steps()).to_check, (await steps()).done], [3, 0, 2, false]);

  assert.equal(await call(db, member, 'approve_practice_as_written', org), 0, 'a member may edit none of them');
  assert.equal(await call(db, champion, 'approve_practice_as_written', org), 2);
  assert.deepEqual([await approved(draft), await approved(example), await approved(empty)], [true, true, false]);
  assert.equal(await val(db, 'select hard_rule from behaviors where id = $1', [draft]), 'Say it.');
  const history = async (id) => (await call(db, champion, 'get_record', 'behavior', id)).history.filter((h) => /practice|rule|tip|question|point/.test(h.field)).map((h) => h.field);
  assert.deepEqual(await history(draft), ['practice_approved']);
});

test('one change shows once in History, however it was made', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const { org, champion } = await makeOrg(db, 'once');
  const history = async (id) => (await call(db, champion, 'get_record', 'behavior', id)).history.map((h) => h.field).filter((f) => f !== 'created').sort();
  const approvedHere = await behavior(db, org, 1);
  await call(db, champion, 'approve_practice', approvedHere, { quick_tip: 'Ask first.', hard_rule: 'Say it.' });
  assert.deepEqual(await history(approvedHere), ['hard_rule', 'quick_tip'], 'approval: a line a part, nothing twice');
  // The edit form writes the row; Miles' card (savePractice) writes the row and behavior_edits.
  const form = await behavior(db, org, 2);
  await q(db, champion, `update behaviors set hard_rule = 'H' where id = $1`, [form]);
  assert.deepEqual(await history(form), ['hard_rule']);
  const card = await behavior(db, org, 3);
  await q(db, champion, `update behaviors set quick_tip = 'T' where id = $1`, [card]);
  await q(db, champion, `insert into behavior_edits (org_id, behavior_id, field, from_val, to_val, by) values ($1, $2, 'quick_tip', '', 'T', $3)`, [org, card, champion]);
  assert.deepEqual(await history(card), ['quick_tip']);
});

test('the practice screen does not show a list a second time under its box', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../src/components/${f}`, import.meta.url), 'utf8');
  assert.match(read('PracticeScreen.jsx'), /<PracticeList [^\n]*bare \/>/);
  assert.match(read('Ideas.jsx'), /!bare && items\.length > 0/);
});
