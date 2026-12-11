# NGame

NGame is an unfinished interface prototype. Its accounts, rooms, invitations, scores and admin screen are simulated; do not use it for real accounts or multiplayer.

## Run locally

```powershell
npm install
npm run dev
```

Open the URL printed by Vite (usually `http://localhost:5173`). For a production-style check, run `npm run build` then `npm run preview`.

Run `npm test` for the puzzle and match-rule unit tests. The server-intended rules connect puzzle fragments to turn, cooldown and scoring logic, but are not connected to the running app, a trusted server or database. Their checks alone do not secure multiplayer.

Answer-timeout transitions must be computed with trusted server time and persisted atomically, including when a triggering action is rejected. No such scheduler or persistence has yet been installed.

The NGame Supabase project has the room foundation migration installed (version `20261211173409`). Room data lives in the `ngame_private` schema, not `public`. Authenticated users may call the room create, join and read functions, while direct access to the private tables is denied. The waiting-room UI is connected behind `VITE_ENABLE_ROOM_PREVIEW`; use it only for controlled testing. Distributed abuse protection, game actions and live cross-user security tests remain outstanding.

`test/room-foundation.sql` contains a database integration check intended to run after the draft migration inside a transaction that is rolled back. It uses simulated user IDs; it does not verify real authentication or replace end-to-end security tests.

`test/room-roles.sql` temporarily grants the draft functions inside a rolled-back transaction and checks access as the `authenticated` role. It is not a live API or multiplayer test.

Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the NGame project's URL and publishable key. Never put a Supabase secret or service-role key in these variables. Configure the local and deployed redirect URLs in Supabase Auth before testing confirmation or recovery emails.

Google sign-in additionally requires the Google provider and its OAuth credentials to be configured in Supabase Auth, with the appropriate authorized redirect URIs. The entry point is present but provider setup, username selection and the full flow are not verified.

Username selection appears during registration and is confirmed after sign-in. Names are permanent and unique ignoring case; the desired name is not reserved until claimed after sign-in. Existing and Google accounts without a username are prompted to select one. Room operations require a claimed username on the server as well as in the interface.

## Current data model

The application includes Supabase Auth client flows and a private room foundation, but neither has been verified end to end with real users. Realtime synchronization, server-authoritative gameplay and scoring, and admin MFA have not yet been implemented. The previous demo screens remain in the source but are not currently exposed.

## Deploy

This is currently a static Vite prototype. Do not deploy it as a production platform until the backend, authorization, security and end-to-end tests are complete.
