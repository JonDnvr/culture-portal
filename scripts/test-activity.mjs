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
  stdin: { contents: "export { Activity } from './src/components/Activity.jsx';\nexport { foldsBelongTo } from './src/components/Section.jsx';\nexport { renderToStaticMarkup } from 'react-dom/server';\nexport { createElement } from 'react';", resolveDir: repo, loader: 'js' },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', loader: { '.css': 'empty', '.webp': 'empty' },
  define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}', 'process.env.NODE_ENV': '"production"' }
});
const dir = mkdtempSync(join(repo, 'node_modules', '.test-activity-'));
const file = join(dir, 'activity.cjs');
writeFileSync(file, bundled.outputFiles[0].text);
// A storage whose saved keys Object.keys() lists, as the browser's does.
const storage = () => Object.defineProperties({}, {
  getItem: { value(k) { return this[k] ?? null; } },
  setItem: { value(k, v) { this[k] = String(v); }, writable: true },
  removeItem: { value(k) { delete this[k]; } }
});
const defined = (name) => { const value = storage(); Object.defineProperty(globalThis, name, { value, configurable: true }); return value; };
const kept = defined('localStorage');
const saved = defined('sessionStorage');
for (const [k, v] of [['cp.sec2.activity', '0'], ['cp.sec.how', '1'], ['cp.other', 'x']]) Object.defineProperty(kept, k, { value: v, enumerable: true, configurable: true, writable: true });
const clear = () => Object.keys(saved).forEach((k) => delete saved[k]);
globalThis.window = { addEventListener() {}, removeEventListener() {}, location: new URL('http://localhost/') };
const { default: m } = await import(pathToFileURL(file).href);
rmSync(dir, { recursive: true, force: true });

const ctx = { org: { id: 'o1' }, people: [], behaviors: [], userId: 'u1', term: { one: 'behavior' } };
const rec = { kind: 'story', id: 's1', comments: [], history: [], proposals: [] };
const draw = () => m.renderToStaticMarkup(m.createElement(m.Activity, { ctx, rec, reload: () => {} }));

test('choices saved for good are removed at load, and nothing else', () => {
  assert.deepEqual(Object.keys(kept), ['cp.other']);
});

test('Activity starts open, with the expand/close arrow', () => {
  clear();
  const html = draw();
  assert.match(html, /<section class="fold threadactivity" id="activity-s1">/);
  assert.match(html, /<h3><button[^>]*class="foldbtn" aria-expanded="true"/);
  assert.match(html, /<textarea/);
  assert.match(html, />Newest first</);
});

test('closed, it draws no filters, comment box or feed', () => {
  saved.setItem('cp.sec2.activity', '0');
  const html = draw();
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /<textarea|Newest first|threadfeed/);
});

test('choices last for one sign-in', () => {
  clear();
  m.foldsBelongTo('u1');
  saved.setItem('cp.sec2.activity', '0');
  m.foldsBelongTo('u1');   // a reload
  assert.equal(saved.getItem('cp.sec2.activity'), '0');
  m.foldsBelongTo('u2');
  assert.equal(saved.getItem('cp.sec2.activity'), null);
  saved.setItem('cp.sec2.activity', '0');
  m.foldsBelongTo(null);   // signed out
  assert.equal(saved.getItem('cp.sec2.activity'), null);
});
