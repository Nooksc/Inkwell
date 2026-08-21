# Inkwell — Project Instructions for Claude Code

Inkwell is a self-hosted AI-powered novel and serial-fiction writing platform: a multi-genre writing studio (Conceive → Draft → Polish), a Serial Engine with hierarchical story-bible memory for long-form serials (up to 20M words), a reader storefront, and an Arena with competitive brackets. Full feature/design reference: `docs/product-reference.md`.

Read `docs/` before writing code. In order of how often you'll need them:

1. **`docs/build-plan.md`** — the phased task list. Work through phases in order; don't jump ahead to Arena/payments before the writing core works.
2. **`docs/ai-writing-assistant-system-prompt.md`** — the actual system prompt and tool schemas to implement server-side for the AI writing assistant. This is not documentation to read once; it's the spec for real code (a Worker endpoint that calls the Anthropic API with this system prompt and these tool definitions).
3. **`docs/cost-assumptions.md`** — budget constraints that should shape technical choices (model routing, caching, rate limits). The full interactive model is `inkwell-running-cost-model.xlsx` alongside this file if you need to recompute anything.
4. **`docs/product-reference.md`** — pricing tiers, design system, feature list, Australian legal considerations.

## Non-negotiable architecture rule

**The Anthropic API key must never reach the browser.** All AI calls (drafting, polish, consistency checks, everything in the tool spec) go through a Cloudflare Worker endpoint that holds the key server-side. This is separate from Inkwell's self-hosted single-file (`index.html`) variant, which is BYOK (bring your own key) for individual local use — that variant calling the API directly from the browser is fine because the user supplies their own key and it never leaves their machine. The hosted multi-tenant product described in this repo is a different thing: if you ever find yourself putting `ANTHROPIC_API_KEY` in client-side code, frontend env vars prefixed for browser exposure, or anything that ships to the browser bundle, stop and route it through a Worker instead.

## Required safety rails (build these in Phase 0, not later)

- **Per-user rate limiting** on AI-calling endpoints (suggest: max messages/day per writer, configurable per tier — see `docs/cost-assumptions.md` for the volumes each tier is assumed to use).
- **A hard monthly spend cap check** — track cumulative token spend (or call count as a proxy) and refuse new AI calls once a configurable ceiling is hit, rather than relying solely on Anthropic Console alerts, since those are reactive.
- **ContentRating must run before PublishChapter can succeed** for any chapter that hasn't already been rated — see the tool spec for exact behavior. Australia has real ACL obligations here; don't treat this as optional polish.
- Stripe Connect **Express** accounts for writer payouts (not Custom — Custom means Inkwell inherits far more compliance surface than a solo/small team needs at launch).

## Tech stack

- **Hosting/compute:** Cloudflare Workers + Cloudflare Pages
- **Database/auth/storage:** Supabase (Postgres + Auth + Storage). Use Row Level Security for everything — writers should only ever be able to read/write their own manuscripts and story bible via RLS policies, not application-layer checks alone.
- **Payments:** Stripe Connect (Express) for writer payouts, standard Stripe for subscriptions
- **AI:** Anthropic API, model routing per tier — see `docs/cost-assumptions.md` for exact model assignment

## Design system (apply consistently, don't improvise a different one)

- Colors: midnight ink backgrounds, manuscript-paper reading surfaces, red-pencil accents, gold-foil premium elements
- Typefaces: Fraunces (serif, display/headings), Courier Prime (manuscript/monospace contexts), Public Sans (UI text)
- Pricing tiers: Quill $6.30 · Folio $13.30 · Imprint $27.30 · Dynasty $55.30

## Deploy gate — always deploy via `npm run deploy`, never raw `wrangler deploy`

Both `package.json` (repo root, the `inkwell-api` Worker) and `web/package.json` (the `inkwell-studio` static-assets Worker) define a `predeploy` script that npm runs automatically before `deploy` — `npm run deploy` blocks itself if `npx tsc --noEmit` / `npx vitest run` fail (root) or if any `web/*.js` file fails to parse or references a DOM id/class missing from its HTML counterpart (web/ — this exact bug class has taken down the entire Writer Studio page, blank screen for every visitor, more than once). Running `wrangler deploy` directly skips all of this silently — don't.

This is the deterministic half of the **Coding Curator** (`.claude/workflows/inkwell-coding-curator.js`), a standalone code-quality specialist distinct from `inkwell-review-team` (which covers the broader security/payments/compliance sweep). The Curator's deeper, judgment-based half — consistency/structure, dead code, test-coverage gaps — can't be wired as a literal shell-level blocker (it needs a Claude Code session to run), so it's a standing process commitment instead: **run the Coding Curator workflow before any deploy that isn't a trivial one-line fix**, the same way `inkwell-review-team` gets run after a chunk of work is done.

## Environment variables

See `.env.example` in the repo root. Never commit a filled-in `.env`.

## When you're unsure

If a feature isn't covered by the docs (e.g. exact Arena scoring math, exact RLS policy shape), make the smallest reasonable decision, note the assumption in a code comment, and keep moving — don't block on it. Flag genuinely ambiguous product decisions (pricing changes, legal-sensitive behavior) rather than guessing.
