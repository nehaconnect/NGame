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
  let checkingRoom = false;
  let rosterTicks = 0;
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
        item.textContent = `${member.username}${member.is_host ? ' (host)' : ''}${member.is_online === false ? ' · offline' : ''}`;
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
        disposeMatch = mountMatchView(matchArea, rooms, found.match_id, { isHost: found.is_host, onReturn: () => {
          disposeMatch(); matchArea.textContent = ''; activeMatchId = null;
          matchControls.hidden = false; matchStatus.textContent = 'Back in the waiting room.';
        } });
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
          const fields = [label, words];
          function numberField(id, text, min, max, value) {
            const fieldLabel = document.createElement('label'); fieldLabel.htmlFor = id; fieldLabel.textContent = text;
            const field = document.createElement('input'); field.id = id; field.type = 'number'; field.min = String(min); field.max = String(max); field.value = String(value);
            fields.push(fieldLabel, field); return field;
          }
          const level = numberField('match-level','Starting level (currently available: 2)',2,2,2);
          const screens = numberField('match-screens','Screens per word',2,10,5);
          const duration = numberField('match-duration','Seconds per screen',1,10,2);
          const answerTime = numberField('match-answer-time','Seconds to answer',5,30,15);
          const languageLabel = document.createElement('label'); languageLabel.htmlFor = 'match-language'; languageLabel.textContent = 'Language';
          const language = document.createElement('select'); language.id = 'match-language';
          for (const [value, name, enabled] of [['en','English',true],['es','Spanish',true],['hi','Hindi — unavailable',false],['ko','Korean — unavailable',false]]) {
            const option = document.createElement('option'); option.value = value; option.textContent = name; option.disabled = !enabled; language.append(option);
          }
          language.value = 'en'; fields.push(languageLabel,language);
          const start = document.createElement('button'); start.className = 'btn pink full'; start.textContent = 'Start game';
          start.addEventListener('click', async () => {
            const settings = {word_count:Number(words.value),level:Number(level.value),screen_count:Number(screens.value),screen_seconds:Number(duration.value),answer_seconds:Number(answerTime.value),language:language.value};
            if (!Number.isInteger(settings.word_count) || settings.word_count < 1 || settings.word_count > 50 ||
                settings.level !== 2 ||
                !Number.isInteger(settings.screen_count) || settings.screen_count < 2 || settings.screen_count > 10 ||
                !Number.isInteger(settings.screen_seconds) || settings.screen_seconds < 1 || settings.screen_seconds > 10 ||
                !Number.isInteger(settings.answer_seconds) || settings.answer_seconds < 5 || settings.answer_seconds > 30 ||
                !['en','es'].includes(settings.language)) { matchStatus.textContent = 'Check the match settings and try again.'; return; }
            start.disabled = true;
            try { await rooms.startMatch(currentRoom.id, settings); await discoverMatch(); }
            catch { matchStatus.textContent = 'Could not start the match. Check players and settings.'; }
            finally { if (!disposed) start.disabled = false; }
          });
          matchControls.append(...fields, start);
        }
        try { await discoverMatch(); } catch { matchStatus.textContent = 'Could not check the current match.'; }
      }
      status.textContent = Array.isArray(result.members) ? 'Room connected.' : 'Room connected. Refresh to load the player list.';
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
    if (!currentRoom || pending || disposed || activeMatchId || checkingRoom) return;
    checkingRoom = true;
    try {
      if (++rosterTicks >= 7) {
        rosterTicks = 0;
        const result = await rooms.view(currentRoom.id);
        if (disposed || result?.id !== currentRoom?.id) return;
        currentRoom = result;
        showRoster(result);
      }
      await discoverMatch();
    } catch { if (!disposed) matchStatus.textContent = 'Connection interrupted. Retrying…'; }
    finally { checkingRoom = false; }
  }, 1500) : null;
  return () => { disposed = true; disposeMatch(); if (timer !== null) cancel(timer); };
}
