# PR #2: Add Sign in with Google

_Archived from Sur-Tech/Gaicom-Hackathon-2026 (private) when it was fused into Hollow_Purple. Read-only record._

- **State:** MERGED
- **Branch:** `feat/google-sign-in` into `main`
- **Author:** CapitaineHaddock67
- **Opened:** 2026-12-05
- **Merged:** 2026-12-05 by CapitaineHaddock67 (merge commit `30311aa`)
- **Head commit:** `e050930`
- **Size:** +611 / -11 across 14 files

## Description

Adds a **Continue with Google** button to the sign-in and sign-up pages. It's off unless three settings are in `.env`, so nothing changes for anyone who hasn't set them.

## What changes for users
- Sign-in and sign-up pages get a "Continue with Google" button and an "or" divider.
- A first-time Google user gets an account and goes to business setup.
- If a password account already uses the same email, Google sign-in links to it and the password keeps working.
- Failed or cancelled Google sign-ins come back to the sign-in page with a short message.

## How it works
- `server/googleAuth.ts`: OAuth 2.0 authorization-code flow with PKCE. No new dependencies; Node's crypto verifies the ID token.
- `GET /api/auth/google/start` and `/callback`: the callback starts a normal Amicable session (same cookie as password sign-in), so existing page and business access checks apply unchanged. Every outcome redirects to a clean URL.
- Security checks: `state` against a signed, single-use, 10-minute cookie (CSRF); ID token signature against Google's keys, plus issuer, audience (`GOOGLE_CLIENT_ID`), expiry and nonce; Google-verified emails only.
- New `oauth_accounts` table links a Google account to a user. Created with `IF NOT EXISTS`, so existing database files need no migration.
- Also fixes a separate bug: the sign-in page's `?next=` check let `/\evil.com` redirect off-site.

## To try it
1. Get the three `GOOGLE_*` lines (sent privately; never commit them) and add them to your `.env`.
2. Ask to be added as a test user in the Google Cloud project, or Google shows "Access blocked".
3. Restart `npm run dev`, open `http://localhost:5173/login` (not `127.0.0.1`) and click **Continue with Google**.

Setup from scratch is in the README under "Sign in with Google".

## Testing
- 18 new tests in `tests/google.test.ts` with a faked Google: the full flow, account creation and linking, and rejection of a wrong `state`, missing or tampered cookie, wrong audience or issuer, expired token, unverified email, nonce mismatch and a token signed by the wrong key.
- Typecheck, production build and all 95 tests pass.
- Tried by hand against real Google on `localhost:5173`: sign-in works.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Commits (1)

- `e050930` Add Sign in with Google (OAuth 2.0 + PKCE)

## Files changed (14)

- `.env.example` (+8 / -0)
- `README.md` (+21 / -0)
- `server/app.ts` (+7 / -1)
- `server/auth.ts` (+30 / -1)
- `server/db.ts` (+12 / -0)
- `server/googleAuth.ts` (+204 / -0)
- `server/index.ts` (+2 / -0)
- `server/routes/account.ts` (+43 / -2)
- `shared/platformTypes.ts` (+2 / -0)
- `src/pages/AuthPages.tsx` (+48 / -4)
- `src/session.tsx` (+1 / -1)
- `src/styles/app.css` (+6 / -0)
- `tests/google.test.ts` (+220 / -0)
- `tests/helpers.ts` (+7 / -2)

## Comments (0)
