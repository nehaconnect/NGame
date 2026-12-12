import { esc } from '../escape.js';

/** Pure Devanagari script layout keys (no answer hints or word suggestions). */
export const HINDI_VOWELS = ['अ', 'आ', 'इ', 'ई', 'उ', 'ऊ', 'ऋ', 'ए', 'ऐ', 'ओ', 'औ', 'अं', 'अः'];
export const HINDI_MATRAS = ['ा', 'ि', 'ी', 'ु', 'ू', 'ृ', 'े', 'ै', 'ो', 'ौ', 'ं', 'ँ', 'ः', '्', '़'];
export const HINDI_CONSONANTS = [
  'क', 'ख', 'ग', 'घ', 'ङ',
  'च', 'छ', 'ज', 'झ', 'ञ',
  'ट', 'ठ', 'ड', 'ढ', 'ण',
  'त', 'थ', 'द', 'ध', 'न',
  'प', 'फ', 'ब', 'भ', 'म',
  'य', 'र', 'ल', 'व', 'श',
  'ष', 'स', 'ह', 'क्ष', 'त्र',
  'ज्ञ', 'ड़', 'ढ़'
];

export const SPANISH_ACCENTS = ['Á', 'É', 'Í', 'Ó', 'Ú', 'Ü', 'Ñ', 'á', 'é', 'í', 'ó', 'ú', 'ü', 'ñ'];

// Standard Hangul Jamo tables for optional clickable Korean IME helper
const KO_CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const KO_JUNG = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ'];
const KO_JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const KO_COMPOUND_JUNG = { 'ㅗㅏ': 'ㅘ', 'ㅗㅐ': 'ㅙ', 'ㅗㅣ': 'ㅚ', 'ㅜㅓ': 'ㅝ', 'ㅜㅔ': 'ㅞ', 'ㅜㅣ': 'ㅟ', 'ㅡㅣ': 'ㅢ' };
const KO_COMPOUND_JONG = { 'ㄱㅅ': 'ㄳ', 'ㄴㅈ': 'ㄵ', 'ㄴㅎ': 'ㄶ', 'ㄹㄱ': 'ㄺ', 'ㄹㅁ': 'ㄻ', 'ㄹㅂ': 'ㄼ', 'ㄹㅅ': 'ㄽ', 'ㄹㅌ': 'ㄾ', 'ㄹㅍ': 'ㄿ', 'ㄹㅎ': 'ㅀ', 'ㅂㅅ': 'ㅄ' };

export const KOREAN_BASIC_CHO = KO_CHO;
export const KOREAN_BASIC_JUNG = ['ㅏ', 'ㅑ', 'ㅓ', 'ㅕ', 'ㅗ', 'ㅛ', 'ㅜ', 'ㅠ', 'ㅡ', 'ㅣ', 'ㅐ', 'ㅔ'];

/** Insert text at the current caret/selection in an <input>, or append if unfocused. */
export function insertAtCursor(inputEl, text) {
  if (!inputEl) return '';
  const val = inputEl.value || '';
  const start = Number.isInteger(inputEl.selectionStart) ? inputEl.selectionStart : val.length;
  const end = Number.isInteger(inputEl.selectionEnd) ? inputEl.selectionEnd : val.length;
  const next = val.slice(0, start) + text + val.slice(end);
  inputEl.value = next;
  const nextPos = start + text.length;
  try {
    inputEl.focus({ preventScroll: true });
    inputEl.setSelectionRange(nextPos, nextPos);
  } catch { /* ignore */ }
  inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  return next;
}

/** Remove one Unicode code point / character immediately before cursor cleanly. */
export function backspaceAtCursor(inputEl) {
  if (!inputEl) return '';
  const val = inputEl.value || '';
  const start = Number.isInteger(inputEl.selectionStart) ? inputEl.selectionStart : val.length;
  const end = Number.isInteger(inputEl.selectionEnd) ? inputEl.selectionEnd : val.length;
  if (start !== end) {
    const next = val.slice(0, start) + val.slice(end);
    inputEl.value = next;
    try { inputEl.focus({ preventScroll: true }); inputEl.setSelectionRange(start, start); } catch { /* ignore */ }
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    return next;
  }
  if (start <= 0) return val;
  const chars = Array.from(val.slice(0, start));
  chars.pop();
  const prefix = chars.join('');
  const next = prefix + val.slice(start);
  inputEl.value = next;
  try { inputEl.focus({ preventScroll: true }); inputEl.setSelectionRange(prefix.length, prefix.length); } catch { /* ignore */ }
  inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  return next;
}

/** Compose Hangul Jamo input cleanly at the cursor using standard Unicode arithmetic. */
export function insertHangulJamo(inputEl, jamo) {
  if (!inputEl) return;
  const val = inputEl.value || '';
  const pos = Number.isInteger(inputEl.selectionStart) ? inputEl.selectionStart : val.length;
  const endPos = Number.isInteger(inputEl.selectionEnd) ? inputEl.selectionEnd : val.length;
  if (pos !== endPos || pos === 0) {
    insertAtCursor(inputEl, jamo);
    return;
  }

  const prev = val[pos - 1];
  const prevCode = prev.charCodeAt(0);
  const isSyllable = prevCode >= 0xAC00 && prevCode <= 0xD7A3;
  const isJung = KO_JUNG.includes(jamo);
  const isCho = KO_CHO.includes(jamo);

  // Case 1: previous char is a Cho consonant and new jamo is a vowel -> form CV syllable
  if (!isSyllable && KO_CHO.includes(prev) && isJung) {
    const l = KO_CHO.indexOf(prev);
    const v = KO_JUNG.indexOf(jamo);
    const syl = String.fromCharCode(0xAC00 + (l * 21 + v) * 28);
    replaceBeforeCursor(inputEl, 1, syl);
    return;
  }

  if (isSyllable) {
    const offset = prevCode - 0xAC00;
    const l = Math.floor(offset / 588);
    const v = Math.floor((offset % 588) / 28);
    const t = offset % 28;

    // Case 2: CV + medial vowel -> compound vowel if valid (e.g. 고 + ㅏ -> 과)
    if (t === 0 && isJung) {
      const mergedV = KO_COMPOUND_JUNG[KO_JUNG[v] + jamo];
      if (mergedV) {
        const syl = String.fromCharCode(0xAC00 + (l * 21 + KO_JUNG.indexOf(mergedV)) * 28);
        replaceBeforeCursor(inputEl, 1, syl);
        return;
      }
    }

    // Case 3: CV + final consonant -> CVC
    if (t === 0 && isCho && KO_JONG.includes(jamo)) {
      const syl = String.fromCharCode(0xAC00 + (l * 21 + v) * 28 + KO_JONG.indexOf(jamo));
      replaceBeforeCursor(inputEl, 1, syl);
      return;
    }

    // Case 4: CVC + vowel -> split trailing consonant into next CV syllable! (e.g. 살 + ㅏ -> 사라)
    if (t > 0 && isJung) {
      const trail = KO_JONG[t];
      const nextL = KO_CHO.indexOf(trail);
      if (nextL >= 0) {
        const prevCleared = String.fromCharCode(0xAC00 + (l * 21 + v) * 28);
        const nextSyl = String.fromCharCode(0xAC00 + (nextL * 21 + KO_JUNG.indexOf(jamo)) * 28);
        replaceBeforeCursor(inputEl, 1, prevCleared + nextSyl);
        return;
      }
    }

    // Case 5: CVC + another consonant -> compound batchim if valid (e.g. ㄷㅏㄹ + ㄱ -> 닭)
    if (t > 0 && isCho) {
      const mergedT = KO_COMPOUND_JONG[KO_JONG[t] + jamo];
      if (mergedT) {
        const syl = String.fromCharCode(0xAC00 + (l * 21 + v) * 28 + KO_JONG.indexOf(mergedT));
        replaceBeforeCursor(inputEl, 1, syl);
        return;
      }
    }
  }

  insertAtCursor(inputEl, jamo);
}

function replaceBeforeCursor(inputEl, count, replacement) {
  const val = inputEl.value || '';
  const pos = Number.isInteger(inputEl.selectionStart) ? inputEl.selectionStart : val.length;
  const next = val.slice(0, pos - count) + replacement + val.slice(pos);
  const nextPos = pos - count + replacement.length;
  inputEl.value = next;
  try {
    inputEl.focus({ preventScroll: true });
    inputEl.setSelectionRange(nextPos, nextPos);
  } catch { /* ignore */ }
  inputEl.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Pure rule-based Roman-to-Hindi (Devanagari) phonetic transliterator.
 * Returns ranked general phonetic interpretations (no secret-word lookup or dictionary hints).
 * Example: 'ghar' -> ['घर', 'घार'], 'paani' -> ['पानी', 'पनी']
 */
const HI_PHONE_CONSONANTS = [
  ['ksh', ['क्ष']], ['gya', ['ज्ञ']], ['gy', ['ज्ञ']], ['tr', ['त्र']],
  ['chh', ['छ']], ['kh', ['ख']], ['gh', ['घ']], ['ch', ['च']], ['jh', ['झ']],
  ['th', ['थ', 'ठ']], ['dh', ['ध', 'ढ']], ['ph', ['फ']], ['bh', ['भ']], ['sh', ['श', 'ष']],
  ['ng', ['ङ', 'ंग']], ['nj', ['ञ']], ['nk', ['ंक']],
  ['k', ['क']], ['g', ['ग']], ['c', ['च', 'क']], ['j', ['ज']],
  ['t', ['त', 'ट']], ['d', ['द', 'ड']], ['n', ['न', 'ण']],
  ['p', ['प']], ['f', ['फ']], ['b', ['ब']], ['m', ['म']],
  ['y', ['य']], ['r', ['र', 'ड़']], ['l', ['ल']], ['v', ['व']], ['w', ['व']],
  ['s', ['स']], ['h', ['ह']], ['z', ['ज़']], ['q', ['क']]
];

const HI_PHONE_VOWELS = [
  ['aa', [{ indep: 'आ', matra: 'ा' }]],
  ['ee', [{ indep: 'ई', matra: 'ी' }]],
  ['ii', [{ indep: 'ई', matra: 'ी' }]],
  ['oo', [{ indep: 'ऊ', matra: 'ू' }]],
  ['uu', [{ indep: 'ऊ', matra: 'ू' }]],
  ['ai', [{ indep: 'ऐ', matra: 'ै' }]],
  ['au', [{ indep: 'औ', matra: 'ौ' }]],
  ['ou', [{ indep: 'औ', matra: 'ौ' }]],
  ['ri', [{ indep: 'ऋ', matra: 'ृ' }]],
  ['a', [{ indep: 'अ', matra: '' }, { indep: 'आ', matra: 'ा' }]],
  ['i', [{ indep: 'इ', matra: 'ि' }, { indep: 'ई', matra: 'ी' }]],
  ['u', [{ indep: 'उ', matra: 'ु' }, { indep: 'ऊ', matra: 'ू' }]],
  ['e', [{ indep: 'ए', matra: 'े' }]],
  ['o', [{ indep: 'ओ', matra: 'ो' }]]
];

export function transliterateRomanToHindi(romanText, maxResults = 5) {
  const raw = String(romanText || '').trim().toLowerCase();
  if (!raw || !/[a-z]/.test(raw)) return [];

  const tokens = raw.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const parts = tokens.map(t => transliterateSingleWord(t, 2));
    return parts.every(p => p.length) ? [parts.map(p => p[0]).join(' ')] : [];
  }
  return transliterateSingleWord(tokens[0], maxResults);
}

function transliterateSingleWord(word, maxResults) {
  let beams = [{ out: '', pendingConsonant: false, cost: 0 }];
  let i = 0;

  while (i < word.length) {
    const slice = word.slice(i);

    // Handle trailing nasal shorthand 'n'/'m' after vowel cleanly when followed by consonant
    let matchedC = null;
    for (const [pat, list] of HI_PHONE_CONSONANTS) {
      if (slice.startsWith(pat)) { matchedC = [pat, list]; break; }
    }
    let matchedV = null;
    for (const [pat, list] of HI_PHONE_VOWELS) {
      if (slice.startsWith(pat)) { matchedV = [pat, list]; break; }
    }

    // Prefer longest match first; if vowel matches longer or no consonant, consume vowel
    if (matchedV && (!matchedC || matchedV[0].length > matchedC[0].length)) {
      const [pat, opts] = matchedV;
      const next = [];
      for (const b of beams) {
        opts.forEach((opt, idx) => {
          next.push({
            out: b.out + (b.pendingConsonant ? opt.matra : opt.indep),
            pendingConsonant: false,
            cost: b.cost + idx * 0.4
          });
        });
      }
      beams = pruneBeams(next);
      i += pat.length;
    } else if (matchedC) {
      const [pat, opts] = matchedC;
      const next = [];
      for (const b of beams) {
        opts.forEach((cons, idx) => {
          if (b.pendingConsonant) {
            // Either half-letter conjunct (halant) or implicit schwa between consonants
            next.push({ out: b.out + '्' + cons, pendingConsonant: true, cost: b.cost + idx * 0.5 + 0.15 });
            next.push({ out: b.out + cons, pendingConsonant: true, cost: b.cost + idx * 0.5 + 0.05 });
          } else {
            next.push({ out: b.out + cons, pendingConsonant: true, cost: b.cost + idx * 0.5 });
          }
        });
      }
      beams = pruneBeams(next);
      i += pat.length;
    } else {
      // Unknown symbol (space/number/punctuation) passes through
      const ch = word[i];
      beams = beams.map(b => ({ out: b.out + ch, pendingConsonant: false, cost: b.cost }));
      i += 1;
    }
  }

  const seen = new Set();
  const out = [];
  for (const b of beams.sort((a, b) => a.cost - b.cost)) {
    if (!seen.has(b.out)) {
      seen.add(b.out);
      out.push(b.out);
      if (out.length >= maxResults) break;
    }
  }
  return out;
}

function pruneBeams(list) {
  const bestByOut = new Map();
  for (const item of list) {
    const key = `${item.out}|${item.pendingConsonant ? 1 : 0}`;
    const prev = bestByOut.get(key);
    if (!prev || item.cost < prev.cost) bestByOut.set(key, item);
  }
  return Array.from(bestByOut.values()).sort((a, b) => a.cost - b.cost).slice(0, 10);
}

/**
 * Attach IME composition protection to an <input> element so pressing Enter during
 * Korean Hangul or Hindi IME composition never prematurely submits an unfinished answer.
 */
export function attachImeEnterGuard(inputEl, onSubmit) {
  if (!inputEl || typeof onSubmit !== 'function') return () => {};
  let composing = false;
  const onStart = () => { composing = true; };
  const onEnd = () => { setTimeout(() => { composing = false; }, 0); };
  const onKeyDown = e => {
    if (e.key === 'Enter') {
      if (composing || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      onSubmit();
    }
  };
  inputEl.addEventListener('compositionstart', onStart);
  inputEl.addEventListener('compositionend', onEnd);
  inputEl.addEventListener('keydown', onKeyDown);
  return () => {
    inputEl.removeEventListener?.('compositionstart', onStart);
    inputEl.removeEventListener?.('compositionend', onEnd);
    inputEl.removeEventListener?.('keydown', onKeyDown);
  };
}

/**
 * Render language-specific virtual keyboard HTML directly below the answer input.
 */
export function renderLanguageKeyboardHtml(language, state = {}) {
  if (language === 'hi') {
    const mode = state.hindiMode === 'phonetic' ? 'phonetic' : 'keys';
    const roman = state.romanBuffer || '';
    const phoneticCandidates = mode === 'phonetic' ? transliterateRomanToHindi(roman) : [];

    return `
      <div class="vkbd-panel panel" id="hindi-virtual-kbd" role="region" aria-label="Hindi Devanagari virtual keyboard">
        <div class="vkbd-header">
          <div class="filter-pills">
            <button type="button" class="filter-pill ${mode === 'keys' ? 'active' : ''}" data-hk-tab="keys">Devanagari Keys</button>
            <button type="button" class="filter-pill ${mode === 'phonetic' ? 'active' : ''}" data-hk-tab="phonetic">Phonetic (Roman → हिन्दी)</button>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-ghost btn-sm" data-hk-act="space">Space</button>
            <button type="button" class="btn btn-ghost btn-sm" data-hk-act="backspace">⌫ Backspace</button>
            <button type="button" class="btn btn-ghost btn-sm" data-hk-act="clear">Clear</button>
          </div>
        </div>

        ${mode === 'phonetic' ? `
          <div class="vkbd-phonetic">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <input class="input input-compact" id="hk-phonetic-input" type="text"
                placeholder="Type Roman Hindi e.g. ghar, paani, namaste…"
                value="${esc(roman)}" autocomplete="off" style="flex:1;min-width:190px;" />
              <span class="small muted">Tap candidate to insert:</span>
            </div>
            <div class="gw-suggestions" style="margin-top:8px;">
              ${phoneticCandidates.length
                ? phoneticCandidates.map((cand, i) => `
                  <button type="button" class="gw-chip ${i === 0 ? 'primary' : ''}" data-hk-insert="${esc(cand)}" data-hk-clear-roman="1">${esc(cand)}</button>
                `).join('')
                : '<span class="small muted">Type letters like <span class="mono">ghar</span> → <span lang="hi">घर</span></span>'}
            </div>
          </div>
        ` : `
          <div class="vkbd-rows">
            <div class="vkbd-group">
              <span class="vkbd-label">Vowels</span>
              <div class="vkbd-keys">
                ${HINDI_VOWELS.map(ch => `<button type="button" class="vkbd-key vowel" data-hk-key="${esc(ch)}" lang="hi">${esc(ch)}</button>`).join('')}
              </div>
            </div>
            <div class="vkbd-group">
              <span class="vkbd-label">Matras &amp; Signs (Halant ् · Anusvara ं · Chandrabindu ँ)</span>
              <div class="vkbd-keys">
                ${HINDI_MATRAS.map(ch => `<button type="button" class="vkbd-key matra" data-hk-key="${esc(ch)}" lang="hi">${esc(ch)}</button>`).join('')}
              </div>
            </div>
            <div class="vkbd-group">
              <span class="vkbd-label">Consonants &amp; Conjuncts</span>
              <div class="vkbd-keys">
                ${HINDI_CONSONANTS.map(ch => `<button type="button" class="vkbd-key" data-hk-key="${esc(ch)}" lang="hi">${esc(ch)}</button>`).join('')}
              </div>
            </div>
          </div>
        `}
      </div>
    `;
  }

  if (language === 'es') {
    return `
      <div class="vkbd-panel panel vkbd-compact" id="es-accent-strip" role="region" aria-label="Spanish accented letters">
        <div class="vkbd-group" style="margin:0;">
          <span class="vkbd-label">Español Shortcuts</span>
          <div class="vkbd-keys">
            ${SPANISH_ACCENTS.map(ch => `<button type="button" class="vkbd-key" data-hk-key="${esc(ch)}" lang="es">${esc(ch)}</button>`).join('')}
            <button type="button" class="vkbd-key vkbd-fn" data-hk-act="backspace">⌫</button>
          </div>
        </div>
      </div>
    `;
  }

  if (language === 'ko') {
    return `
      <div class="vkbd-panel panel vkbd-compact" id="ko-jamo-kbd" role="region" aria-label="Korean Hangul helper">
        <div class="vkbd-header" style="margin-bottom:6px;">
          <span class="small muted">Korean IME supported · Optional Hangul Jamo Builder (auto-composes syllables):</span>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-ghost btn-sm" data-hk-act="backspace">⌫</button>
            <button type="button" class="btn btn-ghost btn-sm" data-hk-act="clear">Clear</button>
          </div>
        </div>
        <div class="vkbd-keys" style="margin-bottom:6px;">
          ${KOREAN_BASIC_CHO.map(ch => `<button type="button" class="vkbd-key" data-ko-jamo="${esc(ch)}" lang="ko">${esc(ch)}</button>`).join('')}
        </div>
        <div class="vkbd-keys">
          ${KOREAN_BASIC_JUNG.map(ch => `<button type="button" class="vkbd-key vowel" data-ko-jamo="${esc(ch)}" lang="ko">${esc(ch)}</button>`).join('')}
        </div>
      </div>
    `;
  }

  return '';
}

/** Bind interactions inside the rendered virtual keyboard onto #answer-input. */
export function wireLanguageKeyboard(rootEl, inputEl, state, onRerender) {
  if (!rootEl || !inputEl) return;

  rootEl.querySelectorAll('[data-hk-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.hindiMode = btn.dataset.hkTab;
      onRerender();
    });
  });

  rootEl.querySelectorAll('[data-hk-key]').forEach(btn => {
    btn.addEventListener('click', () => insertAtCursor(inputEl, btn.dataset.hkKey));
  });

  rootEl.querySelectorAll('[data-ko-jamo]').forEach(btn => {
    btn.addEventListener('click', () => insertHangulJamo(inputEl, btn.dataset.koJamo));
  });

  rootEl.querySelectorAll('[data-hk-act]').forEach(btn => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.hkAct;
      if (act === 'space') insertAtCursor(inputEl, ' ');
      else if (act === 'backspace') backspaceAtCursor(inputEl);
      else if (act === 'clear') {
        inputEl.value = '';
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        inputEl.focus({ preventScroll: true });
      }
    });
  });

  const phoneInput = rootEl.querySelector('#hk-phonetic-input');
  if (phoneInput) {
    phoneInput.addEventListener('input', () => {
      state.romanBuffer = phoneInput.value;
      const box = rootEl.querySelector('.vkbd-phonetic .gw-suggestions');
      if (box) {
        const cands = transliterateRomanToHindi(state.romanBuffer);
        box.innerHTML = cands.length
          ? cands.map((c, i) => `<button type="button" class="gw-chip ${i === 0 ? 'primary' : ''}" data-hk-insert="${esc(c)}" data-hk-clear-roman="1">${esc(c)}</button>`).join('')
          : '<span class="small muted">Type letters like <span class="mono">ghar</span> → <span lang="hi">घर</span></span>';
        bindPhoneticInserts();
      }
    });
  }

  function bindPhoneticInserts() {
    rootEl.querySelectorAll('[data-hk-insert]').forEach(btn => {
      btn.addEventListener('click', () => {
        insertAtCursor(inputEl, btn.dataset.hkInsert);
        if (btn.dataset.hkClearRoman) {
          state.romanBuffer = '';
          const ph = rootEl.querySelector('#hk-phonetic-input');
          if (ph) ph.value = '';
        }
      });
    });
  }
  bindPhoneticInserts();
}
