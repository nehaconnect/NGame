# Word assets and language units

## Curated corpus & licensing

NGame includes a curated, originally authored corpus of **312 words** with newly authored definitions and example sentences (`CC0 / NGame Original Authored Corpus`):

| Language | Code | Supported Levels | Words per Level | Game Unit Definition | Renderer |
|---|---|---|---|---|---|
| English | `en` | 2–10 | 12 | ASCII letters `A–Z` (NFC) | Server/solo 7×5 bitmap glyph matrix (`src/server/word-grid.js`) |
| Spanish | `es` | 2–10 | 12 | Spanish NFC letters (`A–Z`, `Á`, `É`, `Í`, `Ó`, `Ú`, `Ü`, `Ñ`) | Server/solo 7×5 bitmap glyph matrix + diacritic row |
| Hindi | `hi` | 2–5 | 12 | Devanagari akshara clusters (base consonant/vowel + virama conjuncts + dependent matras/signs) | Precomputed DirectWrite (`Nirmala UI`) binary masks |
| Korean | `ko` | 2–5 | 12 | Precomposed Hangul syllable blocks (`U+AC00–U+D7A3`, NFC) | Precomputed DirectWrite (`Malgun Gothic`) binary masks |

## Storage & security boundaries

- **Multiplayer**: Word answers, meanings, examples, and full masks live in `ngame_private.word_assets` (`supabase/migrations/20261212011000_seed_multilingual_word_assets.sql`), with Row Level Security enabled and zero direct client `SELECT` privileges. Active match answers and unrevealed fragments are never sent to clients before reveal.
- **Guest & Solo Play**: Solo mode uses `src/solo-words.js` locally in the browser so guests can play without an account or database writes.
- **Unavailable Combinations**: Levels 6–10 for Hindi and Korean are disabled in the UI and server validation with a clear explanation until additional curated words are authored and reviewed by proficient speakers.
- **Review Status**: All 312 entries are original development/curated assets; formal native-speaker review is recommended before public production release.
