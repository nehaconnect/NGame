import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wordToBitmap } from '../src/server/word-grid.js';
import { splitBitmap, combineFragments } from '../src/puzzle.js';

test('Latin word masks produce stable non-empty fragments and preserve accents', () => {
  const mask = wordToBitmap('NIÑO', 'es');
  assert.equal(mask.length, 9);
  assert.notDeepEqual(mask, wordToBitmap('NINO', 'es'));
  assert.deepEqual(mask, wordToBitmap('nin\u0303o', 'es'));
  const fragments = splitBitmap(mask, 5, () => 0.27);
  assert.deepEqual(combineFragments(fragments), mask);
  assert.ok(fragments.every(fragment => fragment.flat().some(Boolean)));
});

test('unsupported scripts and invalid levels fail instead of substitution', () => {
  assert.throws(() => wordToBitmap('사랑', 'ko'), /not available/);
  assert.throws(() => wordToBitmap('A', 'en'), /level/);
  assert.throws(() => wordToBitmap('NIÑO', 'en'), /Unsupported/);
  assert.throws(() => wordToBitmap('ß', 'es'), /Unsupported/);
});
