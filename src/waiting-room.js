import { createRoomClient } from './room-client.js';
import { mountMatchView } from './match-view.js';

// Development-only room UI; the backend still needs security review and grants.
export function mountWaitingRoom(container, supabase, { enableMatches = false, userId = null, schedule = setInterval, cancel = clearInterval } = {}) {
  const rooms = createRoomClient(supabase);
  let disposed = false;
  let pending = false;
  let currentRoom = null;
  let disposeMatch = () => {};
  let activeMatchId = null;
  const heading = document.createElement('h3');
  heading.textContent = 'Waiting room';
  const status = document.createElement('p');
  status.className = 'muted small';
  status.setAttribute('role', 'status');
  const create = document.createElement('button');
  create.className = 'btn primary full';
  create.textContent = 'Create room';
  const form = document.createElement('form');
  const label = document.createElement('label');
  label.textContent = 'Room code';
  label.htmlFor = 'room-code';
  const input = document.createElement('input');
  input.id = 'room-code';
  input.maxLength = 6;
  input.autocomplete = 'off';
  input.required = true;
  const join = document.createElement('button');
  join.type = 'submit';
  join.className = 'btn ghost full';
  join.textContent = 'Join room';
  const refresh = document.createElement('button');
  refresh.className = 'btn ghost full';
  refresh.textContent = 'Refresh room';
  refresh.hidden = true;
  const copy = document.createElement('button');
  copy.className = 'btn ghost full';
  copy.textContent = 'Copy room code';
  copy.hidden = true;
  const details = document.createElement('div');
  const matchControls = document.createElement('section');
  const matchStatus = document.createElement('p'); matchStatus.setAttribute('role', 'status');
  const matchArea = document.createElement('section');
  if (enableMatches) container.append(matchStatus);
  form.append(label, input, join);
  container.append(heading, status, create, form, refresh, copy, details, matchControls, matchArea);

  function showRoster(result) {
    details.textContent = `Room ${result.code.toUpperCase()}${Array.isArray(result.members) ? ` · ${result.members.length} of 12 players` : ''}`;
    if (Array.isArray(result.members)) {
      const list = document.createElement('ul');
      for (const member of result.members) {
        if (!member || typeof member.username !== 'string') continue;
        const item = document.createElement('li');
        item.textContent = `${member.username}${member.is_host ? ' (host)' : ''}`;
        list.append(item);
      }
      details.append(list);
    }
  }

  async function discoverMatch() {
    if (!enableMatches || !currentRoom || disposed) return;
    const found = await rooms.roomMatch(currentRoom.id);
    if (disposed) return;
    if (found?.state === 'playing' && typeof found.match_id === 'string') {
      if (activeMatchId !== found.match_id) {
        disposeMatch(); matchArea.textContent = '';
        activeMatchId = found.match_id;
        disposeMatch = mountMatchView(matchArea, rooms, found.match_id, { isHost: found.is_host });
      }
      matchStatus.textContent = 'Match joined.';
      matchControls.hidden = true;
    } else if (found?.state === 'late_joiner') matchStatus.textContent = 'A match is in progress. You can join the next one.';
  }

  async function perform(operation) {
    if (pending || disposed) return;
    pending = true;
    create.disabled = join.disabled = refresh.disabled = true;
    status.textContent = 'Connecting…';
    try {
      let result = await operation();
      if (disposed) return;
      if (!result || typeof result.id !== 'string' || typeof result.code !== 'string') throw new Error('Invalid room response');
      if (!Array.isArray(result.members)) {
        // Room creation/join may succeed even if this separate refresh fails.
        // Keep the room code available rather than prompting another creation.
        try {
          const roster = await rooms.view(result.id);
          if (roster?.id === result.id && Array.isArray(roster.members)) result = roster;
        } catch { /* A manual refresh can retry. */ }
      }
      if (disposed) return;
      currentRoom = result;
      showRoster(result);
      refresh.hidden = false;
      copy.hidden = false;
      if (enableMatches) {
        matchControls.textContent = '';
        if (result.host_id === userId) {
          const label = document.createElement('label'); label.textContent = 'Words per match'; label.htmlFor = 'match-words';
          const words = document.createElement('input'); words.id = 'match-words'; words.type = 'number'; words.min = '1'; words.max = '50'; words.value = '10';
          const start = document.createElement('button'); start.className = 'btn pink full'; start.textContent = 'Start game';
          start.addEventListener('click', async () => {
            const count = Number(words.value);
            if (!Number.isInteger(count) || count < 1 || count > 50) { matchStatus.textContent = 'Choose between 1 and 50 words.'; return; }
            start.disabled = true;
            try { await rooms.startMatch(currentRoom.id, { word_count: count }); await discoverMatch(); }
            catch { matchStatus.textContent = 'Could not start the match. Check players and settings.'; }
            finally { if (!disposed) start.disabled = false; }
          });
          matchControls.append(label, words, start);
        }
        try { await discoverMatch(); } catch { matchStatus.textContent = 'Could not check the current match.'; }
      }
      status.textContent = Array.isArray(result.members) ? 'Room connected. Match gameplay is still in development.' : 'Room connected. Refresh to load the player list; match gameplay is still in development.';
    } catch {
      if (!disposed) status.textContent = 'Could not connect to this room. Check the code and try again.';
    } finally {
      pending = false;
      if (!disposed) create.disabled = join.disabled = refresh.disabled = false;
    }
  }
  create.addEventListener('click', () => perform(() => rooms.create()));
  form.addEventListener('submit', event => { event.preventDefault(); perform(() => rooms.join(input.value)); });
  refresh.addEventListener('click', () => { if (currentRoom) perform(() => rooms.view(currentRoom.id)); });
  copy.addEventListener('click', async () => {
    if (!currentRoom || disposed) return;
    try { await navigator.clipboard.writeText(currentRoom.code.toUpperCase()); if (!disposed) status.textContent = 'Room code copied.'; }
    catch { if (!disposed) status.textContent = 'Copy unavailable. Select the displayed room code instead.'; }
  });
  const timer = enableMatches ? schedule(async () => {
    if (!currentRoom || pending || disposed || activeMatchId) return;
    try {
      const result = await rooms.view(currentRoom.id);
      if (disposed || result?.id !== currentRoom?.id) return;
      currentRoom = result;
      showRoster(result);
      await discoverMatch();
    } catch { if (!disposed) matchStatus.textContent = 'Connection interrupted. Retrying…'; }
  }, 10000) : null;
  return () => { disposed = true; disposeMatch(); if (timer !== null) cancel(timer); };
}
