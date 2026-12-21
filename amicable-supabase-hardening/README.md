# Amicable: Supabase hardening

A self-contained drop of the Supabase hardening work (originally Sur-Tech PR #9, applied as
commit `9c7bd04` on `fix/supabase-hardening`). It is a patch against the Amicable
Fastify + SQLite app (the `main` branch of this repo), not against the essex-local app that
lives at the root of this branch. Nothing outside this folder was changed.

## What is here

| File | What it is |
| --- | --- |
| `supabase-hardening.patch` | The whole change as a `git am`-able patch (14 files, +839 / -64). |
| `supabase/migrations/0001_amicable.sql` | Idempotent schema for the `amicable_*` tables (RLS on, no policies, public roles revoked). Run it in the Supabase SQL Editor. |
| `supabase/README.md` | Notes on the migration and the bucket. |

## What the patch does

- Sends the key as `apikey` always, and as a Bearer token only for legacy JWT keys
  (new `sb_secret_` keys are rejected as a Bearer token).
- `/api/health` reports `cloud: off | ok | error` from a real probe, and failed saves set
  `x-amicable-cloud: save-failed` and log an error.
- Boot-time self-test and deploy warnings for missing or half-set `SUPABASE_*`, a public key,
  a URL with a path, and a missing or short `SESSION_SECRET`.
- Tells "not there" (404) from "couldn't tell" (401/403/5xx/timeout); during an outage sign-in,
  sign-up and reset links answer 503 instead of "wrong password" or a duplicate account.
- Verifies the session cookie signature before any Supabase lookup.
- Adds `tests/cloud-hardening.test.ts` (23 tests). Typecheck and the full suite passed
  (279/279 on the Hollow_Purple copy).

Not changed: the sign-in lockout counters (`login_failures`) are still per server.

## How to apply

From a checkout of the Amicable app (`main`, commit `bb7a362` or later):

```sh
git am /path/to/amicable-supabase-hardening/supabase-hardening.patch
npm run typecheck && npm test
```

The same change is already on the branch `fix/supabase-hardening` of this repo.

## Still to do on the Supabase / Vercel side

1. Run `supabase/migrations/0001_amicable.sql` in the SQL Editor.
2. Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `SESSION_SECRET` (16+ characters) in Vercel for Production and Preview.
3. After the deploy, `/api/health` should report `cloud: ok`.
