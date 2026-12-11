import { createRoomClient } from './room-client.js';

// Development-only room UI; the backend still needs security review and grants.
export function mountWaitingRoom(container, supabase) {
  const rooms = createRoomClient(supabase);
  let disposed = false;
  let pending = false;
  let currentRoom = null;
  const heading = document.createElement('h3');
  heading.textContent = 'Waiting room';
  const status = document.createElement('p');
  status.className = 'muted small';
  status.setAttribute('role', 'status');
  const create = document.createElement('button');
  create.className = 'btn primary full';
  create.textContent = 'Create room';
  const form = document.createElement('form');
  const label = document.createElement('label');
  label.textContent = 'Room code';
  label.htmlFor = 'room-code';
  const input = document.createElement('input');
  input.id = 'room-code';
  input.maxLength = 6;
  input.autocomplete = 'off';
  input.required = true;
  const join = document.createElement('button');
  join.type = 'submit';
  join.className = 'btn ghost full';
  join.textContent = 'Join room';
  const refresh = document.createElement('button');
  refresh.className = 'btn ghost full';
  refresh.textContent = 'Refresh room';
  refresh.hidden = true;
  const copy = document.createElement('button');
  copy.className = 'btn ghost full';
  copy.textContent = 'Copy room code';
  copy.hidden = true;
  const details = document.createElement('div');
  form.append(label, input, join);
  container.append(heading, status, create, form, refresh, copy, details);

  async function perform(operation) {
    if (pending || disposed) return;
    pending = true;
    create.disabled = join.disabled = refresh.disabled = true;
    status.textContent = 'Connecting…';
    try {
      const result = await operation();
      if (disposed) return;
      if (!result || typeof result.id !== 'string' || typeof result.code !== 'string') throw new Error('Invalid room response');
      currentRoom = result;
      details.textContent = `Room ${result.code.toUpperCase()}${Array.isArray(result.members) ? ` · ${result.members.length} of 12 players` : ''}`;
      if (Array.isArray(result.members)) {
        const list = document.createElement('ul');
        for (const member of result.members) {
          if (!member || typeof member.username !== 'string') continue;
          const item = document.createElement('li');
          item.textContent = `${member.username}${member.is_host ? ' (host)' : ''}`;
          list.append(item);
        }
        details.append(list);
      }
      refresh.hidden = false;
      copy.hidden = false;
      status.textContent = 'Room connected. Gameplay is not available yet.';
    } catch {
      if (!disposed) status.textContent = 'Could not connect to this room. Check the code and try again.';
    } finally {
      pending = false;
      if (!disposed) create.disabled = join.disabled = refresh.disabled = false;
    }
  }
  create.addEventListener('click', () => perform(() => rooms.create()));
  form.addEventListener('submit', event => { event.preventDefault(); perform(() => rooms.join(input.value)); });
  refresh.addEventListener('click', () => { if (currentRoom) perform(() => rooms.view(currentRoom.id)); });
  copy.addEventListener('click', async () => {
    if (!currentRoom || disposed) return;
    try { await navigator.clipboard.writeText(currentRoom.code.toUpperCase()); if (!disposed) status.textContent = 'Room code copied.'; }
    catch { if (!disposed) status.textContent = 'Copy unavailable. Select the displayed room code instead.'; }
  });
  return () => { disposed = true; };
}
