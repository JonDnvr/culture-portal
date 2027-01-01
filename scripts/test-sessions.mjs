import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { replay, applyFile } from './db-chain.mjs';
import { pathToFileURL, fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const PGlite = process.env.PGLITE ? (await import(pathToFileURL(process.env.PGLITE).href)).PGlite : null;
const skip = !PGlite && 'set PGLITE to run the database tests';
const NAME = '2027-02-28-r11.30k-sessions.sql';

/* Where "meeting" may stay. */
const FILES = [
  'src/checks/questions.js', 'src/checks/leaderQuestions.js', 'src/checks/teamSurvey.js', 'src/checks/cultureQuestions.js',   // survey wording is never changed
  'supabase/functions/_shared/recommend.js',   // a list of words people type
  'src/styles.css'
];
const LINES = [
  /^\s*(\/\/|\*|\/\*|\{\/\*)/,                  // comments
  /words: \/|^\s*[^'"`]*\)\\b\/i,/,             // Miles still understands "meeting"
  /\(summary\|recap\|transcript\|meeting notes/ // and so does email-inbound
];
// Internal names: the agenda part, keys, classes, and identifiers.
const INTERNAL = [/(['"])meeting\1/g, /\bmeetings?:/g, /[.-]meetings?\b/g, /\bmeetingOf\b/g];

test('"meeting" is in nothing a person reads', () => {
  const files = execFileSync('git', ['ls-files', 'src', 'supabase/functions', 'scripts/seed.mjs', 'scripts/seed-data.json', '*.html'], { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean);
  const left = [];
  for (const f of files) {
    if (FILES.includes(f)) continue;
    readFileSync(repo + f, 'utf8').split('\n').forEach((line, i) => {
      if (LINES.some((re) => re.test(line))) return;
      const seen = INTERNAL.reduce((l, re) => l.replace(re, ''), line).replace(/\/\/ .*$/, '');
      if (/\bmeetings?\b/i.test(seen)) left.push(`${f}:${i + 1} ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(left, []);
});

test('the survey questions are exactly as they were', () => {
  for (const f of FILES.slice(0, 4)) {
    assert.equal(execFileSync('git', ['diff', '--ignore-cr-at-eol', 'bab518b', '--', f], { cwd: repo, encoding: 'utf8' }), '', f);
  }
});

test('emails and the patterns that match their footers change together', () => {
  const s = readFileSync(`${repo}supabase/functions/rhythm-emails/index.ts`, 'utf8');
  assert.match(s, /turns session emails off\.</);
  assert.doesNotMatch(s, /turns meeting emails off/);
  assert.ok((s.match(/\/You get this because\[\\s\\S\]\*\?turns session emails off\\\.\//g) ?? []).length >= 5);
});

test('seeded text is reworded, and what a person wrote stays', { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f !== NAME);
  const val = async (s, a) => Object.values((await db.query(s, a)).rows[0] ?? {})[0];
  const org = await val(`insert into organizations (name, slug) values ('O', 'o') returning id`);
  const sys = (name, from) => val(`insert into system_categories (org_id, name, seeded_from) values ($1, $2, $3) returning id`, [org, name, from]);
  const ours = await sys('Same Page Meeting', 'same_page'), theirs = await sys('Meetings', null), renamed = await sys('Monday Meeting', 'leadership_team');
  const old = await val(`select practice from ritual_library where practice ~* '\\ymeetings?\\y' limit 1`);
  const ritual = (name, practice) => val(`insert into rituals (org_id, name, applies_to_all, cadence, owner, practice) values ($1, $2, true, 'Weekly', 'Everyone', $3) returning id`, [org, name, practice]);
  const seeded = await ritual('A', old), edited = await ritual('B', `${old} And our own meeting note.`);
  for (let i = 0; i < 2; i++) await applyFile(db, `${repo}supabase/migrations/${NAME}`);
  const name = (id) => val('select name from system_categories where id = $1', [id]);
  assert.deepEqual([await name(ours), await name(theirs), await name(renamed)], ['Same Page Session', 'Meetings', 'Monday Meeting']);
  assert.doesNotMatch(await val('select practice from rituals where id = $1', [seeded]), /\bmeetings?\b/i);
  assert.match(await val('select practice from rituals where id = $1', [edited]), /our own meeting note/);
  assert.equal(await val(`select count(*)::int from ritual_library where practice ~* '\\ymeetings?\\y' or settings::text ~* '\\ymeetings?\\y'`), 0);
  assert.doesNotMatch(await val(`select pg_get_functiondef('seed_system(uuid, text)'::regprocedure)`), /(Team|Page) Meeting/);
});

test("sign-up's practice ritual is reworded only where untouched", { skip }, async () => {
  const db = await replay(PGlite, repo, (f) => f !== NAME);
  const org = (await db.query(`insert into organizations (name, slug) values ('P', 'p') returning id`)).rows[0].id;
  await db.query(`insert into rituals (org_id, name, applies_to_all, cadence, owner, description) values ($1, 'Behavior of the week practice', true, 'x', 'Whoever is leading the meeting',
    'The short session that puts the week''s behavior in front of the team. It applies to every meeting for the week that has > 3 people.')`, [org]);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
  const r = (await db.query(`select owner, description from rituals where org_id = $1 and name = 'Behavior of the week practice'`, [org])).rows[0];
  assert.doesNotMatch(r.owner + r.description, /\bmeetings?\b/i);
});
