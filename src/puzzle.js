/** Split a completed bitmap into non-overlapping, reproducible fragments.
 * The caller supplies randomness; production must generate the bitmap and
 * seed on the trusted server and send only the current fragment to players.
 */
export function splitBitmap(bitmap, count, random = Math.random, overlap = false) {
  if (!Array.isArray(bitmap) || !bitmap.length || !Array.isArray(bitmap[0]) || !bitmap[0].length)
    throw new TypeError('A non-empty rectangular bitmap is required');
  const width = bitmap[0].length;
  if (!bitmap.every(row => Array.isArray(row) && row.length === width && row.every(v => typeof v === 'boolean')))
    throw new TypeError('Bitmap rows must have equal widths and boolean cells');
  const filled = [];
  bitmap.forEach((row, y) => row.forEach((value, x) => { if (value) filled.push([y, x]); }));
  if (!Number.isInteger(count) || count < 1 || count > filled.length)
    throw new RangeError('Each fragment must have at least one filled cell');
  for (let i = filled.length - 1; i > 0; i--) {
    const value = random();
    if (!Number.isFinite(value) || value < 0 || value >= 1) throw new RangeError('Random value must be in [0, 1)');
    const j = Math.floor(value * (i + 1));
    [filled[i], filled[j]] = [filled[j], filled[i]];
  }
  const fragments = Array.from({ length: count }, () => bitmap.map(row => row.map(() => false)));
  filled.forEach(([y, x], index) => { fragments[index % count][y][x] = true; });
  if (overlap && count > 1) {
    filled.forEach(([y, x], index) => { fragments[(index + 1) % count][y][x] = true; });
  }
  return fragments;
}

export function combineFragments(fragments) {
  if (!Array.isArray(fragments) || !fragments.length) throw new TypeError('Fragments are required');
  const height = fragments[0].length;
  const width = fragments[0][0]?.length;
  if (!height || !width || !fragments.every(f => Array.isArray(f) && f.length === height && f.every(row => Array.isArray(row) && row.length === width && row.every(v => typeof v === 'boolean'))))
    throw new TypeError('Fragments must be equally sized boolean grids');
  return fragments[0].map((row, y) => row.map((_, x) => fragments.some(fragment => fragment[y][x])));
}
