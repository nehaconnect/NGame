# NGame development tracker

## Completed

1. Read the product brief and UI references; applied NGame branding (not the superseded NPLAY name).
2. Created a responsive, near-black cinematic interface with cyber lime, electric cyan and neon fuchsia highlights.
3. Built a functional browser-local product demo: welcome/sign-in, game catalogue, Mix & Match details, game room, active puzzle, results, profile/history, invitations and admin overview.
4. Added keyboard-friendly controls, visible focus styles, reduced-motion support, meaningful disabled states and responsive phone layouts.
5. Added a Vite build setup, README and Vercel configuration.
6. Installed the minimal build dependency (Vite); its security audit reported 0 vulnerabilities.
7. Ran a successful production build (4 modules transformed; compact static `dist` output produced).
8. Confirmed the intended GitHub repository exists, is empty, and grants push access; initialized this folder as that repository.

## Pending external connections

- GitHub publication is connected to `nehaconnect/NGame`.
- The active Supabase project **NGame Project** was identified and its public schema is empty. Production accounts, private rooms, multiplayer and security still need implementation and testing.
- Vercel production publication is temporarily blocked by a Vercel-side GitHub API rate limit (HTTP 429). Two deliberately limited attempts were made, with a 60-second pause between them; no deployment was created and no repeated retries will be made.

## Production hardening audit

- Extended the unapplied match draft with private round/queue tables, row-locked raise/withdraw/answer/skip actions, score/cooldown updates, version checks, and a server-time view exposing only the current fragment until reveal. A rollback-only database test passed for outsider rejection, stale and null versions, incorrect/correct scoring, cooldown, and hiding the answer and future fragments. This is not integrated or deployed: server-side word/fragment preparation, UI, deadlines without player requests, results, reconnect, match lifecycle and real concurrent/end-to-end tests remain required.
- Drafted server-side match creation, participant snapshot, validated settings, three-second countdown timestamp, match read and host end/seat-release operations. A rollback-only database test passed for minimum two players, host permissions, participant snapshot, outsider denial and seat release. These operations are **not applied or granted**, are not connected to the player interface, and are not a playable gameplay segment. They still need puzzle generation, action processing, countdown synchronization, abandoned-match cleanup, timer/seat recovery, real concurrent access testing and results before safe enablement.
- The user confirmed the local account/room interface connected; a read-only database aggregate showed two active rooms with two members each. This supports real account room membership, but does not verify live match gameplay or all browser actions.
- The waiting-room interface now attempts to load its player roster immediately after create/join and preserves the code if that refresh fails. Eleven unit tests and the production build passed. Gameplay, synchronized rounds and production security remain unfinished.
- Both existing authentication accounts now have confirmed emails; actual sign-in and username selection still await user confirmation. Installed migration `20261211175814_room_player_names` to return member usernames and host status to room members without emails. The waiting-room refresh renders these names. A rollback database test passed after correcting a test assumption about simultaneous join timestamps; 11 unit tests and the build passed. A real two-browser room and live game are not yet verified.
- Installed migration `20261211175000_require_room_username`: server-side room operations require a claimed username and their underlying implementations are inaccessible to ordinary clients. A rolled-back database check passed for unnamed and named players; the installed grants were inspected. Ten unit tests passed. Real email verification and sign-in still require an actual confirmed account.
- Investigated the reported login: the supplied email has an account, but its email-confirmation timestamp is empty. Added an email-confirmation error message and resend button. A password-based login has not been independently verified.
- Installed migration `20261211174440_player_usernames` with a private username table, case-insensitive uniqueness, permanent claim functions and restricted access. Rollback-only SQL checks passed for uniqueness, invalid names, immutability and anonymous-user denial. Added registration and post-login username selection; the name is reserved only when claimed after sign-in, so an unavailable name must be changed at that point. Live browser verification and server enforcement of username requirements on every room RPC remain outstanding.
- Local preview started with the configured NGame project and returned HTTP 200. Two real sign-ins and a shared room are awaiting account creation and email confirmation; no real-player match has been verified.
- Added a copy-room-code control and kept the waiting room from being remounted on routine token refresh. Ten unit tests and the local production build passed; these do not replace browser and real-account tests.
Older entries below are historical checkpoints; where they say the migration was unapplied or disabled, the latest installation entry supersedes them.
- Database foundation installed on NGame Project (`qvvoazewtppnmtiksnzr`), migration `20261211173409`. Four tables exist in `ngame_private`, all with RLS enabled and no direct authenticated-user SELECT privilege. Create, join and read functions are callable by authenticated users but not anon. The dashboard public schema remains empty by design.
- Previous migration attempts were rollback-only tests; the migration was never submitted for permanent application. Database permission checks confirmed postgres has CREATE privileges. Local configuration now enables the room UI against this project using its publishable key; no secret key is stored in the project files.
- Security advisor reports four informational notices for private RLS tables without policies (direct access is denied), and three warnings for authenticated SECURITY DEFINER functions. The functions are intentionally exposed to authenticated users, but require ongoing security review and live cross-user and abuse testing. Real two-user authentication and room use have not yet been demonstrated.
- Ran both database room test scripts against the installed functions inside a rolled-back transaction: simulated separate authenticated identities created and joined a room, nonmembers and anonymous users were denied, and rate-limit checks passed. This is not a demonstration of two real sign-ins or browsers. One test email was provided; a second independent account identity is still needed for that demonstration.
- Added a Google OAuth entry point and preserved the password recovery screen through subsequent auth events. Provider setup, username onboarding and real browser authentication have not been verified.
- The draft room functions now reject Supabase anonymous accounts as well as unauthenticated calls. The rolled-back authenticated-role SQL check passed, including an anonymous-account rejection; the migration remains unapplied.
- Added a five-per-hour per-account room-creation limit to the draft backend. A rollback-only database trial passed the creation-limit check and a separate check running as the actual `authenticated` role: joining worked, nonmember room reads failed, and direct private-table reads were denied. The role test temporarily granted the functions only inside the rolled-back transaction. The draft is not installed; distributed abuse, concurrency, live authentication and full gameplay remain unverified.
- Added create/join/refresh waiting-room controls connected to the Supabase client behind `VITE_ENABLE_ROOM_PREVIEW`, disabled by default. A simulated DOM test passed. The backend functions remain unapplied and disabled, so live room creation, actual players and gameplay have not been tested.
- Ten unit tests and the build passed for this checkpoint; full-platform testing and production deployment remain pending.
- Added isolated match-rule support for 5–30 second answer timers, withdrawal, and expiry with a 30-second cooldown and no score deduction. Nine unit tests and the build passed. This logic is not wired to a scheduler, database transaction, authenticated transport or player interface; real multiplayer and deadline enforcement remain unverified.
- Draft room SQL now retries room-code collisions and applies a per-account limit of ten join attempts per minute. A rolled-back database test verified that rejected attempts increment the limit and the eleventh is denied. This does not stop distributed/account-creation abuse; broader rate limits, cleanup, concurrency tests and production review remain necessary. The migration remains unapplied and disabled.
- Incorporated the owner's new confirmed rules and notification override in `docs/PRODUCT_SPEC.md`, `docs/GAME_RULES.md` and `docs/TEST_PLAN.md`. No email notification provider or preference was found; Supabase authentication email flows are retained. Google login and browser push remain unimplemented/unverified.
- Updated isolated match logic to allow negative scores and twelve players, and extended the puzzle splitter with optional overlap. These changes are foundations, not connected live gameplay.
- Verification: 8 unit tests passed and the production build succeeded. The updated room SQL and its three-user membership check ran in a rolled-back transaction. The six-character draft room codes need effective rate limiting and collision handling before the operations can be enabled; no migration was applied.
- Added a transactional database integration check with three simulated users: room creation, joining, nonmember denial and disabled function grants passed. The transaction was rolled back, leaving no test users or room data. This does not test live sessions, rate limits, concurrency or gameplay.
- Created a draft versioned SQL migration for private room and membership tables, with authenticated create/join/read functions and a capacity lock. It was executed inside a rolled-back transaction to check SQL syntax; it has not been installed in the project.
- Function grants remain disabled. Rate limiting, membership and cross-user integration tests, live game actions, and the player interface must be completed before enabling the room operations. Six existing unit tests and the build passed; they do not verify the migration's authorization behavior.
- Added and unit-tested a Supabase room client contract that does not accept a caller-supplied player identity. The named database RPCs have not been implemented, and this client is not yet connected to the user interface; it does not establish security on its own.
- Six unit tests and the production build passed. These are not full-platform, live database, or multiplayer tests.
- Added a server-intended match rules module connecting the fragment engine to turn queues, cooldowns, scoring and host-only actions. Four unit tests pass, including cross-room and non-member rejection, stale versions and preventing answers from appearing in active player views.
- This is domain logic only: no authenticated server transport, atomic database persistence, timers, real room connections or end-to-end security tests exist yet. It is not deployed or exposed as multiplayer.
- Added a standalone, deterministic-testable bitmap splitting engine: fragments never repeat filled cells and recombine exactly. Two automated tests passed, including malformed inputs. This engine is not yet connected to gameplay or the server.
- Re-ran the production build successfully. No real multiplayer, cross-room security, or browser end-to-end tests have been completed yet.
- Installed and pinned the Supabase JavaScript client. Replaced the fake login entry point with real registration, sign-in, local logout and password recovery flows; these require project configuration and end-to-end verification.
- Removed access to the simulated room, score and admin screens from the active application while the real backend is under construction.
- Production build passed after the authentication changes. The separate dependency audit could not reach npm from the sandbox; the installation audit reported zero vulnerabilities.

- Confirmed the named NGame Supabase project is active and its public database has no tables. No database changes were made during this inspection.
- The original demo login accepted any input; the active entry point now uses Supabase Auth client flows, which still need project configuration and end-to-end verification.
- Room membership, host privileges, game state, scoring, invitations and admin access must be enforced server-side. Browser controls and hidden buttons are not security boundaries.
- Before release, test unauthorized access between users and rooms, session expiry and logout, administrator restrictions, concurrent actions, reconnects, accessibility and phone layouts. Record the outcomes here.
- The existing README incorrectly described browser-local storage; it has been corrected to say the demo data is in memory.

## Final summary

- Prototype work completed: interface, build setup and initial GitHub publication. The requested platform is not complete: the displayed players, rooms and account actions are demonstrations, and game logic does not yet implement the specified fragment puzzle.
- Validation trials: 5 — dependency installation/audit, successful production build, local preview server start, desktop-browser access check, and a quota-safe Vercel retry sequence.
- GitHub result: source published successfully to `nehaconnect/NGame`, commit `928cf7c`.
- Hosting result: no deployment has been created. Vercel reported HTTP 429. Complete and test the platform before production deployment.
