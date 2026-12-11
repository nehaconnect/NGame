/** Render only the fragment and state returned by the server. The server must
 * own the clock, answer, scoring and authorization; this is not a game engine.
 */
export function mountMatchView(container, roomClient, matchId, { pollMs = 2000, schedule = setInterval, cancel = clearInterval, isHost = false, onReturn = () => {}, confirmTransfer = () => window.confirm('Continue on this device? The other device will lose control of this match.') } = {}) {
  let disposed = false;
  let busy = false;
  let version = null;
  let countdownTimer = null;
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
  const skip = document.createElement('button'); skip.className = 'btn ghost'; skip.textContent = 'Skip word'; skip.hidden = !isHost;
  const next = document.createElement('button'); next.className = 'btn ghost'; next.textContent = 'Next word'; next.hidden = true;
  const end = document.createElement('button'); end.className = 'btn ghost'; end.textContent = 'End match'; end.hidden = !isHost;
  const transfer = document.createElement('button'); transfer.className = 'btn ghost'; transfer.textContent = 'Continue on this device'; transfer.hidden = true;
  const back = document.createElement('button'); back.className = 'btn ghost'; back.textContent = 'Return to waiting room'; back.hidden = true;
  controls.append(raise, withdraw, input, answer);
  controls.append(skip, next, end);
  container.append(title, status, grid, scores, queue, controls, transfer, back);

  function render(state) {
    if (!state || !Number.isSafeInteger(state.version) || !['countdown','playing','revealed','ended'].includes(state.phase)) throw new Error('Invalid game state');
    if (typeof state.is_host === 'boolean') isHost = state.is_host;
    version = state.version;
    if (countdownTimer !== null) { cancel(countdownTimer); countdownTimer = null; }
    status.textContent = state.phase === 'ended' ? `Match finished${state.winner ? ` · Winner: ${state.winner}` : ''}` : state.phase === 'countdown' ? 'Get ready…' : state.phase === 'revealed' ? `Word: ${state.answer ?? ''} · ${state.meaning ?? ''} ${state.example ?? ''}` : `Level ${state.level} · Fragment ${Number(state.slide) + 1}`;
    if (state.phase === 'countdown') {
      const remaining = Date.parse(state.countdown_until) - Date.parse(state.server_time);
      if (Number.isFinite(remaining)) {
        const receivedAt = performance.now();
        const updateCountdown = () => {
          if (!disposed) status.textContent = `Get ready · ${Math.max(0, Math.ceil((remaining - (performance.now() - receivedAt)) / 1000))}`;
        };
        updateCountdown();
        countdownTimer = schedule(updateCountdown, 1000);
      }
    }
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
    const me = Array.isArray(state.players) ? state.players.find(player => player.is_you) : null;
    const position = me && Array.isArray(state.queue) ? state.queue.indexOf(me.username) : -1;
    const serverTime = Date.parse(state.server_time);
    const cooldownEnd = Date.parse(me?.cooldown_until);
    const coolingDown = Number.isFinite(serverTime) && Number.isFinite(cooldownEnd) && cooldownEnd > serverTime;
    raise.disabled = !enabled || !me || position !== -1 || coolingDown;
    withdraw.disabled = !enabled || position === -1;
    answer.disabled = !enabled || position !== 0;
    input.disabled = !enabled || position !== 0;
    if (coolingDown) queue.textContent += ` · Cooldown ${Math.ceil((cooldownEnd - serverTime) / 1000)}s`;
    skip.hidden = !isHost;
    skip.disabled = !enabled;
    next.hidden = !isHost || state.phase !== 'revealed';
    end.hidden = !isHost || state.phase === 'ended';
    back.hidden = state.phase !== 'ended';
  }

  async function refresh() {
    if (busy || disposed) return;
    busy = true;
    try { const state = await roomClient.getRound(matchId); if (!disposed) { transfer.hidden = true; render(state); } }
    catch (error) { if (!disposed) { transfer.hidden = error?.code !== 'seat_in_use'; status.textContent = error?.code === 'seat_in_use' ? 'This match is active on another device.' : error?.code === 'seat_expired' ? 'Your playing seat expired; your score is retained.' : 'Unable to load the round. Retrying…'; } }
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
  skip.addEventListener('click', () => act('skip'));
  next.addEventListener('click', async () => {
    if (busy || disposed) return;
    busy = true;
    try { await roomClient.nextWord(matchId); } catch { if (!disposed) status.textContent = 'Unable to advance the match.'; }
    finally { busy = false; }
    await refresh();
  });
  end.addEventListener('click', async () => {
    if (busy || disposed) return;
    busy = true;
    try { await roomClient.endMatch(matchId); } catch { if (!disposed) status.textContent = 'Unable to end the match.'; }
    finally { busy = false; }
    await refresh();
  });
  transfer.addEventListener('click', async () => {
    if (busy || disposed || !confirmTransfer()) return;
    busy = true; transfer.disabled = true;
    try { await roomClient.transferSeat(matchId); }
    catch { if (!disposed) status.textContent = 'Unable to transfer the playing seat.'; }
    finally { busy = false; if (!disposed) transfer.disabled = false; }
    await refresh();
  });
  back.addEventListener('click', () => { if (!disposed) onReturn(); });
  const timer = schedule(refresh, pollMs);
  refresh();
  return () => { disposed = true; cancel(timer); if (countdownTimer !== null) cancel(countdownTimer); };
}
