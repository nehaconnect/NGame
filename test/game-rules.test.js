import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, act, playerView, expireAnswer } from '../src/game-rules.js';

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

test('server deadlines expire turns without point deduction and withdrawal advances queue', () => {
  let state = setup();
  state = action(state, 'bob', 'raise');
  state = action(state, 'alice', 'raise');
  assert.equal(state.answerDeadline, 16000);
  assert.throws(() => action(state, 'bob', 'answer', { answer: 'CAT', now: 16000 }), /deadline/);
  state = expireAnswer(state, 16000);
  assert.equal(state.scores.bob, 0);
  assert.equal(state.cooldowns.bob, 46000);
  assert.equal(state.queue[0], 'alice');
  assert.equal(state.answerDeadline, 31000);
  state = action(state, 'alice', 'withdraw', { now: 16001 });
  assert.equal(state.answerDeadline, null);
  assert.equal(state.scores.alice, 0);
});

test('orders turns, applies cooldown, then scores and reveals once', () => {
  let state = setup();
  state = action(state, 'bob', 'raise');
  state = action(state, 'alice', 'raise');
  assert.throws(() => action(state, 'alice', 'answer', { answer:'CAT' }), /turn/);
  state = action(state, 'bob', 'answer', { answer:'DOG' });
  assert.equal(state.scores.bob, -1);
  assert.throws(() => action(state, 'bob', 'raise'), /eligible/);
  state = action(state, 'alice', 'answer', { answer:'cat' });
  assert.equal(state.scores.alice, 3);
  assert.equal(playerView(state, 'bob', 0).answer, 'CAT');
  assert.throws(() => action(state, 'alice', 'answer', { answer:'CAT' }), /turn/);
});

test('empty answers are incorrect and player capacity is twelve', () => {
  let state = setup();
  state = action(state, 'bob', 'raise');
  state = action(state, 'bob', 'answer', { answer: '' });
  assert.equal(state.scores.bob, -1);
  const players = Array.from({ length: 12 }, (_, i) => `player${i}`);
  assert.doesNotThrow(() => createMatch({ roomId:'r', hostId:players[0], players, word:'CAT', bitmap:[[true,true,true]], fragments:2 }));
  assert.throws(() => createMatch({ roomId:'r', hostId:players[0], players:[...players,'extra'], word:'CAT', bitmap:[[true,true,true]], fragments:2 }));
});

test('server match creates fragments from a Spanish word without losing accents', () => {
  let state = createMatch({ roomId:'r', hostId:'alice', players:['alice'], word:'niño', language:'es', random:() => 0.25 });
  state = act(state, {roomId:'r',actorId:'alice',type:'raise',now:1,expectedVersion:0});
  state = act(state, {roomId:'r',actorId:'alice',type:'answer',answer:'NINO',now:2,expectedVersion:1});
  assert.equal(state.scores.alice,-1);
  assert.equal(state.phase,'playing');
});

test('case expansion does not silently accept a different answer', () => {
  let state = createMatch({ roomId:'r', hostId:'alice', players:['alice'], word:'SS', language:'en', random:() => 0.25 });
  state = act(state, {roomId:'r',actorId:'alice',type:'raise',now:1,expectedVersion:0});
  state = act(state, {roomId:'r',actorId:'alice',type:'answer',answer:'ß',now:2,expectedVersion:1});
  assert.equal(state.scores.alice,-1);
});
