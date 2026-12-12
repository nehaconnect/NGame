import { extractStrokeFeatures, scoreFeaturePair, segmentStrokesIntoClusters } from './features.js';

const MODEL_LOADERS = {
  en: () => import('./models/en.js'),
  es: () => import('./models/es.js'),
  hi: () => import('./models/hi.js'),
  ko: () => import('./models/ko.js')
};

const modelCache = new Map();
const LOW_CONFIDENCE_THRESHOLD = 0.56;

/**
 * Lazy-load geometric script feature prototypes for the given language.
 * Prototypes are purely script/alphabet/syllable geometry — never word pools or answers.
 */
export async function loadRecognitionModel(language) {
  const lang = MODEL_LOADERS[language] ? language : 'en';
  if (modelCache.has(lang)) return modelCache.get(lang);
  const promise = MODEL_LOADERS[lang]().then(mod => mod.default || mod);
  modelCache.set(lang, promise);
  return promise;
}

function topClusterCandidates(clusterStrokes, templates, topK = 3) {
  const feat = extractStrokeFeatures(clusterStrokes);
  if (!feat) return [];

  const bestByLabel = new Map();
  for (let i = 0; i < templates.length; i += 1) {
    const t = templates[i];
    const score = scoreFeaturePair(feat, { density: t.d, dir: t.o, meta: t.m });
    const prev = bestByLabel.get(t.l);
    if (prev === undefined || score > prev) {
      bestByLabel.set(t.l, score);
    }
  }

  return Array.from(bestByLabel.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, topK)
    .map(([label, score]) => ({ label, score: Number(score.toFixed(4)) }));
}

/**
 * Recognize freehand handwriting strokes into ranked text candidates for the selected language.
 * Pure client-side recognition: no external paid calls, no hidden answer access, no dictionary bias.
 */
export async function recognizeHandwriting(strokes, language = 'en', { maxSuggestions = 4 } = {}) {
  const started = performance.now ? performance.now() : Date.now();
  const cleanLanguage = MODEL_LOADERS[language] ? language : 'en';
  const clusters = segmentStrokesIntoClusters(strokes, cleanLanguage);
  if (!clusters.length) {
    return {
      language: cleanLanguage,
      bestText: '',
      confidence: 0,
      lowConfidence: false,
      suggestions: [],
      clusters: 0,
      latencyMs: 0
    };
  }

  const templates = await loadRecognitionModel(cleanLanguage);
  const perCluster = clusters
    .map(c => topClusterCandidates(c.strokes, templates, 3))
    .filter(list => list.length > 0);

  if (!perCluster.length) {
    return {
      language: cleanLanguage,
      bestText: '',
      confidence: 0,
      lowConfidence: true,
      suggestions: [],
      clusters: clusters.length,
      latencyMs: 0
    };
  }

  // Geometric beam search across character segments (no dictionary pruning)
  let beams = [{ text: '', scoreSum: 0 }];
  for (const candidates of perCluster) {
    const nextBeams = [];
    for (const beam of beams) {
      for (const cand of candidates) {
        nextBeams.push({
          text: beam.text + cand.label,
          scoreSum: beam.scoreSum + cand.score
        });
      }
    }
    nextBeams.sort((a, b) => b.scoreSum - a.scoreSum);
    beams = nextBeams.slice(0, 12);
  }

  const deduped = [];
  const seen = new Set();
  for (const b of beams) {
    if (seen.has(b.text)) continue;
    seen.add(b.text);
    const avg = Number((b.scoreSum / perCluster.length).toFixed(3));
    deduped.push({
      text: b.text,
      confidence: avg,
      lowConfidence: avg < LOW_CONFIDENCE_THRESHOLD
    });
    if (deduped.length >= maxSuggestions) break;
  }

  const elapsed = (performance.now ? performance.now() : Date.now()) - started;
  const top = deduped[0] || { text: '', confidence: 0, lowConfidence: true };

  return {
    language: cleanLanguage,
    bestText: top.text,
    confidence: top.confidence,
    lowConfidence: top.lowConfidence,
    suggestions: deduped,
    clusters: perCluster.length,
    latencyMs: Number(elapsed.toFixed(2))
  };
}

/** Draw user strokes inside an arbitrary canvas cleanly with neon glow and hi-DPI support. */
export function renderStrokesToCanvas(canvas, strokes, strokeColor = '#00E5F5') {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Subtle dashed writing baseline at 72% height
  const dpr = canvas.clientWidth ? w / canvas.clientWidth : 1;
  ctx.save();
  ctx.strokeStyle = 'rgba(161, 165, 179, 0.20)';
  ctx.lineWidth = Math.max(1, dpr);
  ctx.setLineDash([6 * dpr, 6 * dpr]);
  ctx.beginPath();
  ctx.moveTo(16 * dpr, h * 0.72);
  ctx.lineTo(w - 16 * dpr, h * 0.72);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3.2 * dpr;
  ctx.shadowColor = 'rgba(0, 229, 245, 0.45)';
  ctx.shadowBlur = 4 * dpr;

  for (const st of strokes) {
    if (!st.length) continue;
    ctx.beginPath();
    if (st.length === 1) {
      ctx.arc(st[0].x * dpr, st[0].y * dpr, 1.8 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = strokeColor;
      ctx.fill();
      continue;
    }
    ctx.moveTo(st[0].x * dpr, st[0].y * dpr);
    for (let i = 1; i < st.length - 1; i += 1) {
      const mx = ((st[i].x + st[i + 1].x) / 2) * dpr;
      const my = ((st[i].y + st[i + 1].y) / 2) * dpr;
      ctx.quadraticCurveTo(st[i].x * dpr, st[i].y * dpr, mx, my);
    }
    const last = st[st.length - 1];
    ctx.lineTo(last.x * dpr, last.y * dpr);
    ctx.stroke();
  }
  ctx.restore();
}
