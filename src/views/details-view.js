import { icon, mixMatchIconSvg } from '../icons.js';
import { getGameById } from '../games/registry.js';
import { renderMixMatchRulesHtml, wireRulesDemo } from '../games/mix-match-rules.js';
import { esc } from '../escape.js';

export function renderDetailsView(container, state, handlers) {
  const tab = state.detailsTab || 'rules';
  const layerIdx = state.detailsExampleLayer ?? 0;
  const game = getGameById(state.activeGameId || 'mix-match');

  container.innerHTML = `
    <section class="details-wrap">
      <div style="margin-bottom: 12px;">
        <button class="btn btn-ghost btn-sm" type="button" id="details-back-btn">← Back to Games</button>
      </div>

      <div class="panel panel-cyan details-hero">
        <div class="details-art-box">${game.artworkHtml(false)}</div>
        <div class="details-meta">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
            <span class="tag tag-cyan">${mixMatchIconSvg('icon-mm-mark')} Featured Word Puzzle</span>
            <span class="tag tag-muted">1–${game.maxPlayers} Players · Levels 1–10</span>
            <span class="tag tag-muted">English · Español · हिन्दी · 한국어</span>
          </div>
          <h1 style="margin:0 0 8px;font-size:clamp(28px,3.2vw,40px);">${esc(game.name)}</h1>
          <p class="muted" style="margin:0 0 18px;max-width:60ch;">${esc(game.description)}</p>
          <div class="controls-bar" style="margin-top:0;">
            <button class="btn btn-cyan" type="button" id="details-play-solo">${icon('play')} Play Solo</button>
            <button class="btn btn-purple" type="button" id="details-play-friends">${icon('rooms')} Play with Friends</button>
          </div>
        </div>
      </div>

      <div class="details-lower">
        <div class="panel panel-purple">
          <div class="filter-pills" style="margin-bottom:16px;" role="tablist" aria-label="Game details tabs">
            <button class="filter-pill ${tab === 'rules' ? 'active' : ''}" type="button" data-dtab="rules">Game Rules</button>
            <button class="filter-pill ${tab === 'how' ? 'active' : ''}" type="button" data-dtab="how">How to Play</button>
            <button class="filter-pill ${tab === 'examples' ? 'active' : ''}" type="button" data-dtab="examples">Interactive Demo</button>
          </div>

          ${tab === 'rules' ? `
            <ul class="rule-list">
              <li><span class="rule-num">1</span><span>Black cells on a crisp white grid cycle across fragment screens (2–10 screens, default 5 at 2s each). Mentally combine them to recognize the hidden character or word.</span></li>
              <li><span class="rule-num">2</span><span>Correct guess earns <strong>+Word Level points</strong> (L1 = 1 pt up to L10 = 10 pts). Incorrect or empty answers deduct <strong>1 point</strong> and trigger a <strong>30s cooldown</strong>.</span></li>
              <li><span class="rule-num">3</span><span>In multiplayer, press <strong>Raise Hand</strong> to enter the answer queue. You get the configured Answer Timer (5–30s, default 15s) when you reach spot 01.</span></li>
              <li><span class="rule-num">4</span><span>Level 1 puzzles show a single character (A, Ñ, अ, 가). Level 2 is the default starting level, progressing automatically or manually by the host.</span></li>
              <li><span class="rule-num">5</span><span>Ties for 1st after the target word count launch sudden-death tie-breaker rounds for tied players without modifying regular match scores.</span></li>
            </ul>
          ` : tab === 'how' ? `
            <ul class="rule-list">
              <li><span class="rule-num">1</span><span>Pick <strong>Play Solo</strong> (available immediately as Guest or signed-in user) or <strong>Play with Friends</strong> (create/join a 6-character room up to 12 players).</span></li>
              <li><span class="rule-num">2</span><span>Choose your input method anytime during play: <strong>Standard Keyboard</strong> (including built-in Hindi keyboard &amp; phonetic mode, Spanish accents, and Korean IME) or <strong>GlideWrite</strong> handwriting board.</span></li>
              <li><span class="rule-num">3</span><span>Raise your hand in multiplayer when ready, type or write the word, and submit explicitly with Enter or <strong>Submit Answer</strong>.</span></li>
              <li><span class="rule-num">4</span><span>Track scores, the Raised Hand Queue, and the server-synced <strong>Live Activity</strong> feed in real time.</span></li>
            </ul>
          ` : renderMixMatchRulesHtml({ activeLayer: layerIdx, compactHeader: true })}
        </div>

        <aside class="panel">
          <span class="eyebrow">Quick Info</span>
          <h3 style="margin:6px 0 12px;">Match Essentials</h3>
          <div class="quick-info-item"><span class="muted">Goal</span><strong>Combine fragment grids</strong></div>
          <div class="quick-info-item"><span class="muted">Levels</span><strong>L1–L10 (L2 default)</strong></div>
          <div class="quick-info-item"><span class="muted">Scoring</span><strong>+Level / -1 · 30s cooldown</strong></div>
          <div class="quick-info-item"><span class="muted">Room Cap</span><strong>2–12 Players</strong></div>
          <div class="quick-info-item"><span class="muted">Input</span><strong>Keyboard &amp; GlideWrite</strong></div>
          <div class="quick-info-item"><span class="muted">Ends</span><strong>Word count, timer or tie-breaker</strong></div>
        </aside>
      </div>
    </section>
  `;

  container.querySelector('#details-back-btn')?.addEventListener('click', handlers.onBackToGames);
  container.querySelector('#details-play-solo')?.addEventListener('click', handlers.onPlaySolo);
  container.querySelector('#details-play-friends')?.addEventListener('click', handlers.onPlayFriends);
  container.querySelectorAll('[data-dtab]').forEach(b => b.addEventListener('click', () => handlers.onTabChange(b.dataset.dtab)));
  wireRulesDemo(container);
}
