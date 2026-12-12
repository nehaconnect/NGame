import { createFenceBoard } from './board.js';
import {
  DIFFICULTIES,
  computeFenceComparison,
  computeSoloHint,
  decodeBoardStrings,
  encodeBoardStrings,
  isFenceHintResolved,
  solveSlitherlink,
  validateFenceSolution
} from './engine.js';
import { getFencePuzzleById, getFencePuzzlesByDifficulty } from './puzzles.js';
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

const REVEALED_STORAGE_KEY = 'ngame_fence_revealed_attempts';

function loadRevealedAttemptIds() {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(REVEALED_STORAGE_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

function saveRevealedAttemptIds(set) {
  try {
    sessionStorage.setItem(REVEALED_STORAGE_KEY, JSON.stringify([...set]));
  } catch {}
}

export function renderFenceSoloView(container, {
  isGuest = false,
  soloStats = null,
  onRecordCompletion,
  onExit
}) {
  let screen = 'setup'; // 'setup' | 'playing' | 'completed'
  let subview = 'board'; // 'board' | 'incorrect_result' | 'reveal_confirm' | 'comparison' | 'retry_confirm'
  let returnSubview = 'board';
  let selectedDiff = 'beginner';
  let selectedMode = 'random'; // 'random' | 'pick'
  let pickedPuzzleId = '';

  // Active game runtime state
  let puzzle = null;
  let boardCtrl = null;
  let runtimeSolution = null; // Solved lazily ONLY when needed for Hints or Answer Reveal
  let elapsedSeconds = 0;
  let userPaused = false;
  let hintsUsed = 0;
  let incorrectAttempts = 0;
  let solutionRevealed = false;
  let completedSuccess = false;
  let usedHintKeys = new Set();
  let activeHint = null;
  let lastShownHint = null;
  let hintWasResolved = false;
  let submittedSnapshot = null; // { board_h, board_v, arrays, message }
  let showDiff = true;
  let comparisonMobileTab = 'yours'; // 'yours' | 'correct'
  let timerId = null;
  let finishMessage = '';
  let finishMessageType = '';

  const revealedAttemptIds = loadRevealedAttemptIds();
  const localGuestSolved = new Set(
    JSON.parse(localStorage.getItem('ngame_fence_guest_solved') || '[]')
  );

  function getSolvedSet() {
    const serverIds = Array.isArray(soloStats?.solved_ids) ? soloStats.solved_ids : [];
    return new Set([...serverIds, ...localGuestSolved]);
  }

  function getCompletionTypeLabel(isDone = completedSuccess) {
    if (solutionRevealed) {
      return isDone ? 'Solution-assisted' : 'Solution-assisted';
    }
    if (hintsUsed > 0) return 'Hint-assisted';
    return 'Unassisted';
  }

  function ensureSolution() {
    if (runtimeSolution || !puzzle) return runtimeSolution;
    const solved = solveSlitherlink(puzzle.rows, puzzle.cols, puzzle.clues, 1, 180000);
    if (solved.count >= 1) runtimeSolution = solved.solutions[0];
    return runtimeSolution;
  }

  function stopTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function startTimer() {
    stopTimer();
    timerId = setInterval(() => {
      if (screen !== 'playing' || userPaused || subview !== 'board') return;
      elapsedSeconds += 1;
      const el = container.querySelector('#fenceSoloTimer');
      if (el) el.textContent = formatTimer(elapsedSeconds);
    }, 1000);
  }

  function syncSidebarStats() {
    const countEl = container.querySelector('#fenceSoloHintsCount');
    if (countEl) countEl.textContent = String(hintsUsed);
    const incEl = container.querySelector('#fenceSoloAttempts');
    if (incEl) incEl.textContent = String(incorrectAttempts);
    const typeEl = container.querySelector('#fenceSoloCompletionType');
    if (typeEl) typeEl.textContent = getCompletionTypeLabel(false);
    const revEl = container.querySelector('#fenceSoloRevealedBadge');
    if (revEl) revEl.hidden = !solutionRevealed;
  }

  function startPuzzle(targetPuzzle) {
    stopTimer();
    puzzle = targetPuzzle;
    boardCtrl = null;
    runtimeSolution = null;
    elapsedSeconds = 0;
    userPaused = false;
    hintsUsed = 0;
    incorrectAttempts = 0;
    solutionRevealed = revealedAttemptIds.has(targetPuzzle.id);
    completedSuccess = false;
    usedHintKeys = new Set();
    activeHint = null;
    lastShownHint = null;
    hintWasResolved = false;
    submittedSnapshot = null;
    showDiff = true;
    comparisonMobileTab = 'yours';
    finishMessage = '';
    finishMessageType = '';
    screen = 'playing';
    subview = 'board';
    renderFull();
    startTimer();
  }

  function renderFeedback() {
    const el = container.querySelector('#fenceSoloFeedback');
    if (!el) return;
    el.textContent = finishMessage;
    el.className = `fence-feedback-banner ${finishMessageType ? `is-${finishMessageType}` : ''}`;
    el.hidden = !finishMessage;
  }

  function renderHintBox(hintObj, resolvedFlag = false) {
    const el = container.querySelector('#fenceSoloHintPanel');
    if (!el) return;
    syncSidebarStats();
    if (!hintObj) {
      el.innerHTML = `<p class="muted" style="margin:0">Solo mode gives unlimited guided hints with no voting or cooldown.</p>`;
      return;
    }

    const cat = hintObj.hintCategory || (hintObj.should_be_line ? 'draw_line' : 'no_line');
    const toneClass = cat === 'fix_mistake' ? 'is-fix' : cat === 'draw_line' ? 'is-line' : 'is-empty';

    el.innerHTML = `
      <div class="fence-hint-callout ${toneClass}">
        <div class="fence-hint-callout-head">
          <strong>Hint #${hintsUsed}: ${escapeHtml(hintObj.title || (hintObj.should_be_line ? 'Draw a fence line' : 'No line belongs here'))}</strong>
          ${resolvedFlag ? '<span class="badge badge-success">Completed</span>' : ''}
        </div>
        <p>${escapeHtml(hintObj.explanation)}</p>
        ${hintObj.actionLabel && !resolvedFlag ? `
          <div class="fence-hint-action-row">
            <span class="fence-hint-action-label">${escapeHtml(hintObj.actionLabel)}</span>
            ${activeHint ? `<button type="button" class="btn btn-ghost btn-sm" id="fenceFocusHintBtn">Focus on Hint</button>` : ''}
          </div>
        ` : ''}
      </div>
    `;

    el.querySelector('#fenceFocusHintBtn')?.addEventListener('click', () => {
      if (activeHint && boardCtrl) {
        boardCtrl.focusEdge(activeHint.kind || activeHint.type, activeHint.r, activeHint.c);
      }
    });
  }

  function handleUseSoloHint() {
    if (!puzzle || userPaused || subview !== 'board' || !boardCtrl) return;
    const sol = ensureSolution();
    if (!sol) {
      finishMessage = 'Unable to compute a logical hint for this puzzle state.';
      finishMessageType = 'err';
      renderFeedback();
      return;
    }
    const arr = boardCtrl.getArrays();
    let hint = computeSoloHint(
      puzzle.rows,
      puzzle.cols,
      puzzle.clues,
      arr.h,
      arr.v,
      sol.h,
      sol.v,
      usedHintKeys
    );
    // Fallback if previous hints remain unapplied while other unresolved edges exist
    if (!hint && usedHintKeys.size > 0) {
      hint = computeSoloHint(puzzle.rows, puzzle.cols, puzzle.clues, arr.h, arr.v, sol.h, sol.v, new Set());
    }
    if (!hint) {
      finishMessage = 'Every line and empty edge matches the solution — click Finish to submit!';
      finishMessageType = 'ok';
      renderFeedback();
      return;
    }

    finishMessage = '';
    finishMessageType = '';
    renderFeedback();

    hintsUsed += 1;
    usedHintKeys.add(hint.key);
    activeHint = hint;
    lastShownHint = hint;
    hintWasResolved = false;

    // Replace previous temporary board highlight with the new active hint
    boardCtrl.setHints([hint]);
    renderHintBox(hint, false);
  }

  function setPausedState(nextPaused) {
    userPaused = Boolean(nextPaused);
    const cardEl = container.querySelector('#fenceSoloBoardCard');
    const pauseOverlay = container.querySelector('#fenceSoloPauseOverlay');
    const pauseBtn = container.querySelector('#fencePauseBtn');
    const finishBtn = container.querySelector('#fenceSoloFinishBtn');
    const hintBtn = container.querySelector('#fenceSoloUseHintBtn');
    if (cardEl) cardEl.classList.toggle('is-paused', userPaused);
    if (pauseOverlay) pauseOverlay.hidden = !userPaused;
    if (pauseBtn) pauseBtn.textContent = userPaused ? 'Resume' : 'Pause';
    if (finishBtn) finishBtn.disabled = userPaused;
    if (hintBtn) hintBtn.disabled = userPaused;
    boardCtrl?.setHiddenPaused(userPaused);
  }

  function switchSubview(nextSubview) {
    subview = nextSubview;
    const playingWrap = container.querySelector('#fenceSoloPlayingWrap');
    const overlayWrap = container.querySelector('#fenceSoloOverlayWrap');
    if (playingWrap) {
      playingWrap.hidden = nextSubview !== 'board';
    }
    if (overlayWrap) {
      overlayWrap.hidden = nextSubview === 'board';
      if (nextSubview === 'board') {
        overlayWrap.innerHTML = '';
        syncSidebarStats();
      } else {
        renderOverlaySubview(overlayWrap);
      }
    }
  }

  async function handleFinishClick() {
    if (!puzzle || userPaused || subview !== 'board' || !boardCtrl) return;
    const arr = boardCtrl.getArrays();
    const encoded = encodeBoardStrings(puzzle.rows, puzzle.cols, arr);
    const validation = validateFenceSolution(puzzle.rows, puzzle.cols, puzzle.clues, arr.h, arr.v);

    submittedSnapshot = {
      board_h: encoded.board_h,
      board_v: encoded.board_v,
      arrays: arr,
      message: validation.message
    };

    if (!validation.valid) {
      incorrectAttempts += 1;
      finishMessage = '';
      finishMessageType = '';
      renderFeedback();
      syncSidebarStats();
      switchSubview('incorrect_result');
      return;
    }

    stopTimer();
    completedSuccess = true;
    localGuestSolved.add(puzzle.id);
    localStorage.setItem('ngame_fence_guest_solved', JSON.stringify([...localGuestSolved]));
    if (!soloStats?.solved_ids?.includes(puzzle.id)) {
      soloStats?.solved_ids?.push(puzzle.id);
    }

    if (solutionRevealed) {
      revealedAttemptIds.delete(puzzle.id);
      saveRevealedAttemptIds(revealedAttemptIds);
    }

    if (!isGuest && typeof onRecordCompletion === 'function') {
      await onRecordCompletion({
        puzzle_id: puzzle.id,
        elapsed_seconds: elapsedSeconds,
        hints_used: solutionRevealed ? Math.max(hintsUsed, 1) : hintsUsed,
        incorrect_attempts: incorrectAttempts,
        completed: true,
        board_h: encoded.board_h,
        board_v: encoded.board_v
      });
    }

    screen = 'completed';
    renderFull();
  }

  function renderOverlaySubview(overlayWrap) {
    const diffCfg = DIFFICULTIES[puzzle.difficulty];
    const typeLabel = getCompletionTypeLabel(completedSuccess);

    if (subview === 'incorrect_result') {
      overlayWrap.innerHTML = `
        <section class="fence-result-stage">
          <div class="panel panel-purple fence-review-card">
            <div class="fence-result-header">
              <span class="badge badge-warning">Submission Check &middot; #${puzzle.id.toUpperCase()}</span>
              <h2>Not quite there yet!</h2>
              <p class="fence-result-lead">
                Your fence does not satisfy all the puzzle conditions. You can continue solving, retry the puzzle or reveal the correct answer to understand your mistakes.
              </p>
            </div>

            ${submittedSnapshot?.message ? `
              <div class="fence-feedback-banner is-err">${escapeHtml(submittedSnapshot.message)}</div>
            ` : ''}

            <div class="complete-metrics-grid">
              <div class="metric-box"><span>Time Elapsed</span><strong>${formatTimer(elapsedSeconds)}</strong></div>
              <div class="metric-box"><span>Incorrect Checks</span><strong>${incorrectAttempts}</strong></div>
              <div class="metric-box"><span>Hints Used</span><strong>${hintsUsed}</strong></div>
              <div class="metric-box"><span>Completion Type</span><strong>${escapeHtml(typeLabel)}</strong></div>
            </div>

            <div class="fence-result-actions">
              <button type="button" class="btn btn-cyan" id="fenceContinueSolvingBtn">Continue Solving</button>
              <button type="button" class="btn btn-ghost" id="fenceRetryFromResultBtn">Retry Puzzle</button>
              <button type="button" class="btn btn-purple" id="fenceRevealFromResultBtn">Reveal Answer</button>
            </div>
          </div>
        </section>
      `;

      overlayWrap.querySelector('#fenceContinueSolvingBtn')?.addEventListener('click', () => switchSubview('board'));
      overlayWrap.querySelector('#fenceRetryFromResultBtn')?.addEventListener('click', () => {
        returnSubview = 'incorrect_result';
        switchSubview('retry_confirm');
      });
      overlayWrap.querySelector('#fenceRevealFromResultBtn')?.addEventListener('click', () => {
        if (solutionRevealed) {
          ensureSolution();
          switchSubview('comparison');
        } else {
          returnSubview = 'incorrect_result';
          switchSubview('reveal_confirm');
        }
      });
      return;
    }

    if (subview === 'reveal_confirm') {
      overlayWrap.innerHTML = `
        <section class="fence-result-stage">
          <div class="panel panel-purple fence-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="fenceRevealTitle">
            <span class="badge badge-warning">Confirm Answer Reveal</span>
            <h2 id="fenceRevealTitle">Reveal the Complete Solution?</h2>
            <p class="fence-result-lead">
              Revealing the answer will show the complete solution. You can still continue solving, but this puzzle will be recorded as assisted.
            </p>
            <div class="fence-result-actions">
              <button type="button" class="btn btn-purple" id="fenceConfirmRevealBtn">Reveal Answer</button>
              <button type="button" class="btn btn-ghost" id="fenceCancelRevealBtn">Keep Solving</button>
            </div>
          </div>
        </section>
      `;

      overlayWrap.querySelector('#fenceConfirmRevealBtn')?.addEventListener('click', () => {
        solutionRevealed = true;
        revealedAttemptIds.add(puzzle.id);
        saveRevealedAttemptIds(revealedAttemptIds);
        ensureSolution();
        syncSidebarStats();
        switchSubview('comparison');
      });
      overlayWrap.querySelector('#fenceCancelRevealBtn')?.addEventListener('click', () => {
        switchSubview(returnSubview || 'incorrect_result');
      });
      return;
    }

    if (subview === 'retry_confirm') {
      overlayWrap.innerHTML = `
        <section class="fence-result-stage">
          <div class="panel panel-cyan fence-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="fenceRetryTitle">
            <span class="badge badge-warning">Reset Board</span>
            <h2 id="fenceRetryTitle">Retry Current Puzzle?</h2>
            <p class="fence-result-lead">
              This will clear all lines and X marks from your board and restart your puzzle from an empty grid. ${solutionRevealed ? 'Because the answer was already revealed, this puzzle remains Solution-assisted.' : ''}
            </p>
            <div class="fence-result-actions">
              <button type="button" class="btn btn-cyan" id="fenceConfirmRetryBtn">Clear &amp; Retry Puzzle</button>
              <button type="button" class="btn btn-ghost" id="fenceCancelRetryBtn">Keep Current Board</button>
            </div>
          </div>
        </section>
      `;

      overlayWrap.querySelector('#fenceConfirmRetryBtn')?.addEventListener('click', () => {
        activeHint = null;
        lastShownHint = null;
        hintWasResolved = false;
        usedHintKeys = new Set();
        boardCtrl?.clearBoard();
        renderHintBox(null, false);
        finishMessage = '';
        finishMessageType = '';
        renderFeedback();
        switchSubview('board');
      });
      overlayWrap.querySelector('#fenceCancelRetryBtn')?.addEventListener('click', () => {
        switchSubview(returnSubview || 'comparison');
      });
      return;
    }

    if (subview === 'comparison') {
      const sol = ensureSolution();
      if (!sol) {
        switchSubview(returnSubview || 'incorrect_result');
        return;
      }
      const userArr = submittedSnapshot?.arrays || boardCtrl?.getArrays() || decodeBoardStrings(puzzle.rows, puzzle.cols, '', '');
      const userStrings = encodeBoardStrings(puzzle.rows, puzzle.cols, userArr);
      const solStrings = encodeBoardStrings(puzzle.rows, puzzle.cols, sol);
      const cmp = computeFenceComparison(puzzle.rows, puzzle.cols, puzzle.clues, userArr.h, userArr.v, sol.h, sol.v);

      overlayWrap.innerHTML = `
        <section class="fence-comparison-stage">
          <div class="panel panel-cyan fence-comparison-card">
            <div class="fence-comparison-head">
              <div>
                <span class="badge ${completedSuccess ? 'badge-success' : 'badge-warning'}">
                  ${completedSuccess ? 'Solution Review' : 'Incomplete · Answer Revealed'}
                </span>
                <h2>Answer Comparison &mdash; ${diffCfg.label} (${puzzle.rows}&times;${puzzle.cols})</h2>
              </div>
              <div class="fence-comparison-controls">
                <label class="fence-diff-toggle">
                  <input type="checkbox" id="fenceShowDiffToggle" ${showDiff ? 'checked' : ''} />
                  <span>Show Differences</span>
                </label>
              </div>
            </div>

            <div class="fence-summary-metrics">
              <div class="metric-box"><span>Correct edges</span><strong class="text-ok">${cmp.correctEdges}</strong></div>
              <div class="metric-box"><span>Incorrect edges</span><strong class="${cmp.extraEdges > 0 ? 'text-err' : ''}">${cmp.extraEdges}</strong></div>
              <div class="metric-box"><span>Missing edges</span><strong class="${cmp.missingEdges > 0 ? 'text-warn' : ''}">${cmp.missingEdges}</strong></div>
              <div class="metric-box"><span>Unsatisfied numbered clues</span><strong class="${cmp.unsatisfiedClues > 0 ? 'text-err' : 'text-ok'}">${cmp.unsatisfiedClues}</strong></div>
            </div>

            ${showDiff ? `
              <div class="fence-legend-row" aria-label="Difference color legend">
                <span class="legend-chip"><i class="swatch swatch-correct"></i> Correct edge</span>
                <span class="legend-chip"><i class="swatch swatch-extra"></i> Incorrect extra edge</span>
                <span class="legend-chip"><i class="swatch swatch-missing"></i> Missing required edge</span>
                ${cmp.wrongXCount > 0 ? `<span class="legend-chip"><i class="swatch swatch-wrong-x"></i> Incorrect X mark (${cmp.wrongXCount})</span>` : ''}
              </div>
            ` : ''}

            <div class="fence-mobile-tabs filter-pills" role="tablist">
              <button type="button" class="filter-pill ${comparisonMobileTab === 'yours' ? 'active' : ''}" data-ctab="yours">Your Answer</button>
              <button type="button" class="filter-pill ${comparisonMobileTab === 'correct' ? 'active' : ''}" data-ctab="correct">Correct Answer</button>
            </div>

            <div class="fence-comparison-grid">
              <div class="fence-compare-panel ${comparisonMobileTab !== 'yours' ? 'mobile-hidden' : ''}">
                <div class="fence-compare-label">
                  <h3>Your Answer</h3>
                  <span class="muted">Submitted board &amp; X marks preserved</span>
                </div>
                <div id="fenceCompareUserHost"></div>
              </div>

              <div class="fence-compare-panel ${comparisonMobileTab !== 'correct' ? 'mobile-hidden' : ''}">
                <div class="fence-compare-label">
                  <h3>Correct Answer</h3>
                  <span class="muted">Verified unique closed loop</span>
                </div>
                <div id="fenceCompareSolutionHost"></div>
              </div>
            </div>

            <div class="fence-result-actions">
              ${!completedSuccess ? `
                <button type="button" class="btn btn-cyan" id="fenceResumeCorrectBtn">Resume &amp; Correct</button>
                <button type="button" class="btn btn-ghost" id="fenceRetryCompareBtn">Retry Puzzle</button>
                <button type="button" class="btn btn-ghost" id="fenceBackResultsBtn">Back to Results</button>
              ` : `
                <button type="button" class="btn btn-cyan" id="fenceCompareNextBtn">Next Puzzle</button>
                <button type="button" class="btn btn-ghost" id="fenceCompareBackDoneBtn">Back to Results</button>
              `}
            </div>
          </div>
        </section>
      `;

      createFenceBoard(overlayWrap.querySelector('#fenceCompareUserHost'), {
        rows: puzzle.rows,
        cols: puzzle.cols,
        clues: puzzle.clues,
        initialBoard: userStrings,
        diffOverlay: { showDiff, diffH: cmp.diffH, diffV: cmp.diffV },
        readOnly: true,
        showTools: false,
        compact: true
      });

      createFenceBoard(overlayWrap.querySelector('#fenceCompareSolutionHost'), {
        rows: puzzle.rows,
        cols: puzzle.cols,
        clues: puzzle.clues,
        initialBoard: solStrings,
        readOnly: true,
        showTools: false,
        compact: true
      });

      overlayWrap.querySelector('#fenceShowDiffToggle')?.addEventListener('change', (e) => {
        showDiff = Boolean(e.target.checked);
        renderOverlaySubview(overlayWrap);
      });
      overlayWrap.querySelectorAll('[data-ctab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          comparisonMobileTab = btn.dataset.ctab;
          renderOverlaySubview(overlayWrap);
        });
      });

      overlayWrap.querySelector('#fenceResumeCorrectBtn')?.addEventListener('click', () => {
        switchSubview('board');
      });
      overlayWrap.querySelector('#fenceRetryCompareBtn')?.addEventListener('click', () => {
        returnSubview = 'comparison';
        switchSubview('retry_confirm');
      });
      overlayWrap.querySelector('#fenceBackResultsBtn')?.addEventListener('click', () => {
        switchSubview('incorrect_result');
      });
      overlayWrap.querySelector('#fenceCompareNextBtn')?.addEventListener('click', goNextPuzzle);
      overlayWrap.querySelector('#fenceCompareBackDoneBtn')?.addEventListener('click', () => {
        overlayWrap.innerHTML = '';
        renderFull();
      });
    }
  }

  function goNextPuzzle() {
    if (!puzzle) return;
    const pool = getFencePuzzlesByDifficulty(puzzle.difficulty);
    const next = pool.find((p) => !getSolvedSet().has(p.id) && p.id !== puzzle.id)
      || pool[(pool.findIndex((p) => p.id === puzzle.id) + 1) % pool.length];
    if (next) startPuzzle(next);
  }

  function renderFull() {
    const solvedSet = getSolvedSet();

    if (screen === 'setup') {
      const diffCfg = DIFFICULTIES[selectedDiff];
      const pool = getFencePuzzlesByDifficulty(selectedDiff);
      if (!pickedPuzzleId || !pool.some((p) => p.id === pickedPuzzleId)) {
        const unsolvedFirst = pool.find((p) => !solvedSet.has(p.id)) || pool[0];
        pickedPuzzleId = unsolvedFirst?.id || '';
      }

      container.innerHTML = `
        <section class="fence-solo-setup-wrap">
          <div class="panel panel-cyan fence-setup-card">
            <div class="setup-head">
              <div>
                <span class="eyebrow">Building a Fence &middot; Solo Mode</span>
                <h2>Choose Puzzle Difficulty</h2>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" id="fenceSoloBackBtn">&larr; Back</button>
            </div>

            <div class="fence-diff-cards" role="radiogroup" aria-label="Difficulty">
              ${Object.values(DIFFICULTIES).map((d) => {
                const diffSolved = getFencePuzzlesByDifficulty(d.id).filter((p) => solvedSet.has(p.id)).length;
                const active = selectedDiff === d.id;
                return `
                  <button type="button" class="fence-diff-card ${active ? 'active' : ''}" data-diff="${d.id}" aria-pressed="${active}">
                    <span class="diff-title">${d.label}</span>
                    <strong class="diff-dims">${d.rows} &times; ${d.cols}</strong>
                    <span class="diff-solved">Solved ${diffSolved} / ${d.targetCount}</span>
                  </button>
                `;
              }).join('')}
            </div>

            <div class="fence-pick-mode-row">
              <label class="mode-radio">
                <input type="radio" name="fencePickMode" value="random" ${selectedMode === 'random' ? 'checked' : ''} />
                <span>Random Unsolved Puzzle</span>
              </label>
              <label class="mode-radio">
                <input type="radio" name="fencePickMode" value="pick" ${selectedMode === 'pick' ? 'checked' : ''} />
                <span>Select Specific Puzzle</span>
              </label>
            </div>

            ${selectedMode === 'pick' ? `
              <div class="field-block">
                <label for="fencePuzzleSelect">Puzzle (${diffCfg.label})</label>
                <select id="fencePuzzleSelect" class="input-select">
                  ${pool.map((p, idx) => `
                    <option value="${p.id}" ${p.id === pickedPuzzleId ? 'selected' : ''}>
                      #${idx + 1} (${p.id.toUpperCase()}) ${solvedSet.has(p.id) ? '&#10003; Solved' : ''}
                    </option>
                  `).join('')}
                </select>
              </div>
            ` : ''}

            <p class="fence-setup-note">
              ${selectedDiff === 'challenge' ? 'Challenge 10×10 is a larger puzzle — use Zoom or Fit controls while solving.' : `${diffCfg.label} (${diffCfg.rows}×${diffCfg.cols}) · Unlimited Solo Hints · Pause anytime.`}
            </p>

            <div class="setup-cta-stack">
              <button type="button" class="btn btn-cyan btn-full" id="fenceStartSoloBtn">Start Puzzle</button>
              <button type="button" class="btn btn-ghost btn-full" id="fenceSetupRulesBtn">View Rules &amp; Tutorial</button>
            </div>
          </div>
        </section>
      `;

      container.querySelector('#fenceSoloBackBtn')?.addEventListener('click', () => onExit?.());
      container.querySelectorAll('[data-diff]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedDiff = btn.dataset.diff;
          pickedPuzzleId = '';
          renderFull();
        });
      });
      container.querySelectorAll('input[name="fencePickMode"]').forEach((inp) => {
        inp.addEventListener('change', (e) => {
          selectedMode = e.target.value;
          renderFull();
        });
      });
      container.querySelector('#fencePuzzleSelect')?.addEventListener('change', (e) => {
        pickedPuzzleId = e.target.value;
      });
      container.querySelector('#fenceSetupRulesBtn')?.addEventListener('click', () => renderFenceTutorialModal());
      container.querySelector('#fenceStartSoloBtn')?.addEventListener('click', () => {
        const chosenPool = getFencePuzzlesByDifficulty(selectedDiff);
        let chosen = null;
        if (selectedMode === 'pick' && pickedPuzzleId) {
          chosen = getFencePuzzleById(pickedPuzzleId);
        } else {
          const unsolved = chosenPool.filter((p) => !solvedSet.has(p.id));
          const candidates = unsolved.length > 0 ? unsolved : chosenPool;
          chosen = candidates[Math.floor(Math.random() * candidates.length)];
        }
        if (chosen) startPuzzle(chosen);
      });
      return;
    }

    if (screen === 'playing' && puzzle) {
      const diffCfg = DIFFICULTIES[puzzle.difficulty];
      container.innerHTML = `
        <div id="fenceSoloPlayingWrap">
          <section class="fence-play-layout">
            <div class="fence-play-header">
              <div class="fence-play-title">
                <span class="eyebrow">Game 02 &middot; Solo Mode</span>
                <h2>Building a Fence <span class="badge badge-cyan">${diffCfg.label} &middot; ${puzzle.rows}&times;${puzzle.cols} &middot; #${puzzle.id.toUpperCase()}</span></h2>
              </div>
              <div class="fence-play-controls-bar">
                <div class="timer-pill"><span>Time</span><strong id="fenceSoloTimer">${formatTimer(elapsedSeconds)}</strong></div>
                <button type="button" class="btn btn-ghost btn-sm" id="fencePauseBtn">${userPaused ? 'Resume' : 'Pause'}</button>
                <button type="button" class="btn btn-ghost btn-sm" id="fencePlayRulesBtn">Rules</button>
                <button type="button" class="btn btn-ghost btn-sm" id="fenceQuitSoloBtn">Change Puzzle</button>
              </div>
            </div>

            <div class="fence-play-grid">
              <div class="fence-board-column">
                <div class="fence-board-card ${userPaused ? 'is-paused' : ''}" id="fenceSoloBoardCard">
                  <div id="fenceSoloBoardHost"></div>
                  <div class="fence-pause-overlay" id="fenceSoloPauseOverlay" ${userPaused ? '' : 'hidden'}>
                    <h3>Timer Paused</h3>
                    <p>Puzzle hidden while paused.</p>
                    <button type="button" class="btn btn-cyan" id="fenceResumeOverlayBtn">Resume Building</button>
                  </div>
                </div>
                <div id="fenceSoloFeedback" class="fence-feedback-banner" hidden></div>
                <div class="fence-finish-bar">
                  <button type="button" class="btn btn-cyan btn-full" id="fenceSoloFinishBtn" ${userPaused ? 'disabled' : ''}>Finish</button>
                </div>
              </div>

              <aside class="fence-sidebar-column">
                <div class="panel">
                  <div class="card-row-head">
                    <h3>Solo Progress</h3>
                    <span class="badge badge-warning" id="fenceSoloRevealedBadge" ${solutionRevealed ? '' : 'hidden'}>Answer Revealed</span>
                  </div>
                  <div class="kv-pair"><span>Hints Used</span><strong id="fenceSoloHintsCount">${hintsUsed}</strong></div>
                  <div class="kv-pair"><span>Incorrect Checks</span><strong id="fenceSoloAttempts">${incorrectAttempts}</strong></div>
                  <div class="kv-pair"><span>Completion Type</span><strong id="fenceSoloCompletionType">${escapeHtml(getCompletionTypeLabel(false))}</strong></div>
                </div>

                <div class="panel panel-purple">
                  <div class="card-row-head">
                    <h3>Unlimited Solo Hints</h3>
                    <span class="badge badge-success">No Cooldown</span>
                  </div>
                  <div id="fenceSoloHintPanel" class="fence-hint-panel-body"></div>
                  <button type="button" class="btn btn-purple btn-full" id="fenceSoloUseHintBtn" ${userPaused ? 'disabled' : ''}>Use Hint</button>
                </div>
              </aside>
            </div>
          </section>
        </div>
        <div id="fenceSoloOverlayWrap" hidden></div>
      `;

      const host = container.querySelector('#fenceSoloBoardHost');
      boardCtrl = createFenceBoard(host, {
        rows: puzzle.rows,
        cols: puzzle.cols,
        clues: puzzle.clues,
        hints: activeHint ? [activeHint] : [],
        readOnly: false,
        onChange() {
          if (activeHint && boardCtrl) {
            const arr = boardCtrl.getArrays();
            if (isFenceHintResolved(activeHint, arr.h, arr.v)) {
              activeHint = null;
              hintWasResolved = true;
              boardCtrl.setHints([]);
              renderHintBox(lastShownHint, true);
            }
          }
        }
      });

      setPausedState(userPaused);
      renderHintBox(lastShownHint, hintWasResolved);
      renderFeedback();

      container.querySelector('#fencePauseBtn')?.addEventListener('click', () => setPausedState(!userPaused));
      container.querySelector('#fenceResumeOverlayBtn')?.addEventListener('click', () => setPausedState(false));
      container.querySelector('#fencePlayRulesBtn')?.addEventListener('click', () => renderFenceTutorialModal());
      container.querySelector('#fenceQuitSoloBtn')?.addEventListener('click', () => {
        stopTimer();
        screen = 'setup';
        renderFull();
      });
      container.querySelector('#fenceSoloUseHintBtn')?.addEventListener('click', handleUseSoloHint);
      container.querySelector('#fenceSoloFinishBtn')?.addEventListener('click', handleFinishClick);
      return;
    }

    // Completed Screen
    const diffCfg = DIFFICULTIES[puzzle.difficulty];
    const finalTypeLabel = getCompletionTypeLabel(true);
    container.innerHTML = `
      <div id="fenceSoloCompletedWrap">
        <section class="fence-complete-wrap">
          <div class="panel panel-cyan fence-complete-card">
            <span class="badge badge-success">Puzzle Completed!</span>
            <h2>Valid Fence Built</h2>
            <p class="muted">${diffCfg.label} (${puzzle.rows}&times;${puzzle.cols}) &middot; #${puzzle.id.toUpperCase()}</p>

            <div class="complete-metrics-grid">
              <div class="metric-box"><span>Time</span><strong>${formatTimer(elapsedSeconds)}</strong></div>
              <div class="metric-box"><span>Hints Used</span><strong>${hintsUsed}</strong></div>
              <div class="metric-box"><span>Incorrect Checks</span><strong>${incorrectAttempts}</strong></div>
              <div class="metric-box"><span>Completion Type</span><strong>${escapeHtml(finalTypeLabel)}</strong></div>
            </div>

            <div class="complete-cta-row">
              <button type="button" class="btn btn-cyan" id="fenceNextPuzzleBtn">Next Puzzle</button>
              <button type="button" class="btn btn-purple" id="fenceCompletedReviewBtn">Review Solution</button>
              <button type="button" class="btn btn-ghost" id="fencePickAnotherBtn">Choose Difficulty</button>
              <button type="button" class="btn btn-ghost" id="fenceDoneExitBtn">Back to Games</button>
            </div>
          </div>
        </section>
      </div>
      <div id="fenceSoloOverlayWrap" hidden></div>
    `;

    container.querySelector('#fenceNextPuzzleBtn')?.addEventListener('click', goNextPuzzle);
    container.querySelector('#fenceCompletedReviewBtn')?.addEventListener('click', () => {
      ensureSolution();
      const doneWrap = container.querySelector('#fenceSoloCompletedWrap');
      const overlayWrap = container.querySelector('#fenceSoloOverlayWrap');
      if (doneWrap) doneWrap.hidden = true;
      if (overlayWrap) {
        overlayWrap.hidden = false;
        subview = 'comparison';
        renderOverlaySubview(overlayWrap);
      }
    });
    container.querySelector('#fencePickAnotherBtn')?.addEventListener('click', () => {
      screen = 'setup';
      renderFull();
    });
    container.querySelector('#fenceDoneExitBtn')?.addEventListener('click', () => onExit?.());
  }

  renderFull();

  return {
    destroy() {
      stopTimer();
    }
  };
}
