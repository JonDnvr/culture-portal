import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { replay, applyFile } from './db-chain.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const NAME = '2027-03-04-r11.34.sql';
const PGLITE = process.env.PGLITE;
const skip = PGLITE ? false : 'set PGLITE to the pglite dist/index.js to run the database tests';

test('the migration applies on everything before it, twice', { skip }, async () => {
  const { PGlite } = await import(pathToFileURL(PGLITE).href);
  const db = await replay(PGlite, repo);
  await applyFile(db, `${repo}supabase/migrations/${NAME}`);
  await db.close();
});
