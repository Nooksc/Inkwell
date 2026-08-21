# Build Plan

Work through phases in order. Each phase should be genuinely working (build passes, deploys, basic manual test succeeds) before moving to the next — don't stack unverified layers.

## Phase 0 — Scaffold & security rails

- [ ] Cloudflare Workers/Pages project scaffold, deploy a trivial "hello world" route to confirm the pipeline works end to end.
- [ ] Supabase project provisioned; confirm connection from a Worker.
- [ ] `.env.example` populated (see repo root); real `.env` never committed.
- [ ] **Anthropic API proxy Worker endpoint** — receives a request, calls the Anthropic API server-side, returns the result. No frontend code path may hold the API key. Write a quick test confirming the key isn't present in any client-side bundle output.
- [ ] Per-user rate limiting middleware (see `cost-assumptions.md` for the caps to implement).
- [ ] A monthly spend-cap check (even a simple running counter in Supabase is fine at launch scale).

## Phase 1 — Data layer

- [ ] Supabase schema: users/writers, subscription tier, manuscripts, chapters, story bible entries (with a `tier` column: scene/chapter/arc/global), lore library documents, paywall settings, content ratings.
- [ ] Row Level Security policies: a writer can only read/write their own manuscripts, chapters, and story bible entries. Public storefront reads (published chapters only) are a separate, narrower policy.
- [ ] Seed/test data for at least one sample manuscript to develop against.

## Phase 2 — Core writing tools

Implement each tool from `ai-writing-assistant-system-prompt.md` as real backend logic, in this order (each depends conceptually on the last):

- [ ] `ManuscriptRead` / `ManuscriptWrite` / `ManuscriptEdit` — the foundational layer. Get this solid before anything else touches manuscript content.
- [ ] `StoryBible` (get/search/propose_entry/save_entry, tiered) — even a simple version (flat table with a tier column and manual tier-escalation logic) is fine for v1; the four-tier *behavior* matters more than a sophisticated retrieval system on day one.
- [ ] `ConsistencyCheck` (quick/deep) — quick mode can start as a simple keyword/entity cross-reference against the story bible; deep mode can come later.
- [ ] `VoiceMatch` and `PolishPass` — these are prompting patterns more than infrastructure; get the system prompt behavior right before over-building tooling around them.
- [ ] `LoreIngest` — chunking/summarization of large pasted docs into the lore library.

## Phase 3 — Studio UI

- [ ] Conceive view (brainstorming + OutlineTrack).
- [ ] Draft view (continue/generate prose, wired to VoiceMatch + ManuscriptWrite).
- [ ] Polish view (wired to PolishPass + ManuscriptEdit).
- [ ] Apply the design system (`product-reference.md`) consistently across all three.

## Phase 4 — Storefront

- [ ] Genre shelves, search, chapter lists.
- [ ] Reader comfort controls (night/paper mode, font size).
- [ ] Daily check-in coin rewards.
- [ ] Four-question reader profile system.

## Phase 5 — Arena

- [ ] Champions and Rising Stars brackets (Rising Stars = book age < 90 days — compute this from the manuscript's first-publish date, not a manually-set flag, to avoid gaming it).
- [ ] `ArenaReadiness` tool wired in.
- [ ] Leaderboard — ranking-only mechanics (no chance-based draw elements — see legal note in `product-reference.md`).

## Phase 6 — Publishing & payments

- [ ] `ContentRating` tool, and make it a hard gate: `PublishChapter` should refuse (or at least block) if no rating exists on content that plausibly needs one.
- [ ] `PublishChapter` tool — paywall tier check, Arena bracket validation.
- [ ] Stripe Connect Express onboarding flow for writers.
- [ ] Paywall unlock purchase flow (85/10 split) and donation flow (90/10 split).
- [ ] Stripe webhooks for payout/transaction reconciliation.

## Phase 7 — Legal/compliance pass

Not code Claude Code should self-adjudicate — flag each item and confirm with the user before shipping:

- [ ] ABN registered.
- [ ] Refund policy and consumer-facing terms reviewed against ACL.
- [ ] AUSTRAC review completed if donations are going live.
- [ ] Confirm Arena mechanics are ranking-only (no chance element) before public launch.

## Phase 8 — Launch readiness

- [ ] Monthly spend-cap alert actually tested (trigger it deliberately in a staging environment).
- [ ] Rate limits tested (confirm a writer actually gets capped, not just that the code compiles).
- [ ] Supabase backups confirmed running (Pro plan daily backups).
- [ ] Basic uptime/error monitoring in place (Workers Logs, or equivalent).
- [ ] Domain + SSL live (Cloudflare handles SSL automatically once DNS is proxied).
