// The self-repair after a release (src/lib/reload.js), with a stand-in page and server.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isChunkError, recover, repair } from '../src/lib/reload.js';

const AT = 'https://portal.test';
const HTML = (entry) => `<script type="module" crossorigin src="/assets/${entry}"></script>`;

/** `files`: path to body. `bad`: path to how many times HTML comes back first. */
function page({ files, bad = {}, listed = [], entry = 'index.1.js', served = entry }) {
  const seen = [];
  const store = new Map();
  let reloads = 0;
  globalThis.window = { location: { href: `${AT}/`, origin: AT, pathname: '/', reload: () => { reloads++; } } };
  globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  globalThis.document = {
    querySelector: () => ({ getAttribute: () => `/assets/${entry}` }),
    querySelectorAll: () => listed.map((p) => ({ href: AT + p }))
  };
  globalThis.performance.getEntriesByType = () => [{ name: 'https://elsewhere.test/assets/x.js' }];
  globalThis.fetch = async (url, o) => {
    const path = new URL(url, AT).pathname;
    seen.push(`${path} ${o.cache}`);
    const html = path === '/' || (bad[path] ?? 0) > 0 || !(path in files);
    if (bad[path] > 0) bad[path]--;
    const type = html ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'application/javascript';
    return { headers: { get: () => type }, text: async () => (html ? HTML(served) : files[path]) };
  };
  return { seen, reloads: () => reloads };
}
const files = { '/assets/index.1.js': '', '/assets/Top.js': 'import{a}from"./dep.js";', '/assets/dep.js': 'import"./deep.js";', '/assets/deep.js': '', '/assets/a.css': '' };
const failed = new TypeError(`Failed to fetch dynamically imported module: ${AT}/assets/Top.js`);
const quick = { wait: 1, limit: 20 };

test('chunk errors are told from others', () => {
  for (const m of [failed.message, 'Importing a module script failed.', 'Unable to preload CSS for /assets/a.css']) assert.ok(isChunkError(new Error(m)), m);
  assert.ok(!isChunkError(new Error('x is not a function')));
});

test('it fetches the failed file, what the page lists and what those import, past the cache', async () => {
  const p = page({ files, listed: ['/assets/a.css'], bad: { '/assets/deep.js': 2 } });
  assert.ok(await repair(failed, quick));
  for (const f of ['Top.js', 'a.css', 'dep.js', 'deep.js']) assert.ok(p.seen.includes(`/assets/${f} reload`), f);
  assert.equal(p.seen.filter((s) => s.startsWith('/assets/deep.js')).length, 3, 'waits out the rollout');
  assert.equal(p.seen.filter((s) => s.startsWith('/assets/Top.js')).length, 1, 'good files are not fetched again');
  assert.ok(!p.seen.some((s) => s.includes('elsewhere')));
});

test('one automatic reload per build; a file that stays missing ends without one', async () => {
  const p = page({ files });
  assert.equal(await recover(failed, quick), true);
  assert.equal(await recover(failed, quick), false, 'the same build again');
  assert.equal(p.reloads(), 1);
  assert.equal(await recover(failed, { manual: true, ...quick }), true, 'the button still works');
  assert.equal(p.reloads(), 2);

  const gone = page({ files, bad: { '/assets/dep.js': Infinity } });
  assert.equal(await recover(failed, quick), false);
  assert.equal(gone.reloads(), 0);
});

test('after another release the old files are gone, so it just reloads', async () => {
  const p = page({ files: {}, served: 'index.2.js' });
  assert.equal(await recover(failed, { wait: 1, limit: 60000 }), true);
  assert.equal(p.reloads(), 1);
});

test('a wrong copy of an asset cannot be kept for long', () => {
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  const rule = /\/assets\/\*\s+Cache-Control: (.+)/.exec(headers)[1].trim();
  assert.equal(rule, 'public, max-age=600, stale-while-revalidate=31536000');
});
