// The goal, rock and theme review arithmetic (R12.0): node --test scripts/test-reviews.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  reviewable, defaultPeriod, nextOf, ended, yearFirst, measuresIn, bandsOf, suggestFinal, finalOf,
  standing, tally, barAt, BAR_MARKS, thenFor, perOwner, followThrough, howTo, stillUnder
} from '../src/lib/reviews.js';

const org = { fiscal_year_start: 1 };
const version = (id, status, starts_on, more = {}) => ({
  id, scope: 'measures', kind: 'quarter', status, starts_on, fiscal_start: starts_on, ends_on: null, final: {}, draft_final: {}, ...more
});
const q2 = version('q2', 'closed', '2026-04-01', { ends_on: '2026-06-30', closed_at: '2026-07-02' });
const q3 = version('q3', 'closed', '2026-07-01', { ends_on: '2026-09-30', closed_at: '2026-10-02' });
const q4 = version('q4', 'current', '2026-10-01');
const q1 = version('q1', 'ahead', '2027-01-01');
const data = { versions: [q4, q1, q2, q3] };

test('the periods a review can show: current first, then closes, newest first', () => {
  assert.deepEqual(reviewable(data, 'measures', 'quarter').map((v) => v.id), ['q4', 'q3', 'q2']);
  const archived = { versions: [q4, q2, { ...q3, archived: true }] };
  assert.deepEqual(reviewable(archived, 'measures', 'quarter').map((v) => v.id), ['q4', 'q2']);
});

test('opens on the period just closed, else the current one', () => {
  const list = reviewable(data, 'measures', 'quarter');
  assert.equal(defaultPeriod(list, '2026-10-20').id, 'q3');   // closed 3 weeks ago
  assert.equal(defaultPeriod(list, '2026-11-11').id, 'q3');   // exactly six weeks
  assert.equal(defaultPeriod(list, '2026-11-12').id, 'q4');
  assert.equal(defaultPeriod(list, '2027-01-08').id, 'q4');   // ended, waiting for a close
  assert.equal(defaultPeriod([], '2027-01-08'), null);
});

test('the next period: planned ahead for the current one, what followed for a closed one', () => {
  assert.equal(nextOf(data, q4).id, 'q1');
  assert.equal(nextOf({ versions: [q4] }, q4), null);
  assert.equal(nextOf(data, q3).id, 'q4');
  assert.equal(nextOf(data, q2).id, 'q3');
});

test('ended: only a current period past its planned end', () => {
  assert.equal(ended(q4, org, '2026-12-31'), false);
  assert.equal(ended(q4, org, '2027-01-01'), true);
  assert.equal(ended(q3, org, '2027-01-01'), false);
});

test('the year closes first only when it ends with the quarter and both are open', () => {
  const year = version('y', 'current', '2026-01-01', { kind: 'year' });
  assert.equal(yearFirst(q4, year, org), true);
  assert.equal(yearFirst(version('q', 'current', '2026-07-01'), year, org), false);
  assert.equal(yearFirst(version('q', 'current', '2027-01-01'), year, org), true);   // the year is overdue
  assert.equal(yearFirst(q4, { ...year, status: 'closed' }, org), false);
});

const m = { id: 'm', direction: 'up', rollup: 'sum', active: true };
const week = (week_ending, value, measure_id = 'm') => ({ measure_id, week_ending, value });
const weeks = [week('2026-09-25', 100), week('2026-10-02', 3), week('2026-10-09', 4), week('2027-01-08', 9), week('2026-11-06', 50, 'other')];

test('a quarter starts from the latest number, including one entered after it ended', () => {
  assert.deepEqual(suggestFinal(m, q4, weeks, org), { value: 9, from: 'latest', weeks: 3, week_ending: '2027-01-08' });
  assert.equal(suggestFinal(m, q4, [], org).value, null);
});

test('a year starts from its weeks by the sum type, up to its planned end', () => {
  const year = version('y', 'current', '2026-01-01', { kind: 'year' });
  assert.equal(suggestFinal(m, year, weeks, org).value, 107);
  assert.equal(suggestFinal({ ...m, rollup: 'avg' }, year, weeks, org).value, 35.67);
  assert.equal(suggestFinal({ ...m, rollup: 'last' }, year, weeks, org).value, 4);
  assert.equal(suggestFinal({ ...m, rollup: null }, year, weeks, org).from, 'last');
  const three = version('t', 'current', '2026-01-01', { kind: 'three_year' });
  assert.equal(suggestFinal(m, three, weeks, org).value, 116);
});

test('a typed final wins over the suggestion, and a closed period shows what it closed with', () => {
  assert.equal(finalOf(m, q4, weeks, org).source, 'suggested');
  const typed = finalOf(m, { ...q4, draft_final: { m: 0 } }, weeks, org);
  assert.equal(typed.value, 0);
  assert.equal(typed.source, 'typed');
  assert.equal(typed.suggestion.value, 9);
  assert.deepEqual(finalOf(m, { ...q3, final: { measures: { m: { value: 12 } } } }, weeks, org).value, 12);
  assert.equal(finalOf(m, q3, weeks, org).source, 'none');
  assert.equal(finalOf(m, q4, [], org).source, 'none');
});

test('standing: score, zone and place on the bar', () => {
  const g = { threshold: 10, target: 20, stretch: 30 };
  assert.equal(standing(20, g).zone, 'good');
  assert.equal(standing(20, g).score, 6.7);
  assert.ok(Math.abs(standing(20, g).at - BAR_MARKS.target) < 0.5);
  assert.equal(standing(5, g).zone, 'unacceptable');
  assert.equal(standing(1000, g).at, 100);
  assert.equal(barAt(-1), 0);
});

test('standing: lower is better is mirrored', () => {
  const g = { threshold: 30, target: 20, stretch: 10 };
  assert.equal(standing(10, g, 'down').zone, 'outstanding');
  assert.equal(standing(25, g, 'down').zone, 'satisfactory');
  assert.equal(standing(60, g, 'down').zone, 'unacceptable');
  assert.ok(standing(60, g, 'down').at < BAR_MARKS.threshold);
  assert.ok(standing(12, g, 'down').at > BAR_MARKS.target);
});

test('standing: missing bands, missing value and bands out of order say so', () => {
  const none = standing(5, null);
  assert.equal(none.noBands, true);
  assert.equal(none.score, null);
  assert.equal(standing(5, { threshold: 1, target: 2, stretch: null }).noBands, true);
  assert.equal(standing(null, { threshold: 1, target: 2, stretch: 3 }).noValue, true);
  assert.equal(standing('', null).noValue, true);
  assert.equal(standing(0, { threshold: 1, target: 2, stretch: 3 }).noValue, false);
  const bad = standing(5, { threshold: 3, target: 2, stretch: 1 }, 'up');
  assert.equal(bad.outOfOrder, true);
  assert.equal(bad.zone, null);
});

test('how many are at target or better, and how many have no number', () => {
  const g = { threshold: 1, target: 2, stretch: 3 };
  assert.deepEqual(tally([standing(2, g), standing(4, g), standing(1, g), standing(null, g), standing(9, null)]),
    { total: 5, atTarget: 2, noNumber: 1 });
});

test('a closed period lists the measures it closed with, even archived ones', () => {
  const measures = [{ id: 'a', active: true }, { id: 'b', active: false }];
  assert.deepEqual(measuresIn(measures, q4).map((x) => x.id), ['a']);
  assert.deepEqual(measuresIn(measures, { ...q3, final: { measures: { b: {} } } }).map((x) => x.id), ['b']);
  assert.deepEqual(measuresIn(measures, q3).map((x) => x.id), ['a']);
});

test('bands come from the period, or from what it closed with', () => {
  const goals = [{ measure_id: 'm', version_id: 'q4', target: 2 }];
  assert.equal(bandsOf({ goals }, q4, 'm').target, 2);
  assert.equal(bandsOf({ goals }, q1, 'm'), null);
  assert.equal(bandsOf({ goals }, { ...q3, final: { measures: { m: { bands: { target: 7 } } } } }, 'm').target, 7);
});

test('what a close does with a rock nobody chose for', () => {
  assert.equal(thenFor({ code: 'C', state: 'open' }), 'done');
  assert.equal(thenFor({ code: 'D', state: 'open' }), 'drop');
  assert.equal(thenFor({ code: 'Y', state: 'open' }), 'carry');
  assert.equal(thenFor({ code: null, state: 'open' }), 'carry');
  assert.equal(thenFor({ code: 'G', state: 'done' }), 'done');
  assert.equal(thenFor({ code: 'C', state: 'carried' }), 'carry');
});

test('rocks per person, most first', () => {
  assert.deepEqual(perOwner([{ owner_id: 'a' }, { owner_id: 'b' }, { owner_id: 'b' }, {}]),
    [{ owner_id: 'b', count: 2 }, { owner_id: 'a', count: 1 }, { owner_id: null, count: 1 }]);
});

test('follow-through counts commitments closed or due inside the period', () => {
  const c = (more) => ({ kind: 'commitment', state: 'done', due_on: '2026-10-05', ...more });
  const items = [c({ outcome: 'kept' }), c({ outcome: 'late' }), c({ outcome: 'kept', is_draft: true }),
    c({ state: 'open', due_on: '2026-10-05' }), c({ state: 'open', due_on: '2026-12-30' }), c({ due_on: '2026-09-01' })];
  const f = followThrough(items, { start: '2026-10-01', end: '2026-12-31' }, '2026-12-01');
  assert.equal(f.due.length, 3);
  assert.equal(f.rate, 33);
  assert.equal(followThrough(items, null, '2026-12-01').rate, null);
});

test('what still sits under a theme', () => {
  const under = stillUnder('t', {
    items: [{ kind: 'rock', theme_id: 't', state: 'open' }, { kind: 'rock', theme_id: 't', state: 'done' }, { kind: 'issue', theme_id: 't', state: 'open' }],
    measures: [{ theme_id: 't', active: true }, { theme_id: 't', active: false }],
    initiatives: [{ theme_id: 't', active: true, state: 'open' }, { theme_id: 't', active: true, state: 'open', is_default: true }, { theme_id: 't', active: true, state: 'carried' }]
  });
  assert.deepEqual([under.rocks.length, under.measures.length, under.initiatives.length], [1, 1, 1]);
});

test('an issue raised from a review reads as a question', () => {
  assert.equal(howTo('measure', 'Revenue'), 'How to get Revenue to target');
  assert.equal(howTo('rock', 'Open the new site'), 'How to get "Open the new site" back on track');
});
