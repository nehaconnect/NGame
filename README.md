


# NGame

**Made by Niiir** — NGame is a dark-themed social gaming platform featuring **Mix & Match** (a fragmented black-cell-on-white-grid multilingual word puzzle) and **Building a Fence** (a logic Slitherlink puzzle), supporting solo play (guest and registered) and server-authoritative multiplayer rooms for up to 12 players.

## Run locally

```powershell
npm install
npm run dev
```

Open `http://127.0.0.1:5173/`.

For a production build check:

```powershell
npm run build
npm run preview
```

## Environment variables

Copy `.env.example` to `.env.local` and set:

- `VITE_SUPABASE_URL` — NGame Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` — NGame Supabase publishable key (never store service-role or secret keys here)
- `VITE_ENABLE_ROOM_PREVIEW` — `true` to enable room UI
- `VITE_ENABLE_MATCH_PREVIEW` — `true` to enable multiplayer match UI

## Testing

- **Node unit & engine tests**:
  ```powershell
  npm test
  ```
  Covers puzzle splitting (`src/puzzle.js`), multilingual unit counting/normalization (`src/server/word-grid.js`), multiplayer domain rules (`src/game-rules.js`), solo session engine (`src/solo-engine.js`), RPC client (`src/room-client.js`), waiting room (`src/waiting-room.js`), and match view (`src/match-view.js`).

- **SQL integration & security tests** (`test/*.sql`):
  Intended to run inside rolled-back transactions against the NGame Supabase database (`qvvoazewtppnmtiksnzr`) after applying all migrations in `supabase/migrations/`.

## Database migrations (`supabase/migrations/`)

1. `20261211173409_room_foundation.sql` — Private `ngame_private` room/member/rate-limit tables and RPCs (installed)
2. `20261211174440_player_usernames.sql` — Permanent case-insensitively unique usernames (installed)
3. `20261211175000_require_room_username.sql` — Private room wrappers enforcing claimed usernames (installed)
4. `20261211175814_room_player_names.sql` — Username-only room rosters without exposing emails (installed)
5. `20261211183700_match_start.sql` — Match, seat, round, queue, and `word_assets` tables + atomic RPCs (installed, gated)
6. `20261211185039_match_presence.sql` — Online presence, session-bound seats, device transfer, host transfer, 2h cap (installed, gated)
7. `20261211185638_match_maintenance.sql` — Bounded `sweep_due_matches` maintenance function (installed)
8. `20261211190502_local_match_test_gate.sql` — Allowlist gate (`local_match_testers`) restricting multiplayer RPCs during local testing (installed)
9. `20261211195837_match_lifecycle_and_features.sql` — Alphanumeric room codes, `leave_game_room`, lock-free `get_game_round` fast path, full settings/progression/overlap/unsolved-timeout/level-announce, end reasons, solo/multiplayer history & lifetime scores, invitations, and MFA-protected admin RPCs (installed)
10. `20261211200214_seed_word_assets_en.sql` — Unique index on `(language, answer)` + English word corpus across levels 2–10 (installed)
11. `20261211200421_seed_word_assets_es.sql` — Spanish word corpus across levels 2–10 (installed)
12. `20261211200619_seed_word_assets_hi.sql` — Hindi word corpus across levels 2–5 (installed)
13. `20261211200812_seed_word_assets_ko.sql` — Korean word corpus across levels 2–5 (installed)
14. `20261211200904_add_foreign_key_indexes.sql` — Covering indexes for all `ngame_private` foreign keys (installed)
15. `20261211202001_fix_ambiguous_match_id_refs.sql` — Disambiguates `match_id` parameter vs column references in `ngame_private.end_game_match` and `public.admin_end_match` (installed)
16. `20261211202230_fix_admin_get_overview_aggregate.sql` — Fixes nested aggregate error in `public.admin_get_overview()` (installed)

## Production deployment & access

- Multiplayer room creation, invitations, Mix & Match, and Building a Fence matches require an authenticated, verified non-anonymous user with a claimed permanent unique username (`ngame_private.player_names`).
- `vercel.json` configures Vite static output (`dist/`) and SPA rewrites so invitation links (`/?room=CODE`) resolve cleanly.
- Guest solo mode runs locally in the browser without authentication and never writes to registered lifetime scores.
