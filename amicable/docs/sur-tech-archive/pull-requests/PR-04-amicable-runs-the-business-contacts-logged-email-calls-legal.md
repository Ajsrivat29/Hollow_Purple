# PR #4: Amicable runs the business: contacts, logged email & calls, legal guardrail, guided setup, repeat past actions

_Archived from Sur-Tech/Gaicom-Hackathon-2026 (private) when it was fused into Hollow_Purple. Read-only record._

- **State:** MERGED
- **Branch:** `feat/amicable-control` into `main`
- **Author:** CapitaineHaddock67
- **Opened:** 2026-12-05
- **Merged:** 2026-12-05 by Sur-Tech (merge commit `440bb0a`)
- **Head commit:** `7cf3ae9`
- **Size:** +2216 / -406 across 28 files

## Description

## What this does

Amicable can now run more of the business by voice or chat, with a hard stop on legal paperwork.

**Tool library**
- Removes the 7 placeholder tools that didn't work (Inventory, Staff Schedules, Workflow Automation, Online Payments, Promotional Messaging, Email Inbox, Job Tracker). Every tool left works.
- The AI Tools page stays the per-business selector, and now says what's always built in. The empty "Coming soon" filter is gone.
- The Email & Message Writer becomes **Reply Writer** (Inbox replies only).

**Email and calls only through Amicable**
- The Writer's Email tab and `mailto:` links are gone. Amicable shows the draft or call script and waits for a yes.
- **Staff & suppliers** contacts: new `contacts` table, a My Business card, and `/api/b/:bid/contacts`. Owners can say "call our cheese supplier" or "email the schedule to Sarah".
- Every email and call is logged with its full text (new `outbound_log` table, shown in My Business → "Emails & calls by Amicable").
- Twilio reports call status (ringing, completed, busy, no answer) to `POST /api/b/:bid/hooks/twilio/call-status`, which only accepts requests with a valid `X-Twilio-Signature`.
- The webhook address comes from `PUBLIC_URL`, or Vercel's production URL automatically.
- Missing keys are named exactly. `TWILIO_PHONE_NUMBER` works as well as `TWILIO_FROM_NUMBER`.

**Legal / compliance guardrail**
- Creating, changing or deleting contracts, policies, licenses, permits, insurance or tax documents needs the owner's yes to that exact action, every time.
- Enforced in the tool layer (`needsYes(..., { legal: true })`), not only in the prompt. An earlier yes never counts.

**More control**
- Move or cancel bookings (cancelling asks first).
- Edit customers, documents and business details.
- Open pages already filtered: Customers and Documents read `?q=` / `?category=`; Tasks reads `?done=1`.

**Learning and setup**
- Amicable sees missing staff, suppliers and business details and offers to fill them in, one question at a time.
- Corrections are saved to memory.
- `find_past_actions` returns earlier emails, calls, orders, invoices, bookings, tasks and expenses (by words, date, or "last Friday"), so "replicate last Friday's order" or "same follow-up for the flour vendor" is redone with the normal tools and their yes check.

**Wake word**
- "Hey Amicable" already existed. Adds a sidebar switch with a pulsing listening indicator.

## Notes for review
- Both new tables have `business_id`, so `cloudSync` saves them to Supabase like the rest of a business.
- Rebased on `main` at c2a814b. The `api/` bundle was regenerated.

## Testing
- `npm test`: 202 passed, including 17 new tests in `tests/amicable-control.test.ts`. The new tests cover:
  - contacts, including tenant isolation
  - emailing and calling by role, with the log
  - the Twilio webhook: valid, missing, wrong-token and tampered signatures, plus another business's call
  - the legal gate: an earlier yes doesn't count, and everyday documents still edit directly
  - guided setup
  - "last Friday" replay
  - filtered navigation
  - moving and cancelling bookings
- Placeholder and route tests were updated to match. `npm run typecheck` and `vite build` are clean.
- In headless Chrome, I checked the Settings cards, the `?q=` filter, the Writer tabs and the sidebar indicator, with no console errors.
- **Not tested:** a live AI conversation (no working AI key locally; tests use the scripted model), and real Twilio or SMTP sends.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Commits (1)

- `7cf3ae9` Amicable runs the business: contacts, logged email and calls, legal g…

## Files changed (28)

- `.env.example` (+4 / -0)
- `api/_seed.js` (+234 / -104)
- `api/index.js` (+677 / -173)
- `server/ai/assistant.ts` (+248 / -26)
- `server/ai/setup.ts` (+126 / -0)
- `server/app.ts` (+7 / -1)
- `server/caller.ts` (+36 / -6)
- `server/contacts.ts` (+131 / -0)
- `server/db.ts` (+37 / -0)
- `server/mailer.ts` (+6 / -0)
- `server/outbound.ts` (+81 / -0)
- `server/routes/workspace.ts` (+60 / -8)
- `server/services.ts` (+8 / -0)
- `shared/platform.ts` (+4 / -43)
- `src/components/AmicableVoice.tsx` (+22 / -0)
- `src/components/AppShell.tsx` (+4 / -2)
- `src/components/ContactsCard.tsx` (+124 / -0)
- `src/pages/app/CustomerDetailPage.tsx` (+2 / -1)
- `src/pages/app/CustomersPage.tsx` (+6 / -3)
- `src/pages/app/DocumentsPage.tsx` (+9 / -4)
- `src/pages/app/SettingsPage.tsx` (+3 / -0)
- `src/pages/app/TasksPage.tsx` (+5 / -3)
- `src/pages/app/ToolsPage.tsx` (+2 / -1)
- `src/pages/app/WritePage.tsx` (+6 / -21)
- `src/styles/amicable-voice.css` (+7 / -0)
- `tests/acceptance.test.ts` (+2 / -1)
- `tests/amicable-control.test.ts` (+355 / -0)
- `tests/platform.test.ts` (+10 / -9)

## Comments (1)

<details><summary>vercel, 2026-12-05</summary>

[vc]: #nFgz44RTkJduDCoJ/w7PaC1dO77mzrHdJjfrdJrxMLI=:eyJpc01vbm9yZXBvIjp0cnVlLCJ0eXBlIjoiZ2l0aHViIiwicHJvamVjdHMiOlt7Im5hbWUiOiJhbWljYWJsZSIsInByb2plY3RJZCI6InByal9oTmtkQ1lkT1FBM0p4Tm1nNFM1TkxTNWNGRDdYIiwiaW5zcGVjdG9yVXJsIjoiaHR0cHM6Ly92ZXJjZWwuY29tL3N1ci10ZWNocy1wcm9qZWN0cy9hbWljYWJsZS9HVmt6OXFnbm9pYXVBVkg0S2YzeFFtWjNXaVdNIiwicHJldmlld1VybCI6ImFtaWNhYmxlLWdpdC1mZWF0LWFtaWNhYmxlLWNvbnRyb2wtc3VyLXRlY2hzLXByb2plY3RzLnZlcmNlbC5hcHAiLCJuZXh0Q29tbWl0U3RhdHVzIjoiREVQTE9ZRUQiLCJsaXZlRmVlZGJhY2siOnsicmVzb2x2ZWQiOjAsInVucmVzb2x2ZWQiOjAsInRvdGFsIjowLCJsaW5rIjoiYW1pY2FibGUtZ2l0LWZlYXQtYW1pY2FibGUtY29udHJvbC1zdXItdGVjaHMtcHJvamVjdHMudmVyY2VsLmFwcCJ9LCJyb290RGlyZWN0b3J5IjpudWxsfV19
The latest updates on your projects. Learn more about [Vercel for GitHub](https://vercel.link/github-learn-more).

| Project | Deployment | Actions | Updated |
| :--- | :----- | :------ | :------ |
| <a href="https://vercel.com/sur-techs-projects/amicable"><sup><img src="https://vercel.com/api/www/avatar?projectId=prj_hNkdCYdOQA3JxNmg4S5NLS5cFD7X&teamId=team_6RHNnHK8Sz2KdVOWwSNWGr8O&s=32" width="16" height="16" align="middle" alt="" /></sup></a> [amicable](https://vercel.com/sur-techs-projects/amicable) | ![Ready](https://vercel.com/static/status/ready.svg) [Ready](https://vercel.com/sur-techs-projects/amicable/GVkz9qgnoiauAVH4Kf3xQmZ3WiWM) | [Preview](https://amicable-git-feat-amicable-control-sur-techs-projects.vercel.app) | <relative-time datetime="2026-12-05T22:45:18.140Z">Dec 5, 2026 10:45pm UTC</relative-time> |

</details>
