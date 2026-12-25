// R12.1: Activity is a section that starts open. npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// Activity.jsx as the browser gets it, without a database behind it.
const repo = fileURLToPath(new URL('..', import.meta.url));
const bundled = await build({
  stdin: { contents: "export { Activity } from './src/components/Activity.jsx';\nexport { renderToStaticMarkup } from 'react-dom/server';\nexport { createElement } from 'react';", resolveDir: repo, loader: 'js' },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', loader: { '.css': 'empty', '.webp': 'empty' },
  define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}', 'process.env.NODE_ENV': '"production"' }
});
const dir = mkdtempSync(join(repo, 'node_modules', '.test-activity-'));
const file = join(dir, 'activity.cjs');
writeFileSync(file, bundled.outputFiles[0].text);
const saved = new Map();
globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) };
globalThis.window = { addEventListener() {}, removeEventListener() {}, location: new URL('http://localhost/') };
const { default: m } = await import(pathToFileURL(file).href);
rmSync(dir, { recursive: true, force: true });

const ctx = { org: { id: 'o1' }, people: [], behaviors: [], userId: 'u1', term: { one: 'behavior' } };
const rec = { kind: 'story', id: 's1', comments: [], history: [], proposals: [] };
const draw = () => m.renderToStaticMarkup(m.createElement(m.Activity, { ctx, rec, reload: () => {} }));

test('Activity starts open, with the expand/close arrow', () => {
  saved.clear();
  const html = draw();
  assert.match(html, /<section class="fold threadactivity" id="activity-s1">/);
  assert.match(html, /<h3><button[^>]*class="foldbtn" aria-expanded="true"/);
  assert.match(html, /<textarea/);
  assert.match(html, />Newest first</);
});

test('closed, it draws no filters, comment box or feed', () => {
  saved.set('cp.sec2.activity', '0');
  const html = draw();
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /<textarea|Newest first|threadfeed/);
});
