import { splitBitmap } from './puzzle.js';
import { getSoloWords, SOLO_AVAILABLE_LEVELS } from './solo-words.js';
import { normalizeAnswer, unitLabelForLanguage } from './server/word-grid.js';

const MAX_MATCH_MS = 2 * 60 * 60 * 1000;

export function createSoloSession(options = {}, { random = Math.random, now = () => Date.now() } = {}) {
  const settings = {
    language: ['en', 'es', 'hi', 'ko'].includes(options.language) ? options.language : 'en',
    startLevel: clampInt(options.level ?? 2, 1, 10),
    wordCount: clampInt(options.wordCount ?? 10, 1, 50),
    screenCount: clampInt(options.screenCount ?? 5, 2, 10),
    screenSeconds: clampInt(options.screenSeconds ?? 2, 1, 10),
    overlapEnabled: Boolean(options.overlapEnabled),
    progressionMode: options.progressionMode === 'manual' ? 'manual' : 'auto',
    progressionInterval: clampInt(options.progressionInterval ?? 7, 1, 50),
    unsolvedSeconds: options.unsolvedSeconds === 0 ? 0 : clampInt(options.unsolvedSeconds ?? 180, 30, 600)
  };

  const availLevels = SOLO_AVAILABLE_LEVELS[settings.language] || [2];
  if (!availLevels.includes(settings.startLevel)) {
    throw new Error('Selected language and level combination is unavailable.');
  }

  const usedWords = new Set();
  const createdAt = now();
  let currentLevel = settings.startLevel;
  let nextLevel = null;
  let nextLanguage = settings.language;
  let nextScreenOverride = null;
  let progressionCounter = 0;
  let completedWords = 0;
  let solvedWords = 0;
  let skippedWords = 0;
  let score = 0;
  let phase = 'playing'; // level_announce | playing | revealed | ended
  let endReason = null;
  let endedAt = null;
  let currentRound = null;
  let roundCounter = 0;

  function pickWord(lang, lvl) {
    const pool = getSoloWords(lang, lvl).filter(w => !usedWords.has(`${lang}:${w.answer}`));
    if (!pool.length) return null;
    const picked = pool[Math.floor(random() * pool.length) % pool.length];
    usedWords.add(`${lang}:${picked.answer}`);
    return picked;
  }

  function nextAvailableLevel(lang, aboveLevel) {
    const levels = (SOLO_AVAILABLE_LEVELS[lang] || []).filter(l => l > aboveLevel);
    for (const lvl of levels) {
      if (getSoloWords(lang, lvl).some(w => !usedWords.has(`${lang}:${w.answer}`))) return lvl;
    }
    return null;
  }

  function prepareRound(announce = false) {
    const t = now();
    if (t - createdAt >= MAX_MATCH_MS) {
      phase = 'ended';
      endReason = 'completed_time_limit';
      endedAt = t;
      return;
    }
    const lang = nextLanguage || settings.language;
    const lvl = nextLevel ?? currentLevel;
    const screens = nextScreenOverride ?? settings.screenCount;
    const wordEntry = pickWord(lang, lvl);
    if (!wordEntry) {
      phase = 'ended';
      endReason = 'completed';
      endedAt = t;
      return;
    }
    currentLevel = lvl;
    settings.language = lang;
    nextLevel = null;
    nextLanguage = lang;
    nextScreenOverride = null;

    const fragments = splitBitmap(wordEntry.bitmap, screens, random, settings.overlapEnabled);
    roundCounter += 1;
    currentRound = {
      roundNumber: roundCounter,
      language: wordEntry.language,
      level: wordEntry.level,
      answer: wordEntry.answer,
      meaning: wordEntry.meaning,
      example: wordEntry.example,
      fragments,
      screenCount: fragments.length,
      startedAt: announce ? null : t,
      unsolvedDeadline: announce || settings.unsolvedSeconds === 0 ? null : t + settings.unsolvedSeconds * 1000
    };
    phase = announce ? 'level_announce' : 'playing';
  }

  prepareRound(false);

  function tick() {
    const t = now();
    if (phase === 'ended') return getState();
    if (t - createdAt >= MAX_MATCH_MS) {
      phase = 'ended';
      endReason = 'completed_time_limit';
      endedAt = t;
      return getState();
    }
    if (phase === 'playing' && currentRound?.unsolvedDeadline && t >= currentRound.unsolvedDeadline) {
      skippedWords += 1;
      phase = 'revealed';
    }
    return getState();
  }

  function startRound() {
    if (phase !== 'level_announce' || !currentRound) return getState();
    const t = now();
    currentRound.startedAt = t;
    currentRound.unsolvedDeadline = settings.unsolvedSeconds === 0 ? null : t + settings.unsolvedSeconds * 1000;
    phase = 'playing';
    return getState();
  }

  function submitGuess(rawGuess) {
    tick();
    if (phase !== 'playing' || !currentRound) return { accepted: false, correct: false, state: getState() };
    const normalizedGuess = normalizeAnswer(typeof rawGuess === 'string' ? rawGuess : '', currentRound.language);
    const normalizedTarget = normalizeAnswer(currentRound.answer, currentRound.language);
    if (normalizedGuess && normalizedGuess === normalizedTarget) {
      score += currentRound.level;
      solvedWords += 1;
      phase = 'revealed';
      return { accepted: true, correct: true, state: getState() };
    }
    score -= 1;
    return { accepted: true, correct: false, state: getState() };
  }

  function skipWord() {
    tick();
    if (phase !== 'playing' || !currentRound) return getState();
    skippedWords += 1;
    phase = 'revealed';
    return getState();
  }

  function nextWord() {
    tick();
    if (phase !== 'revealed') return getState();
    completedWords += 1;
    progressionCounter += 1;
    if (completedWords >= settings.wordCount) {
      phase = 'ended';
      endReason = 'completed';
      endedAt = now();
      return getState();
    }
    let targetLevel = nextLevel ?? currentLevel;
    const targetLang = nextLanguage || settings.language;
    if (nextLevel === null && settings.progressionMode === 'auto' && progressionCounter >= settings.progressionInterval) {
      const upgraded = nextAvailableLevel(targetLang, currentLevel);
      if (upgraded !== null) {
        targetLevel = upgraded;
        nextLevel = upgraded;
      }
      progressionCounter = 0;
    }
    const levelChanged = targetLevel !== currentLevel;
    prepareRound(levelChanged);
    return getState();
  }

  function updateNextSettings(patch = {}) {
    if (phase === 'ended') return getState();
    if (typeof patch.language === 'string' && ['en', 'es', 'hi', 'ko'].includes(patch.language)) {
      nextLanguage = patch.language;
      const avail = SOLO_AVAILABLE_LEVELS[patch.language] || [2];
        if (!avail.includes(nextLevel ?? currentLevel)) {
        nextLevel = avail.includes(2) ? 2 : avail[0];
        progressionCounter = 0;
      }
    }
    if (Number.isInteger(patch.level) && (SOLO_AVAILABLE_LEVELS[nextLanguage] || []).includes(patch.level)) {
      nextLevel = patch.level;
      if (patch.level !== currentLevel) progressionCounter = 0;
    }
    if (Number.isInteger(patch.screenCountOverride) && patch.screenCountOverride >= 2 && patch.screenCountOverride <= 10) {
      nextScreenOverride = patch.screenCountOverride;
    }
    if (patch.progressionMode === 'auto' || patch.progressionMode === 'manual') {
      settings.progressionMode = patch.progressionMode;
    }
    if (Number.isInteger(patch.progressionInterval) && patch.progressionInterval >= 1 && patch.progressionInterval <= 50) {
      settings.progressionInterval = patch.progressionInterval;
    }
    return getState();
  }

  function endMatch() {
    if (phase === 'ended') return getState();
    phase = 'ended';
    endReason = 'ended_early';
    endedAt = now();
    return getState();
  }

  function getState() {
    const t = now();
    const slide = phase === 'playing' && currentRound?.startedAt !== null
      ? Math.floor(Math.max(0, (t - currentRound.startedAt) / 1000) / settings.screenSeconds) % currentRound.screenCount
      : 0;
    return {
      mode: 'solo',
      phase,
      end_reason: endReason,
      created_at: new Date(createdAt).toISOString(),
      ended_at: endedAt ? new Date(endedAt).toISOString() : null,
      server_time: new Date(t).toISOString(),
      level: currentRound?.level ?? currentLevel,
      language: currentRound?.language ?? settings.language,
      unit_label: unitLabelForLanguage(currentRound?.language ?? settings.language),
      word_count: settings.wordCount,
      completed_words: completedWords,
      solved_words: solvedWords,
      skipped_words: skippedWords,
      screen_count: currentRound?.screenCount ?? settings.screenCount,
      screen_seconds: settings.screenSeconds,
      overlap_enabled: settings.overlapEnabled,
      progression_mode: settings.progressionMode,
      progression_interval: settings.progressionInterval,
      next_level: nextLevel,
      next_language: nextLanguage !== settings.language ? nextLanguage : null,
      next_screen_count: nextScreenOverride,
      available_levels: SOLO_AVAILABLE_LEVELS[nextLanguage || settings.language] || [2],
      score,
      slide,
      fragment: phase === 'playing' && currentRound ? currentRound.fragments[slide] : null,
      fragments: phase === 'revealed' && currentRound ? currentRound.fragments : null,
      answer: phase === 'revealed' && currentRound ? currentRound.answer : null,
      meaning: phase === 'revealed' && currentRound ? currentRound.meaning : null,
      example: phase === 'revealed' && currentRound ? currentRound.example : null,
      unsolved_deadline: currentRound?.unsolvedDeadline ? new Date(currentRound.unsolvedDeadline).toISOString() : null
    };
  }

  return Object.freeze({ tick, startRound, submitGuess, skipWord, nextWord, updateNextSettings, endMatch, getState });
}

function clampInt(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}
