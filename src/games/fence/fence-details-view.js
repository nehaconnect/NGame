import { fenceArtworkSvg, fenceIconSvg, icon } from '../../icons.js';
import { createFenceBoard } from './board.js';
import { DIFFICULTIES, validateFenceSolution } from './engine.js';
import { renderFenceTutorialModal } from './tutorial.js';

function formatSecs(sec) {
  if (sec == null) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function renderFenceDetailsView(container, {
  isGuest = false,
  soloStats = null,
  onPlaySolo,
  onPlayMultiplayer,
  onBackToCatalogue
}) {
  let activeTab = 'rules';

  function render() {
    const byDiff = soloStats?.by_difficulty || {};
    const beg = byDiff.beginner || { solved: 0, total: 60, best_seconds: null, unassisted_solved: 0 };
    const inter = byDiff.intermediate || { solved: 0, total: 50, best_seconds: null, unassisted_solved: 0 };
    const chl = byDiff.challenge || { solved: 0, total: 40, best_seconds: null, unassisted_solved: 0 };

    container.innerHTML = `
      <section class="details-wrap">
        <div style="margin-bottom: 12px;">
          <button class="btn btn-ghost btn-sm" type="button" id="fenceBackBtn">&larr; Back to Games</button>
        </div>

        <div class="panel panel-cyan details-hero">
          <div class="details-art-box">${fenceArtworkSvg({ large: true })}</div>
          <div class="details-meta">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
              <span class="tag tag-cyan">${fenceIconSvg('icon-mm-mark')} Logic &amp; Strategy Puzzle</span>
              <span class="tag tag-muted">1&ndash;12 Players &middot; 150 Puzzles</span>
              <span class="tag tag-muted">5&times;5 &middot; 7&times;7 &middot; 10&times;10 Grids</span>
            </div>
            <h1 style="margin:0 0 8px;font-size:clamp(28px,3.2vw,40px);">Building a Fence</h1>
            <p class="muted" style="margin:0 0 18px;max-width:60ch;">Connect neighboring dots to create one closed fence. The numbers tell you how many lines must surround each square. Complete the correct fence before your opponents.</p>
            <div class="controls-bar" style="margin-top:0;">
              <button class="btn btn-cyan" type="button" id="fencePlaySoloBtn">${icon('play')} Play Solo</button>
              <button class="btn btn-purple" type="button" id="fencePlayFriendsBtn">${icon('rooms')} ${isGuest ? 'Sign In for Multiplayer' : 'Play with Friends'}</button>
              <button class="btn btn-ghost" type="button" id="fenceOpenRulesBtn">${icon('help')} Guided Tutorial</button>
            </div>
          </div>
        </div>

        <div class="details-lower">
          <div class="panel panel-purple">
            <div class="filter-pills" style="margin-bottom:16px;" role="tablist" aria-label="Game details tabs">
              <button class="filter-pill ${activeTab === 'rules' ? 'active' : ''}" type="button" data-tab="rules">Game Rules</button>
              <button class="filter-pill ${activeTab === 'how' ? 'active' : ''}" type="button" data-tab="how">How to Play</button>
              <button class="filter-pill ${activeTab === 'examples' ? 'active' : ''}" type="button" data-tab="examples">Interactive Demo</button>
              <button class="filter-pill ${activeTab === 'stats' ? 'active' : ''}" type="button" data-tab="stats">My Progress</button>
            </div>

            ${activeTab === 'rules' ? `
              <ul class="rule-list">
                <li><span class="rule-num">1</span><span>Follow the <strong>numbers (0, 1, 2, or 3)</strong> inside each cell &mdash; each indicates exactly how many of its four sides hold a fence line. Blank cells have no number limit.</span></li>
                <li><span class="rule-num">2</span><span>Connect neighboring dots horizontally or vertically to create <strong>one continuous closed loop</strong> returning cleanly to its starting dot. Unused dots are allowed.</span></li>
                <li><span class="rule-num">3</span><span>Never create <strong>open-ended lines, branches, intersecting crossings, diagonal connections, or separate loops</strong>.</span></li>
                <li><span class="rule-num">4</span><span>Mark optional <strong>X notes</strong> along edges where no fence line can belong to keep your logic organized (ignored in final validation).</span></li>
                <li><span class="rule-num">5</span><span>Press <strong>Finish</strong> to submit and validate your fence. Incorrect boards stay intact so you can adjust and try again.</span></li>
                <li><span class="rule-num">6</span><span>In multiplayer, <strong>Shared Hints (5 per cycle)</strong> remain locked until every actively solving player agrees via unanimous vote, followed by a <strong>2-minute cooldown</strong>.</span></li>
              </ul>
            ` : activeTab === 'how' ? `
              <ul class="rule-list">
                <li><span class="rule-num">1</span><span>Choose <strong>Play Solo</strong> (Beginner 5&times;5, Intermediate 7&times;7, or Challenge 10&times;10 with unlimited hints and timer pause) or <strong>Play with Friends</strong> (2&ndash;12 players synchronized start).</span></li>
                <li><span class="rule-num">2</span><span>Click or tap edges to place lines, or <strong>glide continuously across neighboring dots</strong>. Right-click (or use X mark mode) to place helpful X notes.</span></li>
                <li><span class="rule-num">3</span><span>Use <strong>Undo, Redo, Zoom, Fit, and Expand</strong> tools anytime without resetting your match timer or hint cycle.</span></li>
                <li><span class="rule-num">4</span><span>When all clues are satisfied and your single closed loop is complete, click <strong>Finish</strong>. First valid solution in multiplayer wins 1st Place!</span></li>
              </ul>
              <div style="margin-top:16px;">
                <button type="button" class="btn btn-cyan btn-sm" id="fenceLaunchTutorialInline">${icon('help')} Launch 6-Step Interactive Tutorial</button>
              </div>
            ` : activeTab === 'examples' ? `
              <div class="rules-demo">
                <p class="small muted" style="margin:0 0 12px;">Practice drawing lines and X marks on this miniature 3&times;3 puzzle, then click Check Example Fence.</p>
                <div id="detailsPracticeBoard"></div>
                <div class="tutorial-practice-footer">
                  <button type="button" class="btn btn-cyan btn-sm" id="detailsCheckBtn">Check Example Fence</button>
                  <span id="detailsExampleFeedback" class="tutorial-feedback"></span>
                </div>
              </div>
            ` : `
              <div class="fence-stats-summary-grid">
                ${Object.values(DIFFICULTIES).map((d) => {
                  const row = d.id === 'beginner' ? beg : d.id === 'intermediate' ? inter : chl;
                  const pct = Math.round(((row.solved || 0) / d.targetCount) * 100);
                  return `
                    <div class="stat-tile-card">
                      <span class="eyebrow">${d.label} (${d.rows}&times;${d.cols})</span>
                      <strong>${row.solved || 0} / ${d.targetCount} solved</strong>
                      <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
                      <small class="muted">Best time: ${formatSecs(row.best_seconds)} &middot; Unassisted: ${row.unassisted_solved || 0}</small>
                    </div>
                  `;
                }).join('')}
              </div>
              ${isGuest ? `<p class="muted small" style="margin-top:12px">Sign in with an NGame account to save lifetime progress and unlock multiplayer rooms.</p>` : ''}
            `}
          </div>

          <aside class="panel">
            <span class="eyebrow">Quick Info</span>
            <h3 style="margin:6px 0 12px;">Match Essentials</h3>
            <div class="quick-info-item"><span class="muted">Goal</span><strong>Complete one closed fence</strong></div>
            <div class="quick-info-item"><span class="muted">Levels</span><strong>Beginner, Intermediate, Challenge</strong></div>
            <div class="quick-info-item"><span class="muted">Grid Sizes</span><strong>5&times;5 &middot; 7&times;7 &middot; 10&times;10</strong></div>
            <div class="quick-info-item"><span class="muted">Room Cap</span><strong>2&ndash;12 Players</strong></div>
            <div class="quick-info-item"><span class="muted">Solo Hints</span><strong>Unlimited</strong></div>
            <div class="quick-info-item"><span class="muted">Shared Hints</span><strong>Unanimous approval</strong></div>
            <div class="quick-info-item"><span class="muted">Hint Limit</span><strong>5 per cycle</strong></div>
            <div class="quick-info-item"><span class="muted">Cooldown</span><strong>2 minutes</strong></div>
            <div class="quick-info-item"><span class="muted">Ends</span><strong>Valid solution submitted</strong></div>
          </aside>
        </div>
      </section>
    `;

    container.querySelector('#fenceBackBtn')?.addEventListener('click', () => onBackToCatalogue?.());
    container.querySelector('#fencePlaySoloBtn')?.addEventListener('click', () => onPlaySolo?.());
    container.querySelector('#fencePlayFriendsBtn')?.addEventListener('click', () => onPlayMultiplayer?.());
    container.querySelector('#fenceOpenRulesBtn')?.addEventListener('click', () => renderFenceTutorialModal());
    container.querySelector('#fenceLaunchTutorialInline')?.addEventListener('click', () => renderFenceTutorialModal());

    container.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        render();
      });
    });

    if (activeTab === 'examples') {
      const host = container.querySelector('#detailsPracticeBoard');
      const exClues = [[3, 2, 3], [2, null, null], [2, null, 2]];
      const exBoard = createFenceBoard(host, { rows: 3, cols: 3, clues: exClues, showTools: true, compact: true });
      container.querySelector('#detailsCheckBtn')?.addEventListener('click', () => {
        const arr = exBoard.getArrays();
        const check = validateFenceSolution(3, 3, exClues, arr.h, arr.v);
        const fb = container.querySelector('#detailsExampleFeedback');
        fb.textContent = check.valid ? 'Awesome! Valid single closed fence.' : check.message;
        fb.className = `tutorial-feedback ${check.valid ? 'ok' : 'err'}`;
      });
    }
  }

  render();
}
