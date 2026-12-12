import { createEmptyBoard, decodeBoardStrings, encodeBoardStrings } from './engine.js';

const CELL = 56;
const PAD = 28;

function cloneBoard(b) {
  return {
    h: b.h.map((row) => [...row]),
    v: b.v.map((row) => [...row])
  };
}

function escapeAttr(val) {
  return String(val ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Interactive warm-white Slitherlink puzzle board with:
 * - Click / tap edge toggling
 * - Continuous drag / glide between neighboring dots (strictly orthogonal, never diagonal)
 * - Right-click desktop X-mark toggle
 * - Draw Line, X Mark, Eraser modes
 * - Full Undo / Redo history + Reset confirmation support
 * - Zoom In / Zoom Out / Fit / Expand + Two-finger touch pinch safety
 * - Keyboard cursor navigation + screen-reader live-region announcements
 * - Revealed hint edge highlighting + optional post-match solution overlay
 */
export function createFenceBoard(container, options = {}) {
  const rows = Number(options.rows || 5);
  const cols = Number(options.cols || 5);
  const clues = options.clues || [];
  const readOnly = Boolean(options.readOnly);
  const showTools = options.showTools !== false;
  const compact = Boolean(options.compact);

  let board = options.initialBoard
    ? decodeBoardStrings(rows, cols, options.initialBoard.board_h, options.initialBoard.board_v)
    : createEmptyBoard(rows, cols, '0');
  let mode = options.initialMode || 'line'; // 'line' | 'x' | 'eraser'
  let zoom = options.initialZoom || 1;
  let expanded = false;
  let hintHighlights = Array.isArray(options.hints) ? [...options.hints] : [];
  let solutionOverlay = options.solutionOverlay || null; // { h, v } after match ends

  const undoStack = [];
  const redoStack = [];
  let cursor = { kind: 'h', r: 0, c: 0 };
  let keyboardActive = false;
  let hoverEdge = null; // { kind, r, c } | null
  let diffOverlay = options.diffOverlay || null; // { showDiff, diffH, diffV }
  let lastAnnouncement = '';

  const vbW = cols * CELL + PAD * 2;
  const vbH = rows * CELL + PAD * 2;

  container.innerHTML = `
    <div class="fence-board-shell ${compact ? 'fence-board-compact' : ''}">
      ${showTools ? `
        <div class="fence-board-zoombar">
          <span class="fence-zoom-dims">${rows} &times; ${cols} grid</span>
          <div class="fence-zoom-actions">
            <button type="button" class="btn-chip" data-action="zoom-out" title="Zoom out" aria-label="Zoom out">&minus;</button>
            <button type="button" class="btn-chip" data-action="zoom-fit" title="Fit board to view">Fit</button>
            <button type="button" class="btn-chip" data-action="zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
            <button type="button" class="btn-chip" data-action="expand" title="Expand board">${compact ? 'Expand' : 'Expand'}</button>
          </div>
        </div>
      ` : ''}
      <div class="fence-viewport" data-role="viewport">
        <div class="fence-surface" data-role="surface">
          <svg class="fence-svg" data-role="svg" viewBox="0 0 ${vbW} ${vbH}"
               tabindex="${readOnly ? '-1' : '0'}"
               role="${readOnly ? 'img' : 'application'}"
               aria-label="Building a Fence ${rows} by ${cols} puzzle board"
               xmlns="http://www.w3.org/2000/svg"></svg>
        </div>
      </div>
      ${showTools ? `
        <div class="fence-tools-grid" role="toolbar" aria-label="Fence drawing tools">
          <button type="button" class="fence-tool-btn ${mode === 'line' ? 'active' : ''}" data-mode="line" aria-pressed="${mode === 'line'}">
            <span class="fence-tool-glyph">&mdash;</span> Draw line
          </button>
          <button type="button" class="fence-tool-btn ${mode === 'x' ? 'active' : ''}" data-mode="x" aria-pressed="${mode === 'x'}">
            <span class="fence-tool-glyph">&times;</span> X mark
          </button>
          <button type="button" class="fence-tool-btn ${mode === 'eraser' ? 'active' : ''}" data-mode="eraser" aria-pressed="${mode === 'eraser'}">
            <span class="fence-tool-glyph">&#9003;</span> Eraser
          </button>
          <button type="button" class="fence-tool-btn" data-action="undo" disabled>
            <span class="fence-tool-glyph">&#8617;</span> Undo
          </button>
          <button type="button" class="fence-tool-btn" data-action="redo" disabled>
            <span class="fence-tool-glyph">&#8618;</span> Redo
          </button>
          <button type="button" class="fence-tool-btn" data-action="reset">
            <span class="fence-tool-glyph">&#8634;</span> Reset
          </button>
        </div>
        <p class="fence-board-tip">Tap an edge or glide between neighboring dots. Right-click toggles X marks. Arrows + Space for keyboard.</p>
      ` : ''}
      <div class="sr-only" aria-live="polite" data-role="live"></div>
    </div>
  `;

  const shellEl = container.querySelector('.fence-board-shell');
  const viewportEl = container.querySelector('[data-role="viewport"]');
  const surfaceEl = container.querySelector('[data-role="surface"]');
  const svgEl = container.querySelector('[data-role="svg"]');
  const liveEl = container.querySelector('[data-role="live"]');

  function notifyChange(fromUser = true) {
    updateToolButtons();
    if (fromUser && typeof options.onChange === 'function') {
      options.onChange(encodeBoardStrings(rows, cols, board));
    }
  }

  function updateToolButtons() {
    if (!showTools) return;
    shellEl.querySelectorAll('[data-mode]').forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const undoBtn = shellEl.querySelector('[data-action="undo"]');
    const redoBtn = shellEl.querySelector('[data-action="redo"]');
    if (undoBtn) undoBtn.disabled = readOnly || undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = readOnly || redoStack.length === 0;
    const expBtn = shellEl.querySelector('[data-action="expand"]');
    if (expBtn) expBtn.textContent = expanded ? 'Exit Full' : 'Expand';
  }

  function announceCursor() {
    if (!liveEl) return;
    const val = cursor.kind === 'h' ? board.h[cursor.r][cursor.c] : board.v[cursor.r][cursor.c];
    const stateLabel = val === '1' ? 'fence line' : val === 'x' ? 'X mark' : 'empty';
    const msg = `${cursor.kind === 'h' ? 'Horizontal' : 'Vertical'} edge row ${cursor.r + 1} col ${cursor.c + 1}, ${stateLabel}`;
    if (msg !== lastAnnouncement) {
      lastAnnouncement = msg;
      liveEl.textContent = msg;
    }
  }

  function applyZoom() {
    const basePx = cols >= 10 ? 44 : cols >= 7 ? 52 : 60;
    const widthPx = Math.round((cols * basePx + PAD * 1.4) * zoom);
    svgEl.style.width = `${widthPx}px`;
    svgEl.style.maxWidth = zoom <= 1 ? '100%' : 'none';
  }

  function render() {
    applyZoom();
    const parts = [];

    // Highlight map for active hints (supports either `.kind` or `.type`)
    const hintMap = new Map();
    for (const hItem of hintHighlights) {
      const k = hItem.kind || hItem.type;
      if (k === 'h' || k === 'v') {
        hintMap.set(`${k}:${hItem.r}:${hItem.c}`, hItem);
      }
    }

    // 1. Subtle cell fills + numbers
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const x = PAD + c * CELL;
        const y = PAD + r * CELL;
        const clue = clues?.[r]?.[c];
        if (clue !== null && clue !== undefined) {
          const adjCount =
            (board.h[r][c] === '1' ? 1 : 0) +
            (board.h[r + 1][c] === '1' ? 1 : 0) +
            (board.v[r][c] === '1' ? 1 : 0) +
            (board.v[r][c + 1] === '1' ? 1 : 0);
          const over = adjCount > clue;
          const satisfied = adjCount === clue && adjCount > 0;
          parts.push(
            `<text x="${x + CELL / 2}" y="${y + CELL / 2 + 1}" class="fence-clue ${over ? 'fence-clue-over' : satisfied ? 'fence-clue-ok' : ''}" text-anchor="middle" dominant-baseline="central">${escapeAttr(clue)}</text>`
          );
        }
      }
    }

    function renderHintMark(hint, x1, y1, x2, y2, mx, my) {
      const cat = hint.hintCategory || ((hint.should_be_line || hint.shouldBeLine) ? 'draw_line' : 'no_line');
      if (cat === 'fix_mistake') {
        parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1 === y2 ? y1 : y2}" class="fence-hint-pill hint-fix-pill" />`);
        parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="fence-hint-edge hint-fix-mistake" />`);
        parts.push(`<circle cx="${mx}" cy="${my}" r="11" class="fence-hint-fix-ring" />`);
      } else if (hint.should_be_line || hint.shouldBeLine || cat === 'draw_line') {
        parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="fence-hint-pill hint-draw-pill" />`);
        parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="fence-hint-edge hint-draw-line" />`);
      } else {
        parts.push(`<circle cx="${mx}" cy="${my}" r="11.5" class="fence-hint-no-halo" />`);
        parts.push(`<path d="M${mx - 6.5},${my - 6.5} L${mx + 6.5},${my + 6.5} M${mx + 6.5},${my - 6.5} L${mx - 6.5},${my + 6.5}" class="fence-hint-no-x" />`);
      }
    }

    // 2. Guide edges + hint highlights + diff/solution overlays + player lines + X marks
    // Horizontal edges
    for (let r = 0; r <= rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const x1 = PAD + c * CELL;
        const y1 = PAD + r * CELL;
        const x2 = x1 + CELL;
        const mx = (x1 + x2) / 2;
        const my = y1;
        const val = board.h[r][c];
        const hint = hintMap.get(`h:${r}:${c}`);
        const isSol = solutionOverlay && solutionOverlay.h?.[r]?.[c] === '1';
        const diffState = diffOverlay?.showDiff ? diffOverlay.diffH?.[r]?.[c] : null;
        const isFocused = !readOnly && keyboardActive && document.activeElement === svgEl && cursor.kind === 'h' && cursor.r === r && cursor.c === c;

        parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1}" class="fence-guide-edge" />`);

        if (hint) {
          renderHintMark(hint, x1, y1, x2, y1, mx, my);
        }
        if (diffState === 'missing' && val !== '1') {
          parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1}" class="fence-diff-missing" />`);
        } else if (isSol && val !== '1' && !diffState) {
          parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1}" class="fence-solution-ghost" />`);
        }
        if (val === '1') {
          const lineCls = diffState === 'correct' ? 'fence-line diff-correct'
            : diffState === 'extra' ? 'fence-line diff-extra'
            : 'fence-line';
          parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1}" class="${lineCls}" />`);
        } else if (val === 'x') {
          if (diffState === 'wrong_x') {
            parts.push(`<circle cx="${mx}" cy="${my}" r="11" class="fence-diff-wrong-x-halo" />`);
          }
          parts.push(`<path d="M${mx - 6},${my - 6} L${mx + 6},${my + 6} M${mx + 6},${my - 6} L${mx - 6},${my + 6}" class="fence-x-mark ${diffState === 'wrong_x' ? 'diff-wrong-x' : ''}" />`);
        }
        if (isFocused) {
          parts.push(`<rect x="${x1 + 8}" y="${y1 - 6}" width="${CELL - 16}" height="12" rx="4" class="fence-kb-cursor" />`);
        }
      }
    }

    // Vertical edges
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c <= cols; c += 1) {
        const x1 = PAD + c * CELL;
        const y1 = PAD + r * CELL;
        const y2 = y1 + CELL;
        const mx = x1;
        const my = (y1 + y2) / 2;
        const val = board.v[r][c];
        const hint = hintMap.get(`v:${r}:${c}`);
        const isSol = solutionOverlay && solutionOverlay.v?.[r]?.[c] === '1';
        const diffState = diffOverlay?.showDiff ? diffOverlay.diffV?.[r]?.[c] : null;
        const isFocused = !readOnly && keyboardActive && document.activeElement === svgEl && cursor.kind === 'v' && cursor.r === r && cursor.c === c;

        parts.push(`<line x1="${x1}" y1="${y1}" x2="${x1}" y2="${y2}" class="fence-guide-edge" />`);

        if (hint) {
          renderHintMark(hint, x1, y1, x1, y2, mx, my);
        }
        if (diffState === 'missing' && val !== '1') {
          parts.push(`<line x1="${x1}" y1="${y1}" x2="${x1}" y2="${y2}" class="fence-diff-missing" />`);
        } else if (isSol && val !== '1' && !diffState) {
          parts.push(`<line x1="${x1}" y1="${y1}" x2="${x1}" y2="${y2}" class="fence-solution-ghost" />`);
        }
        if (val === '1') {
          const lineCls = diffState === 'correct' ? 'fence-line diff-correct'
            : diffState === 'extra' ? 'fence-line diff-extra'
            : 'fence-line';
          parts.push(`<line x1="${x1}" y1="${y1}" x2="${x1}" y2="${y2}" class="${lineCls}" />`);
        } else if (val === 'x') {
          if (diffState === 'wrong_x') {
            parts.push(`<circle cx="${mx}" cy="${my}" r="11" class="fence-diff-wrong-x-halo" />`);
          }
          parts.push(`<path d="M${mx - 6},${my - 6} L${mx + 6},${my + 6} M${mx + 6},${my - 6} L${mx - 6},${my + 6}" class="fence-x-mark ${diffState === 'wrong_x' ? 'diff-wrong-x' : ''}" />`);
        }
        if (isFocused) {
          parts.push(`<rect x="${x1 - 6}" y="${y1 + 8}" width="12" height="${CELL - 16}" rx="4" class="fence-kb-cursor" />`);
        }
      }
    }

    // 3. Dedicated top hover layer + Corner dots
    svgEl.innerHTML = `<g data-layer="main">${parts.join('')}</g><g data-layer="hover"></g><g data-layer="dots">${(() => {
      const dots = [];
      for (let r = 0; r <= rows; r += 1) {
        for (let c = 0; c <= cols; c += 1) {
          const cx = PAD + c * CELL;
          const cy = PAD + r * CELL;
          dots.push(`<circle cx="${cx}" cy="${cy}" r="${cols >= 10 ? 4.2 : 4.8}" class="fence-dot" />`);
        }
      }
      return dots.join('');
    })()}</g>`;
    renderHoverLayer();
    updateToolButtons();
  }

  function renderHoverLayer() {
    const hoverLayer = svgEl.querySelector('[data-layer="hover"]');
    if (!hoverLayer) return;
    if (readOnly || !hoverEdge) {
      hoverLayer.innerHTML = '';
      return;
    }
    const { kind, r, c } = hoverEdge;
    const isH = kind === 'h';
    const x1 = PAD + c * CELL;
    const y1 = PAD + r * CELL;
    const x2 = isH ? x1 + CELL : x1;
    const y2 = isH ? y1 : y1 + CELL;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const currentVal = getEdgeVal(kind, r, c);

    if (mode === 'x') {
      hoverLayer.innerHTML = `
        <circle cx="${mx}" cy="${my}" r="11" class="fence-hover-x-halo" />
        <path d="M${mx - 6},${my - 6} L${mx + 6},${my + 6} M${mx + 6},${my - 6} L${mx - 6},${my + 6}" class="fence-hover-x-preview" />
      `;
      return;
    }

    if (mode === 'eraser') {
      const hasMark = currentVal !== '0';
      const pill = isH
        ? `<rect x="${x1 + 7}" y="${y1 - 6.5}" width="${CELL - 14}" height="13" rx="6.5" class="fence-hover-pill ${hasMark ? 'is-eraser-target' : 'is-eraser-empty'}" />`
        : `<rect x="${x1 - 6.5}" y="${y1 + 7}" width="13" height="${CELL - 14}" rx="6.5" class="fence-hover-pill ${hasMark ? 'is-eraser-target' : 'is-eraser-empty'}" />`;
      hoverLayer.innerHTML = pill;
      return;
    }

    // Default Draw Line hover pill (cyan glow matching design spec)
    hoverLayer.innerHTML = isH
      ? `<rect x="${x1 + 7}" y="${y1 - 6}" width="${CELL - 14}" height="12" rx="6" class="fence-hover-pill is-line-preview" />`
      : `<rect x="${x1 - 6}" y="${y1 + 7}" width="12" height="${CELL - 14}" rx="6" class="fence-hover-pill is-line-preview" />`;
  }

  function setHoverEdge(nextEdge) {
    const same =
      (!hoverEdge && !nextEdge) ||
      (hoverEdge && nextEdge && hoverEdge.kind === nextEdge.kind && hoverEdge.r === nextEdge.r && hoverEdge.c === nextEdge.c);
    if (same) return;
    hoverEdge = nextEdge;
    renderHoverLayer();
  }

  function getEdgeVal(kind, r, c) {
    return kind === 'h' ? board.h[r][c] : board.v[r][c];
  }

  function setEdgeVal(kind, r, c, val) {
    if (kind === 'h') board.h[r][c] = val;
    else board.v[r][c] = val;
  }

  function pushSnapshot() {
    undoStack.push(cloneBoard(board));
    if (undoStack.length > 150) undoStack.shift();
    redoStack.length = 0;
  }

  function applyToggle(kind, r, c, forcedTool = null) {
    if (readOnly) return;
    const tool = forcedTool || mode;
    const cur = getEdgeVal(kind, r, c);
    let next = cur;
    if (tool === 'line') next = cur === '1' ? '0' : '1';
    else if (tool === 'x') next = cur === 'x' ? '0' : 'x';
    else next = '0';

    if (next === cur) return;
    pushSnapshot();
    setEdgeVal(kind, r, c, next);
    render();
    notifyChange(true);
  }

  // Convert client pointer event -> SVG coordinate system
  function clientToSvg(evt) {
    const rect = svgEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: ((evt.clientX - rect.left) / rect.width) * vbW,
      y: ((evt.clientY - rect.top) / rect.height) * vbH
    };
  }

  function findNearestEdge(pt) {
    let best = null;
    let bestDist = Infinity;

    for (let r = 0; r <= rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const mx = PAD + c * CELL + CELL / 2;
        const my = PAD + r * CELL;
        const dx = Math.abs(pt.x - mx);
        const dy = Math.abs(pt.y - my);
        if (dx <= CELL * 0.44 && dy <= CELL * 0.34) {
          const dist = Math.hypot(pt.x - mx, (pt.y - my) * 1.4);
          if (dist < bestDist) {
            bestDist = dist;
            best = { kind: 'h', r, c };
          }
        }
      }
    }

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c <= cols; c += 1) {
        const mx = PAD + c * CELL;
        const my = PAD + r * CELL + CELL / 2;
        const dx = Math.abs(pt.x - mx);
        const dy = Math.abs(pt.y - my);
        if (dy <= CELL * 0.44 && dx <= CELL * 0.34) {
          const dist = Math.hypot((pt.x - mx) * 1.4, pt.y - my);
          if (dist < bestDist) {
            bestDist = dist;
            best = { kind: 'v', r, c };
          }
        }
      }
    }

    return best;
  }

  function findNearestDot(pt) {
    const dc = Math.round((pt.x - PAD) / CELL);
    const dr = Math.round((pt.y - PAD) / CELL);
    if (dr < 0 || dr > rows || dc < 0 || dc > cols) return null;
    const dx = pt.x - (PAD + dc * CELL);
    const dy = pt.y - (PAD + dr * CELL);
    if (Math.hypot(dx, dy) <= CELL * 0.38) {
      return { r: dr, c: dc };
    }
    return null;
  }

  // Drag / Glide & Pinch-Zoom state
  const activePointers = new Map();
  let dragState = null;

  svgEl.addEventListener('contextmenu', (e) => {
    if (readOnly) return;
    e.preventDefault();
    const edge = findNearestEdge(clientToSvg(e));
    if (edge) applyToggle(edge.kind, edge.r, edge.c, 'x');
  });

  svgEl.addEventListener('pointerdown', (e) => {
    if (readOnly || e.button === 2) return;
    if (keyboardActive) {
      keyboardActive = false;
      render();
    }
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 2+ pointers => pinch gesture, abort edge drag so zooming never draws unintended lines
    if (activePointers.size > 1) {
      if (dragState?.dirty && dragState.snapshot) {
        board = dragState.snapshot;
        render();
      }
      setHoverEdge(null);
      dragState = { multiTouch: true, initialPinchDist: null, initialZoom: zoom };
      return;
    }

    const pt = clientToSvg(e);
    const dot = findNearestDot(pt);
    const edge = findNearestEdge(pt);

    if (e.pointerType !== 'mouse') {
      setHoverEdge(edge);
    }

    if (!dot && !edge) return;
    try { svgEl.setPointerCapture(e.pointerId); } catch {}

    const targetVal = mode === 'eraser' ? '0' : mode === 'x' ? 'x' : '1';
    // If clicking cleanly on an edge midpoint with same value, toggle it off unless dragging across dots
    let paintVal = targetVal;
    if (edge && !dot) {
      const cur = getEdgeVal(edge.kind, edge.r, edge.c);
      paintVal = cur === targetVal ? '0' : targetVal;
    }

    dragState = {
      pointerId: e.pointerId,
      paintVal,
      snapshot: cloneBoard(board),
      lastDot: dot,
      startEdge: edge && !dot ? edge : null,
      appliedInGesture: new Set(),
      glidedDotsCount: 0,
      dirty: false
    };

    if (dragState.startEdge) {
      const { kind, r, c } = dragState.startEdge;
      setEdgeVal(kind, r, c, paintVal);
      dragState.appliedInGesture.add(`${kind}:${r}:${c}`);
      dragState.dirty = true;
      render();
    }
  });

  svgEl.addEventListener('pointermove', (e) => {
    if (readOnly) return;
    if (keyboardActive) {
      keyboardActive = false;
      render();
    }

    const pt = clientToSvg(e);

    // Handle 2-finger touch pinch zoom cleanly
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size === 2 && dragState?.multiTouch) {
        const pts = [...activePointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (!dragState.initialPinchDist) {
          dragState.initialPinchDist = dist;
          dragState.initialZoom = zoom;
        } else if (dist > 10) {
          const nextZoom = Math.min(1.85, Math.max(0.7, dragState.initialZoom * (dist / dragState.initialPinchDist)));
          if (Math.abs(nextZoom - zoom) > 0.03) {
            zoom = nextZoom;
            applyZoom();
          }
        }
        return;
      }
    }

    // Real-time hover preview (when moving cursor without dragging, or during touch glide)
    if (!dragState || !activePointers.has(e.pointerId)) {
      setHoverEdge(findNearestEdge(pt));
      return;
    }

    if (dragState.multiTouch || dragState.pointerId !== e.pointerId) return;
    if (e.pointerType !== 'mouse') {
      setHoverEdge(findNearestEdge(pt));
    } else {
      setHoverEdge(null);
    }

    const dot = findNearestDot(pt);
    if (!dot) return;

    if (!dragState.lastDot) {
      dragState.lastDot = dot;
      return;
    }

    if (dot.r === dragState.lastDot.r && dot.c === dragState.lastDot.c) return;

    // Strictly orthogonal glide: never draw diagonal lines
    const dr = dot.r - dragState.lastDot.r;
    const dc = dot.c - dragState.lastDot.c;
    if (dr !== 0 && dc !== 0) {
      return;
    }

    // Step dot-by-dot orthogonally from lastDot to dot (prevents skipping edges at high speed)
    const stepR = Math.sign(dr);
    const stepC = Math.sign(dc);
    let curR = dragState.lastDot.r;
    let curC = dragState.lastDot.c;
    let changed = false;
    while (curR !== dot.r || curC !== dot.c) {
      const nr = curR + stepR;
      const nc = curC + stepC;
      const edgeKind = stepR === 0 ? 'h' : 'v';
      const edgeR = stepR === 0 ? curR : Math.min(curR, nr);
      const edgeC = stepR === 0 ? Math.min(curC, nc) : curC;
      const key = `${edgeKind}:${edgeR}:${edgeC}`;
      if (!dragState.appliedInGesture.has(key)) {
        setEdgeVal(edgeKind, edgeR, edgeC, dragState.paintVal);
        dragState.appliedInGesture.add(key);
        dragState.dirty = true;
        changed = true;
      }
      curR = nr;
      curC = nc;
      dragState.glidedDotsCount += 1;
    }
    dragState.lastDot = dot;
    if (changed) render();
  });

  function finishPointer(e) {
    activePointers.delete(e.pointerId);
    if (e.pointerType !== 'mouse') {
      setHoverEdge(null);
    }
    if (!dragState) return;
    if (dragState.multiTouch) {
      if (activePointers.size === 0) dragState = null;
      return;
    }
    if (dragState.pointerId !== e.pointerId) return;

    if (dragState.dirty) {
      undoStack.push(dragState.snapshot);
      if (undoStack.length > 150) undoStack.shift();
      redoStack.length = 0;
      notifyChange(true);
    }
    dragState = null;
  }

  svgEl.addEventListener('pointerup', finishPointer);
  svgEl.addEventListener('pointercancel', finishPointer);
  svgEl.addEventListener('pointerleave', () => {
    setHoverEdge(null);
  });

  // Full Keyboard Navigation (only visible when activated via keyboard, never on mouse click)
  svgEl.addEventListener('keyup', (e) => {
    if (!readOnly && e.key === 'Tab') {
      keyboardActive = true;
      render();
      announceCursor();
    }
  });
  svgEl.addEventListener('blur', () => {
    keyboardActive = false;
    setHoverEdge(null);
    render();
  });
  svgEl.addEventListener('keydown', (e) => {
    if (readOnly) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
      return;
    }
    if (e.ctrlKey && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      e.preventDefault();
      redo();
      return;
    }

    let handled = true;
    if (e.key === 'ArrowRight') {
      if (cursor.kind === 'h') {
        cursor = { kind: 'v', r: Math.min(rows - 1, cursor.r), c: Math.min(cols, cursor.c + 1) };
      } else {
        cursor = { kind: 'h', r: cursor.r, c: Math.min(cols - 1, cursor.c) };
      }
    } else if (e.key === 'ArrowLeft') {
      if (cursor.kind === 'h') {
        cursor = { kind: 'v', r: Math.min(rows - 1, cursor.r), c: cursor.c };
      } else {
        cursor = { kind: 'h', r: cursor.r, c: Math.max(0, cursor.c - 1) };
      }
    } else if (e.key === 'ArrowDown') {
      if (cursor.kind === 'h') cursor.r = Math.min(rows, cursor.r + 1);
      else cursor.r = Math.min(rows - 1, cursor.r + 1);
    } else if (e.key === 'ArrowUp') {
      if (cursor.kind === 'h') cursor.r = Math.max(0, cursor.r - 1);
      else cursor.r = Math.max(0, cursor.r - 1);
    } else if (e.key === ' ' || e.key === 'Enter') {
      applyToggle(cursor.kind, cursor.r, cursor.c);
    } else if (e.key.toLowerCase() === 'x') {
      applyToggle(cursor.kind, cursor.r, cursor.c, 'x');
    } else if (e.key.toLowerCase() === 'e' || e.key === 'Delete' || e.key === 'Backspace') {
      applyToggle(cursor.kind, cursor.r, cursor.c, 'eraser');
    } else {
      handled = false;
    }

    if (handled) {
      keyboardActive = true;
      e.preventDefault();
      render();
      announceCursor();
    }
  });

  function undo() {
    if (readOnly || undoStack.length === 0) return;
    redoStack.push(cloneBoard(board));
    board = undoStack.pop();
    render();
    notifyChange(true);
  }

  function redo() {
    if (readOnly || redoStack.length === 0) return;
    undoStack.push(cloneBoard(board));
    board = redoStack.pop();
    render();
    notifyChange(true);
  }

  function resetBoard() {
    if (readOnly) return;
    const confirmed = window.confirm('Reset your entire puzzle board? Your match timer and hints will continue unchanged.');
    if (!confirmed) return;
    pushSnapshot();
    board = createEmptyBoard(rows, cols, '0');
    render();
    notifyChange(true);
  }

  if (showTools) {
    shellEl.addEventListener('click', (e) => {
      const modeBtn = e.target.closest('[data-mode]');
      if (modeBtn) {
        mode = modeBtn.dataset.mode;
        updateToolButtons();
        return;
      }
      const actionBtn = e.target.closest('[data-action]');
      if (!actionBtn) return;
      const action = actionBtn.dataset.action;
      if (action === 'undo') undo();
      else if (action === 'redo') redo();
      else if (action === 'reset') resetBoard();
      else if (action === 'zoom-in') { zoom = Math.min(1.8, +(zoom + 0.15).toFixed(2)); applyZoom(); }
      else if (action === 'zoom-out') { zoom = Math.max(0.7, +(zoom - 0.15).toFixed(2)); applyZoom(); }
      else if (action === 'zoom-fit') { zoom = 1; applyZoom(); viewportEl.scrollLeft = 0; }
      else if (action === 'expand') {
        expanded = !expanded;
        shellEl.classList.toggle('fence-board-expanded', expanded);
        updateToolButtons();
      }
    });
  }

  render();

  return {
    getBoardState() {
      return encodeBoardStrings(rows, cols, board);
    },
    getArrays() {
      return cloneBoard(board);
    },
    setBoardStrings(board_h, board_v) {
      board = decodeBoardStrings(rows, cols, board_h, board_v);
      render();
      updateToolButtons();
    },
    setHints(nextHints) {
      hintHighlights = Array.isArray(nextHints) ? [...nextHints] : [];
      render();
    },
    setDiffOverlay(nextDiff) {
      diffOverlay = nextDiff || null;
      render();
    },
    focusEdge(kind, r, c) {
      const k = kind === 'v' ? 'v' : 'h';
      const svgX = PAD + c * CELL + (k === 'h' ? CELL / 2 : 0);
      const svgY = PAD + r * CELL + (k === 'v' ? CELL / 2 : 0);
      const rect = svgEl.getBoundingClientRect();
      if (viewportEl && rect.width && rect.height) {
        const targetX = (svgX / vbW) * rect.width - viewportEl.clientWidth / 2;
        const targetY = (svgY / vbH) * rect.height - viewportEl.clientHeight / 2;
        viewportEl.scrollTo({ left: Math.max(0, targetX), top: Math.max(0, targetY), behavior: 'smooth' });
      }
      shellEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
    setSolutionOverlay(solStrings) {
      solutionOverlay = solStrings
        ? decodeBoardStrings(rows, cols, solStrings.h, solStrings.v)
        : null;
      render();
    },
    clearBoard() {
      board = createEmptyBoard(rows, cols, '0');
      undoStack.length = 0;
      redoStack.length = 0;
      hintHighlights = [];
      render();
      updateToolButtons();
    },
    setHiddenPaused(paused) {
      shellEl.classList.toggle('fence-board-paused', Boolean(paused));
    }
  };
}
