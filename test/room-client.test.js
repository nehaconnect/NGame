import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomClient } from '../src/room-client.js';

test('room calls use the authenticated Supabase client without caller-supplied identities', async () => {
  const calls = [];
  const client = createRoomClient({ rpc: async (name, args) => { calls.push({ name, args }); return { data: { ok: true }, error: null }; } });
  await client.join(' abc234 ');
  await client.action('room-id', 7, 'answer', 'cat');
  await client.startMatch('room-id', { word_count: 10 });
  assert.deepEqual(calls[0], { name: 'join_game_room', args: { room_code: 'ABC234' } });
  assert.deepEqual(calls[1], { name: 'game_action', args: { match_id: 'room-id', expected_version: 7, action_type: 'answer', submitted_answer: 'cat' } });
  assert.equal('actorId' in calls[1].args, false);
  assert.deepEqual(calls[2], { name: 'start_game_match', args: { room_id: 'room-id', settings: { word_count: 10 } } });
});

test('invalid input and server errors fail safely', async () => {
  const client = createRoomClient({ rpc: async () => ({ error: { message: 'private internal details' } }) });
  assert.throws(() => client.join('short'), /Invalid room code/);
  assert.throws(() => client.action('room', -1, 'raise'), /Invalid version/);
  await assert.rejects(client.create(), error => error.message === 'Room request failed. Please try again.');
  const rejected = createRoomClient({ rpc: async () => ({ data: { error: 'unavailable' }, error: null }) });
  await assert.rejects(rejected.join('ABC123'), /Room request failed/);
  const occupied = createRoomClient({ rpc: async () => ({ data: { error: 'seat_in_use' }, error: null }) });
  await assert.rejects(occupied.getRound('match'), error => error.code === 'seat_in_use');
});
