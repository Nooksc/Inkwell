# Ink + 7 Specialists — Implementation Plan

Plan doc only, no code changes yet. Reconciles `inkwell-studio-pipeline-agents.md` against the actual code (`src/routes/ai.ts`, `src/lib/tools/`, `src/lib/usage.ts`, `src/lib/tiers.ts`) so every step below references a real file/line, not an assumption. Review, then say go — this doc gets updated as ground truth if anything changes during the build, but no implementation starts until you confirm the two decisions in §1.

---

## 1. The two open decisions (from the tradeoffs discussion)

### 1a. Message-count cap: turn-based (recommended) vs. call-based

**Turns out this is already the existing behavior, not a new design.** `src/lib/usage.ts`'s `recordUsage()` comment states it directly: *"message_count still increments by exactly 1 per writer-facing request... but a single request can drive a tool-use loop that calls the Anthropic API several times — costCents is the caller's sum of `actualCostCents()` across every one of those calls."* Today's Writer agent already fans out to multiple sequential tool calls per turn (up to `MAX_TOOL_ITERATIONS = 8`) and only counts it as 1 message. Extending this to nested `consult_*` calls is continuation, not redesign.

**The actual gap:** `checkUsage()` (`ai.ts:99`) runs once, before the loop starts. It can't know a turn is about to fan out into 5 expensive specialist calls — cost isn't known until each call returns. A turn could start comfortably under the spend cap and finish well over it before `recordUsage()` (`ai.ts:151`) ever gets a chance to record and reject the *next* turn.

**Recommendation:** keep message-count turn-based (no change to that semantic — 1 request = 1 message, as today). Add a **mid-fan-out spend check**: before each `consult_*` call, re-check accumulated `costCents` so far in this turn against the spend cap, and if it's already exceeded, stop consulting further specialists and let Ink synthesize a reply from whatever it already has ("I checked a few things — here's what I found; I'll need to pick this up next time for the rest"). This is a bounded, well-scoped addition to the existing loop, not new infrastructure.

**Confirm:** turn-based message counting (unchanged) + mid-fan-out spend re-check (new, ~15 lines in the loop). ✅ / override?

### 1b. Specialist execution: sequential (simplest) vs. concurrent vs. hybrid (recommended)

Today's tool-result loop (`ai.ts:138-143`) already handles multiple `tool_use` blocks in one assistant turn — Anthropic's protocol natively supports this — but resolves them **sequentially** in a `for` loop with `await` inside it. Nothing about the API shape forces sequential; it's just how the current single-tool-tier design happened to be written.

**Recommendation (hybrid):** the read-only, independent specialists gathering context before a draft — Canon, Cast, Worldwright (query mode), Director — have no dependency on each other's output, so when Ink requests more than one in a turn, run them concurrently via `Promise.allSettled` (not `Promise.all`, so one specialist erroring doesn't kill the batch). Chapter and Polish stay sequential and always run *after* the concurrent context-gathering batch resolves, since Chapter needs Director/Canon/Cast's findings to draft against.

Pair this with a **hard cap of ~4 specialist consults per turn** (from the spec's own §5) — after that, Ink has to say "let me check a few things and follow up" rather than blocking one request on an unbounded chain. This bounds worst-case latency and cost regardless of the concurrency choice.

**Confirm:** hybrid (concurrent context-gathering batch, sequential Chapter/Polish after) + 4-consult cap per turn. ✅ / override?

---

## 2. File-by-file change list

### New files
- `src/lib/tools/specialists/director.ts` — structure/pacing critique, extends `ConceiveAssist`'s read pattern
- `src/lib/tools/specialists/canon.ts` — wraps existing `consistencyCheck.ts` logic, Haiku-only, propose-not-commit for new facts
- `src/lib/tools/specialists/cast.ts` — wraps existing `voiceMatch.ts` logic
- `src/lib/tools/specialists/worldwright.ts` — wraps existing `loreIngest.ts` (ingest mode, propose-only) + a new query mode
- `src/lib/tools/specialists/chapter.ts` — prose generation half of `manuscript.ts`'s `ManuscriptWrite`, returns draft text, does **not** persist
- `src/lib/tools/specialists/polish.ts` — wraps existing `polishPass.ts`, returns a diff, does **not** persist
- `src/lib/tools/specialists/shelf.ts` — wraps existing `genreCalibrate.ts`, proposals only, feeds Publisher's queue
- `src/lib/tools/specialists/index.ts` — `runSpecialist(name, input, ctx)` dispatcher, mirrors the shape of `runTool()` in `src/lib/tools/index.ts`
- `src/lib/tools/specialists/schemas.ts` — the 7 `consult_<specialist>` tool schemas Ink sees (Anthropic.Tool[])
- `src/lib/tools/viewScoping.test.ts` — **extend, don't replace**: add assertions that Shelf's tool list never includes `PublishChapter`/`ContentRating`, and that only Ink has `ManuscriptWrite`/`ManuscriptEdit` (commit authority)

### Modified files
- `src/routes/ai.ts` — the core change:
  - `toolsForView('draft'/'polish'/etc.)` returns Ink's `consult_*` tools instead of the flat 8-tool list, for views where Ink is the persona (leaves Publisher's view-scoped tool list alone — Publisher is untouched by this design)
  - The tool-result loop (`ai.ts:138-143`) gains: (a) branch on whether `block.name` is a `consult_*` call vs. Ink's own direct tools (`ManuscriptRead`/`Write`/`Edit`), (b) batch consecutive independent `consult_*` calls within one iteration and run them via `Promise.allSettled` per §1b, (c) the mid-fan-out spend re-check per §1a, (d) the 4-consult-per-turn cap
  - Each specialist call is itself a **nested, bounded tool-use loop** (specialist's own system prompt + own model + own narrow tool allowlist), not a single Anthropic call — needs its own small iteration cap (recommend 3, specialists are narrow single-purpose tasks, shouldn't need Ink's 8)
- `src/lib/tiers.ts` — `MODEL_BY_TIER` stays for Ink (unchanged); add a per-specialist model table (`SPECIALIST_MODEL`) per the spec's §2 (Haiku-default for all, Sonnet only for Director-on-request, Cast-on-Dynasty, Worldwright-ingest-of-large-dumps, and Chapter always at Ink's tier)
- `src/lib/usage.ts` — `costCents` accumulation extends naturally (already sums every Anthropic call in the turn); add the mid-fan-out check described in §1a as a new exported helper, e.g. `wouldExceedSpendCap(env, writerId, costSoFarCents)`
- `docs/agents/writer.md` — rewritten to describe Ink as the orchestrator persona + the 7-specialist roster, superseding the current flat-tool-list description
- `docs/ai-writing-assistant-system-prompt.md` — needs Ink's system prompt plus each specialist's, replacing the single system prompt currently documented
- `src/lib/systemPrompt.ts` — `buildSystemPrompt(view)` needs an Ink-specific template; each specialist gets its own small, narrow prompt (likely colocated in its `specialists/*.ts` file rather than the shared prompt file, since they're not view-scoped the way Ink/Publisher are)

### Unchanged (confirmed out of scope, per spec §6 and my own check)
- `src/routes/readerAi.ts` (Reader/Bookseller agent) — untouched
- `docs/agents/publisher.md` + Publisher's view-scoping — untouched, Shelf feeds its queue but has no publish authority
- `supabase/migrations/` — no schema changes needed; specialists inherit the caller's RLS-scoped Supabase client exactly as today's tools do (`ToolRunContext` already carries `supabase`, not a service-role key)
- Arena, payments, ContentRating/PublishChapter gate — none of the 8 specialists touch these

---

## 3. Old tool → new specialist mapping (for the build order)

| Existing tool | Becomes | Build order rationale |
|---|---|---|
| `ConsistencyCheck` | Canon | Build 1st — clearest cost win (spec's own flagged fix), most self-contained, existing logic just needs a Haiku-only wrapper + propose-not-commit path |
| `PolishPass` | Polish | Build 2nd — same shape as Canon, Haiku-only, already returns a diff-like structure |
| `VoiceMatch` | Cast | Build 3rd — straightforward wrap, mostly a read-only StoryBible slice |
| `LoreIngest` | Worldwright | Build 4th — ingest mode wraps directly; query mode is new, small |
| `GenreCalibrate` | Shelf | Build 5th — wrap + wire into Publisher's queue (needs to confirm what "queue" means concretely — see §4 open question) |
| *(new)* | Director | Build 6th — no existing tool, needs a new critique-generation prompt |
| `ManuscriptWrite` (generation half) | Chapter | Build 7th — highest stakes (most expensive, most load-bearing for prose quality), build last once the orchestration pattern is proven on cheaper specialists |
| `ManuscriptRead`/`Write`/`Edit` (commit half) | Stay with Ink | No change — Ink is the only committer, day one |

This order lets Canon + Polish ship and get live-verified as a working concurrent/nested-loop pattern before the riskiest piece (Chapter, and the full 7-specialist orchestration) gets built on top of it.

---

## 4. Open questions to resolve before/during build

1. **"Shelf's proposals flow into the Publisher's queue"** — no such queue exists today. Does this mean a new `manuscript_publish_proposals` table Publisher reads from, or does Shelf just hand its output back to Ink, which surfaces it to the writer, who manually carries it to the Publish view? The spec doesn't specify a mechanism. Recommend the latter (no new table) for v1 — simplest, and Shelf's proposals are just genre tags/blurb/comp-titles, which already have a natural home (`manuscript_tags`, and a blurb field if one exists — needs checking) rather than a new approval-queue concept.
2. **Nested specialist tool-use loop depth** — each specialist needs its own `MAX_ITERATIONS`. Recommend 3 (narrow, single-purpose tasks) vs. Ink's 8 — needs confirming per specialist once each is built, some (Canon) may need only 1.
3. **Cost of building specialist system prompts** — each of the 7 needs its own tested, narrow system prompt (not just a tool allowlist). This is real prompt-engineering work per specialist, not just plumbing — worth expecting iteration after live-testing each one, same as how the existing Writer/Publisher/Reader prompts were tuned.
4. **Frontend `toolActivity` rendering** — the Studio currently shows tool chips per `ai.ts`'s `toolActivity` array (gold border for mutating tools, red for failures, per project memory). Needs a decision on whether a `consult_canon` chip is shown to the writer as-is, or whether nested specialist activity should be summarized/collapsed so the chip row doesn't get overwhelming on a turn that fans out to 4 specialists.

---

## 5. Suggested build/verify sequence

1. Confirm §1's two decisions and §4's open questions.
2. Build `specialists/schemas.ts` + `specialists/index.ts` dispatcher (scaffolding, no real specialists yet).
3. Build Canon (wraps ConsistencyCheck) — extend `viewScoping.test.ts` for it, live-verify a real consistency-check turn through Ink.
4. Build Polish — same pattern, live-verify.
5. At this point, live-verify the concurrent-batch mechanism (§1b) with just these two specialists before adding more — this is the highest-risk new infrastructure (Promise.allSettled inside the Worker's tool loop) and should be proven small before scaling to 7.
6. Build Cast, Worldwright, Shelf, Director in that order, live-verifying each.
7. Build Chapter last, wire the full 7-specialist Ink orchestration, live-verify a full "draft a scene" turn that fans out to multiple specialists.
8. Update `docs/agents/writer.md` and `docs/ai-writing-assistant-system-prompt.md` to match what actually shipped (not what was planned, in case anything changed during build).
9. Full regression pass on the existing test suite + a live QA pass (same pattern as the earlier Writer/Publisher/Reader QA in this session) before calling it done.
