# Acceptance and security checks

Status is NOT TESTED unless supported by a recorded execution. Unit tests do not prove full-platform readiness.

- Confirm the only optional product notification channels and preferences are in-app and browser push; no email-notification setting, sender or provider exists. Confirm verification, recovery and account-security emails still work through Supabase Auth, and Google login works.
- Verify tie-breaker eligibility, winner, unchanged scores, last-word level and two-hour limit with real independent clients.
- Test overlap on/off, exact reconstruction and non-empty fragments, answer timer boundaries 5 and 30 seconds, timeout boundaries 30 seconds and 10 minutes, and timeout disabled.
- Test score below zero, empty answers, 60-second seat loss with preserved partial result, and completed status at two hours.
- Verify guests' results never enter a subsequently registered account's lifetime score.
- Test room isolation, 12-player capacity and concurrent joins, host authorization, stale/duplicate actions, active-seat transfer, session expiration, MFA and private history against the actual backend.
