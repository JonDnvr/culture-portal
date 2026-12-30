/**
 * The Culture review's screens render: each one, with made-up data, through react-dom/server. It catches what the
 * build and the database tests don't, such as a name used in a render before it is declared.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');

// Stand-ins: nothing here talks to a database, and a record page's Activity and Proposals are only marked.
const STUBS = {
  server: 'module.exports = {};',
  activity: 'exports.Activity = () => "ACTIVITY"; exports.SocialBar = () => null; exports.STATUS = {}; exports.canProposeOn = () => false;',
  proposals: 'exports.Proposals = () => null;'
};

async function load() {
  const out = await esbuild.build({
    stdin: {
      contents: `export * from './src/components/CultureReview.jsx'; export { default as ReviewScreen } from './src/components/CultureReview.jsx'; export * from './src/components/CultureStrip.jsx';
        export { RecordShell, PracticeFrame } from './src/components/RecordShell.jsx';
        export { default as React } from 'react'; export { renderToStaticMarkup } from 'react-dom/server';`,
      resolveDir: root, loader: 'js'
    },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'stand-ins',
      setup(b) {
        b.onResolve({ filter: /(^|\/)(api|supabase)\.js$/ }, () => ({ path: 'server', namespace: 'stub' }));
        b.onResolve({ filter: /(^|\/)Activity\.jsx$/ }, () => ({ path: 'activity', namespace: 'stub' }));
        b.onResolve({ filter: /(^|\/)Proposals\.jsx$/ }, () => ({ path: 'proposals', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: STUBS[a.path] }));
      }
    }]
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', out.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

const ctx = {
  term: { one: 'behavior', many: 'behaviors', One: 'Behavior', Many: 'Behaviors' },
  org: { id: 'o', name: 'Example Co' }, userId: 'u', canEdit: true,
  people: [], values: [{ id: 'v1', name: 'Care' }], behaviors: [], draftBehaviors: [], systems: []
};
const it = { id: 'i', async_until: '2027-01-11T23:59:00Z', async_note: 'Tell us what fits.', status: 'open' };
const view = {
  what: 'both', open: true, done: false, responded: 1, invited: 3,
  content: { values: [{ id: 'v1', name: 'Care', text: 'We look after each other.' }],
    items: [{ id: 'b1', number: 1, title: 'Say thank you', text: 'Name what helped.', value_id: 'v1' }] },
  marks: { b1: { mark: 'reword', words: 'Thank them by name.' } }, ideas: [{ id: 'd1', kind: 'behavior', value_id: 'v1', body: 'Ask first' }]
};
const settle = {
  closed_at: '2027-01-11T23:59:00Z', responded: 3, invited: 3, values: view.content.values,
  items: [
    { key: 'b1', kind: 'behavior', number: 1, name: 'Say thank you', text: 'Name what helped.', counts: { reword: 2 }, words: [{ w: 'Thank them by name.' }], comments: ['Too vague'], reworded: 1 },
    { key: 'b2', kind: 'behavior', number: 2, name: 'Close the loop', text: 'Report back.', counts: { keep: 3 }, words: [], comments: [] }
  ],
  new: [{ key: 'i:1', kind: 'behavior', value_id: 'v1', name: '', text: 'Ask first', n: 1 }]
};
const recap = {
  date: '2027-01-12', responded: 3, invited: 3, changed: [{ title: 'Say thank you', text: 'Thank them by name.' }],
  added: [], archived: [], kept: { behaviors: 1 }, values: [], refine: [], ideas: [{ title: 'Ask first', value: 'Care' }], other: []
};

test('every review screen renders', async () => {
  const m = await load();
  const html = (C, props) => m.renderToStaticMarkup(m.React.createElement(C, { ctx, onClose() {}, ...props }));
  const respond = (initial, isLead) => html(m.ReviewRespond, { it, isLead, initial });
  assert.match(html(m.SetUp, {}), /Set up the Culture review/);
  for (const lead of [false, true]) {
    assert.match(respond(null, lead), /Opening the review/);
    assert.match(respond(view, lead), /Say thank you[\s\S]*Next:/);
    assert.match(respond({ ...view, open: false }, lead), /This review has closed/);
    assert.match(respond({ ...view, done: true }, lead), /Your review is in/);
  }
  assert.match(html(m.Decide, { id: 'i', initial: null }), /Opening/);
  assert.match(html(m.Decide, { id: 'i', initial: settle }), /Needs a decision[\s\S]*Thank them by name[\s\S]*Finish and see the recap/);
  assert.match(html(m.Recap, { id: 'i' }), /Opening/);
  assert.match(html(m.Recap, { id: 'i', initial: recap }), /What was decided[\s\S]*Ask first/);
  for (const mode of ['setup', 'settle', 'recap']) assert.match(html(m.ReviewScreen, { mode, id: 'i' }), /rvpage/);
  const standing = [{ f: { allowed: false, steps: {} }, review: { can_open: true, open: { id: 'i', responded: 1, invited: 3 } } }, () => {}];
  assert.match(html(m.NameStrip, { standing }), /Culture review is open/);
  assert.equal(html(m.ReviewOurs, { standing }), '');
});

test('a record page renders, and what goes before Activity sits above it', async () => {
  const m = await load();
  const html = (C, props) => m.renderToStaticMarkup(m.React.createElement(C, { ctx, kind: 'system', id: 's', ...props }));
  const rec = { id: 's', kind: 'system', title: 'Build your culture', ties: [], following: false };
  for (const initial of [undefined, rec]) {
    assert.match(html(m.RecordShell, { initial, children: 'What it is' }), /What it is/);
    assert.match(html(m.PracticeFrame, { initial, head: 'Head', before: 'STEPS' }), /STEPS/);
  }
  assert.match(html(m.RecordShell, { initial: rec }), /ACTIVITY/);
  assert.match(html(m.PracticeFrame, { initial: rec, head: 'Head', before: 'STEPS' }), /STEPS[\s\S]*ACTIVITY/);
});
