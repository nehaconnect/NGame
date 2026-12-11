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
    assert.equal(calls.length, 2);
  } finally { globalThis.document = previousDocument; }
});

test('enabled match preview offers the host a validated start control', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag) };
  try {
    const container = new Element('section'); const calls = [];
    mountWaitingRoom(container, { rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'get_room_match') return { data: { state:'waiting' }, error:null };
      return { data: { id:'room', code:'ABC123', host_id:'host', members:[] }, error:null };
    } }, { enableMatches:true, userId:'host', schedule: () => 1, cancel: () => {} });
    const create = container.children.find(element => element.textContent === 'Create room');
    await create.listeners.click();
    const controls = container.children.find(element => element.children.some(child => child.textContent === 'Start game'));
    assert.ok(controls);
    const start = controls.children.find(element => element.textContent === 'Start game');
    await start.listeners.click();
    assert.ok(calls.some(call => call.name === 'start_game_match' && call.args.settings.word_count === 10));
  } finally { globalThis.document = previousDocument; }
});

test('refresh renders player names as text and marks the host', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag) };
  try {
    const container = new Element('section');
    mountWaitingRoom(container, { rpc: async name => ({ data: name === 'get_game_room' ? { id: 'room', code: 'AB1234', members: [{ username: 'Alice', is_host: true }, { username: 'Bob', is_host: false }] } : { id: 'room', code: 'AB1234' }, error: null }) });
    const [, , create, , refresh, , details] = container.children;
    await create.listeners.click();
    refresh.listeners.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(details.children[0].children[0].textContent, 'Alice (host)');
    assert.equal(details.children[0].children[1].textContent, 'Bob');
  } finally { globalThis.document = previousDocument; }
});
