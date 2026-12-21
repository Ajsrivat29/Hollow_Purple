# PR #3: Add forgot password, remember me and a wrong-password lock

_Archived from Sur-Tech/Gaicom-Hackathon-2026 (private) when it was fused into Hollow_Purple. Read-only record._

- **State:** MERGED
- **Branch:** `feat/password-reset` into `main`
- **Author:** CapitaineHaddock67
- **Opened:** 2026-12-05
- **Merged:** 2026-12-05 by Sur-Tech (merge commit `6f99d6f`)
- **Head commit:** `d76d8a7`
- **Size:** +743 / -34 across 21 files

## Description

## What this adds
- **Forgot password** on the login page and a new **/reset-password** page. Reset links:
  - work once and expire after 20 minutes; asking again cancels the earlier link
  - are limited to 3 per account per hour
  - are stored only as SHA-256 hashes
- **No account enumeration:** the forgot-password answer is the same whether or not the email has an account, and the email is sent in the background so timing doesn't reveal it either.
- **Setting a new password** checks strength, signs the account out everywhere, lifts any lock, and signs you in.
- **Email:** sent through SMTP when `SMTP_*` is set in `.env`. Without it, the link is printed in the server terminal and the page shows a "Local/demo mode" notice. The link is never shown in the browser.
- **Remember me** (on by default): 14-day cookie as before. Turned off: the cookie ends when the browser closes and the session lasts 12 hours.
- **Wrong-password lock:** 5 wrong passwords for one email lock sign-in for that email for 15 minutes. The lock is stored in the database, so restarts don't clear it, and unknown emails lock the same way.
- **Last business** is saved on the account (`PUT /api/auth/last-business`), so it opens first in any browser.

New tables only (`password_resets`, `login_failures`, `user_state`), so existing database files need no migration. New optional `.env` key: `APP_URL`, used for links in emails.

## Heads-up for other branches
- `server/mailer.ts` is an exact copy of the one on `feat/gemini`, and the SMTP settings and `nodemailer` versions match. Merging either branch gives small conflicts in `services.ts`, `tests/helpers.ts`, `.env.example` and `package-lock.json`. Keep both sides.
- The proxy rate-limit test in `tests/platform.test.ts` now uses a different email per attempt. With one email it would hit the new 5-try lock before the per-address limit it is meant to test.

## Testing
- **Automated:** `npm test` gives 110 passing, including 15 new tests in `tests/auth.test.ts`:
  - the remember-me cookie and session lengths
  - staying signed in, in the same business, after a server restart
  - the reset token lifecycle and that only hashes are stored
  - identical answers for unknown emails, rate limits, and the console fallback
  - the lock
  - access without a valid session
- **Checks:** `npm run typecheck` and `npm run build` are clean.
- **By hand:** I ran the seeded demo server through the whole flow (request a link, read it from the console, reset, reuse rejected, old password rejected, cookie headers) and checked the three pages in Chrome.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Commits (3)

- `8ae6ab4` Add forgot password, remember me and a wrong-password lock (server)
- `1d56fe0` Add forgot/reset password pages, remember me, and save the last business
- `d76d8a7` Test accounts, sessions and password reset; document the new settings

## Files changed (21)

- `.env.example` (+13 / -0)
- `README.md` (+13 / -0)
- `package-lock.json` (+21 / -0)
- `package.json` (+2 / -0)
- `server/app.ts` (+3 / -1)
- `server/auth.ts` (+122 / -7)
- `server/db.ts` (+28 / -0)
- `server/index.ts` (+2 / -0)
- `server/mailer.ts` (+39 / -0)
- `server/routes/account.ts` (+66 / -8)
- `server/services.ts` (+5 / -0)
- `shared/platformTypes.ts` (+2 / -0)
- `src/App.tsx` (+3 / -1)
- `src/components/AppShell.tsx` (+2 / -2)
- `src/pages/AuthPages.tsx` (+111 / -3)
- `src/pages/OnboardingPage.tsx` (+2 / -2)
- `src/session.tsx` (+12 / -4)
- `src/styles/app.css` (+3 / -0)
- `tests/auth.test.ts` (+284 / -0)
- `tests/helpers.ts` (+4 / -3)
- `tests/platform.test.ts` (+6 / -3)

## Comments (0)
