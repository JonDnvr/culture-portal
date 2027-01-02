/**
 * The one session frame (R11.35): the standard session renders in each way of running, for whoever leads and for a
 * member, with every control it had; and the frame keeps your place.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');
const source = (f) => readFileSync(`${root}${f}`, 'utf8').replace(/\r\n/g, '\n');

// Stand-ins: no database, and the parts of the screen that are their own features are only marked.
const STUBS = {
  off: 'export const ViewOnlyBar = () => "View only.";',
  server: 'module.exports = {};',
  filters: `export default ({ ritual }) => 'RITUAL ' + ritual.name; export const filterOf = (ctx, r) => ({ key: r.filter || 'discussion', settings: {} }); export const SaveLine = () => null;`,
  capture: 'exports.CaptureBar = () => "CAPTURE";',
  picker: 'export default ({ placeholder }) => placeholder; export const pickableTeams = () => []; export const pickablePeople = () => [];',
  miles: 'exports.MilesAsk = ({ label }) => label;'
};

let built;
const load = () => (built ??= build());
async function build() {
  const out = await esbuild.build({
    stdin: {
      contents: `export { default as LiveSession } from './src/views/LiveSession.jsx'; export * from './src/components/SessionFrame.jsx';
        export { default as React } from 'react'; export { renderToStaticMarkup } from 'react-dom/server';`,
      resolveDir: root, loader: 'js'
    },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'stand-ins',
      setup(b) {
        const stub = (filter, path) => b.onResolve({ filter }, () => ({ path, namespace: 'stub' }));
        stub(/(^|\/)(api|supabase)\.js$/, 'server');
        stub(/\/FilterView\.jsx$/, 'filters');
        stub(/\/CaptureBar\.jsx$/, 'capture');
        stub(/\/PersonPicker\.jsx$/, 'picker');
        stub(/\/MilesAskButton\.jsx$/, 'miles');
        stub(/\/Off\.jsx$/, 'off');
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: STUBS[a.path] }));
      }
    }]
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', out.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

const rituals = [{ id: 'r1', name: 'Check in', filter: 'check_in' }, { id: 'r2', name: 'Talk it over' }, { id: 'r3', name: 'Numbers', filter: 'measures' }];
const ctxFor = (lead) => ({
  term: { one: 'behavior', many: 'behaviors', One: 'Behavior', Many: 'Behaviors' }, org: { id: 'o', name: 'Example Co', execute_enabled: true },
  userId: 'u', canEdit: lead, canLead: lead, people: [{ user_id: 'u', display_name: 'Alex' }, { user_id: 'v', display_name: 'Sam' }],
  rituals, allRituals: rituals, systems: [], allSystems: [], rhythms: [], items: [], behaviors: [], teamMembers: [], teams: [],
  activity: { iterations: [] }, openMiles() {}
});
const run = (status, extra = {}) => ({
  id: null, status, ritual_id: 'r1', recorded_by: 'w', started_at: '2027-01-05T15:00:00Z', current_block: 'r1',
  live_blocks: rituals.map((r) => ({ ritual_id: r.id, min: 5 })), live_invites: ['u', 'v'], ...extra
});

async function screen(lead, it, props = {}) {
  const m = await load();
  return m.renderToStaticMarkup(m.React.createElement(m.LiveSession, { onClose() {}, draftRun: it, ...props, ctx: { ...ctxFor(lead), ...props.ctx } }));
}
const inOrder = (html, ...words) => assert.match(html, new RegExp(words.join('[\\s\\S]*')), words.join(' … '));
const has = (html, words) => words.forEach((w) => assert.ok(html.includes(w), w));
const lacks = (html, words) => words.forEach((w) => assert.ok(!html.includes(w), `not ${w}`));

test('live, for whoever leads: the frame, and every control', async () => {
  const html = await screen(true, run('live'));
  inOrder(html, 'sf-head', 'Live', 'Leave', 'sf-parts', 'In the session', 'Part 1 of 3: Check in', 'sf-main', 'Now · part 1 of 3', 'RITUAL Check in', 'CAPTURE', 'Next part', 'End session', 'sf-side', 'Who&#x27;s here');
  has(html, ['Miles', 'Skip', '+ Ritual', 'Invite someone or a team…', 'All here', 'None', 'attendance', 'title="Session time"', 'title="Part time"', 'click a part to move everyone there']);
  // Leave is the last of the actions.
  assert.match(html, />Leave<\/button><\/div><\/header>/);
  assert.match(html, /aria-current="step"[^>]*><span class="sf-name">Check in/);
});

test('live, for a member: looks ahead, and moves no one', async () => {
  const html = await screen(false, run('live'));
  has(html, ['Click a part to look ahead.', 'Who&#x27;s here', 'Leave']);
  lacks(html, ['End session', 'Next part', 'Skip', '+ Ritual', 'All here', 'Email it']);
  const ahead = await screen(false, run('live'), { startAt: { ritualId: 'r2' } });
  has(ahead, ['Follow along', 'Looking ahead', 'sf-part looking', 'Part 2 of 3: Talk it over']);
  assert.match(ahead, /aria-current="step"[^>]*><span class="sf-name">Check in/, 'the room’s part stays filled');
});

test('on your own time: a part at a time, Next by name, and the last part finishes', async () => {
  for (const lead of [false, true]) {
    const first = await screen(lead, run('open', { async_until: '2027-01-11T23:59:00Z' }));
    has(first, ['Open until', 'Next: Talk it over', 'Who has responded', 'Not answered yet: Check in, Talk it over, Numbers.', ' responded', 'in any order']);
    lacks(first, ['End session', 'I’m done', 'Skip', 'Save my check-in']);
    assert.equal(first.includes('Email it'), lead);
    assert.equal(first.includes('Close it now'), lead);
    const last = await screen(lead, run('open', { async_until: '2027-01-11T23:59:00Z' }), { startAt: { ritualId: 'r3' } });
    has(last, ['I’m done', 'Back', 'Part 3 of 3: Numbers']);
    lacks(last, ['Next:']);
  }
});

test('Run It Here and a closed session', async () => {
  const here = await screen(true, run('live', { live_here: true }));
  has(here, ['Run here', 'Add someone who’s here…', 'Start Live is for a session others join.', 'End session']);
  const closed = await screen(true, run('closed', { run_seconds: 600 }));
  has(closed, ['Ended', '>Close</button>', 'Opening the recap…']);
  lacks(closed, ['End session', 'Next part', 'Skip', '+ Ritual', 'Invite someone']);
  assert.match(closed, /class="sf-part"[^>]*disabled/);
});

test('every session uses the full window, and long text keeps a readable line', async () => {
  for (const block of ['r1', 'r3']) assert.match(await screen(true, run('live', { current_block: block })), /class="sf-page"/);
  const css = source('src/components/sessionframe.css');
  assert.ok(!/\.sf-page\{[^}]*max-width/.test(css), 'no width limit on the page');
  assert.match(css, /\.sf-page p:not\(\.grow\)[^{]*\{max-width:80ch\}/);
});

test('hidden words stay hidden, Follow along only away from the room, and settling adds just above Finish', async () => {
  assert.match(source('src/styles.css'), /\n\.sr-only\{position:absolute;width:1px;height:1px/);
  lacks(await screen(true, run('live'), { startAt: { ritualId: 'r1' } }), ['Follow along']);
  has(await screen(true, run('live'), { startAt: { ritualId: 'r2' } }), ['Follow along']);
  assert.match(source('src/components/CultureReview.jsx'), /<SessionAdd ctx=\{ctx\} session=\{id\} review \/>\n\s*\{again \?/);
});

test('a view-only system: read it, change nothing', async () => {
  const off = { viewOnly: (kind) => kind !== 'item' };
  for (const status of ['live', 'open']) {
    const html = await screen(true, run(status), { ctx: off });
    has(html, ['View only.', 'Leave', 'In the session']);
    lacks(html, ['End session', 'Next part', 'Skip', '+ Ritual', 'Close it now', 'Email it', 'I’m done', 'Comments']);
    assert.match(html, /<fieldset class="sf-lock" disabled/);
  }
  const boards = rituals.map((r) => (r.id === 'r3' ? { ...r, filter: 'workshop_board' } : r));
  const board = await screen(true, run('live', { current_block: 'r3' }), { ctx: { ...off, rituals: boards, allRituals: boards } });
  has(board, ['This isn’t shown while it’s view only.']);
  lacks(board, ['RITUAL ']);
});

test('the place is kept on this device, and each session screen is the one frame', async () => {
  const m = await load();
  const kept = new Map();
  globalThis.window = { localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) } };
  try {
    m.keepPlace('i', 'r2');
    assert.equal(m.savedPlace('i'), 'r2');
    assert.equal(m.savedPlace('j'), null);
  } finally { delete globalThis.window; }
  assert.equal(m.savedPlace('i'), null, 'with no storage, no place and no error');
  const live = source('src/views/LiveSession.jsx');
  assert.match(live, /if \(isAsync && !look && it\?\.id\) \{ const was = savedPlace\(it\.id\)/);
  // Answers save as you type on your own time, and are written on leaving.
  assert.match(live, /if \(running \|\| \(!locked && it\?\.status === 'open'\)\) queue\.push\(rid, text\)/);
  for (const f of ['src/views/LiveSession.jsx', 'src/components/CultureReview.jsx', 'src/components/PracticeScreen.jsx']) {
    assert.match(source(f), /SessionPage[\s\S]*SessionHead[\s\S]*SessionColumns[\s\S]*SessionParts/, f);
  }
  const css = source('src/components/sessionframe.css');
  assert.match(css, /@media \(max-width:760px\)[\s\S]*grid-template-areas:"parts" "main" "side"[\s\S]*\.sf-fold\{display:flex\}/);
});
