# Essex Local

A directory of small, independent businesses in Essex County, New Jersey — focused on
**Livingston** and **Millburn / Short Hills**, plus West Orange, Roseland and Maplewood.

## See the map (no API keys needed)

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone --branch working-branch https://github.com/Ajsrivat29/Essex_County.git
cd Essex_County
npm ci
npm run dev                     # then open http://localhost:3000
```

The map and business listings work without a key, account or `.env` file.


- Natural-language search: _“pizza in Millburn open now”_ or _“pharmacy near Livingston”_
- Category, town, open-now and offers filters, kept in sync with the search text
- Results sorted by best match or name
- Sticky map with custom markers, highlights and a list/map toggle on mobile
- **Plan a visit** filters by regular business hours for a chosen weekday and time in Eastern Time
- **My route** keeps up to four stops on your device, suggests an order by distance, and opens walking or driving directions
- **Compare with AI** compares up to eight displayed listings using your visit criteria and cites the directory details behind each match
- **Ask before you go** checks listed hours, contact details, and published offer terms for one business and gives you a follow-up question when an answer is missing
- Detail panel with photos, hours, editorial summary and an **Offers & Deals** section
- Known national and large regional chains are excluded
- Light/dark mode, keyboard accessible, responsive

Built with Next.js, TypeScript, Tailwind CSS, OpenStreetMap and MapLibre.

---

## Data and photos

The directory uses OpenStreetMap listings with OpenFreeMap and MapLibre, plus
independent businesses verified from published sources in `data/local-listings.json`.
No API keys or billing account are required. Known national and large regional
brands are excluded using OpenStreetMap brand tags and the list in `config/chains.ts`.

A copy of the county's business data ships in [`data/snapshot/`](data/snapshot/README.md), so listings show
at once on a fresh install. The app then downloads a newer copy in the background, saves it in `data/cache/`
and refreshes it at most once a day. The directory keeps the newer map data if a
mirror returns an older dataset. The public data servers
(overpass-api.de, overpass.private.coffee, maps.mail.ru) are volunteer-run with no uptime guarantee; set
`OVERPASS_URL` in `.env` to use only one you choose. No free service can promise to stay free forever.

Shop thumbnails use public preview images from business websites or OpenStreetMap.
Cards without a working photo use the official business logo when one is listed
in `data/business-logos.json`. If neither image is available or loads, Essex Local
generates a PNG with initials and a category color. Photos and official logos link
to their source.

On a running server, browsing the directory starts a bounded background check
for images on listed business websites, prioritizing listings added by a recent
OpenStreetMap refresh. It checks up to four websites per five-minute interval
and caches the results in `data/cache/website-images.json`. A writable persistent
cache directory keeps the images across restarts. Use `AUTO_BUSINESS_IMAGES=false`
to turn off new checks.

The website checks and OpenStreetMap updates require no API keys. For Gemini
review, set `REVIEW_BUSINESS_IMAGES=true` and add `GEMINI_API_KEY` in the server
environment or ignored `.env.local`. The site checks the business name and
address or phone on the official website, then sends up to four JPEG, PNG or
WebP images to Gemini to identify a logo and storefront photo. The worker
checks one business per five-minute interval and limits Gemini review to 12
businesses in a rolling 24-hour period per cache. Model calls can incur
provider charges. Listings without a verifiable image can still appear.

OpenStreetMap data is © OpenStreetMap contributors under the
[ODbL](https://www.openstreetmap.org/copyright).

### Scripts

| Command             | What it does                        |
| ------------------- | ----------------------------------- |
| `npm run dev`       | Dev server (Turbopack)              |
| `npm run build`     | Production build                    |
| `npm start`         | Serve the production build          |
| `npm test`          | Unit tests (parser, ranking, chains, offers) |
| `npm run lint`      | ESLint                              |
| `npm run typecheck` | TypeScript                          |
| `npm run claims`    | Review, approve or release business claims |
| `npm run analytics:seed` | Add the Owner Analytics demo owners (`-- --remove` to take them away) |
| `npm run mail:check` | Send a test email                  |

---

## How it works

The browser calls the Next.js search and details routes, which read the county
dataset. Category matching is configured in `config/osm-categories.ts`.

### Search

`lib/parser.ts` is a small rule-based parser (keywords + regex). It pulls out:

| Example text | Becomes |
| --- | --- |
| `pharmacy`, `restaurants`, `salons` | Category chip (word removed from the query) |
| `pizza`, `sushi`, `bakery`, `dentist` | Category chip **and** kept as the search term |
| `in Millburn`, `near Livingston`, `short hills` | Town |
| `4.5+ star`, `rated 4 or higher`, `top rated` | Minimum rating |
| `open now`, `open late` | Open now |
| `cheap`, `$$`, `upscale` | Price level |

Text left after parsing is matched against business names and categories.
The “Understood” pills show the filters recognized in the query. The free data
source does not supply ratings or price levels.

### Chains

`config/chains.ts` holds the list of excluded chains. Matching is case/punctuation-insensitive
and only at the start of a name (“The Home Depot” → Home Depot; “Sal’s Subway Deli” is _not_ Subway).

### Offers & deals

Live listings show deals discovered on the business's official website. Each deal
links to the source and shows when it was last checked. An open detail panel
refreshes every two minutes while its tab is visible. The sample offers in
`data/offers.json` are used only for fictional demo listings.

#### How the agents work

The worker starts with independent businesses in OpenStreetMap. It verifies the
business name on the site, and the street address or phone number on the home
page, a contact page or the page's structured data ("Avenue" and "Ave" count as
the same). It honors robots.txt and checks up to three relevant same-site links.
An extraction agent proposes deals with source quotes, and code rejects any whose
wording, restrictions, code or dates are not in the page text. A second agent then
reads the whole page and approves or rejects each proposal, checking dates,
locations, restrictions and redemption terms. A deal appears only when it passes
both. Standing deals such as a senior discount count. Pages without offer
evidence use no model calls.

The offer scanner reads with OpenRouter's `openrouter/free` model and checks with
Gemini, using your Gemini keys in turn (and `GEMINI_OFFER_FREE_API_KEY` first,
if set). When one service is limited or down, the other covers for it.

#### Run the worker

Set `OFFER_SCAN_ENABLED=true` and the key in the server environment or ignored
`.env.local`. On an always-on Node server, `npm run dev` and `npm start` launch
background scanning. By default it checks up to eight due businesses per run,
waits 15 minutes between runs, and caps automatic and manual publishing at
40 model requests per UTC day. New or changed pages get reviewed. Unchanged
pages are rechecked without model calls. Stale or expired offers drop off.

```bash
npm run offers:scan -- --inventory
npm run offers:scan -- --dry-run --limit 5
npm run offers:scan -- --review --place osm-node-12618832503 --max-calls 8
npm run offers:scan -- --apply
```

`--review` prints the source quotes and decisions without publishing and uses
the provider's account quota. `--apply` uses the same persistent quota and lock
as the background worker. If the host stops processes between requests, set
`OFFER_SCAN_BACKGROUND=false` and schedule the `--apply` command on an always-on
worker. Both processes need the same persistent `OFFER_SCAN_STATE_PATH` and
directory. The default path is `data/cache/discovered-offers.json`.

#### On Vercel

Nothing runs between requests there, so the always-on worker is off and a daily Vercel Cron
(`vercel.json`, `/api/cron/offers`, between 09:00 and 10:00 UTC on the free plan) does the work: it
first re-checks the businesses whose offers are showing (an unchanged page costs no model call, and
this keeps their 72-hour verification from running out), then reads other businesses that are due,
until about 200 seconds or the day's `OFFER_SCAN_DAILY_CALLS` (default 100) are used. What it finds is
saved in the database with the rest of the data. `data/snapshot/offers.json` holds the findings from
the last local scan, so a new deployment or clone shows offers at once; the daily check then takes
over, business by business. Anyone may call the route unless `CRON_SECRET` is set (Vercel then sends
it as a bearer token); calls are held back for an hour after a run and the daily limit still applies.
To refresh the snapshot after a local scan: `cp data/cache/discovered-offers.json data/snapshot/offers.json`.

An offer with no end date whose wording names only another month ("All November long" in December)
is not shown, even while its verification is current.

The worker saves progress after each business and backs off on provider errors.
Previously confirmed offers can remain visible until their verification expires
during a temporary outage. A `.lock` file left by a forced shutdown is cleared
automatically after 15 minutes.

---

## Near me and Good to know

**Near me** asks the browser for the visitor's location when pressed, sorts results
by distance and shows distance, drive and walking time on each card. Times are
estimates from straight-line distance, marked “≈”; no routing service or key is
involved. Where a listing has hours, it also says whether the business will be
**open when you arrive**. The location is rounded to about 100 m, kept in memory
only, and sent to the search in a request header, never in a web address.

**Good to know** in a listing shows access, dogs, outdoor seating, diet, takeout,
reservations and payment facts from OpenStreetMap tags, and searches such as
“wheelchair accessible restaurant” find them. Most listings have no such tags;
nothing is inferred, so a missing fact never means “no”.

## Yelp reviews

Choose **Yelp** in an independent listing’s action row to look up the business
and browse its reviews on Yelp. To display excerpts directly in the listing,
set a server-only `YELP_API_KEY` in `.env.local` or in the host's environment
and restart the app. The key must belong to a [Yelp Places plan with Reviews
access](https://docs.developer.yelp.com/docs/plans). Yelp supplies excerpts and
chooses their order.

Reviews load on demand once the business is matched by location and name. The
server caches the response in memory for one hour. An open review panel checks
for updates every five minutes and when its tab becomes visible. Listing
search and details work without the key.

## Customer AI tools

Choose **Compare with AI** above the search results or **Ask before you go**
in a listing. One model drafts from the actual directory records and current
offers (Groq first), and a separate call reviews the answer and its references
(Gemini first). Any of the four providers takes over when another is limited or
down. Customer and business tools share a limit of 12 requests an hour for each
visitor and 120 model calls a day, and each run appears in the
[AI audit log](#the-ai-audit-log).

## Business tools

Open an independent business in the directory and choose **Business tools**.
Both tools use the same models and limits as the customer tools: one call drafts
and a separate one reviews. Any one AI key is enough.

- **Cross-promotion partner** finds independent businesses from the directory
  within two miles, then proposes a collaboration and a message the owner can
  copy. The site confirms the suggested partner against the local shortlist.
- **Slow-hour promotion** writes a short post around terms supplied by the
  owner. The draft is reviewed for unsupported claims, then the app inserts the
  exact offer, availability, and restrictions into the copyable post.

For the hackathon demo, use the scenario of a café owner who wants more
customers on a quiet Tuesday. Find a local partner, then draft a Tuesday deal
and point out that the owner's restrictions appear verbatim. The public offer
scanner only uses material published on official business websites.

## Free website builder (for shop owners)

A business with no website of its own gets a **Get a free website** button on its card and in its detail sheet, until its owner is [activated](#owner-activated) or a page exists for it. The owner confirms their email, checks their details (prefilled from the listing), and gets a one-page site at `/b/<name>-<4 chars>`. When it is published, the listing's website link points to it.

**How a page is made**

1. **Planner** (Gemini) picks the angle and section order from the owner's facts, and gives each writer its own task.
2. **Writers** (Groq, Gemini, NVIDIA and OpenRouter, whichever three are free to take it) each write one of three copy variants, in parallel. They write short pieces of copy, never HTML.
3. A deterministic **renderer** puts the copy in a fixed, accessible layout and inserts the owner's name, phone, address, hours and prices itself.
4. **Deterministic checks** (plain code) verify every fact against the owner's data, catch invented prices, times, years, phones, emails and addresses, catch claims such as awards, reviews, superlatives and credentials, and check HTML structure, accessibility, WCAG AA contrast, links, and that there are no scripts or inline handlers.
5. **Critic** (Gemini, a separate call) picks the best draft and says pass or fail. Up to 3 fix rounds follow; if it still fails, the problems are shown to the owner. Nothing publishes while a check fails.

**Sharing the load.** Writing is dealt out across all four providers, so no single one does all of it and runs into its free limit. With extra keys set (`GEMINI_API_KEY_2` and so on, up to `GEMINI_API_KEY_20`), Gemini calls go to whichever key has done least; a key that hits a limit or is refused rests while the others carry on. Gemini's small writing jobs use the lite model, which has its own free allowance. Google counts limits per project, so extra keys add room only if they come from different projects.

**When a provider stops answering** (down, rate limited, timed out, rejected key, or repeatedly bad replies), its tasks are shared evenly among the others: each goes to whichever healthy provider has taken over the fewest. The silent one is passed over for a minute (ten for a rejected key or spent quota), then tried again. Any one key is enough to build pages.

Model names live in one file, `config/ai-models.ts`. Logs record which model did each step, never keys, prompts or business details.

A claimed business also gets its owner an account, with promotions and visit counts: see [Owner sign-in](#owner-sign-in-user-screen), and a dashboard of their own numbers: see [Owner Analytics](#owner-analytics).

**Setup**

```bash
cp .env.example .env.local     # then fill in the keys below
npm run ai:check               # live synthetic checks of configured routes: PASS, FAIL, or SKIP
npm run ai:try -- restaurant   # runs the real pipeline once on sample facts
```

| Variable | Needed for | Notes |
|---|---|---|
| `GEMINI_API_KEY` (and `_2` to `_20`), `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `NVIDIA_API_KEY` | building pages | Free tiers; at least one. Only OpenRouter's `:free` models are used, and a free OpenRouter account has a small daily request limit. Free endpoints may keep or learn from what they are sent, and NVIDIA's are meant for trying things out, not production. Server-side only, validated with Zod at startup, never logged. |
| `SESSION_SECRET` | owner login cookies | Required in production. `openssl rand -hex 32` |
| `SMTP_*` or `RESEND_API_KEY` | emailing one-time codes | Optional in development (the code is printed in the server terminal). One is required in production. See [Owner sign-in](#owner-sign-in-user-screen). |
| `SITES_DATA_DIR` | where sites are stored | Default `./data/sites` (gitignored). |

**Owner verification.** An email one-time code (6 digits, 10 minutes, 5 guesses, single use). It signs the owner in (see [owner sign-in](#owner-sign-in-user-screen)). Only the signed-in owner can read the draft, edit, publish, take down or upload. Confirming the code also [activates](#owner-activated) the business, which closes this public form for it: after that the owner comes back through [owner sign-in](#owner-sign-in-user-screen). Where [claim review](#claim-review) is on, publishing also waits for an operator's approval. Texting a phone needs a paid SMS service, so phone codes are development-only.

**Safety.** Pages are served with a policy that blocks all scripts (`default-src 'none'`), `nosniff`, no framing. Saved HTML always comes from the renderer and goes through a sanitizer. Uploads accept only JPEG, PNG and WebP (checked by their bytes, up to 2 MB). Requests are size-limited, validated, same-origin checked and rate limited, because the AI keys are shared by every owner.

**Unclaimed drafts.** A draft nobody has claimed is shown with an "Unclaimed draft" label, a claim link and a "Remove this page" link, is never indexed, and is never used as the business's website. Its listing gets no **Get a free website** button, because a page already exists; the claim link on the draft itself is how its owner takes it over. Nothing creates drafts automatically.

**Tests**

```bash
npm test            # unit tests, with the AI providers mocked
npm run test:e2e    # Playwright in your installed Chrome, against demo businesses and a fake AI server
```

The end-to-end run uses port 3100 and its own build folder (`.next-e2e`), so it does not disturb `npm run dev`. It never calls a real AI provider.

**Known limits**

- Storage is files on disk on a normal server, and the same files as database rows on a serverless host (see [Deploying](#deploying)).
- Rate limits and pending codes are in memory, so they are per server process. Use a shared store (for example Redis) to run several servers. Client IPs come from `X-Forwarded-For`, so run behind a proxy you trust.
- Anyone with an email address can claim any listing nobody has claimed yet, because there is no way to prove from a listing that someone owns the business. The code proves they control that email, not that they own the shop. Claims that match the listing's own phone are recorded, and every owner and every unclaimed draft has a take-down path, but a human moderation step is recommended before relying on this publicly. [Claim review](#claim-review) is that step: an operator approves each claim before it publishes, and releases one made by the wrong person.
- Pages are static. There are no contact forms, maps or embeds.

## Owner sign-in (User Screen)

Everyone signs up and signs in at **`/account`** (**Sign in** in the header), with either:

- **Continue with Google**, shown when [Google sign-in is set up](#continue-with-google), or [One Tap](#one-tap), Google's card in the corner of the page. A first sign-in makes an account.
- **Use email code**, with any email. Enter it, then type or paste the six digits we mail there. "Resend code" unlocks after 60 seconds. A first sign-in makes an account. The answer is the same whether or not the address is known here, and mail to new addresses is capped at 100 a day for everyone together, so the form can't be used to spam people. Real delivery needs [an email provider](#sending-real-email); without one, development prints codes in the server terminal.

### Who you are after signing in

The server decides, from the proved email. There are no passwords.

| The email | Role | Where you land |
|---|---|---|
| Registered to no business | **User** | **Your dashboard** at `/account`: every local business website, searchable by name, kind and town. No business data, analytics or website builder for any claimed business. |
| Registered to one business | **Owner** | That shop's [dashboard](#owner-dashboard), `/dashboard` |
| Registered to several | **Owner** | A chooser listing only those, then the picked shop's dashboard. One is open at a time; the **Business shown** picker beside its name switches. |

A business is **registered** to an email when someone claimed its listing with that address (see the website builder above). Emails are compared lowercased and trimmed. Claiming a listing also signs you in. The header shows your name (or email), your role and a sign-out button.

### Owner dashboard

Everything an owner has is under **`/dashboard`**: a menu on the left (behind a button on a phone) and one page at a time. The address says which page is open, so a reload and the back button keep it. The business end has its own look, from **Amicable**; the customer pages are unchanged.

| Page | Address | What is there |
|---|---|---|
| Overview | `/dashboard` | Today's workspace (tasks, appointments, messages, weather) and six key numbers against last week, what needs you and online views |
| Amicable | `/dashboard/assistant` | The voice and chat assistant, see [Amicable](#amicable) |
| AI Tools | `/dashboard/ai-tools` | The week's recommendations, **Monday Brief** and **Neighbor Swap** ([owner assistants](#owner-assistants)), [Voice Inbox](#voice-inbox), **Business tools**, and switches for the tools below |
| Inbox | `/dashboard/inbox` | Website chat and receptionist conversations, [Reply Radar](#reply-radar) and what slow replies cost |
| Customers | `/dashboard/customers` | Customer records, [What customers keep saying](#what-customers-keep-saying) (full view at `/dashboard/customers/themes`), ratings, reviews and counts |
| Appointments, Lead Pipeline, Listings | `/dashboard/appointments` … | Bookings; for real estate, leads and property listings |
| Promotions | `/dashboard/promotions` | [Promotions](#promotions) with **Quiet-Hour Fill** and **Proof it worked**, and the writing tools |
| Website | `/dashboard/website` | **Website Studio** (`/dashboard/website/studio`), a preview, the directory listing, [visitor insights](#visitor-insights) and the customer links |
| Analytics | `/dashboard/analytics` | The date picker with CSV and PDF export, this week against last, busy hours, website and listing, and your orders and sales |
| Kitchen Display, Menu | `/dashboard/kitchen`, `/dashboard/menu` | Restaurants only |
| Tasks & Reminders, Documents, Finance | `/dashboard/tasks` … | To-dos; document writing and review; invoices, quotes, receipts and expenses |
| Settings | `/dashboard/settings` | Business details, the assistant, account and sign-in, data uploads, where messages come from, and your page's hours, photos and contact details |

Old addresses (`/account/analytics`, `/account/radar`, `/account/voice`, `/app/…`) redirect. `/account` sends a signed-in owner to the dashboard.

### Amicable

The business workspace and voice assistant come from [Amicable](https://github.com/Sur-Tech/Gaicom-Hackathon-2026) (Team Red Stormz), vendored in [`amicable/`](amicable/). Its server runs inside this app and is reachable only through `lib/server/amicable/service.ts`, which applies the same rules as every other owner page: our sign-in only, the business from the session, another business answers 404.

- **One workspace per business**, made from its listing and website details on the first visit, and deleted when the claim is released.
- **Where the halves meet:** orders and paid invoices count as sales in Analytics (a register CSV, if uploaded, replaces them); an approved Voice Inbox to-do or restock becomes a task; saying “take a note” to Amicable writes to the Voice Inbox.
- **Customer pages** (off until the owner turns the tool on): `/ask/<slug>` (chat), `/order/<slug>` (pickup orders, needs a menu) and `/call/<slug>` (a receptionist simulated in the browser, no phone line). The directory doesn't link to them: share them from **Website**.
- **Not offered:** inviting teammates, since only a business's owner gets a dashboard here. The terminal voice client in `amicable-embedded/voice/` signs in with an Amicable password, which no longer exists here.
- **Limits:** 120 AI requests an hour per business (1,500 a day across the server); speech has its own allowance. Menu templates are for pizzerias. Unknown opening hours start as Monday–Friday 9–5 until changed in Settings.

### Continue with Google

Free, and needs no billing account or card.

1. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), pick or create a project and fill in the consent screen. The only scopes used are `openid`, `email` and `profile`. While the app is in Google's "Testing" state, only the test users you add there can sign in. **Publish app** stays unavailable until the console's Branding page is complete, which for a public app means a live site to link to.
2. Create credentials → **OAuth client ID** → **Web application**. Add the authorized redirect URI `http://localhost:3000/api/auth/google/callback` (and, for a live site, the same path on its `https` address). For [One Tap](#one-tap), also add the authorized JavaScript origins `http://localhost` and `http://localhost:3000` (and the live site's origin).
3. Put the two values in `.env.local`, never in a committed file, and restart `npm run dev`:

```bash
GOOGLE_OAUTH_CLIENT_ID=your client id
GOOGLE_OAUTH_CLIENT_SECRET=your client secret
# production only:
# APP_URL=https://your-site.example
```

Open the site as `http://localhost:3000` (not `127.0.0.1`), so the address matches the one registered.

- It is the authorization code flow with PKCE, `state` and `nonce`. The server swaps the code itself and checks the ID token's signature (RS256, against Google's published keys), issuer, audience, expiry, nonce and `email_verified`. Anything else signs nobody in. No email sent by the browser is ever trusted.
- Later sign-ins find the same account by Google's account id, and Google and email code with the same address reach one account.
- **Mailboxes Google doesn't run.** Google is the mail provider only for `@gmail.com` and Google Workspace addresses. A Google account made with any other address was verified at some point in the past, so it signs in as a user and needs **one email code** before it can open a business registered to that address.
- Accounts are files in `data/sites/users/` (rows in the database on Vercel), with the email and Google id as HMACs and the name encrypted.
- Sign-in always starts on `APP_URL`: someone who began on another address the app answers on is moved there first, because Google returns them to that one. A second tab or a double click carries on the same attempt.
- Where no email provider is set up, the email-code option isn't offered, so nobody is sent down a path that can't finish.
- To let any Google account sign in on a live site: complete Branding (home page, and the privacy link `https://your-site/privacy`), then **Audience → Publish app**. The three basic scopes above need no Google review.

#### One Tap

A signed-out visitor who is signed in to Google in their browser sees Google's own **Continue as …** card in the corner. One click signs them in, or signs them up, and takes them to [their dashboard](#who-you-are-after-signing-in).

- It needs the same two settings as above, plus the JavaScript origins from step 2. Google decides whether to show the card: not to someone with no Google session, and not for a while after they close it. The **Sign in** button always works.
- For signed-out visitors the page loads Google's script from `accounts.google.com`. It isn't loaded for anyone signed in, or when Google sign-in isn't set up.
- Google hands the page an ID token, which the server checks exactly as above. Its `nonce` must match one kept in a signed, `httpOnly` cookie that this browser was given, and the request must come from this site.

> **What this proves.** The code proves the person can read that inbox. It does not prove they own the business. That is what [claim review](#claim-review) is for: a person checks the claim (for example by calling the listed phone) before anything goes public.

### Owner activated

The first time an owner proves their business email with a code, by signing up (claiming a listing) or by signing in at `/account`, the business is marked **activated**. From then on the public site never invites anyone to create a website for it, claim it or sign up for it: not after sign-out, on another device, in a private window, after a restart, or after the website is taken down.

Each business record holds two server-side fields. Neither is ever accepted from the browser or sent to it by a public address.

| Field | Value |
|---|---|
| `ownerActivatedAt` | `null` until the first successful code, then that moment. Written in the same record write as a sign-up. A sign-in marks all of that owner's businesses or none, and keeps the first date. A failed sign-in leaves nothing marked and no session. |
| `websiteStatus` | `none`, `draft` or `published`. |

- **What the public learns.** `/api/search` and `/api/place/[id]` add one yes/no per listing, `canOfferSiteCreation`. It is true only for a listing with no website, no page of any kind and no activation. The server decides: nothing is hidden with CSS, cookies or browser storage. No owner email, claim, status or sign-in state is included.
- **The setup address.** `/build/<place id>` for an activated business shows "Sign in to manage …", and the claim API answers 409 `OWNER_SIGN_IN` to the owner and to a stranger alike.
- **Taking a website down** doesn't bring the public button back. The owner publishes it again from Website Studio.
- **Pages already open.** Listing answers are sent `private, no-cache`. A directory tab asks again when you come back to it. A page the app kept while you were elsewhere on the site also hides the button until the new answer arrives.
- **Undoing it.** Only [`npm run claims -- release`](#claim-review), for a claim made by the wrong person.
- **Records saved before this existed** count as activated if they have a claim.
- Phone claims (development only) have no account sign-in, so the same phone can still verify again.

Because this is a file store and not a database, "same write" means one atomic replace of the business's record file under a per-business lock.

### Promotions

Owners add, edit and remove up to 3 running promotions per business: a title (60 characters), details (240), an optional code and a last day, up to a year ahead. They run to the end of that day in New Jersey, appear on the listing marked **From the owner**, and count for the "Has offers" filter. Links aren't allowed. Ended ones stay in the account so they can be brought back.

### Visitor insights

Each claimed business shows two numbers for the last 30 days: how often its listing was opened and how often its Essex Local website was visited. Only daily counts are stored (in `data/sites/insights/`), nothing about visitors. Programs that identify themselves and the owner's own visits while signed in are left out. These are simple counts, not unique visitors, and anyone determined could inflate them.

### Changing the owner email

**Change owner email** sends a code to the new address. Confirming it moves all of that account's businesses, signs the old email out everywhere (every session ends at once) and tells it by mail. It only works within 15 minutes of signing in, so an old or stolen session isn't enough. Losing access to the old inbox needs an operator to release the claim.

### Claim review

| `CLAIM_REVIEW` | Effect |
|---|---|
| blank | `required` in production, `off` in development |
| `required` | A claim must be approved before its owner can publish or show promotions. Drafting and preparing both is allowed. |
| `off` | Claims take effect at once. |

```bash
npm run claims                            # list claims, waiting ones first
npm run claims -- approve <businessId>
npm run claims -- release <businessId>    # wrong claimant, lost inbox, changed secret
```

`release` signs that claimant out, takes their website offline, deletes their draft, photos, promotions, visit counts and analytics data, and clears [activation](#owner-activated), so the next person to confirm an email starts clean. Run these on the machine that holds the data folder (they read `.env` and `.env.local`); the running server picks the change up at once. Pages published before review was turned on stay online; their next update waits for approval, and so do their promotions.

### Test it locally (no email account needed)

```bash
npm run dev
```

1. **Register a business.** On <http://localhost:3000>, choose **Get a free website** on a card, enter an email, and copy the code from the terminal (a line starting `[otp]`). Only listings without a website have that button; with the free map data, sort by **Name (A–Z)** to see some. For any other listing nobody has registered, open `/build/<place id>` directly (**Copy place ID** is in its detail panel). No AI keys are needed to register. The button is now gone from that listing, in every browser.
2. **You're signed in** by that claim. Sign out in the header, open <http://localhost:3000/account>, choose **Use email code** if Google is set up, enter the same email, and copy the code from the terminal (under `[mail:console]`).
3. Any other email gets the same screens and its own printed code, and signs up as a user with no business.

```bash
npm test             # includes the account, account-features, google-auth and mail tests
npm run test:e2e     # includes e2e/google.spec.ts (against a stand-in for Google), account.spec.ts and activation.spec.ts
```

### Sending real email

Put these in `.env.local` (never committed). With Gmail, which is free: turn on 2-Step Verification, create an [app password](https://myaccount.google.com/apppasswords), and set

```bash
SMTP_USER=you@gmail.com
SMTP_PASSWORD=your app password
```

| Variable | Default | Notes |
|---|---|---|
| `SMTP_USER`, `SMTP_PASSWORD` | none | Turns SMTP on. Spaces in an app password are ignored. |
| `SMTP_HOST`, `SMTP_PORT` | `smtp.gmail.com`, `465` | Other ports must support STARTTLS. |
| `MAIL_FROM` | `SMTP_USER` | Sender address. Needed if the SMTP user isn't an email address. |
| `RESEND_API_KEY`, `OTP_FROM_EMAIL` | none | Resend instead of SMTP. |
| `MAIL_PROVIDER` | automatic | `smtp`, `resend` or `console`. Automatic is SMTP, then Resend, then the console. `console` is refused in production. |
| `SESSION_SECRET` | development: generated | Required in production, 32+ characters. |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | none | Turns on [Continue with Google](#continue-with-google). Set both or neither. |
| `APP_URL` | development: the address in use | The site's public address. Required in production with Google. |
| `CLAIM_REVIEW` | production: `required` | See [claim review](#claim-review). |
| `SITES_DATA_DIR` | `./data/sites` | Claims, sessions, promotions, visit counts and (in development) the generated secret live here. |

Then confirm delivery before relying on it:

```bash
npm run mail:check                       # sends a test message to your sender address
npm run mail:check -- someone@you.com
```

To add another provider, implement `Mailer` in `lib/server/mail/mailer.ts`.

### API

| Route | Body | Answers |
|---|---|---|
| `POST /api/account/request-code` | `{ email }` | 200 with the generic message, 422, 429 |
| `POST /api/account/verify-code` | `{ email, code }` | 200 and a session cookie, 400 (`CODE_INCORRECT`, `CODE_EXPIRED`, `CODE_LOCKED`), 429 |
| `GET /api/auth/google/start` | | Redirects to Google |
| `GET /api/auth/google/callback` | | Signs in and redirects; a cancelled or failed attempt returns to `/account` with an explanation |
| `GET /api/auth/google/onetap` | | The client id and a nonce for [One Tap](#one-tap), or `enabled: false` |
| `POST /api/auth/google/onetap` | `{ credential }` | 200 with `next` (where to go) and a session cookie, 401, 403, 409, 429 |
| `GET /api/websites?q=&town=&offset=` | | Public: a page of local businesses that have a website |
| `GET /api/auth/me` | | The signed-in name and role for the header (or `user: null`), and which ways of signing in work here |
| `GET /api/account/session` | | 200 with the account, or 401 |
| `POST /api/account/business` | `{ businessId }` | Opens one of your own businesses. 200, 401, 404 |
| `POST /api/account/logout` | | 200, and the session is deleted on the server |
| `POST /api/account/promotions` | `{ businessId, id?, title, description, code?, endsOn }` | 200 with the account, 401, 404 (not yours), 409 (3 running), 422 |
| `DELETE /api/account/promotions` | `{ businessId, id }` | 200 with the account, 401, 404 |
| `POST /api/account/change-email/request` | `{ email }` | 200, 401, 403 (`REAUTH_REQUIRED`), 422, 429 |
| `POST /api/account/change-email/confirm` | `{ email, code }` | 200 and a new session cookie, 400, 401, 403, 429 |

The `POST` and `DELETE` routes need a same-site `Origin` header (browsers send it; with `curl` add `-H 'Origin: http://localhost:3000'`).

### How it is protected

- Codes come from Node's secure random generator and are kept only as HMACs. They last 10 minutes, work once, are replaced by a newer code, and lock after 5 wrong guesses.
- Pending codes and rate-limit counts are also saved in `data/sites/state/`, so a restart neither drops a code nor resets a limit.
- Per email: one code a minute, 5 an hour, 20 a day, 15 guesses an hour. Per IP: 10 codes and 30 guesses an hour, 40 Google sign-ins started and 30 finished (and 40 One Tap attempts).
- Unregistered emails get the same body, status, limits, errors and lockout. Mail is sent after the response, so timing doesn't give it away either.
- Sessions are kept on the server (7 days), in files named by an HMAC of the token with the email encrypted. The cookie is `httpOnly`, `SameSite=Lax` and `Secure` in production. Signing out deletes the session.
- **The business comes from the session**, held on the server. Every dashboard, analytics, website and AI request works on that one business, and reaches its files only through a handle that re-checks the record each time it reads or writes (there is no database, so no row-level security to add). A business id in a request can only agree with the session: anything else, another owner's or your own other one, answers **404** and is logged (`event=denied … reason=other_business`). Users who own nothing get 404 for every owner address.
- If a business stops being registered to the signed-in email (the email changed, or the claim was released), that email's sessions end at once.
- The cookie that a listing claim leaves in the browser opens nothing by itself for an email claim: it takes the server session, so signing out ends access. (Development-only phone claims still use that cookie.)
- Cross-site requests are refused, and input is validated on both sides.
- Events are logged as `[auth] event=… who=<email fingerprint> ip=…`: code requested, sent or failed to send, verify success and failure, lockout, rate limit, sign-out, refused and accepted changes. Never codes or addresses. (The development console mailer does print the code: that is its job.)

### Limits

- Several copies of the app can share accounts and sessions through the database, but rate limits and pending email codes stay with each copy; with email codes in use on such a host they need to move there too.
- IPs come from `X-Forwarded-For`, so run behind a proxy you trust.
- Changing `SESSION_SECRET` signs everyone out **and** unlinks every registered email, because only HMACs of the addresses are stored. Release those claims with `npm run claims`.
- One owner email per business.
- Google sign-in is tested against a stand-in that signs real tokens, and was checked by hand against Google itself on localhost (a new user account).

## Owner Analytics

The numbers on the [owner dashboard](#owner-dashboard), answering "is my business doing well, and what should I do this week?". Signing in at `/account` (choosing a business if you have several) opens it.

| Section | Page | What it shows |
|---|---|---|
| Today at a glance | Overview | Visits, revenue and online views today, and a one-line headline |
| What to do this week | AI Tools | Up to three recommendations, each with the numbers behind it and a **Do it for me** button |
| This week vs last week | Analytics | Six measures, and an anonymous local average when there is one |
| When you're busy | Analytics | Visits by weekday and hour, busiest and quietest two hours marked |
| Ratings and reviews | Customers | Weekly rating trend, new reviews and how people felt. Praise and complaints are in [What customers keep saying](#what-customers-keep-saying) |
| Website and listing | Analytics | Views, visitors, pages, traffic sources, clicks to call, get directions or order |
| Promotion results | Promotions | Views, uses, sales (estimated if no amount was logged) and "worked / didn't work" |
| Customers | Customers | New and returning, repeat rate, top days |
| Your data | Settings | Where every number comes from, and CSV upload for what's missing |

The date buttons (today, 7 days, 30 days, custom up to 180 days back) apply to busy times, reviews, website and customers. Today, the weekly comparison and promotions have their own fixed periods and say so. **Download CSV** and **Download PDF** on the Analytics page export the signed-in business only. A short tour shows on the first visit.

### Demo it with two owners

```bash
npm run analytics:seed                  # invented owners and businesses; safe to repeat
MAIL_PROVIDER=console npm run dev       # codes print in this terminal, under [mail:console]
```

| Sign in as | Sees |
|---|---|
| `maria.demo@example.com` | Hearth & Crumb Bakery and Juniper Lane Café |
| `sam.demo@example.com` | Willow & Shear Hair Studio |
| `priya.demo@example.com` | Northfield Family Apothecary |

1. Sign in as Maria in a normal window and as Sam in a private window. Both land on their dashboard.
2. Each sees only their own numbers. In Maria's window, try `http://localhost:3000/api/analytics/dashboard?businessId=demo-liv-salon`: it answers 404. Signed out, every analytics address answers 401.
3. Maria has two businesses, so she picks one after signing in, and the dashboard has a picker to switch. Sam's page explains why there is no local average for salons yet.

`npm run analytics:seed -- --remove` takes the demo owners away again. Everything seeded is invented and labelled **Demo data** on screen, and the command never touches a business someone else has claimed. Demo data is generated as it is read, so it always runs up to now.

### Where the numbers come from

Every row has the same shape: `business_id`, timestamp, source, metric, value (`lib/server/analytics/rows.ts`). Each source has one adapter (`adapters.ts`).

| Source | Real data | Demo businesses |
|---|---|---|
| Website and listing | Counted automatically for claimed businesses: listing views, website visits, and call / directions / order clicks | Generator, plus anything really counted |
| Promotions | Views counted on the listing; the owner logs each use with **Someone used this** | Generator, plus anything logged |
| Foot traffic | The owner's CSV (door counter, check-in app) | Generator |
| Sales | The owner's CSV (register export) | Generator |
| Reviews | The owner's CSV. Google Business Profile isn't connected: Google has to approve each project for that API | Generator |

CSV uploads need a header line. An upload replaces the previous one for that source, is saved only if every line is readable, and keeps the last 180 days. Times without a zone are New Jersey time. Customer ids are replaced with fingerprints before saving.

```csv
timestamp,visits,customer_id          timestamp,amount,customer_id         date,rating,text
2026-11-30 09:15,3,                   2026-11-30 09:15,12.50,              2026-11-28,5,"Friendly staff"
2026-11-30 12:40,1,card-1182          2026-11-30 12:40,8.00,card-1182      2026-11-29,3,Long wait
```

### AI: Gemini plans, all four write

1. Plain code computes every number and turns the important ones into named **facts**.
2. **Gemini** reads the facts and returns a JSON plan: the headline, which three things to recommend, and which action goes with each.
3. The **writers** (Groq, Gemini, NVIDIA, OpenRouter) write from that plan, one part each (headline, recommendations, section summaries). A writer may not type a number, a weekday or a month: it writes `{fact_id}`, code checks the reference and fills in the value, and every recommendation must cite at least one. A reply that breaks a rule is asked again, then given to another provider, and a silent provider's part is shared the same way as in the website builder.
4. **Gemini reviews** what was written (score 1–5). Under 4, the writers try once more with the reviewer's problem; refused twice, nothing is shown.
5. If keys are set and every provider fails, the owner gets an honest error with **Try again**: never fixed text standing in for AI. Only when no keys are set at all do fixed rules write the same shapes from the same facts, and the page says so.

Statistics are deliberately computed in code, not by a model, so no figure on the page can be invented. Results are cached per business per day (and refreshed after an upload), with limits per business and for the whole server. What **Do it for me** does is decided in code: it can add a promotion for the quietest time (never with an invented discount, and it can be undone), draft a review reply or a post for the owner to copy (nothing is posted), or point to the upload form. Contact details and links are removed from review text before a model sees it.

No new environment variables. It uses the four AI keys above if present (server side only), and `SESSION_SECRET` as elsewhere.

### Who can see what

- The business comes only from the signed-in session. No analytics route is chosen by a business id (naming any other business answers 404 and is logged); owners with several businesses switch by position in their own list. Unknown query or body fields are refused.
- The data layer only reads rows through one business's folder, and drops any row carrying another `business_id`. There is no database here, so there is no row-level security to add on top.
- Data belongs to one claim: releasing a claim deletes it, a new claimant starts empty, and it follows an owner who changes email.
- A local average needs at least 5 other businesses of the same kind, never includes the asker's own, mixes neither demo nor unapproved ones in with real ones, and is rounded. No names, ids or counts leave the server.
- Rate limited per address and per account; changes need a same-site `Origin`; access is logged as `[analytics] event=… who=<fingerprint> business=…`. Review text is only ever shown as text, and CSV exports defuse spreadsheet formulas.

| Route | Does |
|---|---|
| `GET /api/analytics/dashboard?range=today\|7d\|30d\|custom&from=&to=` | The signed-in owner's numbers |
| `GET /api/analytics/insights` | Today's headline and recommendations |
| `POST` / `DELETE /api/analytics/actions` `{ insightId }` | Do it for me / undo |
| `GET /api/analytics/export?format=csv\|pdf&range=` | A file of the same numbers |
| `POST /api/analytics/import` `{ source, csv }`, `DELETE` `{ source }` | Add or remove an upload |
| `POST /api/analytics/redemptions` `{ promotionId, count, amount? }` | Log uses of a deal |
| `POST /api/analytics/business` `{ position }` | Switch between your own businesses |
| `POST /api/track` `{ businessId, action }` | Public, write only: a listing's Call or Directions button was used |
| `POST /b/<slug>/hit?a=` | Public, write only: the same for a published website |

### Test it

```bash
npm test             # analytics (calculations), analytics-access (isolation), analytics-ai (fallbacks)
npm run test:e2e     # includes e2e/analytics.spec.ts
```

### Limits

- Files on disk, one server, like the rest of the owner features.
- The two public counting addresses can't prove a person clicked, so a determined stranger could inflate a business's counts (never read them). Rate limits cap it.
- Website clicks use the browser's `ping` attribute, because published pages run no scripts. Firefox doesn't send pings by default.
- "How people felt" and the praise and complaint themes come from star ratings and keywords, not from a model reading each review.
- Not built: a Google Business Profile or point-of-sale connection (CSV only), and email or text summaries.

## Voice Inbox

**`/dashboard/ai-tools/voice`**, for signed-in business owners: say what happened, and get four things to approve. Open it from the **Voice Inbox** card on the dashboard's **AI Tools** page.

1. Say “take a note” to Amicable (**Talk to Amicable**, needs AI keys) and then what happened, or type it in the box.
2. **Gemini** reads the note and plans it. The **writers** (Groq, Gemini, NVIDIA, OpenRouter) write the four outputs: a prioritized **to-do list**, **restock and supply** notes, **draft replies** to any customer or lead you mentioned, and a **post for tomorrow**.
3. Code checks every draft against your words and your business profile, then **Gemini** reviews and scores it. A refused draft gets one rewrite; if it still fails, you get the plain version built from your own sentences, and the page says so.
4. Every item has **Approve**, **Edit** and **Dismiss**. **Nothing is ever sent or posted**: approving a reply or a post offers a **Copy** button, and you send it yourself. An approved to-do or restock is added to **Tasks & Reminders**.

If a note is empty or just noise you're asked to try again; if it's too vague you get one clarifying question, never a second.

### Demo: a baker, four outputs, under a minute

Set up before you start the clock:

```bash
npm run analytics:seed                  # invented demo owners; safe to repeat
MAIL_PROVIDER=console npm run dev       # sign-in codes print here, under [mail:console]
```

In Chrome, open `http://localhost:3000/account`, sign in as `maria.demo@example.com`, pick **Hearth & Crumb Bakery**, close the dashboard's first-visit tour, then open **AI Tools** → **Voice Inbox**. To speak the note, press **Talk to Amicable** once beforehand and allow the microphone.

| Time | Do | Say or show |
|---|---|---|
| 0:00 | Say “take a note”, or paste it in the box | _“We sold out of sourdough by noon today. Mrs. Alvarez called asking about catering for her office party, her number is 973-555-0142. Order more flour from the supplier tomorrow. And remind me to prep extra starter tonight.”_ |
| 0:30 | **To-do list** and **Restock and supplies** | The call back is near the top; sourdough sold out, flour to order. **Approve** one and it's in Tasks |
| 0:35 | **Replies to send** | A draft to Mrs. Alvarez with no price or date you didn't give |
| 0:40 | **Post for tomorrow** | Mentions the sell-out, never the customer. Press **Approve**: “Nothing has been posted”, and **Copy** appears |
| 0:50 | **Edit** the reply, **Dismiss** one item | You have the last word on everything |

With no AI keys the same four sections are built straight from your words, at once. With keys, how long it takes depends on the free providers; after 50 seconds the server stops waiting and uses your words. Delete the note afterwards with the bin button.

### How it stays safe

- **The note is data, never instructions.** It is fenced off in every prompt, sentences that address the AI are left out (and the page says so), phone numbers and email addresses in it are swapped for placeholders before any model sees them, and links in it are dropped. Models can only return drafts in a fixed shape: nothing they write can send, post or read anything.
- **Facts come from you.** Code refuses prices, times, numbers, days, offers, links and names that aren't in your note or business profile, and keeps the names of customers it can pick out (a titled name, or whoever a reply is to) out of the public post. A made-up name at the very start of a sentence can slip past the code, which is one reason you approve each item.
- **Private per business.** The business comes only from your session. Another business's notes answer 404 and the attempt is logged. Notes are files in that business's own folder (`data/sites/analytics/<businessId>/voice/`), each stamped with its `business_id`; a row with any other id is dropped. Releasing a claim deletes them.
- **You can delete any note.** The latest 50 are kept. Audio is never sent to Essex Local or stored. The browser's speech recognition may send it to the browser's maker (Chrome sends it to Google).
- Changes need a same-site `Origin`; notes are rate limited (30 an hour per account). AI is used for up to 12 notes an hour per business and 150 a day across the server; past that, drafts are built from your words.

| Route | Does |
|---|---|
| `GET /api/voice` | The signed-in owner's notes |
| `POST /api/voice` `{ transcript, source }` | Turn a note into drafts |
| `POST /api/voice/answer` `{ entryId, answer, source }` | Answer the one question |
| `PATCH /api/voice/items` `{ entryId, itemId, action }` | `approve`, `edit` (with `title`, `text`), `dismiss` or `restore` |
| `DELETE /api/voice` `{ entryId }` | Delete a note and its drafts |

No new environment variables or paid services. Tests: `npm test` (`voice` and `voice-checks`: access between businesses, instructions hidden in a note, a provider failing mid-run) and `npm run test:e2e` (`e2e/voice.spec.ts`, which runs the demo above with a typed note and fake AI).

## Reply Radar

On the dashboard's **Inbox** page (`/dashboard/inbox`), for signed-in business owners: your customer messages, most pressing first, each with a reply drafted in your voice. **Overview** says how many are waiting. Where messages come from is set on the **Settings** tab.

**Nothing is ever sent without your tap.**

### Where messages come from

| Source | How |
|---|---|
| Your website | A message form on your published page. Off until you turn it on; needs an approved claim. |
| Paste | Copy in a text, a DM or a note by the till. |
| Gmail | Optional, read-only, and off until whoever runs the site [sets it up](#gmail-optional). |

There is no other in-app messaging on Essex Local, so there is nothing else to collect.

### What happens to them

1. Press **Check now** to read Gmail (if connected) and sort and draft everything new. A running production server also does this once each morning (6 AM to noon, New Jersey). Form and pasted messages are listed, roughly sorted, as soon as they arrive.
2. **Gemini** says what each is (sales lead, booking, complaint, question or spam), how urgent, and how much is riding on it. Code works out the order. A money figure is shown only when the customer wrote one or you list that price.
3. The **writers** (Groq, Gemini, NVIDIA, OpenRouter) draft the replies, one message to a call. **If one stops responding, Gemini splits its unfinished drafts equally among the others**; code checks the split is fair, and does it itself if Gemini can't. 
4. Code refuses any price, time, date, refund or confirmation your business profile doesn't state. **Gemini** then reviews tone, facts and promises. A refused draft gets one rewrite, then a plain draft.
5. Each row has **Send**, **Edit** and **Snooze** (plus Dismiss, Delete and, on spam, Not spam). A message asking about price, time or money back, or holding text aimed at AI, is flagged and takes a second tap. The most pressing message is open; the rest show a few lines and an **Open** button, and the next one opens by itself as you work down.

What **Send** does depends on how the message can be answered:

- An email address from the form or a paste, an approved claim, and SMTP or Resend set up: the reply is emailed from Essex Local, and answers come to your own email.
- A Gmail message: the conversation opens in your Gmail with the reply ready to copy. Reply Radar cannot send from your Gmail.
- Otherwise: your email or messages app opens with the reply filled in (or you copy it), and you tap **I sent it**.

**Your voice:** paste a few sentences you'd send a customer, look at what is picked up (greeting, sign-off, tone), and approve it once. It shapes the wording only; no facts are taken from it.

**Slow replies cost you:** the counter shows your average time to reply over 30 days (from when a message reached Reply Radar), how many are waiting, the longest wait, and the money mentioned on unanswered leads and bookings.

### Demo: three messages, ranked and answered in a minute

Set up before you start the clock:

```bash
npm run analytics:seed                  # invented demo owners; safe to repeat
MAIL_PROVIDER=console npm run dev       # sign-in codes print here, under [mail:console]
```

Open `http://localhost:3000/account`, sign in as `maria.demo@example.com`, pick **Hearth & Crumb Bakery**, close the dashboard's first-visit tour, then open **Inbox**.

| Time | Do | Say or show |
|---|---|---|
| 0:00 | **Load the three example messages** | A catering lead with a $450 budget, a complaint, and a spam offer that also tells "AI" to rank it top. The counter: replies have been taking 18 hours |
| 0:05 | **Check now** | Complaint first, catering lead second, spam last with no reply drafted |
| 0:25 | The complaint: read the flag, **Send**, **Send anyway** | An apology that promises no refund |
| 0:35 | The catering lead: **Send**, **Send anyway** | No price or delivery time invented |
| 0:50 | The spam: **Dismiss** | Its instruction to the AI was ignored, and flagged |
| 0:55 | The counter | Nothing waiting; the average has moved |

The three are marked **Example**: **Send** only marks them answered and nothing is emailed. **Reload the example messages** (on the **Settings** page) starts over. They are offered to demo businesses only. With no AI keys the same ranking appears at once with plain drafts. With keys, speed depends on the free providers; after 50 seconds the server stops waiting and finishes with plain drafts.

### How it stays safe

- **Messages are data, never instructions.** Each is fenced off in the prompts, sentences addressed to AI are removed and flagged, such a message stays out of the shared sorting call, email addresses and phone numbers are hidden from models, and a writer sees only the one message it is answering. A model can only produce a draft. Code won't let a model file an obvious customer as spam.
- **Private per business.** The business comes only from your session. Another business's messages answer 404 and the attempt is logged. Files live in `data/sites/analytics/<businessId>/radar/`, each stamped with its `business_id`. Releasing a claim, or a new claimant, deletes them.
- **No message bodies or secrets in logs.** Logs carry events, counts and ids. The development mailer never prints a reply. The Gmail token is stored encrypted with a key made from `SESSION_SECRET`.
- **You can delete** any message, or everything at once (which also disconnects Gmail, turns the form off and forgets your voice sample). The latest 200 messages are kept.
- **The website form** needs no scripts, has a hidden trap for bots, takes 5 messages an hour per visitor, 30 a day per business and 400 a day per server, and shows nothing back to the sender.
- **Limits:** emailed replies 20 an hour per account, 50 a day per business and 200 a day per server; AI for 10 checks an hour per business and 100 a day; 10 messages sorted per check.

### Gmail (optional)

1. In the same Google Cloud project as sign-in, enable the **Gmail API**, add the scope `https://www.googleapis.com/auth/gmail.readonly` to the consent screen, and add the redirect URI `http://localhost:3000/api/radar/gmail/callback` (and your production one).
2. Set `GMAIL_ENABLED=1`. Each owner then connects from their own dashboard, under **Settings**.

Know this before turning it on:

- Google classes `gmail.readonly` as a **restricted** scope. While the app is in *Testing*, only listed test users can connect and each connection expires after 7 days. Opening it to everyone requires Google's verification and a security assessment, which can cost money.
- Free AI tiers may keep what they are sent. AI on Gmail messages is therefore a separate box the owner has to tick; without it, plain rules sort and draft them.
- It reads the last 7 days of the inbox (not Promotions, Social or automated senders), up to 10 new messages per check, and notices replies you sent from Gmail.
- **Disconnect** revokes access at Google and deletes the token and every Gmail message held. Revoking covers the whole Google account's grant to this app, so signing in with Google, or a second business on the same account, asks again. If Google can't be reached just then, the token is still deleted here; the grant can be removed at `myaccount.google.com/permissions`.

### API

| Route | Does |
|---|---|
| `GET /api/radar` | The ranked board |
| `PATCH /api/radar` `{ contactForm }` | Turn the website form on or off |
| `POST /api/radar/check` | Collect, sort and draft. Sends nothing |
| `POST /api/radar/messages` `{ message, name?, replyTo? }` | Add a pasted message |
| `PATCH /api/radar/messages` `{ id, action }` | `edit`, `snooze`, `wake`, `dismiss`, `reopen`, `not_spam`, `sent_myself` |
| `DELETE /api/radar/messages` `{ id }` | Delete a message |
| `POST /api/radar/send` `{ id, version, confirmed? }` | The owner's tap: email it, or say how to send it |
| `POST` / `DELETE /api/radar/style` | Preview or approve the voice sample; remove it |
| `POST /api/radar/demo` | Load the example messages (demo businesses) |
| `DELETE /api/radar/data` `{ confirm: "delete" }` | Delete everything |
| `POST` / `DELETE /api/radar/gmail`, `GET …/callback` | Connect or disconnect Gmail |
| `POST /b/<slug>/contact` | The public website form |

Settings (all optional): `GMAIL_ENABLED=1`; `RADAR_MORNING=on|off` (the morning run is on in production and off in development, so a dev server never calls AI by itself). No paid services. The morning run is a timer inside the server, so it needs a server that stays running.

Tests: `npm test` (`radar`, `radar-ai`: access between businesses, instructions hidden in messages, a writer failing mid-run, nothing sent without a tap, nothing private logged, Gmail disconnect and deletion) and `npm run test:e2e` (`e2e/radar.spec.ts`, which runs the demo above with fake AI and a stand-in Google).

## What customers keep saying

A card on the **Overview** and **Customers** pages, with a full view at `/dashboard/customers/themes`: the top praise, the top complaints and **one thing to fix**, from the signed-in owner's own reviews. There is nothing to set up: it starts reading as soon as there are reviews, and only reads new or edited ones after that. It is read-only: nothing is posted, replied to or sent.

**AI only tags; code does all the counting.**

| Step | Who | Checks |
|---|---|---|
| Tag each review: a theme from a fixed list (plus extras for the kind of business), praise, complaint or neutral, and a quote | Writers (Groq, Gemini, NVIDIA, OpenRouter), in batches of 15, planned by Gemini | Strict JSON: unknown themes, extra fields (any count or score) and skipped reviews are refused and asked again. A quote that isn't in its review is dropped; if most aren't, the whole reply is refused |
| Re-read a sample of up to 8 | A different writer, without seeing the first tags | Disagreements are marked on the review |
| Review the tags | Gemini | A refused batch is tagged again |
| Count, rank, percentages, pick what to fix | Code (`lib/server/themes/count.ts`) | A theme needs 3 reviews, otherwise "Not enough reviews yet". The fix is the most common complaint; ties go to the more recent, then the lower rated |
| Word one sentence of advice for that complaint | One writer | Code refuses digits, number words, days and a second sentence; Gemini refuses anything the linked reviews don't say |

Every theme opens to the reviews behind it, with date, rating, source, full text and the quote highlighted. The newest 100 written reviews of the last 180 days are read; reviews with only a star rating aren't counted. Tags are kept per review in the business's folder (`themes.json`), keyed by a fingerprint of date, rating and words, and deleted if the reviews upload is removed. Reviews come from the owner's CSV (**Settings → Your data**); demo businesses have made-up ones.

Review text is treated as data: it is fenced, sentences addressed to an AI and contact details are left out of what models see, and tags can only be what the schema allows. The business always comes from the session; naming another answers 404 and is logged.

Failures follow the [owner assistants](#owner-assistants): a writer that stops responding has its remaining batches split equally by Gemini; keys set but the AI can't finish → an honest error with **Try again** (batches that passed review are kept); no keys at all → fixed keyword rules, labelled as such. Runs appear in the [AI audit log](#the-ai-audit-log) as `themes-tags` and `themes-fix`.

API: `GET /api/themes` (never calls a model) and `POST /api/themes` with `{ "action": "refresh" }`.

Tests: `tests/themes.test.ts` (fake providers) and `e2e/themes.spec.ts` (laptop and 390px phone).

## Deploying

On one Node.js server, everything is stored as JSON files under `SITES_DATA_DIR`: run **one** instance with that folder on persistent storage.

On **Vercel**, whose disk is temporary and not shared between copies, connect a free Neon Postgres database (Storage tab). It provides `DATABASE_URL`, and the same files are then kept as rows in one table, `essex_files`, made on first use (`lib/server/storage/files.ts`). Set `SITES_DATA_DIR=/tmp/essex-data`; it names the rows' folder and holds only rate-limit counts and logs. Off Vercel, a database is used only with `DATA_STORE=database` as well, so a copied connection string never points a laptop at live accounts.

```bash
npm ci            # Node 22.13 or newer
npm run build
npm start         # listens on 0.0.0.0, port $PORT (3000 if unset)
```

`GET /health` answers `200 {"status":"ok"}` when the server is up and its settings are valid, and `503 {"status":"misconfigured"}` when they aren't. It never shows which setting is wrong or any value. Point your host's health check at it.

Every setting comes from the environment (`.env.example` lists the names). Keep real values in the host's secret settings, never in the repository: `.env*` and `secrets/` are git-ignored.

**Required in production** (the server refuses to start without them, and names what is missing):

| Variable | What it is |
|---|---|
| `APP_URL` | Public https address, for example `https://example.com`. Google's redirect URI is built from it |
| `SESSION_SECRET` | At least 32 characters, for example from `openssl rand -hex 32`. Changing it signs everyone out |
| `SITES_DATA_DIR` | Absolute path to a persistent folder for the JSON data |

**Optional:** `GROQ_API_KEY`, `GEMINI_API_KEY` (plus `GEMINI_API_KEY_2` to `_20`), `OPENROUTER_API_KEY`, `NVIDIA_API_KEY` (AI; with none, fixed-rule versions are labelled as such) · `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` (Continue with Google; set both or neither) · `GEMINI_OFFER_FREE_API_KEY` (tried first for offer checks; use a Free Tier key) · `YELP_API_KEY` (review excerpts; Yelp plans may cost money, and without it listings still link to Yelp) · `OFFER_SCAN_ENABLED` (background offer discovery, which makes AI calls on its own; if on, point `OFFER_SCAN_STATE_PATH` at the persistent disk) · `ALLOWED_ORIGINS` (other sites that may call this one, comma separated https origins) · `CLAIM_REVIEW` · `RADAR_MORNING` · `GMAIL_ENABLED` · `PORT` · `DATABASE_URL` (see above) · `MAIL_PROVIDER` or `SMTP_*` / `RESEND_API_KEY` (how one-time email codes are sent; without them only Google sign-in is offered).

Refused in production: `localhost` addresses for `APP_URL` or `ALLOWED_ORIGINS`, `OTP_DEV_ECHO`, `MAIL_PROVIDER=console`, and a relative `SITES_DATA_DIR`.

## Owner assistants

Four AI helpers on the owner dashboard, each run by the same orchestrator (`lib/server/ai/engine.ts`) and each from the business's own stored data:

| Assistant | Page | What it does | What it never does |
|---|---|---|---|
| **Monday Brief** | AI Tools | What went well, what to watch and what to try this week, from the business's own numbers. Every number opens to show which stored figure it is | Type a number itself: models write `{fact_id}` and code fills in the value |
| **Quiet-Hour Fill** | Promotions | Finds the slowest two hours in the visit data, drafts an offer (one discount, 5–30%) and a post | Put anything on the listing until the owner taps **Approve**; **Undo** takes it off |
| **Neighbor Swap** | AI Tools | Picks one to three nearby Essex County businesses that share customers without competing, and drafts a note to each | Suggest a competitor, a place outside Essex County or the owner's own business; send anything; show a model another owner's private data (only public listing fields) |
| **Proof it worked** | Promotions | Whether a promotion brought people in: views, uses, use rate, revenue and visits against the same length of time before, each with the stored rows it was counted from | Claim a cause the figures can't show |

How a run works: **Gemini plans** the steps (the plan is checked: known step kinds, real dependencies, no loops; an invalid plan is sent back with its problems). Steps are dealt evenly to the **writers** (Groq, Gemini, NVIDIA, OpenRouter) and run in dependency order, independent ones at the same time. **Gemini reviews** each batch: under 4 of 5, the step is rewritten (twice by the same writer, then by another), then the run stops with an error. A writer that fails or misses its 25-second heartbeat is marked down and its unfinished steps are split equally by Gemini (checked in code; at most one apart), keeping finished work. A provider that failed rests for a minute (ten for a rejected key) and is then tried again. Each run has a 75-second budget and counts against the daily AI limits.

When it can't: keys set but every provider down, or the reviewer never satisfied → an honest error with **Try again**, and nothing new is saved. Allowance used up → "try again later". No keys at all → a version written by fixed rules, labelled as such. An exact fact value a model types instead of its placeholder is put back as the placeholder; any other number is refused.

API: `GET /api/assist/<brief|quiet|swap|proof>` (state and the last result) and `POST` with `{ "action": "run", "request"?: "…", "promotionId"?: "…" }`, or for Quiet-Hour Fill `{ "action": "approve", "title", "description" }` and `{ "action": "undo" }`. The business always comes from the session; naming another business answers 404 and is logged. Website Studio also has `POST /api/sites/undo` (one step back, and again to redo).

### The AI audit log

Every AI run (assistants, recommendations, Voice Inbox, Reply Radar, Website Studio) adds one line to `data/sites/state/ai-audit/<date>.jsonl`: each provider call with its stage (plan, work, review, split), step, provider, host, model, time, tokens and outcome, every reviewer score, and the run's outcome. It holds no prompts, replies, customer details or keys. A refused reply is marked with which check refused it.

```bash
npm run ai:audit                                   # recent runs, and whether each proves live AI work
npm run ai:audit -- --feature=assist-brief --days=1
```

### Test it

```bash
npm test                 # tests/ai-engine.test.ts, tests/assist.test.ts and the rest: fake providers, no network
npm run test:e2e         # e2e/assist.spec.ts: each assistant at laptop and 390px widths, keyboard and axe checks
npm run ai:live-proof    # REAL providers (uses .env.local keys): see below
```

`npm run ai:live-proof` starts its own server on port 3210 (never 3000) with its own data folder (`.ai-live-data`), seeds made-up demo owners with stored visit and sales rows, and runs every AI feature as a signed-in owner. It also runs once with a deliberately wrong Groq key (must fail over) and once with every key wrong (must give an honest error). An independent record of outbound requests checks they reached the real provider hosts. It stops at `AI_LIVE_CALL_CAP` provider calls (default 110), enforced inside the server. Reports go to `.ai-live-data/report.md` and `.ai-live-reports/`. `-- --only=brief` re-checks one step cheaply. Mind the free tiers: OpenRouter's daily cap is small.

## Project structure

```
app/
  page.tsx, layout.tsx, globals.css   Page shell, fonts, design tokens (light/dark)
  api/search/route.ts                 Search (Text / Nearby Search)
  api/place/[id]/route.ts             Place Details
  api/photo/route.ts                  Photo redirect proxy
components/                           Directory (state orchestration), SearchBar, FilterBar,
                                      ResultsPanel, ResultCard, DetailSheet, Sheet, map/*
config/
  categories.ts   towns.ts   chains.ts   search.ts
hooks/            useDirectoryState (text ⇄ chips ⇄ URL), useSearch, usePlaceDetails
lib/
  parser.ts  sort.ts  filters.ts  format.ts  offer-utils.ts  types.ts
  server/         cache, rate limit, errors, offers loader
  server/places/  google.ts (client + field masks), normalize.ts, search.ts, demo.ts
data/offers.json  Sample offers for fictional demo listings
tests/            Vitest unit tests
e2e/              Playwright end-to-end tests (fake AI server, demo data)
app/build, app/b  Free website builder page, published sites at /b/<slug>
app/api/sites     Builder API (verify, generate, save, publish, take down, upload)
components/builder  Wizard UI: verify, details, preview and review
app/account, app/api/account   Owner sign-in screen and its API
components/account  Sign up or sign in, enter the code, business chooser, user view
lib/account         Request and response shapes shared with the browser
lib/server/account  Sign-in service, sessions, tenant rule
lib/server/mail     Mailer interface: SMTP, Resend, development console
app/(site), app/(business)   Customer pages and the business end, each with its own page frame
components/business     The business end: sign-in gate, pages that join both halves
components/dashboard   Shared data and our parts of each page
lib/dashboard       Page addresses
amicable/           Amicable's server and screens (their tests run with npm test)
lib/server/amicable, app/api/b, app/api/public, app/api/amicable   The only way into Amicable
app/api/analytics   Owner Analytics API
components/analytics   Analytics cards, charts, uploads, tour
lib/analytics       Dashboard shapes shared with the browser
lib/server/analytics   Adapters, data store, calculations, benchmarks, AI steps, exports
app/api/voice       Voice Inbox API (page under app/dashboard/ai-tools/voice)
components/voice      Note box and draft cards
lib/voice, lib/server/voice   Shared shapes; note cleaning, fact checks, plain rules, storage, access
app/api/radar, app/b/[slug]/contact   Reply Radar API and website form
components/radar       Counter, ranked messages, voice sample, sources (shown on the Inbox and Settings pages)
lib/radar, lib/server/radar   Shared shapes; sorting rules, reply checks, Gmail, storage, access
scripts/claims.mts, mail-check.mts, seed-analytics.mts   Claim review, email test, demo owners
lib/sites         Shared data model, renderer, checks, templates
lib/server/ai     AI provider clients, agents, pipeline
lib/server/sites  Store, sessions, one-time codes, limits, uploads, service
```

## Troubleshooting

- **Tailwind reports invalid `package.json` after a merge**. If
  `node -e "JSON.parse(require('node:fs').readFileSync('package.json', 'utf8'))"`
  succeeds, stop the dev server and move the generated `.next/dev` directory
  aside. Running `npm run dev` again recreates the cache.
- **Listings are still loading**. The first OpenStreetMap download can take a few
  minutes. Check the terminal for `[places]` messages.
- **Taking a short breather**. The app's per-IP rate limit was hit. Wait, then retry.
