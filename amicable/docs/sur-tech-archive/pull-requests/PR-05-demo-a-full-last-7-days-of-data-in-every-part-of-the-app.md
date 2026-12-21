# PR #5: Demo: a full last 7 days of data in every part of the app

_Archived from Sur-Tech/Gaicom-Hackathon-2026 (private) when it was fused into Hollow_Purple. Read-only record._

- **State:** OPEN
- **Branch:** `feat/demo-data` into `main`
- **Author:** CapitaineHaddock67
- **Opened:** 2026-12-06
- **Head commit:** `5caddd4`
- **Size:** +655 / -4 across 2 files

## Description

Adds a week of realistic fake activity to both demo businesses, so every page and Amicable tool has something to show and test against. Only the seed changed (`server/seedDemo.ts`, plus the rebuilt `api/_seed.js` and `api/index.js`). The seed still only fills an empty database, and Vercel instances still seed identically.

**Amicable (restaurant), owner@amicable.example**
- Staff & suppliers: 7 more (Maya, Diego, Hannah, Northeast Flour Mills, Shore Beverage, Riverton Fire Safety, Gina Russo CPA)
- Emails & calls log: 13 entries with sent, failed then resent, no-answer then completed, busy, and completed with duration
- Quotes, invoices and receipts:
  - Boosters quote, accepted, turned into an invoice and paid
  - Office Park invoice, sent and unpaid
  - Party receipt
  - Fire Station draft quote
- Appointments: catering tastings, an interview no-show, a supplier meeting, hood cleaning; upcoming health inspection and tasting
- Inbox: 4 answered threads (gluten-free question, phone order, holiday hours, cold-pizza complaint) and 1 open thread
- Tasks: 4 finished this week and 4 open
- Expenses: 7 more (payroll, flour, drinks, card fees, hood cleaning, cheese, supplies)
- Documents:
  - Uploads: lease, liability insurance (expires in 60 days), Q3 sales tax return
  - Drafted: staff policy, catering agreement, holiday catering proposal, thank-you letter
  - The agreement and policy are the legal types the guardrail asks about
- Other:
  - 6 AI memories
  - 2 regular pickup orders (John Carter on Fridays, Fire Station 2 on Tuesdays and Thursdays)
  - 7 regular and catering customers
  - Notifications and an activity feed
- Also turns on the document generator and the form assistant

**Harbor Point Realty, owner@harborpoint.example**
- 7 team members and partners (agent, coordinator, inspector, photographer, sign shop, lender, title company)
- 3 new leads, each with a notification
- 6 appointments (completed, no-show, upcoming)
- 3 resolved inbox threads
- 5 tasks (3 finished)
- 6 expenses
- An invoice (paid) and a quote
- 6 emails and calls
- Listing agreement and safety policy drafts, a welcome letter, and a seller disclosure upload
- 5 AI memories
- Also turns on expenses, invoices and the form assistant

**Checks**
- `npm run typecheck` passes.
- A fresh `seed:demo` gives no skipped events.
- The contacts, outbound, invoices, appointments, conversations, tasks, expenses, documents, memory, notifications and activity endpoints return the new data for both owners.
- The full Vitest run is not clean. Different tests time out on each run, 1 to 10 per run, because the local machine was overloaded (load average around 25). No test reads the seed.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Commits (1)

- `5caddd4` Demo: a full last 7 days of data in every part of the app

## Files changed (2)

- `api/_seed.js` (+334 / -2)
- `server/seedDemo.ts` (+321 / -2)

## Comments (1)

<details><summary>vercel, 2026-12-06</summary>

[vc]: #EZcUiX6Gbn5CNB2mbZx5zWd6oMTHvEiPvit0L5v3sU0=:eyJpc01vbm9yZXBvIjp0cnVlLCJ0eXBlIjoiZ2l0aHViIiwicHJvamVjdHMiOlt7Im5hbWUiOiJhbWljYWJsZSIsInByb2plY3RJZCI6InByal9oTmtkQ1lkT1FBM0p4Tm1nNFM1TkxTNWNGRDdYIiwiaW5zcGVjdG9yVXJsIjoiaHR0cHM6Ly92ZXJjZWwuY29tL3N1ci10ZWNocy1wcm9qZWN0cy9hbWljYWJsZS9HVGNIeGEySEVGaGVuN3RDYTlidXhqWGQxc1g4IiwicHJldmlld1VybCI6ImFtaWNhYmxlLWdpdC1mZWF0LWRlbW8tZGF0YS1zdXItdGVjaHMtcHJvamVjdHMudmVyY2VsLmFwcCIsIm5leHRDb21taXRTdGF0dXMiOiJERVBMT1lFRCIsImxpdmVGZWVkYmFjayI6eyJyZXNvbHZlZCI6MCwidW5yZXNvbHZlZCI6MCwidG90YWwiOjAsImxpbmsiOiJhbWljYWJsZS1naXQtZmVhdC1kZW1vLWRhdGEtc3VyLXRlY2hzLXByb2plY3RzLnZlcmNlbC5hcHAifSwicm9vdERpcmVjdG9yeSI6bnVsbH1dfQ==
The latest updates on your projects. Learn more about [Vercel for GitHub](https://vercel.link/github-learn-more).

| Project | Deployment | Actions | Updated |
| :--- | :----- | :------ | :------ |
| <a href="https://vercel.com/sur-techs-projects/amicable"><sup><img src="https://vercel.com/api/www/avatar?projectId=prj_hNkdCYdOQA3JxNmg4S5NLS5cFD7X&teamId=team_6RHNnHK8Sz2KdVOWwSNWGr8O&s=32" width="16" height="16" align="middle" alt="" /></sup></a> [amicable](https://vercel.com/sur-techs-projects/amicable) | ![Ready](https://vercel.com/static/status/ready.svg) [Ready](https://vercel.com/sur-techs-projects/amicable/GTcHxa2HEFhen7tCa9buxjXd1sX8) | [Preview](https://amicable-git-feat-demo-data-sur-techs-projects.vercel.app) | <relative-time datetime="2026-12-06T01:58:30.410Z">Dec 6, 2026 1:58am UTC</relative-time> |

</details>
