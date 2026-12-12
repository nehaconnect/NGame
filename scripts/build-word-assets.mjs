import { writeFileSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { CORPUS } from './word-corpus.mjs';
import { wordToBitmap, countWordUnits } from '../src/server/word-grid.js';

const complex = CORPUS.filter(w => w.language === 'hi' || w.language === 'ko');
const inPath = 'scripts/.tmp-complex-in.json';
const outPath = 'scripts/.tmp-complex-out.json';

writeFileSync(inPath, JSON.stringify(complex.map(w => ({ language: w.language, answer: w.answer }))), 'utf8');
execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/render-indic-hangul.ps1', '-InputJsonPath', inPath, '-OutputJsonPath', outPath], { stdio: 'inherit' });

import { readFileSync } from 'node:fs';
const rendered = JSON.parse(readFileSync(outPath, 'utf8').replace(/^\uFEFF/, ''));
unlinkSync(inPath);
unlinkSync(outPath);

function rowsToBoolGrid(rows) {
  return rows.map(r => Array.from(r, ch => ch === '1'));
}

function boolGridToRows(grid) {
  return grid.map(r => r.map(v => (v ? '1' : '0')).join(''));
}

const enriched = CORPUS.map(entry => {
  const units = countWordUnits(entry.answer, entry.language);
  if (units !== entry.level) {
    throw new Error(`Unit count mismatch for ${entry.language}:${entry.answer} (expected ${entry.level}, got ${units})`);
  }
  let grid;
  if (entry.language === 'en' || entry.language === 'es') {
    grid = wordToBitmap(entry.answer, entry.language);
  } else {
    const rows = rendered[`${entry.language}:${entry.answer}`];
    if (!Array.isArray(rows) || !rows.length) throw new Error(`Missing rendered mask for ${entry.language}:${entry.answer}`);
    grid = rowsToBoolGrid(rows);
  }
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const filled = grid.flat().filter(Boolean).length;
  if (height < 1 || height > 64 || width < 1 || width > 128 || filled < 10) {
    throw new Error(`Invalid mask bounds for ${entry.language}:${entry.answer} (${width}x${height}, filled=${filled})`);
  }
  return { ...entry, rows: boolGridToRows(grid), grid };
});

// 1. Write src/solo-words.js (compact bitstring rows, decoded at runtime for Guest Solo play)
const soloEntries = enriched.map(e => ({
  l: e.language,
  v: e.level,
  w: e.answer,
  m: e.meaning,
  e: e.example,
  r: e.rows
}));

const soloJs = `// Curated, original NGame authored solo vocabulary across English, Spanish, Hindi and Korean.
// License: CC0 / NGame Original Authored Corpus.
// Guest solo runs locally in-browser and never writes to registered lifetime scores.
const RAW_SOLO_WORDS = ${JSON.stringify(soloEntries)};

export const SOLO_AVAILABLE_LEVELS = Object.freeze({
  en: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  es: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  hi: [1, 2, 3, 4, 5],
  ko: [1, 2, 3, 4, 5]
});

export function decodeMask(rows) {
  return rows.map(row => Array.from(row, ch => ch === '1'));
}

export function getSoloWords(language, level) {
  return RAW_SOLO_WORDS.filter(item => item.l === language && item.v === level).map(item => ({
    language: item.l,
    level: item.v,
    answer: item.w,
    meaning: item.m,
    example: item.e,
    bitmap: decodeMask(item.r)
  }));
}

export function hasSoloWords(language, level) {
  return RAW_SOLO_WORDS.some(item => item.l === language && item.v === level);
}
`;
writeFileSync('src/solo-words.js', soloJs, 'utf8');

// 2. Write compact idempotent seed migration (decodes bitstrings into boolean 2D JSONB masks)
const esc = s => `'${s.replace(/'/g, "''")}'`;
const sqlValues = enriched.map(e => {
  const rowArray = `array[${e.rows.map(r => esc(r)).join(',')}]`;
  return `(${esc(e.language)}, ${e.level}, ${esc(e.answer)}, ${esc(e.meaning)}, ${esc(e.example)}, ${rowArray})`;
}).join(',\n');

const sqlMigration = `-- Seed curated, originally authored multilingual word assets across English (2-10),
-- Spanish (2-10), Hindi (2-5), and Korean (2-5). Idempotent via unique index.
create unique index if not exists word_assets_lang_answer_unique
  on ngame_private.word_assets (language, answer);

with raw_words(language, level, answer, meaning, example, row_bits) as (
  values
${sqlValues}
)
insert into ngame_private.word_assets (language, level, answer, meaning, example, mask, source, license)
select
  rw.language,
  rw.level,
  rw.answer,
  rw.meaning,
  rw.example,
  (
    select jsonb_agg(
      (select jsonb_agg(ch = '1' order by c_ord) from regexp_split_to_table(r_str, '') with ordinality as c(ch, c_ord))
      order by r_ord
    )
    from unnest(rw.row_bits) with ordinality as r(r_str, r_ord)
  ),
  'NGame Authored Curated Corpus',
  'CC0 / NGame Original Authored'
from raw_words rw
on conflict (language, answer) do update set
  level = excluded.level,
  meaning = excluded.meaning,
  example = excluded.example,
  mask = excluded.mask,
  source = excluded.source,
  license = excluded.license;
`;
writeFileSync('supabase/migrations/20261212011000_seed_multilingual_word_assets.sql', sqlMigration, 'utf8');
console.log(`Generated ${enriched.length} verified multilingual word assets.`);
