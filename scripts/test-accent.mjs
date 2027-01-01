// R11.29: an organization starts with the landing page's navy, and with its light version on dark surfaces.
//   PGLITE=<path to its dist/index.js> node --test scripts/test-accent.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { replay, applyFile } from './db-chain.mjs';
import { START, DEEP, contrast, ownColor, colorOr, portalColors, textOn } from '../supabase/functions/_shared/button.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => readFileSync(join(repo, f), 'utf8');
const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');
const PGlite = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite').then((m) => m.PGlite, () => null);
const NEW = '2027-02-17-r11.29-accent-default.sql';
const BLUE = '2027-02-26-r11.30i-blue.sql';

test('the migration: a new organization gets the blue, the old navy moves to it, and a chosen color stays', { skip: PGlite ? false : 'PGlite is not installed' }, async () => {
  const db = await replay(PGlite, repo, (f) => f !== NEW && f !== BLUE);
  await db.exec(`alter table organizations alter column accent set default '#9C7A3C'`);   // as the live database has it
  const add = async (slug, more = '', values = '') => (await db.query(`insert into organizations (name, slug${more}) values ('${slug}', '${slug}'${values}) returning accent`)).rows[0].accent;
  assert.equal(await add('old'), '#9C7A3C');
  await add('own', ', accent', `, '#1f3a93'`);
  await add('none', ', accent', ', null');
  await add('navy', ', accent', `, '#0e3a52'`);
  for (const f of [NEW, BLUE, BLUE]) await applyFile(db, join(repo, 'supabase', 'migrations', f));
  assert.equal(await add('new'), START);
  const kept = (await db.query(`select slug, accent from organizations where slug in ('old', 'own', 'none') order by slug`)).rows.map((r) => r.accent);
  assert.deepEqual(kept, [null, '#9C7A3C', '#1f3a93']);
  assert.equal((await db.query(`select accent from organizations where slug = 'navy'`)).rows[0].accent, START);
});

const css = read('src/styles.css');
/** The variables each theme ends with: the light :root blocks, then a dark block over them. */
function theme(selector) {
  const vars = {};
  const add = (re) => { for (const [, body] of css.matchAll(re)) for (const [, k, v] of body.matchAll(/(--[\w-]+):\s*([^;}]+)/g)) vars[k] = v.trim(); };
  add(/(?:^|\n):root\{([^}]*)\}/g);
  if (selector) add(selector);
  const get = (k) => { let v = vars[k]; while (/^var\(/.test(v)) v = vars[v.match(/var\((--[\w-]+)/)[1]]; return v; };
  return get;
}
const DARK = { 'the system setting': /:root:not\(\[data-theme="light"\]\)\{([^}]*)\}/g, 'data-theme': /:root\[data-theme="dark"\]\{([^}]*)\}/g };

test('the starting color can be read in light and dark', () => {
  for (const [name, selector] of [['light', null], ...Object.entries(DARK)]) {
    const v = theme(selector);
    assert.equal(v('--accent'), selector ? '#7CC1EE' : DEEP, name);
    // As words and icons, on every surface it lands on.
    for (const bg of ['--card', '--paper', '--chrome', '--accent-soft', ...(selector ? [] : ['--chrome-current', '--chrome-hover'])]) {
      assert.ok(contrast(v('--accent'), v(bg)) >= 4.5, `${name}: ${v('--accent')} on ${bg} ${v(bg)} is ${contrast(v('--accent'), v(bg)).toFixed(2)}`);
    }
    // Words on a fill of it: buttons, and the small white-or-dark marks.
    for (const ink of ['--on-accent', '--accent-ink']) assert.ok(contrast(v(ink), v('--accent')) >= 4.5, `${name}: ${ink}`);
  }
  const bar = read('src/checks/checks.css');
  assert.equal((bar.match(/\.chk-mark\.start\{background:#7CC1EE;color:#0E1614\}/g) ?? []).length, 2);
  assert.ok(contrast('#0E1614', '#7CC1EE') >= 4.5 && contrast('#7CC1EE', '#0A100E') >= 3);
});

test('an organization with its own color is as before; without one the theme supplies it', async () => {
  const out = await esbuild.build({
    stdin: { contents: `export { OrgMark } from './src/components/ui.jsx'; export { default as React } from 'react'; export { renderToStaticMarkup } from 'react-dom/server';`, resolveDir: repo, loader: 'js' },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'stand-ins', setup(b) {
      b.onResolve({ filter: /(^|\/)(api|supabase)\.js$/ }, () => ({ path: 'server', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'module.exports = {};' }));
    } }]
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', out.outputFiles[0].text)(require, module, module.exports);
  const { OrgMark, React, renderToStaticMarkup } = module.exports;
  const mark = (accent) => renderToStaticMarkup(React.createElement(OrgMark, { org: { initials: 'MW', accent } }));
  for (const own of ['#1f3a93', '#9C7A3C', '#ffd166']) assert.equal(mark(own), `<span class="chip" style="background:${own}">MW</span>`);
  for (const none of [START, START.toLowerCase(), null, undefined, '', 'red']) assert.equal(mark(none), '<span class="chip start">MW</span>', String(none));
  assert.equal(ownColor(START), null);
  assert.equal(colorOr(null), START);
  // The shell sets the variables only for a color of the organization's own.
  assert.match(read('src/App.jsx'), /style=\{own \? \{ '--accent': own, '--on-accent': textOn\(own\), '--accent-ink': '#fff' \} : undefined\}/);
  assert.match(css, /\.chip\.start\{background:var\(--btn,var\(--accent\)\);color:var\(--btn-ink,var\(--on-accent\)\)\}/);
  // Seed data aside, the old bronze is left only as fixed decoration.
  for (const f of ['src/App.jsx', 'src/components/ui.jsx', 'src/views/Home.jsx', 'src/views/Admin.jsx', 'src/checks/nav.js']) assert.doesNotMatch(read(f), /#9C7A3C/i, f);
  assert.match(read('supabase/schema.sql'), /accent\s+text default '#278ED1'/);
});

test("an organization's own color on buttons reads as a fill, as words on white, and on dark", () => {
  assert.equal(portalColors(null), null);
  assert.equal(portalColors(START), null);
  for (const [name, accent] of [['light', '#FFD166'], ['dark', '#0B1F3A'], ['mid', '#D9622B'], ['black', '#000000'], ['white', '#FFFFFF']]) {
    const { light, dark } = portalColors(accent);
    assert.equal(light.fill, accent, name);
    for (const [theme, c, card] of [['light', light, '#FFFFFF'], ['dark', dark, '#161F1C']]) {
      const at = `${name}, ${theme}`;
      assert.equal(c.ink, textOn(c.fill), at);
      const ink = c.ink === '#fff' ? '#FFFFFF' : c.ink;
      assert.ok(contrast(ink, c.fill) >= 4.2, `${at}: words on the fill`);
      assert.ok(contrast(ink, c.hover) >= 4.2, `${at}: words on the hover fill ${contrast(ink, c.hover)}`);
      assert.ok(contrast(c.hover, c.fill) >= 1.1, `${at}: hover shows`);
      assert.ok(contrast(c.text, card) >= 4.5, `${at}: ghost words`);
      assert.ok(contrast(c.textHover, card) >= 4.5, `${at}: ghost words on hover`);
      if (theme === 'dark') assert.ok(contrast(c.fill, card) >= 3, `${at}: the fill stands out`);
    }
    // A color that reads on white is used for ghost buttons as it is.
    if (contrast(accent, '#FFFFFF') >= 4.5) assert.equal(light.text, accent, name);
    else assert.notEqual(light.text, accent, name);
  }
});
