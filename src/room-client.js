/** Thin client for the authenticated multiplayer endpoint.
 * Authorization, clocks, game state and answer secrecy belong to the server.
 */
export class RoomError extends Error {
  constructor(code = 'unavailable') { super('Room request failed. Please try again.'); this.code = code; }
}
export function createRoomClient(supabase) {
  if (!supabase || typeof supabase.rpc !== 'function') throw new TypeError('Supabase client required');
  async function call(name, args) {
    const { data, error } = await supabase.rpc(name, args);
    const safeCodes = new Set(['seat_in_use','seat_expired','stale','cooldown','queued','not_queued','expired','not_eligible']);
    if (error || data?.error) throw new RoomError(safeCodes.has(data?.error) ? data.error : 'unavailable');
    return data;
  }
  return Object.freeze({
    create: () => call('create_game_room', {}),
    join: code => {
      const normalized = typeof code === 'string' ? code.trim().toUpperCase() : '';
      if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new TypeError('Invalid room code');
      return call('join_game_room', { room_code: normalized });
    },
    view: roomId => call('get_game_room', { room_id: roomId }),
    startMatch: (roomId, settings) => call('start_game_match', { room_id: roomId, settings }),
    getMatch: matchId => call('get_game_match', { match_id: matchId }),
    getRound: matchId => call('get_game_round', { match_id: matchId }),
    roomMatch: roomId => call('get_room_match', { room_id: roomId }),
    nextWord: matchId => call('next_game_word', { match_id: matchId }),
    endMatch: matchId => call('end_game_match', { match_id: matchId }),
    transferSeat: matchId => call('transfer_game_seat', { match_id: matchId }),
    action: (matchId, expectedVersion, action, answer) => {
      if (!['raise', 'withdraw', 'answer', 'skip', 'end'].includes(action)) throw new TypeError('Invalid action');
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new TypeError('Invalid version');
      if (action === 'answer' && (typeof answer !== 'string' || answer.length > 100)) throw new TypeError('Invalid answer');
      return call('game_action', { match_id: matchId, expected_version: expectedVersion, action_type: action, submitted_answer: action === 'answer' ? answer : null });
    }
  });
}
