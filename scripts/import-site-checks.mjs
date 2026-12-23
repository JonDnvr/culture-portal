// Copies the website's survey export into the surveys app. Safe to run twice.
//   node scripts/import-site-checks.mjs <export.json> --dry   shows the counts and saves nothing
//   node scripts/import-site-checks.mjs <export.json>
// The export holds real addresses and answers: keep it out of the repository and delete it afterwards.
import { readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [file, flag] = process.argv.slice(2);
if (!file) throw new Error('Give the path to the export file.');
const data = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
if (data.format !== 'hlg-culture-suite' || !Array.isArray(data.records)) throw new Error('That is not a Culture Suite export.');

const tag = `$x${randomBytes(8).toString('hex')}$`;
const call = `import_site_checks(${tag}${JSON.stringify(data)}${tag}::jsonb)`;
const sql = flag === '--dry'
  ? `do $d$ declare r jsonb; begin r := ${call}; raise exception 'DRY RUN, nothing saved: %', r; end $d$;`
  : `select ${call} as imported;`;
const dir = mkdtempSync(join(tmpdir(), 'site-import-'));
const out = join(dir, 'import.sql');
writeFileSync(out, sql);
try {
  // A shell finds the CLI on Windows, where it can be a .cmd file.
  const text = execSync(`supabase db query --linked --project-ref scypggscxntpaakdjelr -f "${out}"`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  console.log(text);
} catch (e) {
  const said = `${e.stdout ?? ''}${e.stderr ?? ''}` || e.message;
  const dry = said.match(/DRY RUN, nothing saved: \{[^}]*\}/);
  console.log(dry ? dry[0].replace(/\\+"/g, '"') : said.slice(0, 2000));
  if (!dry) process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
