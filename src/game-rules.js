import { splitBitmap } from './puzzle.js';

// Server-only domain logic. Do not import this module into a browser bundle:
// the state contains the answer and all fragments.
export function createMatch({ roomId, hostId, players, word, bitmap, fragments = 5, random = Math.random }) {
  if (!roomId || !hostId || !Array.isArray(players) || players.length < 1 || players.length > 8 || new Set(players).size !== players.length || !players.includes(hostId)) throw new Error('Invalid players or host');
  if (typeof word !== 'string' || !/^[A-Z]{2,10}$/.test(word)) throw new Error('Unsupported word');
  return { roomId, hostId, players: [...players], word, fragments: splitBitmap(bitmap, fragments, random), phase: 'playing', queue: [], scores: Object.fromEntries(players.map(id => [id, 0])), cooldowns: {}, version: 0 };
}

export function act(match, { roomId, actorId, type, answer, now, expectedVersion }) {
  if (roomId !== match.roomId || !match.players.includes(actorId)) throw new Error('Forbidden');
  if (expectedVersion !== match.version) throw new Error('Stale state');
  if (!Number.isFinite(now)) throw new Error('Invalid time');
  const next = structuredClone(match);
  if (type === 'raise') {
    if (next.phase !== 'playing' || next.queue.includes(actorId) || (next.cooldowns[actorId] ?? 0) > now) throw new Error('Not eligible');
    next.queue.push(actorId);
  } else if (type === 'answer') {
    if (next.phase !== 'playing' || next.queue[0] !== actorId || typeof answer !== 'string' || answer.length > 100) throw new Error('Not your turn');
    next.queue.shift();
    if (answer.trim().toUpperCase() === next.word) { next.scores[actorId] += next.word.length; next.phase = 'revealed'; next.queue = []; }
    else { next.scores[actorId] = Math.max(0, next.scores[actorId] - 1); next.cooldowns[actorId] = now + 30000; }
  } else if (type === 'skip') {
    if (next.hostId !== actorId || next.phase !== 'playing') throw new Error('Forbidden');
    next.phase = 'revealed'; next.queue = [];
  } else if (type === 'end') {
    if (next.hostId !== actorId || next.phase === 'ended') throw new Error('Forbidden');
    next.phase = 'ended'; next.queue = [];
  } else throw new Error('Unknown action');
  next.version++;
  return next;
}

// The transport must derive actorId from a verified session and must never
// let clients choose the time, version update, or fragment index independently.
export function playerView(match, actorId, slideIndex) {
  if (!match.players.includes(actorId)) throw new Error('Forbidden');
  if (!Number.isInteger(slideIndex) || slideIndex < 0 || slideIndex >= match.fragments.length) throw new Error('Invalid slide');
  return { roomId: match.roomId, phase: match.phase, hostId: match.hostId, scores: { ...match.scores }, queue: [...match.queue], cooldowns: { ...match.cooldowns }, version: match.version, fragment: match.phase === 'playing' ? match.fragments[slideIndex].map(row => [...row]) : null, answer: match.phase === 'revealed' || match.phase === 'ended' ? match.word : null };
}
