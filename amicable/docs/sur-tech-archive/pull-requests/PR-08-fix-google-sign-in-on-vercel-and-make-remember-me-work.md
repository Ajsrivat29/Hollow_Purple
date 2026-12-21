# PR #8: Fix Google sign-in on Vercel and make Remember me work

_Archived from Sur-Tech/Gaicom-Hackathon-2026 (private) when it was fused into Hollow_Purple. Read-only record._

- **State:** MERGED
- **Branch:** `fix/login` into `main`
- **Author:** CapitaineHaddock67
- **Opened:** 2026-12-06
- **Merged:** 2026-12-06 by CapitaineHaddock67 (merge commit `04bdc67`)
- **Head commit:** `f97e825`
- **Size:** +112 / -32 across 8 files

## Description

## Problem

On the live site, "Continue with Google" usually ended in "Google sign-in didn't work", and Remember me seemed not to keep people signed in.

The database was fine: an account registered on the live site loaded on 13 other server copies, and password sign-in worked on fresh copies.

## Cause

**Google sign-in.** The short-lived cookie that carries a sign-in to Google and back was signed with a key each server copy generated at random when it started. Vercel runs many copies (23 at once in testing) and replaces idle ones within about two minutes. So the copy that answered Google's callback was often not the one that started the sign-in, and it couldn't verify the cookie.

**Remember me.** It worked on the server, but:
- the sign-in page showed the form again to someone who was still signed in
- "Continue with Google" ignored the box
- one failed session check (for example while a new copy was starting) sent people to the sign-in page and hid the Google button

## Changes

- `server/googleAuth.ts`: the cookie key is derived from `GOOGLE_CLIENT_SECRET`, so every copy has the same key. No new settings are needed.
- `server/routes/account.ts`: `/api/auth/google/start?remember=0` carries the box's value through Google, and the callback uses it.
- `src/pages/AuthPages.tsx`:
  - `/login` and `/signup` send signed-in visitors to the workspace.
  - The Google button follows the box.
  - With the box ticked, the email is filled in next time.
  - `?next=` never points at `/login` or `/signup`, which would loop.
- `src/session.tsx`: a failed `/api/auth/me` (network or 5xx) is retried once before the visitor is treated as signed out.
- README notes; `api/index.js` rebuilt.

## Testing

- New test: a Google sign-in started on one instance finishes on another, and the session works on a third. It failed before this change.
- New test: Remember me unticked gives Google sign-in a browser-session cookie.
- All 254 tests, the typecheck and the build pass.
- Two local servers with separate databases and the real Google client settings: the second server accepted a sign-in cookie made by the first and went on to Google's real token check, which rejected the dummy code with 400 as expected. A tampered cookie was still refused.
- Not tested: the page redirects in a browser.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Commits (1)

- `f97e825` Fix Google sign-in on Vercel and make Remember me work

## Files changed (8)

- `README.md` (+2 / -2)
- `api/index.js` (+19 / -6)
- `server/googleAuth.ts` (+16 / -5)
- `server/routes/account.ts` (+4 / -3)
- `src/pages/AuthPages.tsx` (+34 / -11)
- `src/session.tsx` (+8 / -1)
- `tests/cloud-sync.test.ts` (+17 / -2)
- `tests/google.test.ts` (+12 / -2)

## Comments (1)

<details><summary>vercel, 2026-12-06</summary>

[vc]: #jxZ5HQU/AoTHi60S2csH6tRP4KSIwXIBrb3P+p7dlR0=:eyJpc01vbm9yZXBvIjp0cnVlLCJ0eXBlIjoiZ2l0aHViIiwicHJvamVjdHMiOlt7Im5hbWUiOiJhbWljYWJsZSIsInByb2plY3RJZCI6InByal9oTmtkQ1lkT1FBM0p4Tm1nNFM1TkxTNWNGRDdYIiwiaW5zcGVjdG9yVXJsIjoiaHR0cHM6Ly92ZXJjZWwuY29tL3N1ci10ZWNocy1wcm9qZWN0cy9hbWljYWJsZS85VHJCcmZlSnpHczhxbThMZWk0dkQzamNrdGJkIiwicHJldmlld1VybCI6ImFtaWNhYmxlLWdpdC1maXgtbG9naW4tc3VyLXRlY2hzLXByb2plY3RzLnZlcmNlbC5hcHAiLCJuZXh0Q29tbWl0U3RhdHVzIjoiREVQTE9ZRUQiLCJsaXZlRmVlZGJhY2siOnsicmVzb2x2ZWQiOjAsInVucmVzb2x2ZWQiOjAsInRvdGFsIjowLCJsaW5rIjoiYW1pY2FibGUtZ2l0LWZpeC1sb2dpbi1zdXItdGVjaHMtcHJvamVjdHMudmVyY2VsLmFwcCJ9LCJyb290RGlyZWN0b3J5IjpudWxsfV19
The latest updates on your projects. Learn more about [Vercel for GitHub](https://vercel.link/github-learn-more).

| Project | Deployment | Actions | Updated |
| :--- | :----- | :------ | :------ |
| <a href="https://vercel.com/sur-techs-projects/amicable"><sup><img src="https://vercel.com/api/www/avatar?projectId=prj_hNkdCYdOQA3JxNmg4S5NLS5cFD7X&teamId=team_6RHNnHK8Sz2KdVOWwSNWGr8O&s=32" width="16" height="16" align="middle" alt="" /></sup></a> [amicable](https://vercel.com/sur-techs-projects/amicable) | ![Ready](https://vercel.com/static/status/ready.svg) [Ready](https://vercel.com/sur-techs-projects/amicable/9TrBrfeJzGs8qm8Lei4vD3jcktbd) | [Preview](https://amicable-git-fix-login-sur-techs-projects.vercel.app) | <relative-time datetime="2026-12-06T13:08:47.478Z">Dec 6, 2026 1:08pm UTC</relative-time> |

</details>
