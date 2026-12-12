import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountMatchView } from '../src/match-view.js';

function createMiniDom() {
  class MiniElement {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.listeners = {};
      this.style = {};
      this.attributes = {};
      this._text = '';
      this._html = '';
      this.value = '';
      this.disabled = false;
      this.hidden = false;
      this.className = '';
      this.id = '';
    }
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === 'id') this.id = String(v);
    }
    get textContent() {
      if (this._html) return this._html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      return this._text + this.children.map(c => c.textContent).join('');
    }
    set textContent(v) {
      this._text = String(v ?? '');
      this._html = '';
      this.children = [];
    }
    get innerHTML() { return this._html; }
    set innerHTML(html) {
      this._html = String(html ?? '');
      this.children = parseMiniHtml(this._html);
    }
    append(...nodes) { this.children.push(...nodes.filter(Boolean)); }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    focus() {}
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) {
      const out = [];
      const visit = node => {
        for (const child of node.children || []) {
          if (matchesSelector(child, sel)) out.push(child);
          visit(child);
        }
      };
      visit(this);
      return out;
    }
  }

  function matchesSelector(el, sel) {
    if (sel.startsWith('#')) return el.id === sel.slice(1);
    if (sel.startsWith('.')) return (el.className || '').split(/\s+/).includes(sel.slice(1));
    if (sel.startsWith('[') && sel.endsWith(']')) {
      const attr = sel.slice(1, -1);
      return Object.hasOwn(el.attributes, attr);
    }
    return el.tagName === sel.toUpperCase();
  }

  function parseMiniHtml(html) {
    const root = new MiniElement('root');
    const stack = [root];
    const tokenRe = /<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
    const voidTags = new Set(['input', 'br', 'hr', 'img']);
    let m;
    while ((m = tokenRe.exec(html)) !== null) {
      if (m[3]) {
        const cur = stack[stack.length - 1];
        if (cur) cur._text += m[3];
        continue;
      }
      const isClose = m[0].startsWith('</');
      const tag = m[1].toLowerCase();
      if (isClose) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const el = new MiniElement(tag);
      const attrs = m[2] || '';
      const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let a;
      while ((a = attrRe.exec(attrs)) !== null) {
        const k = a[1];
        const v = a[2] ?? '';
        el.attributes[k] = v;
        if (k === 'id') el.id = v;
        if (k === 'class') el.className = v;
        if (k === 'disabled') el.disabled = true;
        if (k === 'hidden') el.hidden = true;
        if (k === 'value') el.value = v;
      }
      stack[stack.length - 1].children.push(el);
      if (!voidTags.has(tag) && !m[0].endsWith('/>')) stack.push(el);
    }
    return root.children;
  }

  return {
    document: { activeElement: null, createElement: tag => new MiniElement(tag) },
    MiniElement
  };
}

test('renders only the current server fragment and submits versioned actions', async () => {
  const prevDoc = globalThis.document;
  const { document, MiniElement } = createMiniDom();
  globalThis.document = document;
  try {
    const root = new MiniElement('section');
    const calls = [];
    const cancelled = [];
    const state = {
      phase: 'playing', version: 4, level: 2, language: 'en', word_count: 5, completed_words: 0,
      screen_count: 2, slide: 0, fragment: [[true, false], [false, true]],
      players: [{ username: 'Alice', score: -1, is_you: true, is_host: true }], queue: ['Alice']
    };
    const client = {
      getRound: async () => state,
      action: async (...args) => { calls.push(args); return { version: 5 }; }
    };
    const dispose = mountMatchView(root, client, 'match-id', {
      schedule: (_fn, ms) => ms,
      cancel: id => cancelled.push(id)
    });
    await new Promise(r => setImmediate(r));
    assert.match(root.textContent, /Fragment 1 \/ 2/);
    assert.equal(root.querySelectorAll('.puzzle-cell').length, 4);
    assert.equal(root.querySelector('#mv-raise-btn').disabled, true);
    assert.equal(root.querySelector('#mv-submit-btn').disabled, false);
    const input = root.querySelector('#mv-answer-input');
    input.value = 'cat';
    await root.querySelector('#mv-answer-form').listeners.submit({ preventDefault() {} });
    assert.deepEqual(calls[0], ['match-id', 4, 'answer', 'cat']);
    assert.equal(input.value, '');
    dispose();
    assert.equal(cancelled.length, 2);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('countdown uses the server deadline rather than the device clock', async () => {
  const prevDoc = globalThis.document;
  const { document, MiniElement } = createMiniDom();
  globalThis.document = document;
  try {
    const root = new MiniElement('section');
    const state = {
      phase: 'countdown', version: 0, level: 2, language: 'en', word_count: 5, completed_words: 0,
      server_time: '2026-01-01T00:00:00Z', countdown_until: '2026-01-01T00:00:03Z',
      players: [], queue: []
    };
    const dispose = mountMatchView(root, { getRound: async () => state }, 'm', { schedule: () => 1, cancel: () => {} });
    await new Promise(r => setImmediate(r));
    assert.match(root.textContent, /GET READY · 3/);
    dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('device transfer is only requested after explicit confirmation', async () => {
  const prevDoc = globalThis.document;
  const { document, MiniElement } = createMiniDom();
  globalThis.document = document;
  try {
    const root = new MiniElement('section');
    let confirmed = false;
    let transferred = 0;
    const client = {
      getRound: async () => { throw Object.assign(new Error(), { code: 'seat_in_use' }); },
      transferSeat: async () => { transferred++; }
    };
    const dispose = mountMatchView(root, client, 'm', {
      schedule: () => 1, cancel: () => {}, confirmTransfer: () => confirmed
    });
    await new Promise(r => setImmediate(r));
    const transferBtn = root.querySelector('#mv-transfer-btn');
    assert.ok(transferBtn);
    await transferBtn.listeners.click();
    assert.equal(transferred, 0);
    confirmed = true;
    await transferBtn.listeners.click();
    assert.equal(transferred, 1);
    dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('cooldown and queue position disable inappropriate actions', async () => {
  const prevDoc = globalThis.document;
  const { document, MiniElement } = createMiniDom();
  globalThis.document = document;
  try {
    const root = new MiniElement('section');
    const state = {
      phase: 'playing', version: 1, level: 2, language: 'en', word_count: 5, completed_words: 0,
      screen_count: 2, slide: 0, fragment: [[true]],
      server_time: '2026-01-01T00:00:00Z',
      players: [{ username: 'Bob', score: 0, is_you: true, cooldown_until: '2026-01-01T00:00:20Z' }],
      queue: []
    };
    const dispose = mountMatchView(root, { getRound: async () => state }, 'm', { schedule: () => 1, cancel: () => {} });
    await new Promise(r => setImmediate(r));
    assert.match(root.textContent, /Cooldown: 20s/);
    assert.equal(root.querySelector('#mv-raise-btn').disabled, true);
    assert.equal(root.querySelector('#mv-submit-btn').disabled, true);
    dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});
