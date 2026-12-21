# PR #6: Amicable: greet once, no "swamped" spam, mic gate, appointments sync, closed-day booking, row and font fixes

_Archived from Sur-Tech/Gaicom-Hackathon-2026 (private) when it was fused into Hollow_Purple. Read-only record._

- **State:** MERGED
- **Branch:** `fix/amicable-voice-appointments` into `main`
- **Author:** CapitaineHaddock67
- **Opened:** 2026-12-06
- **Merged:** 2026-12-06 by CapitaineHaddock67 (merge commit `4fa430f`)
- **Head commit:** `9038715`
- **Size:** +935 / -177 across 20 files

## Description

Fixes seven issues in the Amicable voice assistant, the Appointments page and the Tools page.

## What was wrong and what changed

**1. The intro repeated.** Every time the voice panel opened, the page asked for a new greeting, and the server added another "Hey Alex, right now you've got…" to the conversation. The model then copied it.
- The server remembers the greeting per conversation (also in the signed `carry`, so other server copies know).
- The page keeps a per-session flag and never asks twice at once.
- New voice prompt rule: never re-introduce yourself.

**2. "I'm a little swamped right now…" over and over.** The page turned *any* error containing "try again" into that line, including dropped connections and 500s. On the server, a 25 s timeout per model across up to five models could run past Vercel's 60 s limit, so the stream was cut while the panel sat on "Thinking…".
- Voice turns: at most 12 s per model call and a 30 s budget. No new model or round starts after that, so a turn always ends inside the limit.
- One turn at a time: a newer message cancels the one in flight. The server stops the old turn instead of answering 409 "still working", and stops when the browser disconnects.
- Errors now say what happened: 429 (rate limit) or 504 (too slow). The page retries once quietly if nothing was said yet, and never says the same failure line twice in a row.
- `AMICABLE_VOICE_MODEL` now defaults to `auto` (fast model for single requests, smart model for multi-step ones). Set it to `smart` for the old behavior.

**3. Mic sensitivity and self-hearing.**
- While Amicable speaks, plus 450 ms after, the mic only reacts to a clear "stop". General barge-in is removed.
- New level gate on the echo-cancelled mic (adaptive noise floor): a transcript only counts if someone spoke close to the mic for at least 300 ms, so quiet chatter or another call is ignored.
- Ignored chatter and repeated final results are never glued onto the next request. Confidence floor raised to 0.55.

**4. Bookings didn't show up in Appointments.** They were saved to the same table, but after an Amicable action the page reset to the current week.
- Booking, move and cancel links carry `?date=`, and the page opens on that week.
- For 15 s after a change, reads send `X-Amicable-Fresh`, so another serverless copy checks for the newest saved data instead of waiting out its 3 s window.

**5. Booking on closed days.** No code blocked it; the prompt showed "Sunday closed" and the model refused.
- New prompt rule: hours are for customers, not the owner.
- The tool result gets an `outside_hours` note the model can mention.
- Default length is 60 minutes, so the model doesn't stop to ask.
- The Book form takes any time on any day.
- The customer-facing receptionist still only offers open times.

**6. Time overlapping the title on `/app/appointments`.** The time sat in a 120 px box but "10:30 AM–11:30 AM" is wider. It's now a grid with a 175 px time column; on phones the time takes its own line.

**7. Broken `x` in "Expense Tracker".** The variable Josefin Sans draws `x` as overlapping outlines without the overlap flag, which some renderers fill with a gap where the strokes cross. Switched to the unmodified static Josefin Sans (`@fontsource/josefin-sans`, weights 400 to 700). I couldn't reproduce the glitch on a Mac, so please confirm on the machine where it showed. Outfit, the body font, has the same `x` structure.

## Testing
- `npm test`: 256 passing (238 before). New: `tests/amicable-turns.test.ts` (greet once, supersede, cancel on disconnect, time budget, error types, closed-day book/find/move), level-gate tests in `tests/wake.test.ts`, and a cross-instance fresh-read test in `tests/cloud-sync.test.ts`.
- `npm run typecheck` (regenerates `api/`) and `npm run build` pass.
- Browser end to end on the demo (Harbor Point, closed Sundays), with a simulated mic, a scripted speech recognizer and a scripted model (no working model key locally). Checked:
  - greeting once across panel reopen
  - nothing sent while it speaks
  - quiet chatter ignored
  - repeated transcript sends one request
  - Sunday booking opens Appointments on that week and is listed
  - moving it to Monday 2 PM works
  - two 429s: the busy line is spoken once
- **Not yet tested with a real model:** please run `npm run eval` with a key to check the new prompt rules.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Commits (1)

- `9038715` Amicable: greet once, no "swamped" spam, mic gate, appointments sync,…

## Files changed (20)

- `api/_seed.js` (+45 / -10)
- `api/index.js` (+127 / -31)
- `package-lock.json` (+7 / -7)
- `package.json` (+1 / -1)
- `server/ai/assistant.ts` (+104 / -23)
- `server/ai/client.ts` (+60 / -9)
- `server/cloudSync.ts` (+3 / -1)
- `server/routes/account.ts` (+5 / -2)
- `src/api.ts` (+18 / -5)
- `src/components/AmicableVoice.tsx` (+65 / -18)
- `src/components/ui.tsx` (+2 / -1)
- `src/main.tsx` (+7 / -1)
- `src/pages/app/AppointmentsPage.tsx` (+33 / -15)
- `src/styles/app.css` (+9 / -1)
- `src/styles/restaurant.css` (+1 / -1)
- `src/voice.ts` (+181 / -38)
- `tests/amicable-turns.test.ts` (+185 / -0)
- `tests/amicable.test.ts` (+8 / -6)
- `tests/cloud-sync.test.ts` (+23 / -0)
- `tests/wake.test.ts` (+51 / -7)

## Comments (1)

<details><summary>vercel, 2026-12-06</summary>

[vc]: #vKObxP4MP5hV+96+k6JlX5YEs6Zixz1agWLCyqPs0Q8=:eyJpc01vbm9yZXBvIjp0cnVlLCJ0eXBlIjoiZ2l0aHViIiwicHJvamVjdHMiOlt7Im5hbWUiOiJhbWljYWJsZSIsInByb2plY3RJZCI6InByal9oTmtkQ1lkT1FBM0p4Tm1nNFM1TkxTNWNGRDdYIiwibGl2ZUZlZWRiYWNrIjp7InJlc29sdmVkIjowLCJ1bnJlc29sdmVkIjowLCJ0b3RhbCI6MCwibGluayI6ImFtaWNhYmxlLWdpdC1maXgtYW1pY2FibGUtdm9pY2UtYXBwb2ludG1lbnRzLXN1ci10ZWNocy1wcm9qZWN0cy52ZXJjZWwuYXBwIn0sImluc3BlY3RvclVybCI6Imh0dHBzOi8vdmVyY2VsLmNvbS9zdXItdGVjaHMtcHJvamVjdHMvYW1pY2FibGUvQ3FTUEFUekNjREsyeW45dGMxZjJ6b3hiN2lpOSIsInByZXZpZXdVcmwiOiJhbWljYWJsZS1naXQtZml4LWFtaWNhYmxlLXZvaWNlLWFwcG9pbnRtZW50cy1zdXItdGVjaHMtcHJvamVjdHMudmVyY2VsLmFwcCIsIm5leHRDb21taXRTdGF0dXMiOiJERVBMT1lFRCJ9XX0=
The latest updates on your projects. Learn more about [Vercel for GitHub](https://vercel.link/github-learn-more).

| Project | Deployment | Actions | Updated |
| :--- | :----- | :------ | :------ |
| <a href="https://vercel.com/sur-techs-projects/amicable"><sup><img src="https://vercel.com/api/www/avatar?projectId=prj_hNkdCYdOQA3JxNmg4S5NLS5cFD7X&teamId=team_6RHNnHK8Sz2KdVOWwSNWGr8O&s=32" width="16" height="16" align="middle" alt="" /></sup></a> [amicable](https://vercel.com/sur-techs-projects/amicable) | ![Ready](https://vercel.com/static/status/ready.svg) [Ready](https://vercel.com/sur-techs-projects/amicable/CqSPATzCcDK2yn9tc1f2zoxb7ii9) | [Preview](https://amicable-git-fix-amicable-voice-appointments-sur-techs-projects.vercel.app) | <relative-time datetime="2026-12-06T04:24:42.439Z">Dec 6, 2026 4:24am UTC</relative-time> |

</details>
