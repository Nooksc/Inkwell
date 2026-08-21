# Inkwell — Full Context & Agent Roadmap

A single reference for what Inkwell is, what's actually built and live, and what agents exist or should exist. Written 2026-08-13. Cross-check against `docs/gap-analysis.md` and the memory files if it's been a while — deploys and migrations move faster than docs.

---

## 1. What Inkwell is

A self-hosted, multi-tenant AI-powered novel and serial-fiction platform with four parts:

1. **Writing Studio** — a genre-agnostic writing tool (Conceive → Draft → Polish → Publish) with an AI collaborator.
2. **Serial Engine** — hierarchical story-bible memory intended to support long-form serials up to 20M words (the "Archivist" agent below is what makes this real rather than aspirational — see §6).
3. **Reader Storefront** — a bookshelf/reading experience for readers, with genre browsing, ratings, follows, and paywalled chapters.
4. **Arena** — a competitive leaderboard for writer submissions, fully deterministic (Australian gaming-law constraint, see §4).

Tone: literary and a little old-fashioned in a warm way — not a slick SaaS-startup look. Full feature/design reference: `docs/product-reference.md`.

There is a **second, unrelated variant** of Inkwell: a self-hosted single-file BYOK tool (`index.html`, calls Anthropic directly from the browser with the user's own key). That's fine for solo local use. **This document is about the hosted multi-tenant product**, which is a different thing with a hard architecture rule below.

---

## 2. Architecture & stack

| Layer | Technology |
|---|---|
| Compute/hosting | Cloudflare Workers (API) + Cloudflare Pages/Workers (static frontend) |
| Database/auth/storage | Supabase (Postgres + Auth + Storage), **RLS is the only real access boundary** — not application-layer checks |
| Payments | Stripe Connect **Express** (writer payouts) + standard Stripe (subscriptions) |
| AI | Anthropic API, model routed by writer tier (see §7) |
| Frontend | Plain static HTML/CSS/vanilla JS in `web/` — no framework, no build step |

**Non-negotiable (CLAUDE.md):** the Anthropic API key never reaches the browser. Every AI call goes through a Cloudflare Worker endpoint that holds the key server-side (`src/routes/ai.ts`, `src/routes/readerAi.ts`).

Repo layout:
- `src/` — the `inkwell-api` Worker (Hono). Deploy with `wrangler deploy` from repo root.
- `web/` — the `inkwell-studio` static-assets Worker (its own `web/wrangler.jsonc`). Deploy with `wrangler deploy` run *inside* `web/`. Never use `wrangler pages deploy` — that's the legacy path and silently 404s everything.
- `supabase/migrations/` — hand-pasted SQL, no migration-tracking table. A file existing in the repo proves nothing about what's actually in the database — always verify live.
- `docs/agents/` — the three live agent system-prompt specs.
- `drafts/` — code that exists but is **not** deployed (currently: the Admin dashboard, pending your approval).

Live URLs:
- API: `https://inkwell-api.puninuku.workers.dev`
- Frontend: `https://inkwell-studio.puninuku.workers.dev`

---

## 3. Current build status

Built through Phase 8 of `docs/build-plan.md` (every technical phase except Phase 7, legal — deliberately not self-adjudicated, see §5).

| Phase | Status |
|---|---|
| 0 — scaffold, rate limiting, spend cap | Done, tested |
| 1 — Supabase schema, RLS | Done |
| 2 — 8 core AI tools (ManuscriptRead/Write/Edit, StoryBible, ConsistencyCheck, VoiceMatch, PolishPass, LoreIngest) | Done, each verified live |
| 3 — Studio UI, real Supabase Auth | Done |
| 4 — Storefront (shelves/search/reader/check-in) + GenreCalibrate | Done |
| 5 — Arena (leaderboard, ArenaReadiness) | Done, verified live |
| 6 — ContentRating + PublishChapter hard gate | Done, verified live including reject cases |
| 6 (payments) | Built and deployed (Connect onboarding, checkout, webhook code). **Open:** `STRIPE_WEBHOOK_SECRET` not yet set; no real checkout has completed a full webhook round-trip. |
| 7 — legal (ABN, ACL, AUSTRAC, Arena chance-element review) | **Not mine to do** — explicitly flagged for you or a professional, per CLAUDE.md |
| 8 — launch readiness (rate/spend caps live-tested, Supabase upgraded to Pro for real backups, basic observability on both Workers) | Done |

**Design:** the live site's visual design now matches `Inkwell-Studio-v5-Foundation` (a real HTML/CSS reference on your Desktop, not the earlier Claude-Design `.dc.html` mockup bundle) — dark near-black background, gold as the primary action color, red reserved for genuine errors, Fraunces for display type, Literata for reading/manuscript body text, Public Sans for UI chrome. Full token list in `docs/design-system-reference.md`.

**Known, deliberate gaps right now:**
- **Bookseller AI has no UI entry point.** Its backend (`/api/reader-ai/chat`) is fully functional and verified — the storefront panel was removed to match an earlier mockup-fidelity pass. Real feature, just currently unreachable by readers.
- **Admin dashboard** is fully built, security-reviewed, and sitting in `drafts/` — never deployed, awaiting your explicit sign-off (plus it needs a bootstrapping step: the first admin row has to be inserted manually via SQL).
- **Subscription checkout / tier-gated writing** isn't built yet — Sonnet-tier writing (Imprint/Dynasty) is currently dead code with no way to actually subscribe into it.
- Pricing tier *labels* on the live storefront (Quill/Fountain Pen/Manuscript/Folio) don't match CLAUDE.md's real tiers (Quill/Folio/Imprint/Dynasty) — an intentional, flagged override to match a mockup's exact copy; needs reconciling before real pricing goes live.

Full open-item list with severity and reasoning: `docs/gap-analysis.md`.

---

## 4. Data model highlights

27 migrations applied (`0001` through `0027`). Notable ones:
- `0013_chapter_bodies.sql` — chapter text lives in `chapter_bodies`, not `chapters`, gated by RLS via `reader_can_access_chapter()` (published AND (free OR unlocked)). This is the paywall.
- `0014`/`0015` — ContentRating must run and be confirmed before PublishChapter can succeed; enforced at the DB level (SECURITY DEFINER function), not just in the tool prompt.
- `0006_arena.sql` — `arena_leaderboard()` is fully deterministic: score, then earliest-publish tie-break, **never random**. This is a hard legal constraint (NSW/ACT gaming law), not a style choice — do not add chance elements or an admin score-override, ever.
- `0024`/`0025` — admin roles + atomic SECURITY DEFINER RPCs for admin actions (unpublish, suspend), drafted but not applied live.

Recurring bug class worth knowing: cross-table RLS subqueries cause infinite recursion in Postgres — every fix has been a SECURITY DEFINER helper function (`is_manuscript_owned_by`, `chapter_is_published`, `is_admin`, etc.), never an app-layer workaround.

---

## 5. Non-negotiables (from CLAUDE.md)

- Anthropic API key never in the browser (§2).
- RLS for everything — writers/readers only ever touch their own data via policy, not app-layer checks.
- Per-user rate limiting + a hard monthly spend cap on AI-calling endpoints (built, live-tested).
- ContentRating must run before PublishChapter can succeed (built, DB-enforced).
- Stripe Connect **Express**, not Custom, for writer payouts.
- Australian ACL/AUSTRAC/legal decisions are flagged, never self-adjudicated.
- Arena stays fully deterministic — no randomness, no manual override, ever.

---

## 6. The three live AI agents

Full specs: `docs/agents/writer.md`, `publisher.md`, `reader.md`.

| Agent | Surface | Model | Notable boundary |
|---|---|---|---|
| **Writer** (collaborator) | Studio, all views | Tier-routed (Haiku for Quill/Folio, Sonnet for Imprint/Dynasty) | Has manuscript-mutation tools (Write/Edit/PolishPass/VoiceMatch/ConceiveAssist/LoreIngest) |
| **Publisher** (imprint editor) | Studio's Publish view | Same routing, rides `/api/ai/chat` | **No manuscript-mutation tools at all** — a tool-list boundary, not a prompt instruction (`viewScoping.test.ts` enforces this in code). Can read, assess, rate, and publish; cannot write a word. |
| **Reader** (bookseller) | Storefront (backend live, no UI entry point currently) | Haiku only | Four read-only tools; a real prompt-injection attempt was tested and refused with zero tool calls |

All three run the same real tool-use loop server-side (Worker holds the key), with per-tier rate limits and the platform spend cap enforced before any tool logic runs.

---

## 7. Model routing & pricing

| Tier | Model | Price |
|---|---|---|
| Quill | `claude-haiku-4-5` | $6.30 |
| Folio | `claude-haiku-4-5` | $13.30 |
| Imprint | `claude-sonnet-5` | $27.30 |
| Dynasty | `claude-sonnet-5` | $55.30 |

Sonnet 5 intro pricing ($2/$10 per MTok) reverts to standard ($3/$15) on 2026-09-01 — recheck before finalizing any rate-limit math that depends on it. Full model: `docs/cost-assumptions.md` / `inkwell-running-cost-model.xlsx`.

---

## 8. Potential/recommended agents

### Build next: Archivist — Serial Engine memory
Makes the "20M-word serial memory" claim in §1 real instead of aspirational. Architecturally different from the three live agents: **non-interactive**, triggered by a chapter being written/published (needs a queue or scheduled Worker, not a chat message), cost accounted per-chapter rather than per-message. Writes chapter/arc summaries autonomously (they're derived, not new canon) but must **propose** global-tier facts for human confirmation, since CLAUDE.md forbids an agent inventing canon outright. Cost: one Haiku pass per chapter plus periodic arc-compaction — cheaper than today's status quo of forcing every consistency check down the `deep` path.

### Build before real users: Moderator — independent content-rating check
Runs once per publish (cost bounded by publish volume, not chat volume). Compares the declared content rating against actual content and flags divergence for human review; only blocks outright for genuinely illegal material. Deliberately advisory-with-teeth, not fully automatic — auto-unpublishing on a model's say-so is its own risk. Needs a `content_reports` table (doesn't exist yet) to also handle reader reports.

### Build later, lower urgency: Support
Both live specs explicitly refuse this territory (reader.md won't touch payments/refunds/account settings; publisher.md won't touch pricing/payouts) — nobody currently handles "why was I charged twice." Read-only access to the caller's own `transactions` + Connect status would absorb most of it; refunds/account mutations stay human-gated. Least urgent of the three — build once there are real users generating real support volume.

### Explicitly do not build
- **Arena adjudicator.** The leaderboard's determinism is a legal requirement (§4), not a style choice. Model judgment in rankings reintroduces exactly the discretion that was designed out.
- **Marketing/growth agent.** Blurbs and shelving already belong to the Publisher; a separate persona would be scope creep.
- **A dedicated "first idea" onboarding agent.** The Conceive view already does this job.

### Already operational, not personas
Two agent *teams* exist as Workflow scripts (not chat-facing agents): **inkwell-review-team** (10 specialists + a synthesizing head, audits the codebase and auto-fixes low-risk findings) and **inkwell-management-team** (fixes non-gated review findings, drafts approval-gated proposals for the rest — auth/RLS/payments/data-access findings always require human sign-off, never auto-fixed). Both live in `.claude/workflows/`.

---

## 9. Reference doc index

| Doc | Use it for |
|---|---|
| `docs/build-plan.md` | Phased task list — work through phases in order |
| `docs/ai-writing-assistant-system-prompt.md` | The real system prompt + tool schemas implemented server-side |
| `docs/cost-assumptions.md` | Model routing, rate-limit sizing |
| `docs/product-reference.md` | Pricing tiers, full feature list, AU legal considerations |
| `docs/design-system-reference.md` | Current color/font/component tokens (post v5-Foundation) |
| `docs/gap-analysis.md` | Full open-item list with severity, most current source of "what's left" |
| `docs/agents/*.md` | The three live agent system prompts |
