/** Thin client for the authenticated Supabase multiplayer & platform RPCs.
 * Authorization, clocks, game state and answer secrecy belong to the server.
 */
export class RoomError extends Error {
  constructor(code = 'unavailable', message = 'Room request failed. Please try again.') {
    super(message);
    this.code = code;
  }
}

export function getClientSessionId() {
  try {
    const key = 'ngame_client_tab_session_id';
    let sid = sessionStorage.getItem(key);
    if (!sid) {
      sid = typeof crypto?.randomUUID === 'function'
        ? crypto.randomUUID()
        : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(key, sid);
    }
    return sid;
  } catch {
    return `mem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function createRoomClient(supabase) {
  if (!supabase || typeof supabase.rpc !== 'function') throw new TypeError('Supabase client required');

  async function call(name, args = {}) {
    const { data, error } = await supabase.rpc(name, args);
    const safeCodes = new Set([
      'seat_in_use', 'seat_expired', 'stale', 'cooldown',
      'queued', 'not_queued', 'expired', 'not_eligible', 'rate_limited', 'mfa_required',
      'room_closed', 'room_full', 'active_match_conflict', 'wrong_game'
    ]);
    if (error) {
      const msg = String(error.message || '');
      if (msg.includes('MFA required')) throw new RoomError('mfa_required', 'Multi-factor authentication is required.');
      throw new RoomError('unavailable', msg.includes('Fragment count') ? msg : undefined);
    }
    if (data?.error && data?.ok !== false) {
      const friendly = data.error === 'wrong_game'
        ? `That room belongs to ${data.actual_game_type === 'building_fence' ? 'Building a Fence' : 'Mix & Match'}.`
        : data.message;
      throw new RoomError(safeCodes.has(data.error) ? data.error : 'unavailable', friendly);
    }
    return data;
  }

  return Object.freeze({
    // Rooms
    create: () => call('create_game_room', {}),
    createFenceRoom: () => call('create_fence_room', {}),
    join: (code, expectedGameType = null) => {
      const normalized = typeof code === 'string' ? code.trim().toUpperCase() : '';
      if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new TypeError('Invalid room code');
      const payload = expectedGameType ? { room_code: normalized, expected_game_type: expectedGameType } : { room_code: normalized };
      return call('join_game_room', payload);
    },
    view: roomId => call('get_game_room', { room_id: roomId }),
    leave: roomId => call('leave_game_room', { room_id: roomId }),
    getMyRooms: () => call('get_my_rooms', {}),
    kickMember: (roomId, targetUsername) => call('kick_room_member', { room_id: roomId, target_username: targetUsername }),

    // Matches (Mix & Match)
    startMatch: (roomId, settings) => call('start_game_match', { room_id: roomId, settings }),
    // Matches & Solo (Building a Fence)
    startFenceMatch: (roomId, settings) => call('start_fence_match', { room_id: roomId, settings }),
    getFenceSoloStats: () => call('get_fence_solo_stats', {}),
    recordFenceSoloCompletion: payload => call('record_fence_solo_completion', { payload }),
    getFenceProfileStats: () => call('get_fence_profile_stats', {}),
    getMatch: matchId => call('get_game_match', { match_id: matchId }),
    getRound: matchId => call('get_game_round', { match_id: matchId }),
    roomMatch: roomId => call('get_room_match', { room_id: roomId }),
    nextWord: matchId => call('next_game_word', { match_id: matchId }),
    startRound: matchId => call('start_game_round', { match_id: matchId }),
    updateMatchSettings: (matchId, settings) => call('update_match_settings', { match_id: matchId, settings }),
    endMatch: matchId => call('end_game_match', { match_id: matchId }),
    transferSeat: matchId => call('transfer_game_seat', { match_id: matchId }),
    getWordCounts: () => call('get_available_word_counts', {}),
    action: (matchId, expectedVersion, action, answer) => {
      if (!['raise', 'withdraw', 'answer', 'skip', 'end'].includes(action)) throw new TypeError('Invalid action');
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new TypeError('Invalid version');
      if (action === 'answer' && (typeof answer !== 'string' || answer.length > 100)) throw new TypeError('Invalid answer');
      return call('game_action', {
        match_id: matchId,
        expected_version: expectedVersion,
        action_type: action,
        submitted_answer: action === 'answer' ? answer : null
      });
    },

    // Solo history (registered users only) & Profile
    recordSoloMatch: payload => call('record_solo_match', { payload }),
    getProfile: () => call('get_my_profile', {}),
    updateProfile: payload => call('update_my_profile', { payload }),
    getHistory: () => call('get_my_history', {}),

    // Invitations & Persistent Notifications
    searchPlayers: queryText => call('search_players', { query_text: queryText }),
    sendInvitation: (roomId, targetUsername) => call('send_room_invitation', { room_id: roomId, target_username: targetUsername }),
    getInvitations: () => call('get_my_invitations', {}),
    dismissInvitation: (invitationId, newStatus = 'dismissed') => call('dismiss_room_invitation', { invitation_id: invitationId, new_status: newStatus }),
    respondInvitation: (invitationId, decision) => call('respond_room_invitation', { invitation_id: invitationId, decision }),
    getNotifications: () => call('get_my_notifications', {}),
    markNotificationRead: notificationId => call('mark_notification_read', { notification_id: notificationId }),
    markAllNotificationsRead: () => call('mark_all_notifications_read', {}),

    // Admin (requires is_admin + aal2 MFA)
    adminOverview: () => call('admin_get_overview', {}),
    adminEndMatch: matchId => call('admin_end_match', { match_id: matchId }),
    adminSweepDue: () => call('admin_sweep_due', {}),
    adminListWords: (lang, lvl) => call('admin_list_words', { lang, lvl }),
    adminToggleWord: (wordId, disableWord) => call('admin_toggle_word', { word_id: wordId, disable_word: disableWord })
  });
}
