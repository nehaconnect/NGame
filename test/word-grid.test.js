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

test('Level 1 single characters work cleanly across EN/ES while unsupported scripts and invalid levels fail', () => {
  const enL1 = wordToBitmap('A', 'en');
  assert.equal(enL1.length, 9);
  assert.equal(enL1[0].length, 5);
  assert.deepEqual(combineFragments(splitBitmap(enL1, 5, () => 0.3)), enL1);

  const esL1 = wordToBitmap('Ñ', 'es');
  assert.equal(esL1.length, 9);
  assert.deepEqual(combineFragments(splitBitmap(esL1, 5, () => 0.3)), esL1);

  assert.throws(() => wordToBitmap('사랑', 'ko'), /not available/);
  assert.throws(() => wordToBitmap('ABCDEFGHIJK', 'en'), /level/);
  assert.throws(() => wordToBitmap('NIÑO', 'en'), /Unsupported/);
  assert.throws(() => wordToBitmap('ß', 'es'), /Unsupported/);
});
