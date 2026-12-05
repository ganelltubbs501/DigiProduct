# DigiProduct

An all-in-one, self-hosted platform for researching, building, launching and selling digital products (ebooks, guides, templates, workbooks, courses).

It covers the whole build-and-launch loop: **find a topic people already pay for → draft the product → write the launch copy → publish with checkout → put it in front of buyers → diagnose and repeat.** Everything runs in one app and shares one database.

## Modules

| Module | Route | What it does |
|---|---|---|
| **Dashboard** | `/dashboard` | Revenue, sales, launch checklist, next step, pipeline and Academy progress in one place. |
| **Academy** | `/academy` | A four-stage curriculum (Research → Build → Launch → Grow). Each lesson ends with a button into the matching tool, and progress is tracked. |
| **Demand Lab** | `/research` | Idea generation from your skills or from a creator brief, plus **transparent topic scoring** on five signals with published weights. Claude first searches the web for evidence (paid products, prices, reviews, communities, complaints), then estimates each signal from it, with sources listed. Every signal is a slider you can change. Once your launches are measured, the Prediction Ledger can propose personal weights (applied only when you approve). |
| **Smoke Tests** | `/smoke`, public `/s/[slug]` | One click from a scored topic writes a waitlist page with the Sales Page agent (clearly marked as in development, no invented proof). Visitors and signups are counted, and the signup rate becomes a measured buyer-intent reading shown next to the AI estimates and blended into the score (from 30 visitors, up to half of intent for a waitlist). Signups get a confirmation email, can leave with one click, and get one launch email when you publish the product. Refundable deposits come with Stripe. |
| **Products** | `/products` | AI outline, then AI drafting section by section (streamed, with your own notes and examples fed in), editable Markdown, reordering, word counts, pricing, a store listing, a **Preview PDF** of exactly what buyers get, and **file uploads** (templates, worksheets, existing PDFs, audio, video; up to 500 MB each) for anything you didn't write in the app. **Receipts Inside**: after each drafted section, every fact or figure is checked against your saved research and the web and listed as sourced (with its link), unsourced or contradicted, with one-click "correct it" / "soften it" fixes; an optional **Sources appendix** goes into the buyer PDF. **Price Lab**: test a second price against the current one (each visitor keeps their price), with per-price conversion, revenue per visitor and a winner call. |
| **Living Products** | Product page → Versions & updates; buyer page | Products have versions. Buyers get the published version, so your edits stay a draft until you press **Publish update**, with a changelog drafted from what changed (sections written, revised, added or removed; files added or removed). Updates can email every buyer who still gets them (with a one-click unsubscribe), and the buyer page shows the current version and what's new since they bought. Sellers see a report per version: emailed, delivered, clicked and visited the page (no tracking pixels). Sale terms per product: **all future updates** (default) or **living** (1 year of updates from purchase, after which the buyer keeps the last version from their year). |
| **Launch Studio** | `/studio` | 22 specialised copy agents (positioning, headlines, objections, offer, sales page, listing, FAQ, guarantee, launch sequence, welcome email, newsletter, Meta ads, search ads, video scripts, threads, content calendar, community posts, creator pitch, follow-ups, affiliate kit, support replies, review requests). Output is saved per product and editable. |
| **Storefront** | `/p/[slug]` | Public product page with Stripe Checkout and automatic delivery to a private buyer page (`/download/[token]`) with a formatted **PDF download** (cover, linked contents, bookmarks, page numbers), a Markdown copy, and any uploaded files. Runs in test mode without Stripe. |
| **Audience Finder** | `/distribution` | Searches the web for communities, creator types and search queries where buyers gather (with sources), then tracks each channel (idea → researching → active → converting → dropped). The latest search for each product, sources included, stays on the page. Every channel gets a **tracked link** (`?ref=<code>`); sales through it are recorded on the order and counted on the channel. Clicks are counted too, a later visit without the link still credits the last channel clicked, and each channel shows predicted reach next to measured clicks, sales and revenue. Channels are ranked by what converted, including platforms that sold your other products, and the finder is told what worked before. |
| **Partner CRM** | `/partners` | Kanban pipeline for creator partnerships on revenue splits: activity log, linked products, and automatic owed/your-share accounting. |
| **Partner Exchange** | `/exchange`, `/exchange/deals`, partner link `/agreement/[token]` | Creators publish their audience (niche, platforms, size, typical split) and sellers publish products looking for creators. Offers are ranked for your product by the platforms and communities Audience Finder found for it. Either side proposes, the other accepts, then the seller signs a plain-language **split agreement** and sends it; the partner signs in the app or from an emailed link (no account needed). Every sale then pays both sides automatically through **Stripe Connect** at the rate in force at the time of sale, after a platform fee (2% by default), and refunds reverse each side's share in proportion. Both sides see every sale and payout under the agreement, and either can end it. |
| **Sales** | `/sales` | All orders with the partner split recorded at the time of each sale, each order's source (channel or ref, and Price Lab price), and each buyer email's status with a Resend button. |
| **Launch Review** | `/review` | A scored diagnosis (market, offer, product completeness, sales page, distribution effort, assets) from real product data, with a 14-day action plan. Flags products live 60+ days with no sales. Reviews can be scheduled for a later date and run automatically. **Prediction Ledger**: a product built from a scored topic shows each predicted signal next to what was measured in its first 30 days (store conversion read as buyer intent, or the Price Lab winner), and after completed launches a calibration report shows whether your estimates run optimistic or pessimistic. With 2+ measured launches it can propose personal score weights, applied only when you press Apply (and reset any time). |
| **Buyer Reviews** | `/buyer-reviews` | Verified buyers rate and review from their access page. Reviews with the buyer's consent go public when you publish them, or automatically after 7 days. You can hide one only for a listed reason (abusive, personal information, unrelated, fake, spam), never for being negative, in line with the FTC rule on consumer reviews. Featured reviews are quoted word for word in Launch Studio copy and can fill `[TESTIMONIAL]` slots in saved assets. |
| **Seasons** | `/seasons`, results `/seasons/[id]` | Quarterly 90-day seasons (starting Jan 1, Apr 1, Jul 1, Oct 1). Join during the first week; then members are matched into pods of 4–6 at a similar stage (dashboard checklist progress) and niche. Pods see each other's checklist progress and launches; revenue and sales stay hidden unless a member opts in for that season (as a range or exact). The Coach sends a weekly pod digest of what actually changed, to the Coach chat and by email (can be turned off). At the end of a season, each member gets a results report and the next season starts fresh. `/leaderboard` redirects here. |
| **Coach** | `/coach` | Streaming AI coach that sees your products, progress and sales, and can **do the work**: score a topic, create a product, outline it, draft a section, write a Launch Studio asset, create tracked channel links, or schedule a Launch Review. Each action appears as a card and runs only when you press Confirm; results land in the matching module. |

## Design choices

These respond to the common criticisms of existing all-in-one programs:

- **No black-box scoring.** Score = Σ(signal × weight × 10). Weights: demand 25%, buyer intent 25%, pain 20%, competition 15% (inverted), your edge 15%. If buyer intent is below 3, the score is capped at 45. The formula is shown in the app and unit-tested in `tests/scoring.test.ts`.
- **Evidence you can check.** Topic scores and audience suggestions come from live web research, and every result lists its sources. If web research is off or fails, the result is labelled "from model knowledge, not live data". Copy agents leave `[PLACEHOLDER]` slots instead of inventing testimonials. Prompts forbid income claims.
- **Built for editing.** Drafts take your notes and examples as input, word counts are visible, and the app reminds you to edit before publishing.
- **One dashboard.** Research, products, copy, store, CRM, coaching and learning share the same data.
- **You own it.** Open source, deploy it on your own Vercel account and database, no subscription lock-in on the software.

## Stack

- Next.js 15 (App Router, server actions, streaming route handlers), React 19, TypeScript
- Postgres: [postgres.js](https://github.com/porsager/postgres) in production (Neon, Supabase, any Postgres), embedded [PGlite](https://pglite.dev) locally so development needs no database server
- Claude via `@anthropic-ai/sdk` (structured outputs with Zod, streaming for long text, the web search tool for research, server-side refusal fallbacks), default model `claude-opus-5-5`
- Stripe Checkout (optional)

## Getting started

Requires Node.js 22 or later.

```bash
npm install
cp .env.example .env.local   # add your keys (all optional)
npm run dev                  # http://localhost:3000
```

Sign up at `/signup`. The first account works like any other: there's no admin role.

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | No | Enables real AI output. Without it, **demo mode** returns canned output so you can click through every flow. |
| `DP_MODEL` | No | Override the Claude model (default `claude-opus-5-5`). |
| `DP_WEB_RESEARCH` | No | Set to `off` to skip live web research (faster and cheaper; results are then labelled as model knowledge). |
| `DATABASE_URL` | On Vercel | Postgres connection string. Leave empty locally to use the embedded database in `./data/pglite`. |
| `DATABASE_POOL_MAX` | No | Max connections per server instance (default 5). |
| `PGLITE_PATH` | No | Location of the embedded local database (default `./data/pglite`). |
| `BLOB_READ_WRITE_TOKEN` | For uploads on Vercel | Set automatically when you connect a Vercel Blob store. Locally, uploads go to `./data/uploads` instead. |
| `DP_BLOB_ACCESS` | No | `private` (default) or `public`; must match how the Blob store was created. Use private. |
| `UPLOAD_DIR` | No | Location of local uploads (default `./data/uploads`). |
| `STRIPE_SECRET_KEY` | No | Enables real payments. Without it the store runs in **test mode** and orders are marked paid immediately. |
| `STRIPE_WEBHOOK_SECRET` | With Stripe | Verifies `POST /api/stripe/webhook`. Orders are also confirmed when the buyer returns from Checkout, but refunds and Connect account updates only arrive by webhook. |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | For the Exchange | Signing secret of the Connect webhook endpoint (`account.updated` on connected accounts), same URL. |
| `PLATFORM_FEE_PCT` | No | Platform fee kept from each sale before the split, 0–30 (default 2). Each agreement records the fee in force when it was signed; each order records the fee at the time of sale. |
| `STRIPE_API_BASE` | No | Testing only: points the Stripe SDK at a local mock. Leave unset in production. |
| `RESEND_API_KEY` | For buyer emails | Resend API key. Without it (or `EMAIL_FROM`), emails are recorded as "not sent" and buyers rely on the on-screen link. |
| `EMAIL_FROM` | For buyer emails | Sender, on a domain verified in Resend, e.g. `Your Store <orders@yourdomain.com>`. |
| `EMAIL_REPLY_TO` | No | Where buyer replies go (default: the seller's account email). |
| `CRON_SECRET` | On Vercel, for follow-ups | Any long random string. Vercel Cron sends it to `/api/cron/followups`, which once a day sends due check-ins and review requests, runs scheduled Launch Reviews, closes smoke tests whose window has ended, settles and retries payouts, sends queued product-update emails, and runs Seasons (forms pods, sends weekly pod digests, ends seasons). |
| `APP_URL` | No | Public base URL for Stripe redirects and email links. On Vercel it defaults to the production domain. |

## Deploying to Vercel

1. **Create a Postgres database.** [Neon](https://neon.tech) or [Supabase](https://supabase.com) both have free tiers (Vercel's Storage tab can create a Neon database for you). Copy the **pooled** connection string: on Neon the host contains `-pooler`, on Supabase use the transaction pooler on port 6543. The app disables prepared statements so it works with poolers.
2. **Import the repo** in Vercel. The framework is detected as Next.js, so there's nothing to configure.
3. **Set environment variables:** `DATABASE_URL` (required), `ANTHROPIC_API_KEY`, and optionally `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and `APP_URL` (your production URL).
4. **Deploy.** Tables are created automatically on the first request.
5. **File uploads (optional):** in the project's **Storage** tab, create a **Blob** store with **Private** access and connect it to the project (this adds `BLOB_READ_WRITE_TOKEN`), then redeploy. Files upload straight from the browser to Blob, so Vercel's 4.5 MB request limit doesn't apply, and buyers download through short-lived signed links.
6. **Stripe webhook:** in Stripe, add an endpoint at `https://<your-domain>/api/stripe/webhook` for `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `charge.refunded`, then put its signing secret in `STRIPE_WEBHOOK_SECRET`. For the Partner Exchange, also add a **Connect** endpoint (events on connected accounts) at the same URL for `account.updated`, and put its signing secret in `STRIPE_CONNECT_WEBHOOK_SECRET`. (Accounts are also re-checked when someone returns from onboarding and by the daily job.)
7. **Stripe Connect (for payouts):** in the Stripe Dashboard, turn on Connect for your platform and choose Express accounts. The platform takes each payment, then transfers each seller's and partner's share to their connected account ("separate charges and transfers"). Sellers and partners connect from **Partner Exchange → Agreements & payouts** or from the agreement link.

**Buyer emails (optional but recommended):** create a free [Resend](https://resend.com) account, verify a domain you own, create an API key, and set `RESEND_API_KEY` and `EMAIL_FROM` in Vercel. Buyers then get their access link by email after paying, and can request it again from the store page ("Already bought this?"). Settings has a test-send button and a log of recent emails.

**Follow-up emails:** after each purchase the buyer gets a check-in (day 7 by default) and a review request (day 14), each with a one-click unsubscribe. Sellers can change the timing or turn them off in Settings. They're sent once a day by Vercel Cron (`vercel.json`); set `CRON_SECRET` in Vercel so only the cron can call the endpoint. Settings also has **Send due follow-ups now**.

**Claude API key:** use a key created inside a workspace in the Claude Console. A key not scoped to a workspace fails every AI call with a 400 error: "This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header."

**Timeouts.** AI drafting, research and the coach can take minutes. The AI routes and app pages request `maxDuration = 300` seconds. Vercel's Hobby plan allows that with Fluid Compute (the default for new projects); if a long draft is cut off, check your project's function duration limit.

### Scripts

```bash
npm run dev        # development server
npm run build      # production build
npm start          # run the production build
npm run typecheck  # tsc --noEmit
npm test           # unit tests (node:test)
```

## Project layout

```
src/
  lib/
    ai.ts            Claude client: generateObject (structured), streamText, researchWeb (web search), demo-mode fallback
    scoring.ts       Transparent topic scoring (pure, unit-tested)
    research.ts      Ideas, signal estimates, outlines, section prompts
    agents.ts        Launch Studio agent catalog
    distribution.ts  Audience Finder
    review.ts        Launch Review
    curriculum.ts    Academy content
    payments.ts      Stripe Checkout / test mode, delivery tokens, webhook
    products.ts      Product queries and helpers
    progress.ts      Journey metrics, checklist, next step
    auth.ts          Email/password auth (scrypt), session cookies
    db.ts, schema.ts Postgres connection (postgres.js or PGlite) and baseline schema
    migrations.ts    Numbered schema migrations (run once each, in order)
    email.ts         Sending layer (Resend), outbox, delivery and link recovery
    email-content.ts Buyer email copy from the Welcome Email asset or a plain template (unit-tested)
    sql.ts           `?` → `$n` placeholder conversion (unit-tested)
    markdown.ts      Markdown rendering with raw HTML disabled
    pdf.ts           Markdown → PDF (cover, contents, bookmarks, page numbers; unit-tested)
    delivery.ts      PDF and Markdown download responses
    files.ts         Upload rules: allowed types, safe names, storage paths (unit-tested)
    storage.ts       File storage: Vercel Blob (private, signed downloads) or local disk
  app/
    (public)/        Landing, login, signup
    (store)/         Public store page and buyer download page
    (app)/           Authenticated platform pages
    actions/         Server actions
    api/             Streaming endpoints (drafting, studio, coach), checkout, download, webhook
    components/      Client components
tests/               Unit tests
```

## Notes and limits

- Web research adds cost and time: a topic score or audience search usually takes 1–3 minutes. Prices in the results are copied from search results, which can lag behind the live page, so check a source before quoting a number. Turn it off with `DP_WEB_RESEARCH=off`.
- PDFs use the standard PDF fonts, which cover Western European languages. Emoji and characters outside that set are converted or left out (for example → becomes ->).
- Uploads allow common document, spreadsheet, slide, image, design, audio, video, font and archive formats. HTML, SVG and executables are blocked. A product can have up to 25 files.
- Deleting a file or product removes the stored file too. Back up important originals elsewhere.
- Refunds are made in Stripe. The `charge.refunded` webhook records them on the order (marked refunded when the full amount is returned) and reverses each side's payout in proportion. Stripe keeps its processing fee on refunds, so that cost falls on the platform. Disputes aren't handled automatically.
- Payouts: every sale made after the Exchange shipped is split and paid out, with or without a partner, so each seller's revenue reaches their own Stripe account. A share whose owner hasn't connected Stripe is held in the platform account and sent when they connect. Stripe's processing fee for each sale is read from Stripe and comes off before the split; the platform fee is a percentage of the price. Transfers use the charge as their source, so they don't wait for the platform's balance. Prices are in USD, and with separate charges and transfers the connected accounts generally need to be in the same region as the platform (see Stripe's cross-border rules). Stripe bills Connect account and payout fees to the platform.
- Agreement links can be seen by the seller as well as the partner. With real payments, connecting an email-only partner's payout account needs a 6-digit code sent to the partner's email, and a member partner must be signed in to their own account. The agreement template is plain language and is not legal advice.
- With no `STRIPE_SECRET_KEY`, payout accounts connect instantly in test mode and payouts are recorded as "paid (test mode)"; no money moves.
- Schema changes ship as numbered migrations in `src/lib/migrations.ts`. They run automatically on the first request after a deploy, once, inside a transaction with a lock (safe when several instances start together), and are recorded in `schema_migrations`. Never edit a shipped migration; add a new one.
- Partner splits are locked per product when a partner is linked, and copied onto each order at the time of sale. Editing a partner's split never changes past sales; the product page offers to apply a new rate to future sales.
- Products remember the idea and scored topic they were built from, plus the predicted score at creation, for later predicted-vs-actual reporting.
- Store links accept `?ref=code`; the code is saved on the order for attribution. Store pages set a first-party visitor cookie (`dp_vid`, httpOnly) used only to count unique views and clicks, keep a visitor's Price Lab price, and credit the last channel clicked. Obvious bots aren't counted.
- Price Lab calls a winner only with 100+ visitors on each price, 5+ sales in total, and a 95% chance (Bayesian, from conversion) of more revenue per visitor. Test-mode orders count only while Stripe isn't connected.
- Prediction Ledger: a launch is complete 30 days after publishing and needs 30+ store visitors to be measured. Conversion maps to an intent reading (0.5%→2, 1%→4, 2%→6, 4%→8, 8%→10). Weight proposals move at most 10 points off intent and keep every signal between 5% and 50%.
- Receipts Inside marks a claim as sourced only when it links to a page the research actually returned; anything else is unsourced. In demo mode (no API key), every sentence with a figure is listed as unsourced.
- Back up your Postgres database like any other. Locally, the embedded database is the `data/pglite` folder.
- Seasons run on UTC calendar quarters for 90 days. Pods form after the join week: members sorted by stage and niche and cut into even groups of 4–6 (fewer than 4 members make one small pod; 7 make one pod of 7). Members who leave mid-season are removed from their pod. Weekly digests list only real changes since the last digest (checklist steps completed, products launched); the Coach's note is written from those facts alone.
- Living Products: on deploy, each product's current content became its version 1, so buyers saw no change. From then on buyers see published versions only; publish an update (the email is optional) to ship edits, including typo fixes. Uploaded files reach buyers with the next published version; deleting a file removes it from every version. Update terms are recorded on each order at the time of sale, so changing a product to living mode affects future buyers only. Update emails that can't be sent right away are sent by the daily job. Clicks from mail link scanners (within 30 seconds of delivery, or bot user agents) aren't counted.
