import { icon, trophySvg, mixMatchIconSvg } from './icons.js';
import { esc } from './escape.js';
import {
  attachImeEnterGuard,
  renderLanguageKeyboardHtml,
  wireLanguageKeyboard
} from './input/multilingual-input.js';
import { mountGlideWriteBoard } from './input/glidewrite/board.js';

const LANG_NAMES = { en: 'English', es: 'Spanish', hi: 'Hindi', ko: 'Korean' };

function unitLabel(lang, count) {
  if (Number(count) === 1) return '1 CHARACTER PUZZLE';
  if (lang === 'hi') return `${count} AKSHARA WORD`;
  if (lang === 'ko') return `${count} SYLLABLE WORD`;
  return `${count} CHARACTER WORD`;
}

function formatDuration(startIso, endIso) {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso || new Date().toISOString());
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return '—';
  const totalSec = Math.floor((e - s) / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function relativeTime(createdAtIso, serverNowMs) {
  const t = Date.parse(createdAtIso);
  if (!Number.isFinite(t) || !Number.isFinite(serverNowMs)) return '';
  const diffSec = Math.max(0, Math.floor((serverNowMs - t) / 1000));
  if (diffSec < 4) return 'Just now';
  if (diffSec < 60) return `${diffSec} seconds ago`;
  const mins = Math.floor(diffSec / 60);
  return mins === 1 ? '1 minute ago' : `${mins} minutes ago`;
}

function outcomeLabel(reason, tieBreaker) {
  if (reason === 'completed_time_limit') return 'Completed (2-Hour Time Limit)';
  if (reason === 'ended_early') return 'Ended Early by Host';
  if (reason === 'abandoned') return 'Ended (Abandoned)';
  if (reason === 'admin_ended') return 'Ended by Administrator';
  return tieBreaker ? 'Completed (Tie-Breaker)' : 'Match Completed';
}

function activityIcon(eventType) {
  if (eventType === 'wrong_answer') return `<span class="act-badge err">${icon('close')}</span>`;
  if (eventType === 'correct_answer') return `<span class="act-badge ok">${icon('check')}</span>`;
  if (eventType === 'raise_hand') return `<span class="act-badge purple">${icon('hand')}</span>`;
  if (eventType === 'answer_timeout') return `<span class="act-badge warn">${icon('history')}</span>`;
  if (eventType === 'host_transferred') return `<span class="act-badge cyan">${icon('crown')}</span>`;
  if (eventType === 'level_changed') return `<span class="act-badge cyan">${icon('sparkle')}</span>`;
  if (eventType === 'word_skipped') return `<span class="act-badge muted">${icon('skip')}</span>`;
  return `<span class="act-badge muted">${icon('activity')}</span>`;
}

export function mountMatchView(container, roomClient, matchId, {
  pollMs = 1500,
  schedule = setInterval,
  cancel = clearInterval,
  isHost = false,
  isSolo = false,
  preferredInput = 'keyboard',
  onChangePreferredInput = () => {},
  onReturn = () => {},
  onRematch = null,
  onOpenRules = () => {},
  confirmTransfer = () => window.confirm('Continue on this device? The other device will lose control of this match.')
} = {}) {
  let disposed = false;
  let busy = false;
  let version = null;
  let lastState = null;
  let tickTimer = null;
  let selectedLayer = 'all';
  let animTrigger = false;
  let showHostPanel = false;
  let currentPhaseRendered = '';
  let lastGridSig = '';
  let lastLangRendered = '';
  let inputMethod = preferredInput === 'glidewrite' ? 'glidewrite' : 'keyboard';
  let vkbdOpen = false;
  let mobileSideTab = 'standings'; // standings | activity
  let lastMaxActivityId = 0;

  const vkbdState = { hindiMode: 'keys', romanBuffer: '' };
  let disposeImeGuard = () => {};
  let glideWriteCtrl = null;

  function teardownInteractiveInputs() {
    disposeImeGuard();
    disposeImeGuard = () => {};
    if (glideWriteCtrl) {
      glideWriteCtrl.destroy();
      glideWriteCtrl = null;
    }
  }

  container.innerHTML = '';
  const root = document.createElement('div');
  const headerEl = document.createElement('div');
  headerEl.className = 'match-header';
  const bodyEl = document.createElement('div');
  const modalEl = document.createElement('div');
  root.append(headerEl, bodyEl, modalEl);
  container.append(root);

  function renderGridHtml(bitmap, extraClass = '') {
    if (!Array.isArray(bitmap) || !bitmap.length || !Array.isArray(bitmap[0]) || !bitmap[0].length) return '';
    const height = bitmap.length;
    const width = bitmap[0].length;
    const isSingleChar = width <= 8 && height <= 22;
    const frameClass = `puzzle-frame ${isSingleChar ? 'puzzle-frame-l1' : ''} ${extraClass}`.trim();
    return `
      <div class="puzzle-scroll">
        <div class="${frameClass}">
          <div class="puzzle-grid" style="grid-template-columns:repeat(${width},1fr);aspect-ratio:${width}/${height};" aria-label="Puzzle grid ${width} by ${height}">
            ${bitmap.map(row => row.map(px => `<span class="puzzle-cell ${px ? 'filled' : ''}"></span>`).join('')).join('')}
          </div>
        </div>
      </div>
    `;
  }

  function combineSubset(fragments, layerSelection) {
    if (!Array.isArray(fragments) || !fragments.length) return null;
    if (layerSelection !== 'all') {
      const idx = Number(layerSelection);
      return fragments[idx] || fragments[0];
    }
    return fragments[0].map((row, y) => row.map((_, x) => fragments.some(f => f[y]?.[x])));
  }

  function renderCountdown(state) {
    teardownInteractiveInputs();
    currentPhaseRendered = 'countdown';
    const serverNow = Date.parse(state.server_time);
    const target = Date.parse(state.countdown_until);
    const sec = Number.isFinite(serverNow) && Number.isFinite(target) ? Math.max(0, Math.ceil((target - serverNow) / 1000)) : 3;
    bodyEl.innerHTML = `
      <div class="panel level-announce-card">
        <span class="pill cyan">Match Starting</span>
        <div class="level-banner">GET READY · ${sec}</div>
        <p class="muted">Synchronizing ${esc(LANG_NAMES[state.language] || state.language)} · Level ${state.level}</p>
      </div>
    `;
  }

  function renderLevelAnnounce(state) {
    teardownInteractiveInputs();
    currentPhaseRendered = 'level_announce';
    const isL1 = Number(state.level) === 1;
    bodyEl.innerHTML = `
      <div class="panel level-announce-card">
        <span class="pill cyan">${isL1 ? 'LEVEL 1' : `LEVEL ${state.level}`}</span>
        <div class="level-banner">${esc(unitLabel(state.language || 'en', state.level))}</div>
        <p class="muted">
          ${isL1
            ? 'Observe the fragments and identify the hidden character.'
            : `Get ready! Language: <strong>${esc(LANG_NAMES[state.language] || state.language)}</strong> · Word ${(state.completed_words ?? 0) + 1} of ${state.word_count ?? '—'}`}
        </p>
        ${isL1 ? `<p class="small muted">Language: <strong>${esc(LANG_NAMES[state.language] || state.language)}</strong> · Word ${(state.completed_words ?? 0) + 1} of ${state.word_count ?? '—'}</p>` : ''}
        <div class="controls-bar" style="justify-content:center;margin-top:22px;">
          ${isHost
            ? `<button class="btn btn-magenta" type="button" id="mv-start-round">${icon('play')} Start Round</button>`
            : '<span class="pill purple">Waiting for host to start the round…</span>'}
        </div>
      </div>
    `;
    bodyEl.querySelector('#mv-start-round')?.addEventListener('click', async () => {
      if (busy || disposed) return;
      busy = true;
      try { await roomClient.startRound(matchId); } catch { /* refresh picks up state */ }
      finally { busy = false; }
      await refresh();
    });
  }

  function computeRoundMeta(state) {
    const players = Array.isArray(state.players) ? state.players : [];
    const queue = Array.isArray(state.queue) ? state.queue : [];
    const me = players.find(p => p.is_you);
    const pos = me ? queue.indexOf(me.username) : -1;
    const serverTime = Date.parse(state.server_time);
    const cooldownEnd = Date.parse(me?.cooldown_until);
    const myCooldownSec = Number.isFinite(serverTime) && Number.isFinite(cooldownEnd) && cooldownEnd > serverTime
      ? Math.ceil((cooldownEnd - serverTime) / 1000) : 0;
    const ansDeadline = Date.parse(state.answer_deadline);
    const ansRemSec = Number.isFinite(serverTime) && Number.isFinite(ansDeadline) && ansDeadline > serverTime
      ? Math.ceil((ansDeadline - serverTime) / 1000) : null;
    const unDeadline = Date.parse(state.unsolved_deadline);
    const unRemSec = Number.isFinite(serverTime) && Number.isFinite(unDeadline) && unDeadline > serverTime
      ? Math.ceil((unDeadline - serverTime) / 1000) : null;
    const canAnswer = isSolo || pos === 0;
    const canRaise = !isSolo && !!me && pos === -1 && myCooldownSec === 0 && (!state.tie_breaker || me.tie_eligible !== false);
    return { players, queue, me, pos, serverTime, myCooldownSec, ansRemSec, unRemSec, canAnswer, canRaise };
  }

  function syncKeyboardAndGlideWrite(state) {
    const lang = state.language || 'en';
    const inputEl = bodyEl.querySelector('#mv-answer-input');
    const vkbdHost = bodyEl.querySelector('#mv-vkbd-host');
    const gwHost = bodyEl.querySelector('#mv-gw-host');
    const kbdBtn = bodyEl.querySelector('#mv-kbd-toggle');
    const switchBtns = bodyEl.querySelectorAll('[data-mv-input-mode]');

    switchBtns.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mvInputMode === inputMethod);
    });

    const hasVirtualKbd = ['hi', 'es', 'ko'].includes(lang);
    if (kbdBtn) {
      kbdBtn.hidden = inputMethod !== 'keyboard' || !hasVirtualKbd;
      kbdBtn.classList.toggle('active', vkbdOpen);
      kbdBtn.setAttribute('aria-expanded', String(vkbdOpen && !kbdBtn.hidden));
    }

    if (inputMethod === 'keyboard' && hasVirtualKbd && vkbdOpen && vkbdHost) {
      vkbdHost.hidden = false;
      vkbdHost.innerHTML = renderLanguageKeyboardHtml(lang, vkbdState);
      wireLanguageKeyboard(vkbdHost, inputEl, vkbdState, () => syncKeyboardAndGlideWrite(state));
    } else if (vkbdHost) {
      vkbdHost.hidden = true;
      vkbdHost.innerHTML = '';
    }

    if (inputMethod === 'glidewrite' && gwHost) {
      gwHost.hidden = false;
      if (!glideWriteCtrl) {
        glideWriteCtrl = mountGlideWriteBoard(gwHost, {
          language: lang,
          inputEl,
          onSwitchKeyboard: () => setInputMethod('keyboard', state)
        });
      } else {
        glideWriteCtrl.setLanguage(lang);
        glideWriteCtrl.setInputTarget(inputEl);
      }
    } else if (gwHost) {
      gwHost.hidden = true;
      if (glideWriteCtrl) {
        glideWriteCtrl.destroy();
        glideWriteCtrl = null;
      }
    }
  }

  function setInputMethod(nextMethod, state) {
    const normalized = nextMethod === 'glidewrite' ? 'glidewrite' : 'keyboard';
    if (inputMethod === normalized) return;
    inputMethod = normalized;
    onChangePreferredInput(normalized);
    syncKeyboardAndGlideWrite(state || lastState);
  }

  function renderFragBadgesHtml(state) {
    return `
      <span class="pill cyan">Fragment ${(Number(state.slide) || 0) + 1} / ${state.screen_count ?? 5}</span>
      ${state.tie_breaker ? '<span class="pill warning">Tie-Breaker Round</span>' : ''}
      ${state.overlap_enabled ? '<span class="pill purple">Overlap On</span>' : ''}
    `;
  }

  function renderTimersHtml(meta) {
    const { unRemSec, ansRemSec } = meta;
    return `
      ${unRemSec !== null ? `<span class="pill">Word Timer: ${Math.floor(unRemSec / 60)}:${String(unRemSec % 60).padStart(2, '0')}</span>` : ''}
      ${ansRemSec !== null ? `<span class="pill warning" id="mv-ans-timer">Answer: ${ansRemSec}s</span>` : ''}
    `;
  }

  function renderScoresHtml(players, serverTime) {
    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <h3 style="margin:0;">Live Scores</h3>
        <span class="small" style="color:var(--success);font-weight:700;">● Live</span>
      </div>
      ${players.map(p => {
        const pCd = Date.parse(p.cooldown_until);
        const cdSec = Number.isFinite(serverTime) && Number.isFinite(pCd) && pCd > serverTime
          ? Math.ceil((pCd - serverTime) / 1000) : 0;
        const pct = Math.min(100, Math.round((cdSec / 30) * 100));
        return `
          <div class="score-item ${p.is_you ? 'is-you' : ''}">
            <div class="score-top">
              <span style="display:inline-flex;align-items:center;gap:6px;">
                ${p.is_host ? icon('crown') : ''}
                <span>${esc(p.username)}</span>
                ${p.is_you ? '<span class="pill cyan" style="padding:2px 7px;font-size:0.7rem;">You</span>' : ''}
                ${p.active === false ? '<span class="pill" style="padding:2px 7px;font-size:0.7rem;">Left</span>' : ''}
              </span>
              <span class="mono" style="${p.score < 0 ? 'color:var(--error);' : 'color:var(--cyan);'}">${p.score}</span>
            </div>
            ${cdSec > 0 ? `
              <div class="small muted" style="margin-top:4px;" aria-label="Cooldown ${cdSec} seconds remaining">Cooldown: ${cdSec}s</div>
              <div class="cooldown-bar" role="progressbar" aria-valuenow="${cdSec}" aria-valuemin="0" aria-valuemax="30">
                <div class="cooldown-fill" style="width:${pct}%"></div>
              </div>
            ` : ''}
          </div>
        `;
      }).join('')}
    `;
  }

  function renderQueueHtml(queue, ansRemSec, myCooldownSec) {
    return `
      <h3 style="margin:0 0 10px;">Raised Hand Queue (${queue.length})</h3>
      ${queue.length ? queue.map((name, i) => `
        <div class="queue-row">
          <span><strong>${String(i + 1).padStart(2, '0')}</strong> ${esc(name)}</span>
          ${i === 0 ? `<span class="pill warning">${ansRemSec !== null ? `Answering · ${ansRemSec}s` : 'Answering'}</span>` : '<span class="pill">Waiting</span>'}
        </div>
      `).join('') : '<p class="muted small" style="margin:0;">Queue is empty. Raise your hand when ready.</p>'}
      ${myCooldownSec > 0 ? `<div class="alert warning" style="margin-top:12px;">Your Cooldown: <strong>${myCooldownSec}s</strong> remaining</div>` : ''}
    `;
  }

  function renderActivityHtml(state, serverTime, patchOnly) {
    const feed = Array.isArray(state.activity) ? state.activity : [];
    const topId = feed[0]?.id || 0;
    const highlightId = !patchOnly && topId > lastMaxActivityId && lastMaxActivityId > 0 ? topId : 0;
    if (topId > lastMaxActivityId) lastMaxActivityId = topId;

    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <h3 style="margin:0;display:flex;align-items:center;gap:8px;">${icon('activity')} Live Activity</h3>
        <span class="small muted">${feed.length ? `${feed.length} events` : ''}</span>
      </div>
      <div class="activity-feed" role="log" aria-live="polite" aria-label="Match live activity">
        ${feed.length ? feed.map(ev => `
          <div class="activity-item ${ev.id === highlightId ? 'is-fresh' : ''} ${ev.event_type === 'wrong_answer' ? 'is-err' : ''}">
            ${activityIcon(ev.event_type)}
            <div class="activity-body">
              <div class="activity-msg">${esc(ev.message)}</div>
              <div class="activity-meta small muted">
                ${ev.detail ? `<span>${esc(ev.detail)} · </span>` : ''}${esc(relativeTime(ev.created_at, serverTime))}
              </div>
            </div>
          </div>
        `).join('') : '<p class="muted small" style="margin:0;">Match activity appears here in real time.</p>'}
      </div>
    `;
  }

  function buildPlayingShell(state) {
    teardownInteractiveInputs();
    currentPhaseRendered = 'playing';
    const meta = computeRoundMeta(state);
    const lang = state.language || 'en';
    lastLangRendered = lang;
    vkbdOpen = lang === 'hi';
    lastGridSig = `${state.completed_words}-${state.level}-${state.slide}-${state.screen_count}-${state.fragment?.[0]?.length || 0}`;

    bodyEl.innerHTML = `
      <div class="gameplay-layout">
        <div class="panel panel-cyan gameplay-main-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
            <div class="controls-bar" style="margin-top:0;" id="mv-frag-badges">${renderFragBadgesHtml(state)}</div>
            <div class="controls-bar" style="margin-top:0;" id="mv-timers">${renderTimersHtml(meta)}</div>
          </div>

          <div id="mv-grid-slot">${renderGridHtml(state.fragment)}</div>

          <div class="input-mode-bar">
            <div class="segmented" role="group" aria-label="Answer input mode">
              <button type="button" class="seg-btn ${inputMethod === 'keyboard' ? 'active' : ''}" data-mv-input-mode="keyboard">${icon('keyboard')} Standard keyboard</button>
              <button type="button" class="seg-btn ${inputMethod === 'glidewrite' ? 'active' : ''}" data-mv-input-mode="glidewrite">${icon('pen')} GlideWrite</button>
            </div>
            <span class="small muted" id="mv-ime-hint"></span>
          </div>

          <form id="mv-answer-form" class="answer-bar">
            <div class="answer-input-group">
              <input class="input" id="mv-answer-input" maxlength="100" autocomplete="off" aria-label="Your answer" ${meta.canAnswer ? '' : 'disabled'} />
              <button class="btn btn-ghost btn-sm icon-only-btn" type="button" id="mv-kbd-toggle" title="Toggle virtual language keyboard" aria-label="Toggle virtual language keyboard">
                ${icon('keyboard')}
              </button>
            </div>
            <button class="btn btn-magenta" type="submit" id="mv-submit-btn" ${meta.canAnswer ? '' : 'disabled'}>
              ${isSolo ? 'Guess' : 'Submit Answer'}
            </button>
          </form>

          <div id="mv-vkbd-host" hidden></div>
          <div id="mv-gw-host" hidden></div>

          <div class="controls-bar" id="mv-action-row">
            ${!isSolo ? `
              <button class="btn btn-cyan" type="button" id="mv-raise-btn" ${meta.canRaise ? '' : 'disabled'}>${icon('hand')} Raise Hand</button>
              <button class="btn btn-ghost" type="button" id="mv-withdraw-btn" ${meta.pos !== -1 ? '' : 'disabled'}>Withdraw Hand</button>
            ` : ''}
            ${isHost ? `
              <button class="btn btn-ghost" type="button" id="mv-skip-btn">${icon('skip')} Skip Word</button>
              <button class="btn btn-danger" type="button" id="mv-end-btn">End Match</button>
            ` : ''}
          </div>
          <p class="small muted" id="mv-feedback" role="status" style="margin:10px 0 0;"></p>
        </div>

        <aside class="gameplay-side-col">
          ${!isSolo ? `
            <div class="mobile-side-tabs segmented">
              <button type="button" class="seg-btn ${mobileSideTab === 'standings' ? 'active' : ''}" data-mside="standings">Scores &amp; Queue</button>
              <button type="button" class="seg-btn ${mobileSideTab === 'activity' ? 'active' : ''}" data-mside="activity">Live Activity</button>
            </div>
          ` : ''}

          <div class="side-panel-group" data-side-group="standings">
            <div class="panel panel-purple" id="mv-scores-slot">${renderScoresHtml(meta.players, meta.serverTime)}</div>
            ${!isSolo ? `<div class="panel" id="mv-queue-slot">${renderQueueHtml(meta.queue, meta.ansRemSec, meta.myCooldownSec)}</div>` : ''}
          </div>

          ${!isSolo ? `
            <div class="side-panel-group" data-side-group="activity">
              <div class="panel panel-cyan" id="mv-activity-slot">${renderActivityHtml(state, meta.serverTime, false)}</div>
            </div>
          ` : ''}
        </aside>
      </div>
    `;

    const formEl = bodyEl.querySelector('#mv-answer-form');
    const inputEl = bodyEl.querySelector('#mv-answer-input');

    async function handleAnswerSubmit() {
      const m = computeRoundMeta(lastState);
      if (!m.canAnswer || busy || disposed) return;
      const val = inputEl?.value ?? '';
      const ok = await act('answer', val);
      if (ok && inputEl) inputEl.value = '';
    }

    formEl?.addEventListener('submit', async e => {
      e.preventDefault();
      await handleAnswerSubmit();
    });
    disposeImeGuard = attachImeEnterGuard(inputEl, handleAnswerSubmit);

    bodyEl.querySelector('#mv-kbd-toggle')?.addEventListener('click', () => {
      vkbdOpen = !vkbdOpen;
      syncKeyboardAndGlideWrite(lastState);
    });
    bodyEl.querySelectorAll('[data-mv-input-mode]').forEach(btn => {
      btn.addEventListener('click', () => setInputMethod(btn.dataset.mvInputMode, lastState));
    });
    bodyEl.querySelector('#mv-raise-btn')?.addEventListener('click', () => act('raise'));
    bodyEl.querySelector('#mv-withdraw-btn')?.addEventListener('click', () => act('withdraw'));
    bodyEl.querySelector('#mv-skip-btn')?.addEventListener('click', () => act('skip'));
    bodyEl.querySelector('#mv-end-btn')?.addEventListener('click', async () => {
      if (busy || disposed) return;
      busy = true;
      try { await roomClient.endMatch(matchId); } catch { showFeedback('Unable to end match.'); }
      finally { busy = false; }
      await refresh();
    });
    bodyEl.querySelectorAll('[data-mside]').forEach(btn => {
      btn.addEventListener('click', () => {
        mobileSideTab = btn.dataset.mside;
        syncMobileSideVisibility();
      });
    });

    syncMobileSideVisibility();
    syncKeyboardAndGlideWrite(state);
  }

  function syncMobileSideVisibility() {
    bodyEl.querySelectorAll('[data-mside]').forEach(b => b.classList.toggle('active', b.dataset.mside === mobileSideTab));
    bodyEl.querySelectorAll('[data-side-group]').forEach(g => {
      g.classList.toggle('mobile-hidden', g.dataset.sideGroup !== mobileSideTab);
    });
  }

  function renderPlaying(state, { patchOnly = false } = {}) {
    if (currentPhaseRendered !== 'playing' || !bodyEl.querySelector('#mv-answer-form')) {
      buildPlayingShell(state);
      return;
    }

    const meta = computeRoundMeta(state);
    const { players, queue, pos, serverTime, myCooldownSec, ansRemSec, canAnswer, canRaise } = meta;
    const lang = state.language || 'en';

    if (lang !== lastLangRendered) {
      lastLangRendered = lang;
      if (lang === 'hi' && inputMethod === 'keyboard') vkbdOpen = true;
      syncKeyboardAndGlideWrite(state);
    }

    const badgesEl = bodyEl.querySelector('#mv-frag-badges');
    if (badgesEl) badgesEl.innerHTML = renderFragBadgesHtml(state);

    const timersEl = bodyEl.querySelector('#mv-timers');
    if (timersEl) timersEl.innerHTML = renderTimersHtml(meta);

    const gridSig = `${state.completed_words}-${state.level}-${state.slide}-${state.screen_count}-${state.fragment?.[0]?.length || 0}`;
    if (gridSig !== lastGridSig) {
      lastGridSig = gridSig;
      const gridSlot = bodyEl.querySelector('#mv-grid-slot');
      if (gridSlot) gridSlot.innerHTML = renderGridHtml(state.fragment);
    }

    const inputEl = bodyEl.querySelector('#mv-answer-input');
    const submitBtn = bodyEl.querySelector('#mv-submit-btn');
    const raiseBtn = bodyEl.querySelector('#mv-raise-btn');
    const withdrawBtn = bodyEl.querySelector('#mv-withdraw-btn');
    const imeHintEl = bodyEl.querySelector('#mv-ime-hint');

    if (inputEl) {
      inputEl.disabled = !canAnswer;
      inputEl.lang = lang;
      inputEl.placeholder = canAnswer
        ? (lang === 'hi' ? 'Type Hindi or use keyboard / GlideWrite…' : 'Type your answer and press Enter…')
        : (isSolo ? 'Type your guess' : 'Raise your hand to answer (you can still draft using keyboard or GlideWrite)');
    }
    if (submitBtn) submitBtn.disabled = !canAnswer;
    if (raiseBtn) raiseBtn.disabled = !canRaise;
    if (withdrawBtn) withdrawBtn.disabled = pos === -1;
    if (imeHintEl) {
      imeHintEl.textContent = lang === 'ko'
        ? 'Korean IME safe: Enter during syllable composition will not submit.'
        : lang === 'hi'
          ? 'Use Devanagari keys, Phonetic Roman mode, or GlideWrite.'
          : '';
    }

    const scoresSlot = bodyEl.querySelector('#mv-scores-slot');
    if (scoresSlot) scoresSlot.innerHTML = renderScoresHtml(players, serverTime);

    const queueSlot = bodyEl.querySelector('#mv-queue-slot');
    if (queueSlot && !isSolo) queueSlot.innerHTML = renderQueueHtml(queue, ansRemSec, myCooldownSec);

    const activitySlot = bodyEl.querySelector('#mv-activity-slot');
    if (activitySlot && !isSolo) activitySlot.innerHTML = renderActivityHtml(state, serverTime, patchOnly);
  }

  function renderRevealed(state) {
    teardownInteractiveInputs();
    currentPhaseRendered = 'revealed';
    const layers = Array.isArray(state.fragments) && state.fragments.length ? state.fragments : null;
    const gridToShow = layers ? combineSubset(layers, selectedLayer) : null;
    const players = Array.isArray(state.players) ? state.players : [];

    bodyEl.innerHTML = `
      <div class="reveal-grid">
        <div class="panel panel-purple">
          <div class="reveal-stage">
            <div class="reveal-stack">
              ${gridToShow
                ? `<div class="reveal-layer ${animTrigger ? 'animating' : ''}">${renderGridHtml(gridToShow)}</div>`
                : '<p class="muted">Word reconstructed.</p>'}
            </div>
          </div>
          ${layers ? `
            <div class="layer-pills">
              ${layers.map((_, idx) => `
                <button class="seg-btn ${selectedLayer === String(idx) ? 'active' : ''}" type="button" data-layer="${idx}">Layer ${idx + 1}</button>
              `).join('')}
              <button class="seg-btn ${selectedLayer === 'all' ? 'active' : ''}" type="button" data-layer="all">All Combined</button>
              <button class="btn btn-ghost btn-sm" type="button" id="mv-replay-anim">Replay Layering</button>
            </div>
          ` : ''}
        </div>

        <div class="panel panel-cyan">
          <span class="eyebrow">Answer Revealed</span>
          <h2 class="reveal-word">${esc(state.answer || '')}</h2>
          <div class="field">
            <div class="field-label">Meaning</div>
            <p style="margin:0;">${esc(state.meaning || 'No meaning recorded.')}</p>
          </div>
          <div class="field">
            <div class="field-label">Example</div>
            <p class="muted" style="margin:0;">${esc(state.example || 'No example recorded.')}</p>
          </div>
          <div class="controls-bar" style="margin-top:16px;">
            ${isHost
              ? `<button class="btn btn-cyan" type="button" id="mv-next-word">Next Word →</button>
                 <button class="btn btn-danger" type="button" id="mv-end-revealed">End Match</button>`
              : '<span class="pill purple">Waiting for host to advance to the next word…</span>'}
          </div>
          <div style="margin-top:18px;border-top:1px solid var(--border);padding-top:12px;">
            <div class="small muted" style="margin-bottom:6px;">Current Standings</div>
            ${players.map(p => `<div class="queue-row"><span>${esc(p.username)}</span><strong class="mono">${p.score}</strong></div>`).join('')}
          </div>
        </div>
      </div>
    `;

    bodyEl.querySelectorAll('[data-layer]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedLayer = btn.dataset.layer;
        animTrigger = selectedLayer === 'all';
        renderRevealed(state);
      });
    });
    bodyEl.querySelector('#mv-replay-anim')?.addEventListener('click', () => {
      selectedLayer = 'all';
      animTrigger = true;
      renderRevealed(state);
    });
    bodyEl.querySelector('#mv-next-word')?.addEventListener('click', async () => {
      if (busy || disposed) return;
      busy = true;
      try { await roomClient.nextWord(matchId); selectedLayer = 'all'; animTrigger = true; }
      catch { showFeedback('Unable to advance to the next word.'); }
      finally { busy = false; }
      await refresh();
    });
    bodyEl.querySelector('#mv-end-revealed')?.addEventListener('click', async () => {
      if (busy || disposed) return;
      busy = true;
      try { await roomClient.endMatch(matchId); } catch { showFeedback('Unable to end match.'); }
      finally { busy = false; }
      await refresh();
    });
  }

  function renderEnded(state) {
    teardownInteractiveInputs();
    currentPhaseRendered = 'ended';
    const players = [...(Array.isArray(state.players) ? state.players : [])].sort((a, b) => b.score - a.score);
    const reasonText = outcomeLabel(state.end_reason, state.tie_breaker);
    const countsLifetime = !state.end_reason || state.end_reason === 'completed' || state.end_reason === 'completed_time_limit';

    bodyEl.innerHTML = `
      <div class="results-hero">
        <div class="panel panel-cyan" style="text-align:center;">
          ${trophySvg()}
          <span class="pill ${countsLifetime ? 'success' : 'warning'}">${esc(reasonText)}</span>
          <h2 style="font-family:var(--font-display);font-size:1.9rem;margin:10px 0 6px;">
            ${state.winner ? `${esc(state.winner)} Wins!` : isSolo ? 'Solo Match Finished' : 'Match Concluded'}
          </h2>
          <p class="muted small">${countsLifetime ? 'Counts toward lifetime scores (guests excluded).' : 'Ended early — recorded in private history only.'}</p>
        </div>

        <div class="panel panel-purple">
          <h3 style="margin-top:0;">Final Standings</h3>
          <table class="data-table">
            <thead><tr><th>#</th><th>Player</th><th>Score</th></tr></thead>
            <tbody>
              ${players.map((p, i) => `
                <tr>
                  <td>${i + 1}</td>
                  <td>${esc(p.username)} ${p.is_you ? '<span class="pill cyan" style="padding:2px 6px;font-size:0.7rem;">You</span>' : ''}</td>
                  <td class="mono"><strong>${p.score}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div class="panel">
          <h3 style="margin-top:0;">Match Summary</h3>
          <div class="quick-info-row"><span class="muted">Target Words</span><strong>${state.word_count ?? '—'}</strong></div>
          <div class="quick-info-row"><span class="muted">Solved</span><strong>${state.solved_words ?? '—'}</strong></div>
          <div class="quick-info-row"><span class="muted">Skipped</span><strong>${state.skipped_words ?? '—'}</strong></div>
          <div class="quick-info-row"><span class="muted">Duration</span><strong>${esc(formatDuration(state.created_at, state.ended_at))}</strong></div>
          <div class="quick-info-row" style="border-bottom:0;"><span class="muted">Tie-Breaker</span><strong>${state.tie_breaker ? 'Played' : 'No'}</strong></div>
        </div>
      </div>

      <div class="controls-bar" style="justify-content:center;">
        ${onRematch ? `<button class="btn btn-cyan" type="button" id="mv-rematch-btn">Play Again</button>` : ''}
        <button class="btn btn-purple" type="button" id="mv-return-btn">${isSolo ? 'Back to Mix & Match' : 'Return to Waiting Room'}</button>
      </div>
    `;

    bodyEl.querySelector('#mv-return-btn')?.addEventListener('click', () => { if (!disposed) onReturn(state); });
    bodyEl.querySelector('#mv-rematch-btn')?.addEventListener('click', () => { if (!disposed && onRematch) onRematch(state); });
  }

  function renderHeader(state) {
    const wordNum = Math.min(state.word_count || 1, (state.completed_words || 0) + (state.phase === 'ended' ? 0 : 1));
    headerEl.innerHTML = `
      <div>
        <span class="eyebrow" style="display:inline-flex;align-items:center;gap:6px;">
          ${mixMatchIconSvg('icon-mm-mark')} Mix &amp; Match ${isSolo ? '· Solo' : '· Multiplayer'}
        </span>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;">
          <strong style="font-size:1.2rem;">Word ${wordNum} / ${state.word_count ?? '—'}</strong>
          <span class="pill cyan">Level ${state.level ?? 2}${Number(state.level) === 1 ? ' (1 char)' : ''}</span>
          <span class="pill">${esc(LANG_NAMES[state.language] || state.language || 'English')}</span>
        </div>
      </div>
      <div class="controls-bar" style="margin-top:0;">
        <button class="btn btn-ghost btn-sm" type="button" id="mv-rules-btn">${icon('help')} Rules</button>
        ${isHost && state.phase !== 'ended' ? `<button class="btn btn-ghost btn-sm" type="button" id="mv-host-cfg-btn">${icon('settings')} Change Level / Next Word</button>` : ''}
      </div>
    `;
    headerEl.querySelector('#mv-rules-btn')?.addEventListener('click', onOpenRules);
    headerEl.querySelector('#mv-host-cfg-btn')?.addEventListener('click', () => {
      showHostPanel = !showHostPanel;
      renderHostSettingsModal();
    });
  }

  function renderHostSettingsModal() {
    modalEl.innerHTML = '';
    if (!showHostPanel || !lastState) return;
    const avail = Array.isArray(lastState.available_levels) && lastState.available_levels.length
      ? lastState.available_levels : [1, 2, 3, 4, 5];

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    const dlg = document.createElement('div');
    dlg.className = 'panel panel-magenta modal-dialog';
    dlg.innerHTML = `
      <div class="modal-head">
        <div>
          <span class="eyebrow">Takes Effect on Next Word</span>
          <h2 style="margin:4px 0 0;">Mid-Match Host Settings</h2>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-ghost btn-sm" type="button" id="mcfg-rules">${icon('help')} Rules</button>
          <button class="btn btn-ghost btn-sm" type="button" id="close-mcfg">Close</button>
        </div>
      </div>
      <p class="muted small">Changes never interrupt the active puzzle. Changing the level resets the automatic progression counter.</p>
      <div class="field">
        <label for="mcfg-lang">Next Word Language</label>
        <select class="input" id="mcfg-lang">
          ${Object.entries(LANG_NAMES).map(([k, v]) => `<option value="${k}" ${(lastState.next_language || lastState.language) === k ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="mcfg-lvl">Next Word Level</label>
        <select class="input" id="mcfg-lvl">
          ${avail.map(l => `<option value="${l}" ${(lastState.next_level || lastState.level) === l ? 'selected' : ''}>Level ${l}${l === 1 ? ' (1 character)' : ''}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="mcfg-screens">One-Word Screen Count Override (reverts after next word)</label>
        <input class="input" id="mcfg-screens" type="number" min="2" max="10" placeholder="Keep default (${lastState.screen_count})" />
      </div>
      <div class="controls-bar" style="justify-content:flex-end;">
        <button class="btn btn-cyan" type="button" id="apply-mcfg">Apply for Next Word</button>
      </div>
    `;
    dlg.querySelector('#mcfg-rules').addEventListener('click', onOpenRules);
    dlg.querySelector('#close-mcfg').addEventListener('click', () => { showHostPanel = false; renderHostSettingsModal(); });
    dlg.querySelector('#apply-mcfg').addEventListener('click', async () => {
      const patch = {
        language: dlg.querySelector('#mcfg-lang').value,
        level: Number(dlg.querySelector('#mcfg-lvl').value)
      };
      const ov = Number(dlg.querySelector('#mcfg-screens').value);
      if (Number.isInteger(ov) && ov >= 2 && ov <= 10) patch.screen_count_override = ov;
      try {
        await roomClient.updateMatchSettings(matchId, patch);
        showHostPanel = false;
        renderHostSettingsModal();
        await refresh();
      } catch {
        showFeedback('Selected language/level/screen configuration is unavailable.');
      }
    });
    backdrop.append(dlg);
    modalEl.append(backdrop);
  }

  function showFeedback(text) {
    const el = bodyEl.querySelector('#mv-feedback');
    if (el) el.textContent = text;
  }

  function render(state) {
    if (!state || !['countdown', 'level_announce', 'playing', 'revealed', 'ended'].includes(state.phase)) {
      throw new Error('Invalid game state');
    }
    if (typeof state.is_host === 'boolean') isHost = state.is_host;
    if (Number.isSafeInteger(state.version)) version = state.version;
    lastState = state;
    renderHeader(state);

    if (state.phase === 'countdown') renderCountdown(state);
    else if (state.phase === 'level_announce') renderLevelAnnounce(state);
    else if (state.phase === 'playing') renderPlaying(state);
    else if (state.phase === 'revealed') renderRevealed(state);
    else if (state.phase === 'ended') renderEnded(state);
  }

  async function refresh() {
    if (busy || disposed) return;
    busy = true;
    try {
      const state = await roomClient.getRound(matchId);
      if (!disposed) render(state);
    } catch (error) {
      if (disposed) return;
      if (error?.code === 'seat_in_use') {
        teardownInteractiveInputs();
        currentPhaseRendered = 'seat_in_use';
        bodyEl.innerHTML = `
          <div class="panel panel-magenta" style="text-align:center;">
            <h2>Active on Another Device</h2>
            <p class="muted">You are currently playing this match in another browser or device session.</p>
            <button class="btn btn-cyan" type="button" id="mv-transfer-btn">Continue on This Device</button>
          </div>
        `;
        bodyEl.querySelector('#mv-transfer-btn')?.addEventListener('click', async () => {
          if (!confirmTransfer() || busy || disposed) return;
          busy = true;
          try { await roomClient.transferSeat(matchId); }
          catch { /* handled on refresh */ }
          finally { busy = false; }
          await refresh();
        });
      } else if (error?.code === 'seat_expired') {
        teardownInteractiveInputs();
        currentPhaseRendered = 'seat_expired';
        bodyEl.innerHTML = `
          <div class="panel panel-purple" style="text-align:center;">
            <h2>Playing Seat Expired</h2>
            <p class="muted">You were disconnected for over 60 seconds. Your partial score is preserved in match results.</p>
            <button class="btn btn-ghost" type="button" id="mv-expired-back">Return to Waiting Room</button>
          </div>
        `;
        bodyEl.querySelector('#mv-expired-back')?.addEventListener('click', () => onReturn(lastState));
      } else {
        showFeedback('Unable to load round state. Retrying…');
      }
    } finally {
      busy = false;
    }
  }

  async function act(action, value) {
    if (busy || disposed || version === null) return false;
    busy = true;
    let succeeded = false;
    try {
      await roomClient.action(matchId, version, action, value);
      succeeded = true;
    } catch (err) {
      if (!disposed) {
        if (err?.code === 'stale' || err?.code === 'expired') showFeedback('Round updated. Refreshing…');
        else if (err?.code === 'cooldown') showFeedback('You are still on cooldown.');
        else showFeedback('Action could not be completed. Refreshing…');
      }
    } finally {
      busy = false;
    }
    await refresh();
    return succeeded;
  }

  const pollTimer = schedule(refresh, pollMs);
  tickTimer = schedule(() => {
    if (!disposed && lastState && ['countdown', 'playing'].includes(lastState.phase)) {
      const next = { ...lastState, server_time: new Date(Date.parse(lastState.server_time || new Date().toISOString()) + 1000).toISOString() };
      lastState = next;
      if (next.phase === 'countdown') renderCountdown(next);
      else if (next.phase === 'playing') renderPlaying(next, { patchOnly: true });
    }
  }, 1000);

  refresh();
  return () => {
    disposed = true;
    teardownInteractiveInputs();
    cancel(pollTimer);
    cancel(tickTimer);
  };
}
