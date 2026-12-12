import { icon } from '../icons.js';
import { filterGames } from '../games/registry.js';
import { esc } from '../escape.js';

export function renderCatalogueView(container, state, handlers) {
  const filter = state.catalogueFilter || 'all';
  const cards = filterGames(filter);
  const filters = [
    { id: 'all', label: 'All Games' },
    { id: 'guest', label: 'Guest Eligible' },
    { id: 'solo', label: 'Solo' },
    { id: 'multiplayer', label: 'Multiplayer' },
    { id: 'quick', label: 'Quick Play' }
  ];

  container.innerHTML = `
    <section class="catalogue-wrap">
      <div class="section-head">
        <div>
          <span class="eyebrow">NGame Catalogue</span>
          <h1 style="margin:6px 0 4px;font-size:clamp(26px,3vw,36px);">Choose a Game</h1>
          <p class="muted" style="margin:0;">
            ${filter === 'guest'
              ? 'Showing games playable immediately in Guest Solo mode — no account required.'
              : 'Pick a playable game below. Future titles listed on NGame remain marked Coming Soon until finished.'}
          </p>
        </div>
        ${state.username ? `<button class="btn btn-purple" type="button" data-nav="rooms">${icon('rooms')} Open Multiplayer Rooms</button>` : ''}
      </div>

      <div class="game-grid">
        ${cards.map(c => {
          const playable = c.availability === 'playable';
          const playersLabel = c.minPlayers === c.maxPlayers
            ? `${c.minPlayers} Players`
            : `${c.minPlayers}–${c.maxPlayers} Players`;
          const modeTags = [
            c.modes.includes('solo') ? 'Solo' : '',
            c.modes.includes('multiplayer') ? `${c.minPlayers === 1 ? '2' : c.minPlayers}–${c.maxPlayers} Multiplayer` : ''
          ].filter(Boolean).join(' & ');

          return `
            <article class="panel ${playable ? 'panel-cyan featured-card' : 'coming-card'} game-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
                <span class="tag ${playable ? 'tag-cyan' : 'tag-purple'}">${playable ? 'Featured · Playable' : 'Coming Soon'}</span>
                <span class="tag tag-muted">${playable ? esc(modeTags) : esc(playersLabel)}</span>
              </div>

              ${playable ? `<div style="margin-bottom:12px;">${c.artworkHtml(true)}</div>` : `<div class="coming-icon-box">${c.iconHtml()}</div>`}

              <h3 style="margin:6px 0 6px;font-size:21px;display:flex;align-items:center;gap:8px;">
                ${playable ? c.iconHtml() : ''}
                <span>${esc(c.name)}</span>
              </h3>
              <p class="small muted" style="margin:0 0 16px;flex:1;">${esc(c.shortTagline)}</p>

              ${playable ? `
                <div class="card-actions">
                  <button class="btn btn-cyan btn-sm" type="button" id="${c.id === 'mix-match' ? 'cat-open-mm' : `cat-open-${esc(c.id)}`}" data-open-game="${esc(c.id)}">${icon('play')} View &amp; Play</button>
                  ${c.guestEligible || state.username ? `
                    <button class="btn btn-purple btn-sm" type="button" id="${c.id === 'mix-match' ? 'cat-quick-solo' : `cat-quick-${esc(c.id)}`}" data-quick-game="${esc(c.id)}">Quick Solo</button>
                  ` : ''}
                </div>
              ` : `
                <button class="btn btn-ghost btn-sm" type="button" disabled style="width:100%;">Coming Soon</button>
              `}
            </article>
          `;
        }).join('')}
      </div>

      <div class="filter-pills" role="group" aria-label="Filter games">
        ${filters.map(f => `
          <button class="filter-pill ${filter === f.id ? 'active' : ''}" type="button" data-filter="${f.id}">${f.label}</button>
        `).join('')}
      </div>
    </section>
  `;

  container.querySelectorAll('[data-open-game]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (handlers.onOpenGame) handlers.onOpenGame(btn.dataset.openGame);
      else handlers.onOpenMixMatchDetails?.(btn.dataset.openGame);
    });
  });
  container.querySelectorAll('[data-quick-game]').forEach(btn => {
    btn.addEventListener('click', () => handlers.onQuickSolo(btn.dataset.quickGame));
  });
  container.querySelectorAll('[data-filter]').forEach(btn => {
    btn.addEventListener('click', () => handlers.onFilterChange(btn.dataset.filter));
  });
  container.querySelector('[data-nav="rooms"]')?.addEventListener('click', () => {
    handlers.onOpenRooms?.();
  });
}
