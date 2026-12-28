// The repair in a real browser, against a server that does what the live one did:
// HTML, status 200, kept as immutable, under a chunk's name. npm run test:reload
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import puppeteer from 'puppeteer-core';

const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
if (!chrome) { console.error('No Chrome found; set CHROME_PATH'); process.exit(1); }

const assets = readdirSync('dist/assets');
const chunk = (name) => {
  const file = assets.find((f) => f.startsWith(`${name}-`) && f.endsWith('.js'));
  // A renamed chunk would otherwise break nothing and test nothing.
  if (!file) throw new Error(`no built chunk is called "${name}": update this test's list`);
  return file;
};
const TYPES = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html' };
const OLD = 'public, max-age=31536000, immutable';
let bad = {};
let asked = {};
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const name = path.replace('/assets/', '');
  const asset = path.startsWith('/assets/') && assets.includes(name);
  if (asset) asked[name] = (asked[name] ?? 0) + 1;
  if (asset && !(bad[name] > 0)) {
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': OLD, 'x-content-type-options': 'nosniff' });
    return res.end(readFileSync(join('dist/assets', name)));
  }
  if (asset) bad[name]--;
  const file = path === '/checks' ? 'dist/checks.html' : 'dist/index.html';
  res.writeHead(200, { 'content-type': 'text/html', 'cache-control': path.startsWith('/assets/') ? OLD : 'max-age=0, must-revalidate', 'x-content-type-options': 'nosniff' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const at = `http://localhost:${server.address().port}`;
// Nothing leaves this machine: the build points at the live database.
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (page) => page.evaluate(() => document.body.innerText).catch(() => '');
async function until(page, ok, label, ms = 45000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (ok(await text(page))) return;
  throw new Error(`${label}: still showing "${(await text(page)).slice(0, 200)}"`);
}
async function open(path, broken, before) {
  bad = { ...broken };
  asked = {};
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  let loads = 0;
  const seen = new Set();
  page.on('load', () => { loads++; });
  if (before) await page.evaluateOnNewDocument(before);
  await page.exposeFunction('noted', (t) => seen.add(t));
  await page.evaluateOnNewDocument(() => setInterval(() => { if (document.body?.innerText.includes('Updating the portal')) window.noted('updating'); }, 100));
  await page.goto(`${at}${path}`);
  return { page, seen, loads: () => loads, close: () => context.close() };
}

const PAGES = {
  portal: { path: '/', works: (t) => /password/i.test(t) && !/Something broke/.test(t), broke: /Something broke/ },
  checks: { path: '/checks', works: (t) => t.length > 200 && !/Loading…|didn’t load|Updating/.test(t), broke: /didn’t load/ }
};
const CASES = [
  ['portal, a top chunk', PAGES.portal, 'SignIn'],
  ['portal, a static import of a chunk', PAGES.portal, 'hlg-logo'],
  ['/checks, a top chunk', PAGES.checks, 'team'],
  ['/checks, a static import of a chunk', PAGES.checks, 'invite']
];
let failed = 0;
const run = async (label, fn) => {
  try { await fn(); console.log(`ok   ${label}`); } catch (e) { failed++; console.log(`FAIL ${label}: ${e.message}`); }
};

for (const [label, kind, name] of CASES) {
  await run(`${label}: comes right by itself, waiting out the rollout`, async () => {
    // Wrong for the page's own request and for the first repair fetch.
    const t = await open(kind.path, { [chunk(name)]: 2 });
    await until(t.page, kind.works, 'healed');
    if (!t.seen.has('updating')) throw new Error('never said it was updating');
    if (t.loads() !== 2) throw new Error(`${t.loads()} page loads, expected 2`);
    await t.close();
  });
}

for (const [label, kind, name] of [CASES[0], CASES[2]]) {
  await run(`${label}: a copy already kept as immutable; a plain reload stays broken, the Reload button heals`, async () => {
    // This build has had its automatic reload, so the error screen comes first.
    const t = await open(kind.path, { [chunk(name)]: 1 }, () => {
      const script = () => document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src');
      document.addEventListener('DOMContentLoaded', () => sessionStorage.setItem('cp-repaired', JSON.stringify([script()])), { once: true });
    });
    await until(t.page, (x) => kind.broke.test(x), 'error screen');
    await t.page.reload();
    await until(t.page, (x) => kind.broke.test(x), 'still broken after a plain reload');
    if (asked[chunk(name)] !== 1) throw new Error('the kept copy was not the cause');
    await t.page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Reload').click());
    await until(t.page, kind.works, 'healed');
    await t.close();
  });
}

for (const [label, kind, name] of [CASES[0], CASES[2]]) {
  await run(`${label}: stays missing, ends at the error screen without looping`, async () => {
    const t = await open(kind.path, { [chunk(name)]: Infinity });
    await until(t.page, (x) => kind.broke.test(x), 'error screen', 60000);
    const loads = t.loads();
    await sleep(5000);
    if (loads !== 1 || t.loads() !== 1) throw new Error(`${t.loads()} page loads`);
    await t.close();
  });
}

await browser.close();
server.close();
process.exit(failed ? 1 : 0);
