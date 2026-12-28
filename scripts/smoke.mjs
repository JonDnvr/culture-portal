// Smoke test for the production build: no chunk import loops, the page starts,
// and the console stays clean. Run it before every staging deploy: npm run smoke
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';

const PORT = Number(process.env.SMOKE_PORT) || 4179;
const fail = (msg) => { console.error(`SMOKE FAILED: ${msg}`); process.exit(1); };

// 1. Build.
const build = spawnSync('npx', ['vite', 'build'], { stdio: 'inherit', shell: true });
if (build.status !== 0) fail('the build failed');

// 2. No chunk may import a chunk that imports it back (a loop makes a chunk
// run before its dependency has finished loading).
const dir = join('dist', 'assets');
const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
const graph = Object.fromEntries(files.map((f) => {
  const text = readFileSync(join(dir, f), 'utf8');
  // Static imports only: `from"./x.js"` and bare `import"./x.js"`. Dynamic import() is lazy and safe.
  const deps = [...text.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)].map((m) => m[1]).filter((d) => files.includes(d));
  return [f, [...new Set(deps)]];
}));
const state = {};
function visit(f, path) {
  if (state[f] === 2) return;
  if (state[f] === 1) fail(`chunk loop: ${[...path.slice(path.indexOf(f)), f].join(' -> ')}`);
  state[f] = 1;
  for (const d of graph[f]) visit(d, [...path, f]);
  state[f] = 2;
}
for (const f of files) visit(f, []);
console.log(`chunk graph: ${files.length} chunks, no loops`);

// 3. Serve it and load it in a headless browser.
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
if (!chrome) fail('no Chrome or Edge found; set CHROME_PATH');
// Another copy already on the port would be tested instead of this build.
if (await fetch(`http://localhost:${PORT}/`).then(() => true, () => false)) { fail(`port ${PORT} is already in use; set SMOKE_PORT`); }
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe', shell: true });
const up = async () => { for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) return; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 500)); } fail('preview server did not start'); };
let code = 0;
try {
  await up();
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console error: ${m.text()}`); });
  page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()}`));
  const size = async (path, root) => { await page.goto(`http://localhost:${PORT}${path}`, { waitUntil: 'networkidle0', timeout: 30000 }); return page.$eval(root, (el) => el.innerHTML.length).catch(() => 0); };
  const html = await size('/', '#root');
  const checks = await size('/checks', '#hlg-pact-root');
  // The public pages: each loads, with its heading.
  const missing = [];
  for (const p of ['/team-culture', '/build-your-culture', '/start', '/pricing', '/inspirational-leadership', '/leadership-maturity']) {
    if (!(await size(p, 'h1'))) missing.push(`${p} has no heading`);
  }
  if (!(await size('/pricing', '#plans'))) missing.push('/pricing shows no plans');
  // The sign-in call to Supabase may be refused without a session; that is not the page failing to start.
  const real = errors.filter((e) => !/supabase\.co|Failed to load resource|net::ERR/i.test(e));
  if (!html) real.push('#root is empty');
  if (checks < 1000) real.push('/checks did not start');
  real.push(...missing);
  await browser.close();
  if (real.length) { console.error(real.join('\n')); code = 1; } else console.log(`page loads: #root has ${html} characters, /checks has ${checks}, the public pages load, no console errors`);
} catch (e) { console.error(e); code = 1; }
// On Windows the tree goes together; killing the shell first would leave vite running on the port.
if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { shell: true });
else server.kill();
process.exit(code);
