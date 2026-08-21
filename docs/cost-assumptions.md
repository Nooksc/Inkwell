# Cost Assumptions — implementation-relevant numbers

Full interactive model: `inkwell-running-cost-model.xlsx` (same folder as this repo's docs, or wherever you saved it from chat). This file pulls out only the numbers that should shape actual code decisions. Verify current API/vendor pricing before launch — these move.

## Model routing (implement this exactly — it's the main cost lever)

| Tier | Model | Rationale |
|---|---|---|
| Quill, Folio | `claude-haiku-4-5` | Cheapest current-gen model; fine for drafting/polish at these tiers' usage volume |
| Imprint, Dynasty | `claude-sonnet-5` | Higher quality, and these tiers are the ones assumed to run `depth: "deep"` ConsistencyCheck |

Route by the writer's subscription tier at the top of the Worker handler, before any tool logic runs. Don't let a Quill writer's request silently use Sonnet — that's the single biggest cost lever in the whole system.

## Per-message cost assumption (for rate-limit sizing)

- Avg input tokens per AI call: **4,000** (story-bible context + recent scene text)
- Avg output tokens per AI call: **900** (~650–700 words)
- Approx cost per call: **~$0.0085 on Haiku**, **~$0.017 on Sonnet 5** (intro pricing through Aug 31, 2026; becomes ~$0.0255 after)

## Suggested per-tier daily/monthly message caps

These are the assumed usage volumes the cost model is built on — implement them as actual rate limits, not just documentation:

| Tier | Assumed messages/month | Suggested hard cap |
|---|---|---|
| Quill | 100 | 150/month (buffer above assumption) |
| Folio | 200 | 300/month |
| Imprint | 400 | 600/month |
| Dynasty | 800 | 1,200/month |

If a writer hits their cap, fail gracefully with a clear message and an upgrade prompt — don't silently downgrade the model or drop the request.

## Infra (flat costs — don't over-engineer for scale you don't have yet)

- Cloudflare Workers Paid: $5/mo base, includes 10M requests + 30M CPU-ms. You will not come close to this at launch — don't add caching/optimization complexity to "save" Workers cost early on.
- Supabase Pro: $25/mo flat. Use Row Level Security from day one; don't plan to bolt it on later.
- Domain: ~$15/year.

## Payments

- Stripe standard: 2.9% + $0.30/transaction.
- Stripe Connect Express: $2/month per active connected (writer) account + $0.25/payout. This scales with your number of monetizing writers, not your total user count — worth tracking separately in any internal dashboard.

## The one thing worth re-checking before you write the billing code

Sonnet 5 intro pricing ($2/$10 per MTok) reverts to standard ($3/$15 per MTok) on **September 1, 2026**. If launch slips past that date, update the cost-per-call assumption above and in the xlsx before finalizing any rate-limit or pricing-tier math that depends on it.
