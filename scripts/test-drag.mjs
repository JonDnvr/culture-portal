import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dragged, dragOf, dropOn, tile } from '../src/components/dragGroups.js';

const transfer = () => { const d = {}; return { setData: (k, v) => { d[k] = v; }, getData: (k) => d[k] ?? '', get types() { return Object.keys(d); } }; };
const el = () => { const c = new Set(); return { classList: { add: (x) => c.add(x), remove: (x) => c.delete(x), has: (x) => c.has(x) }, contains: () => false }; };
const ev = (dataTransfer, currentTarget = el()) => ({ dataTransfer, currentTarget, preventDefault() { this.stopped = true; }, stopPropagation() {} });

test('dragging one of the chosen takes all of them', () => {
  assert.deepEqual(dragged('a', ['a', 'b']), ['a', 'b']);
  assert.deepEqual(dragged('c', ['a', 'b']), ['c']);
});

test('what is picked up lands where it is dropped', () => {
  const t = transfer(), got = [];
  dragOf(['a', 'b']).onDragStart(ev(t));
  const at = el(), to = dropOn((ids) => got.push(ids));
  to.onDragOver(ev(t, at));
  assert.ok(at.classList.has('drag-over'));
  to.onDrop(ev(t, at));
  assert.ok(!at.classList.has('drag-over'));
  assert.deepEqual(got, [['a', 'b']]);
});

test('other drags are ignored, and a closed board takes and gives nothing', () => {
  const t = transfer(); t.setData('text/plain', '["x"]');
  const e = ev(t), got = [];
  dropOn((ids) => got.push(ids)).onDragOver(e);
  dropOn((ids) => got.push(ids)).onDrop(e);
  assert.ok(!e.stopped);
  assert.deepEqual(got, []);
  assert.deepEqual(dragOf(['a'], false), {});
  assert.deepEqual(dropOn(() => {}, false), {});
});

test('a tile answers Enter and Space, and not when it is off', () => {
  let n = 0;
  const press = (p, key) => { const x = {}; p.onKeyDown({ key, target: x, currentTarget: x, preventDefault() {} }); };
  const on = tile(() => n++, false, false);
  press(on, 'Enter'); press(on, ' '); press(on, 'a'); on.onClick();
  assert.equal(n, 3);
  const off = tile(() => n++, true, false);
  press(off, 'Enter'); off.onClick();
  assert.equal(n, 3);
});
