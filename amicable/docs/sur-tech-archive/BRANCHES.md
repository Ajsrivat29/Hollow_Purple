# Sur-Tech branches and tags

Every commit below is reachable from this branch's git history, so none of it is lost. To bring a branch back as a real branch:

```sh
git branch <name> <sha>
```

| Original branch | Tip | Last commit | Merged into Sur-Tech main? | Tip subject |
| --- | --- | --- | --- | --- |
| `feat/ai-control-center` | `125a8ed` | 2026-12-05 | no | tests: control center with a faked AI - cross-module, isolation, queue, auto-apply, budgets |
| `feat/amicable` | `cd2ec26` | 2026-12-05 | no | voice: book appointments on the Amicable calendar by voice |
| `feat/amicable-control` | `7cf3ae9` | 2026-12-05 | yes | Amicable runs the business: contacts, logged email and calls, legal guardrail, guided setup, repeat past actions |
| `feat/amicable-final` | `7f79aa7` | 2026-12-05 | yes | README and .env.example: weather, crowd, personalization, email, calls, notifications; which keys are optional |
| `feat/amicable-polish` | `861d4ac` | 2026-12-05 | yes | Vercel: works across instances. Signed session cookies when SESSION_SECRET is set (no sessions row needed), every instance seeds the identical demo (fixed id generator, same seed time per 15-min window), Fluid compute + 60 s limit, instance id header for diagnosis; typecheck rebuilds the Vercel bundle; render.yaml tracks main |
| `feat/amicable-voice` | `8e89498` | 2026-12-05 | yes | Amicable: calmer look, more natural talk and a more lifelike voice |
| `feat/demo-data` | `5caddd4` | 2026-12-05 | no | Demo: a full last 7 days of data in every part of the app |
| `feat/gemini` | `c4d64c5` | 2026-12-05 | yes | AI: Google Gemini as the main model (OpenAI-compatible endpoint), Groq as automatic backup |
| `feat/password-reset` | `d76d8a7` | 2026-12-05 | yes | Test accounts, sessions and password reset; document the new settings |
| `feat/tailadmin-dashboard` | `647abdc` | 2026-12-05 | yes | Add stacked-squares mark to the Amicable logo |
| `fix/amicable-voice-appointments` | `9038715` | 2026-12-05 | yes | Amicable: greet once, no "swamped" spam, mic gate, appointments sync, closed-day booking, row and font fixes |
| `fix/login` | `f97e825` | 2026-12-06 | yes | Fix Google sign-in on Vercel and make Remember me work |
| `fix/supabase-hardening` | `d71df3e` | 2026-12-20 | no | Supabase hardening: no more silent failures, safer key handling, a migration on main |
| `fix/voice-hotfix` | `5979405` | 2026-12-05 | yes | Voice hotfix: back to the main model, quick-model failures fall through, no mic level gate |
| `main` | `04bdc67` | 2026-12-06 | yes | Merge pull request #8 from Sur-Tech/fix/login |
| `platform` | `1a01431` | 2026-12-05 | yes | Restyle UI to match the Lovable design (navy, olive, cream) |
| `red-black-glass` | `6263e3f` | 2026-12-05 | yes | AI Assistant memory: Amicable quietly learns how each person works |
| `red-stormz-build` | `beb3dc1` | 2026-12-04 | yes | Report: branch is pushed |
| tag `restaurant-v1` | `beb3dc1` | 2026-12-04 | - | Report: branch is pushed |

Branches marked **no** (for example `feat/ai-control-center`, the BizAgent Python app, and `feat/amicable`) were never merged into Sur-Tech main. Their files are not in `amicable/`; they live in the git history only. The two Sur-Tech PRs that were still open (#5 demo data and #9 Supabase hardening) are the exception: their changes *are* in `amicable/`.
