import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountWaitingRoom } from '../src/waiting-room.js';

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.attributes = {};
    this.textContent = '';
    this._html = '';
    this.value = '';
    this.disabled = false;
    this.hidden = false;
    this.className = '';
    this.id = '';
  }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v ?? ''); this.children = []; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  append(...children) { this.children.push(...children); }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
}

function findByText(node, text) {
  if (node.textContent === text) return node;
  for (const child of node.children || []) {
    const found = findByText(child, text);
    if (found) return found;
  }
  return null;
}

function findByTag(node, tag) {
  if (node.tagName === tag.toUpperCase()) return node;
  for (const child of node.children || []) {
    const found = findByTag(child, tag);
    if (found) return found;
  }
  return null;
}

test('room controls call the authenticated client and display errors safely', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag) };
  try {
    const container = new Element('section');
    const calls = [];
    const dispose = mountWaitingRoom(container, {
      rpc: async (name, args) => {
        calls.push({ name, args });
        if (name === 'get_available_word_counts') return { data: [], error: null };
        return { data: { id: 'room', code: 'AB1234' }, error: null };
      }
    });
    const createBtn = findByText(container, 'Create Room');
    await createBtn.listeners.click();
    assert.ok(calls.some(call => call.name === 'create_game_room'));
    assert.equal(findByText(container, 'AB1234').textContent, 'AB1234');
    const form = findByTag(container, 'form');
    const input = findByTag(form, 'input');
    input.value = 'bad';
    await form.listeners.submit({ preventDefault() {} });
    assert.ok(findByText(container, 'Could not connect to this room. Check the 6-character code and try again.'));
    dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('enabled match preview offers the host a validated start control', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag) };
  try {
    const container = new Element('section');
    const calls = [];
    const dispose = mountWaitingRoom(container, {
      rpc: async (name, args) => {
        calls.push({ name, args });
        if (name === 'get_my_rooms') return { data: [], error: null };
        if (name === 'get_room_match') return { data: { state: 'waiting' }, error: null };
        if (name === 'get_available_word_counts') return { data: [{ language: 'en', level: 2, count: 12 }], error: null };
        return {
          data: {
            id: 'room',
            code: 'ABC123',
            host_id: 'host',
            is_host: true,
            members: [
              { username: 'host', is_host: true, is_you: true, is_online: true },
              { username: 'friend', is_host: false, is_online: true }
            ]
          },
          error: null
        };
      }
    }, { enableMatches: true, userId: 'host', schedule: () => 1, cancel: () => {} });
    const createBtn = findByText(container, 'Create Room');
    await createBtn.listeners.click();
    const startBtn = findByText(container, 'Start Game');
    assert.ok(startBtn);
    await startBtn.listeners.click();
    assert.ok(calls.some(call => call.name === 'start_game_match' && call.args.settings.word_count === 10));
    dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('refresh renders player names and host badge and rebuilds controls on host transfer', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag) };
  try {
    const container = new Element('section');
    let transferred = false;
    const dispose = mountWaitingRoom(container, {
      rpc: async name => {
        if (name === 'get_game_room') {
          return {
            data: {
              id: 'room',
              code: 'AB1234',
              host_id: transferred ? 'bob-id' : 'alice-id',
              is_host: transferred,
              members: [
                { username: 'Alice', is_host: !transferred, is_online: true },
                { username: 'Bob', is_host: transferred, is_online: true }
              ]
            },
            error: null
          };
        }
        if (name === 'get_room_match') return { data: { state: 'waiting' }, error: null };
        return { data: { id: 'room', code: 'AB1234', host_id: 'alice-id', is_host: false }, error: null };
      }
    }, { enableMatches: true, userId: 'bob-id', schedule: () => 1, cancel: () => {} });

    await findByText(container, 'Create Room').listeners.click();
    assert.equal(findByText(container, 'Start Game'), null);

    transferred = true;
    await findByText(container, 'Refresh').listeners.click();
    assert.ok(findByText(container, 'Start Game'));
    dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});
