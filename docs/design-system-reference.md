# Inkwell — Design System Reference

For pasting into Claude Design's "Design system" field, or attaching as a file, so a redesign starts from what already exists instead of a blank slate. This describes the *current, live* design — not aspirational.

## What Inkwell is

A self-hosted AI-powered novel/serial-fiction platform: a writing studio for authors, a reader-facing storefront (bookshelf + reading experience), and a competitive leaderboard ("the Arena"). Tone: literary, a little old-fashioned in a warm way (manuscript paper, a red editor's pencil), not a slick SaaS-startup look.

## Color palette

```css
--midnight-ink: #101a2e;        /* primary dark background */
--midnight-ink-raised: #16223a; /* panels, headers, cards sitting above the background */
--manuscript-paper: #f4ecd8;    /* warm cream — reading surface (Paper theme) */
--manuscript-paper-dim: #e8dfc7;
--red-pencil: #b3312c;          /* primary interactive/action accent */
--gold-foil: #c9a24b;           /* reserved for premium/trust signals only — ratings, tier badges, first-place — not decorative */
--gold-foil-light: #e6d38f;     /* lighter gold for text-on-dark contexts where full gold-foil is too muddy */
--ink-text: #f4ecd8;            /* body text on dark surfaces — now the same cream as manuscript-paper */
--ink-text-dim: #b0a894;        /* secondary/muted text */
--ink-border: #24314f;          /* hairline borders/dividers */
--ink-border-strong: #33436b;   /* input/card borders, active tab underlines */
```

## Typography

| Role | Font | Notes |
|---|---|---|
| Headings, display type | **Fraunces** (serif) | weights 400/600/900, italic 400 available |
| Long-form reading text — chapter prose, book descriptions | **Source Serif 4** (serif) | the redesign's default body/reading font, distinct from Fraunces (headings only) |
| Stats, chapter numbers, tier badges, monospace contexts | **Courier Prime** (monospace) | weights 400/700 |
| UI chrome — buttons, labels, nav | **Public Sans** (sans-serif) | weights 400/500/600/700, kept for legibility at small sizes |

Loaded via Google Fonts: `Fraunces:ital,wght@0,400;0,600;0,900;1,400`, `Source+Serif+4:opsz,wght@8..60,400;8..60,600`, `Courier+Prime:wght@400;700`, `Public+Sans:wght@400;500;600;700`. (Arena additionally loads IBM Plex Sans / Merriweather / Work Sans for its theme picker's alternate font options — not part of the base system.)

## Shape & spacing conventions

- Border radius: `0.3–0.5rem` on buttons/cards/inputs; `999px` (full pill) on badges, tags, and nav pills.
- Borders: `1px solid`, using the dark neutrals above.
- Card padding: roughly `0.95rem–1.1rem`. Panel/form padding: roughly `1.5rem`.
- Hover feedback is a border/text color shift (usually toward `--red-pencil`), not elevation/shadow — the one exception is the manuscript-paper reading page, which has a real drop shadow to read as a physical page.

## Established component patterns (don't reinvent these)

- **Pills / nav-pills**: bordered, fully rounded, small uppercase or medium-weight text — used for genre/content tags, tier badges, coin balance, and now the header nav itself (Browse/Arena/Write Studio read as clickable bubbles, not bare underlined links).
- **Poster card** (`.poster-card`/`.poster-cover`): the storefront's primary book-card shape post-redesign — a vertical 2:3 cover box (dashed-border placeholder when no cover image) with title/author/meta below, used in horizontal `.shelf-scroll` rails and the `.catalogue-grid`.
- **Continue-reading card** (`.continue-card`): poster card variant with a progress bar showing chapter position.
- **Buttons**: `.btn-primary` = red-pencil fill, white text. `.btn-accent` = gold-foil fill, dark text. `.theme-btn` = bordered toggle button (outline until active/pressed).
- **Panels**: manuscript-paper (cream) background for auth/profile forms; midnight-ink-raised for structural chrome (headers, sidebars).
- **The AI chat surfaces** (Writer collaborator, Bookseller) are docked panels, not floating chat bubbles — deliberately not a "bolted-on support widget" look.
- Reading surface has two themes: "Paper" (cream background, dark text, drop shadow) and "Night" (near-black background, light text, no shadow) — the surrounding gutter stays dark in both. A theme picker (`web/theme.js`) also lets readers swap the body font.
- **Arena podium/crown treatment**: top-ranked entries get a crown icon + gradient label overlay on their cover art; the rest of the leaderboard is a ranked row list (`.arena-rest-row`) with rank number, small cover thumbnail, and score — deterministic ordering only, never randomized (see below).
- The `Inkwell` wordmark (`.brand-mark`) in the header is a link back to the storefront on every page — treat it as a home button, not static text.

## Page inventory

1. **Writer Studio** (`index.html`) — sign-in; manuscript creation; pill-nav switcher between manuscripts; genre-tag picker; a 6-box story bible; four tabs (Conceive / Draft / Polish / Publish) with an AI collaborator chat and a numbered-line Draft editor with per-line rewrite; left sidebar has chapter list plus cover-image upload and tag-editing panels; display-only word-budget bar per tier.
2. **Storefront** (`storefront.html`) — header with search; horizontally-scrolling poster-card shelves (Continue Reading, Recommended for You, Recently Updated, Following, then genre-grouped), each with a dedicated "view all" page; a reader view (chapter list + reading pane with rating bar, reviews, prev/next chapter nav, end-of-chapter comments); a docked "Bookseller" AI side panel; a book detail page (`book.html`) and per-genre pages (`genre.html`).
3. **Arena** (`arena.html`) — leaderboard with Rising Stars / Champions tabs, podium/crown treatment for top entries, ranked rows below, deterministic scoring (explicitly no randomness — a legal/gaming-law constraint, not a design choice, don't suggest adding chance elements or an admin score-override).

## Design principles already in place

- Gold-foil is a *signal*, not a decoration — used only where something is genuinely a trust marker (rating, tier, rank #1). Don't apply it broadly.
- Text-only cards were the original default; cover images are now optional/additive, with graceful fallback when a book has none.
- Everything needs to work down to phone width — the live site now has responsive breakpoints throughout; a redesign should preserve that, not regress to fixed desktop-only widths.

## Raw tokens (for literal copy-paste)

```css
:root {
  --midnight-ink: #101a2e;
  --midnight-ink-raised: #16223a;
  --manuscript-paper: #f4ecd8;
  --manuscript-paper-dim: #e8dfc7;
  --red-pencil: #b3312c;
  --gold-foil: #c9a24b;
  --gold-foil-light: #e6d38f;
  --ink-text: #f4ecd8;
  --ink-text-dim: #b0a894;
  --ink-border: #24314f;
  --ink-border-strong: #33436b;

  --font-display: 'Fraunces', serif;
  --font-body: 'Source Serif 4', serif;
  --font-mono: 'Courier Prime', monospace;
  --font-ui: 'Public Sans', sans-serif;
}
```
