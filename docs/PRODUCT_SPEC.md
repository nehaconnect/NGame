# NGame product specification

NGame, credited “Made by Niiir”, is a social word-game platform. Mix & Match is its first game. The original product brief and the owner's full production-completion brief remain authoritative; the later notification override and confirmed rules in [GAME_RULES.md](GAME_RULES.md) take precedence where they conflict. The brief is not fully reproduced here; implementation must preserve its original requirements.

Guest solo play requires no account; multiplayer requires authentication. Accounts use permanent, case-insensitively unique usernames of 3–24 letters, digits, underscores or hyphens. Support email/password and Google sign-in, secure recovery and deletion, and do not expose private email addresses. Rooms hold up to 12 people, have six-character codes, and need two eligible players to start multiplayer.

Product notification channels are **in-app and browser push only**. Do not implement email notification providers, product-notification email settings, or email delivery infrastructure. Essential Supabase Auth emails for verification, password recovery and account security remain required. Google login remains required. Email product notifications are not a launch criterion. None of the product notification channels or Google login has yet been verified as implemented.

The platform must support English, Spanish, Hindi and Korean, with appropriately reviewed word sources, correct shaping and meaningful character distinctions. Server-side enforcement is required for room membership, seats, host controls, game state, scoring, secret answers and administration. See the original brief for the complete screen inventory, accessibility, operations and testing requirements.
