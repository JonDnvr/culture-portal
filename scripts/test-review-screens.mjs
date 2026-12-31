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

test('the set up form counts what the review will hold', async () => {
  const m = await load();
  const values = [{ id: 'v1', name: 'Care', is_example: true }];
  const behaviors = [{ id: 'b1', is_example: true }, { id: 'b2', is_draft: true }];
  const example = { ...ctx.org, has_example_content: true };
  assert.deepEqual(m.reviewCounts(example, values, behaviors), { nV: 0, nB: 1, left: true });
  assert.deepEqual(m.reviewCounts(ctx.org, values, behaviors), { nV: 1, nB: 2, left: false });
  // Nothing of their own yet: the examples are what there is.
  assert.deepEqual(m.reviewCounts(example, values, [behaviors[0]]), { nV: 1, nB: 1, left: false });
  const html = m.renderToStaticMarkup(m.React.createElement(m.SetUp, { ctx: { ...ctx, org: example, values, behaviors }, onClose() {} }));
  assert.match(html, /1 behavior\. Example content is left out\./);
  assert.match(html, /disabled=""\/><span>Values only/);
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

/* ------------------------------------------------------------ R11.28: Execute's grids, attached items, History */

// A fresh copy of the screens for one row size: the size is read once per load.
async function loadExecute(size) {
  const out = await esbuild.build({
    stdin: {
      contents: `export { default as Execute } from './src/views/Execute.jsx'; export { default as Rocks, YearView, ThreeYearView } from './src/views/Rocks.jsx';
        export { Activity } from './src/components/Activity.jsx';
        export { default as React } from 'react'; export { renderToStaticMarkup } from 'react-dom/server';`,
      resolveDir: root, loader: 'js'
    },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'stand-ins',
      setup(b) {
        b.onResolve({ filter: /(^|\/)(api|supabase)\.js$/ }, () => ({ path: 'server', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: STUBS[a.path] }));
      }
    }]
  });
  const store = (seed = {}) => ({ getItem: (k) => seed[k] ?? null, setItem: (k, v) => { seed[k] = v; }, removeItem: (k) => { delete seed[k]; } });
  globalThis.sessionStorage = store({ 'cp.rowview': size });
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', out.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

const quarter = { id: 'q', scope: 'rocks', kind: 'quarter', status: 'current', starts_on: '2026-10-01', ends_on: '2026-12-31', fiscal_start: '2026-10-01' };
const thing = (id, kind, title, more = {}) => ({ id, kind, title, state: 'open', level: 'org', created_at: '2026-12-01T12:00:00Z', ...more });
const work = {
  ...ctx, org: { id: 'o', name: 'Example Co', execute_enabled: true }, canLead: true, measures: [], counts: {}, teamMembers: [], behaviors: [],
  strategy: { themes: [{ id: 't', title: 'Grow well', active: true }], initiatives: [], outcomes: [] },
  items: [
    thing('r', 'rock', 'Open the second site', { version_id: 'q' }),
    thing('i1', 'issue', 'Permits are slow', { parent_id: 'r' }), thing('i2', 'issue', 'No site lead', { parent_id: 'r' }),
    thing('i3', 'issue', 'Old worry', { parent_id: 'r', state: 'solved' }),
    thing('d1', 'decision', 'Use the fast track', { parent_id: 'i1' }), thing('d2', 'decision', 'Borrow a lead', { parent_id: 'i1' })
  ]
};
const data = { versions: [quarter], weeks: [], goals: [], values: [] };

test('Execute has a Decisions tab, and issues and decisions are grids in both row sizes', async () => {
  for (const size of ['compact', 'expanded']) {
    const m = await loadExecute(size);
    for (const tab of ['issue', 'decision']) {
      window.__cpExecute = { tab };
      const html = m.renderToStaticMarkup(m.React.createElement(m.Execute, { ctx: work }));
      assert.match(html, />Issues \(2\)<\/button><button[^>]*>Decisions \(2\)</);
      assert.equal(html.match(/class="tab" aria-pressed="true"/g).length, 1);
      assert.match(html, /<table class="mtable ptable itemgrid"[^>]*--namew:260px/);
      assert.match(html, /<td[^>]*class="sticky name titlecol[^"]*"><div class="titlebox"><div class="titleline" title="/);
      assert.match(html, /role="separator"[^>]*aria-label="Title column width"/);
      assert.doesNotMatch(html, /phonesort|aria-label="Show"/);
      if (tab === 'issue') {
        if (size === 'compact') assert.doesNotMatch(html, /rowlink decision|\+ Propose/);
        else assert.match(html, /Decision: Use the fast track[\s\S]*Decision: Borrow a lead|Decision: Borrow a lead[\s\S]*Decision: Use the fast track/);
        if (size === 'expanded') assert.match(html, /\+ Propose/);
      }
    }
    window.__cpExecute = { tab: 'commitment' };
    // Action items are reached by link: a tab of their own while open, and cards on a phone as before.
    const html = m.renderToStaticMarkup(m.React.createElement(m.Execute, { ctx: { ...work, items: [...work.items, thing('c', 'commitment', 'Call the city')] } }));
    assert.match(html, /class="tab" aria-pressed="true">Commitments/);
    assert.match(html, /mtable ptable itemtable[\s\S]*sticky name titlecol/);
  }
});

test('issues on a rock show under it only when rows are expanded', async () => {
  for (const size of ['compact', 'expanded']) {
    const m = await loadExecute(size);
    const html = m.renderToStaticMarkup(m.React.createElement(m.Rocks, { ctx: work, data, reload() {} }));
    assert.match(html, /Open the second site/);
    if (size === 'compact') assert.doesNotMatch(html, /rowlink issue/);
    else {
      assert.equal(html.match(/rowlink issue/g).length, 2);
      assert.doesNotMatch(html, /Old worry/);
    }
  }
});

test('Year and 3 Years draw for a leader', async () => {
  const m = await loadExecute('compact');
  const v = { ...quarter, id: 'y', kind: 'year', starts_on: '2026-01-01', ends_on: '2026-12-31', fiscal_start: '2026-01-01' };
  const lead = { ...work, strategy: { ...work.strategy, initiatives: [{ id: 'n', title: 'New site', theme_id: 't', version_id: 'y', state: 'open' }] } };
  const props = { ctx: lead, labels: { rock: { one: 'Rock', many: 'Rocks' }, initiative: { one: 'Initiative', many: 'Initiatives' }, theme: { one: 'Theme', many: 'Themes' } }, v, data: { versions: [v, quarter], weeks: [] }, onEdit() {}, onCount() {} };
  assert.match(m.renderToStaticMarkup(m.React.createElement(m.YearView, { ...props, rocks: [] })), /titleline" title="New site"/);
  assert.match(m.renderToStaticMarkup(m.React.createElement(m.ThreeYearView, { ...props, v: { ...v, kind: 'three_year' } })), /titleline" title="Grow well"/);
});

test('History is closed under the comments, and the History filter shows it open', async () => {
  const m = await loadExecute('compact');
  const rec = { kind: 'story', id: 's', comments: [], proposals: [], history: [{ id: 'h', field: 'created', at: '2026-12-01T12:00:00Z', name: 'Pat' }] };
  const draw = (more) => m.renderToStaticMarkup(m.React.createElement(m.Activity, { ctx: work, rec, reload() {}, ...more }));
  const all = draw();
  assert.match(all, /No comments yet\.<\/p><button[^>]*histfold" aria-expanded="false"[\s\S]*History \(1\)/);
  assert.doesNotMatch(all, /histline/);
  const history = draw({ startFilter: 'history' });
  assert.match(history, /histline/);
  assert.doesNotMatch(history, /histfold/);
  assert.doesNotMatch(draw({ rec: { ...rec, history: [] } }), /histfold/);
});

test('the note a review starts with names the drafts it holds, in the organization’s words', async () => {
  const m = await load();
  const ask = 'by telling us what fits, what needs better wording, and what’s missing.';
  const draft = (kinds) => `Your team has draft ${kinds}. Please help us make them better ${ask}`;
  const ours = (kinds) => `Please help us make our ${kinds} better ${ask}`;
  const made = (behavior, value, more = {}) => ({ ...ctx, behaviors: [{ id: 'b' }], draftBehaviors: behavior ? [{ id: 'd', is_draft: true }] : [], values: [{ id: 'v', is_example: value }], ...more });
  const notes = (c) => ['both', 'behaviors', 'values'].map((what) => m.reviewNote(c, what));

  assert.deepEqual(notes(made(true, true)), [draft('behaviors and values'), draft('behaviors'), draft('values')]);
  assert.deepEqual(notes(made(true, false)), [draft('behaviors'), draft('behaviors'), ours('values')]);
  assert.deepEqual(notes(made(false, true)), [draft('values'), ours('behaviors'), draft('values')]);
  assert.deepEqual(notes(made(false, false)), [ours('behaviors and values'), ours('behaviors'), ours('values')]);
  // A kind the review doesn't hold isn't named.
  assert.equal(m.reviewNote(made(false, false, { values: [] }), 'both'), ours('behaviors'));
  // Archived rows, and example content that is left out, are no drafts.
  assert.equal(m.reviewNote(made(false, false, { values: [{ id: 'v' }, { id: 'x', is_example: true, archived: true }] }), 'both'), ours('behaviors and values'));
  assert.equal(m.reviewNote(made(false, false, { org: { ...ctx.org, has_example_content: true }, values: [{ id: 'v' }, { id: 'x', is_example: true }] }), 'both'), ours('behaviors and values'));
  const own = made(true, true, { term: { one: 'fundamental', many: 'fundamentals', One: 'Fundamental', Many: 'Fundamentals' } });
  assert.equal(m.reviewNote(own, 'both'), draft('fundamentals and values'));
  // Set up shows it in the box.
  const html = m.renderToStaticMarkup(m.React.createElement(m.SetUp, { ctx: made(true, true), onClose() {} }));
  assert.ok(html.includes(draft('behaviors and values')));
});
