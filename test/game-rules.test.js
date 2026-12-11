import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, act, playerView } from '../src/game-rules.js';

const setup = () => createMatch({ roomId: 'room1', hostId: 'alice', players: ['alice', 'bob'], word: 'CAT', bitmap: [[true,true,true],[true,true,true]], fragments: 3, random: () => 0.4 });
const action = (state, actorId, type, options = {}) => act(state, { roomId:'room1', actorId, type, now:1000, expectedVersion:state.version, ...options });

test('isolates rooms, members, host powers and optimistic versions', () => {
  const state = setup();
  assert.throws(() => action(state, 'mallory', 'raise'), /Forbidden/);
  assert.throws(() => action(state, 'alice', 'raise', { roomId: 'room2' }), /Forbidden/);
  assert.throws(() => action(state, 'bob', 'skip'), /Forbidden/);
  assert.throws(() => action(state, 'alice', 'raise', { expectedVersion: 9 }), /Stale/);
  assert.throws(() => playerView(state, 'mallory', 0), /Forbidden/);
  assert.equal(playerView(state, 'alice', 0).answer, null);
  assert.equal('fragments' in playerView(state, 'alice', 0), false);
});

test('orders turns, applies cooldown, then scores and reveals once', () => {
  let state = setup();
  state = action(state, 'bob', 'raise');
  state = action(state, 'alice', 'raise');
  assert.throws(() => action(state, 'alice', 'answer', { answer:'CAT' }), /turn/);
  state = action(state, 'bob', 'answer', { answer:'DOG' });
  assert.throws(() => action(state, 'bob', 'raise'), /eligible/);
  state = action(state, 'alice', 'answer', { answer:'cat' });
  assert.equal(state.scores.alice, 3);
  assert.equal(playerView(state, 'bob', 0).answer, 'CAT');
  assert.throws(() => action(state, 'alice', 'answer', { answer:'CAT' }), /turn/);
});
