import { mixMatchArtworkSvg, mixMatchIconSvg, fenceArtworkSvg, fenceIconSvg, icon } from '../icons.js';

/**
 * Centralized multi-game registry for NGame.
 * Future games plug in here with independent metadata, rules, modes, and settings schemas
 * without modifying platform auth, profile, invitations, notifications, or shell navigation.
 */
export const GAME_REGISTRY = Object.freeze([
  {
    id: 'mix-match',
    roomGameType: 'mix_match',
    route: 'details',
    playRoute: 'solo',
    name: 'Mix & Match',
    category: 'Visual Word Puzzle',
    shortTagline: 'Reconstruct hidden characters and words across cycling black-and-white pixel fragments.',
    description: 'Watch cycling screens of black-on-white pixel grids, mentally combine the scattered fragments, and solve the hidden word before anyone else in your room.',
    featured: true,
    availability: 'playable', // playable | coming_soon
    modes: ['solo', 'multiplayer'],
    guestEligible: true,
    quickPlay: true,
    minPlayers: 1,
    maxPlayers: 12,
    durationHint: '2–10 min',
    languages: ['en', 'es', 'hi', 'ko'],
    levelRange: [1, 10],
    defaultLevel: 2,
    iconHtml: () => mixMatchIconSvg(),
    artworkHtml: (compact = false) => mixMatchArtworkSvg(compact),
    quickInfo: {
      goal: 'Identify the hidden word or Level 1 character across cycling fragment screens.',
      scoring: '+Word Level points for correct answers; -1 point + 30s cooldown on wrong/empty submission.',
      progression: 'Levels 1–10 (Level 2 default) with automatic or host-manual progression.',
      ends: 'Completed word count, host end, inactivity timeout (2h max), or sudden-death tie-breaker.'
    }
  },
  {
    id: 'building-fence',
    roomGameType: 'building_fence',
    route: 'fence-details',
    playRoute: 'fence-solo',
    name: 'Building a Fence',
    category: 'Logic and Strategy',
    shortTagline: 'Connect the dots, follow the numbers and build one complete fence before your opponents.',
    description: 'Connect neighboring dots to create one continuous closed fence. Numbers tell you how many lines surround each square — complete your fence first!',
    featured: true,
    availability: 'playable',
    modes: ['solo', 'multiplayer'],
    guestEligible: true,
    quickPlay: true,
    minPlayers: 1,
    maxPlayers: 12,
    durationHint: '2–12 min',
    difficulties: ['Beginner (5×5)', 'Intermediate (7×7)', 'Challenge (10×10)'],
    iconHtml: () => fenceIconSvg(),
    artworkHtml: (compact = false) => fenceArtworkSvg({ compact }),
    quickInfo: {
      goal: 'Draw one unbroken closed loop connecting adjacent dots so every numbered cell has exact surrounding lines.',
      scoring: 'Ranked by server-verified Finish time (1st Place wins); unlimited Solo hints vs unanimous Multiplayer shared hints.',
      progression: 'Beginner (5×5), Intermediate (7×7), and Challenge (10×10) — 150 uniquely verified puzzles.',
      ends: 'Match finishes when all participating players finish, surrender (DNF), or leave.'
    }
  },
  {
    id: 'word-rush',
    route: null,
    playRoute: null,
    name: 'Word Rush',
    category: 'Speed Vocabulary',
    shortTagline: 'Race the shared countdown to craft valid words before the board locks.',
    description: 'Rapid-fire pattern & vocabulary sprints designed for quick solo warmups and friendly group rounds.',
    featured: false,
    availability: 'coming_soon',
    modes: ['solo', 'multiplayer'],
    guestEligible: false,
    quickPlay: true,
    minPlayers: 1,
    maxPlayers: 12,
    durationHint: '2–4 min',
    languages: ['en', 'es'],
    levelRange: [1, 8],
    defaultLevel: 2,
    iconHtml: () => icon('history'),
    artworkHtml: () => ''
  },
  {
    id: 'letter-ladder',
    route: null,
    playRoute: null,
    name: 'Letter Ladder',
    category: 'Pathway Puzzle',
    shortTagline: 'Bridge two target words one valid single-character step at a time.',
    description: 'Plan shortest lexical paths alone or challenge a room to finish in the fewest hops.',
    featured: false,
    availability: 'coming_soon',
    modes: ['solo', 'multiplayer'],
    guestEligible: false,
    quickPlay: false,
    minPlayers: 1,
    maxPlayers: 12,
    durationHint: '3–7 min',
    languages: ['en', 'es'],
    levelRange: [2, 6],
    defaultLevel: 3,
    iconHtml: () => icon('games'),
    artworkHtml: () => ''
  },
  {
    id: 'word-duel',
    route: null,
    playRoute: null,
    name: 'Word Duel',
    category: 'Head-to-Head',
    shortTagline: 'Fast symmetric puzzle duels in isolated private lobbies.',
    description: 'Head-to-head tactical word rounds with live turn pressure and server-verified scoring.',
    featured: false,
    availability: 'coming_soon',
    modes: ['multiplayer'],
    guestEligible: false,
    quickPlay: true,
    minPlayers: 2,
    maxPlayers: 2,
    durationHint: '3–5 min',
    languages: ['en', 'es', 'hi', 'ko'],
    levelRange: [1, 10],
    defaultLevel: 2,
    iconHtml: () => icon('trophy'),
    artworkHtml: () => ''
  }
]);

export function getGameById(id) {
  return GAME_REGISTRY.find(g => g.id === id) || GAME_REGISTRY[0];
}

export function getFeaturedPlayableGames() {
  return GAME_REGISTRY.filter(g => g.availability === 'playable');
}

export function filterGames(filter = 'all') {
  return GAME_REGISTRY.filter(g => {
    if (filter === 'guest') return g.availability === 'playable' && g.guestEligible;
    if (filter === 'solo') return g.modes.includes('solo');
    if (filter === 'multiplayer') return g.modes.includes('multiplayer');
    if (filter === 'quick') return g.quickPlay;
    return true;
  });
}
