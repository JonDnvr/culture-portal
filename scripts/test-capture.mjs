// Capture with Execute off drafts action items only. npm run test:practice
import test from 'node:test';
import assert from 'node:assert/strict';
import { keptItems, droppedItems } from '../supabase/functions/_shared/capture.js';

const all = ['decision', 'commitment', 'issue', 'rock', 'theme'].map((kind) => ({ kind, title: kind }));
const NOTES = ['decision', 'commitment', 'issue'];
const REPLY = ['commitment', 'issue', 'rock'];
const kinds = (list) => list.map((x) => x.kind);

test('Execute on keeps what each path may add, as before', () => {
  assert.deepEqual(kinds(keptItems(all, NOTES, true)), ['decision', 'commitment', 'issue']);
  assert.deepEqual(kinds(keptItems(all, REPLY, true)), ['commitment', 'issue', 'rock']);
  assert.deepEqual(droppedItems(all, REPLY, true), []);
});

test('Execute off keeps action items only, and names what a reply asked for', () => {
  assert.deepEqual(kinds(keptItems(all, NOTES, false)), ['commitment']);
  assert.deepEqual(kinds(keptItems(all, REPLY, false)), ['commitment']);
  assert.deepEqual(kinds(droppedItems(all, REPLY, false)), ['issue', 'rock']);
  assert.deepEqual(keptItems(null, NOTES, false), []);
});
