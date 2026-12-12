import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFenceComparison,
  computeSoloHint,
  decodeBoardStrings,
  encodeBoardStrings,
  isFenceHintResolved,
  solveSlitherlink,
  validateFenceSolution
} from '../src/games/fence/engine.js';

const SAMPLE_CLUES = [
  [3, 2, 3],
  [2, null, null],
  [2, null, 2]
];

const VALID_H = [
  ['1', '0', '1'],
  ['0', '0', '0'],
  ['0', '1', '0'],
  ['1', '1', '1']
];
const VALID_V = [
  ['1', '1', '1', '1'],
  ['1', '1', '1', '1'],
  ['1', '0', '0', '1']
];

test('validateFenceSolution accepts valid closed loop even with personal X marks', () => {
  const hWithX = VALID_H.map((row) => row.map((c) => (c === '0' ? 'x' : c)));
  const vWithX = VALID_V.map((row) => row.map((c) => (c === '0' ? 'x' : c)));
  const res = validateFenceSolution(3, 3, SAMPLE_CLUES, hWithX, vWithX);
  assert.equal(res.valid, true);
});

test('validateFenceSolution rejects open-ended line, branching, pinch, double loop, and wrong clue count', () => {
  // Open-ended
  const openRes = validateFenceSolution(
    2, 2, [[null, null], [null, null]],
    [['1', '0'], ['0', '0'], ['0', '0']],
    [['1', '0', '0'], ['0', '0', '0']]
  );
  assert.equal(openRes.valid, false);

  // Two separate loops
  const twoLoops = validateFenceSolution(
    3, 3, [[null, null, null], [null, 0, null], [null, null, null]],
    [['1', '0', '0'], ['1', '0', '0'], ['0', '0', '1'], ['0', '0', '1']],
    [['1', '1', '0', '0'], ['0', '0', '0', '0'], ['0', '0', '1', '1']]
  );
  assert.equal(twoLoops.valid, false);

  // Branching T-junction
  const branch = validateFenceSolution(
    2, 2, [[2, 2], [2, null]],
    [['1', '1'], ['0', '1'], ['1', '0']],
    [['1', '0', '1'], ['1', '0', '0']]
  );
  assert.equal(branch.valid, false);

  // Pinch / crossing (degree 4 vertex in center)
  const pinch = validateFenceSolution(
    2, 2, [[2, 2], [2, 2]],
    [['1', '0'], ['1', '1'], ['0', '1']],
    [['1', '1', '0'], ['0', '1', '1']]
  );
  assert.equal(pinch.valid, false);

  // Wrong clue count on valid single square loop
  const badClue = validateFenceSolution(
    2, 2, [[1, 3], [2, 2]],
    [['1', '1'], ['0', '0'], ['1', '1']],
    [['1', '0', '1'], ['1', '0', '1']]
  );
  assert.equal(badClue.valid, false);
});

test('encodeBoardStrings / decodeBoardStrings round-trip lines, empty edges, and X marks cleanly', () => {
  const encoded = encodeBoardStrings(3, 3, { h: VALID_H, v: VALID_V });
  assert.equal(encoded.board_h.length, 4 * 3);
  assert.equal(encoded.board_v.length, 3 * 4);
  const decoded = decodeBoardStrings(3, 3, encoded.board_h, encoded.board_v);
  assert.deepEqual(decoded.h, VALID_H);
  assert.deepEqual(decoded.v, VALID_V);
});

test('solveSlitherlink proves uniqueness and computeSoloHint reveals unrepeated accurate hints', () => {
  const solved = solveSlitherlink(3, 3, SAMPLE_CLUES, 2);
  assert.equal(solved.aborted, false);
  assert.equal(solved.count, 1);

  const sol = solved.solutions[0];
  const emptyH = Array.from({ length: 4 }, () => Array(3).fill('0'));
  const emptyV = Array.from({ length: 3 }, () => Array(4).fill('0'));
  const used = new Set();

  const h1 = computeSoloHint(3, 3, SAMPLE_CLUES, emptyH, emptyV, sol.h, sol.v, used);
  assert.ok(h1 && h1.key);
  used.add(h1.key);

  const h2 = computeSoloHint(3, 3, SAMPLE_CLUES, emptyH, emptyV, sol.h, sol.v, used);
  assert.ok(h2 && h2.key !== h1.key);
});

test('computeSoloHint prioritizes Type C mistakes, detects Type A/B, and isFenceHintResolved tracks completion', () => {
  const emptyH = Array.from({ length: 4 }, () => Array(3).fill('0'));
  const emptyV = Array.from({ length: 3 }, () => Array(4).fill('0'));

  // Inject an extra wrong line at h[0][1] where VALID_H[0][1] === '0'
  const wrongH = emptyH.map((r) => [...r]);
  wrongH[0][1] = '1';

  const fixHint = computeSoloHint(3, 3, SAMPLE_CLUES, wrongH, emptyV, VALID_H, VALID_V);
  assert.equal(fixHint.hintCategory, 'fix_mistake');
  assert.equal(fixHint.kind, 'h');
  assert.equal(fixHint.r, 0);
  assert.equal(fixHint.c, 1);
  assert.equal(fixHint.should_be_line, false);
  assert.equal(isFenceHintResolved(fixHint, wrongH, emptyV), false);

  // Removing the wrong line resolves the Type C mistake hint
  wrongH[0][1] = '0';
  assert.equal(isFenceHintResolved(fixHint, wrongH, emptyV), true);

  // When no mistakes remain, computeSoloHint picks an unapplied solution edge (Type A)
  const drawHint = computeSoloHint(3, 3, SAMPLE_CLUES, emptyH, emptyV, VALID_H, VALID_V);
  assert.equal(drawHint.hintCategory, 'draw_line');
  assert.equal(drawHint.should_be_line, true);
  assert.equal(isFenceHintResolved(drawHint, emptyH, emptyV), false);

  const appliedH = emptyH.map((r) => [...r]);
  const appliedV = emptyV.map((r) => [...r]);
  if (drawHint.kind === 'h') appliedH[drawHint.r][drawHint.c] = '1';
  else appliedV[drawHint.r][drawHint.c] = '1';
  assert.equal(isFenceHintResolved(drawHint, appliedH, appliedV), true);
});

test('computeFenceComparison computes exact edge diffs, wrong X marks, and ignores harmless X marks', () => {
  const subH = VALID_H.map((r) => [...r]);
  const subV = VALID_V.map((r) => [...r]);
  // Harmless personal X mark on non-fence edge subH[0][1] (VALID_H[0][1] === '0')
  subH[0][1] = 'x';
  // Extra wrong line on non-fence edge subH[1][0] (VALID_H[1][0] === '0')
  subH[1][0] = '1';
  // Missing required edge on subH[0][0] (VALID_H[0][0] === '1')
  subH[0][0] = '0';
  // Wrong X mark on required fence edge subV[2][0] (VALID_V[2][0] === '1')
  subV[2][0] = 'x';

  const cmp = computeFenceComparison(3, 3, SAMPLE_CLUES, subH, subV, VALID_H, VALID_V);
  assert.equal(cmp.diffH[0][1], 'empty');
  assert.equal(cmp.diffH[1][0], 'extra');
  assert.equal(cmp.diffH[0][0], 'missing');
  assert.equal(cmp.diffV[2][0], 'wrong_x');
  assert.equal(cmp.extraEdges, 1);
  assert.equal(cmp.missingEdges, 2); // subH[0][0] + subV[2][0]
  assert.equal(cmp.wrongXCount, 1);
  assert.ok(cmp.unsatisfiedClues >= 1);
});
