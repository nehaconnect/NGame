import test from 'node:test';
import assert from 'node:assert/strict';
import { solveSlitherlink, validateFenceSolution } from '../src/games/fence/engine.js';
import { FENCE_PUZZLES, getFencePuzzlesByDifficulty } from '../src/games/fence/puzzles.js';

test('Building a Fence puzzle library has exact difficulty quotas (60 / 50 / 40 = 150)', () => {
  assert.equal(FENCE_PUZZLES.length, 150);
  assert.equal(getFencePuzzlesByDifficulty('beginner').length, 60);
  assert.equal(getFencePuzzlesByDifficulty('intermediate').length, 50);
  assert.equal(getFencePuzzlesByDifficulty('challenge').length, 40);
});

test('Public puzzle bundle exposes zero private solutions', () => {
  for (const p of FENCE_PUZZLES) {
    assert.equal('solution_h' in p, false);
    assert.equal('solution_v' in p, false);
    assert.equal('solution' in p, false);
    assert.equal(p.verified, true);
    assert.equal(p.clues.length, p.rows);
    assert.equal(p.clues[0].length, p.cols);
  }
});

test('Every single puzzle in the 150-puzzle library has exactly ONE valid solution', () => {
  for (const p of FENCE_PUZZLES) {
    const res = solveSlitherlink(p.rows, p.cols, p.clues, 2, 150000);
    assert.equal(res.aborted, false, `Puzzle ${p.id} aborted solver`);
    assert.equal(res.count, 1, `Puzzle ${p.id} (${p.difficulty}) expected 1 unique solution, got ${res.count}`);
    const check = validateFenceSolution(p.rows, p.cols, p.clues, res.solutions[0].h, res.solutions[0].v);
    assert.equal(check.valid, true, `Solved loop for ${p.id} failed validator: ${check.message}`);
  }
});
