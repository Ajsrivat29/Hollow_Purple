# PR #7: Voice hotfix: back to the main model, quick-model failures fall through, no mic level gate

_Archived from Sur-Tech/Gaicom-Hackathon-2026 (private) when it was fused into Hollow_Purple. Read-only record._

- **State:** MERGED
- **Branch:** `fix/voice-hotfix` into `main`
- **Author:** CapitaineHaddock67
- **Opened:** 2026-12-06
- **Merged:** 2026-12-06 by CapitaineHaddock67 (merge commit `8d03cfc`)
- **Head commit:** `5979405`
- **Size:** +83 / -185 across 8 files

## Description

Hotfix for #6: voice in production was failing on almost every turn.

## What was wrong
- #6 switched voice to `AMICABLE_VOICE_MODEL=auto`, so simple requests tried the quick Gemini model first. In production that call fails with an error the client treats as final (not a rate limit or outage), so the turn ended with a 502 and never fell back to the main model. Checked on the live site: simple voice requests returned 502, while typed and multi-step requests reached the model.
- The mic level gate from #6 was never tested on a real microphone and could ignore a quiet mic entirely.

## Changes
- Voice defaults back to `smart` (the main model), as before #6.
- If the quick model is used (`fast`/`auto`) and fails in any way, the next model answers instead of the turn failing.
- Mic level gate removed. Kept: muting while Amicable speaks (+450 ms), "stop" still works while it talks, repeated final transcripts dropped, one request at a time. Confidence floor back to 0.45.
- The page's quiet retry now happens only after a dropped connection or timeout, not after an AI error, to avoid spending more quota.

## Separately: the AI quota is used up right now
While testing production, typed and multi-step requests got 429 (rate-limited) from the provider. That's the free-tier quota, likely drained by today's eval run (85 cases on the real model). It recovers on its own, or with a paid key. This PR can't change that, but voice now says so once instead of repeating it.

## Testing
- `npm test`: 252 passing. New test: a quick model that returns 400 falls through to the main model (normal and streaming); it fails on the pre-fix client.
- `npm run typecheck` (rebuilds `api/`) and `npm run build` pass.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Commits (1)

- `5979405` Voice hotfix: back to the main model, quick-model failures fall throu…

## Files changed (8)

- `api/_seed.js` (+12 / -2)
- `api/index.js` (+13 / -3)
- `server/ai/assistant.ts` (+3 / -3)
- `server/ai/client.ts` (+13 / -2)
- `src/components/AmicableVoice.tsx` (+4 / -4)
- `src/voice.ts` (+9 / -119)
- `tests/amicable-turns.test.ts` (+26 / -4)
- `tests/wake.test.ts` (+3 / -48)

## Comments (1)

<details><summary>vercel, 2026-12-06</summary>

[vc]: #Y1UPqZMAW8wDxzYTnUPWs1Pdu5J+eDmwLIFfMXsrSt8=:eyJpc01vbm9yZXBvIjp0cnVlLCJ0eXBlIjoiZ2l0aHViIiwicHJvamVjdHMiOlt7Im5hbWUiOiJhbWljYWJsZSIsInByb2plY3RJZCI6InByal9oTmtkQ1lkT1FBM0p4Tm1nNFM1TkxTNWNGRDdYIiwiaW5zcGVjdG9yVXJsIjoiaHR0cHM6Ly92ZXJjZWwuY29tL3N1ci10ZWNocy1wcm9qZWN0cy9hbWljYWJsZS8zQjJGN21VcGl6TTlDd3NpVjdSRng0TUJ0eld2IiwicHJldmlld1VybCI6ImFtaWNhYmxlLWdpdC1maXgtdm9pY2UtaG90Zml4LXN1ci10ZWNocy1wcm9qZWN0cy52ZXJjZWwuYXBwIiwibmV4dENvbW1pdFN0YXR1cyI6IkRFUExPWUVEIiwibGl2ZUZlZWRiYWNrIjp7InJlc29sdmVkIjowLCJ1bnJlc29sdmVkIjowLCJ0b3RhbCI6MCwibGluayI6ImFtaWNhYmxlLWdpdC1maXgtdm9pY2UtaG90Zml4LXN1ci10ZWNocy1wcm9qZWN0cy52ZXJjZWwuYXBwIn0sInJvb3REaXJlY3RvcnkiOm51bGx9XX0=
The latest updates on your projects. Learn more about [Vercel for GitHub](https://vercel.link/github-learn-more).

| Project | Deployment | Actions | Updated |
| :--- | :----- | :------ | :------ |
| <a href="https://vercel.com/sur-techs-projects/amicable"><sup><img src="https://vercel.com/api/www/avatar?projectId=prj_hNkdCYdOQA3JxNmg4S5NLS5cFD7X&teamId=team_6RHNnHK8Sz2KdVOWwSNWGr8O&s=32" width="16" height="16" align="middle" alt="" /></sup></a> [amicable](https://vercel.com/sur-techs-projects/amicable) | ![Ready](https://vercel.com/static/status/ready.svg) [Ready](https://vercel.com/sur-techs-projects/amicable/3B2F7mUpizM9CwsiV7RFx4MBtzWv) | [Preview](https://amicable-git-fix-voice-hotfix-sur-techs-projects.vercel.app) | <relative-time datetime="2026-12-06T04:38:49.807Z">Dec 6, 2026 4:38am UTC</relative-time> |

</details>
