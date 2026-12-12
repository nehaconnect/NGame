import test from 'node:test';
import assert from 'node:assert/strict';
import { createFenceBoard } from '../src/games/fence/board.js';

function makeMockSvgEnv() {
  globalThis.document = { activeElement: null };
  function createEl(role = '') {
    const listeners = {};
    const layers = { main: { innerHTML: '' }, hover: { innerHTML: '' }, dots: { innerHTML: '' } };
    const classes = new Set();
    return {
      dataset: {},
      style: {},
      textContent: '',
      _html: '',
      listeners,
      classList: {
        toggle(cls, on) {
          if (on === undefined) {
            if (classes.has(cls)) classes.delete(cls);
            else classes.add(cls);
          } else if (on) {
            classes.add(cls);
          } else {
            classes.delete(cls);
          }
        },
        contains(cls) { return classes.has(cls); }
      },
      setAttribute() {},
      addEventListener(name, fn) {
        if (!listeners[name]) listeners[name] = [];
        listeners[name].push(fn);
      },
      dispatch(name, evt = {}) {
        for (const fn of listeners[name] || []) fn(evt);
      },
      getBoundingClientRect() {
        // viewBox 336x336 mapped 1:1
        return { left: 0, top: 0, width: 336, height: 336 };
      },
      setPointerCapture() {},
      scrollIntoView() {},
      scrollTo() {},
      querySelector(sel) {
        if (sel === '[data-layer="hover"]') return layers.hover;
        return null;
      },
      querySelectorAll() { return []; },
      get innerHTML() { return this._html; },
      set innerHTML(val) {
        this._html = String(val ?? '');
        const m = this._html.match(/<g data-layer="hover">([\s\S]*?)<\/g>/);
        layers.hover.innerHTML = m ? m[1] : '';
      },
      _layers: layers
    };
  }

  const shellEl = createEl('shell');
  const viewportEl = createEl('viewport');
  const surfaceEl = createEl('surface');
  const svgEl = createEl('svg');
  const liveEl = createEl('live');

  const container = {
    _html: '',
    set innerHTML(val) { this._html = String(val ?? ''); },
    get innerHTML() { return this._html; },
    querySelector(sel) {
      if (sel === '.fence-board-shell') return shellEl;
      if (sel === '[data-role="viewport"]') return viewportEl;
      if (sel === '[data-role="surface"]') return surfaceEl;
      if (sel === '[data-role="svg"]') return svgEl;
      if (sel === '[data-role="live"]') return liveEl;
      return null;
    },
    querySelectorAll() { return []; }
  };

  return { container, shellEl, svgEl };
}

test('createFenceBoard starts with zero initial highlight, shows pointer hover, clears on pointerleave, and isolates keyboard focus', () => {
  const { container, svgEl } = makeMockSvgEnv();
  const clues = Array.from({ length: 5 }, () => Array(5).fill(null));
  const ctrl = createFenceBoard(container, { rows: 5, cols: 5, clues, showTools: false });

  // 1. Initial load: zero persistent cyan highlight, zero hover, zero hint
  assert.equal(svgEl.innerHTML.includes('fence-kb-cursor'), false);
  assert.equal(svgEl._layers.hover.innerHTML, '');
  assert.equal(svgEl.innerHTML.includes('fence-hint-'), false);

  // 2. Focus alone (simulating click focus without keyboard key) keeps kb-cursor hidden
  globalThis.document.activeElement = svgEl;
  svgEl.dispatch('pointerdown', { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 56, clientY: 28, preventDefault() {} });
  svgEl.dispatch('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 56, clientY: 28 });
  assert.equal(svgEl.innerHTML.includes('fence-kb-cursor'), false);

  // 3. Hover over top edge (h:0:0 midpoint x=56, y=28): shows cyan line hover preview
  svgEl.dispatch('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 56, clientY: 28 });
  assert.ok(svgEl._layers.hover.innerHTML.includes('fence-hover-pill is-line-preview'));

  // 4. Leaving the board clears hover highlight immediately
  svgEl.dispatch('pointerleave', {});
  assert.equal(svgEl._layers.hover.innerHTML, '');

  // 5. Keyboard navigation turns on keyboard focus ring, then pointermove clears it cleanly
  svgEl.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} });
  assert.ok(svgEl.innerHTML.includes('fence-kb-cursor'));
  svgEl.dispatch('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 112, clientY: 28 });
  assert.equal(svgEl.innerHTML.includes('fence-kb-cursor'), false);

  // 6. Distinct visual hint classes (Type A, B, C) and diff overlay render cleanly
  ctrl.setHints([{ kind: 'h', r: 0, c: 1, hintCategory: 'draw_line', should_be_line: true }]);
  assert.ok(svgEl.innerHTML.includes('hint-draw-line'));

  ctrl.setHints([{ kind: 'v', r: 1, c: 1, hintCategory: 'no_line', should_be_line: false }]);
  assert.ok(svgEl.innerHTML.includes('fence-hint-no-x'));

  ctrl.setHints([{ kind: 'h', r: 0, c: 0, hintCategory: 'fix_mistake', should_be_line: false }]);
  assert.ok(svgEl.innerHTML.includes('hint-fix-mistake'));

  ctrl.setDiffOverlay({
    showDiff: true,
    diffH: [['extra', 'missing', 'empty', 'empty', 'empty'], ...Array.from({ length: 5 }, () => Array(5).fill('empty'))],
    diffV: Array.from({ length: 5 }, () => Array(6).fill('empty'))
  });
  assert.ok(svgEl.innerHTML.includes('diff-extra'));
  assert.ok(svgEl.innerHTML.includes('fence-diff-missing'));
});
