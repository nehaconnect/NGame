import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountMatchView } from '../src/match-view.js';

class Element {
  constructor() { this.children = []; this.listeners = {}; this.style = {}; this.textContent = ''; this.value = ''; }
  setAttribute() {}
  append(...children) { this.children.push(...children); }
  addEventListener(name, fn) { this.listeners[name] = fn; }
}

test('renders only the current server fragment and submits versioned actions', async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new Element() };
  try {
    const root = new Element(); const calls = []; let cancelled = false;
    const state = { phase:'playing', version:4, level:2, slide:0, fragment:[[true,false],[false,true]], players:[{username:'Alice',score:-1,is_you:true}], queue:['Alice'] };
    const client = { getRound: async () => state, action: async (...args) => { calls.push(args); } };
    const dispose = mountMatchView(root, client, 'match-id', { schedule: () => 123, cancel: id => { cancelled = id === 123; } });
    await new Promise(resolve => setImmediate(resolve));
    const [, status, grid, scores, queue, controls] = root.children;
    assert.match(status.textContent, /Fragment 1/);
    assert.equal(grid.children.length, 4);
    assert.equal(scores.children[0].textContent, 'Alice: -1');
    assert.equal(queue.textContent, 'Queue: Alice');
    assert.equal(controls.children[0].disabled, true);
    assert.equal(controls.children[3].disabled, false);
    controls.children[2].value = 'cat';
    await controls.children[3].listeners.click();
    assert.deepEqual(calls[0], ['match-id',4,'answer','cat']);
    dispose(); assert.equal(cancelled, true);
  } finally { globalThis.document = previous; }
});

test('cooldown and queue position disable inappropriate actions', async () => {
  const previous = globalThis.document; globalThis.document = { createElement: () => new Element() };
  try {
    const root = new Element();
    const state = { phase:'playing',version:1,level:2,slide:0,fragment:[[true]],server_time:'2026-01-01T00:00:00Z',players:[{username:'Bob',score:0,is_you:true,cooldown_until:'2026-01-01T00:00:20Z'}],queue:[] };
    const dispose = mountMatchView(root, {getRound:async()=>state,action:async()=>{}}, 'm', {schedule:()=>1,cancel:()=>{}});
    await new Promise(resolve=>setImmediate(resolve));
    const [, , , , queue, controls] = root.children;
    assert.match(queue.textContent,/Cooldown 20s/);
    assert.equal(controls.children[0].disabled,true);
    assert.equal(controls.children[3].disabled,true);
    dispose();
  } finally { globalThis.document = previous; }
});
