import { icon, mixMatchIconSvg } from '../icons.js';
import { wordToBitmap } from '../server/word-grid.js';
import { esc } from '../escape.js';

// Static, fixed demonstration bitmap for "CAT" — completely isolated from any active match.
const CAT_FULL = wordToBitmap('CAT', 'en');
const CAT_HEIGHT = CAT_FULL.length;
const CAT_WIDTH = CAT_FULL[0].length;

function buildCatDemos() {
  const layers = [
    Array.from({ length: CAT_HEIGHT }, () => Array(CAT_WIDTH).fill(false)),
    Array.from({ length: CAT_HEIGHT }, () => Array(CAT_WIDTH).fill(false)),
    Array.from({ length: CAT_HEIGHT }, () => Array(CAT_WIDTH).fill(false))
  ];
  let idx = 0;
  for (let r = 0; r < CAT_HEIGHT; r += 1) {
    for (let c = 0; c < CAT_WIDTH; c += 1) {
      if (CAT_FULL[r][c]) {
        layers[idx % 3][r][c] = true;
        idx += 1;
      }
    }
  }
  return [
    { label: 'Fragment 1', hint: 'Only about one-third of the black squares appear on the first screen.', matrix: layers[0] },
    { label: 'Fragment 2', hint: 'The second screen shows a different subset of black squares.', matrix: layers[1] },
    { label: 'Fragment 3', hint: 'The third screen fills in the remaining parts of the pattern.', matrix: layers[2] },
    { label: 'Combined (CAT)', hint: 'All fragments overlap mentally to reveal the complete word: CAT.', matrix: CAT_FULL, highlight: true }
  ];
}

const CAT_DEMO = buildCatDemos();

export function renderDemoGrid(matrix) {
  const cols = matrix[0]?.length || 1;
  return `<div class="demo-mini-grid" style="--demo-cols:${cols}">${matrix.flatMap(row => row.map(on => `<span class="demo-cell ${on ? 'on' : ''}"></span>`)).join('')}</div>`;
}

export function renderMixMatchRulesHtml({ activeLayer = 0, compactHeader = false } = {}) {
  const safeLayer = Math.max(0, Math.min(CAT_DEMO.length - 1, activeLayer));
  const currentDemo = CAT_DEMO[safeLayer];

  const sections = [
    {
      n: 1,
      title: 'What the Game Is About',
      text: 'Each round hides a secret character or word behind a grid of squares. Instead of showing the whole answer at once, the screen cycles through partial fragments.'
    },
    {
      n: 2,
      title: 'Black & White Pixel Cells',
      text: 'Think of the puzzle grid like a stencil. Black squares are parts of the hidden word’s shape, while white squares are empty background space.'
    },
    {
      n: 3,
      title: 'How Fragments Combine',
      text: 'Imagine the hidden word is CAT. The game splits CAT’s black squares across multiple screens (2–10 screens, default 5). Mentally stacking those screens reveals CAT.'
    },
    {
      n: 4,
      title: 'Repeated Cycling',
      text: 'Screens cycle continuously (every 1–10s, default 2s) so you get repeated chances to connect the missing shapes.'
    },
    {
      n: 5,
      title: 'Raising & Withdrawing Your Hand',
      text: 'In multiplayer, press Raise Hand as soon as you recognize the word. Changed your mind? Press Withdraw Hand before you answer (front of queue starts the next player’s timer).'
    },
    {
      n: 6,
      title: 'The Answer Queue',
      text: 'Multiple players can raise their hands in order. Position 01 gets the active Answer Timer (5–30s, default 15s) while queued players wait their turn.'
    },
    {
      n: 7,
      title: 'Scoring (+Level / -1)',
      text: 'First correct answer earns points equal to the Word Level (+1 pt at Level 1, +2 pts at Level 2, up to +10 pts at Level 10). Wrong or empty answers deduct 1 point.'
    },
    {
      n: 8,
      title: '30-Second Cooldown & Timeouts',
      text: 'Submitting a wrong/empty answer OR letting your answer timer run out starts a 30-second cooldown before you can raise your hand again. Timeouts do not deduct points.'
    },
    {
      n: 9,
      title: 'Skipping & Word Timer',
      text: 'The room host can skip a word at any time to reveal the answer and move on. If the shared Word Timer (30–600s, default 180s, or Off) expires, the word is revealed with 0 points.'
    },
    {
      n: 10,
      title: 'Levels, Characters & Languages',
      text: 'Level 1 features single characters (A, Ñ, अ, 가). Level 2 (the default starting level) uses 2-unit words, growing up to Level 10 across English, Spanish, Hindi, and Korean.'
    },
    {
      n: 11,
      title: 'Match Ending & Tie-Breakers',
      text: 'Matches end after the chosen Word Count (1–50), at the 2-hour match cap, or if the host ends early. If players tie for 1st after completed words, only tied players compete in tie-breaker rounds (tie-breakers never change regular points).'
    },
    {
      n: 12,
      title: 'Solo vs. Multiplayer',
      text: 'In Solo mode, you type directly whenever ready without needing to raise your hand. Guest solo play does not save to registered lifetime scores; signed-in solo and completed multiplayer matches track separate lifetime totals.'
    }
  ];

  return `
    ${compactHeader ? '' : `
      <div class="rules-banner">
        <div class="rules-banner-title">${mixMatchIconSvg('icon-mm-mark')} <strong>Mix &amp; Match — Beginner’s Guide</strong></div>
        <span class="tag tag-cyan">Shared match timers keep running while you read</span>
      </div>
    `}

    <div class="rules-demo-box panel" style="padding:16px;margin-bottom:16px;background:rgba(9,12,22,0.85);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
        <div>
          <span class="eyebrow">Interactive Example · Word: CAT</span>
          <h4 style="margin:2px 0 0;">${esc(currentDemo.label)}</h4>
        </div>
        <div class="filter-pills" data-rules-demo-tabs>
          ${CAT_DEMO.map((d, idx) => `
            <button type="button" class="filter-pill ${idx === safeLayer ? 'active' : ''}" data-rules-demo-idx="${idx}">${esc(d.label)}</button>
          `).join('')}
        </div>
      </div>
      <div class="demo-stage-row">
        <div class="demo-grid-wrap ${currentDemo.highlight ? 'is-merged' : ''}" data-rules-demo-stage>
          ${renderDemoGrid(currentDemo.matrix)}
        </div>
        <p class="small muted" style="margin:0;flex:1;min-width:200px;" data-rules-demo-hint>${esc(currentDemo.hint)}</p>
      </div>
    </div>

    <div class="rules-grid-cards">
      ${sections.map(s => `
        <div class="rule-card">
          <div class="rule-card-head">
            <span class="rule-num">${s.n}</span>
            <strong>${esc(s.title)}</strong>
          </div>
          <p class="small muted" style="margin:8px 0 0;line-height:1.48;">${esc(s.text)}</p>
        </div>
      `).join('')}
    </div>
  `;
}

/** Binds interactive CAT demo switching on any container rendering renderMixMatchRulesHtml. */
export function wireRulesDemo(container) {
  if (!container) return;
  container.querySelectorAll('[data-rules-demo-idx]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.rulesDemoIdx) || 0;
      const demo = CAT_DEMO[idx];
      if (!demo) return;
      container.querySelectorAll('[data-rules-demo-idx]').forEach(b => b.classList.toggle('active', b === btn));
      const stage = container.querySelector('[data-rules-demo-stage]');
      const hint = container.querySelector('[data-rules-demo-hint]');
      const heading = stage?.closest('.rules-demo-box')?.querySelector('h4');
      if (stage) {
        stage.innerHTML = renderDemoGrid(demo.matrix);
        stage.classList.toggle('is-merged', !!demo.highlight);
      }
      if (hint) hint.textContent = demo.hint;
      if (heading) heading.textContent = demo.label;
    });
  });
}
