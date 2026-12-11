import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountWaitingRoom } from '../src/waiting-room.js';

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; this.textContent = ''; }
  setAttribute() {}
  append(...children) { this.children.push(...children); }
  addEventListener(name, fn) { this.listeners[name] = fn; }
}

test('room controls call the authenticated client and display errors safely', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag) };
  try {
    const container = new Element('section');
    const calls = [];
    const dispose = mountWaitingRoom(container, { rpc: async (name, args) => { calls.push({ name, args }); return { data: { id: 'room', code: 'AB1234' }, error: null }; } });
    const [, status, create, form, refresh, copy, details] = container.children;
    await create.listeners.click();
    assert.equal(calls[0].name, 'create_game_room');
    assert.equal(details.textContent, 'Room AB1234');
    assert.equal(refresh.hidden, false);
    assert.equal(copy.hidden, false);
    form.children[1].value = 'bad';
    await form.listeners.submit({ preventDefault() {} });
    assert.match(status.textContent, /Could not connect/);
    dispose();
    await create.listeners.click();
    assert.equal(calls.length, 1);
  } finally { globalThis.document = previousDocument; }
});
