/** Render only the fragment and state returned by the server. The server must
 * own the clock, answer, scoring and authorization; this is not a game engine.
 */
export function mountMatchView(container, roomClient, matchId, { pollMs = 2000, schedule = setInterval, cancel = clearInterval } = {}) {
  let disposed = false;
  let busy = false;
  let version = null;
  const title = document.createElement('h3'); title.textContent = 'Mix & Match';
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  const grid = document.createElement('div'); grid.className = 'grid'; grid.setAttribute('aria-label', 'Current puzzle fragment');
  const scores = document.createElement('ul');
  const queue = document.createElement('p');
  const controls = document.createElement('div'); controls.className = 'host-controls';
  const raise = document.createElement('button'); raise.className = 'btn primary'; raise.textContent = 'Raise hand';
  const withdraw = document.createElement('button'); withdraw.className = 'btn ghost'; withdraw.textContent = 'Withdraw hand';
  const input = document.createElement('input'); input.setAttribute('aria-label', 'Your answer'); input.maxLength = 100;
  const answer = document.createElement('button'); answer.className = 'btn pink'; answer.textContent = 'Submit answer';
  controls.append(raise, withdraw, input, answer);
  container.append(title, status, grid, scores, queue, controls);

  function render(state) {
    if (!state || !Number.isSafeInteger(state.version) || !['countdown','playing','revealed'].includes(state.phase)) throw new Error('Invalid game state');
    version = state.version;
    status.textContent = state.phase === 'countdown' ? 'Get ready — countdown in progress.' : state.phase === 'revealed' ? `Word revealed: ${state.answer ?? ''}` : `Level ${state.level} · Fragment ${Number(state.slide) + 1}`;
    grid.textContent = '';
    if (Array.isArray(state.fragment)) {
      const width = state.fragment[0]?.length;
      if (!width || !state.fragment.every(row => Array.isArray(row) && row.length === width)) throw new Error('Invalid fragment');
      grid.style.gridTemplateColumns = `repeat(${width}, 1fr)`;
      for (const row of state.fragment) for (const pixel of row) {
        const cell = document.createElement('span'); cell.className = pixel ? 'cell off' : 'cell'; grid.append(cell);
      }
    }
    scores.textContent = '';
    for (const player of Array.isArray(state.players) ? state.players : []) {
      const item = document.createElement('li'); item.textContent = `${player.username}: ${player.score}`; scores.append(item);
    }
    queue.textContent = `Queue: ${(Array.isArray(state.queue) ? state.queue : []).join(', ') || 'empty'}`;
    const enabled = state.phase === 'playing';
    raise.disabled = withdraw.disabled = answer.disabled = !enabled;
    input.disabled = !enabled;
  }

  async function refresh() {
    if (busy || disposed) return;
    busy = true;
    try { const state = await roomClient.getRound(matchId); if (!disposed) render(state); }
    catch { if (!disposed) status.textContent = 'Unable to load the round. Retrying…'; }
    finally { busy = false; }
  }
  async function act(action, value) {
    if (busy || disposed || version === null) return;
    busy = true;
    try { await roomClient.action(matchId, version, action, value); }
    catch { if (!disposed) status.textContent = 'Action could not be completed. Refreshing…'; }
    finally { busy = false; }
    await refresh();
  }
  raise.addEventListener('click', () => act('raise'));
  withdraw.addEventListener('click', () => act('withdraw'));
  answer.addEventListener('click', () => act('answer', input.value));
  const timer = schedule(refresh, pollMs);
  refresh();
  return () => { disposed = true; cancel(timer); };
}
