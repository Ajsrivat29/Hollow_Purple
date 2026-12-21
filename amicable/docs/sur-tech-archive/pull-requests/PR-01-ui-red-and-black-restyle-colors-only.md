# PR #1: ui: red and black restyle (colors only)

_Archived from Sur-Tech/Gaicom-Hackathon-2026 (private) when it was fused into Hollow_Purple. Read-only record._

- **State:** CLOSED
- **Branch:** `amicable-red-black` into `main`
- **Author:** Sur-Tech
- **Opened:** 2026-12-05
- **Closed without merging:** 2026-12-05
- **Head commit:** `0fc520c`
- **Size:** +103 / -101 across 8 files

## Description

Recolors the Amicable platform from indigo to a sleek red-and-black look. Only colors change: no layout, markup or logic changes.

- Tokens: near-black ink and sidebar, red brand (#e11d2e), neutral greys
- Sidebar: solid black, thin red marker on the active page
- Landing, auth, storefront hero: black and red instead of indigo
- Kitchen, phone and ordering screens: neutral greys instead of cream/brown
- List rows and outline buttons stay black, red on hover
- Favicon and theme-color to match
- Fix: kitchen header stats were white on white (.stat collided with the platform card style)

vitest 61/61, tsc clean.

## Commits (1)

- `0fc520c` ui: red and black restyle (colors only)

## Files changed (8)

- `index.html` (+1 / -1)
- `public/favicon.svg` (+1 / -1)
- `src/components/AppShell.tsx` (+1 / -1)
- `src/pages/KitchenPage.tsx` (+2 / -2)
- `src/pages/PhonePage.tsx` (+1 / -1)
- `src/pages/app/InboxPage.tsx` (+1 / -1)
- `src/styles/app.css` (+57 / -55)
- `src/styles/restaurant.css` (+39 / -39)

## Comments (0)
