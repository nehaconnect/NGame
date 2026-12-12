import { icon } from '../../icons.js';
import { esc } from '../../escape.js';
import { insertAtCursor, backspaceAtCursor } from '../multilingual-input.js';
import { recognizeHandwriting, renderStrokesToCanvas } from './recognizer.js';

const LANG_BADGE = {
  en: 'English',
  es: 'Español',
  hi: 'हिन्दी · Hindi',
  ko: '한국어 · Korean'
};

/**
 * Reusable platform-level GlideWrite handwriting input widget.
 * Supports multi-stroke freehand drawing via mouse/touch/stylus, Undo/Redo/Eraser/Clear,
 * modular client-side recognition, alternative suggestions, and safe answer-input transfer.
 */
export function mountGlideWriteBoard(hostEl, {
  language = 'en',
  inputEl = null,
  onSwitchKeyboard = () => {},
  onUseText = null
} = {}) {
  let activeLang = language;
  let strokes = [];
  let undoStack = [];
  let redoStack = [];
  let activeStroke = null;
  let eraserMode = false;
  let expanded = false;
  let autoTimer = null;
  let recognizing = false;
  let result = { suggestions: [], bestText: '', confidence: 0, lowConfidence: false, latencyMs: 0 };
  let disposed = false;

  hostEl.innerHTML = `
    <div class="gw-shell panel panel-cyan" id="glidewrite-board" role="region" aria-label="GlideWrite handwriting board">
      <div class="gw-topbar">
        <div class="gw-title">
          ${icon('pen')}
          <strong>GlideWrite</strong>
          <span class="tag tag-cyan" id="gw-lang-badge">${esc(LANG_BADGE[activeLang] || 'English')}</span>
        </div>
        <div class="gw-top-actions">
          <button type="button" class="btn btn-ghost btn-sm" id="gw-expand-btn" aria-pressed="false" title="Toggle expanded writing canvas">${icon('expand')} <span class="gw-btn-lbl">Expand</span></button>
          <button type="button" class="btn btn-ghost btn-sm" id="gw-switch-kbd-btn" title="Switch to standard keyboard">${icon('keyboard')} <span class="gw-btn-lbl">Switch Keyboard</span></button>
        </div>
      </div>

      <div class="gw-canvas-wrap" id="gw-canvas-wrap">
        <canvas id="gw-canvas" class="gw-canvas" aria-label="Freehand writing surface. Draw characters or words naturally."></canvas>
      </div>

      <div class="gw-toolbar" role="toolbar" aria-label="Handwriting controls">
        <button type="button" class="btn btn-ghost btn-sm" id="gw-undo-btn" title="Undo last stroke" disabled>${icon('undo')} Undo</button>
        <button type="button" class="btn btn-ghost btn-sm" id="gw-redo-btn" title="Redo stroke" disabled>${icon('redo')} Redo</button>
        <button type="button" class="btn btn-ghost btn-sm" id="gw-eraser-btn" aria-pressed="false" title="Erase strokes by dragging">${icon('eraser')} Eraser</button>
        <button type="button" class="btn btn-ghost btn-sm" id="gw-clear-btn" title="Clear writing board">${icon('trash')} Clear</button>
        <button type="button" class="btn btn-ghost btn-sm" id="gw-space-btn" title="Insert space in answer">Space</button>
        <button type="button" class="btn btn-ghost btn-sm" id="gw-bksp-btn" title="Backspace in answer">⌫</button>
        <button type="button" class="btn btn-purple btn-sm" id="gw-recognize-btn" title="Recognize handwriting now">${icon('sparkle')} Recognize</button>
        <button type="button" class="btn btn-cyan btn-sm" id="gw-use-btn" title="Use recognized text in answer field" disabled>${icon('check')} Use Text</button>
      </div>

      <div class="gw-suggest-section">
        <div class="gw-suggest-head">
          <span class="small muted" id="gw-suggest-status">Draw characters naturally above. Auto-recognizes after a brief pause.</span>
        </div>
        <div class="gw-suggestions" id="gw-suggestions" aria-live="polite"></div>
      </div>
    </div>
  `;

  const canvas = hostEl.querySelector('#gw-canvas');
  const wrap = hostEl.querySelector('#gw-canvas-wrap');
  const langBadge = hostEl.querySelector('#gw-lang-badge');
  const undoBtn = hostEl.querySelector('#gw-undo-btn');
  const redoBtn = hostEl.querySelector('#gw-redo-btn');
  const eraserBtn = hostEl.querySelector('#gw-eraser-btn');
  const clearBtn = hostEl.querySelector('#gw-clear-btn');
  const spaceBtn = hostEl.querySelector('#gw-space-btn');
  const bkspBtn = hostEl.querySelector('#gw-bksp-btn');
  const recBtn = hostEl.querySelector('#gw-recognize-btn');
  const useBtn = hostEl.querySelector('#gw-use-btn');
  const expandBtn = hostEl.querySelector('#gw-expand-btn');
  const switchBtn = hostEl.querySelector('#gw-switch-kbd-btn');
  const suggestEl = hostEl.querySelector('#gw-suggestions');
  const statusEl = hostEl.querySelector('#gw-suggest-status');

  function syncCanvasSize() {
    if (!canvas || !wrap) return;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const w = Math.max(240, wrap.clientWidth || 320);
    const h = expanded ? 240 : 152;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    redraw();
  }

  function redraw() {
    const drawList = activeStroke && !eraserMode ? [...strokes, activeStroke] : strokes;
    renderStrokesToCanvas(canvas, drawList);
  }

  function snapshotUndo() {
    undoStack.push(strokes.map(s => s.map(p => ({ ...p }))));
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
    syncButtons();
  }

  function syncButtons() {
    undoBtn.disabled = undoStack.length === 0;
    redoBtn.disabled = redoStack.length === 0;
    useBtn.disabled = !result.bestText;
    eraserBtn.classList.toggle('is-active', eraserMode);
    eraserBtn.setAttribute('aria-pressed', String(eraserMode));
    expandBtn.setAttribute('aria-pressed', String(expanded));
  }

  function renderSuggestions() {
    if (!result.suggestions.length) {
      suggestEl.innerHTML = '';
      if (!recognizing && strokes.length === 0) {
        statusEl.textContent = 'Draw characters naturally above. Auto-recognizes after a brief pause.';
      }
      syncButtons();
      return;
    }

    if (result.lowConfidence) {
      statusEl.innerHTML = `<span style="color:var(--warning);">Low handwriting confidence (${Math.round(result.confidence * 100)}%) — tap an alternative, rewrite clearly, or switch to Keyboard.</span>`;
    } else {
      statusEl.textContent = `Recognition suggestions (${result.latencyMs}ms · ${Math.round(result.confidence * 100)}% match) — tap to insert into answer:`;
    }

    suggestEl.innerHTML = result.suggestions.map((cand, i) => `
      <button type="button" class="gw-chip ${i === 0 ? 'primary' : ''}" data-gw-pick="${esc(cand.text)}">
        <span>${esc(cand.text)}</span>
        <span class="small muted">${Math.round(cand.confidence * 100)}%</span>
      </button>
    `).join('');

    suggestEl.querySelectorAll('[data-gw-pick]').forEach(btn => {
      btn.addEventListener('click', () => applyTextToAnswer(btn.dataset.gwPick));
    });
    syncButtons();
  }

  function applyTextToAnswer(text) {
    if (!text) return;
    if (typeof onUseText === 'function') {
      onUseText(text);
    } else if (inputEl) {
      inputEl.value = text;
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      inputEl.focus({ preventScroll: true });
    }
  }

  async function runRecognition() {
    if (disposed) return;
    if (!strokes.length) {
      result = { suggestions: [], bestText: '', confidence: 0, lowConfidence: false, latencyMs: 0 };
      renderSuggestions();
      return;
    }
    recognizing = true;
    statusEl.textContent = 'Recognizing handwriting…';
    try {
      const out = await recognizeHandwriting(strokes, activeLang);
      if (disposed) return;
      result = out;
      if (!out.suggestions.length) {
        statusEl.textContent = 'No match detected. Try writing slightly larger or switch to Standard Keyboard.';
      }
    } catch {
      if (!disposed) statusEl.textContent = 'Handwriting engine unavailable; switch to Standard Keyboard.';
    } finally {
      recognizing = false;
      if (!disposed) renderSuggestions();
    }
  }

  function scheduleAutoRecognize() {
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      if (!disposed && strokes.length) runRecognition();
    }, 650);
  }

  function canvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
      t: Date.now()
    };
  }

  function eraseNearPoint(pt) {
    const radius = 14;
    const remaining = strokes.filter(st => !st.some(p => Math.hypot(p.x - pt.x, p.y - pt.y) <= radius));
    if (remaining.length !== strokes.length) {
      snapshotUndo();
      strokes = remaining;
      redraw();
      scheduleAutoRecognize();
    }
  }

  canvas.addEventListener('pointerdown', e => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (autoTimer) clearTimeout(autoTimer);
    const pt = canvasCoords(e);
    if (eraserMode) {
      eraseNearPoint(pt);
      activeStroke = [pt];
      return;
    }
    activeStroke = [pt];
    redraw();
  });

  canvas.addEventListener('pointermove', e => {
    if (!activeStroke) return;
    e.preventDefault();
    const pt = canvasCoords(e);
    if (eraserMode) {
      eraseNearPoint(pt);
      return;
    }
    const last = activeStroke[activeStroke.length - 1];
    if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 2) {
      activeStroke.push(pt);
      redraw();
    }
  });

  function finishStroke(e) {
    if (!activeStroke) return;
    if (eraserMode) {
      activeStroke = null;
      return;
    }
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    snapshotUndo();
    strokes.push(activeStroke);
    activeStroke = null;
    redraw();
    scheduleAutoRecognize();
  }

  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);

  undoBtn.addEventListener('click', () => {
    if (!undoStack.length) return;
    redoStack.push(strokes.map(s => s.map(p => ({ ...p }))));
    strokes = undoStack.pop();
    redraw();
    syncButtons();
    if (strokes.length) runRecognition();
    else {
      result = { suggestions: [], bestText: '', confidence: 0, lowConfidence: false, latencyMs: 0 };
      renderSuggestions();
    }
  });

  redoBtn.addEventListener('click', () => {
    if (!redoStack.length) return;
    undoStack.push(strokes.map(s => s.map(p => ({ ...p }))));
    strokes = redoStack.pop();
    redraw();
    syncButtons();
    runRecognition();
  });

  eraserBtn.addEventListener('click', () => {
    eraserMode = !eraserMode;
    syncButtons();
  });

  clearBtn.addEventListener('click', () => {
    if (strokes.length) snapshotUndo();
    strokes = [];
    result = { suggestions: [], bestText: '', confidence: 0, lowConfidence: false, latencyMs: 0 };
    redraw();
    renderSuggestions();
  });

  spaceBtn.addEventListener('click', () => { if (inputEl) insertAtCursor(inputEl, ' '); });
  bkspBtn.addEventListener('click', () => { if (inputEl) backspaceAtCursor(inputEl); });
  recBtn.addEventListener('click', () => runRecognition());
  useBtn.addEventListener('click', () => applyTextToAnswer(result.bestText));
  expandBtn.addEventListener('click', () => {
    expanded = !expanded;
    syncCanvasSize();
    syncButtons();
  });
  switchBtn.addEventListener('click', () => onSwitchKeyboard());

  const onResize = () => syncCanvasSize();
  window.addEventListener('resize', onResize);
  requestAnimationFrame(syncCanvasSize);

  return {
    setLanguage(nextLang) {
      if (nextLang !== activeLang) {
        activeLang = nextLang;
        if (langBadge) langBadge.textContent = LANG_BADGE[activeLang] || 'English';
        if (strokes.length) runRecognition();
      }
    },
    setInputTarget(nextInputEl) {
      inputEl = nextInputEl;
    },
    destroy() {
      disposed = true;
      if (autoTimer) clearTimeout(autoTimer);
      window.removeEventListener('resize', onResize);
    }
  };
}
