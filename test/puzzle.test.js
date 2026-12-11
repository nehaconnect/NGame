import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitBitmap, combineFragments } from '../src/puzzle.js';

test('five non-overlapping fragments exactly reconstruct the original', () => {
  const bitmap = [[true, false, true, true], [true, true, false, true], [true, true, true, true]];
  const fragments = splitBitmap(bitmap, 5, () => 0.42);
  assert.deepEqual(combineFragments(fragments), bitmap);
  for (const fragment of fragments) assert.ok(fragment.flat().some(Boolean));
  for (let y = 0; y < bitmap.length; y++) for (let x = 0; x < bitmap[0].length; x++)
    assert.equal(fragments.filter(fragment => fragment[y][x]).length, Number(bitmap[y][x]));
});

test('overlap stays inside the original bitmap and preserves its union', () => {
  const bitmap = [[true, false, true], [true, true, true]];
  const fragments = splitBitmap(bitmap, 3, () => 0.3, true);
  assert.deepEqual(combineFragments(fragments), bitmap);
  assert.ok(fragments.every(f => f.flat().some(Boolean)));
  assert.ok(bitmap.flat().some((filled, index) => filled && fragments.filter(f => f.flat()[index]).length > 1));
});

test('rejects invalid inputs and impossible fragment counts', () => {
  assert.throws(() => splitBitmap([], 1), TypeError);
  assert.throws(() => splitBitmap([[true], [true, false]], 1), TypeError);
  assert.throws(() => splitBitmap([[true, false]], 2), RangeError);
  assert.throws(() => splitBitmap([[true, true]], 2, () => 1), RangeError);
  assert.throws(() => combineFragments([[[true]], [[false, true]]]), TypeError);
});
