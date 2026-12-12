/**
 * Pure geometric stroke normalization, character/akshara/Hangul segmentation,
 * and unified 28x28 square-centered raster feature extraction shared by
 * GlideWrite runtime recognition and script model generation.
 */

export const RASTER_SIZE = 28;
export const GRID_SIZE = 8; // 8x8 spatial density grid = 64 dims
export const DIR_BINS = 8;  // 8-bin gradient orientation histogram

/** Extract unified descriptor directly from a square-centered boolean 2D raster mask[row][col]. */
export function extractBitmapFeatures(mask, approxStrokes = 2) {
  const h = mask.length;
  const w = mask[0]?.length || 1;
  let minR = h, maxR = -1, minC = w, maxC = -1;
  for (let r = 0; r < h; r += 1) {
    for (let c = 0; c < w; c += 1) {
      if (mask[r][c]) {
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
    }
  }
  if (maxR < minR || maxC < minC) return null;

  const bw = Math.max(1, maxC - minC + 1);
  const bh = Math.max(1, maxR - minR + 1);
  // Corner-to-corner bounding alignment (with min width floor only for needle-thin 1D stems like sans 'I')
  const effW = Math.max(bw, bh * 0.24);
  const effH = Math.max(bh, bw * 0.24);
  const offC = (effW - bw) / 2;
  const offR = (effH - bh) / 2;
  const square = new Float32Array(RASTER_SIZE * RASTER_SIZE);

  for (let rr = 0; rr < RASTER_SIZE; rr += 1) {
    const srcR = Math.floor(((rr + 0.5) / RASTER_SIZE) * effH - offR) + minR;
    if (srcR < minR || srcR > maxR) continue;
    for (let cc = 0; cc < RASTER_SIZE; cc += 1) {
      const srcC = Math.floor(((cc + 0.5) / RASTER_SIZE) * effW - offC) + minC;
      if (srcC < minC || srcC > maxC) continue;
      if (mask[srcR]?.[srcC]) square[rr * RASTER_SIZE + cc] = 1.0;
    }
  }

  return computeRasterDescriptor(square, bw / Math.max(1, bh), approxStrokes);
}

/** Rasterize vector pointer strokes onto the exact same 28x28 square-centered grid and extract features. */
export function extractStrokeFeatures(strokes) {
  const clean = normalizeStrokes(strokes);
  if (!clean.length) return null;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const st of clean) {
    for (const p of st) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  const width = Math.max(4, maxX - minX);
  const height = Math.max(4, maxY - minY);
  const effW = Math.max(width, height * 0.24);
  const effH = Math.max(height, width * 0.24);
  const offX = (effW - width) / 2;
  const offY = (effH - height) / 2;

  const square = new Float32Array(RASTER_SIZE * RASTER_SIZE);
  const scaleX = (RASTER_SIZE - 2) / effW;
  const scaleY = (RASTER_SIZE - 2) / effH;

  for (const st of clean) {
    const pts = st.map(p => ({
      x: 1 + (p.x - minX + offX) * scaleX,
      y: 1 + (p.y - minY + offY) * scaleY
    }));
    for (let i = 0; i < pts.length; i += 1) {
      if (i === 0) paintBrush(square, pts[0].x, pts[0].y, 1.15);
      else drawSegment(square, pts[i - 1], pts[i], 1.15);
    }
  }

  const feat = computeRasterDescriptor(square, width / Math.max(1, height), clean.length);
  return {
    ...feat,
    box: { minX, minY, width, height, strokeCount: clean.length }
  };
}

function paintBrush(buf, cx, cy, radius) {
  const rCeil = Math.ceil(radius);
  const x0 = Math.max(0, Math.floor(cx - rCeil));
  const x1 = Math.min(RASTER_SIZE - 1, Math.ceil(cx + rCeil));
  const y0 = Math.max(0, Math.floor(cy - rCeil));
  const y1 = Math.min(RASTER_SIZE - 1, Math.ceil(cy + rCeil));
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= radius) {
        const w = 1.0 - (dist / (radius + 0.5)) * 0.35;
        const idx = y * RASTER_SIZE + x;
        if (w > buf[idx]) buf[idx] = w;
      }
    }
  }
}

function drawSegment(buf, a, b, radius) {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(dist * 2));
  for (let s = 0; s <= steps; s += 1) {
    const t = s / steps;
    paintBrush(buf, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, radius);
  }
}

function computeRasterDescriptor(square, aspectRatio, approxStrokes) {
  // Slight 3x3 smoothing so thin handwritten strokes align smoothly with font stems
  const smoothed = new Float32Array(RASTER_SIZE * RASTER_SIZE);
  for (let r = 0; r < RASTER_SIZE; r += 1) {
    for (let c = 0; c < RASTER_SIZE; c += 1) {
      let acc = 0;
      let wSum = 0;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= RASTER_SIZE || nc < 0 || nc >= RASTER_SIZE) continue;
          const k = (dr === 0 && dc === 0) ? 4 : (dr === 0 || dc === 0 ? 2 : 1);
          acc += square[nr * RASTER_SIZE + nc] * k;
          wSum += k;
        }
      }
      smoothed[r * RASTER_SIZE + c] = wSum ? acc / wSum : 0;
    }
  }

  // Downsample softly into 8x8 overlapping cells
  const density = new Float32Array(GRID_SIZE * GRID_SIZE);
  const cellSpan = RASTER_SIZE / GRID_SIZE;
  for (let r = 0; r < RASTER_SIZE; r += 1) {
    const gy = (r / RASTER_SIZE) * (GRID_SIZE - 1);
    const y0 = Math.floor(gy);
    const y1 = Math.min(GRID_SIZE - 1, y0 + 1);
    const fy = gy - y0;
    for (let c = 0; c < RASTER_SIZE; c += 1) {
      const val = smoothed[r * RASTER_SIZE + c];
      if (val <= 0) continue;
      const gx = (c / RASTER_SIZE) * (GRID_SIZE - 1);
      const x0 = Math.floor(gx);
      const x1 = Math.min(GRID_SIZE - 1, x0 + 1);
      const fx = gx - x0;
      density[y0 * GRID_SIZE + x0] += val * (1 - fx) * (1 - fy);
      density[y0 * GRID_SIZE + x1] += val * fx * (1 - fy);
      density[y1 * GRID_SIZE + x0] += val * (1 - fx) * fy;
      density[y1 * GRID_SIZE + x1] += val * fx * fy;
    }
  }
  void cellSpan;
  normalizeVecL2(density);

  // Sobel edge orientation histogram (gradient perpendicular to edge gives stroke tangent)
  const dirHist = new Float32Array(DIR_BINS);
  for (let r = 1; r < RASTER_SIZE - 1; r += 1) {
    for (let c = 1; c < RASTER_SIZE - 1; c += 1) {
      const gx =
        -smoothed[(r - 1) * RASTER_SIZE + (c - 1)] + smoothed[(r - 1) * RASTER_SIZE + (c + 1)]
        - 2 * smoothed[r * RASTER_SIZE + (c - 1)] + 2 * smoothed[r * RASTER_SIZE + (c + 1)]
        - smoothed[(r + 1) * RASTER_SIZE + (c - 1)] + smoothed[(r + 1) * RASTER_SIZE + (c + 1)];
      const gy =
        -smoothed[(r - 1) * RASTER_SIZE + (c - 1)] - 2 * smoothed[(r - 1) * RASTER_SIZE + c] - smoothed[(r - 1) * RASTER_SIZE + (c + 1)]
        + smoothed[(r + 1) * RASTER_SIZE + (c - 1)] + 2 * smoothed[(r + 1) * RASTER_SIZE + c] + smoothed[(r + 1) * RASTER_SIZE + (c + 1)];
      const mag = Math.hypot(gx, gy);
      if (mag < 0.08) continue;
      // Tangent angle perpendicular to gradient
      let angle = Math.atan2(gx, -gy);
      if (angle < 0) angle += Math.PI;
      const bin = Math.min(DIR_BINS - 1, Math.floor((angle / Math.PI) * DIR_BINS));
      dirHist[bin] += mag;
    }
  }
  let dirSum = 0;
  for (let i = 0; i < DIR_BINS; i += 1) dirSum += dirHist[i];
  if (dirSum > 0) for (let i = 0; i < DIR_BINS; i += 1) dirHist[i] /= dirSum;

  const clampedAspect = Math.max(0.2, Math.min(3.5, aspectRatio)) / 3.5;
  return {
    density: Array.from(density, n => Number(n.toFixed(4))),
    dir: Array.from(dirHist, n => Number(n.toFixed(4))),
    meta: [clampedAspect, Math.min(1, approxStrokes / 6)].map(n => Number(n.toFixed(4)))
  };
}

/** Cosine similarity + directional/aspect compatibility score in [0..1]. */
export function scoreFeaturePair(a, b) {
  if (!a || !b) return 0;
  let dot = 0;
  for (let i = 0; i < a.density.length; i += 1) dot += a.density[i] * b.density[i];
  let dirDot = 0;
  for (let i = 0; i < a.dir.length; i += 1) dirDot += Math.sqrt(Math.max(0, a.dir[i] * b.dir[i]));
  const aspectDiff = Math.abs((a.meta[0] || 0.28) - (b.meta[0] || 0.28));
  return Math.max(0, 0.80 * dot + 0.20 * dirDot - 0.30 * aspectDiff);
}

/** Segment multi-character freehand strokes into left-to-right character/syllable/akshara clusters. */
export function segmentStrokesIntoClusters(strokes, language = 'en') {
  const normalized = normalizeStrokes(strokes);
  if (!normalized.length) return [];

  let gMinY = Infinity, gMaxY = -Infinity;
  const boxes = normalized.map(st => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of st) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (minY < gMinY) gMinY = minY;
    if (maxY > gMaxY) gMaxY = maxY;
    return { st, minX, maxX, minY, maxY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
  });
  const totalH = Math.max(24, gMaxY - gMinY);

  // For Hindi continuous shirorekha (top bar spanning 2+ characters), segment underlying letters cleanly
  const shiroThresholdW = totalH * 1.75;
  const isShiroBar = b => (
    language === 'hi'
    && b.w > shiroThresholdW
    && b.h < totalH * 0.22
    && b.maxY <= gMinY + totalH * 0.36
  );

  const nonBarBoxes = boxes.filter(b => !isShiroBar(b));
  const targetBoxes = nonBarBoxes.length ? nonBarBoxes : boxes;
  targetBoxes.sort((a, b) => a.minX - b.minX);

  const clusters = [];
  for (const item of targetBoxes) {
    const prev = clusters[clusters.length - 1];
    if (!prev) {
      clusters.push({ minX: item.minX, maxX: item.maxX, minY: item.minY, maxY: item.maxY, strokes: [item.st] });
      continue;
    }
    const overlapX = Math.min(prev.maxX, item.maxX) - Math.max(prev.minX, item.minX);
    const minItemW = Math.min(prev.maxX - prev.minX, item.w);
    const combinedSpanW = Math.max(prev.maxX, item.maxX) - Math.min(prev.minX, item.minX);
    const gapX = item.minX - prev.maxX;

    const smallAccentOrDot = (item.w < totalH * 0.45 && item.h < totalH * 0.38 && (item.maxY <= prev.minY + totalH * 0.48 || overlapX > -totalH * 0.14));

    const contained = (item.minX >= prev.minX - 2 && item.maxX <= prev.maxX + 2)
      || (prev.minX >= item.minX - 2 && prev.maxX <= item.maxX + 2);

    let sameCluster = false;
    if (language === 'ko') {
      sameCluster = contained || (overlapX > -totalH * 0.38 && combinedSpanW <= totalH * 1.22);
    } else if (language === 'hi') {
      sameCluster = contained || overlapX > minItemW * 0.12 || (gapX < Math.max(6, totalH * 0.18) && combinedSpanW <= totalH * 1.05);
    } else {
      sameCluster = contained || overlapX > minItemW * 0.15 || (gapX < Math.max(4, totalH * 0.08) && combinedSpanW < totalH * 0.85);
    }

    if (smallAccentOrDot || sameCluster) {
      prev.strokes.push(item.st);
      prev.minX = Math.min(prev.minX, item.minX);
      prev.maxX = Math.max(prev.maxX, item.maxX);
      prev.minY = Math.min(prev.minY, item.minY);
      prev.maxY = Math.max(prev.maxY, item.maxY);
    } else {
      clusters.push({ minX: item.minX, maxX: item.maxX, minY: item.minY, maxY: item.maxY, strokes: [item.st] });
    }
  }

  if (nonBarBoxes.length && nonBarBoxes.length < boxes.length) {
    for (const bar of boxes.filter(isShiroBar)) {
      for (const cl of clusters) {
        const sliced = bar.st.filter(p => p.x >= cl.minX - 6 && p.x <= cl.maxX + 6);
        if (sliced.length >= 2) cl.strokes.push(sliced);
      }
    }
  }

  return clusters;
}

function normalizeStrokes(strokes) {
  return (Array.isArray(strokes) ? strokes : [])
    .map(st => (Array.isArray(st) ? st.filter(p => Number.isFinite(p?.x) && Number.isFinite(p?.y)) : []))
    .filter(st => st.length > 0)
    .map(st => st.length === 1 ? [st[0], { x: st[0].x + 0.5, y: st[0].y + 0.5 }] : st);
}

function normalizeVecL2(arr) {
  let sum = 0;
  for (let i = 0; i < arr.length; i += 1) sum += arr[i] * arr[i];
  const norm = Math.sqrt(sum);
  if (norm > 0) for (let i = 0; i < arr.length; i += 1) arr[i] /= norm;
}
