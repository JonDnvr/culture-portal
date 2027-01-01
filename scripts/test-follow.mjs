import test from 'node:test';
import assert from 'node:assert/strict';
import { replay } from './db-chain.mjs';
import { updateLine, updatesTitle, updateOpen } from '../supabase/functions/_shared/behaviorUpdates.js';
import { pathToFileURL, fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const PGlite = process.env.PGLITE ? (await import(pathToFileURL(process.env.PGLITE).href)).PGlite : null;
const skip = !PGlite && 'set PGLITE to run the database tests';

test('a line says what changed, on which behavior, and where to go', () => {
  const l = { part: 'coaching_tips', number: 4, title: 'Ask about the whole person', quote: 'Start with their weekend', behavior_id: 'b', source_id: 'b' };
  assert.equal(updateLine(l), 'New coaching tip on 4. Ask about the whole person: “Start with their weekend”');
  assert.equal(updatesTitle([l], 'Habits'), updateLine(l));
  assert.equal(updatesTitle([l, l, l], 'Habits'), '3 updates on habits you follow');
  assert.equal(updateOpen(l), 'behavior:b:practice:coaching_tips');
  assert.equal(updateOpen({ part: 'story', source_id: 's' }), 'story:s');
});

test('after Launch everyone follows, unfollow stays, and one notice a day carries the changes', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const q = (s, a) => db.query(s, a);
  const val = async (s, a) => Object.values((await q(s, a)).rows[0] ?? {})[0];
  const as = (u) => q(`select set_config('test.uid', $1, false)`, [u ?? '']);
  const org = await val(`insert into organizations (name, slug, plan, paid_through, billing_cycle) values ('O', 'o', 'unlimited', portal_today() + 30, 'yearly') returning id`);
  const person = async (n, role = 'member') => {
    const id = await val(`insert into auth.users (email) values ($1) returning id`, [`${n}@example.test`]);
    await q(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, $3, $4, $5)`, [org, id, role, n, `${n}@example.test`]);
    return id;
  };
  const champ = await person('champ', 'champion'), ann = await person('ann'), bo = await person('bo');
  const behavior = async (n, draft = false) => val(`insert into behaviors (org_id, number, title, description, is_draft) values ($1, $2, $3, 'D', $4) returning id`, [org, n, `B${n}`, draft]);
  const one = await behavior(1), draft = await behavior(2, true);
  const followers = async (b) => (await q(`select user_id from record_follows where kind = 'behavior' and record_id = $1`, [b])).rows.map((r) => r.user_id).sort();
  assert.deepEqual(await followers(one), []);
  await q(`insert into culture_steps (org_id, round, step, how) values ($1, 1, 'launch', 'document')`, [org]);
  assert.deepEqual(await followers(one), [champ, ann, bo].sort());
  assert.deepEqual(await followers(draft), []);

  await as(bo);
  await q(`select set_follow('behavior', $1, false)`, [one]);
  await as(null);
  const cy = await person('cy');
  assert.deepEqual(await followers(one), [champ, ann, cy].sort());
  await q('update behaviors set is_draft = false where id = $1', [draft]);
  assert.equal((await followers(draft)).length, 4);
  await q(`insert into culture_steps (org_id, round, step, how) values ($1, 2, 'launch', 'document')`, [org]);
  assert.ok(!(await followers(one)).includes(bo), 'a second Launch does not bring an unfollow back');

  const inbox = async (u) => { await as(u); const x = await val('select inbox($1)', [org]); await as(null); return x; };
  await as(champ);
  await q(`update behaviors set coaching_tips = array['Start <b>with</b> their weekend'] where id = $1`, [one]);
  await q(`update behaviors set coaching_tips = array['Start with their weekend, and then ask a second question about it so that they know you were listening closely'] where id = $1`, [one]);
  await q(`update behaviors set quick_tip = 'Q', hard_rule = 'H' where id = $1`, [draft]);
  const story = await val(`insert into stories (org_id, behavior_id, body, author_id, author_name, is_draft) values ($1, $2, 'A story', $3, 'champ', true) returning id`, [org, one, champ]);
  await as(null);
  let box = await inbox(ann);
  assert.equal(box.unread, 1);
  const note = box.items.find((i) => i.kind === 'behaviors');
  assert.deepEqual(note.lines.map((l) => l.part).sort(), ['coaching_tips', 'practice'], 'one line a part, and a draft story is not an update');
  assert.ok(note.lines.find((l) => l.part === 'coaching_tips').quote.length <= 80);
  assert.equal((await inbox(champ)).items.filter((i) => i.kind === 'behaviors').length, 0, 'never about your own doing');
  assert.equal((await inbox(bo)).items.find((i) => i.kind === 'behaviors').lines.length, 1, 'only what is still followed');

  await as(champ);
  await q('update stories set is_draft = false where id = $1', [story]);
  await as(null);
  assert.equal((await inbox(ann)).items.find((i) => i.kind === 'behaviors').lines.length, 3);
  assert.equal(await val(`select count(*)::int from notifications where user_id = $1 and kind = 'behaviors'`, [ann]), 1);
  await q('update stories set archived = true where id = $1', [story]);
  await q('update behaviors set archived = true where id = $1', [draft]);
  assert.equal((await inbox(ann)).items.find((i) => i.kind === 'behaviors').lines.length, 1);
  await q('update behaviors set archived = true where id = $1', [one]);
  box = await inbox(ann);
  assert.equal(box.unread, 0);
  assert.equal(box.items.filter((i) => i.kind === 'behaviors').length, 0, 'nothing left to read, no notice');
});

test('an organization that launched before the release is not made to follow', { skip }, async () => {
  const NAME = '2027-02-25-r11.30h-follow.sql';
  const db = await replay(PGlite, repo, (f) => f !== NAME);
  const val = async (s, a) => Object.values((await db.query(s, a)).rows[0] ?? {})[0];
  const org = await val(`insert into organizations (name, slug, plan, paid_through, billing_cycle) values ('O', 'o', 'unlimited', portal_today() + 30, 'yearly') returning id`);
  const u = await val(`insert into auth.users (email) values ('a@example.test') returning id`);
  await db.query(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'member', 'a', 'a@example.test')`, [org, u]);
  await db.query(`insert into behaviors (org_id, number, title, description) values ($1, 1, 'B', 'D')`, [org]);
  await db.query(`insert into culture_steps (org_id, round, step, how) values ($1, 1, 'launch', 'document')`, [org]);
  const { applyFile } = await import('./db-chain.mjs');
  const sql = fileURLToPath(new URL(`../supabase/migrations/${NAME}`, import.meta.url));
  await applyFile(db, sql);
  await applyFile(db, sql);
  assert.equal(await val(`select count(*)::int from record_follows where kind = 'behavior'`), 0);
});

test('what was written before someone followed is not news to them', { skip }, async () => {
  const db = await replay(PGlite, repo);
  const val = async (s, a) => Object.values((await db.query(s, a)).rows[0] ?? {})[0];
  const org = await val(`insert into organizations (name, slug, plan, paid_through, billing_cycle) values ('O', 'o', 'unlimited', portal_today() + 30, 'yearly') returning id`);
  const u = await val(`insert into auth.users (email) values ('a@example.test') returning id`);
  await db.query(`insert into memberships (org_id, user_id, role, display_name, email) values ($1, $2, 'member', 'a', 'a@example.test')`, [org, u]);
  const b = await val(`insert into behaviors (org_id, number, title, description) values ($1, 1, 'B', 'D') returning id`, [org]);
  await db.query(`update behaviors set quick_tip = 'Q', hard_rule = 'H' where id = $1`, [b]);
  await db.query(`insert into culture_steps (org_id, round, step, how) values ($1, 1, 'launch', 'document')`, [org]);
  await db.query(`update behaviors set coaching_tips = array['New'] where id = $1`, [b]);
  await db.query(`select set_config('test.uid', $1, false)`, [u]);
  const lines = (await val('select inbox($1)', [org])).items.find((i) => i.kind === 'behaviors').lines;
  assert.deepEqual(lines.map((l) => l.part), ['coaching_tips']);
});
