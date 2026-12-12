// Crisp SVG icons, NGame brand mark, platform hero artwork, and Mix & Match pixel-fragment artwork.
export function icon(name, cls = 'icon') {
  const paths = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    games: '<rect x="3" y="5" width="18" height="14" rx="4"/><path d="M8 10v4m-2-2h4m5-1h.01m2 2h.01"/>',
    rooms: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    profile: '<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    admin: '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5z"/><path d="m9 12 2 2 4-4"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    trophy: '<path d="M8 21h8m-4-4v4m-5-9a5 5 0 0 0 10 0V4H7z"/><path d="M7 6H4v3a3 3 0 0 0 3 3m10-6h3v3a3 3 0 0 1-3 3"/>',
    crown: '<path d="m3 18 2-9 5 4 2-6 2 6 5-4 2 9z"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    hand: '<path d="M18 11V6a2 2 0 0 0-4 0v4m0-4V4a2 2 0 0 0-4 0v6m0-4V5a2 2 0 0 0-4 0v9l-1.5-1.5a2 2 0 0 0-2.8 2.8l4.3 4.5A4 4 0 0 0 8.8 21H15a5 5 0 0 0 5-5v-5a2 2 0 0 0-2-2z"/>',
    skip: '<path d="m5 4 10 8-10 8z"/><path d="M19 5v14"/>',
    play: '<polygon points="6,4 20,12 6,20"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    accessibility: '<circle cx="12" cy="5" r="2"/><path d="M5 9h14m-7 0v6m0 0-3 6m3-6 3 6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    chevronRight: '<polyline points="9 18 15 12 9 6"/>',
    keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    pen: '<path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    expand: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
    activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
    kick: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="18" y1="8" x2="23" y2="13"/><line x1="23" y1="8" x2="18" y2="13"/>',
    sparkle: '<path d="m12 3 1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9z"/>'
  };
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ''}</svg>`;
}

export function brandMarkSvg() {
  return `<svg class="brand-svg" viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="ng-grad" x1="2" y1="2" x2="34" y2="34" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#00E5F5"/>
        <stop offset="55%" stop-color="#9747FF"/>
        <stop offset="100%" stop-color="#FF29B8"/>
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="32" height="32" rx="9" fill="#0D101B" stroke="url(#ng-grad)" stroke-width="2"/>
    <path d="M11 25V11l14 14V11" stroke="url(#ng-grad)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

/** Mix & Match badge icon built from crisp pixel-fragment cells (2x2 split into merging squares). */
export function mixMatchIconSvg(cls = 'icon-mm-mark') {
  return `<svg class="${cls}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
    <rect x="2" y="2" width="24" height="24" rx="6" fill="#0D101B" stroke="#00E5F5" stroke-width="1.5"/>
    <rect x="6" y="6" width="16" height="16" rx="3" fill="#F8FAFC"/>
    <rect x="7.5" y="7.5" width="4" height="4" rx="0.8" fill="#0A0D16"/>
    <rect x="16.5" y="7.5" width="4" height="4" rx="0.8" fill="#0A0D16"/>
    <rect x="12" y="12" width="4" height="4" rx="0.8" fill="#9747FF"/>
    <rect x="7.5" y="16.5" width="4" height="4" rx="0.8" fill="#0A0D16"/>
    <rect x="16.5" y="16.5" width="4" height="4" rx="0.8" fill="#00E5F5"/>
  </svg>`;
}

/** Helper rendering a mini crisp black-on-white pixel matrix inside Mix & Match SVG art. */
function renderSvgMatrix(rows, x0, y0, cell, gap = 1) {
  const w = rows[0].length * (cell + gap) + gap * 2;
  const h = rows.length * (cell + gap) + gap * 2;
  let cells = `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" rx="5" fill="#F8FAFC"/>`;
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < rows[r].length; c += 1) {
      const rx = x0 + gap + c * (cell + gap);
      const ry = y0 + gap + r * (cell + gap);
      if (rows[r][c] === '1') {
        cells += `<rect x="${rx}" y="${ry}" width="${cell}" height="${cell}" rx="1.2" fill="#090B12"/>`;
      } else {
        cells += `<rect x="${rx}" y="${ry}" width="${cell}" height="${cell}" rx="1" fill="#E6EBF5"/>`;
      }
    }
  }
  return { svg: cells, w, h };
}

/**
 * Pixel-fragment Mix & Match artwork:
 * Shows overlapping fragment screens with white grids & scattered black cells combining
 * into a recognizable combined "IT" / "C" pixel word pattern. Never uses active match data.
 */
export function mixMatchArtworkSvg(compact = false) {
  const gid = compact ? 'mm-art-c' : 'mm-art-f';
  // Combined sample 11x7 pixel mask for "IT" (recognizable, compact, matches reveal reference!)
  const frag1 = [
    '11001001100',
    '00000000000',
    '00100000000',
    '00000000100',
    '00100000000',
    '00000000100',
    '11000000000'
  ];
  const frag2 = [
    '00110010011',
    '00000000000',
    '00000000100',
    '00100000000',
    '00000000100',
    '00100000000',
    '00011000100'
  ];
  const merged = [
    '11111011111',
    '00100000100',
    '00100000100',
    '00100000100',
    '00100000100',
    '00100000100',
    '11111000100'
  ];
  const m1 = renderSvgMatrix(frag1, 22, 22, 8, 1.5);
  const m2 = renderSvgMatrix(frag2, 46, 100, 8, 1.5);
  const mFull = renderSvgMatrix(merged, 178, 46, 11, 1.8);

  return `<svg class="mm-art ${compact ? 'compact' : ''}" viewBox="0 0 340 210" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="${gid}-glow" cx="55%" cy="50%" r="58%">
        <stop offset="0%" stop-color="#9747FF" stop-opacity="0.34"/>
        <stop offset="50%" stop-color="#00E5F5" stop-opacity="0.18"/>
        <stop offset="100%" stop-color="#05060A" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="${gid}-beam" x1="120" y1="80" x2="180" y2="100" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#00E5F5"/>
        <stop offset="55%" stop-color="#9747FF"/>
        <stop offset="100%" stop-color="#FF29B8"/>
      </linearGradient>
    </defs>
    <rect width="340" height="210" rx="14" fill="#0B0E17"/>
    <rect width="340" height="210" rx="14" fill="url(#${gid}-glow)"/>

    <!-- Merge stream lines -->
    <path d="M130 56 C152 56, 154 78, 173 84" stroke="#00E5F5" stroke-width="1.8" stroke-dasharray="4 4" opacity="0.85"/>
    <path d="M154 134 C166 134, 166 112, 173 108" stroke="#9747FF" stroke-width="1.8" stroke-dasharray="4 4" opacity="0.85"/>

    <!-- Fragment 1 Card (Cyan border) -->
    <g class="mm-frag-layer mm-frag-a" transform="rotate(-4 75 56)">
      <rect x="17" y="17" width="${m1.w + 10}" height="${m1.h + 10}" rx="8" fill="#101522" stroke="#00E5F5" stroke-width="1.7"/>
      ${m1.svg}
    </g>

    <!-- Fragment 2 Card (Purple border) -->
    <g class="mm-frag-layer mm-frag-b" transform="rotate(3 100 134)">
      <rect x="41" y="95" width="${m2.w + 10}" height="${m2.h + 10}" rx="8" fill="#101522" stroke="#9747FF" stroke-width="1.7"/>
      ${m2.svg}
    </g>

    <!-- Combined Target Grid (Magenta/Cyan frame showing resolved "IT" pixels) -->
    <g class="mm-frag-layer mm-frag-merged">
      <rect x="171" y="39" width="${mFull.w + 14}" height="${mFull.h + 26}" rx="11" fill="#111626" stroke="url(#${gid}-beam)" stroke-width="2.1"/>
      ${mFull.svg}
      <text x="${171 + (mFull.w + 14) / 2}" y="${39 + mFull.h + 19}" text-anchor="middle" fill="#A1A5B3" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700" letter-spacing="1.2">FRAGMENTS MERGED</text>
    </g>
  </svg>`;
}

/** Platform-wide multi-game landing hero illustration matching Reference Hero aesthetic. */
export function platformHeroArtworkSvg() {
  const miniGrid = [
    '01110',
    '01000',
    '01110',
    '00010',
    '01110'
  ];
  let gridCells = '';
  for (let r = 0; r < 5; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      gridCells += `<rect x="${30 + c * 9}" y="${42 + r * 9}" width="7.2" height="7.2" rx="1.6" fill="${miniGrid[r][c] === '1' ? '#00E5F5' : 'rgba(255,255,255,0.08)'}"/>`;
    }
  }
  return `<svg class="platform-hero-art" viewBox="0 0 380 185" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="hero-orb" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#9747FF" stop-opacity="0.34"/>
        <stop offset="55%" stop-color="#00E5F5" stop-opacity="0.16"/>
        <stop offset="100%" stop-color="#05060A" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="ctrl-stroke" x1="115" y1="44" x2="265" y2="145" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#00E5F5"/>
        <stop offset="55%" stop-color="#9747FF"/>
        <stop offset="100%" stop-color="#FF29B8"/>
      </linearGradient>
    </defs>
    <ellipse cx="190" cy="96" rx="165" ry="78" fill="url(#hero-orb)"/>

    <!-- Sparkle plus accents -->
    <g fill="#7C8BFF" opacity="0.72" font-family="Space Grotesk, sans-serif" font-weight="700" font-size="16">
      <text x="95" y="34">+</text>
      <text x="262" y="28">+</text>
      <text x="86" y="150">+</text>
      <text x="342" y="72">+</text>
      <text x="242" y="168">+</text>
    </g>

    <!-- Floating Pixel-Grid Tile (Left) -->
    <g class="hero-float-a" transform="rotate(-11 52 64)">
      <rect x="20" y="32" width="64" height="64" rx="14" fill="#101524" stroke="#00E5F5" stroke-width="2"/>
      ${gridCells}
    </g>

    <!-- Center Neon Controller -->
    <g class="hero-float-b">
      <path d="M126 56 C126 48 134 44 146 44 H234 C246 44 254 48 254 56 L266 118 C270 138 252 148 238 136 L220 120 H160 L142 136 C128 148 110 138 114 118 Z" fill="#111424" stroke="url(#ctrl-stroke)" stroke-width="3.2" stroke-linejoin="round"/>
      <!-- D-pad -->
      <path d="M150 74 v24 M138 86 h24" stroke="#00E5F5" stroke-width="5.5" stroke-linecap="round"/>
      <!-- Center dash -->
      <rect x="179" y="68" width="22" height="5" rx="2.5" fill="#7B88FF"/>
      <!-- ABXY buttons -->
      <circle cx="228" cy="74" r="4.5" fill="#9747FF"/>
      <circle cx="240" cy="86" r="4.5" fill="#FF29B8"/>
      <circle cx="216" cy="86" r="4.5" fill="#00E5F5"/>
      <circle cx="228" cy="98" r="4.5" fill="#B57BFF"/>
    </g>

    <!-- Floating Letter Tile "A" (Top Right) -->
    <g class="hero-float-c" transform="rotate(10 304 56)">
      <rect x="276" y="28" width="56" height="56" rx="13" fill="#291E46" stroke="#9747FF" stroke-width="2"/>
      <text x="304" y="65" text-anchor="middle" fill="#D4C7FF" font-family="Space Grotesk, sans-serif" font-weight="800" font-size="28">A</text>
    </g>

    <!-- Floating Trophy (Bottom Right) -->
    <g class="hero-float-a" transform="rotate(-8 315 130)">
      <path d="M294 104 h42 v14 c0 12 -9 21 -21 21 c-12 0 -21 -9 -21 -21 Z" fill="rgba(255,181,71,0.10)" stroke="#EAB34F" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M294 110 h-9 v6 c0 6 4 10 9 10 M336 110 h9 v6 c0 6 -4 10 -9 10 M315 139 v13 M300 152 h30" stroke="#EAB34F" stroke-width="2.6" stroke-linecap="round"/>
    </g>
  </svg>`;
}

export function trophySvg() {
  return `<svg class="trophy-art" viewBox="0 0 120 96" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="tr-g" x1="20" y1="10" x2="100" y2="84" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#00E5F5"/>
        <stop offset="55%" stop-color="#9747FF"/>
        <stop offset="100%" stop-color="#FF29B8"/>
      </linearGradient>
    </defs>
    <path d="M24 68c-8-10-10-28-4-40M96 68c8-10 10-28 4-40" stroke="#22D98B" stroke-width="3" stroke-linecap="round" stroke-dasharray="4 6"/>
    <path d="M38 18h44v22a22 22 0 0 1-44 0V18z" fill="rgba(0,229,245,0.12)" stroke="url(#tr-g)" stroke-width="3"/>
    <path d="M38 24H26v10a12 12 0 0 0 12 12M82 24h12v10a12 12 0 0 1-12 12" stroke="#00E5F5" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M60 62v14M44 76h32" stroke="url(#tr-g)" stroke-width="3.5" stroke-linecap="round"/>
  </svg>`;
}

/** Crisp miniature Slitherlink grid icon for Building a Fence. */
export function fenceIconSvg(cls = 'icon-mm-mark') {
  return `<svg class="${cls}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
    <rect x="2" y="2" width="24" height="24" rx="6" fill="#0D101B" stroke="#9747FF" stroke-width="1.5"/>
    <rect x="6" y="6" width="16" height="16" rx="3" fill="#FAF6EE"/>
    <path d="M9 9H19V14H14V19H9Z" stroke="#0EA5E9" stroke-width="2.2" stroke-linejoin="round" fill="none"/>
    <circle cx="9" cy="9" r="1.4" fill="#111827"/><circle cx="14" cy="9" r="1.4" fill="#111827"/><circle cx="19" cy="9" r="1.4" fill="#111827"/>
    <circle cx="9" cy="14" r="1.4" fill="#111827"/><circle cx="14" cy="14" r="1.4" fill="#111827"/><circle cx="19" cy="14" r="1.4" fill="#111827"/>
    <circle cx="9" cy="19" r="1.4" fill="#111827"/><circle cx="14" cy="19" r="1.4" fill="#111827"/>
  </svg>`;
}

/**
 * Premium Building a Fence artwork matching mixMatchArtworkSvg's exact viewBox & neon aesthetic:
 * Overlapping partial puzzle card + curved dashed progression path -> glowing magenta/cyan framed
 * valid closed-loop completed puzzle ("FENCE COMPLETED").
 */
export function fenceArtworkSvg({ compact = false, large = false } = {}) {
  const gid = compact ? 'fn-art-c' : large ? 'fn-art-l' : 'fn-art-f';

  function renderMiniGrid(x0, y0, cell, clues, hLines, vLines, xMarks = [], lineColor = '#00B8D9', pad = 6) {
    const w = 4 * cell + pad * 2;
    const h = 4 * cell + pad * 2;
    let out = `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" rx="5" fill="#F8FAFC"/>`;
    for (let r = 0; r <= 4; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        const lx1 = x0 + pad + c * cell, ly1 = y0 + pad + r * cell;
        out += `<line x1="${lx1}" y1="${ly1}" x2="${lx1 + cell}" y2="${ly1}" stroke="#DDE3EE" stroke-width="1.2" stroke-dasharray="2.5 2.5"/>`;
      }
    }
    for (let r = 0; r < 4; r += 1) {
      for (let c = 0; c <= 4; c += 1) {
        const lx1 = x0 + pad + c * cell, ly1 = y0 + pad + r * cell;
        out += `<line x1="${lx1}" y1="${ly1}" x2="${lx1}" y2="${ly1 + cell}" stroke="#DDE3EE" stroke-width="1.2" stroke-dasharray="2.5 2.5"/>`;
      }
    }
    for (const [r, c] of hLines) {
      const lx1 = x0 + pad + c * cell, ly1 = y0 + pad + r * cell;
      out += `<line x1="${lx1}" y1="${ly1}" x2="${lx1 + cell}" y2="${ly1}" stroke="${lineColor}" stroke-width="${cell >= 24 ? 3.2 : 2.5}" stroke-linecap="round"/>`;
    }
    for (const [r, c] of vLines) {
      const lx1 = x0 + pad + c * cell, ly1 = y0 + pad + r * cell;
      out += `<line x1="${lx1}" y1="${ly1}" x2="${lx1}" y2="${ly1 + cell}" stroke="${lineColor}" stroke-width="${cell >= 24 ? 3.2 : 2.5}" stroke-linecap="round"/>`;
    }
    for (const [k, r, c] of xMarks) {
      const mx = k === 'h' ? x0 + pad + c * cell + cell / 2 : x0 + pad + c * cell;
      const my = k === 'h' ? y0 + pad + r * cell : y0 + pad + r * cell + cell / 2;
      out += `<path d="M${mx - 3},${my - 3} L${mx + 3},${my + 3} M${mx + 3},${my - 3} L${mx - 3},${my + 3}" stroke="#E11D48" stroke-width="1.6" stroke-linecap="round"/>`;
    }
    for (let r = 0; r < 4; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        const v = clues?.[r]?.[c];
        if (v !== null && v !== undefined) {
          out += `<text x="${x0 + pad + c * cell + cell / 2}" y="${y0 + pad + r * cell + cell / 2 + 0.5}" fill="#0B0E17" font-size="${cell >= 24 ? 12.5 : 10}" font-weight="800" font-family="Space Grotesk, sans-serif" text-anchor="middle" dominant-baseline="central">${v}</text>`;
        }
      }
    }
    for (let r = 0; r <= 4; r += 1) {
      for (let c = 0; c <= 4; c += 1) {
        out += `<circle cx="${x0 + pad + c * cell}" cy="${y0 + pad + r * cell}" r="${cell >= 24 ? 2.2 : 1.7}" fill="#0B0E17"/>`;
      }
    }
    return { svg: out, w, h };
  }

  const partialClues = [
    [2, null, 2, 0],
    [2, null, null, null],
    [null, 1, null, 3],
    [null, 2, null, 2]
  ];
  const fullClues = [
    [2, 2, 2, 0],
    [2, null, 2, null],
    [2, 1, null, 3],
    [null, 2, 2, 2]
  ];
  // Verified continuous closed perimeter loop for 4x4 region:
  // row0:[1,1,0,0], row1:[1,1,1,0], row2:[0,1,1,1], row3:[0,1,1,0]
  const fullH = [[0, 0], [0, 1], [1, 2], [2, 0], [2, 3], [3, 3], [4, 1], [4, 2]];
  const fullV = [[0, 0], [0, 2], [1, 0], [1, 3], [2, 1], [2, 4], [3, 1], [3, 3]];
  const partialH = [[0, 0], [0, 1]];
  const partialV = [[0, 0], [1, 0]];
  const xMarks = [['h', 0, 3], ['v', 0, 4]];

  const gPartial = renderMiniGrid(24, 34, 21, partialClues, partialH, partialV, xMarks, '#00D2E6', 6);
  const gFull = renderMiniGrid(174, 34, 28, fullClues, fullH, fullV, [], '#00C8E8', 8);

  return `<svg class="mm-art fence-art-svg ${compact ? 'compact' : ''}" viewBox="0 0 340 210" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="${gid}-glow" cx="55%" cy="50%" r="58%">
        <stop offset="0%" stop-color="#9747FF" stop-opacity="0.34"/>
        <stop offset="50%" stop-color="#00E5F5" stop-opacity="0.18"/>
        <stop offset="100%" stop-color="#05060A" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="${gid}-beam" x1="120" y1="80" x2="180" y2="100" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#00E5F5"/>
        <stop offset="55%" stop-color="#9747FF"/>
        <stop offset="100%" stop-color="#FF29B8"/>
      </linearGradient>
    </defs>
    <rect width="340" height="210" rx="14" fill="#0B0E17"/>
    <rect width="340" height="210" rx="14" fill="url(#${gid}-glow)"/>

    <!-- Progression connector curve -->
    <path d="M126 78 C150 64, 154 90, 170 96" stroke="#00E5F5" stroke-width="1.8" stroke-dasharray="4 4" opacity="0.88"/>
    <path d="M114 142 C142 152, 152 132, 170 124" stroke="#9747FF" stroke-width="1.8" stroke-dasharray="4 4" opacity="0.82"/>

    <!-- Partial Puzzle Card (Tilted, Purple border) -->
    <g class="mm-frag-layer mm-frag-a" transform="rotate(-5 70 84)">
      <rect x="19" y="29" width="${gPartial.w + 10}" height="${gPartial.h + 10}" rx="9" fill="#101522" stroke="#9747FF" stroke-width="1.8"/>
      ${gPartial.svg}
    </g>

    <!-- Completed Fence Card (Cyan-to-Magenta gradient frame + Caption) -->
    <g class="mm-frag-layer mm-frag-merged">
      <rect x="167" y="27" width="${gFull.w + 14}" height="${gFull.h + 26}" rx="11" fill="#111626" stroke="url(#${gid}-beam)" stroke-width="2.1"/>
      ${gFull.svg}
      <text x="${167 + (gFull.w + 14) / 2}" y="${27 + gFull.h + 19}" text-anchor="middle" fill="#A1A5B3" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700" letter-spacing="1.2">FENCE COMPLETED</text>
    </g>
  </svg>`;
}
