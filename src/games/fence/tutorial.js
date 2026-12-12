import { createFenceBoard } from './board.js';
import { validateFenceSolution } from './engine.js';

function miniBoardSvg({ rows, cols, clues, h, v, badEdges = [], accent = '#0EA5E9' }) {
  const cell = 34;
  const pad = 16;
  const w = cols * cell + pad * 2;
  const hh = rows * cell + pad * 2;
  const badSet = new Set(badEdges);
  const parts = [];

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const val = clues?.[r]?.[c];
      if (val !== null && val !== undefined) {
        parts.push(
          `<text x="${pad + c * cell + cell / 2}" y="${pad + r * cell + cell / 2 + 1}" fill="#111827" font-size="16" font-weight="800" text-anchor="middle" dominant-baseline="central">${val}</text>`
        );
      }
    }
  }

  for (let r = 0; r <= rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x1 = pad + c * cell, y1 = pad + r * cell, x2 = x1 + cell;
      parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1}" stroke="#D6CFC2" stroke-width="1.5" stroke-dasharray="3 3" />`);
      if (h?.[r]?.[c] === '1') {
        const isBad = badSet.has(`h:${r}:${c}`);
        parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1}" stroke="${isBad ? '#EF4444' : accent}" stroke-width="4" stroke-linecap="round" />`);
      } else if (h?.[r]?.[c] === 'x') {
        const mx = (x1 + x2) / 2;
        parts.push(`<path d="M${mx - 4},${y1 - 4} L${mx + 4},${y1 + 4} M${mx + 4},${y1 - 4} L${mx - 4},${y1 + 4}" stroke="#E11D48" stroke-width="2" stroke-linecap="round" />`);
      }
    }
  }

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c <= cols; c += 1) {
      const x1 = pad + c * cell, y1 = pad + r * cell, y2 = y1 + cell;
      parts.push(`<line x1="${x1}" y1="${y1}" x2="${x1}" y2="${y2}" stroke="#D6CFC2" stroke-width="1.5" stroke-dasharray="3 3" />`);
      if (v?.[r]?.[c] === '1') {
        const isBad = badSet.has(`v:${r}:${c}`);
        parts.push(`<line x1="${x1}" y1="${y1}" x2="${x1}" y2="${y2}" stroke="${isBad ? '#EF4444' : accent}" stroke-width="4" stroke-linecap="round" />`);
      } else if (v?.[r]?.[c] === 'x') {
        const my = (y1 + y2) / 2;
        parts.push(`<path d="M${x1 - 4},${my - 4} L${x1 + 4},${my + 4} M${x1 + 4},${my - 4} L${x1 - 4},${my + 4}" stroke="#E11D48" stroke-width="2" stroke-linecap="round" />`);
      }
    }
  }

  for (let r = 0; r <= rows; r += 1) {
    for (let c = 0; c <= cols; c += 1) {
      parts.push(`<circle cx="${pad + c * cell}" cy="${pad + r * cell}" r="3.2" fill="#111827" />`);
    }
  }

  return `<svg class="fence-mini-svg" viewBox="0 0 ${w} ${hh}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`;
}

const STEPS = [
  { id: 'numbers', title: '1. Understand the Numbers' },
  { id: 'loop', title: '2. Build One Closed Fence' },
  { id: 'invalid', title: '3. Avoid Invalid Fences' },
  { id: 'tools', title: '4. Practice Drawing Tools' },
  { id: 'finish', title: '5. Submit with Finish' },
  { id: 'hints', title: '6. Multiplayer Shared Hints' }
];

export function renderFenceTutorialModal({ onClose, initialStep = 0, showAllDefault = false } = {}) {
  const existing = document.querySelector('.fence-tutorial-overlay');
  if (existing) existing.remove();

  let stepIndex = Math.max(0, Math.min(STEPS.length - 1, initialStep));
  let showAll = Boolean(showAllDefault);

  // Simulator state for Step 6
  const simPlayers = ['Niiir_verse', 'Aarav', 'Meera', 'Kabir'];
  const simState = {
    votes: new Set(),
    unlocked: false,
    remaining: 5,
    cooldown: 0,
    cycle: 1,
    log: ['Click "Allow hints" beside each player to simulate unanimous voting.']
  };
  let simTimer = null;

  const overlay = document.createElement('div');
  overlay.className = 'modal-backdrop fence-tutorial-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Building a Fence Rules and Tutorial');
  document.body.appendChild(overlay);

  function closeModal() {
    if (simTimer) clearInterval(simTimer);
    overlay.remove();
    document.removeEventListener('keydown', onEsc);
    if (typeof onClose === 'function') onClose();
  }

  function onEsc(e) {
    if (e.key === 'Escape') closeModal();
  }
  document.addEventListener('keydown', onEsc);

  function renderStepBody(idx) {
    if (idx === 0) {
      return `
        <div class="tutorial-step-block">
          <h3>Step 1 — Numbers Show Surrounding Fence Lines</h3>
          <p class="tutorial-lead">Each number inside a square tells you <strong>exactly how many</strong> of its four sides must have a fence line. Empty squares can have any valid number of lines (0 to 3).</p>
          <div class="tutorial-mini-grid-4">
            <div class="tutorial-mini-card">
              ${miniBoardSvg({ rows: 1, cols: 1, clues: [[0]], h: [['x'], ['x']], v: [['x', 'x']], accent: '#1E293B' })}
              <strong>0 Lines</strong>
              <span>No fence line may touch this square. Mark X to remember!</span>
            </div>
            <div class="tutorial-mini-card">
              ${miniBoardSvg({ rows: 1, cols: 1, clues: [[1]], h: [['1'], ['0']], v: [['0', '0']], accent: '#0EA5E9' })}
              <strong>1 Line</strong>
              <span>Exactly one edge around this square has a fence line.</span>
            </div>
            <div class="tutorial-mini-card">
              ${miniBoardSvg({ rows: 1, cols: 1, clues: [[2]], h: [['1'], ['0']], v: [['1', '0']], accent: '#0EA5E9' })}
              <strong>2 Lines</strong>
              <span>Two sides of this square must belong to the fence.</span>
            </div>
            <div class="tutorial-mini-card">
              ${miniBoardSvg({ rows: 1, cols: 1, clues: [[3]], h: [['1'], ['1']], v: [['1', '0']], accent: '#0EA5E9' })}
              <strong>3 Lines</strong>
              <span>Three sides surround this square — leaving just one side open.</span>
            </div>
          </div>
        </div>
      `;
    }

    if (idx === 1) {
      return `
        <div class="tutorial-step-block">
          <h3>Step 2 — Build One Continuous Closed Fence</h3>
          <p class="tutorial-lead">Connect neighboring dots horizontally or vertically until all drawn lines form <strong>one single closed loop</strong> that returns cleanly to its starting dot. Not every dot needs to be used!</p>
          <div class="tutorial-split-example">
            <div class="tutorial-mini-card tutorial-valid-card">
              ${miniBoardSvg({
                rows: 3, cols: 3,
                clues: [[3, 2, 3], [2, null, null], [2, null, 2]],
                h: [['1', '0', '1'], ['0', '0', '0'], ['0', '1', '0'], ['1', '1', '1']],
                v: [['1', '1', '1', '1'], ['1', '1', '1', '1'], ['1', '0', '0', '1']],
                accent: '#22D98B'
              })}
              <span class="badge badge-success">Valid Single Fence</span>
            </div>
            <div class="tutorial-checklist">
              <div class="tutorial-point">&#10003; Every clue square (2, 1, 3) matches its exact line count.</div>
              <div class="tutorial-point">&#10003; Unnumbered blank squares naturally adapt to the path.</div>
              <div class="tutorial-point">&#10003; Every dot on the fence connects to exactly 2 lines (never a dead end).</div>
              <div class="tutorial-point">&#10003; Unused corner dots are completely allowed!</div>
            </div>
          </div>
        </div>
      `;
    }

    if (idx === 2) {
      return `
        <div class="tutorial-step-block">
          <h3>Step 3 — Avoid Invalid Fence Shapes</h3>
          <p class="tutorial-lead">Diagonal lines, forks, crossings, gaps, and extra disconnected loops are never permitted.</p>
          <div class="tutorial-invalid-grid">
            <div class="tutorial-mini-card tutorial-bad-card">
              ${miniBoardSvg({
                rows: 2, cols: 2, clues: [[2, 1], [1, 1]],
                h: [['1', '0'], ['0', '0'], ['0', '0']],
                v: [['1', '0', '0'], ['0', '0', '0']],
                badEdges: ['h:0:0', 'v:0:0']
              })}
              <span class="badge badge-danger">Open-Ended Fence</span>
              <small>Lines stop cleanly instead of forming a closed loop.</small>
            </div>
            <div class="tutorial-mini-card tutorial-bad-card">
              ${miniBoardSvg({
                rows: 3, cols: 3, clues: [[null, null, null], [null, 0, null], [null, null, null]],
                h: [['1', '0', '0'], ['1', '0', '0'], ['0', '0', '1'], ['0', '0', '1']],
                v: [['1', '1', '0', '0'], ['0', '0', '0', '0'], ['0', '0', '1', '1']],
                badEdges: ['h:2:2', 'h:3:2', 'v:2:2', 'v:2:3']
              })}
              <span class="badge badge-danger">Two Separate Loops</span>
              <small>All lines must connect into one continuous loop.</small>
            </div>
            <div class="tutorial-mini-card tutorial-bad-card">
              ${miniBoardSvg({
                rows: 2, cols: 2, clues: [[2, 2], [2, null]],
                h: [['1', '1'], ['0', '1'], ['1', '0']],
                v: [['1', '0', '1'], ['1', '0', '0']],
                badEdges: ['h:1:1', 'v:0:2']
              })}
              <span class="badge badge-danger">Branching Line</span>
              <small>A T-junction forks 3 lines from one dot.</small>
            </div>
            <div class="tutorial-mini-card tutorial-bad-card">
              ${miniBoardSvg({
                rows: 2, cols: 2, clues: [[2, 2], [2, 2]],
                h: [['1', '0'], ['1', '1'], ['0', '1']],
                v: [['1', '1', '0'], ['0', '1', '1']],
                badEdges: ['h:1:0', 'h:1:1', 'v:0:1', 'v:1:1']
              })}
              <span class="badge badge-danger">Crossing / Pinch</span>
              <small>The center dot meets 4 lines — crossing lines are illegal.</small>
            </div>
            <div class="tutorial-mini-card tutorial-bad-card">
              ${miniBoardSvg({
                rows: 2, cols: 2, clues: [[1, 3], [2, 2]],
                h: [['1', '1'], ['0', '0'], ['1', '1']],
                v: [['1', '0', '1'], ['1', '0', '1']],
                badEdges: ['h:0:0', 'v:0:0']
              })}
              <span class="badge badge-danger">Wrong Clue Count</span>
              <small>The square showing 1 has 2 lines around it.</small>
            </div>
          </div>
        </div>
      `;
    }

    if (idx === 3) {
      return `
        <div class="tutorial-step-block">
          <h3>Step 4 — Try the Drawing Tools</h3>
          <p class="tutorial-lead">Practice drawing lines, marking <strong>X</strong> notes where no line goes, erasing, and using Undo/Redo on this 3 &times; 3 practice board!</p>
          <div id="tutorialPracticeHost" class="tutorial-practice-host"></div>
          <div class="tutorial-practice-footer">
            <button type="button" class="btn btn-cyan btn-sm" data-action="check-practice">Check Practice Fence</button>
            <span id="tutorialPracticeFeedback" class="tutorial-feedback"></span>
          </div>
        </div>
      `;
    }

    if (idx === 4) {
      return `
        <div class="tutorial-step-block">
          <h3>Step 5 — Complete Your Fence & Click Finish</h3>
          <p class="tutorial-lead">NGame never finishes a puzzle automatically — you must click the <strong>Finish</strong> button to validate your completed fence.</p>
          <div class="tutorial-rules-list">
            <div class="tutorial-point"><strong>Safe Incorrect Check:</strong> If your fence isn't right yet, your board stays intact and you can fix it and click Finish again.</div>
            <div class="tutorial-point"><strong>Solo Mode:</strong> Use Pause to pause your timer (board hides while paused) and enjoy unlimited Hints without cooldown.</div>
            <div class="tutorial-point"><strong>Multiplayer Rankings:</strong> The 1st player whose valid fence is accepted wins 1st Place! Clicking Finish first with an invalid fence does NOT win 1st place.</div>
            <div class="tutorial-point"><strong>Keep Competing:</strong> Once someone wins 1st Place, everyone else continues solving for 2nd, 3rd, and subsequent places (or may Surrender).</div>
          </div>
        </div>
      `;
    }

    // Step 6: Interactive Shared Hint Simulator
    const votesCount = simState.votes.size;
    return `
      <div class="tutorial-step-block">
        <h3>Step 6 — Multiplayer Shared Hints & Cooldown</h3>
        <p class="tutorial-lead">In multiplayer, hints start <strong>locked</strong>. All active solving players must agree to unlock 5 shared hints — followed by a 2-minute cooldown once all 5 are used.</p>
        <div class="hint-sim-box">
          <div class="hint-sim-head">
            <div><span class="muted">Hint Votes</span><strong class="mono-lg">${votesCount}/4</strong></div>
            <div><span class="muted">Cycle ${simState.cycle} · Hints Left</span><strong class="mono-lg">${simState.remaining}/5</strong></div>
          </div>
          <div class="hint-sim-players">
            ${simPlayers.map((name) => {
              const agreed = simState.votes.has(name);
              return `
                <div class="hint-sim-row">
                  <span>${name} <small class="muted">(${agreed ? 'Agreed' : 'Waiting for approval'})</small></span>
                  <button type="button" class="btn btn-sm ${agreed ? 'btn-cyan' : 'btn-ghost'}" data-sim-vote="${name}" ${simState.unlocked || simState.cooldown > 0 ? 'disabled' : ''}>
                    ${agreed ? 'Agreed ✓' : 'Allow hints'}
                  </button>
                </div>
              `;
            }).join('')}
          </div>
          <div class="hint-sim-actions">
            ${simState.cooldown > 0
              ? `<button type="button" class="btn btn-ghost" disabled>Cooldown: 00:${String(simState.cooldown).padStart(2, '0')} (sim)</button>`
              : simState.unlocked
                ? `<button type="button" class="btn btn-purple" data-sim-action="use-hint">Use Shared Hint (${simState.remaining}/5)</button>`
                : `<button type="button" class="btn btn-ghost" disabled>Use Hint — Locked (${4 - votesCount} more needed)</button>`
            }
            <button type="button" class="btn btn-ghost btn-sm" data-sim-action="reset">Restart simulation</button>
          </div>
          <div class="hint-sim-log">${simState.log.map((line) => `<div>${line}</div>`).join('')}</div>
          <p class="muted" style="font-size:0.78rem;margin:8px 0 0">Interactive demonstration — multiplayer uses a real 2-minute server cooldown.</p>
        </div>
      </div>
    `;
  }

  function mountPracticeBoardIfPresent() {
    const host = overlay.querySelector('#tutorialPracticeHost');
    if (!host) return;
    // Solvable unique 3x3 beginner miniature puzzle
    const practiceClues = [
      [3, 2, 3],
      [2, null, null],
      [2, null, 2]
    ];
    const practiceBoard = createFenceBoard(host, {
      rows: 3,
      cols: 3,
      clues: practiceClues,
      showTools: true,
      compact: true
    });
    const checkBtn = overlay.querySelector('[data-action="check-practice"]');
    const fb = overlay.querySelector('#tutorialPracticeFeedback');
    if (checkBtn && fb) {
      checkBtn.addEventListener('click', () => {
        const arr = practiceBoard.getArrays();
        const res = validateFenceSolution(3, 3, practiceClues, arr.h, arr.v);
        fb.textContent = res.valid ? 'Perfect! Valid single closed fence.' : res.message;
        fb.className = `tutorial-feedback ${res.valid ? 'ok' : 'err'}`;
      });
    }
  }

  function renderModal() {
    overlay.innerHTML = `
      <div class="modal-card fence-tutorial-card">
        <div class="modal-head">
          <div>
            <span class="eyebrow">Building a Fence Guide</span>
            <h2>How to Play Building a Fence</h2>
          </div>
          <button type="button" class="btn-icon" data-action="close" aria-label="Close rules">&times;</button>
        </div>

        <div class="tutorial-progress-bar" role="tablist" aria-label="Tutorial steps">
          ${STEPS.map((s, idx) => `
            <button type="button" class="tutorial-step-pill ${!showAll && idx === stepIndex ? 'active' : ''}" data-step="${idx}">
              ${idx + 1}
            </button>
          `).join('')}
          <button type="button" class="btn btn-sm ${showAll ? 'btn-cyan' : 'btn-ghost'}" data-action="toggle-all">
            ${showAll ? 'Step-by-Step View' : 'View All Rules'}
          </button>
        </div>

        <div class="tutorial-body-scroll">
          ${showAll
            ? STEPS.map((_, idx) => `<div class="tutorial-all-section">${renderStepBody(idx)}</div>`).join('')
            : renderStepBody(stepIndex)
          }
        </div>

        <div class="tutorial-footer">
          <div class="tutorial-footer-left">
            <button type="button" class="btn btn-ghost btn-sm" data-action="restart">Restart Tutorial</button>
          </div>
          <div class="tutorial-footer-right">
            ${!showAll ? `
              <button type="button" class="btn btn-ghost" data-action="prev" ${stepIndex === 0 ? 'disabled' : ''}>Previous</button>
              ${stepIndex < STEPS.length - 1
                ? `<button type="button" class="btn btn-cyan" data-action="next">Next</button>`
                : `<button type="button" class="btn btn-cyan" data-action="close">Got It — Let's Build</button>`
              }
            ` : `<button type="button" class="btn btn-cyan" data-action="close">Close</button>`}
          </div>
        </div>
      </div>
    `;

    mountPracticeBoardIfPresent();
  }

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) { closeModal(); return; }
    const act = e.target.closest('[data-action]')?.dataset.action;
    if (act === 'close') { closeModal(); return; }
    if (act === 'prev' && stepIndex > 0) { stepIndex -= 1; renderModal(); return; }
    if (act === 'next' && stepIndex < STEPS.length - 1) { stepIndex += 1; renderModal(); return; }
    if (act === 'restart') { stepIndex = 0; showAll = false; renderModal(); return; }
    if (act === 'toggle-all') { showAll = !showAll; renderModal(); return; }

    const stepBtn = e.target.closest('[data-step]');
    if (stepBtn) {
      stepIndex = Number(stepBtn.dataset.step);
      showAll = false;
      renderModal();
      return;
    }

    const simVote = e.target.closest('[data-sim-vote]')?.dataset.simVote;
    if (simVote) {
      if (simState.votes.has(simVote)) {
        simState.votes.delete(simVote);
        simState.log.unshift(`${simVote} withdrew their hint vote.`);
      } else {
        simState.votes.add(simVote);
        simState.log.unshift(`${simVote} agreed to enable hints (${simState.votes.size}/4).`);
      }
      if (simState.votes.size === simPlayers.length) {
        simState.unlocked = true;
        simState.log.unshift('All players agreed! 5 shared hints unlocked.');
      }
      renderModal();
      return;
    }

    const simAct = e.target.closest('[data-sim-action]')?.dataset.simAction;
    if (simAct === 'use-hint' && simState.unlocked && simState.remaining > 0) {
      simState.remaining -= 1;
      simState.log.unshift(`Shared hint #${5 - simState.remaining} revealed to ALL players simultaneously (${simState.remaining}/5 left).`);
      if (simState.remaining === 0) {
        simState.unlocked = false;
        simState.cooldown = 10; // short 10s accelerated demo of 2-min cooldown
        simState.log.unshift('5/5 used! Entering simulated cooldown (2m in real matches)...');
        if (simTimer) clearInterval(simTimer);
        simTimer = setInterval(() => {
          simState.cooldown -= 1;
          if (simState.cooldown <= 0) {
            clearInterval(simTimer);
            simTimer = null;
            simState.cycle += 1;
            simState.remaining = 5;
            simState.votes.clear();
            simState.log.unshift(`Cycle ${simState.cycle} started: 5/5 hints restored & locked until all players agree again.`);
          }
          renderModal();
        }, 1000);
      }
      renderModal();
    } else if (simAct === 'reset') {
      if (simTimer) { clearInterval(simTimer); simTimer = null; }
      simState.votes.clear();
      simState.unlocked = false;
      simState.remaining = 5;
      simState.cooldown = 0;
      simState.cycle = 1;
      simState.log = ['Simulation reset. Click "Allow hints" to test unanimous activation.'];
      renderModal();
    }
  });

  renderModal();
}
