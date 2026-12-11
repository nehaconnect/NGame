import { splitBitmap } from './puzzle.js';
import { wordToBitmap } from './server/word-grid.js';

// Server-only domain logic. Do not import this module into a browser bundle:
// the state contains the answer and all fragments.
export function createMatch({ roomId, hostId, players, word, bitmap, language = 'en', fragments = 5, answerSeconds = 15, random = Math.random }) {
  if (!roomId || !hostId || !Array.isArray(players) || players.length < 1 || players.length > 12 || new Set(players).size !== players.length || !players.includes(hostId)) throw new Error('Invalid players or host');
  if (typeof word !== 'string') throw new Error('Unsupported word');
  const normalizedWord = word.normalize('NFC').toLocaleUpperCase(language);
  if (Array.from(normalizedWord).length !== Array.from(word.normalize('NFC')).length) throw new Error('Unsupported word');
  const mask = bitmap ?? wordToBitmap(word, language);
  if (!/^[A-ZÁÉÍÓÚÜÑ]{2,10}$/u.test(normalizedWord)) throw new Error('Unsupported word');
  if (!Number.isInteger(answerSeconds) || answerSeconds < 5 || answerSeconds > 30) throw new Error('Invalid answer timer');
  return { roomId, hostId, players: [...players], word: normalizedWord, fragments: splitBitmap(mask, fragments, random), phase: 'playing', queue: [], answerSeconds, answerDeadline: null, scores: Object.fromEntries(players.map(id => [id, 0])), cooldowns: {}, version: 0 };
}

function startNextTurn(match, now) {
  match.answerDeadline = match.queue.length ? now + match.answerSeconds * 1000 : null;
}

// Called by a trusted scheduler or before handling a request, using server time.
// Persist the returned state atomically even if the triggering request is rejected.
export function expireAnswer(match, now) {
  if (!Number.isFinite(now)) throw new Error('Invalid time');
  if (match.phase !== 'playing' || match.answerDeadline === null || now < match.answerDeadline) return match;
  const next = structuredClone(match);
  const expired = next.queue.shift();
  next.cooldowns[expired] = now + 30000;
  startNextTurn(next, now);
  next.version++;
  return next;
}

export function act(match, { roomId, actorId, type, answer, now, expectedVersion }) {
  if (roomId !== match.roomId || !match.players.includes(actorId)) throw new Error('Forbidden');
  if (expectedVersion !== match.version) throw new Error('Stale state');
  if (!Number.isFinite(now)) throw new Error('Invalid time');
  if (match.phase === 'playing' && match.answerDeadline !== null && now >= match.answerDeadline) throw new Error('Answer deadline expired');
  const next = structuredClone(match);
  if (type === 'raise') {
    if (next.phase !== 'playing' || next.queue.includes(actorId) || (next.cooldowns[actorId] ?? 0) > now) throw new Error('Not eligible');
    next.queue.push(actorId);
    if (next.queue.length === 1) startNextTurn(next, now);
  } else if (type === 'withdraw') {
    const index = next.queue.indexOf(actorId);
    if (next.phase !== 'playing' || index < 0) throw new Error('Not queued');
    next.queue.splice(index, 1);
    if (index === 0) startNextTurn(next, now);
  } else if (type === 'answer') {
    if (next.phase !== 'playing' || next.queue[0] !== actorId || typeof answer !== 'string' || answer.length > 100) throw new Error('Not your turn');
    next.queue.shift();
    const canonical = answer.trim().normalize('NFC');
    const upper = canonical.toUpperCase();
    if (Array.from(canonical).length === Array.from(upper).length && upper === next.word.normalize('NFC').toUpperCase()) { next.scores[actorId] += next.word.length; next.phase = 'revealed'; next.queue = []; next.answerDeadline = null; }
    else { next.scores[actorId] -= 1; next.cooldowns[actorId] = now + 30000; startNextTurn(next, now); }
  } else if (type === 'skip') {
    if (next.hostId !== actorId || next.phase !== 'playing') throw new Error('Forbidden');
    next.phase = 'revealed'; next.queue = []; next.answerDeadline = null;
  } else if (type === 'end') {
    if (next.hostId !== actorId || next.phase === 'ended') throw new Error('Forbidden');
    next.phase = 'ended'; next.queue = []; next.answerDeadline = null;
  } else throw new Error('Unknown action');
  next.version++;
  return next;
}

// The transport must derive actorId from a verified session and must never
// let clients choose the time, version update, or fragment index independently.
export function playerView(match, actorId, slideIndex) {
  if (!match.players.includes(actorId)) throw new Error('Forbidden');
  if (!Number.isInteger(slideIndex) || slideIndex < 0 || slideIndex >= match.fragments.length) throw new Error('Invalid slide');
  return { roomId: match.roomId, phase: match.phase, hostId: match.hostId, scores: { ...match.scores }, queue: [...match.queue], cooldowns: { ...match.cooldowns }, answerDeadline: match.answerDeadline, version: match.version, fragment: match.phase === 'playing' ? match.fragments[slideIndex].map(row => [...row]) : null, answer: match.phase === 'revealed' || match.phase === 'ended' ? match.word : null };
}
