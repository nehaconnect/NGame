import { getClientSessionId } from '../../room-client.js';
import { createFenceBoard } from './board.js';
import { DIFFICULTIES, computeFenceComparison, decodeBoardStrings, isFenceHintResolved } from './engine.js';
import { renderFenceTutorialModal } from './tutorial.js';

function formatTimer(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatRelativeTime(iso, serverOffsetMs) {
  if (!iso) return 'now';
  const diff = Math.max(0, Math.round((Date.now() + serverOffsetMs - new Date(iso).getTime()) / 1000));
  if (diff < 5) return 'Just now';
  if (diff < 60) return `${diff}s ago`;
  return `${Math.floor(diff / 60)}m ago`;
}

export function renderFenceMatchView(container, {
  supabase,
  matchId,
  roomCode,
  onReturnToWaiting,
  onBackToCatalogue
}) {
  const sessionId = getClientSessionId();
  let matchState = null;
  let serverOffsetMs = 0;
  let pollTimer = null;
  let tickTimer = null;
  let saveTimer = null;
  let boardCtrl = null;
  let localBoardStrings = null;
  let boardInitialized = false;
  let submitting = false;
  let showSolutionReview = false;
  let showDiffReview = true;
  let mobileTab = 'board'; // 'board' | 'rankings' | 'activity'
  let feedbackText = '';
  let feedbackType = '';
  let disposed = false;

  async function rpc(fn, args = {}) {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw error;
    return data;
  }

  async function saveBoardNow() {
    if (!matchState || matchState.phase === 'ended' || matchState.my_state?.status !== 'solving' || !localBoardStrings) return;
    try {
      await rpc('save_fence_board', {
        match_id: matchId,
        board_h: localBoardStrings.board_h,
        board_v: localBoardStrings.board_v,
        p_session_id: sessionId
      });
    } catch {
      // Transient save failures retry cleanly on next save or Finish
    }
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveBoardNow(); }, 1800);
  }

  async function refreshMatch() {
    if (disposed) return;
    try {
      const data = await rpc('get_fence_match', { match_id: matchId, p_session_id: sessionId });
      if (disposed) return;

      if (data?.seat_in_use) {
        matchState = data;
        renderSeatInUse();
        return;
      }

      if (data?.server_now) {
        serverOffsetMs = new Date(data.server_now).getTime() - Date.now();
      }

      const prevPhase = matchState?.phase;
      const prevStatus = matchState?.my_state?.status;
      const prevCycle = matchState?.hints?.cycle;
      const prevUnlocked = matchState?.hints?.unlocked;
      const prevRevealCount = matchState?.hints?.reveals?.length || 0;
      const prevEnded = prevPhase === 'ended';

      matchState = data;

      if (!boardInitialized) {
        localBoardStrings = {
          board_h: data.my_state.board_h,
          board_v: data.my_state.board_v
        };
        boardInitialized = true;
        renderFull();
        return;
      }

      if (
        prevPhase !== data.phase ||
        prevStatus !== data.my_state?.status ||
        prevCycle !== data.hints?.cycle ||
        prevUnlocked !== data.hints?.unlocked ||
        prevRevealCount !== (data.hints?.reveals?.length || 0) ||
        (!prevEnded && data.phase === 'ended')
      ) {
        renderFull();
        return;
      }

      updateDynamicPanels();
    } catch (err) {
      if (!matchState) {
        container.innerHTML = `
          <div class="panel panel-magenta" style="max-width:540px;margin:40px auto">
            <h2>Match Unavailable</h2>
            <p class="muted">${escapeHtml(err.message || 'Unable to load this Building a Fence match.')}</p>
            <button type="button" class="btn btn-cyan" id="fenceErrBackBtn">Return to Waiting Room</button>
          </div>
        `;
        container.querySelector('#fenceErrBackBtn')?.addEventListener('click', () => onReturnToWaiting?.());
      }
    }
  }

  function renderSeatInUse() {
    container.innerHTML = `
      <div class="panel panel-purple" style="max-width:520px;margin:40px auto;text-align:center">
        <h2>Session Active Elsewhere</h2>
        <p class="muted">This Building a Fence match is currently open in another tab or device.</p>
        <div class="setup-cta-stack" style="margin-top:16px">
          <button type="button" class="btn btn-cyan" id="fenceTakeOverSeatBtn">Continue on This Device</button>
          <button type="button" class="btn btn-ghost" id="fenceLeaveSeatBtn">Return to Waiting Room</button>
        </div>
      </div>
    `;
    container.querySelector('#fenceTakeOverSeatBtn')?.addEventListener('click', async () => {
      await rpc('transfer_fence_seat', { match_id: matchId, p_session_id: sessionId });
      await refreshMatch();
    });
    container.querySelector('#fenceLeaveSeatBtn')?.addEventListener('click', () => onReturnToWaiting?.());
  }

  function updateTimers() {
    if (!matchState || matchState.seat_in_use) return;
    const nowMs = Date.now() + serverOffsetMs;

    // 1. Synchronized Countdown Overlay (3 -> 2 -> 1 -> BUILD!)
    const cdEl = container.querySelector('#fenceCountdownNum');
    if (matchState.phase === 'countdown' && matchState.countdown_until) {
      const remMs = new Date(matchState.countdown_until).getTime() - nowMs;
      if (remMs <= 0) {
        if (cdEl) cdEl.textContent = 'BUILD!';
        refreshMatch();
      } else {
        const secs = Math.ceil(remMs / 1000);
        if (cdEl) cdEl.textContent = String(secs);
      }
    }

    // 2. Shared Authoritative Elapsed Timer
    const timerEl = container.querySelector('#fenceMatchElapsed');
    if (timerEl && matchState.started_at) {
      const elapsedS = Math.max(0, Math.floor((nowMs - new Date(matchState.started_at).getTime()) / 1000));
      timerEl.textContent = formatTimer(elapsedS);
    }

    // 3. 2-Minute Shared Hint Cooldown Countdown
    const coolEl = container.querySelector('#fenceHintCooldown');
    if (coolEl && matchState.hints?.cooldown_until) {
      const remS = Math.ceil((new Date(matchState.hints.cooldown_until).getTime() - nowMs) / 1000);
      if (remS <= 0) {
        coolEl.textContent = '00:00';
        refreshMatch();
      } else {
        coolEl.textContent = formatTimer(remS);
      }
    }
  }

  function updateDynamicPanels() {
    if (!matchState || matchState.seat_in_use) return;
    const rankHost = container.querySelector('#fenceRankingsList');
    const hintVoteHost = container.querySelector('#fenceHintVoteArea');
    const activityHost = container.querySelector('#fenceActivityList');
    if (rankHost) rankHost.innerHTML = renderRankingsHtml();
    if (hintVoteHost) {
      hintVoteHost.innerHTML = renderHintsPanelHtml();
      bindHintEvents();
    }
    if (activityHost) activityHost.innerHTML = renderActivityHtml();
  }

  function renderRankingsHtml() {
    const players = matchState.players || [];
    return players.map((p) => {
      let badge = '';
      if (p.status === 'finished') {
        badge = `<span class="badge badge-success">#${p.finish_rank} &middot; ${formatTimer(p.elapsed_seconds)}</span>`;
      } else if (p.status === 'surrendered') {
        badge = `<span class="badge badge-muted">DNF</span>`;
      } else if (p.status === 'left') {
        badge = `<span class="badge badge-muted">Left</span>`;
      } else {
        badge = `<span class="badge badge-cyan">Solving</span>`;
      }
      return `
        <div class="fence-rank-row ${p.is_you ? 'is-you' : ''}">
          <div class="rank-user">
            <span class="presence-dot ${p.is_online ? 'online' : 'offline'}" aria-hidden="true"></span>
            <span>${p.is_host ? '&#128081; ' : ''}${escapeHtml(p.username)}${p.is_you ? ' <small class="muted">(You)</small>' : ''}</span>
          </div>
          <div class="rank-meta">
            ${p.incorrect_attempts > 0 ? `<small class="muted" title="Incorrect Finish attempts">${p.incorrect_attempts} &times;</small>` : ''}
            ${badge}
          </div>
        </div>
      `;
    }).join('');
  }

  function classifyMultiplayerHint(hr, arr) {
    if (!hr || !arr) return hr;
    const k = hr.kind || hr.type || 'h';
    const val = k === 'h' ? arr.h?.[hr.r]?.[hr.c] : arr.v?.[hr.r]?.[hr.c];
    const shouldLine = Boolean(hr.should_be_line);
    if (shouldLine && val === 'x') {
      return {
        ...hr,
        kind: k,
        hintCategory: 'fix_mistake',
        title: 'Replace mistaken X mark',
        actionLabel: 'Remove the X mark and draw a fence line here'
      };
    }
    if (!shouldLine && val === '1') {
      return {
        ...hr,
        kind: k,
        hintCategory: 'fix_mistake',
        title: 'Remove mistaken line',
        actionLabel: 'Erase this line — no fence belongs on this edge'
      };
    }
    return {
      ...hr,
      kind: k,
      hintCategory: shouldLine ? 'draw_line' : 'no_line',
      title: shouldLine ? 'Draw a fence line here' : 'No line belongs here',
      actionLabel: shouldLine
        ? 'Draw a fence line along the green guide'
        : 'Leave open or mark X on the highlighted edge'
    };
  }

  function getActiveSharedBoardHints() {
    const reveals = matchState?.hints?.reveals || [];
    const latest = reveals[reveals.length - 1];
    if (!latest || !matchState?.puzzle) return [];
    const puz = matchState.puzzle;
    const arr = boardCtrl
      ? boardCtrl.getArrays()
      : decodeBoardStrings(puz.rows, puz.cols, localBoardStrings?.board_h, localBoardStrings?.board_v);
    const classified = classifyMultiplayerHint(latest, arr);
    return isFenceHintResolved(classified, arr.h, arr.v) ? [] : [classified];
  }

  function renderHintsPanelHtml() {
    const hints = matchState.hints || {};
    const myStatus = matchState.my_state?.status;
    const players = (matchState.players || []).filter((p) => p.status === 'solving');
    const reveals = hints.reveals || [];
    const inCooldown = Boolean(hints.cooldown_until && new Date(hints.cooldown_until).getTime() > Date.now() + serverOffsetMs);
    const puz = matchState.puzzle;
    const arr = boardCtrl
      ? boardCtrl.getArrays()
      : puz && localBoardStrings
        ? decodeBoardStrings(puz.rows, puz.cols, localBoardStrings.board_h, localBoardStrings.board_v)
        : null;

    return `
      <div class="card-row-head">
        <h3>Shared Hints</h3>
        <span class="badge ${inCooldown ? 'badge-warning' : hints.unlocked ? 'badge-success' : 'badge-muted'}">
          ${inCooldown ? 'Cooldown' : hints.unlocked ? 'Unlocked' : 'Locked'}
        </span>
      </div>

      ${inCooldown ? `
        <p class="fence-hint-status-text">Hints exhausted. Next hint cycle available in <strong id="fenceHintCooldown" class="mono-inline">--:--</strong>.</p>
      ` : hints.unlocked ? `
        <p class="fence-hint-status-text ok">Hints unlocked &mdash; All players agreed. <strong>${hints.remaining}/5</strong> left in Cycle ${hints.cycle}.</p>
      ` : `
        <div class="fence-vote-progress">
          <div class="vote-count-big">${hints.votes_count || 0} / ${hints.eligible_voters || 0} votes</div>
          <div class="progress-track"><div class="progress-fill" style="width:${hints.eligible_voters ? Math.round(((hints.votes_count || 0) / hints.eligible_voters) * 100) : 0}%"></div></div>
          <p class="muted" style="font-size:0.8rem;margin:6px 0 8px">Hints unlock when all active solving players agree.</p>
          <div class="hint-voter-pills">
            ${players.map((p) => `
              <span class="voter-pill ${p.voted_hint ? 'agreed' : ''}">
                ${escapeHtml(p.username)}: ${p.voted_hint ? 'Agreed' : 'Waiting'}
              </span>
            `).join('')}
          </div>
        </div>
      `}

      ${myStatus === 'solving' && matchState.phase === 'playing' ? `
        <div class="fence-hint-buttons-row">
          ${!hints.unlocked && !inCooldown ? `
            <button type="button" class="btn ${matchState.my_state.my_voted ? 'btn-ghost' : 'btn-purple'}" id="fenceVoteHintBtn">
              ${matchState.my_state.my_voted ? 'Withdraw Vote' : 'Request Hint'}
            </button>
          ` : ''}
          <button type="button" class="btn btn-cyan" id="fenceUseHintBtn" ${(!hints.unlocked || inCooldown || hints.remaining <= 0) ? 'disabled' : ''}>
            Use Hint (${hints.remaining}/5)
          </button>
        </div>
      ` : ''}

      ${reveals.length > 0 ? `
        <div class="fence-reveals-log">
          ${reveals.slice(-3).reverse().map((hr, idx) => {
            const cHint = classifyMultiplayerHint(hr, arr);
            const cat = cHint.hintCategory || (hr.should_be_line ? 'draw_line' : 'no_line');
            const toneClass = cat === 'fix_mistake' ? 'is-fix' : cat === 'draw_line' ? 'is-line' : 'is-empty';
            const isLatest = idx === 0;
            const resolved = arr ? isFenceHintResolved(cHint, arr.h, arr.v) : false;
            return `
              <div class="fence-hint-callout ${toneClass}">
                <div class="fence-hint-callout-head">
                  <strong>Hint #${hr.seq}: ${escapeHtml(cHint.title)} (${escapeHtml(hr.used_by)})</strong>
                  ${isLatest && resolved ? '<span class="badge badge-success">Applied</span>' : ''}
                </div>
                <p>${escapeHtml(hr.explanation)}</p>
                ${isLatest && !resolved && myStatus === 'solving' ? `
                  <div class="fence-hint-action-row">
                    <span class="fence-hint-action-label">${escapeHtml(cHint.actionLabel)}</span>
                    <button type="button" class="btn btn-ghost btn-sm" data-focus-hint="${cHint.kind}:${hr.r}:${hr.c}">Focus</button>
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}
    `;
  }

  function renderActivityHtml() {
    const items = matchState.activity || [];
    if (items.length === 0) return `<p class="muted">Match activity will appear here.</p>`;
    return items.map((ev) => {
      const tone = ev.kind === 'incorrect_submit' ? 'err' : ev.kind === 'player_finished' || ev.kind === 'hints_unlocked' ? 'ok' : '';
      const prefix = ev.actor_name ? `${escapeHtml(ev.actor_name)} ` : '';
      return `
        <div class="activity-item ${tone}">
          <span>${prefix}${escapeHtml(ev.message)}</span>
          <small>${formatRelativeTime(ev.created_at, serverOffsetMs)}</small>
        </div>
      `;
    }).join('');
  }

  function bindHintEvents() {
    container.querySelector('#fenceVoteHintBtn')?.addEventListener('click', async () => {
      try {
        const approve = !matchState.my_state.my_voted;
        await rpc('vote_fence_hint', { match_id: matchId, approve, p_session_id: sessionId });
        await refreshMatch();
      } catch (err) {
        feedbackText = err.message || 'Unable to update vote.';
        feedbackType = 'err';
        updateFeedbackEl();
      }
    });

    container.querySelector('#fenceUseHintBtn')?.addEventListener('click', async () => {
      try {
        await rpc('use_fence_hint', { match_id: matchId, p_session_id: sessionId });
        await refreshMatch();
      } catch (err) {
        feedbackText = err.message || 'Unable to reveal shared hint.';
        feedbackType = 'err';
        updateFeedbackEl();
      }
    });

    container.querySelectorAll('[data-focus-hint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [k, rStr, cStr] = String(btn.dataset.focusHint || '').split(':');
        if (boardCtrl && (k === 'h' || k === 'v')) {
          boardCtrl.focusEdge(k, Number(rStr), Number(cStr));
        }
      });
    });
  }

  function updateFeedbackEl() {
    const el = container.querySelector('#fenceMultiFeedback');
    if (!el) return;
    el.textContent = feedbackText;
    el.className = `fence-feedback-banner ${feedbackType ? `is-${feedbackType}` : ''}`;
    el.hidden = !feedbackText;
  }

  function renderFull() {
    if (!matchState || matchState.seat_in_use) return;
    const puz = matchState.puzzle;
    const diffCfg = DIFFICULTIES[puz.difficulty] || { label: puz.difficulty };
    const isEnded = matchState.phase === 'ended';
    const isCountdown = matchState.phase === 'countdown';
    const myStatus = matchState.my_state?.status;
    const readOnlyBoard = isEnded || isCountdown || myStatus !== 'solving';

    if (isEnded) {
      const players = matchState.players || [];
      const winner = players.find((p) => p.is_winner);
      const durationS = matchState.ended_at && matchState.started_at
        ? Math.max(0, Math.round((new Date(matchState.ended_at).getTime() - new Date(matchState.started_at).getTime()) / 1000))
        : 0;

      const hasSol = Boolean(showSolutionReview && matchState.solution);
      const userArr = localBoardStrings
        ? decodeBoardStrings(puz.rows, puz.cols, localBoardStrings.board_h, localBoardStrings.board_v)
        : decodeBoardStrings(puz.rows, puz.cols, '', '');
      const solArr = hasSol
        ? decodeBoardStrings(puz.rows, puz.cols, matchState.solution.h, matchState.solution.v)
        : null;
      const cmp = hasSol && solArr
        ? computeFenceComparison(puz.rows, puz.cols, puz.clues, userArr.h, userArr.v, solArr.h, solArr.v)
        : null;

      container.innerHTML = `
        <section class="fence-results-wrap">
          <div class="panel panel-cyan fence-results-card">
            <div class="results-banner">
              <span class="badge badge-cyan">Building a Fence &middot; Room ${escapeHtml(roomCode || '')}</span>
              <h2>${winner ? `${escapeHtml(winner.username)} Wins 1st Place!` : matchState.end_reason === 'ended_early' ? 'Match Ended Early' : 'Match Complete'}</h2>
              <p class="muted">${diffCfg.label} (${puz.rows}&times;${puz.cols}) &middot; Shared hints used: ${matchState.hints?.total_used || 0} &middot; Duration: ${formatTimer(durationS)}</p>
            </div>

            <div class="results-split-grid">
              <div>
                <h3>Final Standings</h3>
                <div class="fence-results-table">
                  ${players.map((p) => `
                    <div class="fence-rank-row ${p.is_winner ? 'is-winner' : ''} ${p.is_you ? 'is-you' : ''}">
                      <div class="rank-user">
                        <strong>${p.finish_rank ? `#${p.finish_rank}` : 'DNF'}</strong>
                        <span>${escapeHtml(p.username)}</span>
                      </div>
                      <div class="rank-meta">
                        <small class="muted">${p.incorrect_attempts} wrong</small>
                        <span class="badge ${p.status === 'finished' ? 'badge-success' : 'badge-muted'}">
                          ${p.status === 'finished' ? formatTimer(p.elapsed_seconds) : 'Did Not Finish'}
                        </span>
                      </div>
                    </div>
                  `).join('')}
                </div>

                <div class="results-actions-stack">
                  <button type="button" class="btn btn-cyan" id="fenceReturnWaitBtn">Return to Waiting Room</button>
                  <button type="button" class="btn btn-purple" id="fenceToggleReviewBtn">
                    ${showSolutionReview ? 'Hide Solution Review' : 'Show Verified Solution Review'}
                  </button>
                  <button type="button" class="btn btn-ghost" id="fenceResultsCatBtn">Game Catalogue</button>
                </div>
              </div>

              <div class="fence-review-board-panel">
                <div class="fence-comparison-head" style="margin-bottom:8px">
                  <h3>${hasSol ? 'Your Final Board vs Correct Answer' : 'Your Final Board'}</h3>
                  ${hasSol ? `
                    <label class="fence-diff-toggle">
                      <input type="checkbox" id="fenceMultiShowDiffToggle" ${showDiffReview ? 'checked' : ''} />
                      <span>Show Differences</span>
                    </label>
                  ` : ''}
                </div>
                ${cmp ? `
                  <div class="fence-summary-metrics" style="margin-bottom:10px">
                    <div class="metric-box"><span>Correct</span><strong class="text-ok">${cmp.correctEdges}</strong></div>
                    <div class="metric-box"><span>Incorrect</span><strong class="${cmp.extraEdges > 0 ? 'text-err' : ''}">${cmp.extraEdges}</strong></div>
                    <div class="metric-box"><span>Missing</span><strong class="${cmp.missingEdges > 0 ? 'text-warn' : ''}">${cmp.missingEdges}</strong></div>
                    <div class="metric-box"><span>Unsatisfied Clues</span><strong class="${cmp.unsatisfiedClues > 0 ? 'text-err' : 'text-ok'}">${cmp.unsatisfiedClues}</strong></div>
                  </div>
                ` : ''}
                ${hasSol ? `
                  <div class="fence-comparison-grid fence-comparison-compact">
                    <div class="fence-compare-panel">
                      <div class="fence-compare-label"><strong>Your Answer</strong></div>
                      <div id="fenceEndBoardHost"></div>
                    </div>
                    <div class="fence-compare-panel">
                      <div class="fence-compare-label"><strong>Correct Answer</strong></div>
                      <div id="fenceEndSolutionHost"></div>
                    </div>
                  </div>
                ` : `<div id="fenceEndBoardHost"></div>`}
              </div>
            </div>
          </div>
        </section>
      `;

      const endBoardHost = container.querySelector('#fenceEndBoardHost');
      createFenceBoard(endBoardHost, {
        rows: puz.rows,
        cols: puz.cols,
        clues: puz.clues,
        initialBoard: localBoardStrings,
        diffOverlay: cmp ? { showDiff: showDiffReview, diffH: cmp.diffH, diffV: cmp.diffV } : null,
        readOnly: true,
        showTools: false,
        compact: true
      });
      if (hasSol && matchState.solution) {
        createFenceBoard(container.querySelector('#fenceEndSolutionHost'), {
          rows: puz.rows,
          cols: puz.cols,
          clues: puz.clues,
          initialBoard: { board_h: matchState.solution.h, board_v: matchState.solution.v },
          readOnly: true,
          showTools: false,
          compact: true
        });
      }

      container.querySelector('#fenceMultiShowDiffToggle')?.addEventListener('change', (e) => {
        showDiffReview = Boolean(e.target.checked);
        renderFull();
      });
      container.querySelector('#fenceReturnWaitBtn')?.addEventListener('click', () => onReturnToWaiting?.());
      container.querySelector('#fenceResultsCatBtn')?.addEventListener('click', () => onBackToCatalogue?.());
      container.querySelector('#fenceToggleReviewBtn')?.addEventListener('click', () => {
        showSolutionReview = !showSolutionReview;
        renderFull();
      });
      return;
    }

    container.innerHTML = `
      <section class="fence-play-layout">
        <div class="fence-play-header">
          <div class="fence-play-title">
            <span class="eyebrow">Game 02 &middot; Room ${escapeHtml(roomCode || '')}</span>
            <h2>Building a Fence <span class="badge badge-cyan">${diffCfg.label} &middot; ${puz.rows}&times;${puz.cols}</span></h2>
          </div>
          <div class="fence-play-controls-bar">
            <div class="timer-pill"><span>Elapsed</span><strong id="fenceMatchElapsed">00:00</strong></div>
            <button type="button" class="btn btn-ghost btn-sm" id="fenceMatchRulesBtn">Rules</button>
            ${matchState.is_host ? `<button type="button" class="btn btn-ghost btn-sm" id="fenceHostEndMatchBtn">End Match</button>` : ''}
            <button type="button" class="btn btn-ghost btn-sm" id="fenceBackWaitMatchBtn">Waiting Room</button>
          </div>
        </div>

        <div class="fence-mobile-tabs filter-pills" role="tablist">
          <button type="button" class="filter-pill ${mobileTab === 'board' ? 'active' : ''}" data-mtab="board">Board</button>
          <button type="button" class="filter-pill ${mobileTab === 'rankings' ? 'active' : ''}" data-mtab="rankings">Rankings &amp; Hints</button>
          <button type="button" class="filter-pill ${mobileTab === 'activity' ? 'active' : ''}" data-mtab="activity">Activity</button>
        </div>

        <div class="fence-play-grid">
          <div class="fence-board-column ${mobileTab !== 'board' ? 'mobile-hidden' : ''}">
            <div class="fence-board-card ${isCountdown ? 'is-countdown' : ''}">
              <div id="fenceMultiBoardHost"></div>
              ${isCountdown ? `
                <div class="fence-pause-overlay fence-countdown-overlay">
                  <span class="eyebrow">Synchronized Start</span>
                  <strong id="fenceCountdownNum" class="countdown-big">3</strong>
                  <p>Everyone starts the exact same puzzle together!</p>
                </div>
              ` : ''}
            </div>

            ${myStatus === 'finished' ? `
              <div class="fence-feedback-banner is-ok">
                You finished in <strong>#${matchState.my_state.finish_rank} place</strong> (${formatTimer(matchState.my_state.elapsed_seconds)})! Waiting for remaining players to finish before full solution review unlocks.
              </div>
            ` : myStatus === 'surrendered' ? `
              <div class="fence-feedback-banner">You surrendered (Did Not Finish). Watch live rankings and activity below until the match ends.</div>
            ` : `
              <div id="fenceMultiFeedback" class="fence-feedback-banner" hidden></div>
              <div class="fence-finish-bar">
                <button type="button" class="btn btn-cyan btn-full fence-finish-btn" id="fenceMultiFinishBtn" ${submitting || isCountdown ? 'disabled' : ''}>
                  ${submitting ? 'Checking Fence...' : 'Finish'}
                </button>
                <button type="button" class="btn btn-ghost btn-sm" id="fenceSurrenderBtn" ${isCountdown ? 'disabled' : ''}>Surrender (DNF)</button>
              </div>
            `}
          </div>

          <aside class="fence-sidebar-column ${mobileTab === 'board' ? 'mobile-hidden' : ''}">
            <div class="panel ${mobileTab === 'activity' ? 'mobile-hidden' : ''}">
              <h3>Live Rankings</h3>
              <div id="fenceRankingsList">${renderRankingsHtml()}</div>
            </div>

            <div class="panel panel-purple ${mobileTab === 'activity' ? 'mobile-hidden' : ''}" id="fenceHintVoteArea">
              ${renderHintsPanelHtml()}
            </div>

            <div class="panel ${mobileTab === 'rankings' ? 'mobile-hidden' : ''}">
              <h3>Live Activity</h3>
              <div id="fenceActivityList" class="activity-scroll">${renderActivityHtml()}</div>
            </div>
          </aside>
        </div>
      </section>
    `;

    const boardHost = container.querySelector('#fenceMultiBoardHost');
    boardCtrl = createFenceBoard(boardHost, {
      rows: puz.rows,
      cols: puz.cols,
      clues: puz.clues,
      initialBoard: localBoardStrings,
      hints: getActiveSharedBoardHints(),
      readOnly: readOnlyBoard,
      showTools: myStatus === 'solving',
      onChange(nextStrings) {
        localBoardStrings = nextStrings;
        if (boardCtrl) {
          boardCtrl.setHints(getActiveSharedBoardHints());
          const hintVoteHost = container.querySelector('#fenceHintVoteArea');
          if (hintVoteHost && (matchState.hints?.reveals?.length || 0) > 0) {
            hintVoteHost.innerHTML = renderHintsPanelHtml();
            bindHintEvents();
          }
        }
        scheduleSave();
      }
    });

    updateFeedbackEl();
    updateTimers();
    bindHintEvents();

    container.querySelectorAll('[data-mtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mobileTab = btn.dataset.mtab;
        renderFull();
      });
    });

    // Opening rules during multiplayer NEVER pauses shared game timer!
    container.querySelector('#fenceMatchRulesBtn')?.addEventListener('click', () => renderFenceTutorialModal());
    container.querySelector('#fenceBackWaitMatchBtn')?.addEventListener('click', async () => {
      await saveBoardNow();
      onReturnToWaiting?.();
    });

    container.querySelector('#fenceMultiFinishBtn')?.addEventListener('click', async () => {
      if (submitting || !boardCtrl) return;
      submitting = true;
      feedbackText = '';
      renderFull();
      try {
        const stateStrings = boardCtrl.getBoardState();
        localBoardStrings = stateStrings;
        const res = await rpc('submit_fence_finish', {
          match_id: matchId,
          board_h: stateStrings.board_h,
          board_v: stateStrings.board_v,
          p_session_id: sessionId
        });
        if (res?.seat_in_use) {
          renderSeatInUse();
          return;
        }
        if (res?.accepted) {
          feedbackText = `Valid fence! You finished in #${res.finish_rank} place (${formatTimer(res.elapsed_seconds)})!`;
          feedbackType = 'ok';
        } else {
          feedbackText = res?.message || 'Not quite right. Check your fence and try again.';
          feedbackType = 'err';
        }
        await refreshMatch();
      } catch (err) {
        feedbackText = err.message || 'Unable to submit right now. Your board has been preserved.';
        feedbackType = 'err';
      } finally {
        submitting = false;
        renderFull();
      }
    });

    container.querySelector('#fenceSurrenderBtn')?.addEventListener('click', async () => {
      if (!window.confirm('Surrender this puzzle? You will be marked Did Not Finish (DNF).')) return;
      await rpc('surrender_fence_match', { match_id: matchId, p_session_id: sessionId });
      await refreshMatch();
    });

    container.querySelector('#fenceHostEndMatchBtn')?.addEventListener('click', async () => {
      if (!window.confirm('End this Building a Fence match early for all players?')) return;
      await rpc('end_fence_match', { match_id: matchId });
      await refreshMatch();
    });
  }

  function onBeforeUnload() {
    saveBoardNow();
  }
  window.addEventListener('pagehide', onBeforeUnload);

  refreshMatch();
  pollTimer = setInterval(refreshMatch, 2200);
  tickTimer = setInterval(updateTimers, 500);

  return {
    destroy() {
      disposed = true;
      window.removeEventListener('pagehide', onBeforeUnload);
      if (pollTimer) clearInterval(pollTimer);
      if (tickTimer) clearInterval(tickTimer);
      if (saveTimer) clearTimeout(saveTimer);
    }
  };
}
