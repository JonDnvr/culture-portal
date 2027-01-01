import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from './db-chain.mjs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { readForShare, SENDABLE } from '../supabase/functions/_shared/shareRecord.js';
import { socialFor } from '../src/lib/socialKinds.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const PGlite = process.env.PGLITE ? (await import(pathToFileURL(process.env.PGLITE).href)).PGlite : null;

/** Just enough of the client: one table read by its id, and the two calls it makes. */
const client = (tables) => ({
  from: (t) => {
    let rows = tables[t] ?? [];
    const q = {
      select: () => q, eq: (k, v) => { rows = rows.filter((r) => r[k] === v); return q; }, in: (k, v) => { rows = rows.filter((r) => v.includes(r[k])); return q; },
      maybeSingle: async () => ({ data: rows[0] ?? null }), then: (f) => f({ data: rows })
    };
    return q;
  },
  rpc: async (fn, a) => ({ data: fn === 'member_name' ? 'Ann' : a.p_system === 'solo' })
});

const world = client({
  organizations: [{ id: 'o', name: 'O', item_labels: { issue: ['Snag'] }, behavior_label: 'Habit' }],
  teams: [{ id: 't', private: false }, { id: 'p', private: true }],
  items: [
    { id: 'team', org_id: 'o', kind: 'issue', level: 'team', team_id: 't', title: 'T', owner_id: 'u', due_on: '2027-01-05', state: 'open', behavior_ids: ['b'] },
    { id: 'mine', org_id: 'o', kind: 'issue', level: 'private', title: 'M' },
    { id: 'pair', org_id: 'o', kind: 'issue', level: 'person', title: 'P' },
    { id: 'closed', org_id: 'o', kind: 'issue', level: 'team', team_id: 'p', title: 'C' },
    { id: 'draft', org_id: 'o', kind: 'issue', level: 'org', is_draft: true, title: 'D' }],
  behaviors: [{ id: 'b', org_id: 'o', number: 4, title: 'Ask' }],
  rhythms: [{ id: 'few', org_id: 'o', name: 'Few', visibility: 'private', audience: 'people' }, { id: 'all', org_id: 'o', name: 'All', visibility: 'org', audience: 'org' }],
  iterations: [{ id: 'r', org_id: 'o', rhythm_id: 'few' }, { id: 's', org_id: 'o', system_category_id: 'solo' }, { id: 'a', org_id: 'o', about_item_id: 'mine' }]
});

test('what is emailed carries the title, the words of the organization, and the key facts', async () => {
  const x = await readForShare(world, 'item', 'team');
  assert.equal(x.label, 'Snag');
  assert.equal(x.teamId, 't');
  assert.deepEqual(x.facts, [['Owner', 'Ann'], ['Due', 'January 5, 2027'], ['Status', 'Open']]);
  assert.deepEqual(x.behaviors, ['4. Ask']);
  assert.equal((await readForShare(world, 'behavior', 'b')).label, 'Habit');
  assert.equal((await readForShare(world, 'rhythm', 'all')).blocked, false);
});

test('drafts and what only some can see are linked, never emailed; what can’t be read is not found', async () => {
  for (const [kind, id] of [['item', 'mine'], ['item', 'pair'], ['item', 'closed'], ['item', 'draft'], ['rhythm', 'few'], ['iteration', 'r'], ['iteration', 's'], ['iteration', 'a']]) {
    assert.equal((await readForShare(world, kind, id)).blocked, true, `${kind} ${id}`);
  }
  assert.equal(await readForShare(world, 'item', 'gone'), null);
  assert.equal(await readForShare(world, 'invoice', 'b'), null);
});

test('every kind with Send can be sent, and the function reads the new ones with the sender’s sign-in only', () => {
  for (const kind of ['item', 'theme', 'measure', 'behavior', 'value', 'ritual', 'system', 'rhythm', 'iteration', 'story', 'recognition', 'award']) {
    assert.ok(socialFor(kind).actions.includes('send') && SENDABLE.includes(kind), kind);
  }
  const fn = readFileSync(`${repo}supabase/functions/share-story/index.ts`, 'utf8');
  assert.match(fn, /readForShare\(asUser, kind, id\)/);
  assert.doesNotMatch(fn, /readForShare\(s(vc|ervice)/);
});

test('the log takes every kind that can be sent', { skip: !PGlite && 'set PGLITE to run the database tests' }, async () => {
  const db = await replay(PGlite, repo);
  const org = (await db.query(`insert into organizations (name, slug) values ('O', 'o') returning id`)).rows[0].id;
  for (const kind of SENDABLE) await db.query(`insert into record_emails (org_id, kind, record_id, recipients) values ($1, $2, gen_random_uuid(), 1)`, [org, kind]);
});
