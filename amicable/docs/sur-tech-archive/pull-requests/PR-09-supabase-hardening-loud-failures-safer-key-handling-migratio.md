# PR #9: Supabase hardening: loud failures, safer key handling, migration on main

_Archived from Sur-Tech/Gaicom-Hackathon-2026 (private) when it was fused into Hollow_Purple. Read-only record._

- **State:** OPEN
- **Branch:** `fix/supabase-hardening` into `main`
- **Author:** CapitaineHaddock67
- **Opened:** 2026-12-20
- **Head commit:** `d71df3e`
- **Size:** +839 / -64 across 14 files

## Description

## Why
A read-only audit of the Supabase wiring (`server/cloudSync.ts`) found it works when everything is set up right, but fails **silently** when it isn't, and the tables it writes had no schema on `main`. Nothing here changes how a healthy setup behaves.

## What changed
- **Migration on main**: `supabase/migrations/0001_amicable.sql` (idempotent; safe on the project that already has these tables). RLS on, no policies, public roles revoked. Plus `supabase/README.md`.
- **Key headers**: `apikey` always; `Authorization: Bearer` only for legacy JWT keys. Supabase's new `sb_secret_` keys are rejected as a Bearer token, and the legacy key is being retired around the end of 2026.
- **Failures are loud**: `/api/health` now returns `cloud: "off" | "ok" | "error"` (real probe of bucket + tables, plus any failed read or save in the last 5 min). A failed save adds the header `x-amicable-cloud: save-failed` and logs an error. Missing table or refused key on the table mirror is an error; a 409 unique clash stays a warning.
- **Boot self-test + config warnings** (`server/deployCheck.ts`): the function log says so when `SUPABASE_*` are missing/half-set, the key is a public one, the URL has a path, or `SESSION_SECRET` is missing / under 16 chars.
- **"Not there" vs "couldn't tell"**: sign-in, sign-up and reset links for an account this server doesn't have now answer 503 during a Supabase outage, instead of "wrong password" or creating a duplicate account.
- **Bucket creation retries** after a failure instead of being remembered forever.
- **Cookie checked first**: the session cookie's signature is verified before any Supabase lookup, and a business is only loaded for a signed-in person or a provider webhook.
- Docs for `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`; `api/index.js` and `api/_seed.js` rebuilt (what Vercel runs).

## Tested
- `npm run typecheck` (tsc + bundle) passes; `npm test`: **277/277** (254 existing + 23 new in `tests/cloud-hardening.test.ts`).
- I broke three of the fixes on purpose (forged-cookie check, Bearer header, read-error handling) and confirmed the new tests fail, then restored them.
- **Not tested against the real Supabase project**: the fake only emulates what the docs say. Whether Storage accepts an `apikey`-only `sb_secret_` key is unconfirmed.

## Before / after merging (needs a person with the dashboards)
1. Run `supabase/migrations/0001_amicable.sql` in the Supabase SQL Editor (safe to re-run).
2. Vercel env (Production **and** Preview): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (secret key, not anon/publishable), `SESSION_SECRET` (16+ chars).
3. After deploy, open `/api/health`: expect `"cloud":"ok"`. If `"error"`, the Vercel function log says what (`[cloud]` / `[config]` lines).
4. Supabase dashboard: each `amicable_*` table shows "RLS enabled"; the `amicable` Storage bucket is private.

## Not fixed
The sign-in lockout counters (`login_failures`) are still per server, so the "too many wrong passwords" lock is weaker on Vercel. Syncing them is a bigger change; separate PR if wanted.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Commits (1)

- `d71df3e` Supabase hardening: no more silent failures, safer key handling, a mi…

## Files changed (14)

- `.env.example` (+8 / -0)
- `README.md` (+2 / -0)
- `api/_seed.js` (+7 / -3)
- `api/index.js` (+175 / -31)
- `render.yaml` (+1 / -0)
- `server/app.ts` (+2 / -1)
- `server/auth.ts` (+29 / -3)
- `server/cloudSync.ts` (+139 / -25)
- `server/deployCheck.ts` (+43 / -0)
- `server/vercel.ts` (+6 / -1)
- `supabase/README.md` (+15 / -0)
- `supabase/migrations/0001_amicable.sql` (+58 / -0)
- `tests/cloud-hardening.test.ts` (+353 / -0)
- `voice/.env.example` (+1 / -0)

## Comments (2)

<details><summary>vercel, 2026-12-20</summary>

@CapitaineHaddock67 is attempting to deploy a commit to the **sur-tech's projects** team on [Vercel](https://vercel.com?utm_source=git&utm_medium=web&utm_campaign=nsnb_vercel), but is not a member of this team. To resolve this issue, you can:
- **Make your repository public.** Collaboration is free for open source and public repositories.
- **Upgrade to pro and add @CapitaineHaddock67 as a member.** A Pro subscription is required to access Vercel's collaborative features.
    - **If you're the owner of the team**, [click here](https://vercel.com/sur-techs-projects?upgradeToPro=github-nsnb-comment) to upgrade and add @CapitaineHaddock67 as a member.
    - **If you're the user who initiated this build request**, [click here](https://vercel.com/teams/invite?commitId=d71df3e150689d1ebea845fcde50a1615d5f3d54&gitAvatarUrl=https%3A%2F%2Favatars.githubusercontent.com%2Fu%2F364209246%3Fv%3D4&gitUserId=364209246&gitUserLogin=CapitaineHaddock67&origin=github&repoId=1481503322&teamId=team_6RHNnHK8Sz2KdVOWwSNWGr8O&teamName=sur-tech%27s+projects&utm_source=git&utm_medium=web&utm_campaign=nsnb_request_access) to request access.
    - **If you're already a member of the sur-tech's projects team**, make sure that your Vercel account is [connected](https://vercel.com/docs/teams-and-accounts?utm_source=git&utm_medium=web&utm_campaign=nsnb_connect#login-methods-and-connections) to your GitHub account.

To read more about collaboration on Vercel, [click here](https://vercel.com/docs/deployments/git?utm_source=git&utm_medium=web&utm_campaign=nsnb#using-hobby-teams).

</details>

<details><summary>vercel, 2026-12-20</summary>

[vc]: #g/EyForXTb0YyxuMViIL03sRixweiuzrPos89prka7Y=:eyJpc01vbm9yZXBvIjp0cnVlLCJ0eXBlIjoiZ2l0aHViIiwicHJvamVjdHMiOlt7Im5hbWUiOiJhbWljYWJsZSIsInByb2plY3RJZCI6InByal9oTmtkQ1lkT1FBM0p4Tm1nNFM1TkxTNWNGRDdYIiwibGl2ZUZlZWRiYWNrIjp7InJlc29sdmVkIjowLCJ1bnJlc29sdmVkIjowLCJ0b3RhbCI6MCwibGluayI6IiJ9LCJpbnNwZWN0b3JVcmwiOiJodHRwczovL3ZlcmNlbC5jb20vc3VyLXRlY2hzLXByb2plY3RzL2FtaWNhYmxlL0Yza3oya0JYOFI0RGliQ05HTGJvdEI1cEVpZ3MiLCJwcmV2aWV3VXJsIjoiIiwibmV4dENvbW1pdFN0YXR1cyI6IkJMT0NLRUQifV19
The latest updates on your projects. Learn more about [Vercel for GitHub](https://vercel.link/github-learn-more).

| Project | Deployment | Actions | Updated |
| :--- | :----- | :------ | :------ |
| <a href="https://vercel.com/sur-techs-projects/amicable"><sup><img src="https://vercel.com/api/www/avatar?projectId=prj_hNkdCYdOQA3JxNmg4S5NLS5cFD7X&teamId=team_6RHNnHK8Sz2KdVOWwSNWGr8O&s=32" width="16" height="16" align="middle" alt="" /></sup></a> [amicable](https://vercel.com/sur-techs-projects/amicable) | ![Blocked](https://vercel.com/static/status/error.svg) [Blocked](https://vercel.com/sur-techs-projects/amicable/F3kz2kBX8R4DibCNGLbotB5pEigs) |  | <relative-time datetime="2026-12-20T23:43:39.909Z">Dec 20, 2026 11:43pm UTC</relative-time> |

</details>
