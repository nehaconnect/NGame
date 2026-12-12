import fs from 'node:fs';
import path from 'node:path';
import {
  DIFFICULTIES,
  cluesFromSolution,
  encodeBoardStrings,
  solveSlitherlink,
  validateFenceSolution
} from '../src/games/fence/engine.js';

// Seeded PRNG (Mulberry32) for reproducible puzzle library generation
function makeRng(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Check if turning cell (r, c) into `nextVal` introduces any checkerboard 2x2 pinch
 * (which corresponds to a degree-4 intersecting vertex on the dot grid).
 */
function hasPinchAround(inside, rows, cols, r, c) {
  const get = (rr, cc) => (rr < 0 || rr >= rows || cc < 0 || cc >= cols ? 0 : inside[rr][cc]);
  for (let dr = -1; dr <= 0; dr += 1) {
    for (let dc = -1; dc <= 0; dc += 1) {
      const a = get(r + dr, c + dc);
      const b = get(r + dr, c + dc + 1);
      const c2 = get(r + dr + 1, c + dc);
      const d = get(r + dr + 1, c + dc + 1);
      if ((a === 1 && d === 1 && b === 0 && c2 === 0) || (b === 1 && c2 === 1 && a === 0 && d === 0)) {
        return true;
      }
    }
  }
  return false;
}

function isRegionConnected(inside, rows, cols, targetVal) {
  if (targetVal === 1) {
    let count = 0;
    let sr = -1;
    let sc = -1;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (inside[r][c] === 1) {
          count += 1;
          if (sr === -1) { sr = r; sc = c; }
        }
      }
    }
    if (count === 0) return false;
    const seen = Array.from({ length: rows }, () => Uint8Array.from({ length: cols }));
    const q = [[sr, sc]];
    seen[sr][sc] = 1;
    let visited = 0;
    while (q.length > 0) {
      const [r, c] = q.pop();
      visited += 1;
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (const [dr, dc] of dirs) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && inside[nr][nc] === 1 && !seen[nr][nc]) {
          seen[nr][nc] = 1;
          q.push([nr, nc]);
        }
      }
    }
    return visited === count;
  }

  // targetVal === 0: all 0-cells must reach the outside boundary of the board
  let zeroCount = 0;
  const seen = Array.from({ length: rows }, () => Uint8Array.from({ length: cols }));
  const q = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (inside[r][c] === 0) {
        zeroCount += 1;
        if (r === 0 || r === rows - 1 || c === 0 || c === cols - 1) {
          seen[r][c] = 1;
          q.push([r, c]);
        }
      }
    }
  }
  let visited = 0;
  while (q.length > 0) {
    const [r, c] = q.pop();
    visited += 1;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dr, dc] of dirs) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && inside[nr][nc] === 0 && !seen[nr][nc]) {
        seen[nr][nc] = 1;
        q.push([nr, nc]);
      }
    }
  }
  return visited === zeroCount;
}

function generateLoop(rows, cols, rng) {
  const inside = Array.from({ length: rows }, () => Array(cols).fill(0));
  const r0 = Math.floor(rng() * Math.max(1, rows - 2));
  const c0 = Math.floor(rng() * Math.max(1, cols - 2));
  const r1 = Math.min(rows - 1, r0 + 1 + Math.floor(rng() * Math.max(1, rows - r0 - 1)));
  const c1 = Math.min(cols - 1, c0 + 1 + Math.floor(rng() * Math.max(1, cols - c0 - 1)));
  for (let r = r0; r <= r1; r += 1) {
    for (let c = c0; c <= c1; c += 1) {
      inside[r][c] = 1;
    }
  }

  const steps = rows * cols * 16;
  for (let s = 0; s < steps; s += 1) {
    const r = Math.floor(rng() * rows);
    const c = Math.floor(rng() * cols);
    const cur = inside[r][c];
    const next = cur ? 0 : 1;

    // Quick adjacency test so flips expand/contract smoothly from the loop boundary
    let hasNeighborOpposite = false;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dr, dc] of dirs) {
      const nr = r + dr, nc = c + dc;
      const nv = nr < 0 || nr >= rows || nc < 0 || nc >= cols ? 0 : inside[nr][nc];
      if (nv === next) { hasNeighborOpposite = true; break; }
    }
    if (!hasNeighborOpposite) continue;

    inside[r][c] = next;
    if (
      hasPinchAround(inside, rows, cols, r, c) ||
      !isRegionConnected(inside, rows, cols, 1) ||
      !isRegionConnected(inside, rows, cols, 0)
    ) {
      inside[r][c] = cur;
    }
  }

  let insideCount = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) if (inside[r][c]) insideCount += 1;
  }
  const ratio = insideCount / (rows * cols);
  if (ratio < 0.25 || ratio > 0.72) return null;

  // Convert region boundary into h/v edges
  const h = Array.from({ length: rows + 1 }, () => Array(cols).fill('0'));
  const v = Array.from({ length: rows }, () => Array(cols + 1).fill('0'));
  let edgesCount = 0;
  for (let r = 0; r <= rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const above = r > 0 ? inside[r - 1][c] : 0;
      const below = r < rows ? inside[r][c] : 0;
      if (above !== below) { h[r][c] = '1'; edgesCount += 1; }
    }
  }
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c <= cols; c += 1) {
      const left = c > 0 ? inside[r][c - 1] : 0;
      const right = c < cols ? inside[r][c] : 0;
      if (left !== right) { v[r][c] = '1'; edgesCount += 1; }
    }
  }

  // Filter overly trivial loops
  if (edgesCount < (rows + cols) * 2 + 2) return null;

  const fullClues = cluesFromSolution(rows, cols, h, v);
  const check = validateFenceSolution(rows, cols, fullClues, h, v);
  if (!check.valid) return null;

  return { h, v, fullClues, edgesCount };
}

/** Canonicalize clues under D4 symmetry (rotations/reflections) to reject duplicates. */
function canonicalClueSignature(clues) {
  const R = clues.length;
  const C = clues[0].length;
  const encode = (mat) => mat.map((row) => row.map((v) => (v === null ? '.' : String(v))).join('')).join('/');
  const rot = (mat) => {
    const r = mat.length, c = mat[0].length;
    return Array.from({ length: c }, (_, i) => Array.from({ length: r }, (_, j) => mat[r - 1 - j][i]));
  };
  const flip = (mat) => mat.map((row) => [...row].reverse());

  const forms = [];
  let cur = clues;
  for (let k = 0; k < 4; k += 1) {
    if (cur.length === R && cur[0].length === C) forms.push(encode(cur));
    const fl = flip(cur);
    if (fl.length === R && fl[0].length === C) forms.push(encode(fl));
    cur = rot(cur);
  }
  forms.sort();
  return forms[0];
}

function generatePuzzleForDifficulty(diff, rng, existingSigs) {
  const { id, rows, cols } = diff;
  const totalCells = rows * cols;
  const maxNodes = id === 'challenge' ? 12000 : id === 'intermediate' ? 25000 : 35000;
  // Target clue retention ranges tuned for interesting logic without exhaustive bloat
  const minCluesKeep =
    id === 'beginner' ? Math.ceil(totalCells * 0.44) :
    id === 'intermediate' ? Math.ceil(totalCells * 0.40) :
    Math.ceil(totalCells * 0.36);

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const loop = generateLoop(rows, cols, rng);
    if (!loop) continue;

    const clues = loop.fullClues.map((row) => [...row]);
    const coords = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) coords.push([r, c]);
    }
    shuffle(coords, rng);

    let kept = totalCells;
    for (const [r, c] of coords) {
      if (kept <= minCluesKeep) break;
      const saved = clues[r][c];
      // Slightly prefer removing 1s and 2s first to preserve anchor 0s/3s and winding logic
      if (saved === 3 && rng() < 0.25) continue;
      clues[r][c] = null;
      const res = solveSlitherlink(rows, cols, clues, 2, maxNodes);
      if (!res.aborted && res.count === 1) {
        kept -= 1;
      } else {
        clues[r][c] = saved;
      }
    }

    // Final exact verification with generous node limit
    const finalRes = solveSlitherlink(rows, cols, clues, 2, 100000);
    if (finalRes.aborted || finalRes.count !== 1) continue;

    // Ensure non-trivial difficulty expectations
    if (id === 'intermediate' && finalRes.branches === 0 && rng() < 0.35) continue;
    if (id === 'challenge' && finalRes.branches < 1 && kept > Math.ceil(totalCells * 0.56)) continue;

    const sig = canonicalClueSignature(clues);
    if (existingSigs.has(sig)) continue;
    existingSigs.add(sig);

    const { board_h, board_v } = encodeBoardStrings(rows, cols, { h: loop.h, v: loop.v });
    // Verify solution matches solver solution uniquely
    const solvedStrings = encodeBoardStrings(rows, cols, finalRes.solutions[0]);
    if (solvedStrings.board_h !== board_h || solvedStrings.board_v !== board_v) {
      throw new Error('Solver solution mismatch on unique puzzle!');
    }

    return {
      difficulty: id,
      rows,
      cols,
      clues,
      solution_h: board_h,
      solution_v: board_v,
      branches: finalRes.branches,
      clueCount: kept
    };
  }
  return null;
}

function run() {
  const rng = makeRng(20261212);
  const existingSigs = new Set();
  const allPuzzles = [];
  const startAll = Date.now();

  for (const diff of Object.values(DIFFICULTIES)) {
    let generated = 0;
    let tries = 0;
    const prefix = diff.id === 'beginner' ? 'beg' : diff.id === 'intermediate' ? 'int' : 'chl';
    while (generated < diff.targetCount) {
      tries += 1;
      if (tries > diff.targetCount * 100) {
        throw new Error(`Exceeded generation tries for ${diff.id}: ${generated}/${diff.targetCount}`);
      }
      const p = generatePuzzleForDifficulty(diff, rng, existingSigs);
      if (!p) continue;
      generated += 1;
      const code = `${prefix}-${String(generated).padStart(3, '0')}`;
      allPuzzles.push({
        id: code,
        difficulty: p.difficulty,
        rows: p.rows,
        cols: p.cols,
        clues: p.clues,
        solution_h: p.solution_h,
        solution_v: p.solution_v,
        version: 1,
        verified: true
      });
      if (generated % 10 === 0 || generated === diff.targetCount) {
        const secs = ((Date.now() - startAll) / 1000).toFixed(1);
        console.log(`[${diff.id}] ${generated}/${diff.targetCount} (${secs}s) — last: ${code}, clues=${p.clueCount}, branches=${p.branches}`);
      }
    }
  }

  // 1. Write public clue-only JS module (STRICTLY ZERO solutions bundled!)
  const publicPuzzles = allPuzzles.map(({ id, difficulty, rows, cols, clues, version, verified }) => ({
    id,
    difficulty,
    rows,
    cols,
    clues,
    version,
    verified
  }));

  const outJsPath = path.resolve('src/games/fence/puzzles.js');
  const jsContent = `/**
 * Verified Building a Fence puzzle catalogue (${publicPuzzles.length} unique puzzles: 60 Beginner 5x5, 50 Intermediate 7x7, 40 Challenge 10x10).
 * SECURITY: Contains ONLY public puzzle metadata & numbered clues.
 * Canonical solutions are strictly confined to private server table ngame_private.fence_puzzles.
 */

export const FENCE_PUZZLES = Object.freeze(${JSON.stringify(publicPuzzles)});

export function getFencePuzzlesByDifficulty(difficulty) {
  return FENCE_PUZZLES.filter((p) => p.difficulty === difficulty);
}

export function getFencePuzzleById(id) {
  return FENCE_PUZZLES.find((p) => p.id === id) || null;
}
`;
  fs.writeFileSync(outJsPath, jsContent, 'utf8');
  console.log(`Wrote ${publicPuzzles.length} public puzzle definitions -> ${outJsPath}`);

  // 2. Write SQL seed migration inserting canonical solutions into ngame_private.fence_puzzles
  const outSqlPath = path.resolve('supabase/migrations/20261212000200_seed_fence_puzzles.sql');
  const rowsSql = allPuzzles.map((p) => {
    const cluesJson = JSON.stringify(p.clues).replace(/'/g, "''");
    return `  ('${p.id}', '${p.difficulty}', ${p.rows}, ${p.cols}, '${cluesJson}'::jsonb, '${p.solution_h}', '${p.solution_v}', ${p.version}, true)`;
  }).join(',\n');

  const sqlContent = `-- Seed 150 computationally verified unique Building a Fence puzzles
-- Beginner (5x5): 60 | Intermediate (7x7): 50 | Challenge (10x10): 40
-- Private canonical solutions live strictly in ngame_private.fence_puzzles.

insert into ngame_private.fence_puzzles (id, difficulty, rows, cols, clues, solution_h, solution_v, version, verified)
values
${rowsSql}
on conflict (id) do update set
  difficulty = excluded.difficulty,
  rows = excluded.rows,
  cols = excluded.cols,
  clues = excluded.clues,
  solution_h = excluded.solution_h,
  solution_v = excluded.solution_v,
  version = excluded.version,
  verified = excluded.verified;
`;
  fs.writeFileSync(outSqlPath, sqlContent, 'utf8');
  console.log(`Wrote ${allPuzzles.length} private solution seeds -> ${outSqlPath}`);
}

run();
