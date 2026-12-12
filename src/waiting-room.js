import { createRoomClient } from './room-client.js';
import { mountMatchView } from './match-view.js';
import { icon, mixMatchIconSvg, fenceIconSvg } from './icons.js';
import { esc } from './escape.js';
import { DIFFICULTIES } from './games/fence/engine.js';
import { getFencePuzzlesByDifficulty } from './games/fence/puzzles.js';
import { renderFenceMatchView } from './games/fence/fence-match-view.js';
import { renderFenceTutorialModal } from './games/fence/tutorial.js';

const LANGUAGE_INFO = [
  { code: 'en', name: 'English', levels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
  { code: 'es', name: 'Spanish / Español', levels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
  { code: 'hi', name: 'Hindi / हिन्दी', levels: [1, 2, 3, 4, 5] },
  { code: 'ko', name: 'Korean / 한국어', levels: [1, 2, 3, 4, 5] }
];

export function mountWaitingRoom(container, supabase, {
  enableMatches = false,
  userId = null,
  initialCode = '',
  gameFilter = null,
  preferredInput = 'keyboard',
  onChangePreferredInput = () => {},
  schedule = setInterval,
  cancel = clearInterval,
  onOpenRules = () => {},
  onBackToCatalogue = null,
  onLeaveRoom = null
} = {}) {
  const rooms = createRoomClient(supabase);
  let disposed = false;
  let pending = false;
  let currentRoom = null;
  let myRoomsList = [];
  let disposeMatch = () => {};
  let activeMatchId = null;
  let checkingRoom = false;
  let rosterTicks = 0;
  let lastRosterSig = '';
  let wordCounts = null;
  let showSettingsModal = false;
  let showInviteModal = false;
  let inviteSearchResults = [];
  let selectedCreateGame = gameFilter || 'mix_match';

  const fenceSettingsState = {
    difficulty: 'beginner',
    puzzle_id: ''
  };

  const settingsState = {
    language: 'en',
    word_count: 10,
    level: 2, // Level 2 remains default unless explicitly switched to L1 or L3+
    progression_mode: 'auto',
    progression_interval: 7,
    screen_count: 5,
    screen_seconds: 2,
    overlap_enabled: false,
    answer_seconds: 15,
    unsolved_seconds: 180
  };

  container.innerHTML = '';
  const root = document.createElement('div');
  const lobbyWrap = document.createElement('div');
  const statusEl = document.createElement('p');
  statusEl.className = 'muted small';
  statusEl.setAttribute('role', 'status');

  // --- STATE A: Before joining or creating a room ---
  const preRoomSection = document.createElement('div');
  preRoomSection.className = 'pre-room-stage';

  const entryPanel = document.createElement('div');
  entryPanel.className = 'room-columns';

  const createCard = document.createElement('div');
  createCard.className = 'panel panel-cyan';
  createCard.innerHTML = `
    <span class="eyebrow">Host a Private Room</span>
    <h2 style="margin:6px 0 8px;">Create Waiting Room</h2>
    <p class="muted small">Generate a 6-character code for up to 12 players. Choose which game this private room will play.</p>
    <div class="field" style="margin:10px 0 14px;">
      <span class="field-label">Room Game</span>
      <div class="segmented" id="create-game-seg">
        <button type="button" class="seg-btn ${selectedCreateGame === 'mix_match' ? 'active' : ''}" data-create-game="mix_match">Mix &amp; Match</button>
        <button type="button" class="seg-btn ${selectedCreateGame === 'building_fence' ? 'active' : ''}" data-create-game="building_fence">Building a Fence</button>
      </div>
    </div>
  `;
  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.className = 'btn btn-cyan btn-full';
  createBtn.textContent = 'Create Room';
  createCard.append(createBtn);
  createCard.querySelectorAll('[data-create-game]').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedCreateGame = btn.dataset.createGame;
      createCard.querySelectorAll('[data-create-game]').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  const joinCard = document.createElement('div');
  joinCard.className = 'panel panel-purple';
  joinCard.innerHTML = `
    <span class="eyebrow">Join Friends</span>
    <h2 style="margin:6px 0 8px;">Enter Room Code</h2>
    <p class="muted small">Codes are 6 letters or digits. Membership is verified server-side.</p>
  `;
  const joinForm = document.createElement('form');
  const codeField = document.createElement('div');
  codeField.className = 'field';
  const codeLabel = document.createElement('label');
  codeLabel.htmlFor = 'room-code';
  codeLabel.textContent = 'Room code';
  const codeInput = document.createElement('input');
  codeInput.id = 'room-code';
  codeInput.className = 'input mono';
  codeInput.maxLength = 6;
  codeInput.autocomplete = 'off';
  codeInput.required = true;
  codeInput.placeholder = 'e.g. NP7K49';
  if (initialCode) codeInput.value = initialCode.toUpperCase().slice(0, 6);
  codeField.append(codeLabel, codeInput);
  const joinBtn = document.createElement('button');
  joinBtn.type = 'submit';
  joinBtn.className = 'btn btn-purple btn-full';
  joinBtn.textContent = 'Join Room';
  joinForm.append(codeField, joinBtn);
  joinCard.append(joinForm);
  entryPanel.append(createCard, joinCard);

  const myRoomsCard = document.createElement('div');
  myRoomsCard.className = 'panel';
  myRoomsCard.style.marginTop = '16px';
  myRoomsCard.hidden = true;
  preRoomSection.append(entryPanel, myRoomsCard);

  // --- STATE B: Inside an active Waiting Room ---
  const activeRoomSection = document.createElement('div');
  activeRoomSection.hidden = true;

  const roomHeader = document.createElement('div');
  roomHeader.className = 'match-header';
  const roomTitle = document.createElement('div');
  roomTitle.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;">
      ${mixMatchIconSvg('icon-mm-mark')}
      <div>
        <span class="eyebrow">Mix &amp; Match · Waiting Room</span>
        <h2 style="margin:2px 0 0;">Waiting Room</h2>
      </div>
    </div>
  `;
  const roomHeaderBtns = document.createElement('div');
  roomHeaderBtns.className = 'controls-bar';
  roomHeaderBtns.style.marginTop = '0';
  const rulesBtn = document.createElement('button');
  rulesBtn.type = 'button';
  rulesBtn.className = 'btn btn-ghost btn-sm';
  rulesBtn.innerHTML = `${icon('help')} Game Rules`;
  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'btn btn-ghost btn-sm';
  settingsBtn.innerHTML = `${icon('settings')} Game Settings`;
  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'btn btn-ghost btn-sm';
  refreshBtn.textContent = 'Refresh';
  const leaveBtn = document.createElement('button');
  leaveBtn.type = 'button';
  leaveBtn.className = 'btn btn-danger btn-sm';
  leaveBtn.textContent = 'Leave Room';
  roomHeaderBtns.append(rulesBtn, settingsBtn, refreshBtn, leaveBtn);
  roomHeader.append(roomTitle, roomHeaderBtns);

  const roomColumns = document.createElement('div');
  roomColumns.className = 'room-columns';

  const codeCard = document.createElement('div');
  codeCard.className = 'panel panel-cyan';
  const codeCardTitle = document.createElement('h3');
  codeCardTitle.style.marginTop = '0';
  codeCardTitle.textContent = 'Room Code';
  const codeBox = document.createElement('div');
  codeBox.className = 'room-code-box';
  const codeText = document.createElement('span');
  codeText.className = 'room-code-text';
  const copyCodeBtn = document.createElement('button');
  copyCodeBtn.type = 'button';
  copyCodeBtn.className = 'btn btn-ghost btn-sm';
  copyCodeBtn.innerHTML = `${icon('copy')} Copy`;
  codeBox.append(codeText, copyCodeBtn);
  const inviteBtn = document.createElement('button');
  inviteBtn.type = 'button';
  inviteBtn.className = 'btn btn-magenta btn-full';
  inviteBtn.textContent = 'Invite Players';
  const copyLinkBtn = document.createElement('button');
  copyLinkBtn.type = 'button';
  copyLinkBtn.className = 'btn btn-ghost btn-full';
  copyLinkBtn.style.marginTop = '8px';
  copyLinkBtn.innerHTML = `${icon('link')} Copy Invitation Link`;
  const matchStatusEl = document.createElement('p');
  matchStatusEl.className = 'muted small';
  matchStatusEl.setAttribute('role', 'status');
  matchStatusEl.style.marginTop = '12px';
  codeCard.append(codeCardTitle, codeBox, inviteBtn, copyLinkBtn, matchStatusEl);

  const rosterCard = document.createElement('div');
  rosterCard.className = 'panel panel-magenta';
  const rosterHeading = document.createElement('h3');
  rosterHeading.style.marginTop = '0';
  const rosterDetails = document.createElement('div');
  rosterCard.append(rosterHeading, rosterDetails);

  roomColumns.append(codeCard, rosterCard);

  const configSummaryCard = document.createElement('div');
  configSummaryCard.className = 'panel panel-purple';
  configSummaryCard.style.marginTop = '16px';
  const matchControls = document.createElement('div');
  configSummaryCard.append(matchControls);

  activeRoomSection.append(roomHeader, roomColumns, configSummaryCard);

  const modalHost = document.createElement('div');
  const matchArea = document.createElement('section');

  lobbyWrap.append(statusEl, preRoomSection, activeRoomSection);
  root.append(lobbyWrap, matchArea, modalHost);
  container.append(root);

  function setRoomStage(inRoom) {
    preRoomSection.hidden = inRoom;
    activeRoomSection.hidden = !inRoom;
  }

  function isHostOf(room) {
    if (!room) return false;
    if (typeof room.is_host === 'boolean') return room.is_host;
    if (room.host_id && userId) return room.host_id === userId;
    if (Array.isArray(room.members)) return room.members.some(m => m.is_you && m.is_host);
    return false;
  }

  function getWordMeta(lang, lvl) {
    if (Array.isArray(wordCounts)) {
      const entry = wordCounts.find(w => w.language === lang && Number(w.level) === Number(lvl));
      if (entry) return { count: Number(entry.count) || 0, minFilled: Number(entry.min_filled_cells) || 10 };
      return { count: 0, minFilled: 0 };
    }
    const fallback = LANGUAGE_INFO.find(l => l.code === lang);
    const has = fallback ? fallback.levels.includes(Number(lvl)) : false;
    return { count: has ? 12 : 0, minFilled: 10 };
  }

  function levelHasWords(lang, lvl) {
    return getWordMeta(lang, lvl).count > 0;
  }

  function maxScreensForSettings(lang, lvl, overlap) {
    if (overlap) return 10;
    const { minFilled } = getWordMeta(lang, lvl);
    return minFilled > 0 ? Math.max(2, Math.min(10, minFilled)) : 10;
  }

  function updateRoomHeaderBrand(room) {
    const isFence = room?.game_type === 'building_fence';
    roomTitle.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        ${isFence ? fenceIconSvg('icon-mm-mark') : mixMatchIconSvg('icon-mm-mark')}
        <div>
          <span class="eyebrow">${isFence ? 'Building a Fence' : 'Mix &amp; Match'} · Waiting Room</span>
          <h2 style="margin:2px 0 0;">Waiting Room</h2>
        </div>
      </div>
    `;
  }

  function renderMyRooms() {
    if (currentRoom || !myRoomsList.length) {
      myRoomsCard.hidden = true;
      myRoomsCard.innerHTML = '';
      return;
    }
    myRoomsCard.hidden = false;
    myRoomsCard.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
        <h3 style="margin:0;">Your Active Waiting Rooms</h3>
        <span class="small muted">Belong to multiple waiting rooms; 1 active playing seat at a time.</span>
      </div>
      <div class="roster-list">
        ${myRoomsList.map(r => `
          <div class="roster-item">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <strong class="mono">${esc(r.code)}</strong>
              <span class="pill ${r.game_type === 'building_fence' ? 'purple' : 'cyan'}">${r.game_type === 'building_fence' ? 'Building a Fence' : 'Mix &amp; Match'}</span>
              <span class="pill">${esc(r.member_count)} / 12 Players</span>
              ${r.is_host ? '<span class="pill cyan">Host</span>' : `<span class="small muted">Host: ${esc(r.host_username || '')}</span>`}
              <span class="pill ${r.match_phase === 'waiting' ? '' : 'purple'}">${r.match_phase === 'waiting' ? 'Waiting' : 'Match Active'}</span>
            </div>
            <button type="button" class="btn btn-cyan btn-sm" data-enter-room="${esc(r.room_id)}">Open Room</button>
          </div>
        `).join('')}
      </div>
    `;
    myRoomsCard.querySelectorAll('[data-enter-room]').forEach(btn => {
      btn.addEventListener('click', () => perform(() => rooms.view(btn.dataset.enterRoom)));
    });
  }

  async function refreshMyRooms() {
    if (currentRoom || disposed) return;
    try {
      const list = await rooms.getMyRooms();
      if (!disposed && !currentRoom && Array.isArray(list)) {
        myRoomsList = list;
        renderMyRooms();
      }
    } catch { /* fallback if RPC pending */ }
  }

  function showRoster(result) {
    const members = Array.isArray(result.members) ? result.members : [];
    const amHost = isHostOf(result);
    codeText.textContent = result.code.toUpperCase();
    rosterHeading.textContent = `Players (${members.length} / 12)`;
    rosterDetails.innerHTML = '';
    const list = document.createElement('div');
    list.className = 'roster-list';

    for (const member of members) {
      if (!member || typeof member.username !== 'string') continue;
      const row = document.createElement('div');
      row.className = 'roster-item';

      const left = document.createElement('span');
      left.style.display = 'inline-flex';
      left.style.alignItems = 'center';
      left.style.gap = '9px';
      left.innerHTML = `
        <span class="avatar-dot avatar-sm">${esc(member.username[0].toUpperCase())}</span>
        ${member.is_host ? icon('crown') : ''}
        <strong>${esc(member.username)}</strong>
        ${member.is_host ? '<span class="pill cyan">Host</span>' : ''}
        ${member.is_you ? '<span class="pill">You</span>' : ''}
      `;

      const right = document.createElement('span');
      right.style.display = 'inline-flex';
      right.style.alignItems = 'center';
      right.style.gap = '8px';

      const st = member.status || (member.is_online !== false ? 'online' : 'offline');
      const statusPill = document.createElement('span');
      statusPill.className = `pill ${st === 'online' ? 'success' : st === 'reconnecting' ? 'warning' : ''}`;
      statusPill.innerHTML = `<span class="status-dot ${st}"></span> ${st === 'online' ? 'Online' : st === 'reconnecting' ? 'Reconnecting' : 'Offline'}`;
      right.append(statusPill);

      if (amHost && !member.is_host && !member.is_you) {
        const kickBtn = document.createElement('button');
        kickBtn.type = 'button';
        kickBtn.className = 'btn btn-ghost btn-sm';
        kickBtn.title = `Remove ${member.username} from waiting room`;
        kickBtn.setAttribute('aria-label', `Remove ${member.username}`);
        kickBtn.innerHTML = icon('kick');
        kickBtn.addEventListener('click', async () => {
          kickBtn.disabled = true;
          try {
            const res = await rooms.kickMember(currentRoom.id, member.username);
            if (res?.ok === false) {
              matchStatusEl.textContent = res.error || 'Could not remove player.';
            } else {
              matchStatusEl.textContent = `Removed @${member.username} from waiting room.`;
              const refreshed = await rooms.view(currentRoom.id);
              if (!disposed && refreshed?.id === currentRoom.id) {
                currentRoom = refreshed;
                showRoster(refreshed);
              }
            }
          } catch {
            matchStatusEl.textContent = 'Could not remove player right now.';
          } finally {
            kickBtn.disabled = false;
          }
        });
        right.append(kickBtn);
      }

      row.append(left, right);
      list.append(row);
    }
    rosterDetails.append(list);

    settingsBtn.hidden = !enableMatches || !amHost;
    const onlineCount = members.filter(m => m.is_online !== false).length;
    const sig = `${result.game_type || 'mix_match'}:${amHost}:${members.length}:${onlineCount}:${settingsState.language}:${settingsState.level}:${settingsState.word_count}:${settingsState.screen_count}:${settingsState.screen_seconds}:${settingsState.progression_mode}:${settingsState.progression_interval}:${settingsState.overlap_enabled}:${fenceSettingsState.difficulty}:${fenceSettingsState.puzzle_id}`;
    if (sig !== lastRosterSig) {
      lastRosterSig = sig;
      buildMatchControls(result);
    }
  }

  function buildMatchControls(room) {
    matchControls.innerHTML = '';
    if (!enableMatches) {
      matchControls.innerHTML = '<p class="muted small">Multiplayer preview is disabled in environment settings.</p>';
      return;
    }
    const members = Array.isArray(room.members) ? room.members : [];
    const onlineCount = members.filter(m => m.is_online !== false).length;
    const amHost = isHostOf(room);
    const isFence = room.game_type === 'building_fence';

    const summaryGrid = document.createElement('div');
    summaryGrid.className = 'waiting-settings-bar';
    if (isFence) {
      const fDiff = DIFFICULTIES[fenceSettingsState.difficulty] || DIFFICULTIES.beginner;
      summaryGrid.innerHTML = `
        <div class="ws-chip"><span class="small muted">Game</span><strong>Building a Fence</strong></div>
        <div class="ws-chip"><span class="small muted">Difficulty</span><strong>${esc(fDiff.label)}</strong></div>
        <div class="ws-chip"><span class="small muted">Board Size</span><strong>${fDiff.rows} &times; ${fDiff.cols}</strong></div>
        <div class="ws-chip"><span class="small muted">Puzzle</span><strong>${fenceSettingsState.puzzle_id ? `#${esc(fenceSettingsState.puzzle_id.toUpperCase())}` : 'Random Verified'}</strong></div>
        <div class="ws-chip"><span class="small muted">Shared Hints</span><strong>5 / cycle &middot; Unanimous &middot; 2m CD</strong></div>
      `;
    } else {
      const langObj = LANGUAGE_INFO.find(l => l.code === settingsState.language) || LANGUAGE_INFO[0];
      summaryGrid.innerHTML = `
        <div class="ws-chip"><span class="small muted">Language</span><strong>${esc(langObj.name)}</strong></div>
        <div class="ws-chip"><span class="small muted">Words</span><strong>${settingsState.word_count}</strong></div>
        <div class="ws-chip"><span class="small muted">Start Level</span><strong>Level ${settingsState.level}${settingsState.level === 1 ? ' (1 char)' : ''}</strong></div>
        <div class="ws-chip"><span class="small muted">Fragments</span><strong>${settingsState.screen_count} × ${settingsState.screen_seconds}s</strong></div>
        <div class="ws-chip"><span class="small muted">Progression</span><strong>${settingsState.progression_mode === 'auto' ? `Auto (${settingsState.progression_interval})` : 'Manual'}</strong></div>
      `;
    }
    matchControls.append(summaryGrid);

    const btnRow = document.createElement('div');
    btnRow.className = 'controls-bar';
    btnRow.style.justifyContent = 'space-between';
    btnRow.style.marginTop = '12px';

    const leftBtns = document.createElement('div');
    leftBtns.style.display = 'flex';
    leftBtns.style.gap = '10px';
    leftBtns.style.flexWrap = 'wrap';

    const openRules = document.createElement('button');
    openRules.type = 'button';
    openRules.className = 'btn btn-ghost';
    openRules.innerHTML = `${icon('help')} Game Rules`;
    openRules.addEventListener('click', () => (isFence ? renderFenceTutorialModal() : onOpenRules()));
    leftBtns.append(openRules);

    if (!amHost) {
      const waitBox = document.createElement('div');
      waitBox.className = 'pill purple';
      waitBox.textContent = 'Waiting for host to start the game…';
      btnRow.append(leftBtns, waitBox);
      matchControls.append(btnRow);
      return;
    }

    const openSettings = document.createElement('button');
    openSettings.type = 'button';
    openSettings.className = 'btn btn-ghost';
    openSettings.innerHTML = `${icon('settings')} Game Settings`;
    openSettings.addEventListener('click', () => {
      showSettingsModal = true;
      renderModal();
    });
    leftBtns.append(openSettings);

    const maxSafe = maxScreensForSettings(settingsState.language, settingsState.level, settingsState.overlap_enabled);
    const invalidScreens = !isFence && !settingsState.overlap_enabled && settingsState.screen_count > maxSafe;
    const enoughPlayers = onlineCount >= 2;

    const rightBox = document.createElement('div');
    rightBox.style.display = 'flex';
    rightBox.style.alignItems = 'center';
    rightBox.style.gap = '10px';
    rightBox.style.flexWrap = 'wrap';

    if (!enoughPlayers) {
      const needMsg = document.createElement('span');
      needMsg.className = 'small muted';
      needMsg.textContent = `Need at least 2 connected players to start (${onlineCount}/2 ready).`;
      rightBox.append(needMsg);
    } else if (invalidScreens) {
      const errMsg = document.createElement('span');
      errMsg.className = 'small';
      errMsg.style.color = 'var(--error)';
      errMsg.textContent = `Reduce screens to ≤ ${maxSafe} or enable overlap.`;
      rightBox.append(errMsg);
    }

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'btn btn-magenta';
    startBtn.textContent = 'Start Game';
    startBtn.disabled = !enoughPlayers || invalidScreens;
    startBtn.addEventListener('click', async () => {
      if (!isFence && !levelHasWords(settingsState.language, settingsState.level)) {
        matchStatusEl.textContent = 'Selected language and level combination has no available words.';
        return;
      }
      startBtn.disabled = true;
      matchStatusEl.textContent = 'Starting match…';
      try {
        if (isFence) {
          await rooms.startFenceMatch(currentRoom.id, {
            difficulty: fenceSettingsState.difficulty,
            puzzle_id: fenceSettingsState.puzzle_id || null
          });
        } else {
          await rooms.startMatch(currentRoom.id, { ...settingsState });
        }
        await discoverMatch();
      } catch (err) {
        matchStatusEl.textContent = err?.message && err.message !== 'Room request failed. Please try again.'
          ? err.message
          : 'Could not start the match. Ensure at least 2 players are connected.';
      } finally {
        if (!disposed) {
          lastRosterSig = '';
          showRoster(currentRoom);
        }
      }
    });

    rightBox.append(startBtn);
    btnRow.append(leftBtns, rightBox);
    matchControls.append(btnRow);
  }

  function renderModal() {
    modalHost.innerHTML = '';
    if (!showSettingsModal && !showInviteModal) return;

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');

    const dialog = document.createElement('div');
    dialog.className = 'panel panel-magenta modal-dialog';

    if (showSettingsModal) {
      if (currentRoom?.game_type === 'building_fence') {
        const diffPool = getFencePuzzlesByDifficulty(fenceSettingsState.difficulty);
        dialog.innerHTML = `
          <div class="modal-head">
            <div>
              <span class="eyebrow">Building a Fence &middot; Host Configuration</span>
              <h2 style="margin:4px 0 0;">Match Settings</h2>
            </div>
            <div style="display:flex;gap:8px;">
              <button class="btn btn-ghost btn-sm" type="button" id="fence-settings-rules-btn">${icon('help')} Rules</button>
              <button class="btn btn-ghost btn-sm" type="button" id="close-settings-x">Close</button>
            </div>
          </div>
          <div class="settings-grid">
            <div class="field" style="grid-column:1/-1;">
              <span class="field-label">Difficulty &amp; Board Size</span>
              <div class="segmented" style="flex-wrap:wrap;">
                ${Object.values(DIFFICULTIES).map(d => `
                  <button type="button" class="seg-btn ${fenceSettingsState.difficulty === d.id ? 'active' : ''}" data-fence-diff="${d.id}">
                    ${esc(d.label)} (${d.rows}&times;${d.cols})
                  </button>
                `).join('')}
              </div>
            </div>
            <div class="field" style="grid-column:1/-1;">
              <label for="hs-fence-puzzle">Puzzle Selection</label>
              <select class="input" id="hs-fence-puzzle">
                <option value="" ${!fenceSettingsState.puzzle_id ? 'selected' : ''}>Random Verified Unplayed Puzzle (Recommended)</option>
                ${diffPool.map((p, idx) => `
                  <option value="${esc(p.id)}" ${fenceSettingsState.puzzle_id === p.id ? 'selected' : ''}>#${idx + 1} (${esc(p.id.toUpperCase())}) &middot; ${p.rows}&times;${p.cols}</option>
                `).join('')}
              </select>
            </div>
            <div class="field" style="grid-column:1/-1;">
              <div class="alert">
                <strong>Fixed Competitive Hint Rules:</strong> Hints begin locked at 0 votes. Every actively solving player must agree before 5 shared hints unlock, followed by a 2-minute server cooldown when exhausted.
              </div>
            </div>
          </div>
          <div class="controls-bar" style="justify-content:flex-end;">
            <button class="btn btn-ghost" type="button" id="cancel-settings-btn">Cancel</button>
            <button class="btn btn-cyan" type="button" id="save-fence-settings-btn">Save Settings</button>
          </div>
        `;
        dialog.querySelector('#fence-settings-rules-btn').addEventListener('click', () => renderFenceTutorialModal());
        dialog.querySelector('#close-settings-x').addEventListener('click', () => { showSettingsModal = false; renderModal(); });
        dialog.querySelector('#cancel-settings-btn').addEventListener('click', () => { showSettingsModal = false; renderModal(); });
        dialog.querySelectorAll('[data-fence-diff]').forEach(btn => btn.addEventListener('click', () => {
          fenceSettingsState.difficulty = btn.dataset.fenceDiff;
          fenceSettingsState.puzzle_id = '';
          renderModal();
        }));
        dialog.querySelector('#save-fence-settings-btn').addEventListener('click', () => {
          fenceSettingsState.puzzle_id = dialog.querySelector('#hs-fence-puzzle').value || '';
          showSettingsModal = false;
          renderModal();
          if (currentRoom) { lastRosterSig = ''; buildMatchControls(currentRoom); }
        });
      } else {
        const maxSafe = maxScreensForSettings(settingsState.language, settingsState.level, settingsState.overlap_enabled);
        const invalidScreens = !settingsState.overlap_enabled && settingsState.screen_count > maxSafe;
        dialog.innerHTML = `
          <div class="modal-head">
            <div>
              <span class="eyebrow">Host Configuration</span>
              <h2 style="margin:4px 0 0;">Game Settings</h2>
            </div>
            <div style="display:flex;gap:8px;">
              <button class="btn btn-ghost btn-sm" type="button" id="settings-rules-btn">${icon('help')} Rules</button>
              <button class="btn btn-ghost btn-sm" type="button" id="close-settings-x">Close</button>
            </div>
          </div>
          <div class="settings-grid">
          <div class="field" style="grid-column:1/-1;">
            <span class="field-label">Language</span>
            <div class="segmented">
              ${LANGUAGE_INFO.map(l => `
                <button type="button" class="seg-btn ${settingsState.language === l.code ? 'active' : ''}" data-set-lang="${l.code}">
                  ${esc(l.name)}
                </button>
              `).join('')}
            </div>
          </div>

          <div class="field" style="grid-column:1/-1;">
            <span class="field-label">Starting Level (L2 default · L1 = single character puzzle)</span>
            <div class="segmented" style="flex-wrap:wrap;">
              ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(lvl => {
                const ok = levelHasWords(settingsState.language, lvl);
                return `<button type="button" class="seg-btn ${settingsState.level === lvl ? 'active' : ''}" data-set-lvl="${lvl}" ${ok ? '' : 'disabled title="No words curated at this level yet"'}>L${lvl}</button>`;
              }).join('')}
            </div>
            <div class="small muted" style="margin-top:6px;">
              ${settingsState.language === 'hi' || settingsState.language === 'ko'
                ? 'Hindi (L1–5 aksharas) and Korean (L1–5 syllables) disable Levels 6–10 where assets are not populated.'
                : 'Levels 1–10 available (Level 1 shows single letters).'}
            </div>
          </div>

          <div class="field">
            <label for="hs-word-count">Word Count (1–50)</label>
            <input class="input" id="hs-word-count" type="number" min="1" max="50" value="${settingsState.word_count}" />
          </div>

          <div class="field">
            <label for="hs-screens">Screens per Word (2–${maxSafe})</label>
            <input class="input" id="hs-screens" type="number" min="2" max="10" value="${settingsState.screen_count}" />
            ${invalidScreens ? `<div class="small" style="color:var(--error);margin-top:4px;">Max ${maxSafe} screens without overlap for L${settingsState.level}.</div>` : ''}
          </div>

          <div class="field">
            <label for="hs-slide-sec">Slide Duration (1–10s)</label>
            <input class="input" id="hs-slide-sec" type="number" min="1" max="10" value="${settingsState.screen_seconds}" />
          </div>

          <div class="field">
            <label for="hs-ans-sec">Answer Timer (5–30s)</label>
            <input class="input" id="hs-ans-sec" type="number" min="5" max="30" value="${settingsState.answer_seconds}" />
          </div>

          <div class="field">
            <label for="hs-unsolved">Unsolved-Word Timeout</label>
            <select class="input" id="hs-unsolved">
              <option value="0" ${settingsState.unsolved_seconds === 0 ? 'selected' : ''}>Disabled</option>
              <option value="30" ${settingsState.unsolved_seconds === 30 ? 'selected' : ''}>30 seconds</option>
              <option value="60" ${settingsState.unsolved_seconds === 60 ? 'selected' : ''}>1 minute</option>
              <option value="180" ${settingsState.unsolved_seconds === 180 ? 'selected' : ''}>3 minutes (default)</option>
              <option value="300" ${settingsState.unsolved_seconds === 300 ? 'selected' : ''}>5 minutes</option>
              <option value="600" ${settingsState.unsolved_seconds === 600 ? 'selected' : ''}>10 minutes</option>
            </select>
          </div>

          <div class="field">
            <span class="field-label">Level Progression</span>
            <div class="segmented">
              <button type="button" class="seg-btn ${settingsState.progression_mode === 'auto' ? 'active' : ''}" data-pmode="auto">Auto</button>
              <button type="button" class="seg-btn ${settingsState.progression_mode === 'manual' ? 'active' : ''}" data-pmode="manual">Manual</button>
            </div>
            ${settingsState.progression_mode === 'auto' ? `
              <div class="segmented" style="margin-top:8px;">
                ${[5, 7, 10].map(n => `<button type="button" class="seg-btn ${settingsState.progression_interval === n ? 'active' : ''}" data-pint="${n}">Every ${n}</button>`).join('')}
                <input class="input" id="hs-custom-pint" type="number" min="1" max="50" style="width:90px;" value="${settingsState.progression_interval}" aria-label="Custom progression interval" />
              </div>
            ` : ''}
          </div>

          <div class="field" style="grid-column:1/-1;">
            <div class="toggle-row" style="border-bottom:0;padding:4px 0;">
              <div><strong>Fragment Overlap</strong><div class="small muted">Disabled by default. When enabled, fragments may share cells inside the original word mask.</div></div>
              <button class="switch" type="button" role="switch" id="hs-overlap" aria-checked="${settingsState.overlap_enabled}"><span class="switch-knob"></span></button>
            </div>
          </div>
        </div>
        <div class="controls-bar" style="justify-content:flex-end;">
          <button class="btn btn-ghost" type="button" id="cancel-settings-btn">Cancel</button>
          <button class="btn btn-cyan" type="button" id="save-settings-btn">Save Settings</button>
        </div>
      `;

      dialog.querySelector('#settings-rules-btn').addEventListener('click', onOpenRules);
      dialog.querySelector('#close-settings-x').addEventListener('click', () => { showSettingsModal = false; renderModal(); });
      dialog.querySelector('#cancel-settings-btn').addEventListener('click', () => { showSettingsModal = false; renderModal(); });
      dialog.querySelectorAll('[data-set-lang]').forEach(btn => btn.addEventListener('click', () => {
        settingsState.language = btn.dataset.setLang;
        if (!levelHasWords(settingsState.language, settingsState.level)) settingsState.level = 2;
        renderModal();
      }));
      dialog.querySelectorAll('[data-set-lvl]').forEach(btn => btn.addEventListener('click', () => {
        settingsState.level = Number(btn.dataset.setLvl);
        renderModal();
      }));
      dialog.querySelectorAll('[data-pmode]').forEach(btn => btn.addEventListener('click', () => {
        settingsState.progression_mode = btn.dataset.pmode;
        renderModal();
      }));
      dialog.querySelectorAll('[data-pint]').forEach(btn => btn.addEventListener('click', () => {
        settingsState.progression_interval = Number(btn.dataset.pint);
        renderModal();
      }));
      dialog.querySelector('#hs-overlap').addEventListener('click', () => {
        settingsState.overlap_enabled = !settingsState.overlap_enabled;
        renderModal();
      });
      dialog.querySelector('#save-settings-btn').addEventListener('click', () => {
        const clamp = (v, min, max, fallback) => {
          const n = Math.trunc(Number(v));
          return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
        };
        settingsState.word_count = clamp(dialog.querySelector('#hs-word-count').value, 1, 50, 10);
        settingsState.screen_count = clamp(dialog.querySelector('#hs-screens').value, 2, maxSafe, Math.min(5, maxSafe));
        settingsState.screen_seconds = clamp(dialog.querySelector('#hs-slide-sec').value, 1, 10, 2);
        settingsState.answer_seconds = clamp(dialog.querySelector('#hs-ans-sec').value, 5, 30, 15);
        settingsState.unsolved_seconds = Number(dialog.querySelector('#hs-unsolved').value);
        const customPint = dialog.querySelector('#hs-custom-pint');
        if (customPint) settingsState.progression_interval = clamp(customPint.value, 1, 50, 7);
        showSettingsModal = false;
        renderModal();
        if (currentRoom) { lastRosterSig = ''; buildMatchControls(currentRoom); }
      });
      }
    } else if (showInviteModal) {
      dialog.innerHTML = `
        <div class="modal-head">
          <div>
            <span class="eyebrow">Invite Friends</span>
            <h2 style="margin:4px 0 0;">Send Room Invitation</h2>
          </div>
          <button class="btn btn-ghost btn-sm" type="button" id="close-inv-x">Close</button>
        </div>
        <p class="muted small">Search registered players by username to send an in-app invitation, or share your invite link.</p>
        <form id="inv-search-form" class="answer-bar" style="margin-bottom:14px;">
          <input class="input" id="inv-query" placeholder="Search username (min 2 chars)" minlength="2" required />
          <button class="btn btn-cyan" type="submit">Search</button>
        </form>
        <div id="inv-results">
          ${inviteSearchResults.length ? inviteSearchResults.map(p => `
            <div class="roster-item" style="margin-bottom:8px;">
              <strong>@${esc(p.username)}</strong>
              <button class="btn btn-purple btn-sm" type="button" data-invite-user="${esc(p.username)}">Send Invite</button>
            </div>
          `).join('') : '<p class="muted small">Enter a username prefix to find players.</p>'}
        </div>
        <p class="small muted" id="inv-feedback" role="status"></p>
      `;
      dialog.querySelector('#close-inv-x').addEventListener('click', () => { showInviteModal = false; renderModal(); });
      dialog.querySelector('#inv-search-form').addEventListener('submit', async e => {
        e.preventDefault();
        const q = dialog.querySelector('#inv-query').value.trim();
        const fb = dialog.querySelector('#inv-feedback');
        try {
          inviteSearchResults = await rooms.searchPlayers(q);
          renderModal();
        } catch {
          fb.textContent = 'Player search requires the latest room-invitations migration.';
        }
      });
      dialog.querySelectorAll('[data-invite-user]').forEach(btn => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          const fb = dialog.querySelector('#inv-feedback');
          try {
            await rooms.sendInvitation(currentRoom.id, btn.dataset.inviteUser);
            btn.textContent = 'Invited';
            fb.textContent = `Invitation sent to @${btn.dataset.inviteUser}.`;
          } catch {
            btn.disabled = false;
            fb.textContent = 'Could not send invitation (rate limited or player unavailable).';
          }
        });
      });
    }

    backdrop.append(dialog);
    modalHost.append(backdrop);
  }

  async function discoverMatch() {
    if (!enableMatches || !currentRoom || disposed) return;
    const found = await rooms.roomMatch(currentRoom.id);
    if (disposed) return;
    if (found?.state === 'playing' && typeof found.match_id === 'string') {
      if (activeMatchId !== found.match_id) {
        disposeMatch();
        matchArea.innerHTML = '';
        activeMatchId = found.match_id;
        lobbyWrap.hidden = true;

        const returnToRoom = async () => {
          disposeMatch();
          matchArea.innerHTML = '';
          activeMatchId = null;
          lobbyWrap.hidden = false;
          setRoomStage(true);
          matchStatusEl.textContent = 'Back in the waiting room.';
          lastRosterSig = '';
          if (currentRoom) {
            try {
              const refreshed = await rooms.view(currentRoom.id);
              if (!disposed && refreshed?.id === currentRoom.id) {
                currentRoom = refreshed;
                updateRoomHeaderBrand(refreshed);
                showRoster(refreshed);
              }
            } catch { /* retry on next tick */ }
          }
        };

        if (found.game_type === 'building_fence' || currentRoom.game_type === 'building_fence') {
          const fenceCtrl = renderFenceMatchView(matchArea, {
            supabase,
            matchId: found.match_id,
            roomCode: currentRoom.code,
            onReturnToWaiting: returnToRoom,
            onBackToCatalogue: () => {
              disposeMatch();
              onBackToCatalogue?.();
            }
          });
          disposeMatch = () => fenceCtrl.destroy();
        } else {
          disposeMatch = mountMatchView(matchArea, rooms, found.match_id, {
            isHost: found.is_host,
            preferredInput,
            onChangePreferredInput,
            onOpenRules,
            onReturn: returnToRoom
          });
        }
      }
      matchStatusEl.textContent = 'Match joined.';
    } else if (found?.state === 'late_joiner') {
      matchStatusEl.textContent = 'A match is currently in progress. You can join the next match when it finishes.';
    } else {
      if (matchStatusEl.textContent.includes('in progress')) {
        matchStatusEl.textContent = 'Room ready for a new match.';
      }
    }
  }

  async function perform(operation) {
    if (pending || disposed) return;
    pending = true;
    createBtn.disabled = joinBtn.disabled = refreshBtn.disabled = true;
    statusEl.textContent = 'Connecting…';
    try {
      let result = await operation();
      if (disposed) return;
      if (!result || typeof result.id !== 'string' || typeof result.code !== 'string') {
        throw new Error('Invalid room response');
      }
      if (!Array.isArray(result.members)) {
        try {
          const roster = await rooms.view(result.id);
          if (roster?.id === result.id && Array.isArray(roster.members)) result = roster;
        } catch { /* manual refresh can retry */ }
      }
      if (disposed) return;
      currentRoom = result;
      setRoomStage(true);
      lastRosterSig = '';
      updateRoomHeaderBrand(result);
      if (result.game_type !== 'building_fence' && !wordCounts) {
        try { wordCounts = await rooms.getWordCounts(); } catch { wordCounts = null; }
      }
      showRoster(result);
      if (enableMatches) {
        try { await discoverMatch(); } catch { matchStatusEl.textContent = 'Could not check the current match.'; }
      }
      statusEl.textContent = '';
    } catch (err) {
      if (!disposed) {
        statusEl.textContent = err?.code === 'wrong_game' && err?.message
          ? err.message
          : 'Could not connect to this room. Check the 6-character code and try again.';
      }
    } finally {
      pending = false;
      if (!disposed) createBtn.disabled = joinBtn.disabled = refreshBtn.disabled = false;
    }
  }

  createBtn.addEventListener('click', () => perform(() => (
    selectedCreateGame === 'building_fence' ? rooms.createFenceRoom() : rooms.create()
  )));
  joinForm.addEventListener('submit', event => {
    event.preventDefault();
    return perform(() => rooms.join(codeInput.value, gameFilter || null));
  });
  refreshBtn.addEventListener('click', () => (currentRoom ? perform(() => rooms.view(currentRoom.id)) : undefined));
  rulesBtn.addEventListener('click', () => (
    currentRoom?.game_type === 'building_fence' ? renderFenceTutorialModal() : onOpenRules()
  ));
  settingsBtn.addEventListener('click', () => { showSettingsModal = true; renderModal(); });
  inviteBtn.addEventListener('click', () => { showInviteModal = true; renderModal(); });

  copyCodeBtn.addEventListener('click', async () => {
    if (!currentRoom || disposed) return;
    try {
      await navigator.clipboard.writeText(currentRoom.code.toUpperCase());
      statusEl.textContent = 'Room code copied.';
    } catch {
      statusEl.textContent = 'Copy unavailable. Select the displayed room code.';
    }
  });

  copyLinkBtn.addEventListener('click', async () => {
    if (!currentRoom || disposed) return;
    const shareUrl = `${location.origin}/?room=${currentRoom.code.toUpperCase()}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      statusEl.textContent = 'Shareable invite link copied.';
    } catch {
      statusEl.textContent = `Share link: ${shareUrl}`;
    }
  });

  leaveBtn.addEventListener('click', async () => {
    if (!currentRoom || disposed) return;
    leaveBtn.disabled = true;
    try { await rooms.leave(currentRoom.id); } catch { /* fallback */ }
    if (disposed) return;
    disposeMatch();
    matchArea.innerHTML = '';
    activeMatchId = null;
    currentRoom = null;
    lastRosterSig = '';
    setRoomStage(false);
    lobbyWrap.hidden = false;
    statusEl.textContent = 'You left the room.';
    leaveBtn.disabled = false;
    refreshMyRooms();
    if (onLeaveRoom) onLeaveRoom();
  });

  // Load any existing waiting rooms on State A entry
  setRoomStage(false);
  if (initialCode && /^[A-Z0-9]{6}$/i.test(initialCode.trim())) {
    perform(() => rooms.join(initialCode.trim()));
  } else {
    refreshMyRooms();
  }

  const timer = enableMatches ? schedule(async () => {
    if (!currentRoom || pending || disposed || activeMatchId || checkingRoom) return;
    checkingRoom = true;
    try {
      if (++rosterTicks >= 2) {
        rosterTicks = 0;
        const result = await rooms.view(currentRoom.id);
        if (disposed || result?.id !== currentRoom?.id) return;
        currentRoom = result;
        showRoster(result);
      }
      await discoverMatch();
    } catch {
      if (!disposed) matchStatusEl.textContent = 'Connection interrupted. Retrying…';
    } finally {
      checkingRoom = false;
    }
  }, 1500) : null;

  return () => {
    disposed = true;
    disposeMatch();
    if (timer !== null) cancel(timer);
  };
}
