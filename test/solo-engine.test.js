import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSoloSession } from '../src/solo-engine.js';
import { combineFragments } from '../src/puzzle.js';

test('solo session supports all four languages, overlap, and negative scoring', () => {
  for (const [language, level, wrongGuess] of [
    ['en', 2, 'WRONG'],
    ['es', 2, 'NOPE'],
    ['hi', 2, 'गलत'],
    ['ko', 2, '오답']
  ]) {
    let clock = 1000;
    const s = createSoloSession({ language, level, wordCount: 2, screenCount: 4, overlapEnabled: true }, { random: () => 0.3, now: () => clock });
    const st = s.getState();
    assert.equal(st.phase, 'playing');
    assert.equal(st.language, language);
    assert.equal(st.screen_count, 4);
    assert.ok(Array.isArray(st.fragment) && st.fragment.length > 0);
    const miss = s.submitGuess(wrongGuess);
    assert.equal(miss.correct, false);
    assert.equal(miss.state.score, -1);
    const empty = s.submitGuess('');
    assert.equal(empty.correct, false);
    assert.equal(empty.state.score, -2);
    const skipped = s.skipWord();
    assert.equal(skipped.phase, 'revealed');
    assert.equal(skipped.score, -2);
    assert.equal(combineFragments(skipped.fragments).length, skipped.fragments[0].length);
  }
});

test('solo auto-progression triggers level announcement and one-word screen override reverts', () => {
  let clock = 1000;
  const s = createSoloSession({ language: 'en', level: 2, wordCount: 3, screenCount: 5, progressionMode: 'auto', progressionInterval: 1 }, { random: () => 0.25, now: () => clock });
  s.updateNextSettings({ screenCountOverride: 3 });
  s.skipWord();
  const st2 = s.nextWord();
  assert.equal(st2.phase, 'level_announce');
  assert.equal(st2.level, 3);
  assert.equal(st2.screen_count, 3);
  const stPlay = s.startRound();
  assert.equal(stPlay.phase, 'playing');
  s.skipWord();
  const st3 = s.nextWord();
  assert.equal(st3.phase, 'level_announce');
  assert.equal(st3.level, 4);
  assert.equal(st3.screen_count, 5);
});

test('solo unsolved-word timeout and 2-hour match limit behave per rules', () => {
  let clock = 1000;
  const s = createSoloSession({ language: 'en', level: 2, wordCount: 5, unsolvedSeconds: 30 }, { random: () => 0.25, now: () => clock });
  clock += 30000;
  assert.equal(s.tick().phase, 'revealed');
  clock += 2 * 60 * 60 * 1000;
  const ended = s.tick();
  assert.equal(ended.phase, 'ended');
  assert.equal(ended.end_reason, 'completed_time_limit');
});
