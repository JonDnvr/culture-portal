// The design round: the Awards page's order, the price lines past the included people, and what the portal's
// layout and light colors promise. No database: the screens are rendered to a string with the server stubbed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_BUNDLE_PRICES as P } from '../supabase/functions/_shared/bundles.js';
import { plans } from '../src/landing/prices.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const source = (f) => readFileSync(join(repo, f), 'utf8').replace(/\r\n/g, '\n');

/** Bundles a screen with the database stubbed, and one useState's first value taken from the test. */
async function screen(entry, patch) {
  const { build } = await import('esbuild');
  const dir = mkdtempSync(join(repo, 'node_modules', '.design-'));
  const outfile = join(dir, 'screen.mjs');
  await build({
    stdin: { contents: `import * as entry from './${entry}'; export const Screen = entry.default; export const BundlePlans = entry.BundlePlans; export { createElement } from 'react'; export { renderToStaticMarkup } from 'react-dom/server';`, resolveDir: repo, loader: 'js' },
    bundle: true, outfile, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
    define: { 'import.meta.env': '{}' }, loader: { '.png': 'empty', '.webp': 'empty', '.svg': 'empty', '.css': 'empty' },
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    plugins: [{ name: 'stubs', setup(b) {
      b.onLoad({ filter: /[\\/]src[\\/].*(supabase|client)\.js$/ }, (a) => {
        if (/node_modules/.test(a.path)) return undefined;
        const names = [...readFileSync(a.path, 'utf8').matchAll(/export (?:async )?(?:function|const|let|class) (\w+)/g)].map((m) => m[1]);
        return { contents: names.map((n) => `export const ${n} = () => Promise.resolve(null);`).join('\n'), loader: 'js' };
      });
      b.onLoad({ filter: new RegExp(`${patch.file.replace('.', '\\.')}$`) }, (a) => {
        const src = readFileSync(a.path, 'utf8');
        assert.ok(src.includes(patch.from), patch.from);
        return { contents: src.replace(patch.from, patch.to), loader: 'jsx' };
      });
    } }]
  });
  const mod = await import(pathToFileURL(outfile).href);
  rmSync(dir, { recursive: true, force: true });
  return mod;
}

const wall = await screen('src/views/TrophyWall.jsx', { file: 'TrophyWall.jsx', from: "useState('me')", to: "useState(globalThis.__scope || 'me')" });
const soon = new Date(Date.now() - 86400000).toISOString();
const ctx = (over = {}) => ({
  org: { id: 'o', name: 'Acme Co', settings: {} }, teams: [{ id: 't', name: 'Field team' }], myTeams: [{ id: 't', name: 'Field team' }], myTeamId: 't',
  userId: 'u', canLead: false, rituals: [], behaviors: [], grants: [], people: [{ user_id: 'u', name: 'Ann', teams: [{ team_id: 't', from: '2020-01-01' }] }], items: [], values: [], awards: [], drafts: [],
  term: { one: 'behavior', many: 'behaviors', One: 'Behavior', Many: 'Behaviors' }, openPulse: () => {}, openRecord: () => {}, ensure: () => {},
  activity: { iterations: [], recognitions: [], stories: [], pulseStatus: null, pulseSpread: [] }, ...over
});
const render = (scope, c) => { globalThis.__scope = scope; return wall.renderToStaticMarkup(wall.createElement(wall.Screen, { ctx: c })); };
const heads = (html) => [...html.matchAll(/<h2 class="small">([^<]*)<\/h2>/g)].map((m) => m[1]);
const given = { recognitions: [{ id: 'r', author_id: 'u', recipient_user_id: 'x', created_at: soon }], iterations: [], stories: [], pulseStatus: null };

test('Awards: Me, then the organization, then the teams', () => {
  const tabs = [...render('me', ctx()).matchAll(/class="tab" aria-pressed="\w+">([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(tabs, ['Me', 'Acme Co', 'Field team']);
});

test('Awards: Recognize, Execute, Practice, then the graph on a group wall', () => {
  for (const scope of ['org', 'team']) {
    const html = render(scope, ctx({ activity: given, grants: [{ id: 'g', team_id: 't', recipients: ['u'], recipient_name: 'Field team', granted_at: soon, award: { name: 'A', valueIds: [] } }] }));
    assert.deepEqual(heads(html).filter((h) => h !== 'Survey' && h !== 'Name'), ['Awards', 'Recognize', 'Practice', 'Practice and recognition events'], scope);
    assert.match(html, /1 recognition given/);
    assert.doesNotMatch(html, /No awards or badges/);
  }
  const src = source('src/views/TrophyWall.jsx');
  for (const [from, to, order] of [
    ['function MyWall(', 'function GroupWall(', ['title="Awards"', 'title="Recognize"', '<ExecuteShelf', 'title="Name"']],
    ['function GroupWall(', 'function ExecuteShelf(', ['title="Awards"', 'title="Recognize"', '<ExecuteShelf', 'title="Practice"', 'Practice and recognition events', 'title="Name"', 'title="Survey"']]
  ]) {
    const part = src.slice(src.indexOf(from), src.indexOf(to));
    const at = order.map((s) => part.indexOf(s));
    assert.ok(at.every((n, i) => n >= 0 && (!i || n > at[i - 1])), `${from} ${at}`);
  }
});

test('Awards: nothing earned says so, and there is no recognitions tile at zero', () => {
  const html = render('org', ctx());
  assert.match(html, /No awards or badges for Acme Co yet/);
  assert.doesNotMatch(html, /recognitions? given/);
});

test('/pricing opens on Up to 9, and past the included people the person price is the last line', () => {
  assert.match(source('pricing.html'), /data-people="small" aria-pressed="true"/);
  assert.match(source('pricing.html'), /data-people="large" aria-pressed="false"/);
  assert.match(source('src/landing/pricing.js'), /let size = 'small';/);
  for (const [cycle, a, extra] of [['monthly', 'a month', `Plus $${P.extra_monthly} a month for each person past ${P.included}`], ['yearly', 'a year', `Plus $${P.extra_yearly} a year for each person past ${P.included}`]]) {
    for (const p of plans('over', cycle)) { assert.equal(p.per, a); assert.equal(p.past, extra); assert.ok(p.href.includes('people=over')); }
    for (const size of ['small', 'large']) assert.ok(plans(size, cycle).every((p) => p.past === null));
  }
});

test('the plan cards in the portal say it the same way, with the sum when there really are more', async () => {
  const b = await screen('src/views/Bundles.jsx', { file: 'Bundles.jsx', from: 'const [picked, setPicked] = useState(', to: "const [, setPicked] = useState(null); const picked = 'over'; useState(" });
  globalThis.window = {};   // the screen reads a plan carried from /pricing
  const cards = (people) => b.renderToStaticMarkup(b.createElement(b.BundlePlans, {
    ctx: { org: { id: 'o' } }, canAct: false, billing: { cycle: 'monthly', state: { full: true }, bundles: { bundle: 'execute', people, offer: P } }
  }));
  const line = `Plus $${P.extra_monthly} a month for each person past ${P.included}`;
  const few = cards(10);
  assert.equal(few.split(`<li class="past">${line}</li></ul>`).length - 1, 4);
  const many = cards(P.included + 12);
  assert.equal(many.split(`<li class="past">${line}, 12 more now: $${12 * P.extra_monthly}</li></ul>`).length - 1, 4);
});

test('the layout: a narrow menu, a wider page, Miles 360 wide with the menus over it', () => {
  const css = source('src/styles.css');
  for (const rule of ['.rail{width:140px;flex:0 0 140px', 'main{flex:1;min-width:0;padding:17px 20px 36px}', '.view{max-width:1100px}', 'width:min(360px,100vw);z-index:52',
    '.shell.with-miles main{padding-right:calc(360px + 20px)}', 'body:not(.in-session):not(:has(.scrim)) .shell.with-miles .topbar{z-index:54}']) assert.ok(css.includes(rule), rule);
  assert.doesNotMatch(css, /420px,100vw\)/);
});

test('light text on the white bar and menu, and on the sand, is readable', () => {
  const css = source('src/styles.css');
  const root = css.slice(css.indexOf(':root{'), css.indexOf('@media (prefers-color-scheme: dark)'));
  const hex = (name) => (css.match(new RegExp(`${name}:(#[0-9A-Fa-f]{6})`)) || [])[1];
  assert.ok(root.includes('--paper:#F4F1EA'));
  const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  for (const ink of ['--ink', '--ink-soft', '--muted']) for (const bg of ['#FFFFFF', hex('--paper'), hex('--chrome-current')]) assert.ok(ratio(hex(ink), bg) >= 4.5, `${ink} on ${bg}: ${ratio(hex(ink), bg)}`);
  assert.ok(ratio('#FFFFFF', '#3E4A46') >= 4.5);   // the count chip
});
