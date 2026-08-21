# Inkwell — Gap Analysis

Audit date: **2026-07-30**, updated **2026-08-11** with a 10-specialist automated review pass (`inkwell-review-team` workflow) plus a follow-on fix/proposal pass (`inkwell-management-team`). Method throughout: read the deployed code and the live database, not the build plan's checkboxes. Every claim below cites a file/line or a query result. Where something is asserted as missing, it was probed, not assumed.

Full automated-review detail lives in [`docs/review-reports/2026-08-11.md`](review-reports/2026-08-11.md) and a **ClickUp list, "Inkwell Review Findings"**, with one ticket per non-mechanical finding, tagged either `PROPOSED FIX -- AWAITING APPROVAL` (gated categories: security, payments, compliance, migrations, agent boundaries — drafted only, never auto-applied) or filed for tracking. This document folds in only the findings that change the priority picture; mechanical items (missing unit tests, CSS variable extraction, `.env.example` drift) are tracked in ClickUp rather than duplicated here in full.

Ordered by consequence, not by effort.

---

## P0 — Blocking. These break the product's core promises or its legal footing.

### 1. ~~The paywall does not exist~~ — CLOSED 2026-07-30, verified live

Was: three layers failed open (RLS policy ignored `paywall_tier`, the storefront fetched `content` for every chapter regardless of price, and the reader UI merely hid the unlock button rather than the text).

Fixed via migration 0013: `chapters.content` was dropped entirely and chapter text moved to a new `chapter_bodies` table gated by RLS calling `reader_can_access_chapter()`. Verified on two independent layers — direct RLS-gated table access and the `chapter_content_for_viewer()` RPC the frontend actually calls — with a live anon-vs-owner, paid-vs-free test matrix. See `docs/agents/reader.md` and project memory for the full incident writeup, including the misdiagnosis along the way (column-level GRANT/REVOKE looked like the fix but never actually took effect for reasons never fully pinned down; moving to RLS sidestepped the question entirely).

### 1b. ~~The ContentRating→PublishChapter gate can be bypassed entirely at the database level~~ — CLOSED 2026-08-11, verified live

**Evidence.** The `"writers manage own chapters"` RLS policy ([0005_fix_manuscripts_chapters_rls_recursion.sql:31](../supabase/migrations/0005_fix_manuscripts_chapters_rls_recursion.sql)) is `for all` on `chapters`, gated only by ownership — not by whether a content rating exists or is confirmed. Migration 0012 additionally granted `insert, update, delete on chapters to authenticated` with no column restriction. `web/app.js` already holds a live Supabase client authenticated as the writer, used elsewhere for direct table writes (e.g. the `content_ratings` upsert).

That means a writer's own browser session — no exploit, no dev-tools tampering, nothing beyond what a signed-in session can already do — can call `supabase.from('chapters').update({ is_published: true, paywall_tier: 'free' }).eq('id', chapterId)` directly and publish a chapter with **zero** `content_ratings` row, completely bypassing `PublishChapter`'s hard gate (`publishChapter.ts:47-56`) and the ACL content-rating obligation CLAUDE.md calls non-negotiable. The current UI happens not to expose a button that does this — but that's a UI choice, not an enforced boundary, and it could regress silently in a future change. This is a more severe version of item 3 below: not just weak self-certification, but a complete bypass of the app-layer gate that item 3 already flagged as the *only* enforcement.

Fixed via migration [`0014_gate_publish_on_content_rating.sql`](../supabase/migrations/0014_gate_publish_on_content_rating.sql), which redefines the `WITH CHECK` on `"writers manage own chapters"` to require a confirmed `content_ratings` row whenever `is_published` is being set true. 0014 alone caused a regression — its raw subquery against `content_ratings` re-triggered `content_ratings`' own RLS policy (which queries `chapters` for ownership), producing the same infinite-recursion failure class as migration 0005, and briefly broke every chapter insert/update, not just publishing. Fixed by [`0015_fix_content_rating_gate_recursion.sql`](../supabase/migrations/0015_fix_content_rating_gate_recursion.sql), which moves the check into a `security definer` function (`chapter_has_confirmed_rating`), mirroring the existing `is_manuscript_owned_by` pattern.

Verified live end-to-end via direct PostgREST calls as the test writer (bypassing the app UI entirely, the same way the original hole was exploitable): a throwaway chapter with no `content_ratings` row was rejected with `42501` (RLS violation) on `is_published: true`; after adding a confirmed rating, the identical publish call succeeded; editing the pre-existing published chapter (`Chapter 1`, already rated) was unaffected; test chapter and its rating were deleted afterward.

### 1c. ~~The Draft collaborator couldn't write a normal-length chapter~~ — CLOSED 2026-08-11, verified live

**Evidence.** Found by a live QA pass actually using the deployed Writer/Publisher/Bookseller personas (not a code review) — asked for a plain "write chapter 1" and reproduced twice: the model either stalls on a preamble with no tool call, or the `ManuscriptWrite` tool call's `content` argument (the whole chapter as a JSON string) truncates mid-JSON and the request fails, surfacing to the writer as a raw, unexplained `Unexpected token 'I', "Internal S"... is not valid JSON` error with no chapter written. Root cause: [`src/routes/ai.ts`](../src/routes/ai.ts) hardcoded `max_tokens: 1024` on every call in the tool loop — a normal chapter (500+ words) exceeds that on the very first real attempt. This was the core Draft feature failing for essentially every writer, not an edge case.

Fixed by raising `max_tokens` to 8192 (comfortably covers several thousand words; well within both Haiku 4.5's and Sonnet 5's output limits). That alone would have quietly broken the monthly spend cap's accuracy — `recordUsage`/`recordReaderUsage` charged a **flat** per-call estimate (`estimatedCostCents`) calibrated to a ~900-token-output average, so a call actually using several thousand output tokens would have cost far more than what was being tracked against the cap. Fixed alongside it: cost is now computed from each response's *real* reported token usage (`tiers.ts`'s `actualCostCents`/`costCentsForModel`, using Anthropic's published per-token pricing) and summed across the tool loop, replacing the flat guess entirely, for both the writer path (`ai.ts`) and the reader/Bookseller path (`readerAi.ts`, `readerUsage.ts`).

Verified live: typechecks and the full vitest suite pass (77 tests, `tiers.test.ts` rewritten for the new pricing functions); deployed to `inkwell-api`; live-tested end-to-end via an isolated throwaway manuscript — a plain "write a normal 1000-1500 word chapter" request that previously failed now produces a real, complete 1,201-word chapter with no truncation, and `ai_usage_counters.spend_usd_cents` confirmed incrementing correctly under the new real-cost accounting. Test manuscript deleted afterward.

### 2. Nobody can buy a writer subscription. The entire subscription revenue line is absent.

**Evidence.** `src/routes/stripe.ts` exposes exactly five endpoints: `/connect/onboard`, `/connect/status`, `/checkout/unlock`, `/checkout/donation`, `/webhook`. There is no subscription checkout, no Stripe Price/Product wiring, no billing portal, and **no code path anywhere that writes `writers.tier`**. Grep for `tier` in the Stripe route returns nothing.

Consequence: every writer is permanently `quill` (the column default). Folio, Imprint and Dynasty — $13.30, $27.30, $55.30 in `docs/product-reference.md` — cannot be purchased. Model routing in `tiers.ts` therefore always resolves to Haiku, and the Sonnet tiers are unreachable.

**Fix shape.** Stripe Products/Prices for the four tiers; `mode: 'subscription'` checkout; webhook handling for `customer.subscription.created/updated/deleted` writing `writers.tier`; a billing portal link for cancellation (an ACL consideration — cancellation must not be harder than signup); and `writers.stripe_customer_id` + subscription status columns, which do not exist yet.

### 3. Content rating is pure self-certification, with no independent check.

**Evidence.** `content_ratings` rows are written from exactly one place: `web/app.js` — the browser, by the writer, via a checkbox. `ContentRating` the tool deliberately returns `persisted: false` and never writes (`contentRating.ts`). `PublishChapter` then gates on `writer_confirmed` (`publishChapter.ts`).

The gate therefore verifies that a human ticked a box — not that the declared rating bears any relation to the content. A writer can rate an explicit chapter "all ages" and publish it, and nothing in the system disagrees. (Item 1b closed the database-level bypass of this weak gate; this item is about the gate's own weakness, which is unrelated and still open.)

CLAUDE.md calls this a real ACL obligation and says not to treat it as optional polish. **Fix shape.** See the Moderator agent below. Flag-and-review, not auto-block, except for genuinely illegal content.

### 4. NEW (high, found 2026-08-11): payment correctness cluster — real money, five distinct bugs

All in `src/routes/stripe.ts`, all proposals awaiting approval in ClickUp (payments is a gated category — nothing here was auto-applied):

- **Fee-split math doesn't match what's documented, and the platform loses money on small transactions.** The code comment claims Stripe's processing fee is deducted from the *connected account's* share under a destination charge; per Stripe's own docs that's only true when `on_behalf_of` is also set, which neither checkout endpoint does. In practice the platform absorbs Stripe's processing fee itself, the writer actually nets ~90% not the documented 85%, and at the enforced 50-cent minimum, the platform's `application_fee_amount` (5¢) is *less than Stripe's flat per-transaction fee alone* (~30¢) — the platform loses money on every minimum-amount unlock or donation. Needs verification against the live Stripe Connect account configuration, not just the code.
- **No refund/chargeback handling.** `transactions.status` includes `'refunded'` in its check constraint, but nothing ever writes it — no handler for `charge.refunded` or `charge.dispute.*`. `reader_can_access_chapter()` only checks `status = 'completed'`, so a refund or chargeback leaves the reader with **permanent access** and the writer keeps the transfer.
- **`completed` is set without checking `session.payment_status`,** and `async_payment_succeeded`/`async_payment_failed` are never handled — a real risk for any delayed-notification payment method (bank debits, BNPL) Stripe may offer on this account. A reader could gain access before funds clear, with no path to revert if the payment later fails.
- **No idempotency guard on `/checkout/unlock`** — a double-click or client retry can charge a reader twice for a chapter they already own.
- **A Stripe Checkout Session can become an untracked orphan** if the Supabase insert of the pending transaction fails after Stripe already created the session (low likelihood, but this codebase has already been bitten once by exactly this class of silent Stripe/DB divergence — see the 0008 migration history below).

---

## P1 — Real gaps in the security/agent-boundary model and the headline feature.

### 5. Serial Engine: three of four memory tiers are never written.

**Evidence.** `docs/product-reference.md:6` promises hierarchical memory — scene → chapter → arc → global — "supporting serials up to 20 million words without full-manuscript rescans." The only write path is `storyBible.ts`, reached interactively when a writer confirms a fact. The comment above it states the gap outright:

> *"Scene/chapter/arc entries are, per the tool spec, normally written by a background summarization job rather than this interactive path"*

**That job does not exist.** In practice the bible is a flat, hand-curated global tier. `ConsistencyCheck`'s cheap `depth: "quick"` mode is specified to read chapter/arc summaries and has almost nothing to read, so the expensive `deep` path is the only one that really works — the opposite of the cost design in `docs/cost-assumptions.md`.

**Fix shape.** The Archivist agent (below). This is the single largest gap between what's sold and what runs.

### 6. NEW (high, found 2026-08-11): the Publisher agent can still mutate the story bible

**Evidence.** `docs/agents/publisher.md`'s own tool table says StoryBible should be **read-only** for the Publisher, and `schemas.ts`'s comment on `VIEW_TOOL_NAMES.publish` explicitly says the publish view was "built from scratch... because the editor reads and assesses, it never edits the work." But `VIEW_TOOL_NAMES.publish` includes the *same* `StoryBible` tool the Writer gets, whose `save_entry` action mutates global-tier canon for any caller — the dispatcher (`src/lib/tools/index.ts`) doesn't distinguish which view is calling it. `viewScoping.test.ts` only asserts whole-tool exclusion (no `ManuscriptWrite`, etc.) and never tests that Publisher's StoryBible calls specifically stay read-only, so this had no test coverage either.

Found independently by two different specialists (security and agent-boundary review), which is a strong signal it's real rather than a false positive. **Status:** proposal awaiting approval — likely fix is a read-only StoryBible variant for the publish view (`get`/`search` only, no `propose_entry`/`save_entry`).

### 7. NEW (medium, found 2026-08-11): the writer/publisher tool boundary has only one layer of defense

**Evidence.** `runTool()` (`src/lib/tools/index.ts`) dispatches any tool name unconditionally with no server-side check that the tool actually belongs to the requesting Studio view — it relies entirely on the Anthropic API request's `tools` array (`toolsForView(view)`) as the sole enforcement layer. Contrast with the Reader agent's `runReaderTool`, which fails closed on unknown names, and with data access generally, where ownership checks (`assertOwnsManuscript`) act as a second gate underneath Supabase RLS. Today this is unreachable in practice (the model can't emit a tool name outside what it was offered), but it means a future narrowing of a view's tool list provides zero defense until every call site is re-audited.

### 8. NEW (high, found 2026-08-11): `chapters.arena_bracket` is a dead-or-dangerous stored column

**Evidence.** `0002_phase1_core_schema.sql` defines `chapters.arena_bracket` as a plain, writer-settable stored column. `0006_arena.sql` then adds an explicit comment that bracket placement must be **derived**, never stored, "so a writer can't park a book in Rising Stars indefinitely by never flipping a column" — and implements `manuscript_arena_bracket()` to do exactly that. But `arena_leaderboard()` never reads `chapters.arena_bracket` at all. Either it's genuinely dead schema (confusing, and a trap for future code to start trusting), or something writes to it believing it controls placement when it silently does nothing — precisely the manual-flag exploit 0006's own comment says must be impossible. Needs a human decision: drop the column, or formally repurpose and document it.

### 9. Dead links and phantom features the AI actively promotes.

| Referenced at | Points to | Reality |
|---|---|---|
| `ai.ts` `upgradeUrl` in every 429 | `/account/billing` | **No such page.** `web/` contains only index, storefront, arena. |
| `systemPrompt.ts` | "the in-app Help panel" | Does not exist. |
| `systemPrompt.ts` | "feedback button in Settings" | No Settings page, no feedback button. |

The writing assistant tells writers to use a Help panel and a feedback button that were never built, and the rate-limit response hands them a 404. This is worse than an omission — the system confidently misdirects users.

---

## P2 — Referenced-but-missing, or real-but-contained gaps.

### 10. No account or settings surface at all.

There is nowhere for a writer to see AI usage against their cap, change tier, view earnings, manage their Connect account beyond the initial onboarding link, change password, or delete their account. `ai_usage_counters` has a reader-facing RLS policy (`writers read own usage`) that nothing consumes.

Account deletion is worth calling out separately — it's a privacy expectation and, for a platform holding writers' unpublished work, a reasonable legal one.

### 11. No legal pages. ACL requires several.

`web/` contains no terms of service, privacy policy, refund policy, or content guidelines. `docs/build-plan.md` lists this as an open Phase 7 item; the automated review independently re-confirmed it's still true against the live repo, and flagged that it's no longer a hypothetical gap — live Stripe Checkout for paid unlocks and donations is already wired and functional, so real transactions are running against a platform with no posted terms/refund policy. Paid unlocks and subscriptions cannot honestly go live without at least a refund policy and consumer-guarantee statement — that's the ACL exposure CLAUDE.md flags, and it's a writing/legal task rather than an engineering one.

### 12. NEW (medium, found 2026-08-11): the reader-facing "worst" content rating is computed with a lexicographic sort over free text

**Evidence.** `reader_catalog_facts()` picks the ceiling age rating shown to readers via `order by r.age_rating desc limit 1` — but `0002_phase1_core_schema.sql` deliberately defines `age_rating` as free text, not a severity-ordered enum (because `ContentRating` is a writer-confirmed suggestion, not an authoritative determination). Lexicographic descending sort on free text has no defined relationship to real-world severity, so the "highest" rating surfaced to a reader is not reliably the most restrictive one — a compliance-relevant gap given the same ACL obligations as items 1b/3. Needs a severity-ranked enum or explicit rank-mapping table.

### 13. NEW (medium, found 2026-08-11): four migrations lack the idempotency guards the rest of the project converged on

**Evidence.** `0003_outline_beats.sql`, `0004_storefront_readers.sql`, `0006_arena.sql`, and (before being superseded) `0008_transactions.sql` use bare `CREATE TABLE` / `CREATE POLICY` with no `IF NOT EXISTS` / `DROP ... IF EXISTS` guards, unlike every other migration in the set. This project has already hit exactly the failure mode this causes once — `0008` was recorded as applied while its table never actually existed, and Postgres's transactional DDL means one failing statement silently discards an entire pasted script. Worth bringing these four in line with the pattern the rest of the project already uses, especially since there's no migration-tracking table to otherwise detect drift (see item 18).

### 14. NEW (high, found 2026-08-11): `--red-pencil` fails WCAG AA contrast as foreground text on dark surfaces

**Evidence.** `.link-button` (every nav/close/back link inside dark chrome — Studio header, Storefront header, Bookseller panel, reader toolbar) sets `color: var(--red-pencil)`. Computed contrast of `#b3312c` against `--midnight-ink-raised` is ~2.8:1 and against `--midnight-ink` ~3.1:1 — both fail the 4.5:1 normal-text threshold. The same pairing recurs in error/notice states (`.manuscript-state-error`, `.tool-chip-error`, `.vote-btn`/`.vote-error`). Red-pencil reads fine as a *background* with white text; it doesn't work as foreground-on-dark. A screen or low-vision reader may not be able to read these labels.

### 15. No password reset.

Grep finds no `resetPasswordForEmail` in `web/`. A user who forgets their password is permanently locked out of their manuscripts. Supabase provides this; it just isn't wired up.

### 16. No transactional email.

Nothing sends email beyond Supabase's own auth confirmations. Missing: new-chapter notifications to readers following a serial (the main retention loop for serial fiction), receipts for unlocks, payout notifications, moderation outcomes. Cloudflare Email Service or Resend would cover this.

---

## P3 — Feature gaps that are real but non-blocking.

### 17. Arena has no bracket structure.

The schema has `arena_votes` and `chapter_reads` and a deterministic `arena_leaderboard()`, but no rounds, matchups, or progression — Arena is currently a leaderboard with a bracket-shaped label. Building the bracket tree needs product decisions (how do rounds seed and advance? what cadence?) and must preserve the deliberate determinism in `0006_arena.sql`, which exists for NSW/ACT gaming-law reasons. **Do not add model judgment to ranking.**

Related, lower-severity finding from the automated review: `chapter_reads` has no RLS or application check tying an inserted read to actual paywall access or publication status, so a reader can self-insert reads on chapters they haven't unlocked (or that are still drafts) and inflate a book's Arena distinct-reader score. Worth the same kind of `reader_can_access_chapter`-style guard if/when the bracket work happens.

### 18. Serial release scheduling.

No way to schedule a chapter to publish at a future time — a standard serial-fiction workflow (write ahead, release weekly). `published_at` exists but only records the past.

### 19. ~~Reader-following / library.~~ — BUILT 2026-08-11, awaiting migration approval

Follow relationship (`follows`, migration 0020) and a "continue reading" library (`reading_progress`, migration 0019) are built and reviewed, not yet live — see item 24 below. Notification-on-new-chapter is explicitly *not* included; Inkwell has no transactional email yet, so a follower has to check the new "Following" shelf themselves for now.

### 20. ~~Discovery is thin.~~ — partially addressed

A "Recently updated" shelf shipped 2026-08-11 (client-side sort by latest chapter, no schema needed) and is live now. A "Recommended for you" shelf (using the existing reader-profile quiz, also schema-free) and tag-based browsing (`manuscript_tags`, migration 0017 — awaiting approval, see item 24) followed the same day. Still no pagination.

### 21. Test coverage — narrower than it looked, now being closed automatically.

The original audit (2026-07-30) flagged the *architectural* gap: no integration tests against a real database, no RLS policy tests (which would have caught the paywall hole), `playwright.config.ts` with no meaningful E2E specs. That's still true and still the highest-value gap of this category — both worst bugs found in this project (RLS recursion, the paywall) were database-policy bugs an RLS test suite would have caught.

The automated review additionally found **~14 specific untested units** — pure-logic and tool-handler gaps including, notably, `assertOwnsManuscript` (critical: this is the sole in-code substitute for RLS on every Worker tool call, since the service-role key bypasses RLS entirely, and it had zero tests), plus `contentRating.ts`, `tiers.ts`, `usage.ts`, `readerUsage.ts`, and most of the remaining tool handlers. Test-coverage findings are non-gated (safe to auto-fix — writing a test doesn't change behavior), so these are being closed automatically by the management-team run rather than sitting in the backlog.

### 22. Operational gaps.

- `STRIPE_WEBHOOK_SECRET`'s live status could not be re-confirmed by the automated review either (secrets aren't visible from static file inspection) — if still unset, `/webhook` cannot verify signatures and no transaction can ever reach `completed`. Worth a live check (trigger a real Stripe test-mode checkout and confirm the row lands) rather than continuing to assume.
- No real checkout has completed end-to-end.
- Connect onboarding for the test writer is still `pending`; `charges_enabled`/`payouts_enabled` have never been `true`.
- Dashboard-level email alerting (Cloudflare Notifications, Supabase Alerts) is not enabled; Workers Logs are on and verified.
- Minor config drift found 2026-08-11: `.env.example` is missing the reader-agent rate-limit vars (present in `wrangler.toml`, actually read by `readerUsage.ts`), documents an unused `STRIPE_PUBLISHABLE_KEY` with no explanatory comment, and still uses the old `SUPABASE_ANON_KEY` naming instead of `SUPABASE_PUBLISHABLE_KEY`. All three are mechanical `.env.example` edits, tracked in ClickUp rather than detailed here.
- `word-ladder-duel/` is an unrelated project sitting in the repo root.

### 24. NEW (2026-08-11): competitive-research feature batch — built and reviewed, blocked on migration approval

A 20-platform competitive research pass (Royal Road, Wattpad, ScribbleHub, Tapas, Webnovel, AO3, Substack, Patreon, and others) produced a feature list, built via the manager/builder/reviewer pipeline (two full review-and-fix rounds). Two findings survived both rounds and were fixed directly rather than sent back for a third cycle: a missing `[hidden]` CSS override on `.reader-view` (same bug class as item 1c, apparently live and undetected since before today, not introduced by this batch) and an RLS gap letting a reader rate a manuscript before it's published (fixed in the migration file itself, never applied).

**Live now (no schema, already deployed):** next/previous chapter navigation, the "Recently updated" shelf, the `.reader-view[hidden]` fix.

**Built, reviewed, sitting in the repo, NOT deployed — needs migrations approved and run first, in order, or the live frontend would break querying tables that don't exist yet:**

| Migration | Feature |
|---|---|
| `0016_manuscript_covers.sql` | Cover images (also needs a "covers" Storage bucket — dashboard step noted in the migration file if the scripted insert doesn't take) |
| `0017_manuscript_tags.sql` | Multi-tag browsing/search |
| `0018_manuscript_ratings.sql` | Star ratings + reviews |
| `0019_reading_progress.sql` | Continue-reading library |
| `0020_author_follows.sql` | Author follow + "Following" shelf (no email notification yet) |
| `0021_coin_unlocks.sql` | Spend existing daily-checkin coins to unlock a paid chapter (flat 50-coin price; coin-unlocks are promotional/no payout to the writer for now — flagged as a bigger product decision, not decided here) |
| `0022_chapter_comments.sql` | End-of-chapter comments |
| `0023_covers_bucket_limits.sql` | File-size/type limits on the covers bucket |

Once these are approved and run, the matching frontend code (already written, in `web/`) can deploy.

**Confirmed, not just theoretical:** `loadShelves()` in `web/storefront.js` now selects `manuscript_tags(tags(name))` and `manuscript_ratings(rating)` as embedded relationships in the *same* query that loads every book on the storefront front page, and `web/app.js`'s manuscript-list query now selects `cover_url`. Deploying `web/` before these migrations run wouldn't just leave the new features missing — the embedded-relationship query fails outright against a schema that doesn't have those tables yet, so the Storefront would show an error instead of any books at all, and the Studio's manuscript list would fail to load for every writer. This is why the deploy is held, not a precaution — verified by reading the actual query shape, not assumed.

A separate, unrelated visual/responsive polish pass (mobile breakpoints added across `style.css`, `storefront.css`, `arena.css` — previously the site had almost no mobile handling at all) is also sitting in `web/` for the same reason: it can't be deployed independent of the rest of the directory's current state.

### 25. NEW (medium, found 2026-08-11): duplicated logic worth sharing

The tool-use loop (`create` → `while stop_reason==='tool_use'` → run tools → push results → re-create) is hand-rolled nearly identically in both `src/routes/ai.ts` and `src/routes/readerAi.ts`. Flagged as *not* auto-fixable despite being ordinary duplication, because it touches the request/response shape returned to two live, different-purpose endpoints and deserves a deliberate look rather than a mechanical extraction. A few smaller dedups (auth token extraction, Stripe fee-rate constants that may actually need to *differ*, not converge) are in the same bucket — see the full report.

---

## Agents

Three exist and are live: **Writer** (collaborator), **Publisher** (imprint editor), **Reader** (bookseller) — see `docs/agents/`. A fourth and fifth layer now also exist operationally rather than as personas: the **review team** (`inkwell-review-team`, 10 specialists + a synthesizing head, `.claude/workflows/`) and the **management team** (`inkwell-management-team`, fixes non-gated findings and drafts approval-gated proposals for the rest) — see that section of project memory for how they're wired and gated.

### Recommended: Archivist — Serial Engine memory

Fixes gap (5), which is the difference between the Serial Engine being a feature and being a claim.

Architecturally distinct from all three existing agents: it is the first **non-interactive** one. Triggered by a chapter being written or published rather than by a message, so it needs a queue or cron (Cloudflare Queues or a scheduled Worker), cost accounted per-chapter rather than per-message, and it cannot ask the writer a question mid-run. Because CLAUDE.md forbids inventing canon, it must **propose** global-tier facts for confirmation while writing chapter/arc summaries autonomously — summaries are derived, not new canon, so that asymmetry is defensible.

Cost is bounded and predictable: one Haiku pass per chapter written, plus a periodic arc-compaction pass. That is far cheaper than the status quo, where every consistency check is forced down the `deep` path.

### Recommended: Moderator — independent content-rating check

Fixes gap (3), and its more severe sibling (1b) — a DB-level enforcement layer would make this structural rather than advisory. Runs once per publish, so cost is bounded by publish volume, not chat volume. Compares declared rating against actual content and flags divergence for human review; blocks outright only for genuinely illegal material. Must also handle reader reports, which don't exist yet as a concept — that needs a `content_reports` table.

Deliberately advisory-with-teeth rather than fully automatic: auto-unpublishing a writer's work on a model's judgment is its own risk, and a false positive there is far more damaging than a delayed review.

### Recommended later: Support

Both existing specs explicitly disclaim this territory — reader.md refuses payments/refunds/account settings, publisher.md refuses pricing/payouts. Nobody covers "why was I charged twice." Read-only access to the caller's own `transactions` and Connect status would absorb most of it, with refunds and account mutations staying human-gated. Build when there are real users; it's the least urgent of the three.

### Explicitly do not build

- **Arena adjudicator.** `0006_arena.sql` makes ordering fully deterministic with a comment forbidding randomised tie-breaking under NSW/ACT law. Model judgment in rankings reintroduces exactly the discretion that was designed out.
- **Marketing/growth agent.** Blurbs and shelving already belong to the Publisher; a separate persona is scope creep.
- **A "first idea" onboarding agent.** The Conceive view already is this. The better lever is the free-trial allowance flagged in `agents/writer.md`, which reuses existing tier machinery.

---

## Suggested order

1. ~~Close the paywall~~ — **done**.
2. ~~Decide on 1b~~ — **done**, the DB-level ContentRating bypass is closed and live-verified.
3. **Set `STRIPE_WEBHOOK_SECRET` and prove one unlock end-to-end** (22). Small, and unblocks all payment verification — including confirming/fixing the fee-split bug in (4), which needs a live account check either way.
4. **Resolve the payments cluster** (4) — five distinct, real-money-affecting bugs, all proposals already drafted and waiting in ClickUp.
5. **Subscription checkout + tier writing** (2). Without it there is no recurring revenue and Sonnet tiers are dead code.
6. **RLS integration test suite** (21). Both worst bugs to date were policy bugs; this is what stops the third. (Unit-test backlog is being closed automatically; this is the architectural piece that still needs deliberate work.)
7. **Publisher/StoryBible boundary** (6) — a real, cross-validated privilege-separation gap; proposal ready in ClickUp.
8. **Account/settings page** (9, 10) — kills the dead `upgradeUrl`, surfaces usage, gives tier changes somewhere to live.
9. **Archivist agent** (5) — makes the Serial Engine real.
10. **Moderator agent** (3/1b) + legal pages (11) — the compliance pair, needed before real users, not before launch-readiness testing.
11. Password reset (15), transactional email for follow notifications (16, 19), then remaining discovery polish (20), Arena brackets (17), and the smaller items (7, 8, 12, 13, 14, 25) as time allows.

Items 10 and the legal review are yours or a professional's call, not mine — CLAUDE.md is explicit that legally-sensitive product decisions get flagged rather than guessed. Same now applies to every item tagged "proposal awaiting approval" above — that's a deliberate gate the review/management pipeline enforces, not a backlog of things I forgot to do.
