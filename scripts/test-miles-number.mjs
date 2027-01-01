// R11.32: Miles enters a measure's weekly number. node --test scripts/test-miles-number.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolveTool, editRules, TOOLS } from '../supabase/functions/ai-coach/tools.ts';
import { measureNumber, measureWeek, quarterName } from '../supabase/functions/_shared/measureEntry.js';
import { describe, weekEnding, addDays, todayISO } from '../src/lib/periods.js';

const friday = weekEnding(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' }));
const calls = { id: 'aaaaaaaa-1', name: 'Sales calls', unit: 'calls', owner_id: 'me', active: true };
const cash = { id: 'bbbbbbbb-2', name: 'Cash', unit: '$K', owner_id: 'other', active: true };
const old = { id: 'cccccccc-3', name: 'Walk-ins', unit: '', owner_id: 'me', active: false };
const closed = { id: 'q4', status: 'closed', starts_on: addDays(friday, -100), ends_on: addDays(friday, -14), fiscal_start: '2026-10-01' };
const current = { id: 'q1', status: 'current', starts_on: addDays(friday, -13), fiscal_start: '2027-01-01' };
const ctx = (x = {}) => ({
  userId: 'me', canLead: false, canEdit: false, execute: true, canEnterNumbers: true, role: 'member', fiscalYearStart: 1,
  measures: [calls, cash], allMeasures: [calls, cash, old], measureQuarters: [closed, current], values: [{ measure_id: calls.id, week_ending: friday, value: 30 }],
  items: [], people: [], ...x
});
const propose = (a, c = ctx()) => resolveTool('propose_measure_value', a, c);

test('the number as written becomes the plain number in the unit', () => {
  for (const [said, unit, want] of [['32', 'calls', 32], ['1,200', '', 1200], ['$12k', '$', 12000], ['$12k', '$K', 12], ['12,000', '$K', 12000], ['$1.5M', 'revenue', 1500000],
    ['4.5%', '%', 4.5], ['4.5%', '', 4.5], ['-3', 'days', -3], ['-$2k', '$', -2000], ['0.5', '', 0.5], ['2k', 'calls', 2000], ['$2M', '$K', 2000]]) {
    assert.equal(measureNumber(said, unit), want, `${said} in ${unit}`);
  }
});

test('what is unclear is a question, never a guess', () => {
  for (const [said, unit] of [['about 30', ''], ['10-12', ''], ['thirty', ''], ['', ''], ['12m', 'minutes'], ['3b', ''], ['4.5%', 'calls'], ['$12', 'calls'], ['1,20', ''], ['=2+2', ''], ['12 calls', 'calls']]) {
    assert.throws(() => measureNumber(said, unit), /don't guess/, `${said} in ${unit}`);
  }
});

test('a quarter is named as the portal names it', () => {
  for (const fy of [1, 4, 7, 10]) {
    for (let m = fy; m < fy + 12; m += 3) {
      const start = `2026-${String(((m - 1) % 12) + 1).padStart(2, '0')}-01`;
      assert.equal(quarterName({ fiscal_start: start }, fy), describe('quarter', start, { fiscal_year_start: fy }).label, `${fy} ${start}`);
    }
  }
  assert.equal(quarterName({ name: 'Launch', fiscal_start: '2026-10-01' }), 'Launch');
});

test('this week, an earlier week, and a closed period each make a card', () => {
  const now = propose({ measure_ref: '[[m:aaaaaaaa]]', value: '32' });
  assert.deepEqual([now.type, now.week, now.from, now.to, now.period, now.status], ['measure_value', friday, 30, 32, null, 'proposed']);
  const earlier = propose({ measure_ref: 'sales calls', value: '28', week: addDays(friday, -9) });
  assert.deepEqual([earlier.week, earlier.from, earlier.period], [addDays(friday, -7), null, null]);
  const back = propose({ measure_ref: 'Sales calls', value: '20', week: addDays(friday, -21) });
  assert.deepEqual([back.week, back.period], [addDays(friday, -21), 'Q4 2026']);
  assert.match(back.summary, /Q4 2026/);
});

test('a week that takes no number is refused with the reason', () => {
  assert.throws(() => propose({ measure_ref: 'Sales calls', value: '1', week: addDays(friday, 7) }), /hasn't come/);
  assert.throws(() => propose({ measure_ref: 'Sales calls', value: '1', week: addDays(friday, -200) }), /before the first one/);
  assert.throws(() => propose({ measure_ref: 'Sales calls', value: '1', week: addDays(friday, -21) }, ctx({ measureQuarters: [{ ...closed, archived: true }, current] })), /archived/);
  assert.throws(() => propose({ measure_ref: 'Walk-ins', value: '1' }), /closed period/);
  assert.equal(propose({ measure_ref: 'Walk-ins', value: '1', week: addDays(friday, -21) }).period, 'Q4 2026');
  assert.throws(() => propose({ measure_ref: 'Sales calls', value: '30' }), /already has 30/);
  assert.equal(measureWeek(calls, friday, [], friday), null);
});

test('the owner or a leader, with Execute on and not view only', () => {
  assert.throws(() => propose({ measure_ref: 'Cash', value: '5' }), /owner, or a leader/);
  assert.equal(propose({ measure_ref: 'Cash', value: '$5k' }, ctx({ canLead: true })).to, 5);
  assert.throws(() => propose({ measure_ref: 'Sales calls', value: '1' }, ctx({ execute: false })), /off or view only/);
  assert.throws(() => propose({ measure_ref: 'Sales calls', value: '1' }, ctx({ numbersViewOnly: true })), /off or view only/);
  assert.match(editRules(ctx()), /enter a weekly number for measures they own \(propose_measure_value\)/);
  assert.match(editRules(ctx({ canLead: true })), /for any measure \(propose_measure_value\)/);
  assert.doesNotMatch(editRules(ctx({ canEnterNumbers: false })), /propose_measure_value/);
});

test('two measures that could match are a question', () => {
  const twin = { ...calls, id: 'dddddddd-4', owner_id: 'other' };
  assert.throws(() => propose({ measure_ref: 'Sales calls', value: '1' }, ctx({ allMeasures: [calls, twin] })), /More than one/);
  assert.throws(() => propose({ measure_ref: 'calls', value: '1' }), /Ask whether they mean/);
  assert.equal(propose({ measure_ref: 'Sales calls', value: '1' }, ctx({ allMeasures: [calls, { ...twin, active: false }] })).measureId, calls.id);
});

test('the tool is a measure tool, so it goes when Execute is off', () => {
  const tool = TOOLS.map((t) => t.function ?? t).find((t) => t.name === 'propose_measure_value');
  assert.ok(tool && /measure/.test(tool.name));
  assert.ok(todayISO());
});

/* ------------------------------------------------------------ the card, and saving it */

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');

// Miles's own screen code, with the server stood in for by a table of weekly numbers.
async function screen() {
  const out = await esbuild.build({
    stdin: { contents: `export { ActionCard, applyMeasureValue } from './src/components/Miles.jsx';
      export { default as React } from 'react'; export { renderToStaticMarkup } from 'react-dom/server';`, resolveDir: root, loader: 'js' },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    loader: { '.css': 'empty', '.webp': 'empty', '.png': 'empty', '.svg': 'empty' }, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'stand-ins', setup(b) {
      b.onResolve({ filter: /(^|\/)(api|supabase)\.js$/ }, () => ({ path: 'server', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'exports.getMeasureValue = (...a) => globalThis.numbers.get(...a); exports.saveMeasureValue = (...a) => globalThis.numbers.save(...a);' }));
    } }]
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', out.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

const card = { type: 'measure_value', measureId: 'm', label: 'Sales calls', unit: 'calls', week: '2027-01-01', from: 30, to: 32, period: 'Q4 2026', status: 'proposed' };
const onScreen = { org: { id: 'o' }, people: [], term: {} };

test('the card shows the measure, week, period, and old and new number', async () => {
  const m = await screen();
  const html = (a) => m.renderToStaticMarkup(m.React.createElement(m.ActionCard, { ctx: onScreen, action: a, onChange() {} }));
  assert.match(html(card), /number: Sales calls[\s\S]*Week ending[\s\S]*Period<\/span> Q4 2026[\s\S]*<del>30<\/del> → <ins>32<\/ins> calls[\s\S]*Save[\s\S]*Not now/);
  const first = html({ ...card, from: null, period: null });
  assert.doesNotMatch(first, /<del>|Period/);
  assert.match(first, /<ins>32<\/ins>/);
  assert.match(html({ ...card, status: 'saved' }), /Saved[\s\S]*Undo/);
});

test('Save and Undo write the week, unless someone changed it since the card', async () => {
  const m = await screen();
  const table = new Map([['m|2027-01-01', 30]]), wrote = [];
  globalThis.window ??= { dispatchEvent: (e) => wrote.push(e.type) };
  globalThis.numbers = {
    get: async (id, week) => table.get(`${id}|${week}`) ?? null,
    save: async (org, id, week, value) => { if (value === null) table.delete(`${id}|${week}`); else table.set(`${id}|${week}`, value); }
  };
  await m.applyMeasureValue(onScreen, card);
  assert.equal(table.get('m|2027-01-01'), 32);
  assert.ok(wrote.includes('cp:periods-changed'), 'screens refresh');
  await m.applyMeasureValue(onScreen, card, true);
  assert.equal(table.get('m|2027-01-01'), 30);
  table.set('m|2027-01-01', 31);
  await assert.rejects(m.applyMeasureValue(onScreen, card), /now reads 31/);
  await assert.rejects(m.applyMeasureValue(onScreen, card, true), /now reads 31/);
  assert.equal(table.get('m|2027-01-01'), 31);
  // A first number: Undo takes it off again.
  table.clear();
  await m.applyMeasureValue(onScreen, { ...card, from: null });
  await m.applyMeasureValue(onScreen, { ...card, from: null }, true);
  assert.equal(table.size, 0);
});

test('view only is read with the service client, and a failed check counts as view only', () => {
  const src = readFileSync(new URL('../supabase/functions/ai-coach/index.ts', import.meta.url), 'utf8');
  assert.match(src, /svc\.rpc\('view_only_row'/);
  assert.doesNotMatch(src, /db\.rpc\('view_only_row'/);
  assert.equal(src.match(/buildContext\(asUser, svc,/g).length, 2);
  const viewOnly = new Function(`return ${src.match(/const viewOnly = \(r: any\) => (.*);/)[1].replace(/^/, '(r) => ')}`)();
  assert.equal(viewOnly({ data: null, error: { message: 'permission denied' } }), true);
  assert.equal(viewOnly({ data: true }), true);
  assert.equal(viewOnly({ data: false }), false);
});
