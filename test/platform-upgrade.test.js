import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAME_REGISTRY, filterGames } from '../src/games/registry.js';
import { createSoloSession } from '../src/solo-engine.js';
import { combineFragments } from '../src/puzzle.js';
import {
  transliterateRomanToHindi,
  insertHangulJamo,
  attachImeEnterGuard
} from '../src/input/multilingual-input.js';
import { recognizeHandwriting, loadRecognitionModel } from '../src/input/glidewrite/recognizer.js';
import { mountMatchView } from '../src/match-view.js';
import { mountWaitingRoom } from '../src/waiting-room.js';

test('game registry decouples platform from games and supports guest filtering', () => {
  const playable = filterGames('guest');
  assert.equal(playable.length, 2);
  assert.equal(playable[0].id, 'mix-match');
  assert.equal(playable[0].defaultLevel, 2);
  assert.deepEqual(playable[0].levelRange, [1, 10]);
  assert.equal(playable[1].id, 'building-fence');
  assert.ok(GAME_REGISTRY.some(g => g.availability === 'coming_soon'));
});

test('solo engine preserves L2 default and runs Level 1 across EN, ES, HI, KO with L1->L2 auto-progression', () => {
  const def = createSoloSession({});
  assert.equal(def.getState().level, 2);

  for (const lang of ['en', 'es', 'hi', 'ko']) {
    const s = createSoloSession({
      language: lang,
      level: 1,
      wordCount: 3,
      screenCount: 5,
      progressionMode: 'auto',
      progressionInterval: 1
    }, { random: () => 0.25 });

    const st0 = s.getState();
    assert.equal(st0.level, 1, `Expected L1 for ${lang}`);
    assert.equal(st0.phase, 'playing');

    s.skipWord();
    const revealed = s.getState();
    assert.equal(revealed.phase, 'revealed');
    assert.ok(revealed.answer && revealed.meaning && revealed.example);
    assert.ok(combineFragments(revealed.fragments).flat().some(Boolean));

    const afterNext = s.nextWord();
    assert.equal(afterNext.phase, 'level_announce');
    assert.equal(afterNext.level, 2);
  }
});

test('Hindi phonetic transliteration and Korean Hangul Jamo composition work deterministically without hidden answers', () => {
  assert.ok(transliterateRomanToHindi('ghar').includes('घर'));
  assert.ok(transliterateRomanToHindi('jal').includes('जल'));
  assert.ok(transliterateRomanToHindi('kamal').includes('कमल'));
  assert.ok(transliterateRomanToHindi('namaste').includes('नमस्ते'));

  const fakeInput = {
    value: '',
    selectionStart: 0,
    selectionEnd: 0,
    focus() {},
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    dispatchEvent() {}
  };
  for (const j of ['ㅅ', 'ㅏ', 'ㄹ', 'ㅏ', 'ㅇ']) insertHangulJamo(fakeInput, j);
  assert.equal(fakeInput.value, '사랑');
});

test('IME composition guard ignores Enter while composing and submits only after composition ends', () => {
  const listeners = {};
  const inputEl = {
    addEventListener(k, fn) { listeners[k] = fn; },
    removeEventListener() {}
  };
  let submits = 0;
  const dispose = attachImeEnterGuard(inputEl, () => { submits += 1; });

  listeners.compositionstart();
  listeners.keydown({ key: 'Enter', isComposing: false, preventDefault() {} });
  assert.equal(submits, 0);

  listeners.keydown({ key: 'Enter', isComposing: true, preventDefault() {} });
  assert.equal(submits, 0);

  listeners.compositionend();
  // Synchronous micro-tick finishes compositionend timeout
  return new Promise(resolve => setTimeout(() => {
    listeners.keydown({ key: 'Enter', isComposing: false, preventDefault() {} });
    assert.equal(submits, 1);
    dispose();
    resolve();
  }, 15));
});

test('GlideWrite handwriting models contain pure script templates and genuinely recognize multilingual vector strokes', async () => {
  const enModel = await loadRecognitionModel('en');
  const koModel = await loadRecognitionModel('ko');
  assert.ok(enModel.length >= 26 && enModel.every(m => m.l.length === 1));
  assert.ok(koModel.length >= 100 && koModel.every(m => m.l.length === 1));

  // Synthetic strokes drawn like real human pen input
  const strokeL = [[{ x: 30, y: 20 }, { x: 30, y: 110 }, { x: 95, y: 110 }]];
  const strokeO = [
    Array.from({ length: 24 }, (_, i) => {
      const a = (i / 23) * Math.PI * 2;
      return { x: 60 + Math.cos(a) * 35, y: 70 + Math.sin(a) * 45 };
    })
  ];
  const strokeT = [
    [{ x: 20, y: 25 }, { x: 100, y: 25 }],
    [{ x: 60, y: 25 }, { x: 60, y: 115 }]
  ];
  const strokeIT = [
    [{ x: 25, y: 25 }, { x: 65, y: 25 }],
    [{ x: 45, y: 25 }, { x: 45, y: 115 }],
    [{ x: 25, y: 115 }, { x: 65, y: 115 }],
    [{ x: 115, y: 25 }, { x: 175, y: 25 }],
    [{ x: 145, y: 25 }, { x: 145, y: 115 }]
  ];
  const strokeGa = [
    [{ x: 28, y: 34 }, { x: 75, y: 34 }, { x: 36, y: 98 }],
    [{ x: 100, y: 24 }, { x: 100, y: 112 }],
    [{ x: 100, y: 68 }, { x: 122, y: 68 }]
  ];
  const strokeKa = [
    [{ x: 20, y: 30 }, { x: 130, y: 30 }],
    [{ x: 70, y: 30 }, { x: 70, y: 115 }],
    [{ x: 70, y: 55 }, { x: 35, y: 65 }, { x: 35, y: 92 }, { x: 70, y: 80 }],
    [{ x: 70, y: 55 }, { x: 108, y: 62 }, { x: 112, y: 92 }, { x: 92, y: 95 }]
  ];

  const cases = [
    { lang: 'en', strokes: strokeL, expected: 'L' },
    { lang: 'en', strokes: strokeO, expected: 'O' },
    { lang: 'en', strokes: strokeT, expected: 'T' },
    { lang: 'en', strokes: strokeIT, expected: 'IT' },
    { lang: 'ko', strokes: strokeGa, expected: '가' },
    { lang: 'hi', strokes: strokeKa, expected: 'क' }
  ];

  let top1 = 0;
  let top4 = 0;
  let maxLatency = 0;
  for (const c of cases) {
    const res = await recognizeHandwriting(c.strokes, c.lang);
    assert.ok(res.suggestions.length > 0, `No suggestions returned for ${c.lang}:${c.expected}`);
    if (res.bestText === c.expected) top1 += 1;
    if (res.suggestions.some(s => s.text === c.expected)) top4 += 1;
    if (res.latencyMs > maxLatency) maxLatency = res.latencyMs;
  }
  assert.ok(top4 >= 5, `Expected at least 5/6 top-4 hits on synthetic strokes, got ${top4}/6`);
  assert.ok(top1 >= 4, `Expected at least 4/6 top-1 hits on synthetic strokes, got ${top1}/6`);
  assert.ok(maxLatency < 100, `Recognition took ${maxLatency}ms`);
});

test('waiting room enforces 2-state flow and disables Start Game below 2 online players', async () => {
  const prevDoc = globalThis.document;
  const elements = [];
  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.listeners = {};
      this.style = {};
      this.attributes = {};
      this.textContent = '';
      this._html = '';
      this.disabled = false;
      this.hidden = false;
      elements.push(this);
    }
    get innerHTML() { return this._html; }
    set innerHTML(v) { this._html = String(v ?? ''); }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    append(...c) { this.children.push(...c.filter(Boolean)); }
    addEventListener(n, fn) { this.listeners[n] = fn; }
    querySelectorAll() { return []; }
    querySelector() { return null; }
  }
  globalThis.document = { createElement: t => new FakeEl(t) };
  try {
    const root = new FakeEl('div');
    const dispose = mountWaitingRoom(root, {
      rpc: async name => {
        if (name === 'get_my_rooms') return { data: [], error: null };
        if (name === 'get_room_match') return { data: { state: 'waiting' }, error: null };
        if (name === 'get_available_word_counts') return { data: [{ language: 'en', level: 2, count: 12, min_filled_cells: 13 }], error: null };
        return {
          data: {
            id: 'r1',
            code: 'NP7K49',
            host_id: 'h1',
            is_host: true,
            members: [{ username: 'SoloHost', is_host: true, is_you: true, is_online: true }]
          },
          error: null
        };
      }
    }, { enableMatches: true, userId: 'h1', schedule: () => 1, cancel: () => {} });

    const pre = elements.find(e => e.className === 'pre-room-stage');
    assert.equal(pre.hidden, false);

    const createBtn = elements.find(e => e.textContent === 'Create Room');
    await createBtn.listeners.click();
    assert.equal(pre.hidden, true);
    const startBtn = elements.find(e => e.textContent === 'Start Game');
    assert.ok(startBtn);
    assert.equal(startBtn.disabled, true);
    dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('match view renders L1 announcement, L1 grid framing, and Live Activity feed', async () => {
  const prevDoc = globalThis.document;
  class MiniEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.listeners = {};
      this.attributes = {};
      this.classList = { toggle() {} };
      this._html = '';
      this._text = '';
      this.id = '';
      this.className = '';
    }
    setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'id') this.id = String(v); }
    get textContent() { return this._html ? this._html.replace(/<[^>]+>/g, ' ') : (this._text + this.children.map(c => c.textContent).join(' ')); }
    set textContent(v) { this._text = String(v ?? ''); this._html = ''; }
    get innerHTML() { return this._html; }
    set innerHTML(v) { this._html = String(v ?? ''); }
    append(...c) { this.children.push(...c.filter(Boolean)); }
    addEventListener(n, fn) { this.listeners[n] = fn; }
    querySelectorAll() { return []; }
    querySelector() { return null; }
  }
  globalThis.document = { createElement: t => new MiniEl(t) };
  try {
    const mount = new MiniEl('div');
    let phase = 'level_announce';
    const dispose = mountMatchView(mount, {
      getRound: async () => ({
        phase,
        version: 2,
        level: 1,
        language: 'en',
        word_count: 5,
        completed_words: 1,
        screen_count: 5,
        slide: 0,
        server_time: '2026-01-01T00:00:10Z',
        fragment: Array.from({ length: 9 }, () => Array(5).fill(false)),
        players: [{ username: 'the_only_one', score: -1, is_you: true, is_host: true }],
        queue: [],
        activity: [{
          id: 42,
          event_type: 'wrong_answer',
          actor_username: 'the_only_one',
          message: "the_only_one's answer is incorrect.",
          detail: '30-second cooldown',
          created_at: '2026-01-01T00:00:08Z'
        }]
      })
    }, 'm-l1', { schedule: () => 1, cancel: () => {} });

    await new Promise(r => setImmediate(r));
    assert.match(mount.textContent, /LEVEL 1/);
    assert.match(mount.textContent, /1 CHARACTER PUZZLE/);

    phase = 'playing';
    dispose();
    const mountPlay = new MiniEl('div');
    const dispose2 = mountMatchView(mountPlay, {
      getRound: async () => ({
        phase: 'playing',
        version: 3,
        level: 1,
        language: 'en',
        word_count: 5,
        completed_words: 1,
        screen_count: 5,
        slide: 0,
        server_time: '2026-01-01T00:00:10Z',
        fragment: Array.from({ length: 9 }, () => Array(5).fill(false)),
        players: [{ username: 'the_only_one', score: -1, is_you: true, is_host: true }],
        queue: [],
        activity: [{
          id: 42,
          event_type: 'wrong_answer',
          actor_username: 'the_only_one',
          message: "the_only_one's answer is incorrect.",
          detail: '30-second cooldown',
          created_at: '2026-01-01T00:00:08Z'
        }]
      })
    }, 'm-l1b', { schedule: () => 1, cancel: () => {} });

    await new Promise(r => setImmediate(r));
    assert.ok(mountPlay.children[0].children[1].innerHTML.includes('puzzle-frame-l1'));
    assert.match(mountPlay.textContent, /the_only_one(&#39;|')s answer is incorrect\./);
    dispose2();
  } finally {
    globalThis.document = prevDoc;
  }
});
