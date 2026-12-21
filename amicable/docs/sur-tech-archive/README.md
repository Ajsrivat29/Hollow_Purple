# Sur-Tech archive

Amicable used to live in the private repo `Sur-Tech/Gaicom-Hackathon-2026`. It was fused into Hollow_Purple on this branch so that nobody needs to go back to that repo. This folder records what the fuse kept.

## What came across

| Sur-Tech thing | Where it is now |
| --- | --- |
| Files on `main` (PRs #1 to #8 included) | `amicable/`, the whole app |
| Open PR #5 (demo data) | Changes are in `amicable/` (`server/seedDemo.ts`, `api/_seed.js`) |
| Open PR #9 (Supabase hardening) | Changes are in `amicable/` (`server/cloudSync.ts`, `server/deployCheck.ts`, `supabase/migrations/0001_amicable.sql`, `tests/cloud-hardening.test.ts` and more) |
| All 18 branches and the `restaurant-v1` tag | Full commit history, reachable from this branch. See [BRANCHES.md](BRANCHES.md) for names, tips and how to recreate each as a branch |
| All 9 pull requests | [pull-requests/](pull-requests/): title, state, branch, description, commits, files and comments for each |
| Issues | None existed |

The `amicable/` tree was built as: Sur-Tech `main` (04bdc67) + `feat/demo-data` (PR #5) + `fix/supabase-hardening` (PR #9). It typechecks and all 277 tests pass.

## How it sits next to essex-local

The essex-local Next.js app stays exactly where it was, at the root of this branch. Amicable is a separate Fastify + SQLite app with its own `package.json`, `tsconfig.json`, `vercel.json` and `tests/`, so it lives in `amicable/`. Work on it from inside that folder:

```sh
cd amicable
npm ci
npm run typecheck && npm test
```

To deploy Amicable on Vercel, set the project's **Root Directory** to `amicable`.

## What a git copy cannot carry

- Vercel project settings and environment variables (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `SMTP_*`, `TWILIO_*`, Google OAuth keys). Set them again wherever Amicable is deployed.
- GitHub repo settings, branch protection and Actions secrets.
- The Supabase project itself. Run `amicable/supabase/migrations/0001_amicable.sql` in its SQL Editor.

Still to do for Supabase: set the three Vercel variables above and, after a deploy, check that `/api/health` reports `cloud: ok`.
