# Inkwell — Product Reference

## Core features

- **Writing Studio** — three views: Conceive (premise/worldbuilding/structure), Draft (new prose generation), Polish (line-level revision of existing prose). See the AI assistant spec for how the AI collaborator should behave differently in each.
- **Serial Engine** — living story bible with hierarchical memory (scene → chapter → arc → global tiers), supporting serials up to 20 million words without full-manuscript rescans on every request.
- **Lore library** — for large pasted reference documents (worldbuilding guides, style bibles, prior-work lore). Distinct from the story bible: lore is source material the writer supplied, not confirmed in-story canon.
- **Arena** — competitive leaderboard with two brackets: **Champions** (established books) and **Rising Stars** (books under 90 days old). Prize mechanics need Australian trade-promotion-law review (see Legal section).
- **Reader storefront** — NovelFull-style: genre shelves, search, chapter lists, reader comfort controls (night/paper mode, font size), daily check-in coin rewards, a four-question reader profile system for recommendations.
- **Paywalls** — writer-configured, per-chapter or per-book. Revenue share: **85%/10%** on unlocks (writer/platform, remaining to payment processing), **90%/10%** on donations.

## Pricing tiers

| Tier | Price/mo |
|---|---|
| Quill | $6.30 |
| Folio | $13.30 |
| Imprint | $27.30 |
| Dynasty | $55.30 |

## Design system

- **Colors:** midnight ink (backgrounds), manuscript paper (reading surfaces), red-pencil (accents), gold foil (premium elements)
- **Typography:** Fraunces (serif — headings/display), Courier Prime (manuscript/monospace contexts), Public Sans (UI text)

## Legal considerations (Australia) — flag, don't self-adjudicate

These need actual legal review before launch; treat the following as constraints on what to build, not legal advice to implement unilaterally:

- **ABN registration** — required before operating commercially.
- **ACL (Australian Consumer Law) compliance** — relevant to refund policy, content descriptions, and consumer guarantees on paid unlocks/subscriptions.
- **AUSTRAC** — relevant if the donation flow qualifies as a designated service; needs review before donations go live, not after.
- **Trade promotion / lottery law** — skill-based performance rewards (Arena rankings based on writing/reader engagement) are generally permit-free; **chance-based draws require permits in NSW/ACT**. If Arena prize mechanics ever involve any random-draw element (not pure ranking), that changes the compliance picture — build ranking-only mechanics unless legal review says otherwise.

## Build context

Solo/small-team build, roughly 8 hours/week across ~20 weeks. Weekend mornings are the deep-work window; weeknights are for lighter tasks — structure any collaborative Claude Code sessions accordingly if working live with the team, though this doesn't affect how the code itself should be written.
