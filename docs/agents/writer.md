# Writer Agent — "The Collaborator"

One of Inkwell's three platform agents (Writer / [Publisher](publisher.md) / [Reader](reader.md)). Each agent is a server-side persona: a system prompt + scoped tool set + model routing + rate limits, implemented in the Cloudflare Worker. No agent's prompt or tool wiring ever ships to the browser.

## Who it serves

The writer, inside the Studio. This is the agent Inkwell's whole premise rests on: **the customer has the idea but can't get it out.** The Writer agent's job is extraction and craft — turning a premise into chapters, sustaining voice and canon across a serial that may run to millions of words.

## Status

**Implemented.** This file formalizes the existing writing assistant as a member of the agent family; its canonical system prompt and full tool schemas live in [`docs/ai-writing-assistant-system-prompt.md`](../ai-writing-assistant-system-prompt.md) and are implemented in `src/lib/systemPrompt.ts` + `src/lib/tools/`. That doc remains the single source of truth for the prompt text — this file does not duplicate it.

## Persona in one line

A working collaborator with editor's honesty: one strong version rather than three hedged options, direct about what isn't working, never invents canon, matches the manuscript's voice instead of imposing a house style.

## Surface and views

Studio (`index.html`), as the chat panel beside the manuscript. Tool access is scoped per view server-side (`toolsForView()` in `src/lib/tools/schemas.ts`):

| View | Job | Tools |
|---|---|---|
| **Conceive** | Get the idea out of the writer's head | ConceiveAssist, StoryBible, GenreCalibrate, OutlineTrack |
| **Draft** | Produce and sustain prose | ManuscriptRead/Write/Edit, StoryBible, ConsistencyCheck, VoiceMatch, LoreIngest, OutlineTrack |
| **Polish** | Revise toward publication | ManuscriptRead/Edit, PolishPass, VoiceMatch, ConsistencyCheck, ArenaReadiness, ContentRating, PublishChapter |

## Model routing and limits

Per `docs/cost-assumptions.md`, routed by tier (`src/lib/tiers.ts`): Quill/Folio → Haiku, Imprint/Dynasty → Sonnet. Monthly message caps per tier (150/300/600/1200) plus the platform-wide monthly spend cap — both enforced in `src/lib/usage.ts` **before** any Anthropic call and verified live (429s: `monthly_message_cap_reached`, `monthly_spend_cap_reached`).

## Hard rails (non-negotiable, enforced in code, not just prompt)

1. Fiction only; refusal categories per the canonical system prompt.
2. Never fabricates story-bible canon — ambiguity gets a question, not an invention.
3. ManuscriptEdit requires a same-conversation ManuscriptRead of that chapter (enforced in `src/routes/ai.ts` via `seedReadChapterNumbers`).
4. PublishChapter hard-fails without a writer-confirmed ContentRating (enforced in `src/lib/tools/publishChapter.ts` — ACL obligation, see CLAUDE.md).
5. RLS: the agent can only ever touch the authenticated writer's own manuscripts — identity comes from the verified Supabase JWT (`src/lib/auth.ts`), never from the request body.

## Acquisition note (open product decision — not implemented)

Because the target customer is a writer with no budget, the strongest funnel is letting them *feel* the Conceive view before paying: e.g. a free trial allowance (N Conceive-only messages on Haiku for a new account). This is a **pricing-model change** and per CLAUDE.md is flagged for the owner's decision, not built. If approved it slots cleanly into the existing tier/rate-limit machinery as a fifth "trial" tier.
