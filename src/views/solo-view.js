import { createSoloSession } from '../solo-engine.js';
import { SOLO_AVAILABLE_LEVELS, getSoloWords } from '../solo-words.js';
import { mountMatchView } from '../match-view.js';
import { icon, mixMatchArtworkSvg } from '../icons.js';
import { esc } from '../escape.js';

const LANGS = [
  { code: 'en', label: 'English (L1–L10)' },
  { code: 'es', label: 'Español (L1–L10)' },
  { code: 'hi', label: 'हिन्दी (L1–L5 akshara)' },
  { code: 'ko', label: '한국어 (L1–L5 syllable)' }
];

function countMaskFilled(mask) {
  let n = 0;
  for (const row of mask || []) for (const cell of row || []) if (cell) n += 1;
  return n;
}

export function mountSoloView(container, {
  username,
  isGuest,
  preferredInput = 'keyboard',
  onChangePreferredInput,
  onOpenRules,
  onBack,
  onMatchFinished
}) {
  let disposed = false;
  let disposeMatch = () => {};
  let recordedCurrent = false;

  const cfg = {
    language: 'en',
    level: 2, // Preserve Level 2 default unless player explicitly selects Level 1
    wordCount: 10,
    screenCount: 5,
    screenSeconds: 2,
    overlapEnabled: false,
    progressionMode: 'auto',
    progressionInterval: 7,
    unsolvedSeconds: 180
  };

  function getMaxSafeScreens(lang, lvl, overlap) {
    if (overlap) return 10;
    const pool = getSoloWords(lang, lvl);
    if (!pool.length) return 10;
    const minFilled = Math.min(...pool.map(w => countMaskFilled(w.bitmap)));
    return Math.max(2, Math.min(10, minFilled));
  }

  function renderSetup() {
    disposeMatch();
    disposeMatch = () => {};
    const avail = SOLO_AVAILABLE_LEVELS[cfg.language] || [2];
    if (!avail.includes(cfg.level)) cfg.level = avail.includes(2) ? 2 : avail[0];
    const maxSafeScreens = getMaxSafeScreens(cfg.language, cfg.level, cfg.overlapEnabled);
    const impossibleScreens = !cfg.overlapEnabled && cfg.screenCount > maxSafeScreens;

    container.innerHTML = `
      <section style="max-width: 820px; width: 100%; margin: 0 auto;">
        <div style="margin-bottom: 12px; display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap;">
          <button class="btn btn-ghost btn-sm" type="button" id="solo-back-btn">← Back to Mix &amp; Match</button>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <button class="btn btn-ghost btn-sm" type="button" id="solo-rules-btn">${icon('help')} Game Rules</button>
            <span class="tag ${isGuest ? 'tag-purple' : 'tag-cyan'}">
              ${isGuest ? 'Guest Solo · Local Score Only' : 'Registered Solo · Counts to Solo Lifetime Score'}
            </span>
          </div>
        </div>

        <div class="panel panel-cyan">
          <div style="display:grid;grid-template-columns:minmax(0,1fr) 210px;gap:16px;align-items:center;margin-bottom:14px;">
            <div>
              <span class="eyebrow">Solo Practice</span>
              <h1 style="margin:6px 0 6px;font-size:28px;">Configure Solo Match</h1>
              <p class="muted small" style="margin:0;">Single-player rounds use the real word-mask fragment engine. Type or handwrite with GlideWrite whenever ready.</p>
            </div>
            <div class="solo-art-thumb">${mixMatchArtworkSvg(true)}</div>
          </div>

          <div class="field">
            <span class="field-label">Language</span>
            <div class="segmented">
              ${LANGS.map(l => `<button type="button" class="seg-btn ${cfg.language === l.code ? 'active' : ''}" data-slang="${l.code}">${esc(l.label)}</button>`).join('')}
            </div>
          </div>

          <div class="field">
            <span class="field-label">Starting Level (Level 2 default · Level 1 uses single characters)</span>
            <div class="segmented" style="flex-wrap:wrap;">
              ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(lvl => {
                const ok = avail.includes(lvl);
                return `<button type="button" class="seg-btn ${cfg.level === lvl ? 'active' : ''}" data-slvl="${lvl}" ${ok ? '' : 'disabled title="Unavailable for selected language"'} style="min-width:52px;">L${lvl}</button>`;
              }).join('')}
            </div>
            <div class="small muted" style="margin-top:6px;">
              ${cfg.level === 1 ? 'L1 active: 1-character letters / aksharas / Hangul syllables.' : `L${cfg.level}: ${cfg.level}-unit words.`}
              ${cfg.language === 'hi' || cfg.language === 'ko' ? ' · Levels 6–10 unavailable in this script.' : ''}
            </div>
          </div>

          <div class="settings-grid">
            <div class="field"><label class="field-label" for="solo-wc">Words (1–50)</label><input class="input" id="solo-wc" type="number" min="1" max="50" value="${cfg.wordCount}" /></div>
            <div class="field">
              <label class="field-label" for="solo-sc">Fragment Screens (2–${maxSafeScreens})</label>
              <input class="input" id="solo-sc" type="number" min="2" max="10" value="${cfg.screenCount}" />
              ${impossibleScreens ? `<div class="small" style="color:var(--error);margin-top:4px;">Max ${maxSafeScreens} screens without overlap for L${cfg.level}.</div>` : ''}
            </div>
            <div class="field"><label class="field-label" for="solo-ss">Screen Duration (1–10s)</label><input class="input" id="solo-ss" type="number" min="1" max="10" value="${cfg.screenSeconds}" /></div>
            <div class="field"><label class="field-label" for="solo-unsolved">Word Timeout (30–600s, 0 = Off)</label><input class="input" id="solo-unsolved" type="number" min="0" max="600" value="${cfg.unsolvedSeconds}" /></div>
          </div>

          <div class="settings-grid">
            <div class="field">
              <span class="field-label">Progression</span>
              <div class="segmented">
                <button type="button" class="seg-btn ${cfg.progressionMode === 'auto' ? 'active' : ''}" data-spmode="auto">Auto</button>
                <button type="button" class="seg-btn ${cfg.progressionMode === 'manual' ? 'active' : ''}" data-spmode="manual">Manual</button>
              </div>
              ${cfg.progressionMode === 'auto' ? `
                <div class="segmented" style="margin-top:8px;">
                  ${[5, 7, 10].map(n => `<button type="button" class="seg-btn ${cfg.progressionInterval === n ? 'active' : ''}" data-spint="${n}">Every ${n}</button>`).join('')}
                </div>
              ` : ''}
            </div>

            <div class="field">
              <div class="toggle-row" style="border-bottom:0;padding:4px 0;">
                <div><strong>Fragment Overlap</strong><div class="small muted">Share boundary cells inside the word mask.</div></div>
                <button class="switch" type="button" role="switch" id="solo-overlap" aria-checked="${cfg.overlapEnabled}"><span class="switch-knob"></span></button>
              </div>
            </div>
          </div>

          <div class="controls-bar">
            <button class="btn btn-cyan" type="button" id="solo-start-btn" ${impossibleScreens ? 'disabled' : ''}>${icon('play')} Start Solo Match</button>
          </div>
        </div>
      </section>
    `;

    container.querySelector('#solo-back-btn').addEventListener('click', onBack);
    container.querySelector('#solo-rules-btn').addEventListener('click', onOpenRules);
    container.querySelectorAll('[data-slang]').forEach(b => b.addEventListener('click', () => { cfg.language = b.dataset.slang; renderSetup(); }));
    container.querySelectorAll('[data-slvl]').forEach(b => b.addEventListener('click', () => { cfg.level = Number(b.dataset.slvl); renderSetup(); }));
    container.querySelectorAll('[data-spmode]').forEach(b => b.addEventListener('click', () => { cfg.progressionMode = b.dataset.spmode; renderSetup(); }));
    container.querySelectorAll('[data-spint]').forEach(b => b.addEventListener('click', () => { cfg.progressionInterval = Number(b.dataset.spint); renderSetup(); }));
    container.querySelector('#solo-overlap').addEventListener('click', () => { cfg.overlapEnabled = !cfg.overlapEnabled; renderSetup(); });
    container.querySelector('#solo-sc')?.addEventListener('input', e => {
      const val = Math.trunc(Number(e.target.value));
      if (Number.isFinite(val)) {
        cfg.screenCount = Math.max(2, Math.min(10, val));
        const btn = container.querySelector('#solo-start-btn');
        if (btn) btn.disabled = !cfg.overlapEnabled && cfg.screenCount > maxSafeScreens;
      }
    });
    container.querySelector('#solo-start-btn').addEventListener('click', () => {
      const clamp = (v, min, max, d) => {
        const n = Math.trunc(Number(v));
        return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : d;
      };
      cfg.wordCount = clamp(container.querySelector('#solo-wc').value, 1, 50, 10);
      cfg.screenCount = clamp(container.querySelector('#solo-sc').value, 2, maxSafeScreens, Math.min(5, maxSafeScreens));
      cfg.screenSeconds = clamp(container.querySelector('#solo-ss').value, 1, 10, 2);
      cfg.unsolvedSeconds = Number(container.querySelector('#solo-unsolved').value);
      startMatch();
    });
  }

  function startMatch() {
    recordedCurrent = false;
    const session = createSoloSession(cfg);
    let version = 0;

    function formatRound() {
      const s = session.tick();
      if (s.phase === 'ended' && !recordedCurrent) {
        recordedCurrent = true;
        const startMs = Date.parse(s.created_at);
        const endMs = Date.parse(s.ended_at || s.server_time);
        onMatchFinished({
          language: s.language,
          start_level: cfg.level,
          word_count: s.word_count,
          solved_words: s.solved_words,
          skipped_words: s.skipped_words,
          score: s.score,
          completed: s.end_reason === 'completed' || s.end_reason === 'completed_time_limit',
          end_reason: s.end_reason || 'completed',
          duration_seconds: Math.max(0, Math.floor((endMs - startMs) / 1000))
        });
      }
      return {
        ...s,
        version,
        is_host: true,
        players: [{ username, score: s.score, is_you: true, is_host: true, active: true }],
        queue: [],
        activity: [],
        winner: null,
        tie_breaker: false
      };
    }

    const soloAdapter = {
      getRound: async () => formatRound(),
      action: async (_id, _v, type, answer) => {
        version += 1;
        if (type === 'answer') session.submitGuess(answer);
        else if (type === 'skip') session.skipWord();
        else if (type === 'end') session.endMatch();
        return { version };
      },
      nextWord: async () => { version += 1; session.nextWord(); return { ok: true }; },
      startRound: async () => { version += 1; session.startRound(); return { ok: true }; },
      updateMatchSettings: async (_id, patch) => {
        version += 1;
        session.updateNextSettings({
          language: patch.language,
          level: patch.level,
          screenCountOverride: patch.screen_count_override
        });
        return { ok: true };
      },
      endMatch: async () => { version += 1; session.endMatch(); return { ok: true }; }
    };

    container.innerHTML = '<div id="solo-match-mount"></div>';
    const mount = container.querySelector('#solo-match-mount');
    disposeMatch = mountMatchView(mount, soloAdapter, 'solo-local', {
      pollMs: Math.max(500, cfg.screenSeconds * 500),
      isHost: true,
      isSolo: true,
      preferredInput,
      onChangePreferredInput,
      onOpenRules,
      onReturn: () => { if (!disposed) onBack(); },
      onRematch: () => { if (!disposed) startMatch(); }
    });
  }

  renderSetup();
  return () => { disposed = true; disposeMatch(); };
}
